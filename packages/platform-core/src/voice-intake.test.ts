import { createHmac } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { batch, db, execute, genId, now, queryAll, queryOne, runInTransaction } from "./db";
import { TABLES, businessTable } from "./contracts";
import { getAuditEvents } from "./audit-service";
import { runMigrations } from "./migrations";
import { installPack } from "./installer";
import { createRecord } from "./metadata";
import { createRequestContext, type RequestContextInit } from "./context";
import { actOnCallFollowUps, getCallFollowUps } from "./voice-follow-up";
import { canReadObject } from "./visibility";
import {
  createVoiceFollowUp,
  createVoiceWorkOrder,
  ingestVoiceEvent,
  normalizeE164,
  previewServiceIntake,
  upsertVoiceCall,
  verifyRetellSignature,
} from "./voice-intake";

const dataDir = join(process.cwd(), "data");
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

let workspaceId: string;

async function resetDatabase() {
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  await db.execute({ sql: "PRAGMA foreign_keys = OFF" });
  const tables = await db.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'" });
  for (const row of tables.rows) await db.execute({ sql: `DROP TABLE IF EXISTS "${String((row as unknown as { name: string }).name)}"` });
  await db.execute({ sql: "PRAGMA foreign_keys = ON" });
  await runMigrations();
}

async function setupWorkspace() {
  workspaceId = genId("ws");
  const ts = now();
  await execute(`INSERT INTO ${TABLES.workspaces} (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [workspaceId, "Voice Test", `voice-${workspaceId.slice(-8)}`, ts, ts]);
  await installPack(workspaceId, "fsm-pack");
  await installPack(workspaceId, "voice-intake-poc-pack");
}

beforeAll(async () => { await resetDatabase(); await setupWorkspace(); });
beforeEach(async () => {
  // Keep the installed metadata fixture; only synthetic business state changes
  // between cases. Reinstalling both Packs for every assertion obscures failures
  // behind long synchronous SQLite setup and can starve Vitest's IPC heartbeat.
  const tables = [
    TABLES.outboxMessages, TABLES.auditLogs, TABLES.messageDeliveries, TABLES.messages,
    TABLES.notifications, TABLES.conversationParticipants, TABLES.conversations,
    "voice_intake_provider_events", "voice_intake_idempotency", "voice_intake_slot_tokens",
    businessTable("voice_follow_up"), businessTable("voice_intake_session"), businessTable("voice_call"),
    businessTable("work_order"), businessTable("service_site"), businessTable("contact"),
  ];
  await batch(tables.map((table) => ({ sql: `DELETE FROM ${table} WHERE workspace_id=?`, args: [workspaceId] })));
});
afterEach(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); });

describe("voice intake provider boundary", () => {
  it("normalizes supported US phone input", () => {
    expect(normalizeE164("(212) 555-0123")).toBe("+12125550123");
    expect(normalizeE164("+44 20 7946 0958")).toBe("+442079460958");
    expect(() => normalizeE164("123")).toThrow("VOICE_INVALID_PHONE");
  });

  it("verifies Retell HMAC without accepting a modified body", () => {
    const secret = "test-secret";
    const body = JSON.stringify({ call_id: "call_1" });
    const timestamp = 1_720_000_000_000;
    const digest = createHmac("sha256", secret).update(`${body}${timestamp}`).digest("hex");
    const signature = `v=${timestamp},d=${digest}`;
    expect(verifyRetellSignature(body, signature, secret, timestamp)).toBe(true);
    expect(verifyRetellSignature(`${body}x`, signature, secret, timestamp)).toBe(false);
    expect(verifyRetellSignature(body, signature, secret, timestamp + 5 * 60 * 1000 + 1)).toBe(false);
  });
});

describe("voice intake POC flows", () => {
  const complete = {
    providerCallId: "call_001",
    callerPhone: "+12125550123",
    contactName: "John Smith",
    serviceAddress: "123 Main Street, Austin, TX",
    serviceCategory: "water_leak",
    issueDescription: "Kitchen pipe is leaking continuously",
    urgency: "urgent" as const,
    confirmedFields: ["serviceAddress", "serviceCategory", "urgency"],
  };

  beforeEach(async () => {
    await upsertVoiceCall(workspaceId, { providerCallId: complete.providerCallId, callerPhone: complete.callerPhone });
  });

  it("previews without mutating a work order", async () => {
    const result = await previewServiceIntake(workspaceId, complete);
    expect(result.missingFields).toEqual([]);
    expect(result.requiresConfirmation).toEqual([]);
    const workOrders = await queryAll(`SELECT id FROM ${businessTable("work_order")} WHERE workspace_id = ?`, [workspaceId]);
    expect(workOrders).toHaveLength(0);
  });

  it("creates exactly one work order for repeated command calls", async () => {
    const actor = { provider: "retell" as const, providerCallId: complete.providerCallId, integrationPrincipalId: "integration:test" };
    const first = await createVoiceWorkOrder(workspaceId, complete, actor, "idem:create:1");
    const second = await createVoiceWorkOrder(workspaceId, complete, actor, "idem:create:1");
    expect(second).toEqual(first);
    const workOrders = await queryAll(`SELECT id FROM ${businessTable("work_order")} WHERE workspace_id = ?`, [workspaceId]);
    expect(workOrders).toHaveLength(1);
    const order = await queryAll<{ contact_id: string; service_site_id: string; notes: string }>(
      `SELECT contact_id, service_site_id, notes FROM ${businessTable("work_order")} WHERE workspace_id = ?`, [workspaceId]
    );
    expect(order[0]).toMatchObject({ contact_id: first.contactId, service_site_id: first.serviceSiteId });
    expect(order[0]?.notes).toContain("Runory Voice Intake (retell)");

    const activity = await getAuditEvents(workspaceId);
    expect(activity.filter(event => event.actorId === "Runory Voice Intake (retell)")).toHaveLength(4);
    expect(activity.map(event => event.entityType)).toEqual(expect.arrayContaining(["contact", "service_site", "work_order", "voice_call"]));
  });

  it("reuses an existing customer and service site when name and address match", async () => {
    const existingContact = await createRecord(workspaceId, "contact", {
      name: complete.contactName,
      phone: "+15125550123",
      source: "manual",
    });
    const existingSite = await createRecord(workspaceId, "service_site", {
      name: "Existing Main Street site",
      address: complete.serviceAddress,
      primary_contact_id: existingContact.id,
      status: "active",
    });
    const actor = { provider: "retell" as const, providerCallId: complete.providerCallId, integrationPrincipalId: "integration:test" };
    const result = await createVoiceWorkOrder(workspaceId, complete, actor, "idem:existing:1");

    expect(result).toMatchObject({ contactId: existingContact.id, serviceSiteId: existingSite.id });
    const activity = await getAuditEvents(workspaceId);
    expect(activity.filter(event => event.entityType === "work_order")).toHaveLength(1);
    expect(activity.some(event => event.entityType === "contact" && event.after?.source === "voice")).toBe(false);
  });

  it("deduplicates lifecycle events and prevents status regression", async () => {
    const first = await ingestVoiceEvent(workspaceId, { eventId: "evt_1", providerCallId: complete.providerCallId, eventType: "call_ended", status: "ended", sequence: 3 });
    const duplicate = await ingestVoiceEvent(workspaceId, { eventId: "evt_1", providerCallId: complete.providerCallId, eventType: "call_ended", status: "ended", sequence: 3 });
    await ingestVoiceEvent(workspaceId, { eventId: "evt_2", providerCallId: complete.providerCallId, eventType: "call_started", status: "ringing", sequence: 1 });
    expect(first.duplicate).toBe(false);
    expect(duplicate.duplicate).toBe(true);
    const rows = await queryAll<{ status: string }>(`SELECT status FROM ${businessTable("voice_call")} WHERE workspace_id = ?`, [workspaceId]);
    expect(rows[0]?.status).toBe("ended");
  });

  it("rolls back a provider receipt when its state update fails, so the retry still applies", async () => {
    const event = { eventId: "evt_retry", providerCallId: complete.providerCallId, eventType: "call_ended", status: "ended" as const, sequence: 3 };
    await execute(`CREATE TRIGGER fail_voice_state BEFORE UPDATE ON ${businessTable("voice_call")} BEGIN SELECT RAISE(ABORT, 'SIMULATED_VOICE_STATE_FAILURE'); END`);
    try {
      await expect(ingestVoiceEvent(workspaceId, event)).rejects.toThrow("SIMULATED_VOICE_STATE_FAILURE");
    } finally {
      await execute("DROP TRIGGER fail_voice_state");
    }
    expect(await queryOne("SELECT provider_event_id FROM voice_intake_provider_events WHERE workspace_id=? AND provider_event_id=?", [workspaceId, event.eventId])).toBeUndefined();
    expect((await queryOne<{ status: string }>(`SELECT status FROM ${businessTable("voice_call")} WHERE workspace_id=?`, [workspaceId]))?.status).toBe("initiated");
    expect((await ingestVoiceEvent(workspaceId, event)).duplicate).toBe(false);
    expect((await ingestVoiceEvent(workspaceId, event)).duplicate).toBe(true);
    expect((await queryOne<{ status: string }>(`SELECT status FROM ${businessTable("voice_call")} WHERE workspace_id=?`, [workspaceId]))?.status).toBe("ended");
  });

  it("rolls back all work-order and email intents if saving the replay result fails", async () => {
    const input = { ...complete, customerEmail: "synthetic@example.invalid" };
    const actor = { provider: "retell" as const, providerCallId: input.providerCallId, integrationPrincipalId: "integration:test" };
    await execute("CREATE TRIGGER fail_voice_result BEFORE INSERT ON voice_intake_idempotency BEGIN SELECT RAISE(ABORT, 'SIMULATED_VOICE_RESULT_FAILURE'); END");
    try {
      await expect(createVoiceWorkOrder(workspaceId, input, actor, "idem:retry:result")).rejects.toThrow("SIMULATED_VOICE_RESULT_FAILURE");
    } finally {
      await execute("DROP TRIGGER fail_voice_result");
    }
    const affectedTables = [
      businessTable("work_order"), businessTable("contact"), businessTable("service_site"), businessTable("voice_intake_session"),
      TABLES.auditLogs, TABLES.conversations, TABLES.conversationParticipants,
      TABLES.notifications, TABLES.messages, TABLES.messageDeliveries, TABLES.outboxMessages,
    ];
    for (const table of affectedTables) {
      expect(await queryAll(`SELECT id FROM ${table} WHERE workspace_id=?`, [workspaceId]), table).toHaveLength(0);
    }
    expect(await queryOne("SELECT result_json FROM voice_intake_idempotency WHERE workspace_id=?", [workspaceId])).toBeUndefined();
    expect(await queryOne(`SELECT outcome, work_order_id FROM ${businessTable("voice_call")} WHERE workspace_id=?`, [workspaceId])).toMatchObject({ outcome: "pending", work_order_id: null });

    const result = await createVoiceWorkOrder(workspaceId, input, actor, "idem:retry:result");
    expect(await createVoiceWorkOrder(workspaceId, input, actor, "idem:retry:result")).toEqual(result);
    expect(result.confirmationEmailOutboxId).toBeTruthy();
    for (const table of [businessTable("work_order"), businessTable("contact"), businessTable("service_site"), TABLES.conversations, TABLES.notifications, TABLES.messages, TABLES.messageDeliveries, TABLES.outboxMessages]) {
      expect(await queryAll(`SELECT id FROM ${table} WHERE workspace_id=?`, [workspaceId]), table).toHaveLength(1);
    }
  });

  it("joins an existing explicit transaction and rolls back with its owner", async () => {
    const actor = { provider: "retell" as const, providerCallId: complete.providerCallId, integrationPrincipalId: "integration:test" };
    await expect(runInTransaction(async (transaction) => {
      const result = await createVoiceWorkOrder(workspaceId, complete, actor, "idem:outer:rollback");
      const rows = await transaction.execute({ sql: `SELECT id FROM ${businessTable("work_order")} WHERE workspace_id=?`, args: [workspaceId] });
      expect(rows.rows[0]?.id).toBe(result.workOrderId);
      throw new Error("SIMULATED_OUTER_FAILURE");
    })).rejects.toThrow("SIMULATED_OUTER_FAILURE");
    expect(await queryAll(`SELECT id FROM ${businessTable("work_order")} WHERE workspace_id=?`, [workspaceId])).toHaveLength(0);
    expect(await queryOne("SELECT result_json FROM voice_intake_idempotency WHERE workspace_id=?", [workspaceId])).toBeUndefined();
  });

  it("does not duplicate state or work orders when deliveries overlap and are retried", async () => {
    const event = { eventId: "evt_concurrent", providerCallId: complete.providerCallId, eventType: "call_ended", status: "ended" as const, sequence: 3 };
    const eventResults = await Promise.all([ingestVoiceEvent(workspaceId, event), ingestVoiceEvent(workspaceId, event)]);
    expect(eventResults.map((result) => result.duplicate).sort()).toEqual([false, true]);
    expect((await ingestVoiceEvent(workspaceId, event)).duplicate).toBe(true);
    expect(await queryAll("SELECT provider_event_id FROM voice_intake_provider_events WHERE workspace_id=?", [workspaceId])).toHaveLength(1);

    const actor = { provider: "retell" as const, providerCallId: complete.providerCallId, integrationPrincipalId: "integration:test" };
    const create = () => createVoiceWorkOrder(workspaceId, complete, actor, "idem:concurrent");
    const workResults = await Promise.all([create(), create()]);
    const retry = await create();
    for (const result of workResults) expect(result).toEqual(retry);
    expect(await queryAll(`SELECT id FROM ${businessTable("work_order")} WHERE workspace_id=?`, [workspaceId])).toHaveLength(1);
    expect(await queryAll("SELECT result_json FROM voice_intake_idempotency WHERE workspace_id=?", [workspaceId])).toHaveLength(1);
  });

  it("creates visible follow-up and marks the call for review", async () => {
    const result = await createVoiceFollowUp(workspaceId, { providerCallId: complete.providerCallId, reason: "human_requested" }, "idem:follow:1");
    expect(result.accepted).toBe(true);
    const calls = await queryAll<{ review_status: string; outcome: string }>(`SELECT review_status, outcome FROM ${businessTable("voice_call")} WHERE workspace_id = ?`, [workspaceId]);
    expect(calls[0]).toMatchObject({ review_status: "needs_review", outcome: "follow_up_created" });
  });
});

describe("human call follow-up", () => {
  let callId: string;
  const context = (overrides: RequestContextInit = {}) => createRequestContext({
    workspaceId, workspaceRole: "admin", organizationRole: "owner", requestId: "request-human-review",
    principal: { userId: "reviewer-1", email: "reviewer@example.test", displayName: "Reviewer", authMethod: "session" },
    ...overrides,
  });
  const create = { action: "create", requestKey: "follow-up-request-0001", reason: "Confirm access to the plant room", priority: "high", callbackWindow: "Tomorrow morning" } as const;
  beforeEach(async () => {
    const call = await upsertVoiceCall(workspaceId, { providerCallId: "call_human_review", callerPhone: "+12125550124" });
    callId = String(call.id);
  });

  it("uses the declared Voice Intake role to read calls and follow-ups without integration configuration access", () => {
    const permissions = new Set(["voice_intake.read", "voice_intake.review"]);
    for (const object of ["voice_call", "voice_intake_session", "voice_follow_up"]) expect(canReadObject(permissions, object)).toBe(true);
    expect(canReadObject(permissions, "voice_provider_reference")).toBe(false);
    expect(canReadObject(new Set(["visit.execute"]), "voice_call")).toBe(false);
  });

  it("persists one follow-up and one attributed audit event across a retried save", async () => {
    const first = await actOnCallFollowUps(context(), callId, create);
    const retry = await actOnCallFollowUps(context(), callId, create);
    expect(retry).toEqual(first);
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ reason: create.reason, callbackWindow: create.callbackWindow, status: "open" });
    const refreshed = await getCallFollowUps(context(), callId);
    expect(refreshed).toEqual(first);
    const audits = (await getAuditEvents(workspaceId)).filter(event => event.entityType === "voice_follow_up");
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorId: "reviewer-1", actorType: "user" });
  });

  it("rejects a changed payload using a committed request key", async () => {
    await actOnCallFollowUps(context(), callId, create);
    await expect(actOnCallFollowUps(context(), callId, { ...create, reason: "Changed reason" })).rejects.toThrow("different details");
    expect((await getCallFollowUps(context(), callId)).items[0].reason).toBe(create.reason);
  });

  it("keeps stale status changes and records from another call out of the transition", async () => {
    const { items } = await actOnCallFollowUps(context(), callId, create);
    const followUpId = items[0].id;
    await actOnCallFollowUps(context(), callId, { action: "status", followUpId, expectedStatus: "open", status: "in_progress" });
    await expect(actOnCallFollowUps(context(), callId, { action: "status", followUpId, expectedStatus: "open", status: "completed" })).rejects.toThrow("changed");
    const other = await upsertVoiceCall(workspaceId, { providerCallId: "call_other", callerPhone: "+12125550125" });
    await expect(actOnCallFollowUps(context(), String(other.id), { action: "status", followUpId, expectedStatus: "in_progress", status: "completed" })).rejects.toThrow("unavailable");
    const done = await actOnCallFollowUps(context(), callId, { action: "status", followUpId, expectedStatus: "in_progress", status: "completed" });
    expect(done.items[0].status).toBe("completed");
    expect(await queryOne(`SELECT review_status FROM ${businessTable("voice_call")} WHERE id=? AND workspace_id=?`, [callId, workspaceId])).toMatchObject({ review_status: "resolved" });
  });

  it("keeps the call under review while another follow-up is open", async () => {
    const first = await actOnCallFollowUps(context(), callId, create);
    await actOnCallFollowUps(context(), callId, { ...create, requestKey: "follow-up-request-0002", reason: "Confirm the requested time" });
    await actOnCallFollowUps(context(), callId, { action: "status", followUpId: first.items[0].id, expectedStatus: "open", status: "completed" });
    expect(await queryOne(`SELECT review_status FROM ${businessTable("voice_call")} WHERE id=? AND workspace_id=?`, [callId, workspaceId])).toMatchObject({ review_status: "needs_review" });
  });

  it("denies a user without a business role and denies API-key mutations even for an admin", async () => {
    await expect(getCallFollowUps(context({ workspaceRole: "member", organizationRole: "member" }), callId)).rejects.toThrow("PERMISSION_DENIED");
    const keyContext = context({ principal: { userId: "reviewer-1", email: null, displayName: "Agent", authMethod: "api_key", apiKeyId: "key-review-test", apiKeyWorkspaceId: workspaceId, apiKeyScopes: ["workspace:read", "records:write"] } });
    expect((await getCallFollowUps(keyContext, callId)).canManage).toBe(false);
    await expect(actOnCallFollowUps(keyContext, callId, create)).rejects.toThrow("signed-in");
    expect((await getCallFollowUps(context(), callId)).items).toHaveLength(0);
  });
});
