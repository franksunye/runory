import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  SESSION_COOKIE_NAME, generateSessionToken, db, createWorkspace, createApiKey, revokeApiKey, installPack, createRecord,
  queryOne, queryAll, execute, genId, now, businessTable, TABLES, _clearAccessCache,
  syncPackPermissionGroups, getPackPermissionGroups, assignPackPermissionGroup, listCatalogItems, ConflictError,
} from "@runory/platform-core";
import * as bundledCatalog from "@/lib/self-host-catalog";
import { GET as packDetail } from "@/app/api/workspaces/[id]/packs/[packId]/route";
import { GET as listPacks } from "@/app/api/workspaces/[id]/packs/route";
import { GET as auditEvents } from "@/app/api/workspaces/[id]/audit-events/route";
import { GET as listExtensions } from "@/app/api/workspaces/[id]/extensions/route";
import { GET as planStarter } from "@/app/api/workspaces/[id]/field-starter/plan/route";
import { POST as planRoute } from "@/app/api/workspaces/[id]/agent/plan/route";
import { POST as previewRoute } from "@/app/api/workspaces/[id]/agent/preview/route";
import { POST as applyRoute } from "@/app/api/workspaces/[id]/agent/apply/route";
import { GET as readiness, POST as applyStarter } from "@/app/api/workspaces/[id]/field-starter/route";
import { POST as commandRoute } from "@/app/api/workspaces/[id]/commands/[commandType]/route";
import { GET as listRecordsRoute, POST as createRecordRoute } from "@/app/api/workspaces/[id]/objects/[objectKey]/records/route";
import { GET as getRecordRoute, PUT as updateRecordRoute } from "@/app/api/workspaces/[id]/objects/[objectKey]/records/[recordId]/route";
import { GET as capabilitiesRoute } from "@/app/api/workspaces/[id]/capabilities/route";
import { GET as recordCommandsRoute } from "@/app/api/workspaces/[id]/objects/[objectKey]/records/[recordId]/commands/route";
import { GET as timelineRoute } from "@/app/api/workspaces/[id]/timeline/route";
import { calculateBundleQuote, verifyQuoteSurface, verifyReadOnlyQuote, verifyRevokedQuote } from "../../scripts/bundle-quote-checks.mjs";
import { GET as quoteDocument } from "@/app/api/workspaces/[id]/quotes/[quoteId]/document/route";
import { GET as planningRoute } from "@/app/api/workspaces/[id]/planning/entries/route";

// Only omit Next's build-time marker. Authentication, scope/record/business
// permissions, installed Contracts, command effects and SQLite remain real.
vi.mock("server-only", () => ({}));

// Engineering fixtures, not independent Agent/customer acceptance. The owner applies
// official configuration without demo data or pre-seeded dispatch resources.
// Agent actions use a real stdio child. Human sessions use the same loopback HTTP routes.
const testDir = mkdtempSync(join(tmpdir(), "runory-agent-first-job-"));
const envKeys = ["LIBSQL_URL", "LIBSQL_AUTH_TOKEN", "PLATFORM_DEV_BOOTSTRAP", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS", "PLATFORM_TRUST_PROXY_VERIFIED", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
process.env.LIBSQL_URL = `file:${join(testDir, "test.db")}`;
process.env.LIBSQL_AUTH_TOKEN = "";
for (const key of envKeys.filter(key => key.includes("TRUST") || key === "PLATFORM_DEV_BOOTSTRAP")) process.env[key] = "false";
for (const key of envKeys.filter(key => key.startsWith("VAPID_"))) process.env[key] = "";

interface ToolResult { isError?: boolean; content: Array<{ type: string; text?: string }> }
interface McpClient {
  connect(transport: unknown, options: { timeout: number }): Promise<void>;
  callTool(input: { name: string; arguments: Record<string, unknown> }): Promise<ToolResult>;
  getServerVersion(): { name: string; version: string } | undefined;
  listTools(): Promise<{ tools: Array<{ name: string }> }>;
  close(): Promise<void>;
}
interface McpTransport { close(): Promise<void> }
const mcpRequire = createRequire(new URL("../../../mcp/package.json", import.meta.url));
const connections: Array<{ client: McpClient; transport: McpTransport }> = [];
const droppedResponses = new Set<string>();
const applyRequestIds = new Map<string, string | null>();
const requests: Array<{ method: string; path: string; idempotencyKey: string | null }> = [];
let api: Server;
let baseUrl: string;
let workspaceId: string;
let otherWorkspaceId: string;
const ownerExternalId = genId("first_job_owner");
let ownerId: string;
let technicianId: string;
let foreignCompanyId: string;
let writer: McpClient;
let reader: McpClient;
let writeOnly: McpClient;
let reviewer: McpClient;
let hiddenReader: McpClient;
let revoked: McpClient;
let revocable: McpClient;
let revocableKeyId: string;

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

// A small transport bridge, not a fake API: invoke the actual Next route
// handler, passing through all headers and JSON body unchanged.
async function route(request: NextRequest) {
  const parts = new URL(request.url).pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const [, , id, family, first, second, third, fourth] = parts;
  if (parts[0] !== "api" || parts[1] !== "workspaces" || !id) return new Response(null, { status: 404 });
  const context = { params: Promise.resolve({ id }) };
  if (family === "packs" && !first && request.method === "GET") return listPacks(request, context);
  if (family === "packs" && first && request.method === "GET") {
    return packDetail(request, { params: Promise.resolve({ id, packId: first }) });
  }
  if (family === "audit-events" && request.method === "GET") return auditEvents(request, context);
  if (family === "extensions") return listExtensions(request, context);
  if (family === "field-starter" && first === "plan") return planStarter(request, context);
  if (family === "agent" && first === "plan") return planRoute(request, context);
  if (family === "agent" && first === "preview") return previewRoute(request, context);
  if (family === "agent" && first === "apply") {
    const response = await applyRoute(request, context);
    applyRequestIds.set(id, response.headers.get("x-request-id"));
    return response;
  }
  if (family === "field-starter") return (request.method === "GET" ? readiness : applyStarter)(request, { params: Promise.resolve({ id }) });
  if (family === "commands" && request.method === "POST") return commandRoute(request, { params: Promise.resolve({ id, commandType: first }) });
  if (family === "capabilities") return capabilitiesRoute(request, context);
  if (family === "quotes" && second === "document" && request.method === "GET") {
    return quoteDocument(request, { params: Promise.resolve({ id, quoteId: first }) });
  }
  if (family === "timeline") return timelineRoute(request, context);
  if (family === "planning" && first === "entries") return planningRoute(request, context);
  if (family === "objects" && second === "records") {
    if (fourth === "commands") return recordCommandsRoute(request, { params: Promise.resolve({ id, objectKey: first, recordId: third }) });
    if (third) {
      const recordContext = { params: Promise.resolve({ id, objectKey: first, recordId: third }) };
      return request.method === "PUT" ? updateRecordRoute(request, recordContext) : getRecordRoute(request, recordContext);
    }
    const objectContext = { params: Promise.resolve({ id, objectKey: first }) };
    return request.method === "POST" ? createRecordRoute(request, objectContext) : listRecordsRoute(request, objectContext);
  }
  return new Response(null, { status: 404 });
}

async function connect(token: string, ws = workspaceId): Promise<McpClient> {
  // Resolve through the MCP package's declared dependencies; Cloud does not
  // need a new runtime dependency just to exercise the real executable.
  const { Client } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/index.js")).href);
  const { StdioClientTransport } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/stdio.js")).href);
  const transport: McpTransport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", pathToFileURL(mcpRequire.resolve("tsx")).href, fileURLToPath(new URL("../../../mcp/src/server.ts", import.meta.url))],
    env: { NODE_ENV: "test", VITEST: "", RUNORY_API_BASE: baseUrl, RUNORY_API_KEY: token, RUNORY_WORKSPACE_ID: ws },
    stderr: "pipe",
  });
  const client: McpClient = new Client({ name: "synthetic-first-job", version: "1.0.0" }, { capabilities: {} });
  connections.push({ client, transport });
  await client.connect(transport, { timeout: 5_000 });
  return client;
}

async function call(client: McpClient, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: result.isError, data: JSON.parse(result.content[0].text!) };
}

async function record(objectKey: string, data: Record<string, unknown>, client = writer) {
  const result = await call(client, "record.create", { objectKey, data: JSON.stringify(data) });
  expect(result.data.id).toEqual(expect.any(String));
  // Generic creation does not return DB defaults; obtain the authoritative
  // version/status before attempting a governed command.
  const read = await call(client, "record.get", { objectKey, recordId: result.data.id });
  expect(read.data.id).toBe(result.data.id);
  return read.data as { id: string; aggregate_version?: number; status?: string };
}

function triageInput(workOrderId: string) {
  return { workOrderId, expectedVersion: 1, idempotencyKey: genId("triage") };
}

async function newOrder(title: string) {
  return record("work_order", { title, priority: "medium", source: "manual" });
}

async function createMemberKey(groupKey: string, permissions: string[]) {
  const userId = genId("synthetic_member");
  const ts = now();
  await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,status,created_at,updated_at) VALUES (?,?,?,'active',?,?)`, [userId, userId, groupKey, ts, ts]);
  await execute(`INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,status,created_at,updated_at) VALUES (?,?,?,'admin','active',?,?)`, [genId("member"), workspaceId, userId, ts, ts]);
  const key = await createApiKey(workspaceId, userId, { name: groupKey, scopes: ["workspace:read", "records:write"] });
  await execute(`UPDATE ${TABLES.workspaceMemberships} SET role='member' WHERE workspace_id=? AND user_id=?`, [workspaceId, userId]);
  await syncPackPermissionGroups(workspaceId, "synthetic-first-job-policy", [{ key: groupKey, label: groupKey, permissions }]);
  const group = (await getPackPermissionGroups(workspaceId, "synthetic-first-job-policy")).find(item => item.groupKey === groupKey)!;
  await assignPackPermissionGroup(workspaceId, group.id, userId, ownerId);
  _clearAccessCache();
  return key.token;
}

beforeAll(async () => {
  const owner = { externalId: ownerExternalId, email: "owner@first-job.test", displayName: "Synthetic owner" };
  workspaceId = (await createWorkspace("Synthetic first repair", undefined, owner)).id;
  otherWorkspaceId = (await createWorkspace("Synthetic other tenant", undefined, { externalId: genId("other_owner"), email: "other@first-job.test", displayName: "Other owner" })).id;
  ownerId = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [owner.externalId]))!.id;
  await installPack(otherWorkspaceId, "crm-lite-pack");
  foreignCompanyId = (await createRecord(otherWorkspaceId, "company", { name: "Other tenant company" })).id as string;

  api = createServer(async (incoming, outgoing) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      const body = await readBody(incoming);
      const request = new NextRequest(`${baseUrl}${incoming.url}`, { method: incoming.method, headers, ...(body ? { body } : {}) });
      const idempotencyKey = headers.get("idempotency-key");
      requests.push({ method: request.method, path: new URL(request.url).pathname, idempotencyKey });
      const response = await route(request);
      if (idempotencyKey && droppedResponses.delete(idempotencyKey)) {
        // Simulate a lost response only after the real mutation committed.
        outgoing.destroy();
        return;
      }
      outgoing.writeHead(response.status, { "content-type": "application/json" });
      outgoing.end(await response.text());
    } catch {
      outgoing.writeHead(500, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ success: false, error: { code: "TEST_BRIDGE_FAILURE" } }));
    }
  });
  await new Promise<void>(resolve => api.listen(0, "127.0.0.1", resolve));
  const address = api.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback HTTP listener");
  baseUrl = `http://127.0.0.1:${address.port}`;

  writer = await connect((await createApiKey(workspaceId, ownerId, { name: "First job writer", scopes: ["workspace:read", "records:write"] })).token);
  reader = await connect((await createApiKey(workspaceId, ownerId, { name: "Read only", scopes: ["workspace:read"] })).token);
  const starter = { id: "small-business-field-service", version: "1.0.0" };
  const preview = await call(reader, "starter.plan", {});
  expect(preview.data).toMatchObject({ canApply: true, template: starter, pack: { id: "fsm-pack", version: "1.2.0" } });
  expect(preview.data.modules).toHaveLength(11);
  expect((await call(writer, "starter.apply", starter)).isError).toBe(true);
  const manageOnly = await connect((await createApiKey(workspaceId, ownerId, { name: "Manage only", scopes: ["extensions:manage"] })).token);
  expect((await call(manageOnly, "starter.plan", {})).isError).toBe(true);
  expect((await call(manageOnly, "starter.apply", starter)).isError).toBe(true);
  expect((await call(reader, "starter.readiness", {})).data.applied).toBeNull();
  const installer = await connect((await createApiKey(workspaceId, ownerId, { name: "Starter", scopes: ["extensions:manage", "workspace:read"] })).token);
  expect((await call(installer, "starter.apply", starter)).data.configured).toBe(true);
  const setup = { idempotencyKey: "first-owner" };
  expect((await call(reader, "technician.create_dispatchable", setup)).isError).toBe(true);
  const created = await call(writer, "technician.create_dispatchable", setup);
  expect(created.isError, JSON.stringify(created.data)).not.toBe(true);
  technicianId = created.data.aggregate.id;
  expect((await call(writer, "technician.create_dispatchable", setup)).data.aggregate.id).toBe(technicianId);
  expect((await call(writer, "technician.configure_dispatch", {
    aggregateId: technicianId, expectedVersion: 1, idempotencyKey: "verify-owner",
  })).data.aggregate.resource_id).toBe(created.data.aggregate.resource_id);
  expect((await call(reader, "starter.readiness", {})).data.ready).toBe(true);
  writeOnly = await connect((await createApiKey(workspaceId, ownerId, { name: "Write without read-back", scopes: ["records:write"] })).token);
  reviewer = await connect(await createMemberKey("read_team_without_dispatch", ["work_order.read", "service_operations.read"]));
  hiddenReader = await connect(await createMemberKey("read_unassigned", ["work_order.read"]));
  const revokedKey = await createApiKey(workspaceId, ownerId, { name: "Revoked", scopes: ["workspace:read", "records:write"] });
  await revokeApiKey(revokedKey.id, workspaceId, ownerId);
  revoked = await connect(revokedKey.token);
  const revocableKey = await createApiKey(workspaceId, ownerId, { name: "Revoke after success", scopes: ["workspace:read", "records:write"] });
  revocableKeyId = revocableKey.id;
  revocable = await connect(revocableKey.token);
}, 60_000);

afterAll(async () => {
  for (const connection of connections) {
    try { await connection.client.close(); } finally { await connection.transport.close(); }
  }
  if (api) await new Promise<void>((resolve, reject) => api.close(error => error ? reject(error) : resolve()));
  db.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearAccessCache();
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key]; else process.env[key] = originalEnv[key];
  }
  rmSync(testDir, { recursive: true, force: true });
});

// Synthetic session fixtures represent existing, approved members. A regular
// dispatcher cannot mint an admin API key. Exercise the human handoff using
// session-authenticated routes instead of elevating the Agent or the member.
async function memberSession(ws: string, groupKey: "dispatcher" | "field_technician") {
  const userId = genId("operator");
  const token = generateSessionToken();
  const ts = now();
  await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,status,created_at,updated_at) VALUES (?,?,?,'active',?,?)`, [userId, userId, groupKey, ts, ts]);
  await execute(`INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,status,created_at,updated_at) VALUES (?,?,?,'member','active',?,?)`, [genId("member"), ws, userId, ts, ts]);
  const group = (await getPackPermissionGroups(ws, "fsm-pack")).find(item => item.groupKey === groupKey)!;
  await assignPackPermissionGroup(ws, group.id, userId, ownerId);
  await execute(`INSERT INTO ${TABLES.sessions} (id,user_id,token_hash,status,ip_hash,user_agent_hash,created_at,last_used_at,expires_at)
    VALUES (?,?,?,'active','synthetic','synthetic',?,?,?)`, [genId("sess"), userId, createHash("sha256").update(token).digest("hex"), ts, ts, new Date(Date.now() + 3600000).toISOString()]);
  _clearAccessCache();
  return {
    userId,
    async request(path: string, body?: object, idempotencyKey = genId("operator_action")) {
      const response = await fetch(baseUrl + "/api/workspaces/" + ws + "/" + path, {
        headers: { cookie: SESSION_COOKIE_NAME + "=" + token, "content-type": "application/json", "idempotency-key": idempotencyKey },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return response.json();
    },
  };
}

it("lists only this workspace's installed packs without publishing a Catalog or offering unverified updates", async () => {
  // The other workspace installed CRM before the owner applied FSM. Neither
  // workspace has permission to publish a global release through discovery.
  expect(await listCatalogItems({ itemType: "pack" })).toEqual([]);
  const packs = (await call(reader, "pack.list", {})).data;
  expect(packs).toMatchObject([{ packId: "fsm-pack", source: "workspace_installation",
    installed: true, updateAvailable: false, recommended: false, version: "1.2.0",
    installation: { packVersion: "1.2.0", demoDataStatus: "none" } }]);
  expect(packs[0]).not.toHaveProperty("release");
  const { token } = await createApiKey(workspaceId, ownerId, { name: "Pack detail", scopes: ["workspace:read"] });
  const detail = await fetch(`${baseUrl}/api/workspaces/${workspaceId}/packs/fsm-pack`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(detail.status).toBe(200);
  expect((await detail.json()).data.installation).toMatchObject({
    installed: true, packVersion: "1.2.0", updateAvailable: false,
  });
  expect(await listCatalogItems({ itemType: "pack" })).toEqual([]);
});

it("rejects an older MCP image or a missing commercial tool in the bundle consumer", async () => {
  const server = reader.getServerVersion();
  const { tools } = await reader.listTools();
  expect(verifyQuoteSurface(server, tools)).toBe("0.10.0");
  expect(() => verifyQuoteSurface({ ...server, version: "0.9.0" }, tools)).toThrow("wrong_mcp_version");
  for (const name of ["quote.next_step", "quote.recalculate", "quote.submit_for_approval",
    "quote.convert_to_work_order", "quote.inspect_document", "invoice.inspect"]) {
    expect(() => verifyQuoteSurface(server, tools.filter(tool => tool.name !== name))).toThrow("missing_quote_tools");
  }
});

it("runs the bundle draft check through real stdio, isolated HTTP routes and SQLite", async () => {
  const { id } = await createWorkspace("Packaged quote", undefined, {
    externalId: ownerExternalId, email: "owner@first-job.test", displayName: "Synthetic owner",
  });
  await installPack(id, "fsm-pack");
  await installPack(id, "sales-quote-pack");
  const writable = await createApiKey(id, ownerId, { name: "Quote writer", scopes: ["workspace:read", "records:write"] });
  const readOnly = await createApiKey(id, ownerId, { name: "Quote reader", scopes: ["workspace:read"] });
  const agent = await connect(writable.token, id);
  const customer = await record("company", { name: "Synthetic customer", lifecycle_stage: "customer" }, agent);
  const site = await record("service_site", { company_id: customer.id, name: "Kitchen", address: "1 Example Lane" }, agent);
  const quote = await calculateBundleQuote(agent, customer.id, site.id);
  await expect(verifyRevokedQuote(agent, quote)).rejects.toThrow("expected_quote_denial");
  await revokeApiKey(writable.id, id, ownerId);
  await verifyRevokedQuote(agent, quote);
  const check = await connect(readOnly.token, id);
  await verifyReadOnlyQuote(check, quote);
  await revokeApiKey(readOnly.id, id, ownerId);
  await verifyRevokedQuote(check, quote);
});

it("checks the self-hosted pack lock on both preview and application", async () => {
  const { id } = await createWorkspace("Candidate lock", undefined, {
    externalId: ownerExternalId, email: "owner@first-job.test", displayName: "Synthetic owner",
  });
  const client = await connect((await createApiKey(id, ownerId, {
    name: "Candidate setup", scopes: ["workspace:read", "extensions:manage"],
  })).token, id);
  expect((await call(client, "pack.list", {})).data).toEqual([]);
  const approved = (await call(client, "starter.plan", {})).data.template;
  // Simulate a lock mismatch without opening a real candidate volume.
  const check = vi.spyOn(bundledCatalog, "assertBundledPack").mockRejectedValue(new ConflictError("Bundled catalog mismatch"));
  vi.stubEnv("RUNORY_SELF_HOST_CANDIDATE", "1");
  try {
    expect((await call(reader, "pack.list", {})).data).toEqual([]);
    expect((await call(client, "starter.plan", {})).isError).toBe(true);
    expect((await call(client, "starter.apply", { id: approved.id, version: approved.version })).isError).toBe(true);
    expect(check.mock.calls).toEqual([["fsm-pack"], ["fsm-pack"]]);
  } finally {
    check.mockRestore();
    vi.unstubAllEnvs();
  }
  expect((await call(client, "pack.list", {})).data).toEqual([]);
  expect((await call(client, "starter.readiness", {})).data.applied).toBeNull();
});

it("keeps a legacy workspace slug stable across repeated read-only starter previews", async () => {
  const { id } = await createWorkspace("Legacy repairs", undefined, {
    externalId: ownerExternalId, email: "owner@first-job.test", displayName: "Synthetic owner",
  });
  const { token } = await createApiKey(id, ownerId, { name: "Preview", scopes: ["workspace:read"] });
  const legacy = "field.service.owner-aabbccdd";
  await execute(`UPDATE ${TABLES.workspaces} SET slug=? WHERE id=?`, [legacy, id]);
  const snapshot = () => queryOne(`SELECT slug, updated_at FROM ${TABLES.workspaces} WHERE id=?`, [id]);
  const before = await snapshot();
  for (const reference of [id, legacy, legacy]) {
    const response = await fetch(`${baseUrl}/api/workspaces/${reference}/field-starter/plan`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ workspaceId: id, canApply: true });
    expect(await snapshot()).toEqual(before);
  }
});

it("assembles a dispatcher handoff with a workspace field and separate field access on a second clean starter", async () => {
  const { id: ws } = await createWorkspace("Dispatch repairs", undefined, {
    externalId: ownerExternalId, email: "owner@first-job.test", displayName: "Synthetic owner",
  });
  const admin = await connect((await createApiKey(ws, ownerId, {
    name: "Authorized assembly", scopes: ["workspace:read", "extensions:manage", "records:write"],
  })).token, ws);
  const preview = (await call(admin, "starter.plan", {})).data;
  expect(preview).toMatchObject({ workspaceId: ws, canApply: true, pack: { id: "fsm-pack", installedVersion: null } });
  const { id, version } = preview.template;
  expect((await call(admin, "starter.apply", { id, version })).data.configured).toBe(true);
  const dispatcher = await memberSession(ws, "dispatcher");
  const field = await memberSession(ws, "field_technician");
  const fieldPlan = (fieldKey: string) => JSON.stringify({
    name: "Dispatcher access notes", targetModules: ["runory.work-order"], riskLevel: "low",
    customFields: [{ targetObject: "work_order", fieldKey, label: "Access notes", type: "text",
      ownership: "workspace_extension", ui: { slot: "work_order.form.basic_fields.after" } }],
  });
  const invalid = await call(admin, "extension.plan", { plan: fieldPlan("status") });
  expect(invalid.data).toMatchObject({ valid: false, errors: expect.arrayContaining([expect.stringMatching(/reserved/)]) });
  const plan = fieldPlan("access_notes");
  expect((await call(admin, "extension.plan", { plan })).data).toMatchObject({ valid: true });
  const change = await call(admin, "extension.preview", { plan });
  expect(change.data.affectedViews).toContain("work_order_form");
  expect(change.data.addedFields).toMatchObject([{ object: "work_order", fieldKey: "access_notes" }]);
  const audit = async () => (await call(admin, "audit.search", { action: "extension.apply" })).data;
  // The audit insert is part of the version transaction. Failing it must
  // leave no version, field or success receipt before an identical retry.
  await execute(`CREATE TRIGGER fail_extension_audit BEFORE INSERT ON ${TABLES.auditLogs}
    WHEN NEW.action='extension.apply' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
  try {
    const failed = await call(admin, "extension.apply", { plan, createdBy: "synthetic-owner" });
    expect(failed.data.code).toBe("INTERNAL_ERROR");
    expect(await audit()).toEqual([]);
    expect((await call(admin, "extension.list", {})).data).toEqual([]);
  } finally {
    await execute("DROP TRIGGER fail_extension_audit");
  }
  const applied = await call(admin, "extension.apply", { plan, createdBy: "synthetic-owner" });
  expect(applied.data.extensionId).toEqual(expect.any(String));
  const requestId = applyRequestIds.get(ws);
  expect(requestId).toMatch(/^req_/);
  expect(await audit()).toMatchObject([{
    workspaceId: ws, actorType: "agent", actorId: ownerId, action: "extension.apply", requestId,
    entityType: "extension", entityId: applied.data.extensionId, extensionVersionId: applied.data.id,
    after: { plan: JSON.parse(plan), version: 1, riskLevel: "low", changeSummary: "Dispatcher access notes" },
  }]);
  expect((await call(admin, "extension.list", {})).data).toMatchObject([{ id: applied.data.extensionId }]);
  expect((await call(admin, "extension.plan", { plan })).data.valid).toBe(false);

  const setup = await call(admin, "technician.create_dispatchable", { userId: field.userId, idempotencyKey: "field-member" });
  expect(setup.data.aggregate).toMatchObject({ user_id: field.userId });
  const technicianId = setup.data.aggregate.id;
  expect((await call(admin, "starter.readiness", {})).data).toMatchObject({ ready: true, mappings: [{ self: false, id: technicianId }] });
  const customer = await record("company", { name: "Synthetic maintenance customer" }, admin);
  const contact = await record("contact", { name: "Pat", primary_company_id: customer.id }, admin);
  const site = await record("service_site", { name: "Kitchen", address: "2 Test Street", company_id: customer.id }, admin);
  const order = await record("work_order", { title: "Kitchen sink leak", company_id: customer.id, contact_id: contact.id,
    service_site_id: site.id, access_notes: "Use side entrance", priority: "high", source: "manual" }, admin);
  const path = "objects/work_order/records/" + order.id;
  expect((await dispatcher.request(path)).data).toMatchObject({ id: order.id, access_notes: "Use side entrance" });
  expect((await field.request(path)).success).toBe(false);
  const triage = { aggregateId: order.id, expectedVersion: order.aggregate_version };
  expect((await dispatcher.request("commands/work_order.triage", triage)).data).toMatchObject({ status: "succeeded", newVersion: 2 });
  const visit = { aggregateId: order.id, expectedVersion: 2, technicianId,
    scheduledStart: "2030-03-19T10:00:00Z", scheduledEnd: "2030-03-19T11:00:00Z" };
  const booked = await dispatcher.request("commands/work_order.create_visit", visit, "dispatch-visit");
  expect(booked.data).toMatchObject({ status: "succeeded", newVersion: 3 });
  expect((await dispatcher.request("commands/work_order.create_visit", visit, "dispatch-visit")).data).toEqual(booked.data);
  const visits = await call(admin, "record.list", { objectKey: "service_visit" });
  expect(visits.data).toHaveLength(1);
  const visitId = visits.data[0].id;
  const window = new URLSearchParams({ from: visit.scheduledStart, to: visit.scheduledEnd, overlap: "true" });
  for (const role of [dispatcher, field]) {
    const planning = await role.request("planning/entries?" + window);
    expect(planning.data.entries).toMatchObject([{ id: visits.data[0].schedule_entry_id, subjectId: visitId,
      resourceId: setup.data.aggregate.resource_id, scheduleStatus: "confirmed", conflictState: "none" }]);
    expect((await role.request(path)).data).toMatchObject({ id: order.id, status: "planned", company_id: customer.id,
      contact_id: contact.id, service_site_id: site.id, access_notes: "Use side entrance" });
    expect((await role.request("objects/service_visit/records/" + visitId)).data).toMatchObject({
      id: visitId, work_order_id: order.id, technician_id: technicianId, status: "scheduled",
    });
  }
  expect((await field.request("commands/work_order.create_visit", { ...visit, expectedVersion: 3 })).error.code).toBe("PERMISSION_DENIED");
  expect((await call(admin, "starter.apply", { id, version })).data.ready).toBe(true);
  expect((await dispatcher.request(path)).data.access_notes).toBe("Use side entrance");
  expect((await call(admin, "extension.list", {})).data).toMatchObject([{ id: applied.data.extensionId }]);
  expect((await call(writer, "extension.list", {})).data).toEqual([]);
}, 30_000);

describe("synthetic first repair: actual stdio MCP → HTTP → installed Command Runtime", () => {
  it("discovers installed actions, creates customer/site/order records, and triages with API-key audit identity", async () => {
    const capabilities = await call(writer, "workspace.capabilities", {});
    expect(capabilities.isError).not.toBe(true);
    expect(capabilities.data.commands).toEqual(expect.arrayContaining([expect.objectContaining({ contract: expect.objectContaining({ key: "work_order.triage" }) })]));
    const company = await record("company", { name: "Synthetic refrigeration customer" });
    const contact = await record("contact", { name: "Lee", primary_company_id: company.id });
    const site = await record("service_site", { name: "Synthetic kitchen", address: "1 Test Street", company_id: company.id });
    const order = await record("work_order", { title: "First refrigeration repair", contact_id: contact.id, description: "Synthetic fixture only", company_id: company.id, service_site_id: site.id, priority: "high", source: "manual" });
    expect(order).toMatchObject({ status: "new", aggregate_version: 1 });
    const commands = await call(writer, "record.commands", { objectKey: "work_order", recordId: order.id });
    expect(commands.data.commands).toEqual(expect.arrayContaining([expect.objectContaining({ key: "work_order.triage" })]));
    const input = { ...triageInput(order.id), priority: "urgent", companyId: company.id };
    const triaged = await call(writer, "work_order.triage", input);
    expect(triaged).toMatchObject({ data: { command: { status: "succeeded", newVersion: 2 }, readBack: { status: "verified", workOrder: { status: "triaged", priority: "urgent", service_site_id: site.id } } } });
    const replay = await call(writer, "work_order.triage", input);
    expect(replay.data.command).toEqual(triaged.data.command);
    expect(await queryAll(`SELECT actor_type,actor_id FROM ${TABLES.auditLogs} WHERE workspace_id=? AND entity_id=? AND action='work_order.triage'`, [workspaceId, order.id])).toEqual([{ actor_type: "api_key", actor_id: ownerId }]);
    const booked = await call(writer, "work_order.create_visit", { workOrderId: order.id, expectedVersion: 2,
      idempotencyKey: genId("first_visit"), technicianId, scheduledStart: "2030-03-20T10:00:00Z", scheduledEnd: "2030-03-20T11:00:00Z" });
    expect(booked.data.readBack).toMatchObject({ status: "verified", workOrder: { id: order.id, company_id: company.id,
      contact_id: contact.id, service_site_id: site.id }, visit: { work_order_id: order.id }, schedule: { status: "confirmed" } });
    expect(requests).toContainEqual({ method: "POST", path: `/api/workspaces/${workspaceId}/commands/work_order.triage`, idempotencyKey: input.idempotencyKey });
  });

  it("recovers a lost post-commit response with one Visit, assignment, reservation and form snapshot set", async () => {
    const order = await newOrder("Synthetic appliance repair");
    await call(writer, "work_order.triage", triageInput(order.id));
    const input = {
      workOrderId: order.id, expectedVersion: 2, idempotencyKey: genId("dispatch"), technicianId,
      scheduledStart: "2030-03-17T10:00:00+08:00", scheduledEnd: "2030-03-17T11:00:00+08:00",
      title: "First appliance repair visit", notes: "Synthetic dispatch, no provider traffic",
    };
    droppedResponses.add(input.idempotencyKey);
    const lost = await call(writer, "work_order.create_visit", input);
    expect(lost).toMatchObject({ isError: true, data: { code: "COMMAND_OUTCOME_UNKNOWN", idempotencyKey: input.idempotencyKey } });
    const recovered = await call(writer, "work_order.create_visit", input);
    expect(recovered.isError).not.toBe(true);
    expect(recovered.data).toMatchObject({
      command: { commandId: input.idempotencyKey, status: "succeeded", newVersion: 3 },
      readBack: { status: "verified", workOrder: { status: "planned", aggregate_version: 3 }, visit: { status: "scheduled", scheduled_start: "2030-03-17T02:00:00.000Z" }, schedule: { status: "confirmed", conflictState: "none" } },
    });
    const again = await call(writer, "work_order.create_visit", input);
    expect(again.data.command).toEqual(recovered.data.command);
    const visitId = recovered.data.readBack.visit.id as string;
    expect(await queryOne(`SELECT COUNT(*) AS count FROM ${businessTable("service_visit")} WHERE workspace_id=? AND work_order_id=?`, [workspaceId, order.id])).toEqual({ count: 1 });
    for (const table of [TABLES.assignments, TABLES.scheduleEntries]) {
      expect(await queryOne(`SELECT COUNT(*) AS count FROM ${table} WHERE workspace_id=? AND subject_type='service_visit' AND subject_id=?`, [workspaceId, visitId])).toEqual({ count: 1 });
    }
    const requirements = await queryAll(`SELECT form_version_id FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id=? AND visit_id=?`, [workspaceId, visitId]);
    expect(requirements.length).toBeGreaterThan(0);
    expect(requirements.every(item => typeof item.form_version_id === "string")).toBe(true);
    expect(await queryOne(`SELECT COUNT(*) AS count FROM ${TABLES.workItems} WHERE workspace_id=? AND instance_id=? AND status='completed'`, [workspaceId, `visit_execution:${visitId}`])).toEqual({ count: 0 });
    expect(await queryAll(`SELECT actor_type,actor_id FROM ${TABLES.domainEvents} WHERE workspace_id=? AND aggregate_id=? AND event_type='work_order.visit_created'`, [workspaceId, order.id])).toEqual([{ actor_type: "api_key", actor_id: ownerId }]);

    const reused = await call(writer, "work_order.create_visit", { ...input, notes: "Different request" });
    expect(reused).toMatchObject({ isError: true, data: { code: "IDEMPOTENCY_KEY_REUSED" } });
    const stale = await call(writer, "work_order.create_visit", { ...input, idempotencyKey: genId("stale") });
    expect(stale).toMatchObject({ isError: true, data: { code: "VERSION_CONFLICT" } });
    expect(await queryOne(`SELECT COUNT(*) AS count FROM ${businessTable("service_visit")} WHERE workspace_id=? AND work_order_id=?`, [workspaceId, order.id])).toEqual({ count: 1 });

    const conflict = await call(writer, "work_order.create_visit", { ...input, expectedVersion: 3, idempotencyKey: genId("overlap") });
    expect(conflict.data).toMatchObject({ command: { newVersion: 4 }, readBack: { status: "verified", visit: { status: "scheduled" }, schedule: { status: "tentative", conflictState: "conflict" } } });
  });

  it("keeps read-only, revoked and cross-workspace keys below the mutation boundary", async () => {
    const order = await newOrder("Scope denied repair");
    const input = triageInput(order.id);
    for (const client of [reader, revoked]) {
      const result = await call(client, "work_order.triage", input);
      expect(result.isError).toBe(true);
      expect(result.data.code).toMatch(/AUTH_|PERMISSION_DENIED/);
    }
    const foreign = await call(writer, "work_order.triage", { ...input, workspaceId: otherWorkspaceId });
    expect(foreign.isError).toBe(true);
    expect(await queryOne(`SELECT status,aggregate_version FROM ${businessTable("work_order")} WHERE workspace_id=? AND id=?`, [workspaceId, order.id])).toEqual({ status: "new", aggregate_version: 1 });
    expect(await queryOne(`SELECT COUNT(*) AS count FROM ${TABLES.commandExecutions} WHERE workspace_id=? AND command_id=?`, [workspaceId, input.idempotencyKey])).toEqual({ count: 0 });
  });

  it("preserves current business permission and record visibility independently of write scope", async () => {
    const order = await newOrder("Permission denied repair");
    const visible = await call(reviewer, "record.get", { objectKey: "work_order", recordId: order.id });
    expect(visible.data.id).toBe(order.id);
    expect(await call(reviewer, "work_order.triage", triageInput(order.id))).toMatchObject({ isError: true, data: { code: "PERMISSION_DENIED" } });
    expect(await call(hiddenReader, "work_order.triage", triageInput(order.id))).toMatchObject({ isError: true, data: { code: "NOT_FOUND" } });
    expect(await call(writer, "work_order.triage", { ...triageInput(order.id), companyId: foreignCompanyId })).toMatchObject({ isError: true, data: { code: "NOT_FOUND" } });
    expect(await queryOne(`SELECT status,aggregate_version,company_id FROM ${businessTable("work_order")} WHERE workspace_id=? AND id=?`, [workspaceId, order.id])).toEqual({ status: "new", aggregate_version: 1, company_id: null });
  });

  it("denies replay after key revocation and never treats a previous success as continuing authority", async () => {
    const order = await newOrder("Revocable repair");
    const input = triageInput(order.id);
    expect((await call(revocable, "work_order.triage", input)).data.command.status).toBe("succeeded");
    await revokeApiKey(revocableKeyId, workspaceId, ownerId);
    expect((await call(revocable, "work_order.triage", input)).isError).toBe(true);
    expect(await queryOne(`SELECT COUNT(*) AS count FROM ${TABLES.domainEvents} WHERE workspace_id=? AND aggregate_id=? AND event_type='work_order.triaged'`, [workspaceId, order.id])).toEqual({ count: 1 });
  });

  it("rechecks business permission before returning a successful idempotency receipt", async () => {
    const group = { key: "read_team_without_dispatch", label: "Read team without dispatch", permissions: ["work_order.read", "service_operations.read"] };
    const order = await newOrder("Permission revoked after triage");
    const input = triageInput(order.id);
    try {
      await syncPackPermissionGroups(workspaceId, "synthetic-first-job-policy", [{ ...group, permissions: [...group.permissions, "work_order.triage"] }]);
      _clearAccessCache();
      expect((await call(reviewer, "work_order.triage", input)).data.command.status).toBe("succeeded");
    } finally {
      await syncPackPermissionGroups(workspaceId, "synthetic-first-job-policy", [group]);
      _clearAccessCache();
    }
    // The record remains visible and the key still has records:write. The
    // runtime must check the new permission state before idempotency replay.
    expect((await call(reviewer, "record.get", { objectKey: "work_order", recordId: order.id })).data.id).toBe(order.id);
    expect(await call(reviewer, "work_order.triage", input)).toMatchObject({ isError: true, data: { code: "PERMISSION_DENIED" } });
    expect(await queryOne(`SELECT COUNT(*) AS count FROM ${TABLES.domainEvents} WHERE workspace_id=? AND aggregate_id=? AND event_type='work_order.triaged'`, [workspaceId, order.id])).toEqual({ count: 1 });
  });

  it("does not imply command failure when the key cannot perform the follow-up read", async () => {
    const order = await newOrder("Write-only repair");
    const result = await call(writeOnly, "work_order.triage", triageInput(order.id));
    expect(result.isError).not.toBe(true);
    expect(result.data).toMatchObject({ command: { status: "succeeded", newVersion: 2 }, readBack: { status: "unavailable" } });
    expect((await call(writer, "record.get", { objectKey: "work_order", recordId: order.id })).data.status).toBe("triaged");
  });

  it("requires the dispatch prerequisites and keeps governed transitions out of generic CRUD", async () => {
    const order = await newOrder("No completion form repair");
    const direct = await call(writer, "record.update", { objectKey: "work_order", recordId: order.id, data: JSON.stringify({ status: "triaged" }) });
    expect(direct.data.code).toBe("GOVERNED_FIELD_REQUIRES_COMMAND");
    const visit = await call(writer, "record.create", { objectKey: "service_visit", data: JSON.stringify({ work_order_id: order.id, title: "Bypass" }) });
    expect(visit.data.code).toBe("INVALID_INPUT");
    await call(writer, "work_order.triage", triageInput(order.id));
    const bindings = await queryAll<{ id: string }>(`SELECT id FROM ${TABLES.formBindings} WHERE workspace_id=? AND active=1 AND usage_type='service_deliverable' AND usage_key='service_visit_completion'`, [workspaceId]);
    try {
      for (const binding of bindings) await execute(`UPDATE ${TABLES.formBindings} SET active=0 WHERE workspace_id=? AND id=?`, [workspaceId, binding.id]);
      const result = await call(writer, "work_order.create_visit", { workOrderId: order.id, expectedVersion: 2, idempotencyKey: genId("missing_form"), technicianId, scheduledStart: "2030-03-18T02:00:00Z", scheduledEnd: "2030-03-18T03:00:00Z" });
      expect(result).toMatchObject({ isError: true, data: { code: "REQUIRED_INPUT_MISSING" } });
      expect(await queryOne(`SELECT COUNT(*) AS count FROM ${businessTable("service_visit")} WHERE workspace_id=? AND work_order_id=?`, [workspaceId, order.id])).toEqual({ count: 0 });
      expect((await call(writer, "record.get", { objectKey: "work_order", recordId: order.id })).data.aggregate_version).toBe(2);
    } finally {
      for (const binding of bindings) await execute(`UPDATE ${TABLES.formBindings} SET active=1 WHERE workspace_id=? AND id=?`, [workspaceId, binding.id]);
    }
    const tools = (await writer.listTools()).tools.map(tool => tool.name);
    expect(tools).not.toContain("command.execute");
    expect(tools).not.toContain("quote.approve");
    expect(tools).not.toContain("approval.decide");
  });
});
