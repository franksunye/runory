import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPushSubscription, execute, getPushSubscriptionById, now, runMigrations, TABLES } from "@runory/platform-core";

const { resolvePrincipal } = vi.hoisted(() => ({ resolvePrincipal: vi.fn() }));
vi.mock("./_principal", () => ({ resolvePushPrincipal: resolvePrincipal }));
import { POST as remoteTest } from "./test-remote/route";
import { POST as subscribe } from "./subscribe/route";
import { GET as status, POST as deviceStatus } from "./status/route";
import { PATCH as preferences } from "./preferences/route";
import { DELETE as unsubscribe } from "./unsubscribe/route";

let directory: string;
const workspaceId = "ws-push-contract";
const otherWorkspace = "ws-push-other";
const principal = { workspaceId, principalType: "workspace_membership", principalId: "member-one", requestId: "push-contract-test" };
const browserSubscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/device-contract",
  expirationTime: null,
  keys: { p256dh: "BHJlcGFpci1wdWJsaWMta2V5", auth: "c3Vic2NyaXB0aW9uLWF1dGg" },
};

function request(action: string, method = "POST", body?: unknown) {
  return new NextRequest(`http://localhost/api/push/${action}?w=${workspaceId}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "runory-push-contract-"));
  vi.stubEnv("LIBSQL_URL", `file:${join(directory, "test.db")}`);
  vi.stubEnv("LIBSQL_AUTH_TOKEN", "");
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  await runMigrations();
  for (const id of [workspaceId, otherWorkspace]) {
    await execute(`INSERT INTO ${TABLES.workspaces} (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      [id, id, id, now(), now()]);
  }
});

beforeEach(() => {
  vi.stubEnv("RUNORY_WEB_PUSH_ENABLED", "1");
  vi.stubEnv("VAPID_PUBLIC_KEY", "test-public");
  vi.stubEnv("VAPID_PRIVATE_KEY", "test-private");
  vi.stubEnv("VAPID_SUBJECT", "mailto:push@example.invalid");
  resolvePrincipal.mockResolvedValue(principal);
});

afterAll(() => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("push subscription and device contracts", () => {
  it("keeps customer grants outside the staff notification worker", async () => {
    resolvePrincipal.mockResolvedValue({ ...principal, principalType: "customer_access_grant" });
    expect((await subscribe(request("subscribe", "POST", browserSubscription))).status).toBe(403);
    expect((await remoteTest(request("test-remote"))).status).toBe(403);
  });

  it("refuses registration and remote tests when the worker is disabled", async () => {
    vi.stubEnv("RUNORY_WEB_PUSH_ENABLED", "0");
    expect((await subscribe(request("subscribe", "POST", browserSubscription))).status).toBe(403);
    expect((await remoteTest(request("test-remote"))).status).toBe(403);
  });

  it("accepts browser JSON, derives ownership from auth, and returns only a safe view", async () => {
    const response = await subscribe(request("subscribe", "POST", {
      ...browserSubscription, workspaceId: otherWorkspace, principalId: "attacker-selected", principalType: "customer_access_grant",
    }));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.data.status).toBe("active");
    expect(result.data).not.toHaveProperty("endpoint");
    expect(result.data).not.toHaveProperty("p256dh");
    expect(result.data).not.toHaveProperty("auth");
    const saved = await getPushSubscriptionById(result.data.id);
    expect(saved).toMatchObject({ workspaceId, principalId: principal.principalId, principalType: "workspace_membership" });

    // Legacy flat keys upsert the same device instead of duplicating it.
    const legacy = await subscribe(request("subscribe", "POST", {
      endpoint: browserSubscription.endpoint, ...browserSubscription.keys,
    }));
    expect((await legacy.json()).data.id).toBe(result.data.id);
  });

  it.each([null, [], {}, { endpoint: 17, keys: browserSubscription.keys },
    { ...browserSubscription, endpoint: "http://push.example.test/unsafe" },
    { ...browserSubscription, keys: { p256dh: {}, auth: "auth" } },
    { ...browserSubscription, ...browserSubscription.keys },
  ])("rejects malformed or ambiguous subscription payloads without exposing material", async (body) => {
    const response = await subscribe(request("subscribe", "POST", body));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(browserSubscription.keys.auth);
  });

  it("identifies only the authenticated principal's active device without echoing the endpoint", async () => {
    const mine = await createPushSubscription({ ...principal, endpoint: browserSubscription.endpoint,
      ...browserSubscription.keys, principalType: "workspace_membership" });
    const other = await createPushSubscription({ workspaceId: otherWorkspace, principalType: "workspace_membership", principalId: "other-member",
      endpoint: "https://push.example.test/other-secret-device", ...browserSubscription.keys });
    const sameWorkspaceOtherMember = await createPushSubscription({ workspaceId, principalType: "workspace_membership", principalId: "same-workspace-other-member",
      endpoint: "https://push.example.test/other-member-device", ...browserSubscription.keys });

    const response = await deviceStatus(request("status", "POST", { endpoint: browserSubscription.endpoint }));
    const body = await response.json();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.data.currentSubscriptionId).toBe(mine.id);
    expect(JSON.stringify(body)).not.toMatch(/endpoint|p256dh|device-contract|c3Vic2Nya/);
    for (const foreign of [other, sameWorkspaceOtherMember]) {
      const foreignResponse = await deviceStatus(request("status", "POST", { endpoint: foreign.endpoint }));
      const foreignBody = await foreignResponse.json();
      expect(foreignBody.data.currentSubscriptionId).toBeNull();
      expect(JSON.stringify(foreignBody)).not.toContain(foreign.id);
    }
    const listed = await status(request("status", "GET"));
    expect((await listed.json()).data.currentSubscriptionId).toBeNull();
  });

  it("updates actual boolean preferences and rejects obsolete or nonboolean payloads", async () => {
    const response = await preferences(request("preferences", "PATCH", { scheduleChangeEnabled: false }));
    expect(response.status).toBe(200);
    expect((await response.json()).data.scheduleChangeEnabled).toBe(false);
    for (const body of [{ category: "visits", enabled: true }, { globalEnabled: "false" }, null, {}]) {
      expect((await preferences(request("preferences", "PATCH", body))).status).toBe(400);
    }
  });

  it("revoke checks workspace and principal and disables only the selected device", async () => {
    const input = { ...principal, ...browserSubscription.keys, principalType: "workspace_membership" as const };
    const mine = await createPushSubscription({ ...input, endpoint: "https://push.example.test/revoke-mine" });
    const otherDevice = await createPushSubscription({ ...input, endpoint: "https://push.example.test/keep-mine" });
    const foreignWorkspace = await createPushSubscription({ ...input, workspaceId: otherWorkspace, endpoint: "https://push.example.test/revoke-foreign" });
    const foreignPrincipal = await createPushSubscription({ ...input, principalId: "other-member", endpoint: "https://push.example.test/revoke-other-member" });
    for (const foreign of [foreignWorkspace, foreignPrincipal]) {
      expect((await unsubscribe(request("unsubscribe", "DELETE", { subscriptionId: foreign.id }))).status).toBe(400);
      expect((await getPushSubscriptionById(foreign.id))?.status).toBe("active");
    }
    expect((await unsubscribe(request("unsubscribe", "DELETE", { subscriptionId: mine.id }))).status).toBe(200);
    expect((await getPushSubscriptionById(mine.id))?.status).toBe("disabled");
    expect((await getPushSubscriptionById(otherDevice.id))?.status).toBe("active");
    expect((await unsubscribe(request("unsubscribe", "DELETE", null))).status).toBe(400);
  });
});
