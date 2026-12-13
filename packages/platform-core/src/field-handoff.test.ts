import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiKey } from "./api-keys";
import { repairWorkspaceCommandContracts } from "./command-contract-repair";
import { createRequestContext, type Principal } from "./context";
import { TABLES } from "./contracts";
import { issueCustomerAccessGrant } from "./customer-access-commands";
import { resolveCustomerAccessContext } from "./customer-access-context";
import { exchangeCustomerAccessToken, resolveCustomerAccessSession } from "./customer-access-session";
import { execute, genId, now, queryAll } from "./db";
import { actOnFieldHandoff, getFieldHandoff } from "./field-handoff";
import { acceptFormSubmission, createFormBinding, publishFormDefinition, reviseFormSubmission, saveFormDraft, submitForm } from "./forms";
import { installModule } from "./installer";
import { createRecord, updateRecord, deleteRecord } from "./metadata";
import { runMigrations } from "./migrations";
import { assignPackPermissionGroup, getPackPermissionGroups, syncPackPermissionGroups } from "./permission-groups";
import { completeWorkItem } from "./workflow";
import { visitAttachment } from "./test/visit-attachment";

const workspaceId = genId("ws");
const userId = genId("usr");
const technicianId = genId("usr");
const principal: Principal = {userId, email: null, displayName: "Workshop owner", authMethod: "session"};
const owner = createRequestContext({workspaceId, principal, organizationRole: "owner", workspaceRole: "admin"});
const orgAdmin = createRequestContext({...owner, organizationRole: "admin"});
let agent: typeof owner;
let formId: string, formVersionId: string, bindingId: string, contactId: string;
const originalSecret = process.env.CUSTOMER_ACCESS_SESSION_SECRET;

beforeAll(async () => {
  process.env.CUSTOMER_ACCESS_SESSION_SECRET = "field-report-handoff-test-secret-at-least-32";
  await runMigrations();
  const ts = now();
  await execute(`INSERT INTO ${TABLES.workspaces} (id,name,slug,created_at,updated_at) VALUES (?,?,?,?,?)`,
    [workspaceId, "Field report workshop", workspaceId, ts, ts]);
  const orgId = genId("org");
  await execute(`INSERT INTO ${TABLES.organizations} (id,name,slug,status,created_at,updated_at) VALUES (?,?,?,'active',?,?)`,
    [orgId, "Workshop", orgId, ts, ts]);
  await execute(`INSERT INTO ${TABLES.workspaceTenants} (workspace_id,organization_id,created_at) VALUES (?,?,?)`, [workspaceId, orgId, ts]);
  for (const [id, name] of [[userId, principal.displayName], [technicianId, "Jordan Park"]]) {
    await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,avatar_url,status,created_at,updated_at) VALUES (?,?,?,?,'active',?,?)`,
      [id, id, name, id === userId ? "/test/owner.svg" : "/test/technician.svg", ts, ts]);
    await execute(`INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,status,created_at,updated_at) VALUES (?,?,?,'admin','active',?,?)`,
      [genId("membership"), workspaceId, id, ts, ts]);
  }
  for (const name of ["company","contact","service-site","asset","work-order","service-visit","service-report"]) {
    await installModule(workspaceId, "runory." + name);
  }
  await repairWorkspaceCommandContracts(workspaceId);
  const key = await createApiKey(workspaceId, userId, {name: "Dispatch assistant", scopes: ["workspace:read","records:write"]});
  agent = createRequestContext({...owner, principal: {...principal, authMethod: "api_key",
    apiKeyId: key.id, apiKeyScopes: key.scopes, apiKeyWorkspaceId: workspaceId}});
  contactId = (await createRecord(workspaceId, "contact", {name: "Customer"})).id;
  const form = await publishFormDefinition(workspaceId, {
    formKey: "field-repair-record", name: "Site record", schema: {blocks: [
      {block_type: "field", id: "work", field_key: "work_performed", required: true},
      {block_type: "field", id: "result", field_key: "test_result"},
      {block_type: "evidence", id: "photos"},
      {block_type: "field", id: "internal", field_key: "private_note"},
    ]},
  }, userId);
  formId = form.definitionId;
  formVersionId = form.versionId;
  bindingId = (await createFormBinding(workspaceId, formId, {usageType: "service_deliverable"})).bindingId;
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.CUSTOMER_ACCESS_SESSION_SECRET;
  else process.env.CUSTOMER_ACCESS_SESSION_SECRET = originalSecret;
});

async function fieldVisit(answers: Record<string, unknown>) {
  const asset = await createRecord(workspaceId, "asset", {name: "Cooling unit 4"});
  const order = await createRecord(workspaceId, "work_order", {title: "Repair pump", contact_id: contactId, asset_id: asset.id});
  const visit = await createRecord(workspaceId, "service_visit", {work_order_id: order.id, title: "On-site repair", scheduled_start: now()});
  const submission = await submitForm(workspaceId, {formDefinitionId: formId, bindingId,
    subjectType: "service_visit", subjectId: visit.id, answers, submittedBy: technicianId});
  return {workOrderId: order.id, visitId: visit.id, submissionId: submission.submissionId, assetId: asset.id};
}

describe("field report handoff", () => {
  it("keeps the working copy private, then publishes the exact owner-approved text once to an existing customer link", async () => {
    const validPhoto = genId("attachment"), foreignPhoto = genId("attachment");
    const {workOrderId, visitId, submissionId, assetId} = await fieldVisit({
      work_performed: "Replaced the worn seal.", private_note: "Internal stock code 32",
      photos: {attachments: [validPhoto, foreignPhoto, "nonexistent"]},
    });
    for (const [id, submission] of [[validPhoto, submissionId], [foreignPhoto, "another-submission"]]) {
      await execute(`INSERT INTO ${TABLES.attachments} (id,workspace_id,owner_type,owner_id,storage_key,file_name,content_type,uploaded_by,form_submission_id,created_at)
        VALUES (?,?,'evidence_block',?,?,'after.jpg','image/jpeg',?,?,?)`, [id, workspaceId, submission, id, technicianId, submission, now()]);
    }
    const legacy = await createRecord(workspaceId, "service_report", {work_order_id: workOrderId, summary: "Earlier manual inspection"});
    const {rawToken} = await issueCustomerAccessGrant(workspaceId, {type: "user", id: userId}, {
      subjectType: "contact", subjectId: contactId, rootObjectType: "work_order", rootRecordId: workOrderId,
      capabilities: ["service_report.view"], expiresAt: new Date(Date.now() + 86400000).toISOString(),
    }, "https://example.test");
    const {cookieValue} = await exchangeCustomerAccessToken(rawToken);
    async function reports() {
      const grant = await resolveCustomerAccessSession(cookieValue);
      return (await resolveCustomerAccessContext(grant!)).serviceReports;
    }
    expect((await reports()).map(report => report.id)).toEqual([legacy.id]);
    const before = await getFieldHandoff(agent, workOrderId);
    expect(before).toMatchObject({workOrder: {asset: {id: assetId, name: "Cooling unit 4"}}, canPrepare: true, canPublish: false});
    expect(before.sources).toMatchObject([{visitId, submissionId, submittedBy: "Jordan Park", revision: 1,
      submittedByAvatarUrl: "/test/technician.svg", workPerformed: "Replaced the worn seal.", result: "", resultFieldKey: null, photos: [{id: validPhoto, name: "after.jpg"}], draft: null}]);

    const prepare = {action: "prepare", submissionId} as const;
    const readOnly = createRequestContext({...agent, principal: {...agent.principal!, apiKeyScopes: ["workspace:read"]}});
    expect((await getFieldHandoff(readOnly, workOrderId)).canPrepare).toBe(false);
    await expect(actOnFieldHandoff(readOnly, workOrderId, prepare)).rejects.toThrow();
    const [prepared, retry] = await Promise.all([actOnFieldHandoff(agent, workOrderId, prepare), actOnFieldHandoff(agent, workOrderId, prepare)]);
    expect(prepared).toEqual(retry);
    expect(prepared.sources[0].draft).toMatchObject({version: 1, status: "draft", summary: before.sources[0].workPerformed,
      resolution: "", preparedByType: "api_key", preparedByName: "Dispatch assistant", preparedByAvatarUrl: null, reportId: null});
    const publish = {action: "publish", submissionId, expectedVersion: 1, summary: "Seal replaced.", resolution: ""} as const;
    await expect(actOnFieldHandoff(agent, workOrderId, publish)).rejects.toThrow();
    await expect(actOnFieldHandoff(orgAdmin, workOrderId, {...publish, action: "save"})).rejects.toThrow();
    const saved = await actOnFieldHandoff(owner, workOrderId, {...publish, action: "save"});
    expect(saved.sources[0].draft?.version).toBe(2);
    expect(await actOnFieldHandoff(owner, workOrderId, {...publish, action: "save"})).toEqual(saved);
    await expect(actOnFieldHandoff(owner, workOrderId, {...publish, summary: "Stale revision"})).rejects.toThrow(/changed/i);
    const accepted = await acceptFormSubmission(workspaceId, submissionId, userId, undefined, null, {type: "api_key", id: userId});
    expect(accepted).toEqual({accepted: true, serviceReportId: undefined});
    expect((await reports()).map(report => report.id)).toEqual([legacy.id]);

    const approved = {...publish, expectedVersion: 2, summary: "Replaced the fan assembly seal."};
    const [published, publishedAgain] = await Promise.all([
      actOnFieldHandoff(owner, workOrderId, approved), actOnFieldHandoff(owner, workOrderId, approved),
    ]);
    expect(published).toEqual(publishedAgain);
    const draft = published.sources[0].draft!;
    expect(draft).toMatchObject({status: "published", version: 3, summary: approved.summary});
    expect((await reports()).map(report => report.id).sort()).toEqual([legacy.id, draft.reportId].sort());
    expect((await reports()).find(report => report.id === draft.reportId)?.summary).toBe(approved.summary);
    await expect(updateRecord(workspaceId, "service_report", draft.reportId!, {summary: "Overwrite"})).rejects.toThrow(/published/i);
    await expect(deleteRecord(workspaceId, "service_report", draft.reportId!, {hard: true})).rejects.toThrow(/published/i);
    await updateRecord(workspaceId, "service_report", legacy.id, {summary: "Corrected legacy report"});
    expect((await reports()).find(report => report.id === legacy.id)?.summary).toBe("Corrected legacy report");
    const audit = await queryAll<{action: string; actor_id: string; after_json: string}>(`SELECT action,actor_id,after_json
      FROM ${TABLES.auditLogs} WHERE workspace_id=? AND entity_id=? AND action LIKE 'field_report.%' ORDER BY action`, [workspaceId, workOrderId]);
    expect(audit.map(a => a.action)).toEqual(["field_report.prepare", "field_report.publish", "field_report.save"]);
    expect(audit[0].actor_id).toBe(agent.principal!.apiKeyId);
    expect(audit[1].actor_id).toBe(userId);
    expect(JSON.parse(audit[1].after_json)).toMatchObject({submissionId, sourceRevision: 1, visitId, reportId: draft.reportId});
    const newCustomer = await createRecord(workspaceId, "contact", {name: "Replacement customer"});
    await updateRecord(workspaceId, "work_order", workOrderId, {contact_id: newCustomer.id});
    expect(await reports()).toEqual([]);
  });

  it("rejects a source from another work order and invalidates a draft when the field record is corrected", async () => {
    const a = await fieldVisit({work_performed: "Checked wiring.", test_result: "24 V measured."});
    const b = await fieldVisit({work_performed: "Inspected motor."});
    const prepare = {action: "prepare", submissionId: a.submissionId} as const;
    await expect(actOnFieldHandoff(owner, b.workOrderId, prepare)).rejects.toThrow(/source/i);
    const wrongTenant = createRequestContext({...agent, workspaceId: genId("ws")});
    await expect(getFieldHandoff(wrongTenant, a.workOrderId)).rejects.toThrow();
    const prepared = await actOnFieldHandoff(owner, a.workOrderId, prepare);
    expect(prepared.sources[0].resultFieldKey).toBe("test_result");
    expect(prepared.sources[0].draft).toMatchObject({resolution: "24 V measured.", preparedByType: "user", preparedByName: principal.displayName, preparedByAvatarUrl: "/test/owner.svg"});
    await reviseFormSubmission(workspaceId, a.submissionId, technicianId, "Correct the reading");
    expect((await getFieldHandoff(owner, a.workOrderId)).sources).toEqual([]);
    await expect(actOnFieldHandoff(owner, a.workOrderId, {action: "publish", submissionId: a.submissionId,
      expectedVersion: 1, summary: "Wiring", resolution: "24 V"})).rejects.toThrow(/source/i);
  });
  it("shows persisted customer context only when the reviewing role may read each linked record", async () => {
    const { workOrderId } = await fieldVisit({ work_performed: "Replaced the filter." });
    const customer = await createRecord(workspaceId, "company", { name: "Northline Facilities" });
    const site = await createRecord(workspaceId, "service_site", { name: "Northline service depot", address: "Test service address", company_id: customer.id });
    await updateRecord(workspaceId, "work_order", workOrderId, { company_id: customer.id, service_site_id: site.id, work_order_number: "WO-1042" });
    expect((await getFieldHandoff(owner, workOrderId)).workOrder).toMatchObject({
      number: "WO-1042", customer: { id: customer.id, name: "Northline Facilities" }, site: { id: site.id, name: "Northline service depot" },
    });

    const readerId = genId("usr"), ts = now();
    await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,status,created_at,updated_at) VALUES (?,?,'Report reviewer','active',?,?)`,
      [readerId, readerId, ts, ts]);
    await execute(`INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,status,created_at,updated_at) VALUES (?,?,?,'viewer','active',?,?)`,
      [genId("membership"), workspaceId, readerId, ts, ts]);
    // This role can inspect operational work but has no customer/site/asset read
    // grants. The work order's foreign keys must not expose those records.
    await syncPackPermissionGroups(workspaceId, "handoff-context-test", [{ key: "review", label: "Report review",
      permissions: ["work_order.triage", "service_visit.read", "service_report.read"] }]);
    const [group] = await getPackPermissionGroups(workspaceId, "handoff-context-test");
    await assignPackPermissionGroup(workspaceId, group.id, readerId, userId);
    const restricted = createRequestContext({ workspaceId, workspaceRole: "viewer", organizationRole: "member",
      principal: { userId: readerId, displayName: "Report reviewer", email: null, authMethod: "session" } });
    const view = await getFieldHandoff(restricted, workOrderId);
    expect(view.workOrder).toMatchObject({ number: "WO-1042", customer: null, site: null, asset: null });
    expect(view.sources).toHaveLength(1);
    expect(view.canPrepare).toBe(false);
  });
  it("matches a dispatched requirement's immutable form version and preserves human review of legacy work-order forms", async () => {
    const {workOrderId, visitId, submissionId: unlinked} = await fieldVisit({work_performed: "Sealed the supply line."});
    const requirementId = genId("req"), itemId = genId("wi"), ts = now();
    await execute(`INSERT INTO ${TABLES.visitExecutionRequirements}
      (id,workspace_id,visit_id,binding_id,form_definition_id,form_version_id,label,created_at) VALUES (?,?,?,?,?,?,?,?)`,
      [requirementId,workspaceId,visitId,bindingId,formId,formVersionId,"Repair record",ts]);
    await execute(`INSERT INTO ${TABLES.workItems}
      (id,workspace_id,instance_id,step_id,kind,subject_type,subject_id,assignee_type,assignee_id,form_binding_id,created_at,updated_at)
      VALUES (?,?,?,?,'human_task','service_visit',?,'user',?,?,?,?)`,
      [itemId,workspaceId,"visit_execution:"+visitId,requirementId,visitId,technicianId,bindingId,ts,ts]);
    const bound = {formDefinitionId: formId, formVersionId, workItemId: itemId, subjectType: "service_visit", subjectId: visitId, bindingId};
    const draft = await saveFormDraft(workspaceId, { ...bound, submittedBy: technicianId, answers: {} });
    const photo = await visitAttachment(workspaceId, technicianId, { submissionId: draft.submissionId });
    const pdf = await visitAttachment(workspaceId, technicianId, { contentType: "application/pdf" });
    const evidence = { photos: { attachments: [photo, pdf] } };
    const {submissionId} = await submitForm(workspaceId, { ...bound, submittedBy: technicianId,
      draftSubmissionId: draft.submissionId, answers: {work_performed: "Verified pressure.", ...evidence} });
    expect((await getFieldHandoff(owner, workOrderId)).sources).toEqual([]);
    const other = await submitForm(workspaceId, {...bound, submittedBy: userId, answers: {work_performed: "Another member's note."}});
    await completeWorkItem(workspaceId, itemId, {type: "user", id: technicianId}, 1);
    const unrelated = await publishFormDefinition(workspaceId, {
      formKey: "field-repair-record", name: "Revised field record",
      schema: {blocks: [{block_type:"field",id:"work_performed"}]},
    }, userId);
    const wrong = await submitForm(workspaceId, {formDefinitionId: formId, formVersionId: unrelated.versionId,
      subjectType: "service_visit", subjectId: visitId, bindingId, submittedBy: technicianId,
      answers: {work_performed: "Submitted outside the dispatch requirement."}});
    expect((await getFieldHandoff(owner, workOrderId)).sources.map(s => s.submissionId)).toEqual([submissionId]);
    for (const id of [unlinked, wrong.submissionId, other.submissionId]) {
      await expect(actOnFieldHandoff(owner, workOrderId, {action: "prepare", submissionId: id})).rejects.toThrow(/source/i);
    }
    const edited = await reviseFormSubmission(workspaceId, submissionId, technicianId, "Add pressure reading");
    await submitForm(workspaceId, {...bound, submittedBy: technicianId, draftSubmissionId: edited.draftSubmissionId,
      answers: {work_performed: "Verified 2 bar.", ...evidence}});
    expect((await getFieldHandoff(owner, workOrderId)).sources[0].photos).toEqual([{ id: photo, name: photo + ".jpg" }]);
    expect((await getFieldHandoff(owner, workOrderId)).sources.map(s => s.submissionId)).toEqual([edited.draftSubmissionId]);
    await actOnFieldHandoff(agent, workOrderId, {action: "prepare", submissionId: edited.draftSubmissionId});
    const save = {action: "save", submissionId: edited.draftSubmissionId, expectedVersion: 1,
      summary: "Verified 2 bar.", resolution: ""} as const;
    expect((await actOnFieldHandoff(owner, workOrderId, save)).sources[0].draft?.version).toBe(2);
    expect((await actOnFieldHandoff(owner, workOrderId, save)).sources[0].draft?.version).toBe(2);

    const legacySubmission = await submitForm(workspaceId, {formDefinitionId: formId, bindingId,
      subjectType: "work_order", subjectId: workOrderId, submittedBy: technicianId, answers: {work_performed: "Manual inspection."}});
    await expect(acceptFormSubmission(workspaceId, legacySubmission.submissionId, userId,
      undefined, null, {type: "api_key", id: userId})).rejects.toThrow(/human reviewer/i);
    const accepted = await acceptFormSubmission(workspaceId, legacySubmission.submissionId, userId);
    expect(accepted.serviceReportId).toBeTruthy();
  });
});
