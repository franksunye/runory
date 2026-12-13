/** Real migrations + messaging + outbox. All transport calls stop at the mock below. */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import webpush from "web-push";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveSession, revokeSession, revokeAllSessions, pushEnrollmentSessionId } from "./auth";
import { TABLES } from "./contracts";
import { batch, ensureSchema, execute, genId, now, queryOne } from "./db";
import { removeOrganizationMember, removeWorkspaceAssignment } from "./memberships";
import { createConversation, createNotificationMessage } from "./messaging";
import {
  claimOutboxMessage, enqueueOutboxMessage, getOutboxMessage, getOutboxMessages,
} from "./outbox";
import { dispatchPushNotification } from "./push-dispatch";
import { deliverWebPushMessage, processPendingWebPushMessages, runWebPushTick } from "./push-delivery";
import { triggerPushForCommand } from "./push-hooks";
import { updatePushPreferences } from "./push-preferences";
import {
  createPushSubscription, disablePushSubscription, getPushSubscriptionById,
  revokePushSubscriptionsForPrincipal, type PushPrincipalType,
} from "./push-subscriptions";
import { sendPushNotification } from "./web-push-provider";

vi.mock("./web-push-provider", async (original) => ({
  ...await original<typeof import("./web-push-provider")>(),
  sendPushNotification: vi.fn(),
}));

const send = vi.mocked(sendPushNotification);
const kind = "message_delivery.web_push";
const copy = { title: "Runory push test", body: "Open to review.", route: "/m", tag: "push-test" };
const directory = mkdtempSync(join(tmpdir(), "runory-push-"));
const originalDb = globalThis.__platformDb;
const originalMigrations = globalThis.__platformMigrationsRun;
const originalSchema = globalThis.__platformSchemaReady;

beforeAll(async () => {
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "mailto:push@example.invalid");
  globalThis.__platformDb = createClient({ url: "file:" + join(directory, "test.db") });
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  await ensureSchema();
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
  vi.stubEnv("RUNORY_WEB_PUSH_ENABLED", "1");
  send.mockReset().mockResolvedValue({ accepted: true, statusCode: 201, expired: false });
});

async function fixture(customer = false) {
  const workspaceId = genId("ws"), userId = genId("usr"), memberId = genId("mem");
  const orgId = genId("org"), ts = now(), grantId = genId("cag");
  await batch([
    { sql: `INSERT INTO ${TABLES.workspaces} (id,name,slug,created_at,updated_at) VALUES (?,?,?,?,?)`,
      args: [workspaceId, "Synthetic", workspaceId, ts, ts] },
    { sql: `INSERT INTO ${TABLES.users} (id,external_id,display_name,created_at,updated_at) VALUES (?,?,?,?,?)`,
      args: [userId, genId("external"), "Synthetic", ts, ts] },
    { sql: `INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,created_at,updated_at)
            VALUES (?,?,?,'member',?,?)`, args: [memberId, workspaceId, userId, ts, ts] },
    { sql: `INSERT INTO ${TABLES.organizations} (id,name,slug,created_at,updated_at) VALUES (?,?,?,?,?)`,
      args: [orgId, "Synthetic", orgId, ts, ts] },
    { sql: `INSERT INTO ${TABLES.workspaceTenants} (workspace_id,organization_id,created_at) VALUES (?,?,?)`,
      args: [workspaceId, orgId, ts] },
    { sql: `INSERT INTO ${TABLES.organizationMemberships} (id,organization_id,user_id,role,created_at,updated_at)
            VALUES (?,?,?,'member',?,?)`, args: [genId("om"), orgId, userId, ts, ts] },
  ]);
  if (customer) {
    await execute(`INSERT INTO ${TABLES.customerAccessGrants}
      (id,workspace_id,subject_type,subject_id,root_object_type,root_record_id,capabilities_json,
       token_hash,expires_at,created_by,created_at,updated_at)
      VALUES (?,?,'contact',?,'quote',?,'["quote.view"]',?,?,?,?,?)`,
    [grantId, workspaceId, genId("ct"), genId("qt"), genId("hash"),
      new Date(Date.now() + 3600000).toISOString(), userId, ts, ts]);
  }
  const principalType: PushPrincipalType = customer ? "customer_access_grant" : "workspace_membership";
  const owner = { workspaceId, principalType, principalId: customer ? grantId : memberId };
  const device = () => createPushSubscription({ ...owner, endpoint: "https://push.example.invalid/" + genId("dev"),
    p256dh: "synthetic-p256dh", auth: "synthetic-auth" });
  const subscription = await device();
  return { ...owner, owner, userId, orgId, memberId, subscription, device, ts };
}

async function session(userId: string) {
  const token = genId("session"), hash = createHash("sha256").update(token).digest("hex");
  await execute(`INSERT INTO ${TABLES.sessions} (id,user_id,token_hash,created_at,last_used_at,expires_at)
      VALUES (?,?,?,?,?,?)`, [genId("ses"), userId, hash, now(), now(), new Date(Date.now() + 3600000).toISOString()]);
  expect(await resolveSession(token)).toMatchObject({ userId });
  return token;
}

// Use the real messaging API to exercise the consumer independently of the
// command hook and producer. A producer regression must not mask a delivery bug.
async function queued(customer = false) {
  const f = await fixture(customer);
  const { workspaceId, subscription } = f;
  const category = customer ? "customer_document" : "approval_ready";
  const payload = { ...copy, route: customer ? "/access" : "/m" };
  const conversation = await createConversation(workspaceId, {});
  const ids = await createNotificationMessage(workspaceId, {
    conversationId: String(conversation.id), notificationType: category, channel: "web",
    provider: "web-push", recipientAddress: subscription.id, bodyText: copy.body, payload,
  });
  const outboxId = await enqueueOutboxMessage(workspaceId, kind, {
    ...ids, ...payload, ...f.owner, category, subscriptionId: subscription.id,
  }, { correlationId: ids.notificationId });
  return {
    ...f, ...ids, outboxId, category,
    deliver: () => deliverWebPushMessage(workspaceId, outboxId),
    outbox: () => getOutboxMessage(workspaceId, outboxId),
    delivery: () => queryOne(`SELECT status, accepted_at, last_error FROM ${TABLES.messageDeliveries}
      WHERE workspace_id = ? AND id = ?`, [workspaceId, ids.deliveryId]),
  };
}

describe("Push dispatch against the migrated schema", () => {
  it("drains due push jobs across workspaces once without claiming unrelated or aged jobs", async () => {
    const first = await queued(), second = await queued(), aged = await queued();
    await execute(`UPDATE ${TABLES.outboxMessages} SET created_at = ? WHERE id = ?`,
      [new Date(Date.now() - 25 * 3600_000).toISOString(), aged.outboxId]);
    const email = await enqueueOutboxMessage(first.workspaceId, "message_delivery.email", {});
    expect(await runWebPushTick()).toEqual({ attempted: 2, accepted: 2, failedOrSkipped: 0 });
    expect(await runWebPushTick()).toEqual({ attempted: 0, accepted: 0, failedOrSkipped: 0 });
    expect(send).toHaveBeenCalledTimes(2);
    for (const job of [first, second]) expect(await job.delivery()).toMatchObject({ status: "accepted" });
    expect(await aged.outbox()).toMatchObject({ status: "pending" });
    expect(await getOutboxMessage(first.workspaceId, email)).toMatchObject({ status: "pending" });
  });

  it("does not send external customer alerts from the workspace worker, even for active grants", async () => {
    const item = await queued(true);
    expect(await dispatchPushNotification({ ...item.owner, ...copy, category: "customer_document" }))
      .toMatchObject({ dispatched: 0 });
    expect(await item.deliver()).toMatchObject({ error: "subscription_inactive" });
    expect(send).not.toHaveBeenCalled();
  });

  it("does not enqueue or deliver alerts while the operator switch is off", async () => {
    const item = await queued();
    vi.stubEnv("RUNORY_WEB_PUSH_ENABLED", "0");
    expect(await dispatchPushNotification({ ...item.owner, ...copy, category: "approval_ready" }))
      .toMatchObject({ dispatched: 0 });
    expect(await getOutboxMessages(item.workspaceId)).toHaveLength(1);
    expect(await item.deliver()).toMatchObject({ processed: false, error: "push_disabled" });
    expect(send).not.toHaveBeenCalled();
  });

  it("creates one notification/message, one delivery and outbox job per device, and no secrets", async () => {
    const { workspaceId, owner, subscription, device } = await fixture();
    const second = await device();
    const result = await dispatchPushNotification({ ...owner, ...copy, category: "approval_ready", sourceType: "push_test" });
    expect(result.dispatched).toBe(2);
    const jobs = await getOutboxMessages(workspaceId);
    expect(jobs).toHaveLength(2);
    expect(new Set(jobs.map(job => job.payload.messageId)).size).toBe(1);
    expect(new Set(jobs.map(job => job.payload.deliveryId)).size).toBe(2);
    expect(jobs.map(job => job.payload.subscriptionId).sort()).toEqual([subscription.id, second.id].sort());
    for (const job of jobs) {
      expect(job).toMatchObject({ status: "pending", messageType: kind, correlationId: result.notificationId });
      for (const secret of [subscription.endpoint, second.endpoint, subscription.auth, subscription.p256dh]) {
        expect(JSON.stringify(job)).not.toContain(secret);
      }
      expect(await queryOne(`SELECT d.status FROM ${TABLES.messageDeliveries} d
        JOIN ${TABLES.messages} m ON m.workspace_id = d.workspace_id AND m.id = d.message_id
        JOIN ${TABLES.conversations} c ON c.workspace_id = m.workspace_id AND c.id = m.conversation_id
        JOIN ${TABLES.notifications} n ON n.workspace_id = m.workspace_id AND n.id = m.notification_id
        WHERE d.workspace_id = ? AND d.id = ? AND d.recipient_address = ? AND d.provider = 'web-push'
        AND d.channel = 'web' AND m.id = ? AND n.id = ?`,
      [workspaceId, job.payload.deliveryId, job.payload.subscriptionId, job.payload.messageId, result.notificationId]))
        .toMatchObject({ status: "pending" });
    }
    expect(send.mock.calls.length).toBe(0);
  });

  it("rolls back the entire dispatch when outbox insertion fails", async () => {
    const { workspaceId, owner } = await fixture();
    await execute(`CREATE TRIGGER simulate_queue_failure BEFORE INSERT ON ${TABLES.outboxMessages}
      BEGIN SELECT RAISE(ABORT, 'queue_write_failed'); END`);
    try {
      const dispatch = dispatchPushNotification({ ...owner, ...copy, category: "approval_ready", sourceType: "push_test" });
      await expect.soft(dispatch).rejects.toThrow("queue_write_failed");
      for (const table of [TABLES.notifications, TABLES.messages, TABLES.messageDeliveries, TABLES.outboxMessages]) {
        expect.soft((await queryOne(`SELECT count(*) AS n FROM ${table} WHERE workspace_id = ?`, [workspaceId]))?.n, table).toBe(0);
      }
    } finally {
      await execute("DROP TRIGGER simulate_queue_failure");
    }
  });

  it("honors a disabled category before creating any queue entry", async () => {
    const { workspaceId, owner, principalType, principalId } = await fixture();
    await updatePushPreferences(workspaceId, principalType, principalId, { workAssignmentEnabled: false });
    expect(await dispatchPushNotification({ ...owner, ...copy, category: "work_assignment" })).toMatchObject({ dispatched: 0 });
    expect(await getOutboxMessages(workspaceId)).toHaveLength(0);
  });

  it.each(["assignment.assign", "assignment.reassign", "schedule.reschedule"])(
    "routes %s to the assigned visit", async commandType => {
      const { workspaceId, userId, subscription, ts } = await fixture();
      const visitId = genId("visit"), resourceId = genId("res"), assignmentId = genId("asgn"), scheduleId = genId("sched");
      await batch([
        { sql: `INSERT INTO ${TABLES.resources} (id,workspace_id,user_id,display_name,created_at,updated_at)
                VALUES (?,?,?,'Technician',?,?)`, args: [resourceId, workspaceId, userId, ts, ts] },
        { sql: `INSERT INTO ${TABLES.assignments} (id,workspace_id,subject_type,subject_id,resource_id,status,created_at,updated_at)
                VALUES (?,?,'service_visit',?,?,'assigned',?,?)`, args: [assignmentId, workspaceId, visitId, resourceId, ts, ts] },
        { sql: `INSERT INTO ${TABLES.scheduleEntries} (id,workspace_id,subject_type,subject_id,resource_id,start_at,end_at,status,created_at,updated_at)
                VALUES (?,?,'service_visit',?,?,?,?,'confirmed',?,?)`,
          args: [scheduleId, workspaceId, visitId, resourceId, ts, new Date(Date.now() + 3600000).toISOString(), ts, ts] },
      ]);
      const result = await triggerPushForCommand({
        workspaceId, commandType, aggregateId: commandType === "schedule.reschedule" ? scheduleId
          : commandType === "assignment.assign" ? assignmentId : genId("prior"),
        result: { newAssignmentId: assignmentId },
      });
      expect(result).toMatchObject({ dispatched: 1, errors: [] });
      expect(await getOutboxMessages(workspaceId)).toMatchObject([{
        payload: { route: "/m/w/" + workspaceId + "/visits/" + visitId, subscriptionId: subscription.id },
      }]);
    });

  it.each(["work_item.return", "approval.decide"])("routes %s to the actionable replacement task", async commandType => {
    const { workspaceId, userId, subscription, ts } = await fixture();
    const prior = genId("wi"), replacement = genId("wi"), instance = genId("wf");
    for (const [id, status, assignee] of [[prior, "returned", genId("other")], [replacement, "ready", userId]]) {
      await execute(`INSERT INTO ${TABLES.workItems}
        (id,workspace_id,instance_id,step_id,kind,status,assignee_type,assignee_id,created_at,updated_at)
        VALUES (?,?,?,'step','human_task',?,'user',?,?,?)`, [id, workspaceId, instance, status, assignee, ts, ts]);
    }
    const result = await triggerPushForCommand({ workspaceId, commandType, aggregateId: prior,
      input: { outcome: "returned" }, result: { workItemIds: [replacement] } });
    expect(result).toMatchObject({ dispatched: 1, errors: [] });
    const jobs = await getOutboxMessages(workspaceId);
    expect(jobs).toMatchObject([{
      payload: { route: "/m/w/" + workspaceId + "/work/" + replacement, subscriptionId: subscription.id },
    }]);
    // Assignment alone is insufficient without workflow.work_item.act.
    await deliverWebPushMessage(workspaceId, jobs[0].id);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("Queued push authorization and revocation", () => {
  it("suppresses queued staff notifications after a downgrade to viewer", async () => {
    const item = await queued();
    await execute(`UPDATE ${TABLES.workspaceMemberships} SET role = 'viewer' WHERE id = ?`, [item.memberId]);
    expect(await item.deliver()).toMatchObject({ error: "subscription_inactive" });
    expect(send).not.toHaveBeenCalled();
  });

  it("allows only one concurrent delivery and respects workspace isolation", async () => {
    const item = await queued();
    await deliverWebPushMessage(genId("wrong"), item.outboxId);
    expect(send.mock.calls.length).toBe(0);
    expect(await item.outbox()).toMatchObject({ status: "pending" });
    await Promise.all([item.deliver(), item.deliver()]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await item.delivery()).toMatchObject({ status: "accepted", accepted_at: expect.any(String) });
    expect(await item.outbox()).toMatchObject({ status: "delivered" });
  });

  it("disables one device without touching a second device", async () => {
    const item = await queued();
    const other = await item.device();
    await disablePushSubscription(item.subscription.id);
    await item.deliver();
    expect(send.mock.calls.length).toBe(0);
    expect(await getPushSubscriptionById(other.id)).toMatchObject({ status: "active" });
  });

  it.each(["global", "category", "membership", "account", "workspace", "revoked", "grant-expired", "grant-revoked"])(
    "rechecks %s after enqueue and before contacting the provider", async reason => {
      const item = await queued(reason.startsWith("grant-"));
      const { workspaceId, principalType, principalId, userId } = item;
      if (reason === "global" || reason === "category") {
        await updatePushPreferences(workspaceId, principalType, principalId,
          reason === "global" ? { globalEnabled: false } : { approvalReadyEnabled: false });
      } else if (reason === "membership") {
        await execute(`UPDATE ${TABLES.workspaceMemberships} SET status = 'inactive' WHERE id = ?`, [principalId]);
      } else if (reason === "account") {
        await execute(`UPDATE ${TABLES.users} SET status = 'inactive' WHERE id = ?`, [userId]);
      } else if (reason === "workspace") {
        await execute(`UPDATE ${TABLES.workspaces} SET status = 'archived' WHERE id = ?`, [workspaceId]);
      } else if (reason === "revoked") {
        await revokePushSubscriptionsForPrincipal(workspaceId, principalType, principalId);
      } else if (reason === "grant-expired") {
        await execute(`UPDATE ${TABLES.customerAccessGrants} SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?`, [principalId]);
      } else {
        await execute(`UPDATE ${TABLES.customerAccessGrants} SET status = 'revoked', revoked_at = ? WHERE id = ?`, [now(), principalId]);
      }
      await item.deliver();
      expect(send.mock.calls.length).toBe(0);
      expect(["failed", "suppressed", "cancelled"]).toContain((await item.delivery())?.status);
      expect(["delivered", "dead_letter"]).toContain((await item.outbox())?.status);
    });

  it("invalidates the current session without revoking a second session", async () => {
    const { userId } = await fixture();
    const a = await session(userId), b = await session(userId);
    await revokeSession(a);
    expect(await resolveSession(a)).toBeNull();
    expect(await resolveSession(b)).toMatchObject({ userId });
  });

  it("signing out one enrolled session leaves the other device enabled", async () => {
    const item = await queued();
    const a = await session(item.userId), b = await session(item.userId);
    const bind = async (token: string, endpoint: string) => {
      const sessionId = await pushEnrollmentSessionId(token, item.workspaceId, item.memberId);
      expect(sessionId).toBeTruthy();
      return createPushSubscription({ ...item.owner, endpoint, sessionId, auth: "auth", p256dh: "test" });
    };
    await bind(a, item.subscription.endpoint);
    const second = await bind(b, "https://push.example.invalid/b");
    await revokeSession(a);
    await item.deliver();
    expect(send).not.toHaveBeenCalled();
    expect((await getPushSubscriptionById(item.subscription.id))?.status).toBe("revoked");
    expect((await getPushSubscriptionById(second.id))?.status).toBe("active");
  });

  it("prevents queued delivery after logout from all sessions", async () => {
    const item = await queued();
    const token = await session(item.userId);
    await revokeAllSessions(item.userId);
    expect(await resolveSession(token)).toBeNull();
    await item.deliver();
    expect(send.mock.calls.length).toBe(0);
    expect((await getPushSubscriptionById(item.subscription.id))?.status).not.toBe("active");
  });

  it("removes access through the real workspace membership service and cancels its queued push", async () => {
    const item = await queued();
    await removeWorkspaceAssignment(item.orgId, item.userId, item.workspaceId, "owner");
    expect(await queryOne(`SELECT status FROM ${TABLES.workspaceMemberships} WHERE id = ?`, [item.memberId]))
      .toMatchObject({ status: "inactive" });
    await item.deliver();
    expect(send.mock.calls.length).toBe(0);
    expect((await getPushSubscriptionById(item.subscription.id))?.status).not.toBe("active");
  });

  it("invalidates a warm session and revokes push when organization membership is removed", async () => {
    const item = await queued();
    const token = await session(item.userId);
    await removeOrganizationMember(item.orgId, item.userId, genId("owner"), "owner");
    expect.soft(await resolveSession(token)).toBeNull();
    await item.deliver();
    expect.soft(send.mock.calls.length).toBe(0);
    expect((await getPushSubscriptionById(item.subscription.id))?.status).not.toBe("active");
  });
});

describe("Provider outcomes and outbox retry", () => {
  it.each([404, 410])("expires only the rejected device on HTTP %i", async statusCode => {
    const item = await queued();
    const other = await item.device();
    send.mockResolvedValueOnce({ accepted: false, expired: true, statusCode, errorCode: String(statusCode) });
    await item.deliver();
    await item.deliver();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await getPushSubscriptionById(item.subscription.id)).toMatchObject({ status: "expired" });
    expect(await getPushSubscriptionById(other.id)).toMatchObject({ status: "active" });
    expect(await item.delivery()).toMatchObject({ status: "failed" });
    expect(await item.outbox()).toMatchObject({ status: "delivered", nextAttemptAt: null });
  });

  it.each([400, 401, 403])("does not automatically retry permanent HTTP %i responses", async statusCode => {
    const item = await queued();
    send.mockResolvedValueOnce({ accepted: false, expired: false, statusCode, errorCode: String(statusCode) });
    await item.deliver();
    expect(await item.delivery()).toMatchObject({ status: "failed" });
    expect(await item.outbox()).toMatchObject({ status: "dead_letter", nextAttemptAt: null });
  });

  it.each([429, 503])("backs off HTTP %i and accepts one later retry", async statusCode => {
    const item = await queued();
    send.mockResolvedValueOnce({ accepted: false, expired: false, statusCode, errorCode: String(statusCode) });
    await item.deliver();
    expect(await item.outbox()).toMatchObject({ status: "failed", attempts: 1, nextAttemptAt: expect.any(String) });
    await item.deliver();
    expect(send).toHaveBeenCalledTimes(1);
    await execute(`UPDATE ${TABLES.outboxMessages} SET next_attempt_at = ? WHERE id = ?`, [now(), item.outboxId]);
    await item.deliver();
    expect(send).toHaveBeenCalledTimes(2);
    expect(await item.delivery()).toMatchObject({ status: "accepted", last_error: null });
    expect(await item.outbox()).toMatchObject({ status: "delivered" });
  });

  it("recovers stale processing leases without waiting for an operator reset", async () => {
    const item = await queued();
    await claimOutboxMessage(item.workspaceId, item.outboxId);
    await execute(`UPDATE ${TABLES.outboxMessages} SET locked_at = ? WHERE id = ?`, ["2000-01-01T00:00:00.000Z", item.outboxId]);
    await processPendingWebPushMessages(item.workspaceId);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await item.delivery()).toMatchObject({ status: "accepted" });
  });

  it("prevents a superseded lease holder from settling delivery", async () => {
    const item = await queued();
    send.mockImplementationOnce(async () => {
      await execute(`UPDATE ${TABLES.outboxMessages} SET locked_at = ? WHERE id = ?`, ["2000-01-01T00:00:00.000Z", item.outboxId]);
      expect(await claimOutboxMessage(item.workspaceId, item.outboxId, new Date(Date.now() + 1000).toISOString())).not.toBeNull();
      return { accepted: true, expired: false, statusCode: 201 };
    });
    await item.deliver();
    expect(await item.outbox()).toMatchObject({ status: "processing" });
    expect(await item.delivery()).toMatchObject({ status: "pending", accepted_at: null });
  });
});
