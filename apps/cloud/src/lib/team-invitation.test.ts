import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  db, listUserWorkspaces, requestOtp, SESSION_COOKIE_NAME, verifyOtp,
  getInvitationById, getInvitationByToken, _clearSessionCache,
  execute, TABLES, listOrganizationInvitations, removeOrganizationMember, updateEntitlement,
} from "@runory/platform-core";
import { POST as invite } from "@/app/api/organizations/[id]/invitations/route";
import { POST as resend } from "@/app/api/organizations/[id]/invitations/[invId]/resend/route";
import { POST as revoke } from "@/app/api/organizations/[id]/invitations/[invId]/revoke/route";
import { POST as preview } from "@/app/api/auth/invitation/preview/route";
import { POST as accept } from "@/app/api/auth/invitation/accept/route";

vi.mock("server-only", () => ({}));

const dir = mkdtempSync(join(tmpdir(), "runory-invite-test-"));
const mail = vi.fn<typeof fetch>();
const recipient = "worker@example.invalid";

async function login(email: string) {
  const ip = "192.0.2.44";
  const challenge = await requestOtp(email, ip, { devMode: true });
  const { principal, sessionToken } = await verifyOtp(email, challenge.devCode!, ip, "synthetic");
  const [workspace] = await listUserWorkspaces(principal.userId);
  return { workspace, id: principal.userId, cookie: SESSION_COOKIE_NAME + "=" + sessionToken };
}

let owner: Awaited<ReturnType<typeof login>>;
let worker: typeof owner;
function request(cookie: string, body: unknown, auth?: string) {
  return new NextRequest("https://untrusted-host.invalid/api", {
    method: "POST", headers: { cookie, "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify(body),
  });
}
const params = (invId: string, id = owner.workspace.organizationId) => ({ params: Promise.resolve({ id, invId }) });

async function create(email: string, cookie = owner.cookie, auth?: string) {
  const body = { email, organizationRole: "member", workspaceGrants: [
    { workspaceId: owner.workspace.workspaceId, workspaceRole: "viewer" },
  ] };
  return invite(request(cookie, body, auth), params(""));
}
function latestMail() {
  const [url, init] = mail.mock.calls.at(-1)!;
  const body = JSON.parse(String(init?.body));
  const token = body.text.match(/https:\/\/app\.example\.invalid\/en\/login#invite=([a-f0-9]{64})/)?.[1];
  expect(token).toBeTruthy();
  expect(body.html).toContain(token);
  return { url, init, body, token: token as string };
}

beforeAll(async () => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  vi.stubEnv("LIBSQL_URL", "file:" + join(dir, "test.db"));
  vi.stubEnv("LIBSQL_AUTH_TOKEN", "");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubGlobal("fetch", mail);
  owner = await login("manager@example.invalid");
  worker = await login(recipient);
  vi.unstubAllGlobals();
});
beforeEach(() => {
  mail.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", mail);
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.invalid");
  vi.stubEnv("RUNORY_DEMO_ENABLED", "");
  vi.stubEnv("RUNORY_SELF_HOST_MAIL_MODE", "");
  vi.stubEnv("PLATFORM_MAIL_PROVIDER_URL", "https://mail.example.invalid/");
  vi.stubEnv("RUNORY_MAIL_PROVIDER_URL", "");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RUNORY_EMAIL_FROM", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => {
  db.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearSessionCache();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("Team invitation through ordinary authenticated routes", () => {
  it("delivers only to the invited identity, rotates, checks the tenant and waits for explicit consent", async () => {
    const created = await create(recipient.toUpperCase());
    expect(created.status).toBe(201);
    const result = await created.json();
    const first = latestMail();
    expect(first.url).toBe("https://mail.example.invalid/");
    expect(first.body.to).toBe(recipient);
    expect(first.init?.redirect).toBe("error");
    expect(result.data).toMatchObject({ delivery: "accepted", status: "pending" });
    expect(result.data).not.toHaveProperty("devToken");
    expect(JSON.stringify(result)).not.toContain(first.token);
    const target = params(result.data.id);
    const foreign = params(result.data.id, worker.workspace.organizationId);
    expect((await resend(request(worker.cookie, {}), foreign)).status).toBe(404);
    expect((await revoke(request(worker.cookie, {}), foreign)).status).toBe(404);
    expect(mail).toHaveBeenCalledTimes(1);
    const renewed = await (await resend(request(owner.cookie, {}), target)).json();
    expect(renewed.data.delivery).toBe("accepted");
    expect(renewed.data.id).not.toBe(result.data.id);
    const { token } = latestMail();
    expect(token).not.toBe(first.token);
    expect((await getInvitationByToken(first.token))?.status).toBe("revoked");
    expect((await accept(request(worker.cookie, { token: first.token }))).status).toBe(401);
    expect((await preview(request("", { token }))).status).toBe(401);
    expect((await preview(request(owner.cookie, { token }))).status).toBe(404);
    expect((await accept(request(owner.cookie, { token }))).status).toBe(401);
    const shown = await (await preview(request(worker.cookie, { token }))).json();
    expect(shown.data).toMatchObject({ organizationName: owner.workspace.organizationName, role: "member" });
    expect(await listUserWorkspaces(worker.id)).toHaveLength(1);
    // Another member taking the last seat cannot bypass the limit via a pending link.
    const organizationId = owner.workspace.organizationId;
    await updateEntitlement(organizationId, { quotas: { members: 1 } });
    try {
      expect((await create("overflow@example.invalid")).status).toBe(409);
      expect((await resend(request(owner.cookie, {}), params(renewed.data.id))).status).toBe(409);
      expect((await accept(request(worker.cookie, { token }))).status).toBe(409);
      expect((await getInvitationByToken(token))?.status).toBe("pending");
      expect(await listUserWorkspaces(worker.id)).toHaveLength(1);
    } finally {
      await updateEntitlement(organizationId, { quotas: { members: 10 } });
    }
    const attempts = await Promise.all([accept(request(worker.cookie, { token })), accept(request(worker.cookie, { token }))]);
    expect(attempts.map(a => a.status).sort()).toEqual([200, 401]);
    expect(await listUserWorkspaces(worker.id)).toContainEqual(expect.objectContaining({
      workspaceId: owner.workspace.workspaceId, workspaceRole: "viewer", organizationRole: "member",
    }));
    expect((await create("another@example.invalid", worker.cookie)).status).toBe(403);
    expect((await create("another@example.invalid", owner.cookie, "Bearer synthetic")).status).toBe(403);
    await removeOrganizationMember(organizationId, worker.id, owner.id, "owner");
    expect((await create(recipient)).status).toBe(409);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(token);
  });

  it("allows replacement after expiry without treating the stale invitation as pending", async () => {
    const email = "expired@example.invalid";
    const { data } = await (await create(email)).json();
    const { token } = latestMail();
    await execute(`UPDATE ${TABLES.organizationInvitations} SET expires_at = ? WHERE id = ?`, ["2000-01-01T00:00:00.000Z", data.id]);
    expect((await getInvitationByToken(token))?.status).toBe("expired");
    const list = await listOrganizationInvitations(owner.workspace.organizationId, "owner");
    expect(list.find(invitation => invitation.id === data.id)?.status).toBe("expired");
    expect((await resend(request(owner.cookie, {}), params(data.id))).status).toBe(409);
    expect((await create(email)).status).toBe(201);
    expect(mail).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate workspace grants before creating the invitation", async () => {
    const grant = { workspaceId: owner.workspace.workspaceId, workspaceRole: "member" };
    const response = await invite(request(owner.cookie, {
      email: "duplicate@example.invalid", organizationRole: "member", workspaceGrants: [grant, grant],
    }), params(""));
    expect(response.status).toBe(400);
    expect(mail).not.toHaveBeenCalled();
  });

  it("keeps a recoverable pending record on ambiguous provider delivery and rechecks on resend", async () => {
    vi.stubEnv("PLATFORM_MAIL_PROVIDER_URL", "");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    vi.stubEnv("RUNORY_EMAIL_FROM", "operator@example.invalid");
    mail.mockResolvedValueOnce(new Response("{}"));
    const { data } = await (await create("retry@example.invalid")).json();
    const original = latestMail();
    expect(data.delivery).toBe("unconfirmed");
    expect(original.url).toBe("https://api.resend.com/emails");
    expect(original.body.to).toEqual(["retry@example.invalid"]);
    expect((await getInvitationById(data.id))?.status).toBe("pending");
    vi.stubEnv("RESEND_API_KEY", "");
    expect((await resend(request(owner.cookie, {}), params(data.id))).status).toBe(400);
    expect((await getInvitationById(data.id))?.status).toBe("pending");
    vi.stubEnv("RESEND_API_KEY", "synthetic-key");
    mail.mockResolvedValueOnce(new Response('{"id":"synthetic"}'));
    const replacement = await (await resend(request(owner.cookie, {}), params(data.id))).json();
    expect(replacement.data.delivery).toBe("accepted");
    expect((await revoke(request(owner.cookie, {}), params(replacement.data.id))).status).toBe(200);
    expect((await getInvitationByToken(latestMail().token))?.status).toBe("revoked");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(original.token);
  });

  it("rate limits repeated sends without revoking the last usable link", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const { data } = await (await create("repeated@example.invalid")).json();
    let id = data.id;
    for (let count = 1; count < 5; count++) {
      const rotated = await (await resend(request(owner.cookie, {}), params(id))).json();
      id = rotated.data.id;
    }
    const { token } = latestMail();
    expect((await resend(request(owner.cookie, {}), params(id))).status).toBe(429);
    expect(mail).toHaveBeenCalledTimes(5);
    expect((await getInvitationByToken(token))?.status).toBe("pending");
  });

  it.each([
    ["RUNORY_DEMO_ENABLED", "true"], ["RUNORY_SELF_HOST_MAIL_MODE", "operator"],
    ["NEXT_PUBLIC_APP_URL", "http://insecure.invalid"], ["NEXT_PUBLIC_APP_URL", "https://app.example.invalid/login"],
    ["PLATFORM_MAIL_PROVIDER_URL", ""],
  ])("rejects unavailable invitation mail for %s", async (setting, value) => {
    vi.stubEnv(setting, value);
    expect((await create("disabled@example.invalid")).status).toBe(400);
    expect(mail).not.toHaveBeenCalled();
  });

  it("allows development tokens only in a local development runtime", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const hosted = await (await create("hosted@example.invalid")).json();
    expect(hosted.data).not.toHaveProperty("devToken");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("VERCEL_ENV", "");
    const local = await (await create("local@example.invalid")).json();
    expect(local.data.delivery).toBe("development");
    expect(local.data.devToken).toMatch(/^[a-f0-9]{64}$/);
    expect(mail).toHaveBeenCalledTimes(1);
  });
});
