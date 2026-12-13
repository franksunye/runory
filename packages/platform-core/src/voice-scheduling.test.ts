import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createApiKey } from "./api-keys";
import { businessTable, TABLES } from "./contracts";
import { execute, genId, queryAll, queryOne } from "./db";
import { installPack } from "./installer";
import { createRecord, createWorkspace, updateRecord } from "./metadata";
import { configureDispatch } from "./technician-commands";
import { cancelSchedule } from "./schedule";
import {
  createAndScheduleVoiceWork, createVoiceFollowUp, createVoiceWorkOrder, getAvailableVoiceSlots, previewServiceIntake,
  upsertVoiceCall, type ServiceIntakeInput, type VoiceActor,
} from "./voice-intake";

let ws: string, userId: string, technicianId: string, principal: string;
let day = 0;
const agentId = genId("provider");

beforeAll(async () => {
  const externalId = genId("owner");
  ws = (await createWorkspace("Voice booking", undefined, { externalId, displayName: "Owner" })).id;
  userId = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [externalId]))!.id;
  await installPack(ws, "fsm-pack");
  await installPack(ws, "voice-intake-poc-pack");
  const mapping = await createRecord(ws, "voice_provider_reference", {
    provider: "retell", resource_type: "agent", provider_resource_id: agentId, status: "active",
  });
  principal = "integration:" + mapping.id;
  const key = await createApiKey(ws, userId, { name: "Voice", scopes: ["workspace:read", "records:write"] });
  vi.stubEnv("RUNORY_VOICE_DISPATCH_KEY", key.token);
  vi.stubEnv("RUNORY_VOICE_DISPATCH_POLICY", JSON.stringify({
    workspaceId: ws, providerResourceId: agentId, timeZone: "America/New_York", weekdays: [0, 1, 2, 3, 4, 5, 6],
    opensAt: "09:00", closesAt: "15:00", services: { plumbing: { durationMinutes: 60, requiredSkill: "Plumbing" } },
  }));
  const tech = await configureDispatch(ws, { type: "user", id: userId }, genId("setup"));
  technicianId = tech.aggregate.id;
  await updateRecord(ws, "technician", technicianId, { skills: "Heating, plumbing" });
});
afterAll(() => { vi.unstubAllEnvs(); });

function nextDay() {
  return new Date(Date.UTC(2090, 0, ++day));
}

async function begin(from = nextDay(), issue = genId("repair")) {
  const providerCallId = genId("call");
  const actor: VoiceActor = { provider: "retell", providerCallId, integrationPrincipalId: principal };
  const input: ServiceIntakeInput = {
    providerCallId, callerPhone: "+12125550123", contactName: "Test Customer", customerEmail: "fixture@example.invalid",
    serviceCategory: "plumbing", issueDescription: issue, serviceAddress: "10 Example Lane", urgency: "medium",
    confirmedFields: ["serviceAddress", "serviceCategory", "urgency"],
  };
  const call = await upsertVoiceCall(ws, input);
  await previewServiceIntake(ws, input);
  const offer = () => getAvailableVoiceSlots(ws, from, 2, input, actor);
  const slots = await offer();
  const book = (index: number, key = providerCallId) =>
    createAndScheduleVoiceWork(ws, { ...input, selectedSlotId: slots[index].id }, actor, key);
  const rows = () => queryAll(`SELECT id FROM ${businessTable("work_order")} WHERE workspace_id=? AND source_id=?`, [ws, providerCallId]);
  const tasks = () => queryAll(`SELECT id FROM ${businessTable("voice_follow_up")} WHERE workspace_id=? AND voice_call_id=?`, [ws, call.id]);
  return { actor, input, slots, book, offer, rows, tasks };
}

it("returns no offers for unbound requests or unavailable and unqualified technicians", async () => {
  expect(await getAvailableVoiceSlots(ws)).toEqual([]);
  for (const change of [{ availability_status: "off_duty" }, { skills: "Plumbing assistant" }]) {
    await updateRecord(ws, "technician", technicianId, change);
    try {
      const call = await begin();
      expect(call.slots).toEqual([]);
      expect(await call.offer()).toEqual([]);
      await createVoiceFollowUp(ws, { providerCallId: call.actor.providerCallId, reason: "Unable to book" }, genId("follow"));
      expect(await call.tasks()).toHaveLength(1);
      expect(await call.rows()).toHaveLength(0);
    } finally {
      await updateRecord(ws, "technician", technicianId, { availability_status: "available", skills: "Plumbing" });
    }
  }
});

it("serializes matching retries and rejects a second key, a sibling offer and a second create", async () => {
  const c = await begin();
  const [first, second] = await Promise.all([c.book(0), c.book(0)]);
  expect(first).toEqual(second);
  expect(first.scheduleEntryId).toBeTruthy();
  await expect(c.book(0, "another-key")).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
  await expect(c.book(1, "other-window")).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
  await expect(createVoiceWorkOrder(ws, c.input, c.actor, c.actor.providerCallId)).rejects.toThrow("VOICE_IDEMPOTENCY_CONFLICT");
  await expect(createVoiceWorkOrder(ws, c.input, c.actor, "another-create")).rejects.toThrow("VOICE_ORDER_ALREADY_CREATED");
  expect(await c.rows()).toHaveLength(1);
  expect(await c.tasks()).toHaveLength(0);
  expect(await queryAll(`SELECT id FROM ${businessTable("service_visit")} WHERE workspace_id=? AND work_order_id=?`,
    [ws, first.workOrderId])).toHaveLength(1);
  await cancelSchedule(ws, String(first.scheduleEntryId), userId);
  await expect(c.book(0)).rejects.toThrow("VOICE_BOOKING_CHANGED");
});

it.each([0, 1])("allows one winner for racing keys on one call, competing slot %i", async index => {
  const c = await begin();
  const responses = await Promise.allSettled([c.book(0, genId("key")), c.book(index, genId("key"))]);
  expect(responses.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await c.rows()).toHaveLength(1);
  expect(await c.tasks()).toHaveLength(0);
});

it("reserves a shared resource once across calls and offers only the next free windows", async () => {
  const from = nextDay();
  const a = await begin(from), b = await begin(from);
  expect(a.slots[0].startsAt).toBe(b.slots[0].startsAt);
  const results = await Promise.allSettled([a.book(0), b.book(0)]);
  expect(results.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect([...(await a.rows()), ...(await b.rows())]).toHaveLength(1);
  expect([...(await a.tasks()), ...(await b.tasks())]).toHaveLength(1);
  const next = await begin(from);
  expect(next.slots[0].startsAt).toBe(a.slots[0].endsAt);
});

it("checks for an intervening duplicate job even when the second caller picks a different time", async () => {
  const issue = genId("same");
  const from = nextDay();
  const a = await begin(from, issue), b = await begin(from, issue);
  await a.book(0);
  await expect(b.book(1)).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
  expect(await b.tasks()).toHaveLength(1);
  expect(await b.rows()).toHaveLength(0);
});

it("rejects a different call, an expired or unbound token and a changed confirmed address", async () => {
  const first = await begin();
  const other = await begin();
  await expect(createAndScheduleVoiceWork(ws, { ...other.input, selectedSlotId: first.slots[0].id },
    other.actor, genId("key"))).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
  for (const sql of ["expires_at='2000-01-01T00:00:00Z'", "subject_key=NULL"]) {
    const call = await begin();
    await execute(`UPDATE voice_intake_slot_tokens SET ${sql} WHERE token=?`, [call.slots[0].id]);
    await expect(call.book(0)).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
    expect(await call.rows()).toHaveLength(0);
  }
  await previewServiceIntake(ws, { ...first.input, serviceAddress: "Changed" });
  await expect(first.book(0)).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
  expect(await first.rows()).toHaveLength(0);
});

it("rolls back the token, customer notification, order, visit, tasks and reservation on a late write failure", async () => {
  const call = await begin();
  const tables = [TABLES.outboxMessages, TABLES.assignments, TABLES.scheduleEntries, TABLES.visitExecutionItems,
    TABLES.workItems, TABLES.auditLogs, businessTable("service_visit")];
  const counts = () => Promise.all(tables.map(t => queryOne(`SELECT count(*) AS n FROM ${t} WHERE workspace_id=?`, [ws])));
  const before = await counts();
  await execute(`CREATE TRIGGER fail_booking_receipt BEFORE INSERT ON voice_intake_idempotency
    WHEN NEW.operation='service_intake.create_and_schedule' BEGIN SELECT RAISE(ABORT, 'BOOKING_WRITE_FAILURE'); END`);
  try {
    await expect(call.book(0)).rejects.toThrow("BOOKING_WRITE_FAILURE");
  } finally { await execute("DROP TRIGGER fail_booking_receipt"); }
  expect(await counts()).toEqual(before);
  expect(await call.rows()).toHaveLength(0);
  expect(await queryOne("SELECT consumed_at FROM voice_intake_slot_tokens WHERE token=?", [call.slots[0].id]))
    .toMatchObject({ consumed_at: null });
  await call.book(0);
  expect(await call.rows()).toHaveLength(1);
});

it("withholds automatic confirmation if a mandatory form or provider mapping disappears", async () => {
  const formCase = await begin();
  const binding = await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.formBindings}
    WHERE workspace_id=? AND usage_key='service_visit_completion' AND active=1`, [ws]);
  await execute(`UPDATE ${TABLES.formBindings} SET active=0 WHERE id=?`, [binding!.id]);
  try {
    await expect(formCase.book(0)).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
    expect(await formCase.tasks()).toHaveLength(1);
    expect(await formCase.rows()).toHaveLength(0);
  } finally { await execute(`UPDATE ${TABLES.formBindings} SET active=1 WHERE id=?`, [binding!.id]); }
  const mappingCase = await begin();
  const mapping = businessTable("voice_provider_reference");
  await execute(`UPDATE ${mapping} SET deleted_at=CURRENT_TIMESTAMP WHERE workspace_id=?`, [ws]);
  try {
    await expect(mappingCase.book(0)).rejects.toThrow("VOICE_SLOT_UNAVAILABLE");
    expect(await mappingCase.rows()).toHaveLength(0);
  } finally { await execute(`UPDATE ${mapping} SET deleted_at=NULL WHERE workspace_id=?`, [ws]); }
});
