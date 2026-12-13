import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  cancelSchedule, configureDispatch, createApiKey, createRecord, createRequestContext, createVisit, createWorkspace, genId,
  getAssignment, getAuditEvents, getCallFollowUps, getMyWork, getOutboxMessages, getRecords, getScheduleEntries,
  installPack, queryOne, readPlanningBusinessContext, revokeApiKey, runMigrations, TABLES, triageWorkOrder, updateRecord,
} from "@runory/platform-core";
import { deliverWorkOrderConfirmation } from "@/integrations/email/resend-outbox";
import { POST as preview } from "./tools/intake-preview/route";
import { POST as available } from "./tools/available-slots/route";
import { POST as schedule } from "./tools/create-and-schedule/route";

const directory = mkdtempSync(join(tmpdir(), "runory-voice-dispatch-"));
const agentId = "agent_synthetic_dispatch";
const secret = "fixture-retell-secret";
const outbound = vi.fn().mockRejectedValue(new Error("No provider calls allowed in this fixture"));
let workspaceId: string, userId: string, technicianId: string, resourceId: string, keyId: string;

function resetConnection() {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
}

beforeAll(async () => {
  vi.stubGlobal("fetch", outbound);
  vi.stubEnv("LIBSQL_URL", "file:" + join(directory, "fixture.db"));
  vi.stubEnv("LIBSQL_AUTH_TOKEN", "");
  vi.stubEnv("RETELL_TOOL_SECRET", secret);
  vi.stubEnv("RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED", "0");
  for (const key of ["RESEND_API_KEY", "RUNORY_EMAIL_FROM", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]) vi.stubEnv(key, "");
  resetConnection();
  await runMigrations();
  const externalId = genId("owner");
  workspaceId = (await createWorkspace("Voice dispatch", undefined, { externalId, displayName: "Alex" })).id;
  const owner = await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [externalId]);
  userId = owner!.id;
  await installPack(workspaceId, "fsm-pack");
  await installPack(workspaceId, "voice-intake-poc-pack");
  await createRecord(workspaceId, "voice_provider_reference", {
    provider: "retell", resource_type: "agent", provider_resource_id: agentId, status: "active",
  });
  const { aggregate } = await configureDispatch(workspaceId, { type: "user", id: userId }, "link");
  technicianId = aggregate.id;
  resourceId = aggregate.resource_id;
  await updateRecord(workspaceId, "technician", technicianId, { skills: "plumbing" });
});

beforeEach(async () => {
  const key = await createApiKey(workspaceId, userId, { name: "Voice dispatch", scopes: ["workspace:read", "records:write"] });
  keyId = key.id;
  vi.stubEnv("RUNORY_VOICE_DISPATCH_KEY", key.token);
  vi.stubEnv("RUNORY_VOICE_DISPATCH_POLICY", JSON.stringify({
    workspaceId, providerResourceId: agentId, timeZone: "America/Chicago",
    weekdays: [1, 2, 3, 4, 5], opensAt: "09:00", closesAt: "17:00",
    services: { plumbing: { durationMinutes: 90, requiredSkill: "plumbing" } },
  }));
});

afterEach(() => { expect(outbound).not.toHaveBeenCalled(); });
afterAll(() => {
  resetConnection();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

function request(tool: "intake-preview" | "available-slots" | "create-and-schedule", providerCallId: string, extra: object = {}) {
  const args = {
    providerCallId, callerPhone: "+1 212 555 0123", contactName: "Alex Chen", customerEmail: "alex@example.invalid",
    serviceAddress: "123 Main Street, Austin, TX", serviceCategory: "plumbing",
    issueDescription: `Leaking kitchen tap, unit ${providerCallId}`, urgency: "medium",
    confirmedFields: ["serviceAddress", "serviceCategory", "urgency"], ...extra,
  };
  return new NextRequest(`https://runory.example/api/integrations/retell/tools/${tool}`, {
    method: "POST",
    headers: {
      "content-type": "application/json", authorization: `Bearer ${secret}`, "x-retell-agent-id": agentId,
      "idempotency-key": `${providerCallId}:${tool}`,
    },
    body: JSON.stringify({ args, call: { call_id: providerCallId, agent_id: agentId } }),
  });
}

async function offers(call: string) {
  const intake = await preview(request("intake-preview", call));
  expect(await intake.json()).toMatchObject({ ok: true, data: { missingFields: [], requiresConfirmation: [] } });
  const response = await available(request("available-slots", call));
  expect(response.status).toBe(200);
  return (await response.json()).data as Array<{ id: string; startsAt: string; endsAt: string; spokenLabel: string }>;
}

async function expectHandoff(providerCallId: string) {
  const calls = await getRecords(workspaceId, "voice_call", { filters: { provider_call_id: providerCallId } });
  expect(calls).toMatchObject([{
    outcome: "follow_up_created", review_status: "needs_review", work_order_id: null, service_visit_id: null,
  }]);
  const reviewer = createRequestContext({
    workspaceId, workspaceRole: "admin",
    principal: { userId, authMethod: "session", email: null, displayName: "Alex" },
  });
  expect(await getCallFollowUps(reviewer, String(calls[0].id))).toMatchObject({
    canManage: true, items: [{ status: "open", reason: expect.stringMatching(/\S/) }],
  });
  expect(await getRecords(workspaceId, "work_order", { filters: { source_id: providerCallId } })).toHaveLength(0);
  expect((await getOutboxMessages(workspaceId)).filter(item => item.correlationId === providerCallId)).toHaveLength(0);
}

it("binds a Retell booking and its retries to one dispatch visible in Calls, Planning, My Work and audit", async () => {
  const call = "booking";
  const slots = await offers(call);
  expect(slots).toHaveLength(2);
  const [slot, next] = slots;
  expect(slot.startsAt < next.startsAt).toBe(true);
  expect(slot).toMatchObject({ id: expect.any(String), spokenLabel: expect.stringMatching(/\S/) });
  expect(Date.parse(slot.endsAt) - Date.parse(slot.startsAt)).toBe(90 * 60_000);
  const book = (extra: object = {}) => schedule(request("create-and-schedule", call, { selectedSlotId: slot.id, ...extra }));
  const first = await book();
  const receipt = await first.json();
  expect(receipt).toMatchObject({ ok: true, data: {
    workOrderId: expect.any(String), serviceVisitId: expect.any(String),
    assignmentId: expect.any(String), scheduleEntryId: expect.any(String),
    startsAt: slot.startsAt, endsAt: slot.endsAt,
  } });
  expect(await (await book()).json()).toEqual(receipt);
  const changed = await book({ serviceAddress: "Another location" });
  expect(changed.status).toBe(409);
  expect(await changed.json()).toMatchObject({ ok: false, error: "VOICE_IDEMPOTENCY_CONFLICT" });

  const { workOrderId, serviceVisitId, assignmentId, scheduleEntryId } = receipt.data;
  const calls = await getRecords(workspaceId, "voice_call", { filters: { provider_call_id: call } });
  expect(calls).toMatchObject([{
    outcome: "visit_scheduled", work_order_id: workOrderId, service_visit_id: serviceVisitId,
  }]);
  expect(await getRecords(workspaceId, "work_order", { filters: { source_id: call } })).toMatchObject([{
    id: workOrderId, source: "voice", status: "planned",
  }]);
  expect(await getRecords(workspaceId, "service_visit", { filters: { work_order_id: workOrderId } })).toMatchObject([{
    id: serviceVisitId, status: "scheduled", technician_id: technicianId, scheduled_start: slot.startsAt,
    scheduled_end: slot.endsAt, assignment_id: assignmentId, schedule_entry_id: scheduleEntryId,
  }]);
  expect(await getAssignment(workspaceId, assignmentId)).toMatchObject({
    subjectType: "service_visit", subjectId: serviceVisitId, resourceId, status: "assigned",
  });
  const entries = await getScheduleEntries(workspaceId, { resourceId, from: slot.startsAt, to: slot.endsAt, overlap: true });
  expect(entries).toMatchObject([{
    id: scheduleEntryId, subjectId: serviceVisitId, subjectType: "service_visit", status: "confirmed",
    conflictState: "none", startAt: slot.startsAt, endAt: slot.endsAt,
  }]);
  const planning = await readPlanningBusinessContext(workspaceId, entries, { userId, role: "admin" });
  expect(planning.get(scheduleEntryId)).toMatchObject({ subjectStatus: "scheduled", address: "123 Main Street, Austin, TX" });
  const mine = await getMyWork(workspaceId, userId, { subjectType: "service_visit" });
  expect(mine.items.filter(item => item.subject_id === serviceVisitId)).toMatchObject([{
    kind: "human_task", status: "ready", assignee_id: userId, due_at: slot.endsAt,
  }]);
  const audits = await getAuditEvents(workspaceId, { action: "work_order.create_visit" });
  expect(audits.filter(event => event.entityId === workOrderId)).toMatchObject([{
    actorType: "api_key", actorId: userId, after: { visitId: serviceVisitId },
  }]);
  const callAudit = await getAuditEvents(workspaceId, { entityType: "voice_call" });
  expect(callAudit.filter(event => event.entityId === calls[0].id && event.after?.outcome === "visit_scheduled")).toMatchObject([{
    actorType: "agent", after: { dispatchKeyId: keyId, resourceId, workOrderId, serviceVisitId, assignmentId, scheduleEntryId },
  }]);
  expect((await getOutboxMessages(workspaceId)).filter(item => item.correlationId === call)).toMatchObject([{
    id: receipt.data.confirmationEmailOutboxId, messageType: "message_delivery.email", status: "pending", attempts: 0,
    payload: { workOrderId, appointmentLabel: slot.spokenLabel, to: "alex@example.invalid" },
  }]);
});

it.each(["missing policy", "read-only key"])("withholds offers and creates one operator task for %s", async reason => {
  if (reason === "missing policy") vi.stubEnv("RUNORY_VOICE_DISPATCH_POLICY", "");
  else {
    const key = await createApiKey(workspaceId, userId, { name: "Read only", scopes: ["workspace:read"] });
    vi.stubEnv("RUNORY_VOICE_DISPATCH_KEY", key.token);
  }
  const call = reason.replace(/ /g, "_");
  expect(await offers(call)).toEqual([]);
  expect(await (await available(request("available-slots", call))).json()).toEqual({ ok: true, data: [] });
  await expectHandoff(call);
});

it("rechecks a revoked dispatch credential at confirmation and leaves one actionable follow-up", async () => {
  const call = "revoked";
  const [slot] = await offers(call);
  await revokeApiKey(keyId, workspaceId, userId);
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await schedule(request("create-and-schedule", call, { selectedSlotId: slot.id }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ ok: false, error: "VOICE_SLOT_UNAVAILABLE" });
  }
  await expectHandoff(call);
  expect(await getScheduleEntries(workspaceId, { resourceId, from: slot.startsAt, to: slot.endsAt, overlap: true })).toEqual([]);
});

it("honors a dispatcher taking the offered time before the caller selects it", async () => {
  const call = "manual_dispatch";
  const [slot] = await offers(call);
  const actor = { type: "user" as const, id: userId };
  const order = await createRecord(workspaceId, "work_order", { title: "Priority repair", source: "manual" });
  const triaged = await triageWorkOrder(workspaceId, order.id, actor, 1);
  await createVisit(workspaceId, order.id, actor, triaged.newVersion, {
    technicianId, scheduledStart: slot.startsAt, scheduledEnd: slot.endsAt,
  });
  const visits = await getRecords(workspaceId, "service_visit", { filters: { work_order_id: order.id } });
  const calendar = () => getScheduleEntries(workspaceId, { resourceId, from: slot.startsAt, to: slot.endsAt, overlap: true });
  const manual = await calendar();
  expect(manual).toMatchObject([{ subjectId: visits[0].id, status: "confirmed", conflictState: "none" }]);

  const response = await schedule(request("create-and-schedule", call, { selectedSlotId: slot.id }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ ok: false, error: "VOICE_SLOT_UNAVAILABLE" });
  await expectHandoff(call);
  expect(await calendar()).toEqual(manual);
});

it("does not confirm or send a stale appointment after cancellation", async () => {
  const call = "cancel_before_delivery";
  const [slot] = await offers(call);
  const book = () => schedule(request("create-and-schedule", call, { selectedSlotId: slot.id }));
  const { data } = await (await book()).json();
  await cancelSchedule(workspaceId, data.scheduleEntryId, userId);
  expect(await (await book()).json()).toEqual({ ok: false, error: "VOICE_BOOKING_CHANGED" });
  vi.stubEnv("RESEND_API_KEY", "synthetic");
  vi.stubEnv("RUNORY_EMAIL_FROM", "test@example.invalid");
  try {
    await deliverWorkOrderConfirmation(workspaceId, data.confirmationEmailOutboxId);
    expect((await getOutboxMessages(workspaceId)).find(item => item.id === data.confirmationEmailOutboxId))
      .toMatchObject({ status: "dead_letter", lastError: "VOICE_BOOKING_CHANGED", nextAttemptAt: null });
  } finally {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("RUNORY_EMAIL_FROM", "");
  }
});
