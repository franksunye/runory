// Acme's connected operating history and bounded daily sample activity.
// All records are synthetic; lifecycle changes use ordinary human commands.
// A completed fixture unit and its binding commit together. Retrying never
// advances, rewrites, reschedules or recreates a unit a reviewer already saw.
import { createRequestContext } from "./context";
import { TABLES, businessTable } from "./contracts";
import { execute, queryAll, queryOne, runInTransaction, runWithDatabaseTransaction } from "./db";
import { DEMO_OPERATIONS_VERSION, DEMO_SHOWCASE_VERSION, DemoShowcaseError, readReadyDemoIdentity, type DemoShowcaseIdentity } from "./demo-showcase-provision";
import { assertDemoShowcaseLease } from "./demo-showcase-fixture";
import { DEMO_BUSINESS_TIMEZONE, DEMO_IMPORT_TABLE, DEMO_OPERATING_TABLE, demoBusinessDate, type DemoOperatingIdentity } from "./demo-operations-maintenance";
import { isDemoDeploymentConfigured } from "./demo-session";
import { createRecord, getRecord, getRecords, updateRecord } from "./metadata";
import { arriveOnSite, completeVisit, completeWorkOrder, createVisit, startTravel, startWorkOrder, triageWorkOrder } from "./fsm-commands";
import { submitForm } from "./forms";
import { approvalDecide, completeWorkItem } from "./workflow";
import { actOnFieldHandoff } from "./field-handoff";
import { issueInvoiceFromWorkOrder } from "./invoice-commands";
import { acceptQuote, addQuoteLine, convertToWorkOrder, createQuoteDraft, markSent, submitForApproval } from "./quote-commands";
import { ingestVoiceEvent, upsertVoiceCall } from "./voice-intake";
import { actOnCallFollowUps } from "./voice-follow-up";
import { assignPackPermissionGroup, getPackPermissionGroups } from "./permission-groups";
import { writeAuditEvent } from "./audit-service";
import "./system-command-executors";

type Row = Record<string, unknown>;
type Identity = DemoShowcaseIdentity | DemoOperatingIdentity;
type Customer = { company: Row; contact: Row; site: Row; asset: Row };
type Business = { customers: Customer[]; technicians: Row[]; products?: Row[]; books?: Row[]; referenceDate?: string };
const VERSION = DEMO_OPERATIONS_VERSION;
function check(value: unknown): asserts value { if (!value) throw new DemoShowcaseError("INSTANCE_MISMATCH"); }
function commandKey(identity: Identity, key: string) { return `demo:${identity.instanceId}:${VERSION}:${key}`; }
function addDays(date: string, days: number) { return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10); }
function at(date: string, minutes: number) { return new Date(Date.parse(`${date}T00:00:00+08:00`) + minutes * 60_000).toISOString(); }
function ordinal(date: string) { return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000); }
function weekday(date: string) { return new Date(`${date}T12:00:00Z`).getUTCDay(); }
function originalTime(date: string, minutes = 10 * 60) { return new Date(Math.min(Date.parse(at(date, minutes)), Date.now())).toISOString(); }
function later(first: string, second: string) { return first > second ? first : second; }
const importNotice = "Imported sample business history.";
function ownerContext(identity: Identity) { return createRequestContext({ workspaceId: identity.workspaceId, organizationId: identity.organizationId,
  organizationRole: "owner", workspaceRole: "admin", principal: { userId: identity.roleUsers.owner, email: null, displayName: "Alex Morgan", authMethod: "session" } }); }

/** Called inside every atomic business unit, including after lease takeover.
 * An expired worker can finish no further unit, even if its process resumes. */
async function writeFence(identity: Identity) {
  check(isDemoDeploymentConfigured() && process.env.RUNORY_DEMO_SHOWCASE_VERSION === VERSION
    && process.env.RUNORY_DEMO_INSTANCE_ID === identity.instanceId);
  const actual = await runInTransaction(tx => readReadyDemoIdentity(tx, process.env));
  check(actual.workspaceId === identity.workspaceId && actual.createdAt === identity.createdAt);
  const receipt = await queryOne<{ status: string; lease: string | null }>(
    "SELECT status,lease FROM runory_demo_showcase WHERE version=? AND instance_id=? AND workspace_id=?",
    [VERSION, identity.instanceId, identity.workspaceId]);
  if ("showcaseLease" in identity) check(receipt?.status === "running" && receipt.lease === identity.showcaseLease);
  else {
    check(receipt?.status === "ready" && !receipt.lease);
    const lease = await queryOne(`SELECT 1 FROM ${DEMO_OPERATING_TABLE} WHERE version=? AND instance_id=? AND workspace_id=?
      AND lease=? AND target_date=? AND lease_expires_at>?`,
    [VERSION, identity.instanceId, identity.workspaceId, identity.operatingLease, identity.operatingDate, Date.now()]);
    if (!lease) throw new DemoShowcaseError("BUSY");
  }
}

type ImportedDates = { createdAt: string; updatedAt?: string; fields?: Record<string, string> };
type ImportNewRecord = (object: string, id: string, dates: ImportedDates) => Promise<void>;

/** A private import capability for one newly-created fixture transaction.
 * Rowid high-water marks are captured before its callback. They cannot select
 * a v1 record, an earlier v2 unit, a user's record, or a retry's bound record.
 * Only business dates are imported; commands, audit, events and submitted
 * evidence keep their actual execution timestamps. No public API accepts it. */
async function newUnitImporter(identity: Identity, fixtureKey: string, object: string): Promise<ImportNewRecord> {
  const related: Record<string, string[]> = {
    company: ["company", "contact", "service_site", "asset"],
    deal: ["deal", "quote", "quote_line"],
    work_order: ["work_order", "service_visit", "deal", "quote", "quote_line", "invoice"],
    quote: ["quote", "quote_line"],
    voice_call: ["voice_call", "voice_follow_up"],
  };
  const allowed = related[object] ?? [object];
  const checkpoints = await queryAll<{ object_key: string; high_water: number }>(allowed.map(key =>
    `SELECT '${key}' AS object_key,COALESCE(MAX(rowid),0) AS high_water FROM ${businessTable(key)}`).join(" UNION ALL "));
  const dateFields: Record<string, string[]> = { work_order: ["completed_at"], service_visit: ["actual_start", "actual_end"],
    quote: ["approved_at", "accepted_at", "locked_at"], invoice: ["issued_at"] };
  return async (objectKey, id, dates) => {
    const checkpoint = checkpoints.find(item => item.object_key === objectKey); check(checkpoint);
    const createdAt = dates.createdAt, updatedAt = dates.updatedAt ?? createdAt, fields = dates.fields ?? {};
    check([createdAt, updatedAt, ...Object.values(fields)].every(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value)
      && createdAt <= updatedAt && updatedAt <= new Date().toISOString()
      && Object.keys(fields).every(key => (dateFields[objectKey] ?? []).includes(key)));
    const changed = await queryOne<{ id: string }>(`UPDATE ${businessTable(objectKey)} SET created_at=?,updated_at=?${Object.keys(fields).map(key => `,${key}=?`).join("")}
      WHERE workspace_id=? AND id=? AND rowid>? AND NOT EXISTS (SELECT 1 FROM ${DEMO_IMPORT_TABLE} p WHERE p.workspace_id=? AND p.object_key=? AND p.record_id=?) RETURNING id`,
    [createdAt, updatedAt, ...Object.values(fields), identity.workspaceId, id, checkpoint.high_water, identity.workspaceId, objectKey, id]);
    check(changed?.id === id);
    await execute(`INSERT INTO ${DEMO_IMPORT_TABLE}(version,instance_id,workspace_id,fixture_key,object_key,record_id,source_created_at,source_updated_at,business_dates_json,imported_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, [VERSION, identity.instanceId, identity.workspaceId, fixtureKey, objectKey, id, createdAt, updatedAt, JSON.stringify(fields), new Date().toISOString()]);
  };
}

async function once(identity: Identity, fixtureKey: string, object: string, create: (importNew: ImportNewRecord) => Promise<Row>): Promise<{ row: Row; created: boolean }> {
  return runWithDatabaseTransaction(async () => {
    await writeFence(identity);
    const binding = await queryOne<{ instance_id: string; object_key: string; record_id: string }>(
      "SELECT instance_id,object_key,record_id FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND fixture_key=?",
      [VERSION, identity.workspaceId, fixtureKey]);
    if (binding) {
      check(binding.instance_id === identity.instanceId && binding.object_key === object);
      const row = await getRecord(identity.workspaceId, object, binding.record_id);
      // Deleting a sample is an intentional review action, never a request for
      // the maintenance job to resurrect it. Keep the binding as its receipt.
      return { row: row ?? { id: binding.record_id, deleted: true }, created: false };
    }
    const row = await create(await newUnitImporter(identity, fixtureKey, object));
    check(row.id);
    await execute("INSERT INTO runory_demo_showcase_records(version,instance_id,workspace_id,fixture_key,object_key,record_id) VALUES(?,?,?,?,?,?)",
      [VERSION, identity.instanceId, identity.workspaceId, fixtureKey, object, String(row.id)]);
    return { row, created: true };
  });
}

async function record(identity: Identity, key: string, object: string, data: Row, dates?: ImportedDates): Promise<Row> {
  return (await once(identity, key, object, async importNew => {
    const created = await createRecord(identity.workspaceId, object, data);
    if (dates) await importNew(object, String(created.id), dates);
    const persisted = await getRecord(identity.workspaceId, object, String(created.id));
    check(persisted);
    return persisted;
  })).row;
}

async function v1Record(identity: Identity, object: string, key: string, value: string): Promise<Row | null> {
  const binding = await queryOne<{ instance_id: string; object_key: string; record_id: string }>(
    "SELECT instance_id,object_key,record_id FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND fixture_key=?",
    [DEMO_SHOWCASE_VERSION, identity.workspaceId, `${object}:${key}:${value}`]);
  check(binding?.instance_id === identity.instanceId && binding.object_key === object);
  // The immutable binding must belong to this instance, but its business row
  // may have been legitimately deleted. Never repair or recreate that row.
  return (await getRecord(identity.workspaceId, object, binding.record_id)) ?? null;
}

async function loadBusiness(identity: Identity): Promise<Business> {
  const ws = identity.workspaceId;
  const originalOrder = await v1Record(identity, "work_order", "work_order_number", "WO-ACME-101");
  const originalAsset = originalOrder ? await getRecord(ws, "asset", String(originalOrder.asset_id)) : null;
  const assets: Row[] = originalAsset ? [originalAsset] : [];
  for (const slug of ["cedar", "atlas", "lakeside", "harbor", "maple", "brookfield", "summit", "rivergate", "greenfield"]) {
    const asset = await v1Record(identity, "asset", "serial_number", `ACME-${slug.toUpperCase()}-001`);
    if (asset) assets.push(asset);
  }
  const customers: Customer[] = [];
  for (const asset of assets) {
    const company = await getRecord(ws, "company", String(asset.company_id));
    const site = await getRecord(ws, "service_site", String(asset.service_site_id));
    const contact = site ? await getRecord(ws, "contact", String(site.primary_contact_id)) : null;
    if (company && site && contact && site.company_id === company.id) customers.push({ company, site, contact, asset });
  }
  // Binding IDs remain stable when a reviewer renames a customer. Deleted
  // imported customers are skipped, never re-created for the daily worker.
  const imported = await queryAll<{ record_id: string; instance_id: string }>("SELECT record_id,instance_id FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND object_key='company' AND fixture_key LIKE 'customer:%' ORDER BY fixture_key", [VERSION, ws]);
  for (const item of imported) {
    check(item.instance_id === identity.instanceId);
    const company = await getRecord(ws, "company", item.record_id); if (!company) continue;
    const [asset] = await getRecords(ws, "asset", { filters: { company_id: String(company.id) }, limit: 1 }); if (!asset) continue;
    const site = await getRecord(ws, "service_site", String(asset.service_site_id));
    const contact = site ? await getRecord(ws, "contact", String(site.primary_contact_id)) : null;
    if (site && contact && site.company_id === company.id) customers.push({ company, site, contact, asset });
  }
  const fixed = await getRecords(ws, "technician", { filters: { user_id: identity.roleUsers.technician }, limit: 2 });
  check(fixed.length <= 1 && (!fixed[0] || fixed[0].resource_id === `res_${identity.roleUsers.technician}`));
  const candidates = [...fixed];
  for (const slug of ["mia-torres", "owen-clarke", "elena-rossi", "marcus-reed"]) {
    const technician = await v1Record(identity, "technician", "email", `${slug}@runory.invalid`);
    if (technician) candidates.push(technician);
  }
  const activeResources = new Set((await queryAll<{ id: string }>(`SELECT id FROM ${TABLES.resources} WHERE workspace_id=? AND active=1`, [ws])).map(row => row.id));
  const technicians = candidates.filter(row => activeResources.has(String(row.resource_id)) && row.availability_status !== "off_duty");
  if (!customers.length || !technicians.length) throw new DemoShowcaseError("NO_SAMPLE_RESOURCES");
  return { customers, technicians };
}

const customerSpecs = [
  ["Westhaven Offices", "Iris Bennett", "Westhaven Business Center", "220 Market Street", "Commercial property"],
  ["Oakridge Food Group", "Daniel Brooks", "Oakridge Production Kitchen", "47 Mill Road", "Food production"],
  ["Pinecrest Learning", "Sophie Turner", "Pinecrest Learning Center", "18 School Lane", "Education"],
  ["Northline Logistics", "Ethan Cole", "Northline Distribution Hub", "330 Depot Avenue", "Logistics"],
  ["Willow Creek Hotel", "Amelia Ross", "Willow Creek Hotel", "92 Riverside Drive", "Hospitality"],
  ["Silverstone Retail", "Lucas Hayes", "Silverstone Shopping Arcade", "75 High Street", "Retail"],
  ["Redwood Fitness", "Grace Patel", "Redwood Fitness Club", "14 Park Avenue", "Fitness"],
  ["Eastbank Medical", "Noah Ellis", "Eastbank Clinic", "210 Health Way", "Healthcare"],
  ["Rosewood Living", "Chloe Adams", "Rosewood Assisted Living", "26 Garden Road", "Residential care"],
  ["Meadowfield Foods", "Jack Hughes", "Meadowfield Cold Store", "66 Orchard Lane", "Food distribution"],
  ["Kingsley Studios", "Lily Foster", "Kingsley Creative Studios", "43 Foundry Street", "Creative workspace"],
  ["Birchwood Engineering", "Leo Sanders", "Birchwood Workshop", "105 Industrial Way", "Engineering"],
  ["Stonebridge Hospitality", "Eva Cooper", "Stonebridge Conference Center", "9 Bridge Street", "Hospitality"],
  ["Hillcrest Community", "Mason Ward", "Hillcrest Community Hall", "38 Hill Road", "Community services"],
  ["Fairway Market", "Zoe Murphy", "Fairway Food Market", "53 Station Road", "Retail"],
  ["Elm Court Property", "Henry Bell", "Elm Court Offices", "82 Elm Avenue", "Commercial property"],
  ["Clearwater Sports", "Isla Reed", "Clearwater Sports Center", "12 Lake Road", "Leisure"],
  ["Brighton Workshops", "Oliver Scott", "Brighton Maker Center", "71 Workshop Lane", "Manufacturing"],
  ["Crescent Arts", "Maya Evans", "Crescent Arts Center", "29 Crescent Street", "Arts and culture"],
  ["Hawthorne Foods", "Oscar Gray", "Hawthorne Food Hall", "150 Hawthorne Road", "Food service"],
  ["Seabrook Offices", "Ella Price", "Seabrook Business Park", "24 Coast Road", "Commercial property"],
  ["Parkside Care", "Finn Carter", "Parkside Care Center", "63 Parkside Avenue", "Residential care"],
] as const;
const customerOffsets = [-89, -89, -86, -81, -76, -70, -65, -59, -54, -48, -43, -37, -32, -26, -21, -18, -13, -11, -8, -6, -3, -1];

async function addCustomer(identity: Identity, date: string, key: string, index: number, extension = "") {
  return once(identity, `customer:${key}`, "company", async importNew => {
    const spec = customerSpecs[index % customerSpecs.length], [companyName, contactName, siteName, street, industry] = spec;
    const ws = identity.workspaceId, createdAt = originalTime(date, 9 * 60), phone = `+1202555${String(100 + index % 40).padStart(4, "0")}`;
    const company = await createRecord(ws, "company", { name: `${companyName}${extension}`, domain: `acme-${key.replaceAll(":", "-")}.runory.invalid`, phone,
      industry, size: index % 3 ? "11–50" : "51–200", lifecycle_stage: "customer", source: "referral", owner: identity.roleUsers.owner,
      address: `${street}, Fairview`, notes: `Commercial maintenance agreement; facilities access is coordinated before every visit. ${importNotice}` });
    const contact = await createRecord(ws, "contact", { name: contactName, primary_company_id: company.id, phone, email: null,
      title: "Facilities manager", owner: identity.roleUsers.owner, lifecycle_stage: "customer", notes: "Primary contact for equipment service and site access." });
    const site = await createRecord(ws, "service_site", { name: `${siteName}${extension}`, company_id: company.id, primary_contact_id: contact.id,
      address: `${street}, Fairview`, city: "Fairview", region: ["North", "East", "Central", "West"][index % 4],
      access_notes: "Check in at reception. The facilities contact holds the equipment-room access key.", status: "active" });
    const asset = await createRecord(ws, "asset", { name: ["Rooftop air-handling unit", "Extraction fan assembly", "Cold-room refrigeration unit", "Heating circulation pump"][index % 4],
      serial_number: `ACME-HISTORY-${key.toUpperCase().replaceAll(":", "-")}`, asset_type: index % 4 === 2 ? "refrigeration" : "hvac",
      company_id: company.id, service_site_id: site.id, installed_at: addDays(date, -365 - index * 17), status: "active", notes: "Service history and access notes are retained with this equipment." });
    for (const [object, row] of [["company", company], ["contact", contact], ["service_site", site], ["asset", asset]] as const)
      await importNew(object, String(row.id), { createdAt });
    return (await getRecord(ws, "company", String(company.id)))!;
  });
}

function eligibleCustomer(business: Business, createdAt: string, salt: number): Customer {
  const eligible = business.customers.filter(item => String(item.company.created_at) <= createdAt);
  check(eligible.length > 0);
  return eligible[((salt % eligible.length) + eligible.length) % eligible.length];
}

const serviceTitles = ["Inspect rooftop controls and airflow", "Check extraction motor and belt drive", "Service cold-room door seals",
  "Inspect air-handler filters and controls", "Test emergency lighting circuits", "Service heating circulation pump",
  "Inspect loading dock safety interlock", "Balance studio ventilation airflow", "Check hot-water pump seals", "Service cooling drain and filters"];
const serviceResults = ["Airflow is stable and the controller completed its scheduled cycle without an alarm.",
  "Motor current is within the equipment rating; belt alignment and guarded restart checks passed.",
  "Door seals close evenly and the room temperature is stable after the operating check.",
  "Filters are seated correctly; supply airflow and controller response are normal.",
  "Lighting test passed and the inspected circuits are correctly identified.",
  "Circulation is steady with no abnormal pump vibration or visible leakage.",
  "The safety interlock stopped and restarted the dock controls as expected.",
  "Airflow is balanced across the occupied studio and no active alarms remain.",
  "Hot-water circulation is steady and the inspected seals remained dry during testing.",
  "The condensate drain flows freely and cooling operation remained stable during testing."];

async function availableSlot(identity: Identity, resourceId: string, date: string, duration: number, slot: number) {
  const occupied = await queryAll<{ start_at: string; end_at: string }>(`SELECT start_at,end_at FROM ${TABLES.scheduleEntries}
    WHERE workspace_id=? AND resource_id=? AND status!='cancelled' AND start_at<? AND end_at>?`,
  [identity.workspaceId, resourceId, at(addDays(date, 1), 0), at(date, 0)]);
  const starts = [8 * 60, 10 * 60, 13 * 60, 15 * 60, 8 * 60 + 30, 11 * 60 + 30, 14 * 60 + 30];
  const rotated = [...starts.slice(slot % starts.length), ...starts.slice(0, slot % starts.length)];
  for (const start of rotated) {
    const startAt = at(date, start), endAt = at(date, start + duration);
    if (!occupied.some(item => item.start_at < endAt && item.end_at > startAt)) return { startAt, endAt };
  }
  // Respect a reviewer filling the schedule; leave the existing schedule
  // intact and retry another day instead of forcing an overlapping booking.
  throw new DemoShowcaseError("BUSY");
}

async function addService(identity: Identity, business: Business, date: string, slot: number, completed: boolean, report: boolean, invoice: boolean, quoted = false): Promise<boolean> {
  const key = `service:${date}:${slot}`;
  return (await once(identity, key, "work_order", async importNew => {
    const ws = identity.workspaceId, day = ordinal(date), today = "operatingDate" in identity ? identity.operatingDate : business.referenceDate ?? demoBusinessDate();
    const sourceDate = "operatingDate" in identity ? addDays(today, slot < 2 ? -1 : 0) : date <= today ? addDays(date, -1 - slot % 2) : addDays(today, -(day + slot) % 8);
    const earliest = business.customers.map(item => String(item.company.created_at)).sort()[0];
    let createdAt = later(originalTime(sourceDate), earliest);
    const dealCreatedAt = originalTime(addDays(date, -8));
    const customer = eligibleCustomer(business, quoted ? dealCreatedAt : createdAt, day + slot * 3);
    const technician = business.technicians[(day + slot) % business.technicians.length];
    const duration = [90, 60, 120, 75, 90][slot];
    const window = await availableSlot(identity, String(technician.resource_id), date, duration, slot);
    const isCompleted = completed && window.endAt <= new Date().toISOString();
    const owner = { type: "user" as const, id: identity.roleUsers.owner };
    const dispatcher = { type: "user" as const, id: identity.roleUsers.dispatcher };
    const equipment = String(customer.asset.name).toLowerCase();
    const serviceIndex = /extraction|fan assembly/.test(equipment) ? 1 : /cold|refrig/.test(equipment) ? 2
      : /hot-water/.test(equipment) ? 8 : /heating|pump/.test(equipment) ? 5 : /lighting|electrical/.test(equipment) ? 4
        : /interlock|dock/.test(equipment) ? 6 : /studio/.test(equipment) ? 7 : 0;
    const title = serviceTitles[serviceIndex];
    let order: Row;
    if (quoted) {
      check(isCompleted && business.products && business.books);
      const acceptedAt = at(addDays(date, -3), 10 * 60);
      const deal = await createRecord(ws, "deal", { name: `${String(customer.company.name)} — ${title.toLowerCase()}`,
        stage: "won", amount: 545, currency: "USD", probability: 100, expected_close_date: addDays(date, -3),
        company_id: customer.company.id, primary_contact_id: customer.contact.id, owner: identity.roleUsers.owner,
        source: "existing customer", notes: `Agreed equipment service scope, now delivered through the linked Quote and Work Order. ${importNotice}` });
      const result = await createQuoteDraft(ws, { title: `${String(customer.company.name)} — planned equipment service`, companyId: String(customer.company.id),
        contactId: String(customer.contact.id), dealId: String(deal.id), priceBookId: String(business.books[0].id), currency: "USD" }, owner, commandKey(identity, `${key}:quote-create`));
      const quoteId = String(result.aggregate.id), quoteCreatedAt = at(addDays(date, -6), 11 * 60);
      const freshQuote = async () => { const row = await getRecord(ws, "quote", quoteId); check(row); return row; };
      await updateRecord(ws, "quote", quoteId, { quote_number: `Q-ACME-${date.replaceAll("-", "")}-${slot + 1}`,
        title: `${String(customer.company.name)} — planned equipment service`, service_site_id: customer.site.id, asset_id: customer.asset.id,
        valid_until: addDays(date, 24), owner: identity.roleUsers.owner, terms: "Valid for 30 days from the proposal date. Planned service and consumables are included.", notes: importNotice });
      for (const [lineIndex, productIndex] of [0, 7].entries()) {
        const product = business.products[productIndex]; check(product && !product.deleted);
        await addQuoteLine(ws, quoteId, owner, Number((await freshQuote()).aggregate_version), { product_service_id: String(product.id),
          description: lineIndex ? String(product.name) : title, quantity: lineIndex ? 2 : 3, unit: String(product.unit),
          unit_price: Number(product.default_price), sort_order: lineIndex }, commandKey(identity, `${key}:quote-line:${lineIndex}`));
      }
      await submitForApproval(ws, quoteId, owner, Number((await freshQuote()).aggregate_version), commandKey(identity, `${key}:quote-review`));
      const approval = await queryOne<{ id: string; version: number }>(`SELECT id,version FROM ${TABLES.workItems}
        WHERE workspace_id=? AND subject_type='quote' AND subject_id=? AND kind='approval' AND status IN ('ready','active')`, [ws, quoteId]); check(approval);
      await approvalDecide(ws, approval.id, owner, "approved", importNotice, Number(approval.version), commandKey(identity, `${key}:quote-approve`));
      check((await freshQuote()).status === "approved");
      await markSent(ws, quoteId, owner, Number((await freshQuote()).aggregate_version), commandKey(identity, `${key}:quote-record-sent`));
      await acceptQuote(ws, quoteId, owner, Number((await freshQuote()).aggregate_version), commandKey(identity, `${key}:quote-record-accept`));
      await convertToWorkOrder(ws, quoteId, owner, Number((await freshQuote()).aggregate_version), commandKey(identity, `${key}:quote-convert`));
      const quote = await freshQuote(); check(quote.work_order_id);
      order = (await getRecord(ws, "work_order", String(quote.work_order_id)))!; check(order);
      createdAt = at(addDays(date, -3), 10 * 60 + 30);
      await updateRecord(ws, "work_order", String(order.id), { title, work_order_number: `WO-ACME-${date.replaceAll("-", "")}-${slot + 1}`,
        description: `${title} at ${String(customer.site.name)}. ${importNotice}`, requested_at: createdAt, priority: "medium" });
      await updateRecord(ws, "deal", String(deal.id), { amount: Number(quote.grand_total) });
      await importNew("deal", String(deal.id), { createdAt: dealCreatedAt, updatedAt: acceptedAt });
      await importNew("quote", quoteId, { createdAt: quoteCreatedAt, updatedAt: createdAt,
        fields: { approved_at: at(addDays(date, -5), 14 * 60), accepted_at: acceptedAt, locked_at: acceptedAt } });
      for (const line of await getRecords(ws, "quote_line", { filters: { quote_id: quoteId }, limit: 10 }))
        await importNew("quote_line", String(line.id), { createdAt: quoteCreatedAt });
    } else {
      order = await createRecord(ws, "work_order", { work_order_number: `WO-ACME-${date.replaceAll("-", "")}-${slot + 1}`, title,
        description: `${title} at ${String(customer.site.name)}. ${String(customer.site.access_notes ?? "Check in with the site contact.")} ${importNotice}`,
        company_id: customer.company.id, contact_id: customer.contact.id, service_site_id: customer.site.id, asset_id: customer.asset.id,
        requested_at: createdAt, status: "new", priority: slot === 4 ? "high" : "medium", source: "manual", aggregate_version: 1 });
    }
    const orderId = String(order.id);
    const freshOrder = async () => { const row = await getRecord(ws, "work_order", orderId); check(row); return row; };
    await triageWorkOrder(ws, orderId, dispatcher, Number(order.aggregate_version), undefined, commandKey(identity, `${key}:triage`));
    const triaged = await freshOrder();
    await createVisit(ws, orderId, dispatcher, Number(triaged.aggregate_version), { title, technicianId: String(technician.id),
      scheduledStart: window.startAt, scheduledEnd: window.endAt, notes: `${String(customer.site.access_notes ?? "Check in with the site contact.")} ${importNotice}` }, commandKey(identity, `${key}:dispatch`));
    const visits = await getRecords(ws, "service_visit", { filters: { work_order_id: orderId }, limit: 2 }); check(visits.length === 1);
    const visitId = String(visits[0].id), visitCreatedAt = new Date(Math.min(Date.parse(createdAt) + 15 * 60_000, Date.now())).toISOString();
    if (!isCompleted) {
      await importNew("work_order", orderId, { createdAt, updatedAt: visitCreatedAt });
      await importNew("service_visit", visitId, { createdAt: visitCreatedAt });
      return freshOrder();
    }
    const freshVisit = async () => { const row = await getRecord(ws, "service_visit", visitId); check(row); return row; };
    await startWorkOrder(ws, orderId, owner, Number((await freshOrder()).aggregate_version), commandKey(identity, `${key}:start`));
    // The Owner records imported synthetic completion through existing commands.
    // Audit and submitted evidence remain at the real import time; only these
    // new records receive original business dates in the private import ledger.
    await startTravel(ws, visitId, owner, Number(visits[0].aggregate_version), commandKey(identity, `${key}:travel`));
    await arriveOnSite(ws, visitId, owner, Number((await freshVisit()).aggregate_version), commandKey(identity, `${key}:arrive`));
    const item = await queryOne<{ id: string; version: number; binding_id: string; form_definition_id: string; form_version_id: string }>(
      `SELECT item.id,item.version,requirement.binding_id,requirement.form_definition_id,requirement.form_version_id
       FROM ${TABLES.workItems} item JOIN ${TABLES.visitExecutionRequirements} requirement ON requirement.workspace_id=item.workspace_id AND requirement.id=item.step_id
       WHERE item.workspace_id=? AND item.subject_id=? AND item.subject_type='service_visit'`, [ws, visitId]); check(item);
    const submission = await submitForm(ws, { formDefinitionId: item.form_definition_id, formVersionId: item.form_version_id,
      bindingId: item.binding_id, workItemId: item.id, subjectType: "service_visit", subjectId: visitId, submittedBy: owner.id,
      answers: { work_performed: `${title}. Checked the equipment condition, cleaned accessible components and completed the operating checks. ${importNotice}`,
        test_result: serviceResults[serviceIndex], parts_used: slot === 0 ? "Service consumables and cleaning materials" : "No replacement parts required" } }, commandKey(identity, `${key}:submit`));
    await completeWorkItem(ws, item.id, owner, item.version, undefined, commandKey(identity, `${key}:deliverable`));
    await completeVisit(ws, visitId, owner, Number((await freshVisit()).aggregate_version), commandKey(identity, `${key}:visit-complete`));
    if (report) await actOnFieldHandoff(ownerContext(identity), orderId, { action: "prepare", submissionId: submission.submissionId });
    await completeWorkOrder(ws, orderId, owner, Number((await freshOrder()).aggregate_version), `Service findings recorded by the Owner for the team. ${importNotice}`, commandKey(identity, `${key}:order-complete`));
    await importNew("work_order", orderId, { createdAt, updatedAt: window.endAt, fields: { completed_at: window.endAt } });
    await importNew("service_visit", visitId, { createdAt: visitCreatedAt, updatedAt: window.endAt, fields: { actual_start: window.startAt, actual_end: window.endAt } });
    if (invoice) {
      const issuedAt = new Date(Math.min(Date.parse(window.endAt) + 30 * 60_000, Date.now())).toISOString();
      await issueInvoiceFromWorkOrder(ws, orderId, owner, { totalMinor: 22500 + duration * 175, currency: "USD", dueAt: at(addDays(date, 30), 17 * 60),
        memo: `Planned maintenance and equipment checks; awaiting customer payment. ${importNotice}` }, commandKey(identity, `${key}:invoice`));
      const invoices = await getRecords(ws, "invoice", { filters: { work_order_id: orderId }, limit: 2 }); check(invoices.length === 1);
      await importNew("invoice", String(invoices[0].id), { createdAt: issuedAt, fields: { issued_at: issuedAt } });
    }
    return freshOrder();
  })).created;
}

const productSpecs = [
  ["HVAC-DIAG", "HVAC diagnostics", "service", "hour", 125], ["HVAC-PM", "Preventive HVAC service", "service", "visit", 195],
  ["ELEC-DIAG", "Electrical fault finding", "service", "hour", 140], ["CTRL-COM", "Controls commissioning", "service", "hour", 150],
  ["REFRIG-DIAG", "Refrigeration diagnostics", "service", "hour", 175], ["PUMP-SVC", "Pump inspection and service", "service", "hour", 130],
  ["CALL-OUT", "Priority service call-out", "service", "visit", 225], ["FILTER-SET", "Pleated air filter set", "product", "set", 85],
  ["CONTACTOR", "Fan motor contactor", "product", "each", 95], ["DRAIN-SEAL", "Condensate drain seal", "product", "each", 18],
  ["PUMP-SEAL", "Pump seal service kit", "product", "kit", 68], ["CARE-QTR", "Quarterly equipment care", "bundle", "quarter", 595],
] as const;

async function catalogAndPipeline(identity: DemoShowcaseIdentity, business: Business, date: string) {
  const ws = identity.workspaceId, products: Row[] = [], books: Row[] = [], deals: Row[] = [];
  const catalogDate = addDays(date, -90), createdAt = originalTime(catalogDate);
  for (const [sku, name, type, unit, price] of productSpecs) products.push(await record(identity, `product:${sku}`, "product_service", {
    sku: `ACME-${sku}`, name, type, unit, default_price: price, currency: "USD", active: true,
    description: type === "service" ? `${name} for commercial equipment, including site checks and documented findings.` : `${name} supplied as part of an agreed maintenance visit.`, tax_category: "standard" }, { createdAt }));
  for (const [index, name] of ["Standard commercial service", "Priority response service"].entries()) {
    const book = await record(identity, `price-book:${index}`, "price_book", { name, currency: "USD", active: true,
      effective_from: catalogDate, notes: index ? "Priority response rates; scope and parts are agreed before work starts." : "Standard planned-service rates for commercial customers." }, { createdAt });
    check(!book.deleted); books.push(book);
    for (const [productIndex, product] of products.entries()) {
      check(!product.deleted);
      await record(identity, `price-book:${index}:item:${productIndex}`, "price_book_item", { price_book_id: book.id, product_service_id: product.id,
        list_price: Math.round(Number(product.default_price) * (index && product.type === "service" ? 1.2 : 1) * 100) / 100,
        currency: "USD", active: true, effective_from: catalogDate }, { createdAt });
    }
  }
  business.products = products; business.books = books;
  for (let index = 0; index < 6; index++) {
    const dealCreatedAt = originalTime(addDays(date, [-12, -10, -7, -5, -2, -1][index]));
    const customer = eligibleCustomer(business, dealCreatedAt, index + 2);
    deals.push(await record(identity, `deal:${index}`, "deal", { name: `${String(customer.company.name)} — ${index % 2 ? "equipment renewal" : "annual service agreement"}`,
      stage: ["qualified", "proposal", "negotiation", "qualified", "proposal", "new"][index], amount: [4800, 3250, 7200, 2150, 5600, 1800][index], currency: "USD",
      expected_close_date: addDays(date, 7 + index * 3), probability: [40, 65, 80, 45, 60, 20][index], company_id: customer.company.id,
      primary_contact_id: customer.contact.id, owner: identity.roleUsers.owner, source: "existing customer", notes: `Confirm the service scope, access windows and budget with the facilities contact. ${importNotice}` }, { createdAt: dealCreatedAt }));
  }
  for (const [index, offset] of [-60, -35, -17].entries()) {
    const opened = addDays(date, offset), closed = addDays(opened, 10), createdAt = originalTime(opened);
    const customer = eligibleCustomer(business, createdAt, index + 7);
    await record(identity, `deal:lost:${index}`, "deal", { name: `${String(customer.company.name)} — equipment upgrade review`, stage: "lost",
      amount: [2800, 4100, 1900][index], currency: "USD", probability: 0, expected_close_date: closed, company_id: customer.company.id,
      primary_contact_id: customer.contact.id, owner: identity.roleUsers.owner, source: "existing customer",
      notes: `${["Customer deferred the upgrade to next year's budget.", "The landlord will handle replacement under its building contract.", "Inspection confirmed a full replacement is not currently needed."][index]} ${importNotice}` },
    { createdAt, updatedAt: originalTime(closed, 15 * 60) });
  }
  for (let index = 0; index < 3; index++) await once(identity, `quote:${index}`, "quote", async importNew => {
    const deal = deals[index]; check(!deal.deleted);
    const customer = business.customers.find(item => item.company.id === deal.company_id); check(customer);
    const quoteDate = addDays(date, [-8, -4, -1][index]), quoteCreatedAt = originalTime(quoteDate, 11 * 60);
    const owner = { type: "user" as const, id: identity.roleUsers.owner };
    const result = await createQuoteDraft(ws, { title: `${String(customer.company.name)} — equipment care proposal`,
      companyId: String(customer.company.id), contactId: String(customer.contact.id), dealId: String(deal.id), priceBookId: String(books[0].id), currency: "USD" }, owner, commandKey(identity, `quote:${index}:create`));
    const quoteId = String(result.aggregate.id);
    await updateRecord(ws, "quote", quoteId, { quote_number: `Q-ACME-OPEN-${date.replaceAll("-", "")}-${index + 1}`, valid_until: addDays(quoteDate, 30), owner: identity.roleUsers.owner,
      terms: "Valid for 30 days. Scope and site access must be confirmed before scheduling.", notes: `Planned service proposal for the customer facilities team. ${importNotice}` });
    for (const [lineIndex, productIndex] of [index, 7 + index].entries()) {
      const product = products[productIndex], quote = await getRecord(ws, "quote", quoteId); check(quote);
      await addQuoteLine(ws, quoteId, owner, Number(quote.aggregate_version), { product_service_id: String(product.id), description: String(product.name),
        quantity: lineIndex ? 2 : 3, unit: String(product.unit), unit_price: Number(product.default_price), sort_order: lineIndex }, commandKey(identity, `quote:${index}:line:${lineIndex}`));
    }
    const quote = await getRecord(ws, "quote", quoteId); check(quote);
    if (index === 2) await submitForApproval(ws, quoteId, owner, Number(quote.aggregate_version), commandKey(identity, `quote:${index}:review`));
    await importNew("quote", quoteId, { createdAt: quoteCreatedAt });
    for (const line of await getRecords(ws, "quote_line", { filters: { quote_id: quoteId }, limit: 10 }))
      await importNew("quote_line", String(line.id), { createdAt: quoteCreatedAt });
    return (await getRecord(ws, "quote", quoteId))!;
  });
}

async function addTasks(identity: Identity, business: Business, date: string, historical = false) {
  const reference = "operatingDate" in identity ? identity.operatingDate : business.referenceDate ?? demoBusinessDate();
  const createdAt = originalTime(date <= reference ? date : addDays(reference, -1), 11 * 60);
  for (let slot = 0; slot < 2; slot++) {
    const customer = eligibleCustomer(business, createdAt, ordinal(date) + slot * 4);
    await record(identity, `task:${date}:${slot}`, "task", { title: `${slot ? "Confirm service access" : "Follow up on service proposal"} — ${String(customer.company.name)}`,
      description: slot ? `Confirm the access arrangements and contact for ${String(customer.site.name)} before the next visit.` : `Review the equipment service scope with ${String(customer.contact.name)} and record the next step.`,
      status: historical ? "done" : slot ? "in_progress" : "todo", priority: slot ? "high" : "medium", due_date: date,
      assignee: slot ? identity.roleUsers.dispatcher : identity.roleUsers.owner, company_id: customer.company.id, contact_id: customer.contact.id },
    { createdAt, updatedAt: historical ? originalTime(date, 16 * 60 + slot * 20) : createdAt });
  }
}

async function addCall(identity: Identity, business: Business, date: string) {
  await once(identity, `call:${date}`, "voice_call", async importNew => {
    const endedAt = originalTime(date, 9 * 60 + 23), startedAt = new Date(Date.parse(endedAt) - 180_000).toISOString();
    const customer = eligibleCustomer(business, startedAt, ordinal(date));
    const providerCallId = commandKey(identity, `call:${date}`), ws = identity.workspaceId;
    await upsertVoiceCall(ws, { providerCallId, callerPhone: String(customer.contact.phone) });
    await ingestVoiceEvent(ws, { eventId: commandKey(identity, `call:${date}:analyzed`), providerCallId, eventType: "call_analyzed", status: "analyzed", sequence: 1,
      startedAt, endedAt, durationSeconds: 180,
      transcript: `${String(customer.contact.name)}: We would like to arrange a check of the ${String(customer.asset.name).toLowerCase()} at ${String(customer.site.name)}. The equipment is running, but it has been noisier this week. Service coordinator: I have the site and contact details. We will confirm the inspection scope and an available visit time.`,
      summary: `${String(customer.company.name)} requested an equipment inspection at ${String(customer.site.name)}. Access and a suitable visit time need to be confirmed. ${importNotice}` });
    const calls = await getRecords(ws, "voice_call", { filters: { provider_call_id: providerCallId }, limit: 2 }); check(calls.length === 1);
    const followUps = await actOnCallFollowUps(ownerContext(identity), String(calls[0].id), { action: "create", requestKey: `acme-follow-up-${date}`, reason: "Confirm the inspection scope and agree a service window with the facilities contact.", priority: "medium", callbackWindow: "Before the end of the business day" });
    const reference = "operatingDate" in identity ? identity.operatingDate : business.referenceDate ?? demoBusinessDate();
    if (date < addDays(reference, -2)) for (const item of followUps.items)
      await actOnCallFollowUps(ownerContext(identity), String(calls[0].id), { action: "status", followUpId: item.id, expectedStatus: "open", status: "completed" });
    await importNew("voice_call", String(calls[0].id), { createdAt: startedAt, updatedAt: endedAt });
    for (const item of followUps.items) await importNew("voice_follow_up", item.id, { createdAt: endedAt });
    const call = await getRecord(ws, "voice_call", String(calls[0].id)); check(call); return call;
  });
}

/** One new proposal per calendar week, never one on every entry. */
async function addWeeklyPipeline(identity: DemoOperatingIdentity, business: Business) {
  const date = identity.operatingDate, monday = addDays(date, -(weekday(date) + 6) % 7), key = `pipeline:week:${monday}`;
  await once(identity, key, "deal", async importNew => {
    const ws = identity.workspaceId, createdAt = originalTime(date, 11 * 60), customer = eligibleCustomer(business, createdAt, ordinal(date));
    const bookBinding = await queryOne<{ record_id: string }>("SELECT record_id FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND fixture_key='price-book:0'", [VERSION, ws]); check(bookBinding);
    const book = await getRecord(ws, "price_book", bookBinding.record_id); check(book);
    const deal = await createRecord(ws, "deal", { name: `${String(customer.company.name)} — planned service renewal`, stage: "proposal", amount: 545,
      currency: "USD", probability: 60, expected_close_date: addDays(date, 14), company_id: customer.company.id, primary_contact_id: customer.contact.id,
      owner: identity.roleUsers.owner, source: "existing customer", notes: "Review the next service scope and confirm site access with the facilities team." });
    const owner = { type: "user" as const, id: identity.roleUsers.owner };
    const result = await createQuoteDraft(ws, { title: `${String(customer.company.name)} — service renewal proposal`, companyId: String(customer.company.id),
      contactId: String(customer.contact.id), dealId: String(deal.id), priceBookId: String(book.id), currency: "USD" }, owner, commandKey(identity, `${key}:quote-create`));
    const quoteId = String(result.aggregate.id);
    await updateRecord(ws, "quote", quoteId, { quote_number: `Q-ACME-RENEW-${monday.replaceAll("-", "")}`, owner: identity.roleUsers.owner,
      valid_until: addDays(date, 30), terms: "Valid for 30 days. Scope and access are agreed before scheduling.", notes: importNotice });
    for (const [index, sku] of ["HVAC-DIAG", "FILTER-SET"].entries()) {
      const binding = await queryOne<{ record_id: string }>("SELECT record_id FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND fixture_key=?", [VERSION, ws, `product:${sku}`]); check(binding);
      const product = await getRecord(ws, "product_service", binding.record_id), quote = await getRecord(ws, "quote", quoteId); check(product && quote);
      await addQuoteLine(ws, quoteId, owner, Number(quote.aggregate_version), { product_service_id: String(product.id), description: String(product.name),
        quantity: index ? 2 : 3, unit: String(product.unit), unit_price: Number(product.default_price), sort_order: index }, commandKey(identity, `${key}:quote-line:${index}`));
    }
    const quote = await getRecord(ws, "quote", quoteId); check(quote);
    await updateRecord(ws, "deal", String(deal.id), { amount: Number(quote.grand_total) });
    await importNew("deal", String(deal.id), { createdAt });
    await importNew("quote", quoteId, { createdAt });
    for (const line of await getRecords(ws, "quote_line", { filters: { quote_id: quoteId }, limit: 10 }))
      await importNew("quote_line", String(line.id), { createdAt });
    return (await getRecord(ws, "deal", String(deal.id)))!;
  });
}

async function actualCounts(ws: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [label, object] of Object.entries({ customers: "company", contacts: "contact", technicians: "technician", workOrders: "work_order", visits: "service_visit", tasks: "task", deals: "deal", products: "product_service", priceBooks: "price_book", priceBookItems: "price_book_item", quotes: "quote", invoices: "invoice", calls: "voice_call" }))
    counts[label] = Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${businessTable(object)} WHERE workspace_id=? AND deleted_at IS NULL`, [ws]))?.count ?? 0);
  counts.fieldRecords = Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.formSubmissions} WHERE workspace_id=? AND status='submitted'`, [ws]))?.count ?? 0);
  counts.reportDrafts = Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.fieldReportDrafts} WHERE workspace_id=? AND report_id IS NULL`, [ws]))?.count ?? 0);
  return counts;
}

export async function seedDemoOperations(identity: DemoShowcaseIdentity): Promise<Record<string, number>> {
  await assertDemoShowcaseLease(identity); check(identity.showcaseVersion === VERSION);
  // Build only, after the required backup. Runtime maintenance never prepares
  // or migrates this schema. The initial date survives a retry over midnight.
  await runWithDatabaseTransaction(async () => {
    await writeFence(identity);
    await execute(`CREATE TABLE IF NOT EXISTS ${DEMO_OPERATING_TABLE} (
      version TEXT PRIMARY KEY,instance_id TEXT NOT NULL,workspace_id TEXT NOT NULL,business_timezone TEXT NOT NULL,
      initial_date TEXT NOT NULL,last_completed_date TEXT,target_date TEXT,lease TEXT,lease_expires_at INTEGER,completed_at TEXT,
      last_attempted_at TEXT,last_error_code TEXT,last_added_visits INTEGER)`);
    await execute(`CREATE TABLE IF NOT EXISTS ${DEMO_IMPORT_TABLE} (
      version TEXT NOT NULL,instance_id TEXT NOT NULL,workspace_id TEXT NOT NULL,fixture_key TEXT NOT NULL,
      object_key TEXT NOT NULL,record_id TEXT NOT NULL,source_created_at TEXT NOT NULL,source_updated_at TEXT NOT NULL,
      business_dates_json TEXT NOT NULL,imported_at TEXT NOT NULL,
      PRIMARY KEY(workspace_id,object_key,record_id))`);
    await execute(`CREATE INDEX IF NOT EXISTS idx_demo_import_fixture ON ${DEMO_IMPORT_TABLE}(version,workspace_id,fixture_key)`);
    await execute(`INSERT INTO ${DEMO_OPERATING_TABLE}(version,instance_id,workspace_id,business_timezone,initial_date)
      VALUES(?,?,?,?,?) ON CONFLICT(version) DO NOTHING`, [VERSION, identity.instanceId, identity.workspaceId, DEMO_BUSINESS_TIMEZONE, demoBusinessDate()]);
    // Owner is the explicit sales reviewer for this synthetic business. Use
    // the installed group's normal assignment service, not an approval bypass.
    // The binding prevents retries from restoring a deliberately removed role.
    const roleKey = "role:owner:sales-manager";
    const priorRole = await queryOne("SELECT 1 FROM runory_demo_showcase_records WHERE version=? AND workspace_id=? AND fixture_key=?", [VERSION, identity.workspaceId, roleKey]);
    if (!priorRole) {
      const group = (await getPackPermissionGroups(identity.workspaceId, "sales-quote-pack")).find(item => item.groupKey === "sales_manager"); check(group);
      const assigned = await assignPackPermissionGroup(identity.workspaceId, group.id, identity.roleUsers.owner, identity.roleUsers.owner);
      const assignment = await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.packPermissionAssignments} WHERE workspace_id=? AND group_id=? AND user_id=?`,
        [identity.workspaceId, group.id, identity.roleUsers.owner]); check(assignment);
      if (assigned.assigned) await writeAuditEvent({ workspaceId: identity.workspaceId, actorType: "system", actorId: `demo:${identity.instanceId}:import`,
        action: "member.role_change", entityType: "user", entityId: identity.roleUsers.owner,
        after: { permissionGroup: "sales_manager", purpose: "Fixed synthetic Demo Owner reviews Quotes through ordinary candidate rules." } });
      await execute("INSERT INTO runory_demo_showcase_records(version,instance_id,workspace_id,fixture_key,object_key,record_id) VALUES(?,?,?,?,?,?)",
        [VERSION, identity.instanceId, identity.workspaceId, roleKey, "pack_permission_assignment", assignment.id]);
    }
  });
  const state = await queryOne<{ instance_id: string; workspace_id: string; initial_date: string; business_timezone: string }>(`SELECT * FROM ${DEMO_OPERATING_TABLE} WHERE version=?`, [VERSION]);
  check(state?.instance_id === identity.instanceId && state.workspace_id === identity.workspaceId && state.business_timezone === DEMO_BUSINESS_TIMEZONE);
  const date = state.initial_date;
  for (const [index, offset] of customerOffsets.entries()) await addCustomer(identity, addDays(date, offset), `history:${index}`, index);
  const business = await loadBusiness(identity); business.referenceDate = date;
  await catalogAndPipeline(identity, business, date);
  const plan: Array<{ offset: number; day: string; slot: number }> = [];
  for (let offset = -88; offset <= 16; offset++) {
    const day = addDays(date, offset), dayOfWeek = weekday(day), week = Math.floor((ordinal(day) + 3) / 7);
    const weekend = [0, 6].includes(dayOfWeek);
    const slots = offset === 0 ? [0, 1, 2, 3, 4] : offset > 0 ? weekend ? [] : [2, 3, 4]
      : weekend ? dayOfWeek === 6 && week % 2 === 0 ? [0] : [] : offset >= -14 || week % 4 === 1 ? [0, 1, 2] : [0, 1];
    for (const slot of slots) plan.push({ offset, day, slot });
  }
  // Explicit initial ceiling: at most 190 new Visits. Keep coverage of every
  // working week and the full current/future window, trimming only old extras.
  while (plan.length > 190) {
    const extra = plan.findIndex(item => item.offset < -14 && item.slot === 2);
    const fallback = plan.findIndex(item => item.offset < -30 && item.slot === 1);
    check(extra >= 0 || fallback >= 0); plan.splice(extra >= 0 ? extra : fallback, 1);
  }
  for (const { offset, day, slot } of plan) await addService(identity, business, day, slot, offset < 0 || (offset === 0 && slot < 2),
    slot === 0 && offset >= -28 && (weekday(day) === 1 || offset === 0),
    slot === 0 && offset >= -28 && offset < 0 && weekday(day) === 1,
    slot === 0 && offset >= -75 && offset <= -3 && [2, 4].includes(weekday(day)));
  for (let offset = -88; offset < 0; offset++) {
    const day = addDays(date, offset);
    if (![0, 6].includes(weekday(day)) && ordinal(day) % 3 !== 0) await addTasks(identity, business, day, true);
  }
  for (const offset of [0, 1, 3, 5]) await addTasks(identity, business, addDays(date, offset));
  for (const offset of [-78, -64, -50, -36, -22, -12, -5, -3, -1, 0]) await addCall(identity, business, addDays(date, offset));
  await runWithDatabaseTransaction(async () => {
    await writeFence(identity);
    await execute(`UPDATE ${DEMO_OPERATING_TABLE} SET last_completed_date=initial_date,completed_at=? WHERE version=? AND instance_id=? AND workspace_id=? AND last_completed_date IS NULL`,
      [new Date().toISOString(), VERSION, identity.instanceId, identity.workspaceId]);
  });
  return actualCounts(identity.workspaceId);
}

/** Per day: at most five Visits, two Tasks and one Call. At most one customer
 * per half-month and one proposal per week. No missed period is replayed.
 * This caps a batch at 22 business rows (including links/lines), regardless
 * of elapsed days; command/audit/evidence rows are bounded by those units. */
export async function appendDemoOperatingDay(identity: DemoOperatingIdentity): Promise<number> {
  check(identity.operatingDate === demoBusinessDate());
  await runWithDatabaseTransaction(() => writeFence(identity));
  const date = identity.operatingDate, period = `${date.slice(0, 7)}:${Number(date.slice(8)) <= 15 ? 1 : 2}`;
  const periodOrdinal = Number(date.slice(0, 4)) * 24 + Number(date.slice(5, 7)) * 2 + (Number(date.slice(8)) <= 15 ? 0 : 1);
  let business = await loadBusiness(identity);
  const customer = await addCustomer(identity, date, `period:${period}`, periodOrdinal, ` — ${["North", "West", "South", "East"][periodOrdinal % 4]} branch`);
  if (customer.created) business = await loadBusiness(identity);
  let addedVisits = 0;
  for (const [slot, offset] of [[0, 0], [1, 0], [2, 0], [3, 7], [4, 14]])
    if (await addService(identity, business, addDays(identity.operatingDate, offset), slot, slot < 2, slot === 0, false)) addedVisits++;
  await addTasks(identity, business, identity.operatingDate);
  await addCall(identity, business, identity.operatingDate);
  await addWeeklyPipeline(identity, business);
  return addedVisits;
}
