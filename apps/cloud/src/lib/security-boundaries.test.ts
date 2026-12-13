import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  db, createWorkspace, createApiKey, revokeApiKey, queryOne, execute, now, genId,
  TABLES, SESSION_COOKIE_NAME, createCustomView, installPack, _clearAccessCache,
  getFields, syncPackPermissionGroups,
  businessTable, createRecord, createVisit, triageWorkOrder, assignBusinessRole, removeBusinessRoleAssignment,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "./auth";
import { PATCH as patchWorkspace, GET as getWorkspaceRoute } from "@/app/api/workspaces/[id]/route";
import { GET as getDetail, PUT as putDetail, PATCH as patchDetail, DELETE as deleteDetail } from "@/app/api/workspaces/[id]/objects/[objectKey]/records/[recordId]/route";
import { GET as listRecordsRoute, POST as createRecordRoute } from "@/app/api/workspaces/[id]/objects/[objectKey]/records/route";
import { POST as commandRoute } from "@/app/api/workspaces/[id]/commands/[commandType]/route";
import { GET as quoteOptions } from "@/app/api/workspaces/[id]/quotes/customer-options/route";
import { POST as createViewRoute } from "@/app/api/workspaces/[id]/views/route";
import { POST as readWidgetBatch } from "@/app/api/workspaces/[id]/widgets/batch/route";
import { POST as submitFormRoute } from "@/app/api/workspaces/[id]/forms/submissions/route";
import { POST as completeWorkItemRoute } from "@/app/api/workspaces/[id]/work-items/[workItemId]/complete/route";
import { GET as getUploadPolicy, POST as uploadFile } from "@/app/api/workspaces/[id]/uploads/route";
import { POST as createKeyRoute } from "@/app/api/workspaces/[id]/api-keys/route";
import { PATCH as updateMemberRoute } from "@/app/api/workspaces/[id]/access/members/[userId]/route";
import { GET as healthRoute } from "@/app/api/workspaces/[id]/health/route";
import { GET as provisioningRoute } from "@/app/api/workspaces/[id]/provisioning-summary/route";
import { GET as configDiffRoute } from "@/app/api/workspaces/[id]/config-diff/route";
import { GET as diagnosticsRoute } from "@/app/api/workspaces/[id]/diagnostics/route";
import { GET as listWorkspacesRoute } from "@/app/api/workspaces/route";
import { GET as capabilitiesRoute } from "@/app/api/workspaces/[id]/capabilities/route";
import { GET as recordCommandsRoute } from "@/app/api/workspaces/[id]/objects/[objectKey]/records/[recordId]/commands/route";
import { POST as stripeConnectWebhook } from "@/app/api/integrations/stripe/connect-webhook/route";
import { middleware } from "@/middleware";

// Next.js replaces this build-time server/client boundary marker. Node tests
// need only omit the marker; route authentication and database logic stay real.
vi.mock("server-only", () => ({}));

// Full route/service/database behavior with synthetic identities. No credentials
// or providers are contacted; the DB lives in a unique temporary directory.
const testDir = mkdtempSync(join(tmpdir(), "runory-security-boundaries-"));
const envKeys = ["LIBSQL_URL", "LIBSQL_AUTH_TOKEN", "PLATFORM_DEV_BOOTSTRAP", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS", "PLATFORM_TRUST_PROXY_VERIFIED", "STRIPE_CONNECT_WEBHOOK_SECRET", "RUNORY_ATTACHMENT_STORAGE", "RUNORY_LOCAL_UPLOADS_DIR", "VERCEL"] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
process.env.LIBSQL_URL = `file:${join(testDir, "test.db")}`;
process.env.LIBSQL_AUTH_TOKEN = "";
process.env.RUNORY_ATTACHMENT_STORAGE = "local";
process.env.RUNORY_LOCAL_UPLOADS_DIR = join(testDir, "uploads");
delete process.env.VERCEL;
process.env.PLATFORM_DEV_BOOTSTRAP = "false";
process.env.PLATFORM_TRUST_IDENTITY_HEADERS = "false";
process.env.RUNORY_TRUST_IDENTITY_HEADERS = "false";
process.env.PLATFORM_TRUST_PROXY_VERIFIED = "false";

let workspaceId: string;
let secondWorkspaceId: string;
let outsiderWorkspaceId: string;
let ownerId: string;
let ownerCookie: string;
let outsiderCookie: string;
let readToken: string;
let writeToken: string;
let extensionToken: string;
let fullToken: string;

function params(id: string) { return { params: Promise.resolve({ id }) }; }
function request(path: string, headers: Record<string, string> = {}, method = "GET", body?: unknown) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { host: "localhost:3000", "x-requested-with": "XMLHttpRequest", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function sessionCookie(userId: string) {
  const token = randomBytes(32).toString("hex");
  const ts = now();
  await execute(
    `INSERT INTO ${TABLES.sessions} (id,user_id,token_hash,status,created_at,last_used_at,expires_at)
     VALUES (?,?,?,'active',?,?,?)`,
    [genId("session"), userId, createHash("sha256").update(token).digest("hex"), ts, ts, new Date(Date.now() + 3600000).toISOString()],
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

beforeAll(async () => {
  mkdirSync(testDir, { recursive: true });
  const owner = { externalId: genId("owner"), email: "owner@security.test", displayName: "Owner" };
  const outsider = { externalId: genId("outsider"), email: "outsider@security.test", displayName: "Outsider" };
  workspaceId = (await createWorkspace("Private configuration", undefined, owner)).id;
  secondWorkspaceId = (await createWorkspace("Same owner second workspace", undefined, owner)).id;
  outsiderWorkspaceId = (await createWorkspace("Other tenant", undefined, outsider)).id;
  ownerId = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [owner.externalId]))!.id;
  const outsiderId = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [outsider.externalId]))!.id;
  ownerCookie = await sessionCookie(ownerId);
  outsiderCookie = await sessionCookie(outsiderId);
  await installPack(workspaceId, "crm-lite-pack");
  await createCustomView(workspaceId, "contact", "Private tenant view", {});
  readToken = (await createApiKey(workspaceId, ownerId, { name: "Read", scopes: ["workspace:read"] })).token;
  writeToken = (await createApiKey(workspaceId, ownerId, { name: "Write", scopes: ["records:write"] })).token;
  extensionToken = (await createApiKey(workspaceId, ownerId, { name: "Extensions", scopes: ["extensions:manage"] })).token;
  fullToken = (await createApiKey(workspaceId, ownerId, { name: "All supported scopes", scopes: ["workspace:read", "records:write", "extensions:manage"] })).token;
}, 30000);

afterAll(() => {
  db.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearAccessCache();
  for (const key of envKeys) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  rmSync(testDir, { recursive: true, force: true });
});

it("tracks workspace role changes on detail controls and rejects viewer writes even for an organization owner", async () => {
  const actor = { externalId: genId("detail"), email: "detail@security.test", displayName: "Detail" };
  const id = (await createWorkspace("Detail roles", undefined, actor)).id;
  const user = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [actor.externalId]))!;
  const headers = { cookie: await sessionCookie(user.id) };
  const manager = genId("mgr");
  await execute(`INSERT INTO ${TABLES.organizationMemberships} (id, organization_id, user_id, role, status, created_at, updated_at)
    SELECT ?, organization_id, ?, 'admin', 'active', ?, ? FROM ${TABLES.workspaceTenants} WHERE workspace_id = ?`,
    [manager, ownerId, now(), now(), id]);
  _clearAccessCache();
  const path = "/api/workspaces/" + id;
  const read = async () => (await (await getWorkspaceRoute(request(path,headers),params(id))).json()).data;
  expect((await read()).canWriteWorkspaceRecords).toBe(true);
  for (const role of ["viewer","member","viewer"]) {
    const changed = await updateMemberRoute(
      request(path + "/access/members/" + user.id, { cookie: ownerCookie }, "PATCH", { workspaceRole: role }),
      { params: Promise.resolve({ id, userId: user.id }) },
    );
    expect(changed.status).toBe(200);
    expect((await read()).canWriteWorkspaceRecords).toBe(role === "member");
  }
  await execute(`DELETE FROM ${TABLES.organizationMemberships} WHERE id=?`, [manager]);
  _clearAccessCache();
  for (const [method, handler] of [["PUT",putDetail],["PATCH",patchDetail],["DELETE",deleteDetail]] as const) {
    const response = await handler(request(path + "/objects/company/records/item",headers,method,{name:"Blocked"}),
      {params:Promise.resolve({id,objectKey:"company",recordId:"item"})});
    expect(response.status).toBe(403);
  }
});

describe("API key scope ceiling", () => {
  it("permits read but rejects record, configuration and workspace writes with a read key", async () => {
    const headers = { authorization: `Bearer ${readToken}` };
    expect((await getWorkspaceRoute(request(`/api/workspaces/${workspaceId}`, headers), params(workspaceId))).status).toBe(200);
    expect((await quoteOptions(request(`/api/workspaces/${workspaceId}/quotes/customer-options?target=contact&filter.primary_company_id=one`, headers), params(workspaceId))).status).toBe(403);
    expect((await patchWorkspace(request(`/api/workspaces/${workspaceId}`, headers, "PATCH", { name: "Forbidden" }), params(workspaceId))).status).toBe(403);
    expect((await createRecordRoute(request(`/api/workspaces/${workspaceId}/objects/company/records`, headers, "POST", { name: "Forbidden" }), { params: Promise.resolve({ id: workspaceId, objectKey: "company" }) })).status).toBe(403);
    expect((await createViewRoute(request(`/api/workspaces/${workspaceId}/views`, headers, "POST", { objectKey: "contact", label: "Forbidden", config: {} }), params(workspaceId))).status).toBe(403);
    expect((await queryOne<{ name: string }>(`SELECT name FROM ${TABLES.workspaces} WHERE id=?`, [workspaceId]))?.name).toBe("Private configuration");
  });

  it("allows the correctly scoped business/configuration writes without making the scopes interchangeable", async () => {
    const path = `/api/workspaces/${workspaceId}/objects/company/records`;
    const recordParams = { params: Promise.resolve({ id: workspaceId, objectKey: "company" }) };
    expect((await createRecordRoute(request(path, { authorization: `Bearer ${writeToken}` }, "POST", { name: "Authorized company" }), recordParams)).status).toBe(201);
    expect((await createRecordRoute(request(path, { authorization: `Bearer ${extensionToken}` }, "POST", { name: "Forbidden" }), recordParams)).status).toBe(403);
    const viewPath = `/api/workspaces/${workspaceId}/views`;
    const view = { objectKey: "contact", label: "Authorized view", config: {} };
    expect((await createViewRoute(request(viewPath, { authorization: `Bearer ${extensionToken}` }, "POST", view), params(workspaceId))).status).toBe(201);
    expect((await createViewRoute(request(viewPath, { authorization: `Bearer ${writeToken}` }, "POST", view), params(workspaceId))).status).toBe(403);
  });

  it("never lets a key exceed its creator's current Workspace role", async () => {
    const actor = { externalId: genId("demoted"), email: "demoted@security.test", displayName: "Demoted creator" };
    const limitedWorkspaceId = (await createWorkspace("Role ceiling", undefined, actor)).id;
    const creator = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [actor.externalId]))!;
    const key = await createApiKey(limitedWorkspaceId, creator.id, { name: "Before demotion", scopes: ["workspace:read", "records:write"] });
    await execute(`UPDATE ${TABLES.workspaceMemberships} SET role='viewer' WHERE workspace_id=? AND user_id=?`, [limitedWorkspaceId, creator.id]);
    await execute(`UPDATE ${TABLES.organizationMemberships} SET role='member' WHERE user_id=?`, [creator.id]);
    _clearAccessCache();
    const headers = { authorization: `Bearer ${key.token}` };
    expect((await getWorkspaceRoute(request(`/api/workspaces/${limitedWorkspaceId}`, headers), params(limitedWorkspaceId))).status).toBe(200);
    expect((await createRecordRoute(request(`/api/workspaces/${limitedWorkspaceId}/objects/company/records`, headers, "POST", { name: "Forbidden" }), { params: Promise.resolve({ id: limitedWorkspaceId, objectKey: "company" }) })).status).toBe(403);
  });

  it("allows only the exact read-only widget batch POST with workspace:read", async () => {
    const path = `/api/workspaces/${workspaceId}/widgets/batch`;
    const body = { items: [{ moduleId: "runory.contact", widgetKey: "contact_total_metric", instance: "default", zone: "metrics" }] };
    const headers = { authorization: `Bearer ${readToken}` };
    const response = await readWidgetBatch(request(path, headers, "POST", body), params(workspaceId));
    expect(response.status).toBe(200);
    expect((await response.json()).data.results).toMatchObject([{ key: "runory.contact:contact_total_metric:default", ok: true, data: { count: 0 } }]);
    expect((await readWidgetBatch(request(path, { authorization: `Bearer ${writeToken}` }, "POST", body), params(workspaceId))).status).toBe(403);
    await expect(requireWorkspaceContext(request(`${path}/other`, headers, "POST", body), workspaceId)).rejects.toMatchObject({ name: "AuthorizationError" });
    await expect(requireWorkspaceContext(request(path, headers, "PATCH", body), workspaceId)).rejects.toMatchObject({ name: "AuthorizationError" });
  });

  it("keeps API key scopes and generic permission gates while the assigned technician's session can complete", async () => {
    await installPack(workspaceId, "fsm-pack", { includeDemoData: true });
    const technician = (await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:technician'`,
    ))!;
    const technicianRecord = (await queryOne<{ id: string }>(
      `SELECT id FROM ${businessTable("technician")} WHERE workspace_id = ? AND user_id = ?`,
      [workspaceId, technician.id],
    ))!;
    const order = await createRecord(workspaceId, "work_order", {
      title: "Synthetic key-scoped visit", status: "new", priority: "medium", source: "manual",
    });
    const dispatchActor = { type: "user" as const, id: ownerId };
    await triageWorkOrder(workspaceId, order.id, dispatchActor, 1, { priority: "medium" });
    await createVisit(workspaceId, order.id, dispatchActor, 2, {
      title: "Synthetic assigned deliverable", technicianId: technicianRecord.id,
      scheduledStart: "2095-03-01T09:00:00Z", scheduledEnd: "2095-03-01T10:00:00Z",
    });
    const item = (await queryOne<{
      id: string; subject_id: string; binding_id: string; form_definition_id: string; form_version_id: string;
    }>(
      `SELECT item.id, item.subject_id, requirement.binding_id,
              requirement.form_definition_id, requirement.form_version_id
       FROM ${TABLES.workItems} item
       JOIN ${TABLES.visitExecutionRequirements} requirement
         ON requirement.workspace_id = item.workspace_id AND requirement.id = item.step_id
       JOIN ${businessTable("service_visit")} visit
         ON visit.workspace_id = item.workspace_id AND visit.id = item.subject_id
       WHERE item.workspace_id = ? AND visit.work_order_id = ?`,
      [workspaceId, order.id],
    ))!;
    const technicianCookie = await sessionCookie(technician.id);
    const workspace = (await queryOne<{ slug: string }>(
      `SELECT slug FROM ${TABLES.workspaces} WHERE id = ?`, [workspaceId],
    ))!;
    // The mobile form route uses the Workspace slug, while API callers may use
    // its ID. Both must provide the same usable, private upload policy for an
    // ordinary technician session before the Attach File button can enable.
    for (const reference of [workspaceId, workspace.slug]) {
      const policyResponse = await getUploadPolicy(request(`/api/workspaces/${reference}/uploads`, {
        cookie: technicianCookie,
      }), params(reference));
      expect(policyResponse.status).toBe(200);
      expect(policyResponse.headers.get("cache-control")).toBe("private, no-store");
      const policy = await policyResponse.json();
      expect(policy.success).toBe(true);
      expect(Number.isFinite(policy.data.maxFileSizeBytes)).toBe(true);
      expect(policy.data.maxFileSizeBytes).toBeGreaterThan(0);
      expect(policy.data.allowedContentTypes).toEqual(expect.arrayContaining(["image/png"]));
    }
    // Keys can only be issued by an administrator. Exercise existing keys
    // after that creator is demoted to the ordinary installed technician role.
    await execute(`UPDATE ${TABLES.workspaceMemberships} SET role = 'admin' WHERE workspace_id = ? AND user_id = ?`, [workspaceId, technician.id]);
    _clearAccessCache();
    const [technicianRead, technicianWrite] = await (async () => {
      try {
        return [
          await createApiKey(workspaceId, technician.id, { name: "Technician read", scopes: ["workspace:read"] }),
          await createApiKey(workspaceId, technician.id, { name: "Technician write", scopes: ["records:write"] }),
        ] as const;
      } finally {
        await execute(`UPDATE ${TABLES.workspaceMemberships} SET role = 'member' WHERE workspace_id = ? AND user_id = ?`, [workspaceId, technician.id]);
        _clearAccessCache();
      }
    })();
    const photos: string[] = [];
    for (const size of [192, 512]) {
      const form = new FormData();
      form.set("workItemId", item.id);
      const bytes = readFileSync(new URL(`../../public/m/icons/icon-${size}.png`, import.meta.url));
      form.set("file", new Blob([bytes], { type: "image/png" }), `fixture-${size}.png`);
      const uploaded = await uploadFile(new NextRequest(`http://localhost:3000/api/workspaces/${workspaceId}/uploads`, {
        method: "POST", body: form,
        headers: { host: "localhost:3000", "x-requested-with": "XMLHttpRequest", cookie: technicianCookie },
      }), params(workspaceId));
      expect(uploaded.status).toBe(201);
      photos.push((await uploaded.json()).data.attachmentId);
    }
    expect(new Set(photos).size).toBe(2);
    const submission = await submitFormRoute(request(`/api/workspaces/${workspaceId}/forms/submissions`, {
      authorization: `Bearer ${technicianWrite.token}`,
    }, "POST", {
      formDefinitionId: item.form_definition_id, formVersionId: item.form_version_id,
      bindingId: item.binding_id, workItemId: item.id,
      subjectType: "service_visit", subjectId: item.subject_id,
      answers: {
        work_performed: "Synthetic key permission regression", system_status_after_service: "operational",
        "cl-pre-service": { "cl-1": "pass", "cl-2": "pass", "cl-3": "pass", "cl-4": "pass" },
        "evi-photos": { attachments: photos },
        "sig-customer": { acknowledged: true, signedBy: "Synthetic customer" },
      },
    }), params(workspaceId));
    expect(submission.status).toBe(201);
    expect((await submission.json()).success).toBe(true);
    const path = `/api/workspaces/${workspaceId}/work-items/${item.id}/complete`;
    const itemParams = { params: Promise.resolve({ id: workspaceId, workItemId: item.id }) };
    const denied = await completeWorkItemRoute(request(path, {
      authorization: `Bearer ${technicianRead.token}`,
    }, "POST", { expectedVersion: 1 }), itemParams);
    expect(denied.status).toBe(403);
    expect(await queryOne(`SELECT status, version FROM ${TABLES.workItems} WHERE id = ?`, [item.id]))
      .toMatchObject({ status: "ready", version: 1 });
    const keyWithoutWorkflowAuthority = await completeWorkItemRoute(request(path, {
      authorization: `Bearer ${technicianWrite.token}`,
    }, "POST", { expectedVersion: 1 }), itemParams);
    expect(keyWithoutWorkflowAuthority.status).toBe(403);
    expect(await queryOne(`SELECT status, version FROM ${TABLES.workItems} WHERE id = ?`, [item.id]))
      .toMatchObject({ status: "ready", version: 1 });
    const completed = await completeWorkItemRoute(request(path, {
      cookie: technicianCookie,
    }, "POST", { expectedVersion: 1 }), itemParams);
    expect(completed.status).toBe(200);
    expect((await completed.json()).data.aggregate).toMatchObject({ id: item.id, status: "completed", version: 2 });
  });

  it("does not allow even a full-scope key to mint credentials or change membership", async () => {
    const headers = { authorization: `Bearer ${fullToken}` };
    expect((await createKeyRoute(request(`/api/workspaces/${workspaceId}/api-keys`, headers, "POST", { name: "Escalation", scopes: ["records:write"] }), params(workspaceId))).status).toBe(403);
    expect((await updateMemberRoute(request(`/api/workspaces/${workspaceId}/access/members/${ownerId}`, headers, "PATCH", { workspaceRole: "admin" }), { params: Promise.resolve({ id: workspaceId, userId: ownerId }) })).status).toBe(403);
  });

  it("preserves ordinary owner-session administration", async () => {
    const r = await patchWorkspace(request(`/api/workspaces/${workspaceId}`, { cookie: ownerCookie }, "PATCH", { name: "Session administration works" }), params(workspaceId));
    expect(r.status).toBe(200);
  });

  it("fails closed for invalid/revoked keys even if an owner session is also present", async () => {
    const key = await createApiKey(workspaceId, ownerId, { name: "Revoke", scopes: ["workspace:read"] });
    await revokeApiKey(key.id, workspaceId, ownerId);
    for (const token of [key.token, "rk_invalid"]) {
      await expect(requireWorkspaceContext(request(`/api/workspaces/${workspaceId}`, { authorization: `Bearer ${token}`, cookie: ownerCookie }), workspaceId)).rejects.toMatchObject({ name: "AuthenticationError" });
    }
  });

  it("MCP workspace discovery returns only the key's bound workspace", async () => {
    const response = await listWorkspacesRoute(request("/api/workspaces", { authorization: `Bearer ${readToken}` }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.workspaces.map((entry: { workspaceId: string }) => entry.workspaceId)).toEqual([workspaceId]);
    expect(body.data.workspaces.some((entry: { workspaceId: string }) => entry.workspaceId === secondWorkspaceId)).toBe(false);
    expect((await getWorkspaceRoute(request(`/api/workspaces/${secondWorkspaceId}`, { authorization: `Bearer ${readToken}` }), params(secondWorkspaceId))).status).toBe(401);
  });

  it("keeps key discovery consistent with inherited Organization-admin access", async () => {
    const key = await createApiKey(secondWorkspaceId, ownerId, { name: "Inherited admin", scopes: ["workspace:read"] });
    await execute(`DELETE FROM ${TABLES.workspaceMemberships} WHERE workspace_id=? AND user_id=?`, [secondWorkspaceId, ownerId]);
    _clearAccessCache();
    const headers = { authorization: `Bearer ${key.token}` };
    expect((await getWorkspaceRoute(request(`/api/workspaces/${secondWorkspaceId}`, headers), params(secondWorkspaceId))).status).toBe(200);
    const response = await listWorkspacesRoute(request("/api/workspaces", headers));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.workspaces).toMatchObject([{ workspaceId: secondWorkspaceId, workspaceRole: null, effectiveRole: "admin" }]);
  });
});

describe("Agent capability discovery with real authorization and installed assets", () => {
  let discoveryWorkspaceId: string;
  let discoveryOwnerId: string;
  let discoveryReadToken: string;
  let discoveryWriteToken: string;
  let discoveryFullToken: string;
  let discoveryOrderId: string;

  beforeAll(async () => {
    const actor = { externalId: genId("discovery-owner"), email: "discovery@security.test", displayName: "Discovery owner" };
    discoveryWorkspaceId = (await createWorkspace("Capability discovery fixture", undefined, actor)).id;
    discoveryOwnerId = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [actor.externalId]))!.id;
    await installPack(discoveryWorkspaceId, "fsm-pack");
    discoveryReadToken = (await createApiKey(discoveryWorkspaceId, discoveryOwnerId, { name: "Discovery read", scopes: ["workspace:read"] })).token;
    discoveryWriteToken = (await createApiKey(discoveryWorkspaceId, discoveryOwnerId, { name: "Discovery write", scopes: ["records:write"] })).token;
    discoveryFullToken = (await createApiKey(discoveryWorkspaceId, discoveryOwnerId, { name: "Discovery read and write", scopes: ["workspace:read", "records:write"] })).token;
    discoveryOrderId = (await createRecord(discoveryWorkspaceId, "work_order", { title: "Synthetic repair discovery" })).id as string;
  });

  it("reads persisted FSM versions with a read key but denies missing scope, outsiders and other workspaces", async () => {
    const path = `/api/workspaces/${discoveryWorkspaceId}/capabilities`;
    const allowed = await capabilitiesRoute(request(path, { authorization: `Bearer ${discoveryReadToken}` }), params(discoveryWorkspaceId));
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.data.modules).toEqual(expect.arrayContaining([expect.objectContaining({ moduleId: "runory.work-order", status: "installed" })]));
    expect(body.data.commands).toEqual(expect.arrayContaining([expect.objectContaining({
      source: expect.objectContaining({ id: "runory.work-order" }),
      contract: expect.objectContaining({ key: "work_order.triage", requiresExpectedVersion: true }),
      authorizationPrerequisites: expect.objectContaining({ actorTypeAllowed: true, credentialAllowsWrite: false }),
    })]));
    for (const [headers, status] of [
      [{}, 401],
      [{ authorization: `Bearer ${discoveryWriteToken}` }, 403],
      [{ authorization: `Bearer ${readToken}` }, 401],
      [{ cookie: outsiderCookie }, 403],
    ] as const) {
      const denied = await capabilitiesRoute(request(path, headers), params(discoveryWorkspaceId));
      expect(denied.status).toBe(status);
      expect((await denied.json()).data).toBeUndefined();
    }
  });

  it("uses the real contract resolver without advertising command writes to a read-only key", async () => {
    const path = `/api/workspaces/${discoveryWorkspaceId}/objects/work_order/records/${discoveryOrderId}/commands`;
    const routeParams = { params: Promise.resolve({ id: discoveryWorkspaceId, objectKey: "work_order", recordId: discoveryOrderId }) };
    const readOnly = await recordCommandsRoute(request(path, { authorization: `Bearer ${discoveryReadToken}` }), routeParams);
    expect(readOnly.status).toBe(200);
    expect((await readOnly.json()).data.commands).toEqual([]);
    const writer = await recordCommandsRoute(request(path, { authorization: `Bearer ${discoveryFullToken}` }), routeParams);
    expect(writer.status).toBe(200);
    expect((await writer.json()).data.commands).toEqual(expect.arrayContaining([expect.objectContaining({ key: "work_order.triage" })]));
  });

  it("rejects a revoked discovery credential even when another authenticated session is present", async () => {
    const key = await createApiKey(discoveryWorkspaceId, discoveryOwnerId, { name: "Revoked discovery", scopes: ["workspace:read"] });
    await revokeApiKey(key.id, discoveryWorkspaceId, discoveryOwnerId);
    const response = await capabilitiesRoute(request(`/api/workspaces/${discoveryWorkspaceId}/capabilities`, {
      authorization: `Bearer ${key.token}`, cookie: ownerCookie,
    }), params(discoveryWorkspaceId));
    expect(response.status).toBe(401);
    expect((await response.json()).data).toBeUndefined();
  });
});

describe("Workspace diagnostic tenant authorization", () => {
  for (const [name, handler] of [["health", healthRoute], ["provisioning-summary", provisioningRoute], ["config-diff", configDiffRoute], ["diagnostics", diagnosticsRoute]] as const) {
    it(`${name} rejects a signed-in outsider and permits an administrator`, async () => {
      const path = `/api/workspaces/${workspaceId}/${name}`;
      expect((await handler(request(path), params(workspaceId))).status).toBe(401);
      expect((await handler(request(path, { cookie: outsiderCookie }), params(workspaceId))).status).toBe(403);
      const allowed = await handler(request(path, { cookie: ownerCookie }), params(workspaceId));
      expect(allowed.status).toBe(200);
      expect((await allowed.json()).success).toBe(true);
    });
  }

  it("requires separate access to a caller-supplied baseline", async () => {
    const denied = await configDiffRoute(request(`/api/workspaces/${outsiderWorkspaceId}/config-diff?baseline=${workspaceId}`, { cookie: outsiderCookie }), params(outsiderWorkspaceId));
    expect(denied.status).toBe(403);
    const allowed = await configDiffRoute(request(`/api/workspaces/${secondWorkspaceId}/config-diff?baseline=${workspaceId}`, { cookie: ownerCookie }), params(secondWorkspaceId));
    expect(allowed.status).toBe(200);
  });

  it("rejects path traversal in the reference solution name", async () => {
    const response = await configDiffRoute(request(`/api/workspaces/${workspaceId}/config-diff?reference=../../private`, { cookie: ownerCookie }), params(workspaceId));
    expect(response.status).toBe(400);
  });
});

describe("Stripe Connect transport/authentication boundary", () => {
  it("passes browser CSRF protection but still rejects an unsigned or invalidly signed callback", async () => {
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_synthetic_security_test";
    const cases: Record<string, string>[] = [{}, { "stripe-signature": "t=1,v1=invalid" }];
    for (const headers of cases) {
      const req = new NextRequest("http://localhost:3000/api/integrations/stripe/connect-webhook", { method: "POST", headers, body: "{}" });
      expect(middleware(req).headers.get("x-middleware-next")).toBe("1");
      expect((await stripeConnectWebhook(req)).status).toBe(400);
    }
  });
});

it("limits Sales Quote contacts and sites to options for the chosen customer", async () => {
  // A demo representative also holds a CRM role. This workspace deliberately has no CRM Pack.
  const id = (await createWorkspace("Two Pack sales", undefined, {
    externalId: genId("sales_owner"), displayName: "Sales owner",
  })).id;
  await installPack(id, "fsm-pack");
  await installPack(id, "sales-quote-pack");
  await execute(`INSERT INTO ${TABLES.workspaceMemberships}
    (id, workspace_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, ?, 'member', 'active', ?, ?)`,
    [genId("member"), id, ownerId, now(), now()]);
  await assignBusinessRole(id, "sales_representative", ownerId, "system");
  const company = await createRecord(id, "company", { name: "Park" });
  const contact = await createRecord(id, "contact", {
    name: "Jordan", primary_company_id: company.id, email: "private@contact.test", notes: "Internal",
  });
  const site = await createRecord(id, "service_site", {
    name: "Shop", company_id: company.id, primary_contact_id: contact.id, address: "Private address", access_notes: "Private",
  });
  const path = `/api/workspaces/${id}`;
  const headers = { cookie: ownerCookie };
  const list = async (objectKey: string, filters = "") => {
    const res = await listRecordsRoute(request(`${path}/objects/${objectKey}/records?${filters}`, headers), {
      params: Promise.resolve({ id, objectKey }),
    });
    expect(res.status).toBe(200);
    return (await res.json()).data;
  };
  expect(await list("company")).toMatchObject([{ id: company.id }]);
  expect(await list("contact", `filter.primary_company_id=${company.id}`)).toEqual([]);
  expect(await list("service_site", `filter.company_id=${company.id}`)).toEqual([]);
  const fields = await getFields(id, "quote");
  expect(fields.find(f => f.fieldKey === "contact_id")?.validation?.lookupFilters)
    .toContainEqual({ field: "company_id", targetField: "primary_company_id" });
  expect(fields.find(f => f.fieldKey === "service_site_id")?.validation?.lookupFilters)
    .toContainEqual({ field: "company_id", targetField: "company_id" });

  const other = await createRecord(id, "company", { name: "Bank" });
  const alternate = await createRecord(id, "contact", { name: "Jo", primary_company_id: other.id });
  const foreign = await createRecord(workspaceId, "company", { name: "Foreign customer" });
  await createRecord(workspaceId, "contact", { name: "Jordan", primary_company_id: foreign.id });
  await createRecord(id, "service_site", {
    name: "Inactive", company_id: company.id, address: "Private address", status: "inactive",
  });
  const lookup = (query: string, auth = headers) =>
    quoteOptions(request(`${path}/quotes/customer-options?${query}`, auth), params(id));
  const options = async (query: string) => {
    const res = await lookup(query);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    return (await res.json()).data;
  };
  const contacts = (companyId: string) => `target=contact&filter.primary_company_id=${companyId}`;
  const sites = (companyId: string) => `target=service_site&filter.company_id=${companyId}`;
  expect(await options(`${contacts(company.id)}&search=jO`)).toEqual([{ id: contact.id, name: "Jordan" }]);
  expect(await options(sites(company.id))).toEqual([{ id: site.id, name: "Shop" }]);
  expect(await options(`${sites(company.id)}&filter.primary_contact_id=${contact.id}`)).toEqual([{ id: site.id, name: "Shop" }]);
  expect(await options(`${contacts(company.id)}&search=private`)).toEqual([]);
  expect(await options(`${sites(company.id)}&search=private`)).toEqual([]);
  expect(await options(contacts(other.id))).toEqual([{ id: alternate.id, name: "Jo" }]);
  expect(await options(`${sites(other.id)}&filter.primary_contact_id=${contact.id}`)).toEqual([]);
  expect(await options(`${sites(company.id)}&filter.primary_contact_id=${alternate.id}`)).toEqual([]);
  expect(await options(contacts(foreign.id))).toEqual([]);
  expect((await lookup("target=contact")).status).toBe(400);
  expect((await lookup(`target=company&filter.company_id=${company.id}`)).status).toBe(400);
  expect((await lookup(contacts(company.id), { cookie: outsiderCookie })).status).toBe(403);

  const customer = { company_id: company.id, contact_id: contact.id, service_site_id: site.id };
  const draft = await createRecordRoute(request(`${path}/objects/quote/records`, headers, "POST", {
    title: "Repair", currency: "USD", quote_number: "Q-Scope", ...customer,
  }), { params: Promise.resolve({ id, objectKey: "quote" }) });
  expect(draft.status).toBe(201);
  expect(await list("quote")).toMatchObject([{ status: "draft", ...customer }]);
  const recordId = (await draft.json()).data.id;
  const detailPath = `${path}/objects/quote/records/${recordId}`;
  const quoteParams = { params: Promise.resolve({ id, objectKey: "quote", recordId }) };
  const detail = await getDetail(request(detailPath, headers), quoteParams);
  expect((await detail.json()).data).toMatchObject({ ...customer, contact_id_display: "Jordan", service_site_id_display: "Shop" });
  expect((await putDetail(request(detailPath, headers, "PUT", { company_id: other.id }), quoteParams)).status).toBe(400);
  expect((await putDetail(request(detailPath, headers, "PUT", { contact_id: alternate.id }), quoteParams)).status).toBe(400);
  expect(await list("contact")).toEqual([]);
  expect(await list("service_site")).toEqual([]);
  for (const [objectKey, recordId] of [["contact", contact.id], ["service_site", site.id]]) {
    const detail = await getDetail(request(`${path}/objects/${objectKey}/records/${recordId}`, headers), {
      params: Promise.resolve({ id, objectKey, recordId }),
    });
    expect(detail.status).toBe(404);
  }
  await execute(`UPDATE ${businessTable("contact")} SET deleted_at=? WHERE id=? AND workspace_id=?`, [now(), contact.id, id]);
  expect(await options(contacts(company.id))).toEqual([]);
  expect(await options(`${sites(company.id)}&filter.primary_contact_id=${contact.id}`)).toEqual([]);

  await execute(`UPDATE ${businessTable("company")} SET deleted_at=? WHERE id=? AND workspace_id=?`, [now(), company.id, id]);
  expect(await options(sites(company.id))).toEqual([]);
  await removeBusinessRoleAssignment(id, "sales_representative", ownerId);
  await syncPackPermissionGroups(id, "test-policy", [{
    key: "reader", label: "Reader", permissions: ["quote.read"], businessRole: { key: "reader", label: "Reader" },
  }]);
  await assignBusinessRole(id, "reader", ownerId, "system");
  expect((await putDetail(request(detailPath, headers, "PUT", { title: "No access" }), quoteParams)).status).toBe(403);
  expect((await deleteDetail(request(detailPath, headers, "DELETE"), quoteParams)).status).toBe(403);
  expect((await lookup(contacts(other.id))).status).toBe(403);
  expect((await lookup(sites(company.id))).status).toBe(403);
});

it("reserves quote lifecycle, totals, decisions and conversion provenance for commands", async () => {
  const id = (await createWorkspace("Quote integrity", undefined, {
    externalId: (await queryOne<{external_id: string}>(`SELECT external_id FROM ${TABLES.users} WHERE id=?`, [ownerId]))!.external_id,
    displayName: "Owner",
  })).id;
  await installPack(id, "fsm-pack");
  await installPack(id, "sales-quote-pack");
  const write = (objectKey: string, data: Record<string, unknown>) => createRecordRoute(
    request(`/api/workspaces/${id}/objects/${objectKey}/records`, { cookie: ownerCookie }, "POST", data),
    { params: Promise.resolve({ id, objectKey }) },
  );
  const change = (objectKey: string, recordId: string, method: "PUT" | "PATCH" | "DELETE", data: Record<string, unknown>) =>
    ({ PUT: putDetail, PATCH: patchDetail, DELETE: deleteDetail })[method](
      request(`/api/workspaces/${id}/objects/${objectKey}/records/${recordId}`, { cookie: ownerCookie }, method, data),
      { params: Promise.resolve({ id, objectKey, recordId }) },
    );
  const form = { quote_number: "Q-Guard", title: "New AC", currency: "USD", status: "draft", version: "1",
    work_order_id: "", subtotal: "", tax_total: "", discount_total: "", grand_total: "" };
  for (const unsafe of [
    { status: "accepted" }, { status: "converted" }, { version: "2" }, { accepted_at: now() },
    { approved_at: now() }, { snapshot_hash: "fake" }, { aggregate_version: 10 }, { grand_total: 125 },
    { work_order_id: "unrelated" }, { previous_version_id: "other" }, { root_quote_id: "previous" },
  ]) {
    const res = await write("quote", { ...form, ...unsafe });
    expect(res.status, JSON.stringify(unsafe)).toBe(409);
    expect((await res.json()).error.code).toBe("GOVERNED_FIELD_REQUIRES_COMMAND");
  }
  for (const unsafe of [
    { source_type: "quote", source_id: "bad" }, { source_id: "bad" }, { source_snapshot_hash: "bad" },
    { status: "completed" }, { assigned_to: "bad" }, { scheduled_start: now() },
  ]) {
    expect((await write("work_order", { title: "Manual", ...unsafe })).status, JSON.stringify(unsafe)).toBe(409);
  }
  expect((await write("work_order", { title: "Manual", status: "new", assigned_to: "", scheduled_start: "", completed_at: "" })).status).toBe(201);

  const draft = await write("quote", form);
  expect(draft.status).toBe(201);
  const quoteId = (await draft.json()).data.id;
  expect((await change("quote", quoteId, "PATCH", { action: "restore" })).status).toBe(404);
  const update = await change("quote", quoteId, "PUT", { title: "Revised", version: 1, work_order_id: "" });
  expect(update.status).toBe(200);
  expect((await update.json()).data).toMatchObject({ title: "Revised", status: "draft", aggregate_version: 2 });
  for (const unsafe of [{ work_order_id: "other" }, { version: 2 }, { return_reason: "fake" }, { grand_total: 12 }]) {
    expect((await change("quote", quoteId, "PUT", unsafe)).status).toBe(409);
  }
  expect((await change("quote", quoteId, "DELETE", {})).status).toBe(200);
  expect((await change("quote", quoteId, "PATCH", { action: "restore" })).status).toBe(200);
  const accepted = await createRecord(id, "quote", { ...form, quote_number: "Q-Accepted", status: "accepted" });
  expect((await change("quote", accepted.id, "PUT", { company_id: "other" })).status).toBe(409);
  expect((await change("quote", accepted.id, "PUT", { title: "Changed" })).status).toBe(409);
  expect((await change("quote", accepted.id, "DELETE", {})).status).toBe(409);
  expect((await change("quote", accepted.id, "PATCH", { action: "restore" })).status).toBe(409);
  const converted = await createRecord(id, "work_order", { title: "Installed", source_type: "quote", source_id: accepted.id });
  expect((await change("work_order", converted.id, "PUT", { company_id: "other" })).status).toBe(409);
  expect((await change("work_order", converted.id, "DELETE", {})).status).toBe(409);
  expect((await change("work_order", converted.id, "PUT", {
    notes: "Check access", contact_id: "", service_site_id: "", assigned_to: "", scheduled_start: "", scheduled_end: "",
  })).status).toBe(200);

  const command = (commandType: string, body: Record<string, unknown>, key = genId("cmd")) =>
    commandRoute(request(`/api/workspaces/${id}/commands/${commandType}`, { cookie: ownerCookie, "idempotency-key": key }, "POST", body),
      { params: Promise.resolve({ id, commandType }) });
  const foreign = await createRecord(workspaceId, "company", { name: "Other customer" });
  const company = await createRecord(id, "company", { name: "Workshop" });
  const contact = await createRecord(id, "contact", { name: "Casey", primary_company_id: company.id });
  const site = await createRecord(id, "service_site", { name: "Depot", address: "123", company_id: company.id });
  const refs = { company_id: company.id, contact_id: contact.id, service_site_id: site.id };
  expect((await write("quote", { ...form, ...refs, company_id: foreign.id })).status).toBe(400);
  expect((await command("quote.create_draft", { companyId: foreign.id, contactId: contact.id })).status).toBe(400);
  for (const [status, action] of [["draft", "quote.submit_for_approval"], ["accepted", "quote.convert_to_work_order"]]) {
    const imported = await createRecord(id, "quote", { title: "Invalid import", quote_number: genId("q"), company_id: foreign.id, status });
    expect((await command(action, { aggregateId: imported.id, expectedVersion: 1 })).status).toBe(400);
  }
  // A legitimate older quote may have a contact even though the site has no primary contact.
  const createKey = genId("draft");
  const input = { companyId: company.id, contactId: contact.id, title: "New draft" };
  const created = await command("quote.create_draft", input, createKey);
  expect(created.status).toBe(200);
  const historical = await createRecord(id, "quote", { ...refs, title: "Accepted", quote_number: "Q-History", status: "accepted" });
  const convertKey = genId("convert");
  const convert = () => command("quote.convert_to_work_order", { aggregateId: historical.id, expectedVersion: 1 }, convertKey);
  const conversion = await convert();
  expect(conversion.status).toBe(200);
  const orderId = (await conversion.json()).data.aggregate.work_order_id;
  expect(await queryOne(`SELECT company_id, contact_id, service_site_id FROM ${businessTable("work_order")} WHERE workspace_id=? AND id=?`, [id, orderId])).toMatchObject(refs);
  await execute(`UPDATE ${businessTable("contact")} SET deleted_at=? WHERE workspace_id=? AND id=?`, [now(), id, contact.id]);
  expect((await (await convert()).json()).data.aggregate.work_order_id).toBe(orderId);
  const replay = await command("quote.create_draft", input, createKey);
  expect((await replay.json()).data.aggregate.id).toBe((await created.json()).data.aggregate.id);
  expect((await command("quote.create_draft", { ...input, title: "Changed" }, createKey)).status).toBe(409);
});
