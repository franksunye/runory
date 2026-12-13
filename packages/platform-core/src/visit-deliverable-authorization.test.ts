import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TABLES, businessTable } from "./contracts";
import { visitAttachment, visitPhotoPair } from "./test/visit-attachment";
import { db, execute, genId, now, queryOne } from "./db";
import { runMigrations } from "./migrations";
import { installPack, loadPackManifest } from "./installer";
import { installPackFormContributions } from "./pack-form-contributions";
import { createRecord, _clearSoftDeleteColumnCache } from "./metadata";
import { arriveOnSite, cancelVisit, completeVisit, createVisit, startTravel, triageWorkOrder, type CommandActor } from "./fsm-commands";
import {
  acceptFormSubmission, getFormSubmission, getFormSubmissions, publishFormDefinition, returnFormSubmission,
  saveFormDraft, submitForm, submitFormHandler, validateAnswers,
} from "./forms";
import { getUserPermissionGroups } from "./permission-groups";
import { completeWorkItem, completeWorkItemHandler } from "./workflow";
import { executeCommand, type CommandEnvelope } from "./command-runtime";
import { reassignAssignment, releaseAssignment } from "./assignment";

const workspaceId = "ws_visit_deliverable_auth";
const otherWorkspaceId = "ws_visit_deliverable_other";
let technician: CommandActor;
let dispatcher: CommandActor;
let dispatchNumber = 0;

interface Deliverable {
  id: string;
  subject_id: string;
  form_definition_id: string;
  form_version_id: string;
  binding_id: string;
}

async function resetDatabase(): Promise<void> {
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearSoftDeleteColumnCache();
  await db.execute({ sql: "PRAGMA foreign_keys = OFF" });
  const tables = await db.execute({
    sql: "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  });
  for (const row of tables.rows as unknown as Array<{ name: string }>) {
    await db.execute({ sql: `DROP TABLE IF EXISTS "${row.name}"` });
  }
  await db.execute({ sql: "PRAGMA foreign_keys = ON" });
  await runMigrations();
}

async function createDeliverable(wsId = workspaceId): Promise<Deliverable> {
  const resource = await queryOne<{ id: string }>(
    `SELECT id FROM ${businessTable("technician")} WHERE workspace_id = ? AND user_id = ?`,
    [wsId, technician.id],
  );
  expect(resource).toBeDefined();
  const order = await createRecord(wsId, "work_order", {
    title: `Synthetic authorization visit ${++dispatchNumber}`,
    status: "new", priority: "medium", source: "manual",
  });
  await triageWorkOrder(wsId, order.id, dispatcher, 1, { priority: "medium" });
  const start = new Date(Date.UTC(2095, 0, dispatchNumber, 9));
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  await createVisit(wsId, order.id, dispatcher, 2, {
    title: "Synthetic deliverable",
    technicianId: resource!.id,
    scheduledStart: start.toISOString(),
    scheduledEnd: end.toISOString(),
  });
  const item = await queryOne<Deliverable>(
    `SELECT item.id, item.subject_id, requirement.form_definition_id,
            requirement.form_version_id, requirement.binding_id
     FROM ${TABLES.workItems} item
     JOIN ${TABLES.visitExecutionRequirements} requirement
       ON requirement.workspace_id = item.workspace_id AND requirement.id = item.step_id
     JOIN ${businessTable("service_visit")} visit
       ON visit.workspace_id = item.workspace_id AND visit.id = item.subject_id
     WHERE item.workspace_id = ? AND visit.work_order_id = ?`,
    [wsId, order.id],
  );
  expect(item).toBeDefined();
  return item!;
}

function deliverableInput(item: Deliverable, attachments: unknown[], submittedBy = technician.id) {
  return {
    formDefinitionId: item.form_definition_id,
    formVersionId: item.form_version_id,
    bindingId: item.binding_id,
    workItemId: item.id,
    subjectType: "service_visit",
    subjectId: item.subject_id,
    answers: {
      work_performed: "Synthetic permission regression",
      system_status_after_service: "operational",
      "cl-pre-service": { "cl-1": "pass", "cl-2": "pass", "cl-3": "pass", "cl-4": "pass" },
      "evi-photos": { attachments },
      "sig-customer": { acknowledged: true, signedBy: "Synthetic customer" },
    },
    submittedBy,
  };
}

async function submitDeliverable(item: Deliverable, wsId = workspaceId, submittedBy = technician.id) {
  const photos = await visitPhotoPair(wsId, submittedBy, item.id);
  return submitForm(wsId, deliverableInput(item, photos, submittedBy));
}

async function expectReady(item: Deliverable, wsId = workspaceId): Promise<void> {
  expect(await queryOne(
    `SELECT status, version FROM ${TABLES.workItems} WHERE workspace_id = ? AND id = ?`,
    [wsId, item.id],
  )).toMatchObject({ status: "ready", version: 1 });
}

async function assignmentIdFor(item: Deliverable): Promise<string> {
  return (await queryOne<{ assignment_id: string }>(
    `SELECT assignment_id FROM ${TABLES.visitExecutionItems} WHERE workspace_id = ? AND visit_id = ?`,
    [workspaceId, item.subject_id],
  ))!.assignment_id;
}

async function replacementTechnician(): Promise<{ resource_id: string; user_id: string }> {
  return (await queryOne<{ resource_id: string; user_id: string }>(
    `SELECT resource_id, user_id FROM ${businessTable("technician")}
     WHERE workspace_id = ? AND user_id IS NOT NULL AND user_id != ? LIMIT 1`,
    [workspaceId, technician.id],
  ))!;
}

function completionEnvelope(item: Deliverable): CommandEnvelope {
  return {
    commandId: genId("cmd"), workspaceId, commandType: "work_item.complete",
    aggregateType: "work_item", aggregateId: item.id, expectedVersion: 1,
    actor: technician, input: { workItemId: item.id, formData: null, expectedVersion: 1 },
    occurredAt: now(),
  };
}

async function expectCompletionFacts(item: Deliverable, count: number): Promise<void> {
  for (const [table, where, id] of [
    [TABLES.domainEvents, "aggregate_id = ? AND event_type = 'work_item.completed'", item.id],
    [TABLES.auditLogs, "entity_id = ? AND action = 'visit_execution.deliverable_complete'", item.subject_id],
    [TABLES.commandExecutions, "aggregate_id = ? AND command_type = 'work_item.complete'", item.id],
  ]) {
    const facts = await queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${table} WHERE workspace_id = ? AND ${where}`,
      [workspaceId, id],
    );
    expect(Number(facts?.count)).toBe(count);
  }
}

describe("assigned visit deliverable completion authorization", () => {
  beforeAll(async () => {
    await resetDatabase();
    for (const id of [workspaceId, otherWorkspaceId]) {
      const ts = now();
      await execute(
        `INSERT INTO ${TABLES.workspaces} (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
        [id, id, id, ts, ts],
      );
      await installPack(id, "fsm-pack", { includeDemoData: true });
    }
    const techUser = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:technician'`,
    );
    const dispatcherUser = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:dispatcher'`,
    );
    technician = { type: "user", id: techUser!.id };
    dispatcher = { type: "user", id: dispatcherUser!.id };
  });
  afterAll(resetDatabase);

  it("validates every dispatched evidence reference against the pinned form and active upload", async () => {
    const item = await createDeliverable();
    const own = await visitAttachment(workspaceId, technician.id);
    const other = await createDeliverable();
    const invalid = [
      genId("att"), 42, " ",
      await visitAttachment(otherWorkspaceId, technician.id),
      await visitAttachment(workspaceId, technician.id, { deleted: true }),
      await visitAttachment(workspaceId, technician.id, { contentType: "application/pdf" }),
      await visitAttachment(workspaceId, dispatcher.id),
      await visitAttachment(workspaceId, technician.id, { workItemId: other.id }),
      await visitAttachment(workspaceId, technician.id, { workItemId: item.id, submissionId: genId("fsub") }),
    ];
    for (const id of invalid) {
      await expect(submitForm(workspaceId, deliverableInput(item, [own, id]))).rejects.toThrow(/evidence/i);
    }
    expect(await getFormSubmissions(workspaceId, { subjectId: item.subject_id })).toEqual([]);
    await expectReady(item);
    const taskPhoto = await visitAttachment(workspaceId, dispatcher.id, { workItemId: item.id });
    const params = deliverableInput(item, [own, taskPhoto]);
    const commandId = genId("cmd");
    const saved = await submitForm(workspaceId, params, commandId);
    expect(await submitForm(workspaceId, params, commandId)).toEqual(saved);
  });

  it("rolls back a submission if an upload is deleted before the command commits", async () => {
    const item = await createDeliverable();
    const photo = await visitAttachment(workspaceId, technician.id);
    const params = deliverableInput(item, [photo]);
    const prepared = await submitFormHandler(workspaceId, params);
    await execute(`UPDATE ${TABLES.attachments} SET deleted_at = ? WHERE workspace_id = ? AND id = ?`,
      [now(), workspaceId, photo]);
    await expect(executeCommand({
      commandId: genId("cmd"), workspaceId, commandType: "form_submission.submit", aggregateType: "form_submission",
      aggregateId: params.formDefinitionId, actor: technician, expectedVersion: null, input: params, occurredAt: now(),
    }, async () => prepared)).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await getFormSubmissions(workspaceId, { subjectId: item.subject_id })).toEqual([]);
  });

  it("checks evidence for a matching dispatch snapshot even without a task ID", async () => {
    const item = await createDeliverable();
    const params = { ...deliverableInput(item, [genId("att")]), workItemId: undefined };
    await expect(submitForm(workspaceId, params)).rejects.toThrow(/evidence/i);
  });

  it("rechecks evidence when promoting initial drafts and returned corrections", async () => {
    const item = await createDeliverable();
    const bad = deliverableInput(item, [genId("att")]);
    await expect(saveFormDraft(workspaceId, bad)).rejects.toThrow(/evidence/i);
    const draft = await saveFormDraft(workspaceId, { ...bad, answers: {} });
    for (const params of [bad, { ...bad, workItemId: undefined, bindingId: undefined }]) {
      await expect(saveFormDraft(workspaceId, params)).rejects.toThrow(/evidence/i);
      await expect(submitForm(workspaceId, { ...params, draftSubmissionId: draft.submissionId })).rejects.toThrow(/evidence/i);
    }
    const original = await visitAttachment(workspaceId, technician.id, { submissionId: draft.submissionId });
    const unused = await visitAttachment(workspaceId, technician.id, { submissionId: draft.submissionId });
    const taskPhoto = await visitAttachment(workspaceId, technician.id, { workItemId: item.id });
    const initial = { ...deliverableInput(item, [original, taskPhoto]), draftSubmissionId: draft.submissionId,
      workItemId: undefined, bindingId: undefined };
    await submitForm(workspaceId, initial);
    await completeWorkItem(workspaceId, item.id, technician, 1);
    const reviewer = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:supervisor'`,
    );
    const { newSubmissionId } = await returnFormSubmission(workspaceId, draft.submissionId, reviewer!.id, "Correct reading");
    const correction = await getFormSubmission(workspaceId, newSubmissionId);
    const invalid = { ...deliverableInput(item, [unused]), draftSubmissionId: newSubmissionId };
    await expect(saveFormDraft(workspaceId, invalid)).rejects.toThrow(/evidence/i);
    await expect(submitForm(workspaceId, invalid)).rejects.toThrow(/evidence/i);
    expect(await getFormSubmission(workspaceId, newSubmissionId)).toEqual(correction);
    const amended = await visitAttachment(workspaceId, technician.id, { submissionId: newSubmissionId });
    const valid = { ...deliverableInput(item, [original, amended]), draftSubmissionId: newSubmissionId };
    await saveFormDraft(workspaceId, valid);
    expect(await submitForm(workspaceId, valid)).toEqual({ submissionId: newSubmissionId, revisionNumber: 2 });
    expect(JSON.parse((await getFormSubmission(workspaceId, draft.submissionId)).answers_json)).toEqual(initial.answers);
  });

  it.each(["reassigned", "released", "cancelled"])("blocks obsolete corrections after a Visit is %s", async change => {
    const item = await createDeliverable();
    const { submissionId } = await submitDeliverable(item);
    const reviewer = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:supervisor'`,
    );
    await completeWorkItem(workspaceId, item.id, technician, 1);
    const { newSubmissionId } = await returnFormSubmission(workspaceId, submissionId, reviewer!.id, "Private reason");
    const draft = await getFormSubmission(workspaceId, newSubmissionId);
    const replacement = await replacementTechnician();
    const hidden = { userId: replacement.user_id, role: "member" };
    const visible = { userId: technician.id, role: "member" };
    for (const filters of [{}, { workItemId: item.id }, { subjectId: item.subject_id }]) {
      const rows = await getFormSubmissions(workspaceId, filters, hidden);
      expect(rows.some(row => row.id === submissionId || row.id === newSubmissionId)).toBe(false);
    }
    await expect(getFormSubmission(workspaceId, submissionId, hidden)).rejects.toMatchObject({ name: "NotFoundError" });
    expect(await getFormSubmissions(workspaceId, { workItemId: item.id }, visible)).toHaveLength(2);
    expect(await getFormSubmission(workspaceId, newSubmissionId, visible)).toEqual(draft);
    const assignment = await assignmentIdFor(item);
    if (change === "reassigned") await reassignAssignment(workspaceId, assignment, replacement.resource_id, dispatcher.id);
    else if (change === "released") await releaseAssignment(workspaceId, assignment, dispatcher.id);
    else await cancelVisit(workspaceId, item.subject_id, { type: "user", id: reviewer!.id }, 1, "Cancellation");
    const params = {
      subjectType: "service_visit", subjectId: item.subject_id, workItemId: item.id,
      bindingId: item.binding_id, formDefinitionId: item.form_definition_id,
      formVersionId: item.form_version_id, submittedBy: technician.id, draftSubmissionId: newSubmissionId,
      answers: { ...JSON.parse(draft.answers_json), "sig-customer": { acknowledged: true, signedBy: "New signer" } },
    };
    await expect(saveFormDraft(workspaceId, params)).rejects.toThrow(/assigned technician/);
    await expect(submitForm(workspaceId, params)).rejects.toThrow(/assigned technician/);
    expect(await getFormSubmission(workspaceId, newSubmissionId)).toEqual(draft);
  });

  it("preserves the returned original while the assigned technician corrects a completed task", async () => {
    const { id: reviewer } = (await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:supervisor'`,
    ))!;
    const item = await createDeliverable();
    const context = {
      subjectType: "service_visit", subjectId: item.subject_id, workItemId: item.id,
      bindingId: item.binding_id, formDefinitionId: item.form_definition_id,
      formVersionId: item.form_version_id, submittedBy: technician.id,
    };
    const [before, after] = await visitPhotoPair(workspaceId, technician.id);
    const evidence = {
      work_performed: "Inspected seal", system_status_after_service: "needs_followup",
      "cl-pre-service": {
        "cl-1": { result: "fail", notes: "Seal worn" }, "cl-2": "na", "cl-3": "pass", "cl-4": "pass",
      },
      "evi-photos": { attachments: [before] },
    };
    const answers = { ...evidence, "sig-customer": { acknowledged: true, signedBy: "First signer" } };
    const { submissionId } = await submitForm(workspaceId, { ...context, answers });
    const original = await getFormSubmission(workspaceId, submissionId);
    await completeWorkItem(workspaceId, item.id, technician, 1);
    const task = () => queryOne(
      `SELECT id, status, version, completed_at FROM ${TABLES.workItems} WHERE workspace_id = ? AND id = ?`,
      [workspaceId, item.id],
    );
    const completed = await task();
    expect(completed).toMatchObject({ status: "completed", version: 2 });
    const reason = "Add the pressure reading and a photo of the new seal.";
    await expect(returnFormSubmission(workspaceId, submissionId, technician.id, reason)).rejects.toThrow(/permission/i);
    const commandId = genId("cmd");
    const decision = await returnFormSubmission(workspaceId, submissionId, reviewer, reason, commandId);
    expect(await returnFormSubmission(workspaceId, submissionId, reviewer, reason, commandId)).toEqual(decision);
    expect(await task()).toEqual(completed);
    const draft = await getFormSubmission(workspaceId, decision.newSubmissionId);
    const revision = {
      revision_number: 2, supersedes_submission_id: submissionId, work_item_id: item.id,
      binding_id: item.binding_id, form_definition_id: item.form_definition_id,
      form_version_id: item.form_version_id, subject_type: "service_visit", subject_id: item.subject_id,
    };
    expect(draft).toMatchObject({ ...revision, status: "draft" });
    expect(JSON.parse(draft.answers_json)).toEqual(evidence);
    const corrected = {
      ...evidence, work_performed: "Replaced seal. Pressure 2 bar.",
      "evi-photos": { attachments: [before, after] },
    };
    const saved = await saveFormDraft(workspaceId, { ...context, answers: corrected });
    expect(saved.submissionId).toBe(draft.id);
    expect(JSON.parse((await getFormSubmission(workspaceId, draft.id)).answers_json)).toEqual(corrected);
    const signed = { ...corrected, "sig-customer": { acknowledged: true, signedBy: "Second signer" } };
    const other = await replacementTechnician();
    for (const workItemId of [item.id, undefined]) {
      await expect(submitForm(workspaceId, {
        ...context, submittedBy:other.user_id, workItemId, answers:signed, draftSubmissionId:draft.id,
      })).rejects.toThrow(/assigned technician|permission/i);
    }
    expect((await getFormSubmission(workspaceId, draft.id)).status).toBe("draft");
    await expect(submitForm(workspaceId, {
      ...context, answers: signed, supersedesSubmissionId: draft.id,
    })).rejects.toThrow(/submitted or accepted/);
    const promoted = await submitForm(workspaceId, { ...context, answers: signed, draftSubmissionId: draft.id });
    expect(promoted).toEqual({ submissionId: draft.id, revisionNumber: 2 });
    const submitted = await getFormSubmission(workspaceId, draft.id);
    expect(submitted).toMatchObject({ ...revision, status: "submitted", submitted_by: technician.id });
    expect(JSON.parse(submitted.answers_json)).toEqual(signed);
    await acceptFormSubmission(workspaceId, draft.id, reviewer);
    expect(await getFormSubmission(workspaceId, draft.id)).toMatchObject({ status: "accepted", accepted_by: reviewer });
    expect(await getFormSubmission(workspaceId, submissionId)).toMatchObject({
      status: "returned", return_reason: reason, revision_number: 1, answers_json: original.answers_json,
      submitted_at: original.submitted_at, submitted_by: technician.id, form_version_id: item.form_version_id,
    });
    const audit = await queryOne<{ actor_id: string; after_json: string }>(
      `SELECT actor_id, after_json FROM ${TABLES.auditLogs}
       WHERE workspace_id = ? AND entity_id = ? AND action = 'form_submission.return'`,
      [workspaceId, submissionId],
    );
    expect(audit?.actor_id).toBe(reviewer);
    expect(JSON.parse(audit!.after_json)).toMatchObject({ return_reason: reason, new_submission_id: draft.id });
    expect(await task()).toEqual(completed);
    await expectCompletionFacts(item, 1);
    expect(await queryOne(
      `SELECT COUNT(*) AS count FROM ${TABLES.workItems} WHERE workspace_id = ? AND instance_id = ?`,
      [workspaceId, "visit_execution:" + item.subject_id],
    )).toEqual({ count: 1 });
  });

  it("rejects a blank supervisor return reason without changing the submission", async () => {
    const { id: reviewer } = (await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:supervisor'`,
    ))!;
    const item = await createDeliverable();
    const { submissionId } = await submitDeliverable(item);
    await completeWorkItem(workspaceId, item.id, technician, 1);
    await expect(returnFormSubmission(workspaceId, submissionId, reviewer, "  \n ")).rejects.toThrow(/reason/i);
    expect(await getFormSubmission(workspaceId, submissionId)).toMatchObject({ status: "submitted", return_reason: null });
    expect(await queryOne(
      `SELECT COUNT(*) AS count FROM ${TABLES.formSubmissions} WHERE workspace_id = ? AND supersedes_submission_id = ?`,
      [workspaceId, submissionId],
    )).toEqual({ count: 0 });
  });

  it("lets the installed member technician submit and complete their own deliverable without generic workflow authority", async () => {
    const groups = await getUserPermissionGroups(workspaceId, technician.id);
    expect(groups.flatMap((group) => group.permissions)).toEqual(expect.arrayContaining([
      "visit.execute", "forms.submission.submit",
    ]));
    expect(groups.flatMap((group) => group.permissions)).not.toContain("workflow.work_item.act");
    const item = await createDeliverable();
    const submission = await submitDeliverable(item);
    expect(submission.submissionId).toBeTruthy();
    const commandId = genId("cmd");
    const completion = await completeWorkItem(workspaceId, item.id, technician, 1, undefined, commandId);
    expect(completion.aggregate).toMatchObject({ id: item.id, status: "completed", version: 2 });
    await startTravel(workspaceId, item.subject_id, technician, 1);
    await arriveOnSite(workspaceId, item.subject_id, technician, 2);
    await completeVisit(workspaceId, item.subject_id, technician, 3);
    // Completion remains replayable after the enclosing Visit completes.
    expect(await completeWorkItem(workspaceId, item.id, technician, 1, undefined, commandId)).toEqual(completion);
    await expectCompletionFacts(item, 1);
  });

  it("keeps a visit draft on its dispatched template after the active form changes", async () => {
    const item = await createDeliverable();
    const newer = await publishFormDefinition(workspaceId, {
      formKey: "service-deliverable-checklist", name: "Updated field form",
      schema: {blocks: [{id: "new", block_type: "field", field_key: "new", field_type: "text", required: true}]},
    }, dispatcher.id);
    try {
      const context = {formDefinitionId: item.form_definition_id, subjectType: "service_visit",
        subjectId: item.subject_id, workItemId: item.id, bindingId: item.binding_id, submittedBy: technician.id};
      const draft = await saveFormDraft(workspaceId, {...context, answers: {work_performed: "Started"}});
      expect(await queryOne(`SELECT form_version_id FROM ${TABLES.formSubmissions} WHERE id = ?`, [draft.submissionId]))
        .toMatchObject({form_version_id: item.form_version_id});
      await expect(submitForm(workspaceId, {...context, formVersionId: newer.versionId, answers: {new: "yes"}})).rejects.toThrow(/dispatched/);
      const final = await submitForm(workspaceId, {...context, draftSubmissionId: draft.submissionId, answers: {
        work_performed: "Field work", system_status_after_service: "monitoring",
        "cl-pre-service": {"cl-1": "pass", "cl-2": "pass", "cl-3": "pass", "cl-4": "pass"},
        "evi-photos": {attachments: await visitPhotoPair(workspaceId, technician.id, item.id)}, "sig-customer": {acknowledged: true, signedBy: "Customer"},
      }});
      expect(final.submissionId).toBe(draft.submissionId);
    } finally {
      await execute(`UPDATE ${TABLES.formDefinitions} SET active_version_id = ? WHERE id = ?`,
        [item.form_version_id, item.form_definition_id]);
    }
  });

  it("keeps dispatched Visit snapshots immutable across a maintained Pack form update", async () => {
    const before = await createDeliverable();
    const requirement = await queryOne(`SELECT * FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id = ? AND visit_id = ?`, [workspaceId, before.subject_id]);
    const version = await queryOne(`SELECT * FROM ${TABLES.formDefinitionVersions} WHERE id = ?`, [before.form_version_id]);
    const forward = structuredClone(loadPackManifest("fsm-pack"));
    forward.version = "1.2.1";
    forward.formContributions![0].schema.blocks.push({ id: "optional-next", block_type: "field", required: false });
    const [updated] = await installPackFormContributions(workspaceId, forward);
    expect(updated.status).toBe("updated");
    const after = await createDeliverable();
    expect(after.form_version_id).toBe(updated.versionId);
    expect(after.form_version_id).not.toBe(before.form_version_id);
    expect(await queryOne(`SELECT * FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id = ? AND visit_id = ?`, [workspaceId, before.subject_id])).toEqual(requirement);
    expect(await queryOne(`SELECT * FROM ${TABLES.formDefinitionVersions} WHERE id = ?`, [before.form_version_id])).toEqual(version);
    await expect(submitDeliverable(before)).resolves.toHaveProperty("submissionId");
  });

  it("persists checklist notes in draft and original-submission readback", async () => {
    const item = await createDeliverable();
    const context = { formDefinitionId: item.form_definition_id, formVersionId: item.form_version_id,
      subjectType: "service_visit", subjectId: item.subject_id, workItemId: item.id,
      bindingId: item.binding_id, submittedBy: technician.id };
    const partial = { "cl-pre-service": { "cl-1": { result: null, notes: "Access inspection in progress" } } };
    const draft = await saveFormDraft(workspaceId, { ...context, answers: partial });
    expect(JSON.parse((await getFormSubmission(workspaceId, draft.submissionId)).answers_json)).toEqual(partial);
    const answers = { work_performed: "Inspected and isolated equipment", system_status_after_service: "needs_followup",
      "cl-pre-service": { "cl-1": { result: "fail", notes: "Access restricted; supervisor notified" }, "cl-2": "na", "cl-3": "pass", "cl-4": "pass" },
      "evi-photos": { attachments: [await visitAttachment(workspaceId, technician.id)] } };
    const submitted = await submitForm(workspaceId, { ...context, draftSubmissionId: draft.submissionId, answers });
    expect(JSON.parse((await getFormSubmission(workspaceId, submitted.submissionId)).answers_json)).toEqual(answers);
  });

  it("keeps legacy scalar answers valid and enforces only the pinned version's configured requirements", () => {
    const legacy = { blocks: [{ id: "inspection", block_type: "checklist" as const, items: [{ id: "item", label: "Inspection", required: true, pass_fail_na: true }] }] };
    for (const result of ["pass", "fail", "na"]) expect(() => validateAnswers(legacy, { inspection: { item: result } })).not.toThrow();
    const current = structuredClone(legacy);
    Object.assign(current.blocks[0].items[0], { required: false, note_required_on_fail: true });
    expect(() => validateAnswers(current, {})).not.toThrow();
    for (const notes of [undefined, "", "   ", 42]) {
      expect(() => validateAnswers(current, { inspection: { item: { result: "fail", notes } } })).toThrow(/requires a note/);
    }
    expect(() => validateAnswers(current, { inspection: { item: { result: "fail", notes: "Failure recorded" } } })).not.toThrow();
    expect(() => validateAnswers({ blocks: [
      { id: "photos", block_type: "evidence", required: false, required_count: 2 },
      { id: "customer", block_type: "signature", required: false },
      { id: "flag", block_type: "field", field_type: "boolean", required: true },
    ] }, { flag: false })).not.toThrow();
    expect(() => validateAnswers({ blocks: [{ id: "customer", block_type: "signature", required: true }] }, { customer: { acknowledged: true, signedBy: " " } })).toThrow(/signer label/);
  });

  it("counts distinct uploaded attachment IDs in required field evidence", () => {
    const schema = {blocks: [{id: "photos", block_type: "evidence" as const, required: true, required_count: 2}]};
    expect(() => validateAnswers(schema, {photos: {attachments: ["before", "before"]}})).toThrow(/distinct/);
    expect(() => validateAnswers(schema, {photos: {attachments: ["before", 42]}})).toThrow(/distinct/);
    expect(() => validateAnswers(schema, {photos: {attachments: ["before", "after"]}})).not.toThrow();
  });

  it.each(["another_user", "unassigned", "generic_workflow", "missing_requirement"])(
    "rejects a technician's completion of %s work",
    async (scenario) => {
      const item = await createDeliverable();
      await submitDeliverable(item);
      if (scenario === "another_user") {
        await execute(`UPDATE ${TABLES.workItems} SET assignee_id = ? WHERE id = ?`, [dispatcher.id, item.id]);
      } else if (scenario === "unassigned") {
        await execute(`UPDATE ${TABLES.workItems} SET assignee_type = NULL, assignee_id = NULL WHERE id = ?`, [item.id]);
      } else if (scenario === "generic_workflow") {
        await execute(`UPDATE ${TABLES.workItems} SET instance_id = 'workflow:synthetic' WHERE id = ?`, [item.id]);
      } else {
        await execute(`DELETE FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id = ? AND visit_id = ?`, [workspaceId, item.subject_id]);
      }
      await expect(completeWorkItem(workspaceId, item.id, technician, 1))
        .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expectReady(item);
    },
  );

  it("retains the required evidence gate and optimistic version check", async () => {
    const item = await createDeliverable();
    await expect(completeWorkItem(workspaceId, item.id, technician, 1))
      .rejects.toMatchObject({ code: "REQUIRED_INPUT_MISSING" });
    await submitDeliverable(item);
    await expect(completeWorkItem(workspaceId, item.id, technician, 9))
      .rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    await expectReady(item);
  });

  it("does not extend a technician's API key authority to this human-user resource policy", async () => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    await expect(completeWorkItem(workspaceId, item.id, { ...technician, type: "api_key" }, 1))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expectReady(item);
  });

  it("moves pending deliverables to the new technician atomically and rejects stale ownership and versions", async () => {
    const item = await createDeliverable();
    const replacement = await replacementTechnician();
    await reassignAssignment(workspaceId, await assignmentIdFor(item), replacement.resource_id, dispatcher.id);
    expect(await queryOne(
      `SELECT assignee_type, assignee_id, status, version FROM ${TABLES.workItems} WHERE id = ?`, [item.id],
    )).toMatchObject({ assignee_type: "user", assignee_id: replacement.user_id, status: "ready", version: 2 });
    await expect(completeWorkItem(workspaceId, item.id, technician, 2))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    const newTechnician: CommandActor = { type: "user", id: replacement.user_id };
    await submitDeliverable(item, workspaceId, replacement.user_id);
    await expect(completeWorkItem(workspaceId, item.id, newTechnician, 1))
      .rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    const completed = await completeWorkItem(workspaceId, item.id, newTechnician, 2);
    expect(completed.aggregate).toMatchObject({ status: "completed", assignee_id: replacement.user_id, version: 3 });
    // A later dispatch change must not rewrite who completed an earlier task.
    const originalResource = (await queryOne<{ resource_id: string }>(
      `SELECT resource_id FROM ${businessTable("technician")} WHERE workspace_id = ? AND user_id = ?`,
      [workspaceId, technician.id],
    ))!;
    await reassignAssignment(workspaceId, await assignmentIdFor(item), originalResource.resource_id, dispatcher.id);
    expect(await queryOne(
      `SELECT assignee_id, status, version FROM ${TABLES.workItems} WHERE id = ?`, [item.id],
    )).toMatchObject({ assignee_id: replacement.user_id, status: "completed", version: 3 });
    await expectCompletionFacts(item, 1);
  });

  it.each(["cancelled", "released"])("rejects a %s execution assignment before completion", async (scenario) => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    if (scenario === "cancelled") {
      await cancelVisit(workspaceId, item.subject_id, technician, 1, "Synthetic cancelled visit");
    } else {
      await releaseAssignment(workspaceId, await assignmentIdFor(item), dispatcher.id);
    }
    await expect(completeWorkItem(workspaceId, item.id, technician, 1))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expectReady(item);
    await expectCompletionFacts(item, 0);
  });

  it.each(["cancelled", "released", "reassigned"])("rolls back all completion facts if authorization races with %s work", async (scenario) => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    const prepared = await completeWorkItemHandler(workspaceId, item.id, technician, 1);
    const envelope = completionEnvelope(item);
    await expect(executeCommand(envelope, async () => {
      // executeCommand authorizes before entering this handler. Interleave the
      // competing real domain operation deterministically before its commit.
      if (scenario === "cancelled") {
        await cancelVisit(workspaceId, item.subject_id, technician, 1, "Synthetic cancellation race");
      } else if (scenario === "released") {
        await releaseAssignment(workspaceId, await assignmentIdFor(item), dispatcher.id);
      } else {
        const replacement = await replacementTechnician();
        await reassignAssignment(workspaceId, await assignmentIdFor(item), replacement.resource_id, dispatcher.id);
      }
      return prepared;
    })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await queryOne(`SELECT status FROM ${TABLES.workItems} WHERE id = ?`, [item.id]))
      .toMatchObject({ status: "ready" });
    await expectCompletionFacts(item, 0);
    await expect(completeWorkItem(workspaceId, item.id, technician, 1, undefined, envelope.commandId))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expectCompletionFacts(item, 0);
  });

  it("commits only one completion when two handlers observed the same work-item version", async () => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    const first = await completeWorkItemHandler(workspaceId, item.id, technician, 1);
    const stale = await completeWorkItemHandler(workspaceId, item.id, technician, 1);
    await executeCommand(completionEnvelope(item), async () => first);
    await expect(executeCommand(completionEnvelope(item), async () => stale))
      .rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    await expectCompletionFacts(item, 1);
    expect(await queryOne(`SELECT status, version FROM ${TABLES.workItems} WHERE id = ?`, [item.id]))
      .toMatchObject({ status: "completed", version: 2 });
  });

  it("rejects a viewer even when their installed business role grants the visit permissions", async () => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    await execute(`UPDATE ${TABLES.workspaceMemberships} SET role = 'viewer' WHERE workspace_id = ? AND user_id = ?`, [workspaceId, technician.id]);
    try {
      await expect(completeWorkItem(workspaceId, item.id, technician, 1))
        .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    } finally {
      await execute(`UPDATE ${TABLES.workspaceMemberships} SET role = 'member' WHERE workspace_id = ? AND user_id = ?`, [workspaceId, technician.id]);
    }
    await expectReady(item);
  });

  it("rejects another tenant's task both through the wrong workspace and after membership removal", async () => {
    const item = await createDeliverable(otherWorkspaceId);
    await submitDeliverable(item, otherWorkspaceId);
    await expect(completeWorkItem(workspaceId, item.id, technician, 1))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await execute(`DELETE FROM ${TABLES.workspaceMemberships} WHERE workspace_id = ? AND user_id = ?`, [otherWorkspaceId, technician.id]);
    await expect(completeWorkItem(otherWorkspaceId, item.id, technician, 1))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expectReady(item, otherWorkspaceId);
  });

  it.each(["permission", "source", "actor", "version"])("honors a changed persisted contract %s", async (changedField) => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    const row = await queryOne<{ contract_json: string; source_id: string }>(
      `SELECT contract_json, source_id FROM ${TABLES.workspaceCommandContracts} WHERE workspace_id = ? AND command_key = 'work_item.complete'`,
      [workspaceId],
    );
    const contract = JSON.parse(row!.contract_json);
    if (changedField === "permission") contract.permission = "custom.restricted.complete";
    if (changedField === "actor") contract.allowedActorTypes = ["system"];
    if (changedField === "version") contract.contractVersion = "2.0.0";
    await execute(
      `UPDATE ${TABLES.workspaceCommandContracts} SET contract_json = ?, source_id = ? WHERE workspace_id = ? AND command_key = 'work_item.complete'`,
      [JSON.stringify(contract), changedField === "source" ? "custom.workflow" : row!.source_id, workspaceId],
    );
    try {
      await expect(completeWorkItem(workspaceId, item.id, technician, 1))
        .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    } finally {
      await execute(
        `UPDATE ${TABLES.workspaceCommandContracts} SET contract_json = ?, source_id = ? WHERE workspace_id = ? AND command_key = 'work_item.complete'`,
        [row!.contract_json, row!.source_id, workspaceId],
      );
    }
    await expectReady(item);
  });

  it.each(["visit.execute", "forms.submission.submit"])("requires the existing %s business permission", async (permission) => {
    const item = await createDeliverable();
    await submitDeliverable(item);
    const group = await queryOne<{ id: string; permissions_json: string }>(
      `SELECT id, permissions_json FROM ${TABLES.packPermissionGroups}
       WHERE workspace_id = ? AND pack_id = 'fsm-pack' AND group_key = 'field_technician'`,
      [workspaceId],
    );
    await execute(`UPDATE ${TABLES.packPermissionGroups} SET permissions_json = ? WHERE id = ?`, [
      JSON.stringify((JSON.parse(group!.permissions_json) as string[]).filter((value) => value !== permission)),
      group!.id,
    ]);
    try {
      await expect(completeWorkItem(workspaceId, item.id, technician, 1))
        .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    } finally {
      await execute(`UPDATE ${TABLES.packPermissionGroups} SET permissions_json = ? WHERE id = ?`, [group!.permissions_json, group!.id]);
    }
    await expectReady(item);
  });
});
