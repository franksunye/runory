import { NextRequest } from "next/server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { DEMO_PROJECT_ID } from "@runory/platform-core";

vi.mock("server-only", () => ({}));

const directory = mkdtempSync(join(tmpdir(), "runory-demo-viewer-"));
afterAll(() => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it("allows a real Viewer session to browse service progress while all writes and other tenants remain denied", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const key of ["LIBSQL_AUTH_TOKEN", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "RETELL_API_KEY", "TWILIO_AUTH_TOKEN",
    "RETELL_WEBHOOK_SECRET", "RETELL_TOOL_SECRET", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP",
    "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "RESEND_API_KEY",
    "PLATFORM_MAIL_PROVIDER_URL", "RUNORY_MAIL_PROVIDER_URL", "PLATFORM_ADMIN_EMAILS", "PLATFORM_DEV_BOOTSTRAP",
    "PLATFORM_OTP_RETURN_DEV_CODE", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS",
    "RUNORY_SELF_HOST_MAIL_MODE", "RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED"]) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries({ RUNORY_DEMO_ENABLED: "true", NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID, RUNORY_DEMO_INSTANCE_ID: "demo_viewer_read_acceptance",
    LIBSQL_URL: `file:${join(directory, "viewer.db")}` })) vi.stubEnv(key, value);

  const { provisionDemoDatabase } = await import("../../../../packages/platform-core/src/demo-provision");
  const { seedDemoFixture } = await import("../../../../packages/platform-core/src/demo-fixture");
  expect(await provisionDemoDatabase(seedDemoFixture)).toEqual({ status: "READY" });
  const core = await import("@runory/platform-core");
  const viewer = await core.createDemoSession("viewer", { ip: "127.0.0.1", userAgent: "read-only-acceptance" });
  const technician = await core.createDemoSession("technician", { ip: "127.0.0.2", userAgent: "read-only-acceptance" });
  const owner = await core.createDemoSession("owner", { ip: "127.0.0.3", userAgent: "read-only-acceptance" });
  const ws = viewer.workspaceId;
  const req = (path: string, method = "GET", body?: unknown, token = viewer.sessionToken, bearer = false) =>
    new NextRequest(`https://demo.example${path}`, { method,
      headers: { ...(bearer ? { Authorization: `Bearer ${token}` } : { cookie: `${core.SESSION_COOKIE_NAME}=${token}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const navigation = await import("@/app/api/workspaces/[id]/navigation/route");
  const records = await import("@/app/api/workspaces/[id]/objects/[objectKey]/records/route");
  const detail = await import("@/app/api/workspaces/[id]/objects/[objectKey]/records/[recordId]/route");
  const commands = await import("@/app/api/workspaces/[id]/commands/[commandType]/route");
  const planning = await import("@/app/api/workspaces/[id]/planning/entries/route");
  const { requireWorkspaceContext } = await import("@/lib/auth");
  const ctx = (await requireWorkspaceContext(req(`/api/workspaces/${ws}`), ws)).ctx;
  expect(ctx.workspaceRole).toBe("viewer");
  const scope = { userId: viewer.principal.userId, role: "viewer", organizationRole: "member" };
  const access = await core.getVisibilitySummary(ws, scope);
  expect(access.permissions.length).toBeGreaterThan(1);
  expect(access.permissions.every(permission => permission.endsWith(".read"))).toBe(true);
  expect(access.permissions).toContain("service_operations.read");
  expect(await core.hasBusinessPermission(ctx, "work_order.triage")).toBe(false);
  expect(await core.hasBusinessPermission(ctx, "visit.execute")).toBe(false);

  const menu = await navigation.GET(req(`/api/workspaces/${ws}/navigation`), { params: Promise.resolve({ id: ws }) });
  expect(menu.status).toBe(200);
  const nav = (await menu.json()).data;
  expect(nav.canManage).toBe(false);
  expect(nav.items.map((item: { route: string }) => item.route)).toEqual(expect.arrayContaining(["/companies", "/contacts", "/work-orders", "/calls"]));
  expect(nav.platformSurfaces).toContain("planning");
  const read = async (objectKey: string, token = viewer.sessionToken, target = ws, bearer = false) => {
    const response = await records.GET(req(`/api/workspaces/${target}/objects/${objectKey}/records`, "GET", undefined, token, bearer),
      { params: Promise.resolve({ id: target, objectKey }) });
    return { status: response.status, json: await response.json() };
  };
  expect((await read("company")).json.data).toHaveLength(1);
  const orders = (await read("work_order")).json.data as Array<{ id: string; status: string; aggregate_version: number }>;
  const visits = (await read("service_visit")).json.data as Array<{ id: string; status: string; aggregate_version: number }>;
  expect(orders).toHaveLength(3);
  expect(visits.map(v => v.status).sort()).toEqual(["completed", "scheduled"]);
  const calendar = await planning.GET(req(`/api/workspaces/${ws}/planning/entries`), { params: Promise.resolve({ id: ws }) });
  expect(calendar.status).toBe(200);
  expect((await calendar.json()).data.entries).toHaveLength(2);

  const create = await records.POST(req(`/api/workspaces/${ws}/objects/company/records`, "POST", { name: "Forbidden Viewer creation" }),
    { params: Promise.resolve({ id: ws, objectKey: "company" }) });
  expect(create.status).toBe(403);
  const fresh = orders.find(order => order.status === "new")!;
  const scheduled = visits.find(visit => visit.status === "scheduled")!;
  for (const [commandType, aggregate] of [["work_order.triage", fresh], ["visit.start_travel", scheduled]] as const) {
    const response = await commands.POST(req(`/api/workspaces/${ws}/commands/${commandType}`, "POST", {
      aggregateId: aggregate.id, expectedVersion: aggregate.aggregate_version,
    }), { params: Promise.resolve({ id: ws, commandType }) });
    expect(response.status).toBe(403);
  }
  expect(await core.getRecord(ws, "work_order", fresh.id)).toMatchObject({ status: "new", aggregate_version: fresh.aggregate_version });
  expect(await core.getRecord(ws, "service_visit", scheduled.id)).toMatchObject({ status: "scheduled", aggregate_version: scheduled.aggregate_version });
  expect((await read("company")).json.data).toHaveLength(1);

  // Existing technicians retain assignment scope; this new grant is not a
  // global widening of work_order.read or service_visit.read.
  expect((await read("service_visit", technician.sessionToken)).json.data).toHaveLength(2);
  expect((await read("work_order", technician.sessionToken)).json.data.map((row: { id: string }) => row.id)).not.toContain(fresh.id);
  expect(await core.hasOperationalTeamAccess(ws, { userId: technician.principal.userId, role: "member" })).toBe(false);
  await expect(core.createApiKey(ws, viewer.principal.userId, { name: "Forbidden Viewer key", scopes: ["workspace:read"] })).rejects.toThrow(/admin/i);

  // A permitted owner-created read key still cannot mutate or escape its
  // Workspace. The Viewer cookie cannot turn a foreign record ID into access.
  const key = await core.createApiKey(ws, owner.principal.userId, { name: "Synthetic read-scope regression", scopes: ["workspace:read"] });
  expect((await read("work_order", key.token, ws, true)).json.data).toHaveLength(3);
  const keyWrite = await records.POST(req(`/api/workspaces/${ws}/objects/company/records`, "POST", { name: "Denied key write" }, key.token, true),
    { params: Promise.resolve({ id: ws, objectKey: "company" }) });
  expect(keyWrite.status).toBe(403);
  const foreign = await core.createWorkspace("Other synthetic tenant", undefined,
    { externalId: "test:foreign-demo-owner", displayName: "Other synthetic owner" });
  await core.installModule(foreign.id, "runory.company");
  const secret = await core.createRecord(foreign.id, "company", { name: "Other tenant record" });
  expect((await read("company", viewer.sessionToken, foreign.id)).status).toBe(403);
  expect((await read("company", key.token, foreign.id, true)).status).toBe(401);
  const wrongTenant = await detail.GET(req(`/api/workspaces/${ws}/objects/company/records/${secret.id}`),
    { params: Promise.resolve({ id: ws, objectKey: "company", recordId: secret.id }) });
  expect(wrongTenant.status).toBe(404);

  // Removing the explicit group removes team reads immediately; a tenant
  // Viewer role alone continues to grant no business records.
  const group = (await core.getPackPermissionGroups(ws, "demo-review-pack"))[0];
  await core.removePackPermissionAssignment(ws, group.id, viewer.principal.userId);
  expect((await read("company")).json.data).toEqual([]);
  expect(await core.hasOperationalTeamAccess(ws, scope)).toBe(false);
}, 120_000);
