// Explicit, versioned enrichment of an already verified, dedicated Demo.
// No login path calls this module. Business states are produced by the same
// services and commands as the product, never by updating status columns.
import { createHash } from "node:crypto";
import { createRequestContext } from "./context";
import { TABLES, businessTable } from "./contracts";
import { batch, db, execute, queryOne, runWithDatabaseTransaction } from "./db";
import { DEMO_OPERATIONS_VERSION, DEMO_SHOWCASE_VERSIONS, type DemoShowcaseIdentity } from "./demo-showcase-provision";
import { DEMO_MARKER_TABLE, DEMO_ROLE_ALIASES, getDemoSessionMetadata, isDemoDeploymentConfigured } from "./demo-session";
import { createRecord, getRecord, getRecords, updateRecord, updateWorkspaceName } from "./metadata";
import { arriveOnSite, completeVisit, completeWorkOrder, createVisit, startTravel, startWorkOrder, triageWorkOrder } from "./fsm-commands";
import { submitForm } from "./forms";
import { completeWorkItem } from "./workflow";
import { actOnFieldHandoff } from "./field-handoff";
import { addQuoteLine, createQuoteDraft, submitForApproval } from "./quote-commands";
import { issueInvoiceFromWorkOrder } from "./invoice-commands";
import { createVoiceWorkOrder, ingestVoiceEvent, upsertVoiceCall } from "./voice-intake";

const VERSION = "acme-service-v1";
type Row = Record<string, unknown>;
type Customer = { company: Row; contact: Row; site: Row; asset: Row };
function check(value: unknown): asserts value { if (!value) throw new Error("Demo showcase validation failed"); }

/** Bind a stable fixture key atomically with creation. Business fields such as
 * address/domain/phone remain editable without losing retry identity. */
async function record(identity: DemoShowcaseIdentity, object: string, key: string, value: string, data: Row): Promise<Row> {
  return runWithDatabaseTransaction(async () => {
    const ws = identity.workspaceId;
    const fixtureKey = `${object}:${key}:${value}`;
    const binding = await queryOne<{ object_key: string; record_id: string; instance_id: string }>(
      "SELECT object_key,record_id,instance_id FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND fixture_key=?", [VERSION, ws, fixtureKey]);
    if (binding) {
      check(binding.instance_id === identity.instanceId && binding.object_key === object);
      const existing = await getRecord(ws, object, binding.record_id);
      // A person deleting an existing record must not silently resurrect it.
      check(existing);
      return existing;
    }
    const found = await getRecords(ws, object, { filters: { [key]: value }, limit: 2 });
    check(found.length <= 1);
    const created = found[0] ?? await createRecord(ws, object, { ...data, [key]: value });
    await execute("INSERT INTO runory_demo_showcase_records(version,instance_id,workspace_id,fixture_key,object_key,record_id) VALUES(?,?,?,?,?,?)",
      [VERSION, identity.instanceId, ws, fixtureKey, object, String(created.id)]);
    // createRecord returns its input as well as persisted fields; always read
    // back so the fixture cannot mistake an unknown field for a real relation.
    const persisted = await getRecord(ws, object, String(created.id));
    check(persisted);
    return persisted;
  });
}

function at(day: string, offset: number, hour: number, minute = 0): string {
  return new Date(Date.parse(`${day}T00:00:00+08:00`) + offset * 86_400_000 + (hour * 60 + minute) * 60_000).toISOString();
}

export async function assertDemoShowcaseLease(identity: DemoShowcaseIdentity): Promise<void> {
  const requested = DEMO_SHOWCASE_VERSIONS.indexOf(process.env.RUNORY_DEMO_SHOWCASE_VERSION as typeof DEMO_SHOWCASE_VERSIONS[number]);
  const stage = DEMO_SHOWCASE_VERSIONS.indexOf(identity.showcaseVersion as typeof DEMO_SHOWCASE_VERSIONS[number]);
  check(isDemoDeploymentConfigured() && process.env.RUNORY_DEMO_INSTANCE_ID === identity.instanceId
    && stage >= 0 && requested >= stage
    && identity.showcaseLease && /^\d{4}-\d{2}-\d{2}$/.test(identity.showcaseDate)
    && new Date(`${identity.showcaseDate}T00:00:00Z`).toISOString().slice(0, 10) === identity.showcaseDate);
  // Raw read before any helper can run migrations. This also verifies all four
  // real identities and memberships without initializing or repairing them.
  const metadata = await getDemoSessionMetadata();
  check(metadata.instanceId === identity.instanceId && metadata.workspaceId === identity.workspaceId
    && metadata.workspaceSlug === identity.workspaceSlug);
  const marker = (await db.execute(`SELECT role_users_json FROM ${DEMO_MARKER_TABLE} WHERE id=1`)).rows[0];
  check(marker);
  const roles = JSON.parse(String(marker.role_users_json)) as Record<string, unknown>;
  check(DEMO_ROLE_ALIASES.every(role => roles[role] === identity.roleUsers[role]));
  const tenant = (await db.execute({ sql: `SELECT organization_id FROM ${TABLES.workspaceTenants} WHERE workspace_id=?`, args: [identity.workspaceId] })).rows[0];
  check(tenant?.organization_id === identity.organizationId);
  const receipt = (await db.execute({
    sql: "SELECT instance_id,workspace_id,status,lease,showcase_date FROM runory_demo_showcase WHERE version=?",
    args: [identity.showcaseVersion],
  })).rows[0];
  check(receipt?.instance_id === identity.instanceId && receipt.workspace_id === identity.workspaceId
    && receipt.status === "running" && receipt.lease === identity.showcaseLease && receipt.showcase_date === identity.showcaseDate);
}

/** Exact legacy-copy replacements only; field edits made by a person survive. */
async function cleanLegacyCopy(identity: DemoShowcaseIdentity, customer: Customer, technician: Row): Promise<void> {
  const ws = identity.workspaceId;
  const replace = async (object: string, id: string, fields: Record<string, [string, string]>) => runWithDatabaseTransaction(async () => {
    const current = await getRecord(ws, object, id);
    if (!current) return;
    const changes = Object.fromEntries(Object.entries(fields).filter(([key, [old]]) => current[key] === old).map(([key, [, next]]) => [key, next]));
    if (Object.keys(changes).length) await updateRecord(ws, object, id, changes);
  });
  await runWithDatabaseTransaction(async () => {
    const workspace = await queryOne<{ name: string }>(`SELECT name FROM ${TABLES.workspaces} WHERE id=?`, [ws]);
    if (workspace?.name === "Runory Demo") await updateWorkspaceName(ws, "Acme Service Co.", identity.roleUsers.owner);
  });
  await replace("company", String(customer.company.id), { name: ["Acme Facilities · Demo", "Northline Property Services"] });
  await replace("contact", String(customer.contact.id), { name: ["Maya Chen · Demo Customer", "Maya Chen"] });
  await runWithDatabaseTransaction(async () => {
    const contact = await getRecord(ws, "contact", String(customer.contact.id));
    if (contact && !contact.primary_company_id) await updateRecord(ws, "contact", String(contact.id), { primary_company_id: customer.company.id });
  });
  await replace("service_site", String(customer.site.id), { name: ["Acme Demo Service Site", "Northline Service Depot"],
    address: ["42 Demo Service Lane · Synthetic address", "42 Harbor Lane"], city: ["Demo City", "Fairview"], region: ["Demo Region", "North district"],
    access_notes: ["Synthetic scenario: reception grants access to the rooftop plant room.", "Check in at reception for access to the rooftop plant room."] });
  await replace("asset", String(customer.asset.id), { name: ["Rooftop HVAC Unit · Demo", "Rooftop HVAC Unit"] });
  await replace("technician", String(technician.id), { name: ["David Park · Demo", "David Park"],
    skills: ["HVAC, Electrical · Synthetic qualification profile", "HVAC, Electrical"], region: ["Demo service area", "North district"] });
  // Resources have no public mutation API. This approved infrastructure-only
  // CAS cannot rename a custom profile or change any assignment or identity.
  await batch([{ sql: `UPDATE ${TABLES.resources} SET display_name='David Park',updated_at=?
    WHERE id=? AND workspace_id=? AND user_id=? AND display_name='David Park · Demo Technician'`,
    args: [new Date().toISOString(), `res_${identity.roleUsers.technician}`, ws, identity.roleUsers.technician] }]);
  for (const [key, old, next] of [["TODAY", "Demo · Inspect rooftop cooling unit", "Inspect rooftop cooling unit"],
    ["HANDOFF", "Demo · Completed filter maintenance", "Filter maintenance"]]) {
    const orders = await getRecords(ws, "work_order", { filters: { work_order_number: `WO-DEMO-${key}` }, limit: 2 });
    check(orders.length <= 1);
    if (!orders.length) continue;
    await replace("work_order", String(orders[0].id), { title: [old, next],
      description: ["Synthetic field-service scenario for repeatable product review.", "Inspection and maintenance of the rooftop HVAC system."] });
    for (const visit of await getRecords(ws, "service_visit", { filters: { work_order_id: String(orders[0].id) } })) {
      await replace("service_visit", String(visit.id), { title: [old, next],
        notes: ["Synthetic Demo booking; no external calendar reservation.", "Check in at reception for access to the rooftop plant room."] });
    }
  }
}

const customerSpecs = [
  ["cedar", "Cedar Works", "Jordan Ellis", "Cedar Production Workshop", "18 Foundry Street", "West district", "Dust extraction motor", "Electrical", "Manufacturing", "Sign in with the shift lead before entering the workshop."],
  ["atlas", "Atlas Foods", "Priya Shah", "Atlas Cold Storage", "76 Market Road", "South district", "Walk-in refrigeration unit", "Refrigeration", "Food distribution", "Use the service entrance beside loading bay 2; follow food safety procedures."],
  ["lakeside", "Lakeside Offices", "Daniel Brooks", "Lakeside Business Centre", "9 Lake Avenue", "Central district", "Lobby air handling unit", "HVAC", "Commercial property", "Collect the plant-room key from the front desk."],
  ["harbor", "Harbor Retail Group", "Sofia Rivera", "Harbor Retail Centre", "55 Marina Way", "East district", "Storefront electrical panel", "Electrical", "Retail", "Call the duty manager on arrival; keep customer walkways clear."],
  ["maple", "Maple Learning Centre", "Chris Bennett", "Maple Education Campus", "24 Orchard Street", "West district", "Boiler circulation pump", "Plumbing", "Education", "Sign in at the reception office before accessing the service corridor."],
  ["brookfield", "Brookfield Logistics", "Avery Patel", "Brookfield Distribution Hub", "110 Depot Road", "South district", "Loading dock control panel", "Electrical", "Logistics", "Wear a high-visibility vest and use the marked pedestrian route."],
  ["summit", "Summit Fitness", "Emma Lewis", "Summit Wellness Club", "63 Summit Drive", "North district", "Studio ventilation system", "HVAC", "Leisure", "Coordinate noisy work with the club manager between scheduled classes."],
  ["rivergate", "Rivergate Hospitality", "Oliver Reed", "Rivergate Hotel", "7 Riverside Walk", "Central district", "Domestic hot-water pump", "Plumbing", "Hospitality", "Meet engineering staff at the rear service entrance."],
  ["greenfield", "Greenfield Studios", "Grace Kim", "Greenfield Creative Hub", "31 Willow Lane", "East district", "Split-system cooling unit", "HVAC", "Professional services", "Access is through reception; protect occupied recording rooms from noise."],
] as const;

const technicianSpecs = [
  ["mia-torres", "Mia Torres", "HVAC, Electrical, Preventive maintenance", "East district"],
  ["owen-clarke", "Owen Clarke", "Refrigeration, Electrical", "South district"],
  ["elena-rossi", "Elena Rossi", "HVAC, Controls", "Central district"],
  ["marcus-reed", "Marcus Reed", "Plumbing, Electrical", "West district"],
] as const;

type Scenario = { key: string; customer: number; tech: number; day: number; hour: number; minute?: number; title: string; state?: "active" | "completed"; invoice?: number; work?: string; result?: string; parts?: string };
const scenarios: Scenario[] = [
  { key: "101", customer: 0, tech: 0, day: 0, hour: 10, minute: 30, title: "Trace intermittent rooftop cooling fault", state: "active" },
  { key: "102", customer: 1, tech: 1, day: 0, hour: 8, minute: 30, title: "Inspect extraction motor vibration" },
  { key: "103", customer: 2, tech: 2, day: 0, hour: 9, title: "Check cold-room temperature drift" },
  { key: "104", customer: 3, tech: 3, day: 0, hour: 8, title: "Balance lobby ventilation airflow" },
  { key: "105", customer: 4, tech: 4, day: 0, hour: 9, minute: 30, title: "Inspect retail lighting circuit" },
  { key: "106", customer: 5, tech: 1, day: 0, hour: 10, minute: 30, title: "Review heating controls and pump noise" },
  { key: "107", customer: 6, tech: 2, day: 0, hour: 11, title: "Test loading dock interlock" },
  { key: "108", customer: 7, tech: 3, day: 0, hour: 10, title: "Service studio ventilation filters" },
  { key: "109", customer: 8, tech: 4, day: 0, hour: 12, title: "Investigate hot-water pressure fluctuation" },
  { key: "110", customer: 9, tech: 1, day: 0, hour: 14, title: "Complete seasonal cooling inspection" },
  { key: "111", customer: 0, tech: 3, day: 0, hour: 14, title: "Verify rooftop controller settings" },
  { key: "112", customer: 3, tech: 2, day: 0, hour: 14, title: "Inspect air-handler electrical connections" },
  { key: "113", customer: 1, tech: 0, day: -3, hour: 9, title: "Replace extraction fan contactor", state: "completed", invoice: 48500,
    work: "Replaced the worn fan contactor, tightened terminal connections, and cleaned the enclosure.", result: "Motor starts consistently. Three start-stop cycles passed with normal running current.", parts: "24 V fan contactor · 1" },
  { key: "114", customer: 3, tech: 0, day: -2, hour: 10, title: "Restore air-handler supply airflow", state: "completed", invoice: 72000,
    work: "Replaced loaded filters and reset the supply fan belt tension. Checked the controller schedule.", result: "Supply airflow and belt tension are within the service specification. No active controller alarms.", parts: "Pleated filter set · 2" },
  { key: "115", customer: 9, tech: 0, day: -1, hour: 14, title: "Clear cooling drain blockage", state: "completed",
    work: "Cleared the condensate drain, flushed the line, and reseated the drain-pan connection.", result: "A ten-minute drain test completed without leakage. Cooling operation remained stable.", parts: "Drain connector seal · 1" },
  { key: "116", customer: 2, tech: 2, day: 1, hour: 10, title: "Review refrigeration alarm history" },
  { key: "117", customer: 8, tech: 4, day: 2, hour: 9, title: "Service hot-water circulation pump" },
  { key: "118", customer: 7, tech: 3, day: 3, hour: 11, title: "Check studio ventilation performance" },
];

export async function seedDemoShowcase(identity: DemoShowcaseIdentity): Promise<Record<string, number>> {
  await assertDemoShowcaseLease(identity);
  if (identity.showcaseVersion === DEMO_OPERATIONS_VERSION) {
    const { seedDemoOperations } = await import("./demo-showcase-operations");
    return seedDemoOperations(identity);
  }
  // Infrastructure receipt only, created after the deployment/identity/lease
  // fence. Each row and its business creation commit together below.
  await db.execute(`CREATE TABLE IF NOT EXISTS runory_demo_showcase_records (
    version TEXT NOT NULL, instance_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
    fixture_key TEXT NOT NULL, object_key TEXT NOT NULL, record_id TEXT NOT NULL,
    PRIMARY KEY(version,workspace_id,fixture_key))`);
  const { workspaceId: ws, roleUsers } = identity;
  const key = (suffix: string) => `demo:${identity.instanceId}:${VERSION}:${suffix}`;
  const owner = { type: "user" as const, id: roleUsers.owner };
  const dispatcher = { type: "user" as const, id: roleUsers.dispatcher };
  const field = { type: "user" as const, id: roleUsers.technician };
  const ownerContext = createRequestContext({ workspaceId: ws, organizationId: identity.organizationId, organizationRole: "owner", workspaceRole: "admin",
    principal: { userId: roleUsers.owner, email: null, displayName: "Alex Morgan", authMethod: "session" } });

  // Stable base serial links the original customer, even on a previously
  // deployed instance whose company domain/name still has the old copy.
  const baseAssets = await getRecords(ws, "asset", { filters: { serial_number: "RUNORY-DEMO-HVAC-001" }, limit: 2 });
  check(baseAssets.length === 1);
  const baseAsset = baseAssets[0];
  const baseCompany = await getRecord(ws, "company", String(baseAsset.company_id));
  const baseSite = await getRecord(ws, "service_site", String(baseAsset.service_site_id));
  check(baseCompany && baseSite);
  const baseContact = await getRecord(ws, "contact", String(baseSite.primary_contact_id));
  const fixedTechnicians = await getRecords(ws, "technician", { filters: { user_id: roleUsers.technician }, limit: 2 });
  check(baseContact && fixedTechnicians.length === 1 && fixedTechnicians[0].resource_id === `res_${roleUsers.technician}`);
  const customers: Customer[] = [{ company: baseCompany, contact: baseContact, site: baseSite, asset: baseAsset }];
  const technicians: Row[] = [fixedTechnicians[0]];
  await cleanLegacyCopy(identity, customers[0], technicians[0]);
  // New proposals/booking notes must use the cleaned (or custom) current
  // copy, rather than copying the former deployed fixture's labels again.
  customers[0] = {
    company: (await getRecord(ws, "company", String(baseCompany.id)))!,
    contact: (await getRecord(ws, "contact", String(baseContact.id)))!,
    site: (await getRecord(ws, "service_site", String(baseSite.id)))!,
    asset: (await getRecord(ws, "asset", String(baseAsset.id)))!,
  };

  for (const [index, spec] of customerSpecs.entries()) {
    const [slug, name, contactName, siteName, address, region, assetName, assetType, industry, accessNotes] = spec;
    const phone = `+1202555${String(150 + index).padStart(4, "0")}`;
    const company = await record(identity, "company", "domain", `${slug}.runory.invalid`, {
      name, industry, phone, size: index % 2 ? "51–200" : "11–50", lifecycle_stage: "customer", source: "referral", address,
      notes: "Managed equipment maintenance and responsive repair service.",
    });
    const contact = await record(identity, "contact", "phone", phone, { name: contactName, primary_company_id: company.id, title: "Facilities coordinator", email: null });
    const site = await record(identity, "service_site", "address", address, { name: siteName, company_id: company.id,
      primary_contact_id: contact.id, city: "Fairview", region, access_notes: accessNotes, status: "active" });
    const asset = await record(identity, "asset", "serial_number", `ACME-${slug.toUpperCase()}-001`, { name: assetName,
      asset_type: assetType, company_id: company.id, service_site_id: site.id, status: "active", notes: "Service access and isolation procedure are recorded with the site." });
    check(contact.primary_company_id === company.id && site.company_id === company.id && asset.company_id === company.id && asset.service_site_id === site.id);
    customers.push({ company, contact, site, asset });
  }

  for (const [slug, name, skills, region] of technicianSpecs) {
    const resourceId = `res_demo_${createHash("sha256").update(`${identity.instanceId}:${slug}`).digest("hex").slice(0, 24)}`;
    // Resource provisioning has no public API. No identity, membership, token
    // or permission is created for these four schedule-only business records.
    await batch([{ sql: `INSERT INTO ${TABLES.resources}(id,workspace_id,resource_type,display_name,user_id,active,created_at,updated_at)
      VALUES(?,?,'technician',?,NULL,1,?,?) ON CONFLICT(id) DO NOTHING`, args: [resourceId, ws, name, identity.createdAt, identity.createdAt] }]);
    const resource = await queryOne<{ workspace_id: string; user_id: string | null }>(`SELECT workspace_id,user_id FROM ${TABLES.resources} WHERE id=?`, [resourceId]);
    check(resource?.workspace_id === ws && resource.user_id === null);
    const technician = await record(identity, "technician", "email", `${slug}@runory.invalid`, { name, skills, region,
      availability_status: "available", user_id: null, resource_id: resourceId });
    check(!technician.user_id && technician.resource_id === resourceId);
    technicians.push(technician);
  }

  for (const scenario of scenarios) {
    const customer = customers[scenario.customer];
    let order = await record(identity, "work_order", "work_order_number", `WO-ACME-${scenario.key}`, {
      title: scenario.title, description: `${scenario.title} at ${String(customer.site.name)}. Confirm safe access before starting work.`,
      company_id: customer.company.id, contact_id: customer.contact.id, asset_id: customer.asset.id, service_site_id: customer.site.id,
      status: "new", priority: scenario.state === "active" ? "high" : "medium", source: "manual", aggregate_version: 1,
    });
    const orderId = String(order.id);
    const freshOrder = async () => { const value = await getRecord(ws, "work_order", orderId); check(value); return value; };
    if (order.status === "new") {
      await triageWorkOrder(ws, orderId, dispatcher, Number(order.aggregate_version), undefined, key(`${scenario.key}:triage`));
      order = await freshOrder();
    }
    let visits = await getRecords(ws, "service_visit", { filters: { work_order_id: orderId }, limit: 2 });
    check(visits.length <= 1);
    if (!visits.length) {
      await createVisit(ws, orderId, dispatcher, Number(order.aggregate_version), { title: scenario.title, technicianId: String(technicians[scenario.tech].id),
        scheduledStart: at(identity.showcaseDate, scenario.day, scenario.hour, scenario.minute),
        scheduledEnd: at(identity.showcaseDate, scenario.day, scenario.hour + 1, scenario.minute), notes: String(customer.site.access_notes ?? "Check in with the site contact.") }, key(`${scenario.key}:dispatch`));
      visits = await getRecords(ws, "service_visit", { filters: { work_order_id: orderId }, limit: 2 });
    }
    check(visits.length === 1);
    if (!scenario.state) continue;
    // Only David's genuine account performs field work; unbound technician
    // resources never receive fabricated completions or user credentials.
    check(scenario.tech === 0);
    let visit = visits[0];
    const visitId = String(visit.id);
    const freshVisit = async () => { const value = await getRecord(ws, "service_visit", visitId); check(value); return value; };
    order = await freshOrder();
    if (order.status === "planned") await startWorkOrder(ws, orderId, dispatcher, Number(order.aggregate_version), key(`${scenario.key}:start`));
    if (visit.status === "scheduled") {
      await startTravel(ws, visitId, field, Number(visit.aggregate_version), key(`${scenario.key}:travel`));
      visit = await freshVisit();
    }
    if (visit.status === "en_route") {
      await arriveOnSite(ws, visitId, field, Number(visit.aggregate_version), key(`${scenario.key}:arrive`));
      visit = await freshVisit();
    }
    if (scenario.state === "active") continue;
    const item = await queryOne<{ id: string; status: string; version: number; binding_id: string; form_definition_id: string; form_version_id: string }>(
      `SELECT item.id,item.status,item.version,requirement.binding_id,requirement.form_definition_id,requirement.form_version_id
       FROM ${TABLES.workItems} item JOIN ${TABLES.visitExecutionRequirements} requirement ON requirement.workspace_id=item.workspace_id AND requirement.id=item.step_id
       WHERE item.workspace_id=? AND item.subject_id=? AND item.subject_type='service_visit'`, [ws, visitId]);
    check(item);
    let submission = await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.formSubmissions} WHERE workspace_id=? AND subject_type='service_visit' AND subject_id=? AND status='submitted' ORDER BY submitted_at DESC LIMIT 1`, [ws, visitId]);
    if (!submission) {
      const result = await submitForm(ws, { formDefinitionId: item.form_definition_id, formVersionId: item.form_version_id, bindingId: item.binding_id,
        workItemId: item.id, subjectType: "service_visit", subjectId: visitId, submittedBy: roleUsers.technician,
        answers: { work_performed: scenario.work!, test_result: scenario.result!, parts_used: scenario.parts! } }, key(`${scenario.key}:submit`));
      submission = { id: result.submissionId };
    }
    if (item.status !== "completed") await completeWorkItem(ws, item.id, field, item.version, undefined, key(`${scenario.key}:deliverable`));
    if (visit.status === "on_site") await completeVisit(ws, visitId, field, Number(visit.aggregate_version), key(`${scenario.key}:complete-visit`));
    const draft = await queryOne(`SELECT 1 FROM ${TABLES.fieldReportDrafts} WHERE workspace_id=? AND work_order_id=? AND submission_id=?`, [ws, orderId, submission.id]);
    if (!draft) await actOnFieldHandoff(ownerContext, orderId, { action: "prepare", submissionId: submission.id });
    order = await freshOrder();
    if (order.status === "in_progress") await completeWorkOrder(ws, orderId, owner, Number(order.aggregate_version), "Service completed and field findings recorded.", key(`${scenario.key}:complete-order`));
    if (scenario.invoice && !(await getRecords(ws, "invoice", { filters: { work_order_id: orderId }, limit: 1 })).length) {
      await issueInvoiceFromWorkOrder(ws, orderId, owner, { totalMinor: scenario.invoice, currency: "USD",
        dueAt: at(identity.showcaseDate, 14, 17), memo: "Service completed; awaiting customer payment." }, key(`${scenario.key}:invoice`));
    }
  }

  // Quotes remain draft or awaiting a real Owner review. No customer acceptance,
  // signature, delivery, or payment is invented to make the UI look complete.
  for (const [index, customerIndex] of [0, 2, 4, 7, 8].entries()) {
    const customer = customers[customerIndex];
    const commandId = key(`quote:${index}:create`);
    const prior = await queryOne<{ aggregate_id: string }>(`SELECT aggregate_id FROM ${TABLES.commandExecutions} WHERE workspace_id=? AND command_id=? AND status='succeeded'`, [ws, commandId]);
    const quoteId = prior?.aggregate_id ?? String((await createQuoteDraft(ws, { title: `${String(customer.company.name)} — planned service proposal`,
      companyId: String(customer.company.id), contactId: String(customer.contact.id), currency: "USD" }, owner, commandId)).aggregate.id);
    let quote = await getRecord(ws, "quote", quoteId);
    check(quote);
    const lines = [{ description: `Inspection and diagnostics — ${String(customer.asset.name)}`, quantity: 2, unit: "hour", unit_price: 125, sort_order: 0 },
      { description: "Replacement parts and planned maintenance materials", quantity: 1, unit: "kit", unit_price: 180 + index * 65, sort_order: 1 }];
    for (const [lineIndex, line] of lines.entries()) {
      const lineCommand = key(`quote:${index}:line:${lineIndex}`);
      if (await queryOne(`SELECT 1 FROM ${TABLES.commandExecutions} WHERE workspace_id=? AND command_id=? AND status='succeeded'`, [ws, lineCommand])) continue;
      if (quote.status !== "draft") break;
      await addQuoteLine(ws, quoteId, owner, Number(quote.aggregate_version), line, lineCommand);
      quote = (await getRecord(ws, "quote", quoteId))!;
    }
    if (index >= 3 && quote.status === "draft") await submitForApproval(ws, quoteId, owner, Number(quote.aggregate_version), key(`quote:${index}:review`));
  }

  for (const [index, customerIndex] of [2, 4, 6, 8].entries()) {
    const customer = customers[customerIndex];
    const providerCallId = key(`call:${index}`);
    const existing = await getRecords(ws, "voice_call", { filters: { provider_call_id: providerCallId }, limit: 1 });
    if (existing[0]?.work_order_id) continue;
    // Never enqueue a real notification if someone added an email after an
    // interrupted build. Nothing in this fixture changes their contact edit.
    const contact = await getRecord(ws, "contact", String(customer.contact.id));
    check(contact && !String(contact.email ?? "").trim());
    await upsertVoiceCall(ws, { providerCallId, callerPhone: String(contact.phone) });
    const issue = `${String(customer.asset.name)} needs a diagnostic visit`;
    await ingestVoiceEvent(ws, { eventId: key(`call:${index}:analyzed`), providerCallId, eventType: "call_analyzed", status: "analyzed", sequence: 1,
      startedAt: at(identity.showcaseDate, 0, 8 + index, 5), endedAt: at(identity.showcaseDate, 0, 8 + index, 7), durationSeconds: 120,
      transcript: `${String(contact.name)}: We need help with the ${String(customer.asset.name).toLowerCase()}. Agent: I found ${String(customer.site.name)} and your contact details. I have captured the issue for the service coordinator to confirm a technician and visit time.`,
      summary: `${String(customer.company.name)} requested equipment diagnostics. Existing contact and site matched; the service coordinator will confirm availability.` });
    const result = await createVoiceWorkOrder(ws, { providerCallId, callerPhone: String(contact.phone), contactName: String(contact.name),
      serviceAddress: String(customer.site.address), serviceCategory: String(customer.asset.asset_type), issueDescription: issue, urgency: index === 0 ? "high" : "medium",
      confirmedFields: ["serviceAddress", "serviceCategory", "urgency", "issueDescription"] },
    { provider: "retell", providerCallId, integrationPrincipalId: key("synthetic-intake") }, key(`call:${index}:intake`));
    const order = await getRecord(ws, "work_order", String(result.workOrderId));
    check(order);
    if (!order.company_id && !order.asset_id) await updateRecord(ws, "work_order", String(order.id), { company_id: customer.company.id, asset_id: customer.asset.id });
  }

  // Report actual tenant contents, including the preserved original scenario.
  const counts: Record<string, number> = {};
  for (const [label, object] of Object.entries({ customers: "company", technicians: "technician", workOrders: "work_order", visits: "service_visit", quotes: "quote", invoices: "invoice", calls: "voice_call" })) {
    counts[label] = Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${businessTable(object)} WHERE workspace_id=?`, [ws]))?.count ?? 0);
  }
  counts.fieldRecords = Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.formSubmissions} WHERE workspace_id=? AND status='submitted'`, [ws]))?.count ?? 0);
  counts.reportDrafts = Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.fieldReportDrafts} WHERE workspace_id=? AND report_id IS NULL`, [ws]))?.count ?? 0);
  return counts;
}
