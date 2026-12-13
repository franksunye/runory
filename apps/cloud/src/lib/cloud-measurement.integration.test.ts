import { afterAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  requestOtp, SESSION_COOKIE_NAME, TABLES, execute, configureDispatch, createRecord, updateRecord, triageWorkOrder,
  _clearAccessCache, _clearSessionCache,
} from "@runory/platform-core";
import { POST as verify } from "@/app/api/auth/verify-otp/route";
import { POST as workspace } from "@/app/api/workspaces/route";
import { POST as apply } from "@/app/api/workspaces/[id]/field-starter/route";
import { POST as command } from "@/app/api/workspaces/[id]/commands/[commandType]/route";
import { requireWorkspaceContext } from "@/lib/auth";
import { starterMilestone } from "./cloud-measurement-server";
import { MILESTONE_HEADER, CLOUD_HOST } from "./cloud-measurement";

vi.mock("server-only", () => ({}));
const directory = mkdtempSync(join(tmpdir(), "runory-cloud-measurement-"));
afterAll(() => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearAccessCache();
  _clearSessionCache();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

// In-process route calls and synthetic local OTP challenges only. No user,
// mail provider, Google client, production database or network is involved.
it("measures one consented owner journey without double-counting login, reapply, command replay, a second job or demo data", async () => {
  vi.stubEnv("LIBSQL_URL", "file:" + join(directory, "fixture.db"));
  for (const key of ["LIBSQL_AUTH_TOKEN", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "PLATFORM_ADMIN_EMAILS",
    "RUNORY_DEMO_ENABLED", "PLATFORM_DEV_BOOTSTRAP", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS",
    "RUNORY_ISOLATED_VERIFICATION", "PLATFORM_DEPLOYMENT_MODE", "RUNORY_SELF_HOST_CANDIDATE", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY",
    "RESEND_API_KEY", "PLATFORM_MAIL_PROVIDER_URL", "RUNORY_MAIL_PROVIDER_URL"]) vi.stubEnv(key, undefined);
  let cookie = "";
  const req = (path: string, body: object, key?: string) => new NextRequest("https://" + CLOUD_HOST + "/api/" + path, {
    method: "POST", body: JSON.stringify(body),
    headers: { cookie, "Content-Type": "application/json", [MILESTONE_HEADER]: "request", ...(key ? { "Idempotency-Key": key } : {}) },
  });
  const email = "owner@fixture.tenant";
  for (const event of ["sign_up", "login"]) {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    const { devCode } = await requestOtp(email, "127.0.0.1", { devMode: true });
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    const signIn = await verify(req("auth/verify-otp", { email, code: devCode }));
    expect(signIn.headers.get(MILESTONE_HEADER)).toBe(event);
    cookie = SESSION_COOKIE_NAME + "=" + signIn.cookies.get(SESSION_COOKIE_NAME)!.value;
  }
  const created = await workspace(req("workspaces", { name: "Owner", templateId: "small-business-field-service" }));
  expect(created.headers.get(MILESTONE_HEADER)).toBe("workspace_created");
  const { id } = (await created.json()).data;
  const starterPath = "workspaces/" + id + "/field-starter";
  const applyStarter = () => apply(req(starterPath, { id: "small-business-field-service", version: "1.0.0" }), { params: Promise.resolve({ id }) });
  expect((await applyStarter()).headers.get(MILESTONE_HEADER)).toBe("template_installed");
  expect((await applyStarter()).headers.get(MILESTONE_HEADER)).toBeNull();
  const { ctx } = await requireWorkspaceContext(req(starterPath, {}), id);
  const actor = { type: "user" as const, id: ctx.principal!.userId };
  const { aggregate: { id: technicianId } } = await configureDispatch(id, actor, "link");
  const company = await createRecord(id, "company", { name: "Synthetic" });
  const site = await createRecord(id, "service_site", { name: "Test", address: "Synthetic", company_id: company.id });
  const order = await createRecord(id, "work_order", { title: "Repair", company_id: company.id, service_site_id: site.id });
  await triageWorkOrder(id, order.id, actor, 1);
  const commandType = "work_order.create_visit";
  const dispatch = (key: string, expectedVersion: number, day: string) =>
    command(req("workspaces/" + id + "/commands/" + commandType, {
      aggregateId: order.id, expectedVersion, technicianId,
      scheduledStart: day + "T09:00:00Z", scheduledEnd: day + "T10:00:00Z",
    }, key), { params: Promise.resolve({ id, commandType }) });
  const first = await dispatch("first", 2, "2030-04-01");
  expect(first.status).toBe(200);
  expect(first.headers.get(MILESTONE_HEADER)).toBe("first_visit_scheduled");
  const payload = (await first.json()).data;
  const retry = await dispatch("first", 2, "2030-04-01");
  expect((await retry.json()).data).toEqual(payload);
  expect(retry.headers.get(MILESTONE_HEADER)).toBeNull();
  const next = await dispatch("second", 3, "2030-04-02");
  expect(next.status).toBe(200);
  expect(next.headers.get(MILESTONE_HEADER)).toBeNull();

  const receipt = { event: "first_visit_scheduled" as const, eventId: payload.eventIds[0] };
  const response = new Response();
  await starterMilestone(req(starterPath, {}), response, { ...ctx, workspaceId: "another" }, receipt);
  expect(response.headers.get(MILESTONE_HEADER)).toBeNull();
  await starterMilestone(req(starterPath, {}), response, { ...ctx, principal: { ...ctx.principal!, authMethod: "api_key" } }, receipt);
  expect(response.headers.get(MILESTONE_HEADER)).toBeNull();
  for (const source of [" test ", "\tDeMO\n", " SYNTHETIC", "sample\u3000"]) {
    await updateRecord(id, "work_order", order.id, { source });
    await starterMilestone(req(starterPath, {}), response, ctx, receipt);
    expect(response.headers.get(MILESTONE_HEADER), source).toBeNull();
  }
  await updateRecord(id, "work_order", order.id, { source: "manual" });
  const control = new Response();
  await starterMilestone(req(starterPath, {}), control, ctx, receipt);
  expect(control.headers.get(MILESTONE_HEADER)).toBe("first_visit_scheduled");
  await execute(`UPDATE ${TABLES.packInstallations} SET demo_data_status='loaded' WHERE workspace_id=?`, [id]);
  await starterMilestone(req(starterPath, {}), response, ctx, receipt);
  expect(response.headers.get(MILESTONE_HEADER)).toBeNull();
}, 60_000);
