/** Synthetic FSM roles. Commands, authorization, migrations and outbox are real.
 * Only delivery to the external provider is replaced. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import webpush from "web-push";
import { visitPhotoPair } from "./test/visit-attachment";
import { TABLES, businessTable } from "./contracts";
import { execute, genId, now, queryOne, ensureSchema } from "./db";
import { installPack } from "./installer";
import { assignPackPermissionGroup, getPackPermissionGroups, syncPackPermissionGroups } from "./permission-groups";
import { createRecord } from "./metadata";
import { cancelVisit, createVisit, triageWorkOrder } from "./fsm-commands";
import { approvalDecide, claimWorkItem, getMyWork, completeWorkItem, publishWorkflowDefinition, startWorkflow } from "./workflow";
import { submitForm, returnFormSubmission } from "./forms";
import { reassignAssignment, releaseAssignment } from "./assignment";
import { cancelSchedule, rescheduleSchedule } from "./schedule";
import { createPushSubscription } from "./push-subscriptions";
import { updatePushPreferences } from "./push-preferences";
import { getOutboxMessages } from "./outbox";
import { deliverWebPushMessage } from "./push-delivery";
import { sendPushNotification } from "./web-push-provider";

vi.mock("./web-push-provider", async (original) => ({
  ...await original<typeof import("./web-push-provider")>(), sendPushNotification: vi.fn(),
}));

const directory = mkdtempSync(join(tmpdir(), "runory-push-visit-"));
const originalDb = globalThis.__platformDb;
const originalSchema = globalThis.__platformSchemaReady;
const originalMigrations = globalThis.__platformMigrationsRun;
const workspaceId = genId("ws");
const send = vi.mocked(sendPushNotification);
let sequence = 0;

async function enroll(role: string) {
  const person = await queryOne<{ id: string; membership: string }>(
    `SELECT u.id, m.id AS membership FROM ${TABLES.users} u JOIN ${TABLES.workspaceMemberships} m
      ON m.user_id = u.id AND m.status = 'active' WHERE u.external_id = ? AND m.workspace_id = ?`,
    ["persona:" + role, workspaceId],
  );
  if (!person) throw new Error("Missing synthetic role " + role);
  const sessionId = genId("ses");
  await execute(`INSERT INTO ${TABLES.sessions} (id,user_id,token_hash,created_at,last_used_at,expires_at)
    VALUES (?,?,?,?,?,?)`, [sessionId, person.id, genId("hash"), now(), now(), new Date(Date.now() + 3600000).toISOString()]);
  const subscription = await createPushSubscription({
    sessionId,
    workspaceId, principalType: "workspace_membership", principalId: person.membership,
    endpoint: "https://fcm.googleapis.com/fcm/send/" + genId("synthetic"),
    p256dh: "synthetic-public", auth: "synthetic-auth",
  });
  return { actor: { type: "user" as const, id: person.id }, membershipId: person.membership, deviceId: subscription.id, sessionId };
}

let technician: Awaited<ReturnType<typeof enroll>>;
let dispatcher: typeof technician;
let supervisor: typeof technician;
let backup: typeof technician;

beforeAll(async () => {
  vi.stubEnv("RUNORY_WEB_PUSH_ENABLED", "1");
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "mailto:push@example.invalid");
  globalThis.__platformDb = createClient({ url: "file:" + join(directory, "visit.db") });
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  await ensureSchema();
  await execute(`INSERT INTO ${TABLES.workspaces} (id,name,slug,created_at,updated_at) VALUES (?,?,?,?,?)`,
    [workspaceId, "Synthetic repairs", workspaceId, now(), now()]);
  await installPack(workspaceId, "fsm-pack", { includeDemoData: true });
  technician = await enroll("technician");
  dispatcher = await enroll("dispatcher");
  supervisor = await enroll("supervisor");
  backup = await enroll("technician-james");
});

afterAll(() => {
  vi.unstubAllEnvs();
  globalThis.__platformDb?.close();
  globalThis.__platformDb = originalDb;
  globalThis.__platformMigrationsRun = originalMigrations;
  globalThis.__platformSchemaReady = originalSchema;
  rmSync(directory, { recursive: true, force: true });
});

beforeEach(() => {
  send.mockReset().mockResolvedValue({ accepted: true, expired: false, statusCode: 201 });
});

async function prepare() {
  const profile = await queryOne<{ id: string }>(
    `SELECT id FROM ${businessTable("technician")} WHERE workspace_id = ? AND user_id = ?`,
    [workspaceId, technician.actor.id],
  );
  const order = await createRecord(workspaceId, "work_order", {
    title: "Private repair notes", status: "new", priority: "medium", source: "manual",
  });
  await triageWorkOrder(workspaceId, order.id, dispatcher.actor, 1);
  const start = Date.UTC(2095, 0, ++sequence, 9);
  const plan = {
    technicianId: profile!.id, scheduledStart: new Date(start).toISOString(),
    scheduledEnd: new Date(start + 3600000).toISOString(), notes: "Private location",
  };
  const id = genId("cmd");
  const dispatch = () => createVisit(workspaceId, order.id, dispatcher.actor, 2, plan, id);
  const visit = () => queryOne<{ id: string; assignment_id: string }>(
    `SELECT id, assignment_id FROM ${businessTable("service_visit")} WHERE workspace_id = ? AND work_order_id = ?`,
    [workspaceId, order.id],
  );
  return { order, dispatch, visit };
}

async function jobs() {
  return (await getOutboxMessages(workspaceId, { limit: 200 }))
    .filter(job => job.messageType === "message_delivery.web_push");
}

it("dispatches once through work_order.create_visit, links the Technician's My Work and records provider acceptance", async () => {
  const { dispatch, visit } = await prepare();
  const prior = (await jobs()).length;
  const created = await dispatch();
  expect(await dispatch()).toEqual(created);
  const record = (await visit())!;
  const work = await getMyWork(workspaceId, technician.actor.id, { subjectType: "service_visit", limit: 100 });
  expect(work.items.some(item => item.subject_id === record.id && created.workItemIds.includes(item.id))).toBe(true);
  const queue = await jobs();
  expect(queue).toHaveLength(prior + 1);
  const target = "/m/w/" + workspaceId + "/visits/" + record.id;
  const job = queue.find(entry => entry.payload.route === target)!;
  expect(job).toMatchObject({ status: "pending", payload: {
    category: "work_assignment", subscriptionId: technician.deviceId, principalId: technician.membershipId,
    tag: "assignment:" + record.assignment_id,
  } });
  expect(JSON.stringify(job.payload)).not.toContain("Private");
  expect(send.mock.calls.length).toBe(0);
  await deliverWebPushMessage(workspaceId, job.id);
  await deliverWebPushMessage(workspaceId, job.id);
  expect(send.mock.calls.length).toBe(1);
  expect(send.mock.calls[0][0].id).toBe(technician.deviceId);
  expect(send.mock.calls[0][1]).toMatchObject({ route: target, version: 1 });
  expect(await queryOne(`SELECT status FROM ${TABLES.messageDeliveries} WHERE workspace_id = ? AND id = ?`,
    [workspaceId, job.payload.deliveryId])).toMatchObject({ status: "accepted" });
});

it("preserves in-product work for a Technician who opted out of assignment alerts", async () => {
  const { dispatch, visit } = await prepare();
  const prior = (await jobs()).length;
  const toggle = (enabled: boolean) => updatePushPreferences(workspaceId, "workspace_membership",
    technician.membershipId, { workAssignmentEnabled: enabled });
  await toggle(false);
  try {
    await dispatch();
    expect(await jobs()).toHaveLength(prior);
    const record = (await visit())!;
    const work = await getMyWork(workspaceId, technician.actor.id, { subjectType: "service_visit", limit: 100 });
    expect(work.items.some(item => item.subject_id === record.id)).toBe(true);
  } finally {
    await toggle(true);
  }
});

async function reassign(assignmentId: string) {
  const replacement = await queryOne<{ resource_id: string }>(
    `SELECT resource_id FROM ${businessTable("technician")}
      WHERE workspace_id = ? AND user_id = ?`, [workspaceId, backup.actor.id]);
  const { newAssignmentId } = await reassignAssignment(workspaceId, assignmentId, replacement!.resource_id, dispatcher.actor.id);
  return { nextTech: backup, newAssignmentId };
}

async function returnFieldSubmission() {
  const { dispatch, visit } = await prepare();
  await dispatch();
  const record = (await visit())!;
  const requirement = await queryOne<{ form_definition_id: string; form_version_id: string; binding_id: string; task_id: string }>(
    `SELECT r.form_definition_id, r.form_version_id, r.binding_id, i.id AS task_id
     FROM ${TABLES.visitExecutionRequirements} r JOIN ${TABLES.workItems} i
       ON i.workspace_id = r.workspace_id AND i.step_id = r.id
     WHERE r.workspace_id = ? AND r.visit_id = ?`, [workspaceId, record.id]);
  const submission = await submitForm(workspaceId, {
    formDefinitionId: requirement!.form_definition_id, formVersionId: requirement!.form_version_id,
    bindingId: requirement!.binding_id, workItemId: requirement!.task_id, subjectType: "service_visit",
    subjectId: record.id, submittedBy: technician.actor.id, answers: {
      work_performed: "Private repair notes", system_status_after_service: "operational",
      "cl-pre-service": { "cl-1": "pass", "cl-2": "pass", "cl-3": "pass", "cl-4": "pass" },
      "evi-photos": { attachments: await visitPhotoPair(workspaceId, technician.actor.id, requirement!.task_id) },
      "sig-customer": { acknowledged: true, signedBy: "Private signature" },
    },
  });
  await completeWorkItem(workspaceId, requirement!.task_id, technician.actor, 1);
  const prior = (await jobs()).length;
  const id = genId("cmd");
  const correct = () => returnFormSubmission(workspaceId, submission.submissionId, supervisor.actor.id,
    "Private reason", id);
  const revision = await correct();
  expect(await correct()).toEqual(revision);
  expect(await queryOne(`SELECT status FROM ${TABLES.formSubmissions} WHERE workspace_id = ? AND id = ?`,
    [workspaceId, revision.newSubmissionId])).toMatchObject({ status: "draft" });
  const queue = await jobs();
  expect(queue).toHaveLength(prior + 1);
  const job = queue.find(entry => entry.payload.tag === "work-item:" + requirement!.task_id)!;
  expect(job).toMatchObject({ payload: { category: "work_returned", subscriptionId: technician.deviceId,
    route: "/m/w/" + workspaceId + "/visits/" + record.id } });
  expect(JSON.stringify(job.payload)).not.toContain("Private");
  return { job, record };
}

it("routes a returned field submission back to its Visit without exposing the reason", async () => {
  const { job } = await returnFieldSubmission();
  await deliverWebPushMessage(workspaceId, job.id);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["reassigned", "cancelled", "released"])("suppresses a queued correction when the Visit is %s", async change => {
  const { job, record } = await returnFieldSubmission();
  if (change === "reassigned") await reassign(record.assignment_id);
  else if (change === "released") await releaseAssignment(workspaceId, record.assignment_id, dispatcher.actor.id, "Release");
  else await cancelVisit(workspaceId, record.id, supervisor.actor, 1, "Private reason");
  await deliverWebPushMessage(workspaceId, job.id);
  expect(send).not.toHaveBeenCalled();
});

it("suppresses the old Technician's queued alert if dispatch reassigns before delivery", async () => {
  const { dispatch, visit } = await prepare();
  await dispatch();
  const record = (await visit())!;
  const job = (await jobs()).find(entry => entry.payload.tag === "assignment:" + record.assignment_id)!;
  const { nextTech, newAssignmentId } = await reassign(record.assignment_id);
  const current = await getMyWork(workspaceId, technician.actor.id, { subjectType: "service_visit", limit: 100 });
  expect(current.items.some(item => item.subject_id === record.id)).toBe(false);
  await deliverWebPushMessage(workspaceId, job.id);
  expect(send.mock.calls.length).toBe(0);
  const replacementJobs = (await jobs()).filter(entry => entry.payload.tag === "assignment:" + newAssignmentId);
  expect(replacementJobs).toMatchObject([{ payload: {
    category: "work_assignment", subscriptionId: nextTech.deviceId,
    route: "/m/w/" + workspaceId + "/visits/" + record.id,
  } }]);
  const next = await getMyWork(workspaceId, nextTech.actor.id, { subjectType: "service_visit", limit: 100 });
  expect(next.items.some(item => item.subject_id === record.id)).toBe(true);
  await deliverWebPushMessage(workspaceId, replacementJobs[0].id);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].id).toBe(nextTech.deviceId);
});

it("notifies the eligible review group once and routes its return to the new correction task", async () => {
  const { order } = await prepare();
  const workflowKey = "review-push-fixture";
  // Generic correction tasks need workflow.work_item.act, beyond the FSM form permissions.
  const editor = await enroll("technician-maria");
  await syncPackPermissionGroups(workspaceId, "fsm-pack", [{
    key: "corrections", label: "Correction staff", permissions: ["workflow.work_item.act"],
  }]);
  const group = (await getPackPermissionGroups(workspaceId, "fsm-pack")).find(g => g.groupKey === "corrections")!;
  await assignPackPermissionGroup(workspaceId, group.id, editor.actor.id, supervisor.actor.id);
  await publishWorkflowDefinition(workspaceId, {
    workflowKey, name: "Review repair", targetObject: "work_order", initialState: "triaged",
    steps: [
      { id: "start", kind: "start", next: "review" },
      { id: "review", kind: "approval", assigneeRule: { permissionGroup: "service_supervisor" },
        onApprove: "end", onReturn: "correction" },
      { id: "correction", kind: "human_task", assigneeRule: { userId: editor.actor.id }, next: "review" },
      { id: "end", kind: "end" },
    ],
  }, dispatcher.actor.id);
  const { instanceId } = await startWorkflow(workspaceId, workflowKey, "work_order", order.id, dispatcher.actor);
  const work = await getMyWork(workspaceId, supervisor.actor.id, { kind: "approval" });
  const item = work.items.find(candidate => candidate.instance_id === instanceId)!;
  expect(item.status).toBe("ready");
  const reviews = (await jobs()).filter(job => job.payload.route === "/m/w/" + workspaceId + "/work/" + item.id);
  expect(reviews).toMatchObject([{ payload: { category: "approval_ready", subscriptionId: supervisor.deviceId } }]);
  const id = genId("cmd");
  const decide = () => approvalDecide(workspaceId, item.id, supervisor.actor, "returned", "Private reason", item.version, id);
  const returned = await decide();
  expect(await decide()).toEqual(returned);
  const next = returned.workItemIds[0];
  expect(next).toBeTruthy();
  const corrections = (await jobs()).filter(job => job.payload.route === "/m/w/" + workspaceId + "/work/" + next);
  expect(corrections).toMatchObject([{ payload: { category: "work_returned", subscriptionId: editor.deviceId } }]);
  expect(JSON.stringify(corrections)).not.toContain("Private");
  await deliverWebPushMessage(workspaceId, reviews[0].id);
  expect(send).not.toHaveBeenCalled();
  await deliverWebPushMessage(workspaceId, corrections[0].id);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].id).toBe(editor.deviceId);
  const resubmitted = await completeWorkItem(workspaceId, next, editor.actor, 1);
  const newReview = (await jobs()).filter(job =>
    job.payload.route === "/m/w/" + workspaceId + "/work/" + resubmitted.workItemIds[0]);
  expect(newReview).toMatchObject([{ payload: { category: "approval_ready", subscriptionId: supervisor.deviceId } }]);
  await deliverWebPushMessage(workspaceId, newReview[0].id);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].id).toBe(supervisor.deviceId);
});

it("does not send an approval request for claiming an ordinary task", async () => {
  const { order } = await prepare();
  const workflowKey = "task-push-fixture";
  await publishWorkflowDefinition(workspaceId, {
    workflowKey, name: "Inspect repair", targetObject: "work_order", initialState: "triaged",
    steps: [
      { id: "start", kind: "start", next: "inspect" },
      { id: "inspect", kind: "human_task", assigneeRule: { userId: supervisor.actor.id }, next: "end" },
      { id: "end", kind: "end" },
    ],
  }, dispatcher.actor.id);
  const { instanceId } = await startWorkflow(workspaceId, workflowKey, "work_order", order.id, dispatcher.actor);
  const work = await getMyWork(workspaceId, supervisor.actor.id, { kind: "human_task" });
  const item = work.items.find(candidate => candidate.instance_id === instanceId)!;
  expect(item.status).toBe("ready");
  await claimWorkItem(workspaceId, item.id, supervisor.actor, item.version);
  const reviews = (await jobs()).filter(job => job.payload.category === "approval_ready"
    && job.payload.route === "/m/w/" + workspaceId + "/work/" + item.id);
  expect(reviews).toHaveLength(0);
});

it("cancels an earlier queued assignment when the associated Visit is cancelled", async () => {
  const { dispatch, visit } = await prepare();
  await dispatch();
  const record = (await visit())!;
  const job = (await jobs()).find(entry => entry.payload.tag === "assignment:" + record.assignment_id)!;
  const id = genId("cmd");
  const cancel = () => cancelVisit(workspaceId, record.id, supervisor.actor, 1, "Private reason", id);
  const result = await cancel();
  expect(await cancel()).toEqual(result);
  expect(await queryOne(`SELECT status FROM ${TABLES.visitExecutionItems} WHERE visit_id = ?`, [record.id]))
    .toMatchObject({ status: "cancelled" });
  await deliverWebPushMessage(workspaceId, job.id);
  expect(send).not.toHaveBeenCalled();
  const changes = (await jobs()).filter(job => job.payload.category === "schedule_change"
    && job.payload.route === "/m/w/" + workspaceId + "/visits/" + record.id);
  expect(changes).toMatchObject([{ payload: { subscriptionId: technician.deviceId } }]);
  expect(JSON.stringify(changes)).not.toContain("Private");
  await deliverWebPushMessage(workspaceId, changes[0].id);
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not permanently lose a dispatch intent if its first transactional enqueue fails", async () => {
  const { dispatch, visit } = await prepare();
  await execute(`CREATE TRIGGER fail_push_queue BEFORE INSERT ON ${TABLES.outboxMessages}
    WHEN NEW.message_type = 'message_delivery.web_push'
    BEGIN SELECT RAISE(ABORT, 'synthetic_queue_fault'); END`);
  try {
    await expect(dispatch()).rejects.toThrow();
    expect(await visit()).toBeUndefined();
  } finally {
    await execute("DROP TRIGGER fail_push_queue");
  }
  await dispatch();
  const record = (await visit())!;
  const queue = (await jobs()).filter(entry => entry.payload.tag === "assignment:" + record.assignment_id);
  expect(queue).toHaveLength(1);
});

it("alerts on a reschedule and withholds a superseded update after schedule cancellation", async () => {
  const { dispatch, visit } = await prepare();
  await dispatch();
  const record = (await visit())!;
  const schedule = await queryOne<{ id: string }>(
    `SELECT id FROM ${TABLES.scheduleEntries}
      WHERE workspace_id = ? AND subject_type = 'service_visit' AND subject_id = ?`, [workspaceId, record.id]);
  const move = (day: number) => rescheduleSchedule(workspaceId, schedule!.id,
    new Date(Date.UTC(2096, 0, day, 8)).toISOString(), new Date(Date.UTC(2096, 0, day, 9)).toISOString(),
    dispatcher.actor.id);
  const changes = async () => (await jobs()).filter(job =>
    job.payload.tag === "schedule:" + schedule!.id && job.status === "pending");
  await move(1);
  const first = await changes();
  const target = "/m/w/" + workspaceId;
  expect(first).toMatchObject([{ payload: { category: "schedule_change", subscriptionId: technician.deviceId,
    route: target + "/visits/" + record.id } }]);
  await deliverWebPushMessage(workspaceId, first[0].id);
  expect(send).toHaveBeenCalledTimes(1);
  await move(2);
  const [stale] = await changes();
  await cancelSchedule(workspaceId, schedule!.id, dispatcher.actor.id, "Private cancellation reason");
  await deliverWebPushMessage(workspaceId, stale.id);
  expect(send).toHaveBeenCalledTimes(1);
  const cancellation = await changes();
  expect(cancellation).toMatchObject([{ payload: { category: "schedule_change", subscriptionId: technician.deviceId,
    route: target + "/visits/" + record.id } }]);
  expect(JSON.stringify(cancellation)).not.toContain("Private");
  await deliverWebPushMessage(workspaceId, cancellation[0].id);
  expect(send).toHaveBeenCalledTimes(2);
});

it.each(["valid", "expired", "missing", "wrong user"])("rechecks production dispatch authorization with a %s session binding", async reason => {
  const { dispatch, visit } = await prepare();
  await dispatch();
  const record = (await visit())!;
  const job = (await jobs()).find(entry => entry.payload.tag === "assignment:" + record.assignment_id)!;
  const updateBinding = (session: string | null) => execute(
    `UPDATE ${TABLES.pushSubscriptions} SET session_id = ? WHERE id = ?`, [session, technician.deviceId]);
  const updateExpiry = (time: number) => execute(
    `UPDATE ${TABLES.sessions} SET expires_at = ? WHERE id = ?`, [new Date(time).toISOString(), technician.sessionId]);
  const originalEnvironment = process.env.NODE_ENV;
  try {
    vi.stubEnv("NODE_ENV", "production");
    if (reason === "expired") await updateExpiry(Date.now() - 1000);
    else if (reason !== "valid") await updateBinding(reason === "missing" ? null : dispatcher.sessionId);
    const delivery = await deliverWebPushMessage(workspaceId, job.id);
    expect(delivery.processed).toBe(true);
    expect(send).toHaveBeenCalledTimes(reason === "valid" ? 1 : 0);
  } finally {
    vi.stubEnv("NODE_ENV", originalEnvironment);
    await updateExpiry(Date.now() + 3600000);
    await updateBinding(technician.sessionId);
  }
});
