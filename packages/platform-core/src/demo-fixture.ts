// This module is imported only after demo-provision's raw empty-database gate.
// Synthetic business records follow the ordinary Pack and command services.
import { createRequestContext } from "./context";
import { TABLES, businessTable } from "./contracts";
import { batch, db, ensureSchema, queryAll, queryOne } from "./db";
import type { DemoFixtureIdentity } from "./demo-provision";
import { DEMO_MARKER_TABLE, DEMO_PROJECT_ID, DEMO_ROLE_ALIASES, isDemoDeploymentConfigured } from "./demo-session";
import { installPack } from "./installer";
import { createRecord, getRecord, getRecords, updateRecord } from "./metadata";
import { assignBusinessRole, assignPackPermissionGroup, getPackPermissionGroups } from "./permission-groups";
import { getEntitlement, provisionEntitlement } from "./entitlements";
import { repairWorkspaceCommandContracts } from "./command-contract-repair";
import { createFormBinding, publishFormDefinition, submitForm } from "./forms";
import { arriveOnSite, completeVisit, createVisit, startTravel, triageWorkOrder } from "./fsm-commands";
import { completeWorkItem } from "./workflow";
import { actOnFieldHandoff, getFieldHandoff } from "./field-handoff";
import { createVoiceWorkOrder, ingestVoiceEvent, upsertVoiceCall } from "./voice-intake";

const PACKS = ["crm-lite-pack", "fsm-pack", "sales-quote-pack", "voice-intake-poc-pack", "demo-review-pack"] as const;
const roleNames = { owner: "Alex Morgan · Demo Owner", dispatcher: "Lisa Wang · Demo Dispatcher",
  technician: "David Park · Demo Technician", viewer: "Demo Viewer" };

function check(value: unknown): asserts value { if (!value) throw new Error("Demo fixture validation failed"); }

async function identities(identity: DemoFixtureIdentity) {
  const { workspaceId, organizationId, roleUsers, createdAt } = identity;
  // Identity/resource provisioning has no public command API. It is confined
  // to the already-marked empty Demo database; never update an existing role,
  // credential or membership, or reuse an ordinary person's account.
  await batch([
    { sql: `INSERT INTO ${TABLES.organizations}(id,name,slug,status,created_at,updated_at)
        VALUES(?,?,?,'active',?,?) ON CONFLICT(id) DO NOTHING`,
      args: [organizationId, "Runory Demo · Synthetic service company", identity.workspaceSlug, createdAt, createdAt] },
    { sql: `INSERT INTO ${TABLES.workspaces}(id,name,slug,status,created_at,updated_at)
        VALUES(?,?,?,'active',?,?) ON CONFLICT(id) DO NOTHING`,
      args: [workspaceId, "Runory Demo", identity.workspaceSlug, createdAt, createdAt] },
    { sql: `INSERT INTO ${TABLES.workspaceTenants}(workspace_id,organization_id,created_at)
        VALUES(?,?,?) ON CONFLICT(workspace_id) DO NOTHING`, args: [workspaceId, organizationId, createdAt] },
    ...DEMO_ROLE_ALIASES.flatMap(role => [
      { sql: `INSERT INTO ${TABLES.users}(id,external_id,email,display_name,status,created_at,updated_at)
          VALUES(?,?,?,?,'active',?,?) ON CONFLICT(id) DO NOTHING`,
        args: [roleUsers[role], `demo:${identity.instanceId}:${role}`, `${role}.${workspaceId.slice(8)}@runory.invalid`, roleNames[role], createdAt, createdAt] },
      { sql: `INSERT INTO ${TABLES.organizationMemberships}(id,organization_id,user_id,role,status,created_at,updated_at)
          VALUES(?,?,?,?,'active',?,?) ON CONFLICT(organization_id,user_id) DO NOTHING`,
        args: [`orgmem_${roleUsers[role]}`, organizationId, roleUsers[role], role === "owner" ? "owner" : "member", createdAt, createdAt] },
      { sql: `INSERT INTO ${TABLES.workspaceMemberships}(id,workspace_id,user_id,role,status,created_at,updated_at)
          VALUES(?,?,?,?,'active',?,?) ON CONFLICT(workspace_id,user_id) DO NOTHING`,
        args: [`wsmem_${roleUsers[role]}`, workspaceId, roleUsers[role], role === "owner" ? "admin" : role === "viewer" ? "viewer" : "member", createdAt, createdAt] },
    ]),
  ]);
  if (!await getEntitlement(organizationId)) await provisionEntitlement(organizationId);
}

/** Create once; a retry preserves any already-created record and its ID. */
async function record(workspaceId: string, object: string, key: string, value: string, data: Record<string, unknown>) {
  const records = await getRecords(workspaceId, object, { filters: { [key]: value }, limit: 2 });
  check(records.length <= 1);
  return records[0] ?? createRecord(workspaceId, object, { ...data, [key]: value });
}

function fixtureTime(createdAt: string, hour: number): string {
  // Freeze dates at first initialization; repeated builds never move a booking
  // or overwrite work a person has done in the Demo. Asia/Shanghai display day.
  const date = new Date(Date.parse(createdAt) + 8 * 60 * 60_000).toISOString().slice(0, 10);
  return new Date(`${date}T${String(hour).padStart(2, "0")}:00:00+08:00`).toISOString();
}

export async function seedDemoFixture(identity: DemoFixtureIdentity): Promise<void> {
  check(isDemoDeploymentConfigured() && process.env.RUNORY_DEMO_INSTANCE_ID === identity.instanceId);
  // Recheck raw before ensureSchema even when this function is called directly.
  const markers = (await db.execute(`SELECT instance_id,vercel_project_id,workspace_id,status,provision_lease,provision_lease_until FROM ${DEMO_MARKER_TABLE} WHERE id=1`)).rows;
  check(markers.length === 1 && markers[0].instance_id === identity.instanceId
    && markers[0].vercel_project_id === DEMO_PROJECT_ID && markers[0].workspace_id === identity.workspaceId
    && markers[0].status === "provisioning" && identity.provisionLease
    && markers[0].provision_lease === identity.provisionLease
    && Number(markers[0].provision_lease_until) > Date.now());
  await ensureSchema();
  await identities(identity);
  const { workspaceId, roleUsers, organizationId } = identity;
  for (const pack of PACKS) await installPack(workspaceId, pack, { includeDemoData: false });
  await repairWorkspaceCommandContracts(workspaceId);
  await assignBusinessRole(workspaceId, "dispatcher", roleUsers.dispatcher, roleUsers.owner);
  await assignBusinessRole(workspaceId, "field_technician", roleUsers.technician, roleUsers.owner);
  // A Viewer needs explicit business read authority as well as the tenant's
  // read-only role. Do not borrow Dispatcher/Supervisor groups: those contain
  // mutation permissions. The review Pack declares only explicit read grants.
  const viewerGroup = (await getPackPermissionGroups(workspaceId, "demo-review-pack")).find(group => group.groupKey === "service_viewer");
  check(viewerGroup);
  await assignPackPermissionGroup(workspaceId, viewerGroup.id, roleUsers.viewer, roleUsers.owner);
  const voiceGroup = (await getPackPermissionGroups(workspaceId, "voice-intake-poc-pack"))
    .find(group => group.groupKey === "voice_intake_operator");
  check(voiceGroup);
  await assignPackPermissionGroup(workspaceId, voiceGroup.id, roleUsers.dispatcher, roleUsers.owner);

  // Reuse the Golden Demo's Acme / HVAC story and installed Pack contracts,
  // with fresh explicit Demo identities and no legacy seeded completion rows.
  const company = await record(workspaceId, "company", "domain", "acme.runory.invalid", { name: "Acme Facilities · Demo" });
  const contact = await record(workspaceId, "contact", "phone", "+12025550142", {
    name: "Maya Chen · Demo Customer", company_id: company.id,
    // Deliberately no delivery address: voice intake must create no mail intent.
    email: null,
  });
  const site = await record(workspaceId, "service_site", "name", "Acme Demo Service Site", {
    company_id: company.id, primary_contact_id: contact.id,
    address: "42 Demo Service Lane · Synthetic address", city: "Demo City", region: "Demo Region",
    access_notes: "Synthetic scenario: reception grants access to the rooftop plant room.", status: "active",
  });
  const asset = await record(workspaceId, "asset", "serial_number", "RUNORY-DEMO-HVAC-001", {
    name: "Rooftop HVAC Unit · Demo", asset_type: "HVAC", company_id: company.id, service_site_id: site.id,
    status: "active", notes: "Synthetic equipment record. Filter maintenance and cooling diagnostics.",
  });
  const resourceId = `res_${roleUsers.technician}`;
  await batch([{ sql: `INSERT INTO ${TABLES.resources}(id,workspace_id,resource_type,display_name,user_id,active,created_at,updated_at)
    VALUES(?,?,'technician',?,?,1,?,?) ON CONFLICT(id) DO NOTHING`,
    args: [resourceId, workspaceId, roleNames.technician, roleUsers.technician, identity.createdAt, identity.createdAt] }]);
  const technician = await record(workspaceId, "technician", "email", `technician.${workspaceId.slice(8)}@runory.invalid`, {
    name: "David Park · Demo", skills: "HVAC, Electrical · Synthetic qualification profile", region: "Demo service area",
    availability_status: "available", user_id: roleUsers.technician, resource_id: resourceId,
  });
  check(technician.user_id === roleUsers.technician && technician.resource_id === resourceId);

  let form = await queryOne<{ id: string; active_version_id: string | null }>(
    `SELECT id,active_version_id FROM ${TABLES.formDefinitions} WHERE workspace_id=? AND form_key='demo-service-deliverable'`, [workspaceId]);
  if (!form?.active_version_id) {
    const published = await publishFormDefinition(workspaceId, {
      formKey: "demo-service-deliverable", name: "Demo service completion record", schema: { blocks: [
        { block_type: "field", id: "work", field_key: "work_performed", field_type: "text", label: "Work performed", required: true },
        { block_type: "field", id: "result", field_key: "test_result", field_type: "text", label: "Test result", required: true },
        { block_type: "field", id: "parts", field_key: "parts_used", field_type: "text", label: "Parts used" },
        // An actual upload can be added in the Demo. Never invent attachment
        // IDs, image bytes, signatures or a customer's acknowledgment.
        { block_type: "evidence", id: "photos", label: "Service photos", required: false, accepted_types: ["image/jpeg", "image/png"] },
      ] },
    }, roleUsers.owner);
    form = { id: published.definitionId, active_version_id: published.versionId };
  }
  await createFormBinding(workspaceId, form.id, {
    usageType: "service_deliverable", usageKey: "service_visit_completion", requirementPolicy: "required",
    timing: { postSubmissionPolicy: "reason_required" },
  });

  const dispatcher = { type: "user" as const, id: roleUsers.dispatcher };
  const fieldActor = { type: "user" as const, id: roleUsers.technician };
  const common = { company_id: company.id, contact_id: contact.id, asset_id: asset.id, service_site_id: site.id,
    status: "new", priority: "medium", source: "manual", aggregate_version: 1 };

  // 1. Intake remains new: the dispatcher can review the synthetic call and
  // explicitly choose the next scheduling action using the product UI.
  const providerCallId = `demo:${identity.instanceId}:acme-intake`;
  await upsertVoiceCall(workspaceId, { providerCallId, callerPhone: "+12025550142" });
  await ingestVoiceEvent(workspaceId, {
    eventId: `demo:${identity.instanceId}:call-analyzed`, providerCallId, eventType: "call_analyzed", status: "analyzed", sequence: 1,
    startedAt: identity.createdAt, endedAt: identity.createdAt, durationSeconds: 64,
    transcript: "Synthetic demo transcript. Maya: The rooftop unit is not cooling. Agent: I found your service site and equipment history. The service team will review the request before scheduling.",
    summary: "Demo intake: rooftop cooling issue. Customer/site matched; dispatcher to choose a qualified technician and time window.",
  });
  const intake = await createVoiceWorkOrder(workspaceId, {
    providerCallId, callerPhone: "+12025550142", contactName: String(contact.name), serviceAddress: String(site.address),
    serviceCategory: "HVAC", issueDescription: "Demo: rooftop cooling diagnostics", urgency: "high",
    confirmedFields: ["serviceAddress", "serviceCategory", "urgency", "issueDescription"],
  }, { provider: "retell", providerCallId, integrationPrincipalId: `demo:${identity.instanceId}:synthetic-intake` }, `demo:${identity.instanceId}:create-intake`);
  const intakeOrder = await getRecord(workspaceId, "work_order", String(intake.workOrderId));
  check(intakeOrder);
  if (!intakeOrder.asset_id) await updateRecord(workspaceId, "work_order", String(intake.workOrderId), { company_id: company.id, asset_id: asset.id });

  // 2. A scheduled Visit is directly assigned to the fixed technician account.
  // 3. A second Visit has a genuine command/form history ready for Owner review.
  for (const scenario of [
    { key: "TODAY", title: "Demo · Inspect rooftop cooling unit", hour: 13, submitted: false },
    { key: "HANDOFF", title: "Demo · Completed filter maintenance", hour: 9, submitted: true },
  ]) {
    const order = await record(workspaceId, "work_order", "work_order_number", `WO-DEMO-${scenario.key}`, {
      ...common, title: scenario.title, description: "Synthetic field-service scenario for repeatable product review.",
    });
    let current = await getRecord(workspaceId, "work_order", String(order.id));
    check(current);
    if (current.status === "new") {
      await triageWorkOrder(workspaceId, String(order.id), dispatcher, Number(current.aggregate_version), undefined,
        `demo:${identity.instanceId}:${scenario.key}:triage`);
      current = await getRecord(workspaceId, "work_order", String(order.id));
      check(current);
    }
    let visits = await getRecords(workspaceId, "service_visit", { filters: { work_order_id: String(order.id) }, limit: 2 });
    check(visits.length <= 1);
    if (!visits.length) {
      await createVisit(workspaceId, String(order.id), dispatcher, Number(current.aggregate_version), {
        title: scenario.title, technicianId: String(technician.id), scheduledStart: fixtureTime(identity.createdAt, scenario.hour),
        scheduledEnd: fixtureTime(identity.createdAt, scenario.hour + 1), notes: "Synthetic Demo booking; no external calendar reservation.",
      }, `demo:${identity.instanceId}:${scenario.key}:dispatch`);
      visits = await getRecords(workspaceId, "service_visit", { filters: { work_order_id: String(order.id) }, limit: 2 });
    }
    check(visits.length === 1);
    let visit = visits[0];
    if (!scenario.submitted) continue;
    const visitId = String(visit.id);
    if (visit.status === "scheduled") {
      await startTravel(workspaceId, visitId, fieldActor, Number(visit.aggregate_version), `demo:${identity.instanceId}:travel`);
      visit = (await getRecord(workspaceId, "service_visit", visitId))!;
    }
    if (visit.status === "en_route") {
      await arriveOnSite(workspaceId, visitId, fieldActor, Number(visit.aggregate_version), `demo:${identity.instanceId}:arrive`);
      visit = (await getRecord(workspaceId, "service_visit", visitId))!;
    }
    const item = await queryOne<{ id: string; status: string; version: number; binding_id: string; form_definition_id: string; form_version_id: string }>(
      `SELECT item.id,item.status,item.version,requirement.binding_id,requirement.form_definition_id,requirement.form_version_id
        FROM ${TABLES.workItems} item JOIN ${TABLES.visitExecutionRequirements} requirement
          ON requirement.workspace_id=item.workspace_id AND requirement.id=item.step_id
        WHERE item.workspace_id=? AND item.subject_id=? AND item.subject_type='service_visit'`, [workspaceId, visitId]);
    check(item);
    const submitted = await submitForm(workspaceId, {
      formDefinitionId: item.form_definition_id, formVersionId: item.form_version_id, bindingId: item.binding_id,
      workItemId: item.id, subjectType: "service_visit", subjectId: visitId, submittedBy: roleUsers.technician,
      answers: { work_performed: "Demo record: replaced the air filter and cleaned the condenser coils.",
        test_result: "Demo reading: cooling output returned to the expected range; no active fault observed.", parts_used: "Synthetic filter kit · 1" },
    }, `demo:${identity.instanceId}:submit-field-record`);
    if (item.status !== "completed") await completeWorkItem(workspaceId, item.id, fieldActor, item.version, undefined,
      `demo:${identity.instanceId}:complete-deliverable`);
    if (visit.status === "on_site") await completeVisit(workspaceId, visitId, fieldActor, Number(visit.aggregate_version),
      `demo:${identity.instanceId}:complete-visit`);
    const owner = createRequestContext({ workspaceId, organizationId, organizationRole: "owner", workspaceRole: "admin",
      principal: { userId: roleUsers.owner, email: null, displayName: roleNames.owner, authMethod: "session" } });
    await actOnFieldHandoff(owner, String(order.id), { action: "prepare", submissionId: submitted.submissionId });
    const handoff = await getFieldHandoff(owner, String(order.id));
    check(handoff.sources.some(source => source.submissionId === submitted.submissionId && source.draft?.status === "draft"));
  }

  // A build succeeds only with real linked records and exactly the intended
  // four identities; it is not enough that migrations happened to finish.
  check(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.users}`))?.count) === 4);
  check(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.workspaces}`))?.count) === 1);
  const visits = await queryAll<{ status: string }>(`SELECT status FROM ${businessTable("service_visit")} WHERE workspace_id=?`, [workspaceId]);
  check(visits.length === 2 && visits.some(v => v.status === "scheduled") && visits.some(v => v.status === "completed"));
}
