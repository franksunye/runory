import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assignPackPermissionGroup, createRequestContext, execute, genId, getPackPermissionGroups,
  installPack, now, runMigrations, TABLES, updateRecord, upsertVoiceCall,
} from "@runory/platform-core";

const { resolveContext } = vi.hoisted(() => ({ resolveContext: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireWorkspaceContext: resolveContext }));
import { GET } from "./route";

let directory: string;
let workspaceId: string;
let callId: string;
const operatorId = "usr-recording-operator";
const recordingUrl = "https://synthetic-recordings.cloudfront.net/call.wav";
const upstream = vi.fn();

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "runory-recording-test-"));
  vi.stubEnv("LIBSQL_URL", `file:${join(directory, "platform.db")}`);
  vi.stubEnv("LIBSQL_AUTH_TOKEN", "");
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  await runMigrations();
  workspaceId = genId("ws");
  const timestamp = now();
  await execute(`INSERT INTO ${TABLES.workspaces} (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    [workspaceId, "Recording access test", `recording-${workspaceId.slice(-8)}`, timestamp, timestamp]);
  await installPack(workspaceId, "fsm-pack");
  await installPack(workspaceId, "voice-intake-poc-pack");
  await execute(`INSERT INTO ${TABLES.users} (id, external_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    [operatorId, operatorId, "Synthetic call operator", timestamp, timestamp]);
  const groups = await getPackPermissionGroups(workspaceId, "voice-intake-poc-pack");
  const operatorGroup = groups.find(group => group.groupKey === "voice_intake_operator");
  expect(operatorGroup).toBeDefined();
  await assignPackPermissionGroup(workspaceId, operatorGroup!.id, operatorId, operatorId);
  const call = await upsertVoiceCall(workspaceId, { providerCallId: "synthetic-recording-call", callerPhone: "+12125550124" });
  callId = String(call.id);
  await updateRecord(workspaceId, "voice_call", callId, { recording_reference: recordingUrl });
});

afterAll(() => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => vi.unstubAllGlobals());

function context(userId: string, targetWorkspace = workspaceId) {
  return { workspaceId: targetWorkspace, ctx: createRequestContext({
    workspaceId: targetWorkspace, workspaceRole: "member", organizationRole: "member", requestId: "recording-request",
    principal: { userId, displayName: "Synthetic member", email: null, authMethod: "session" },
  }) };
}
function readRecording(headers?: Record<string, string>, targetWorkspace = workspaceId) {
  return GET(new NextRequest(`http://localhost/api/workspaces/${targetWorkspace}/voice-calls/${callId}/recording`, { headers }), {
    params: Promise.resolve({ id: targetWorkspace, callId }),
  });
}

describe("recording access follows the call's real visibility", () => {
  it("does not contact the recording provider for a member without Voice Intake access", async () => {
    resolveContext.mockResolvedValue(context("usr-without-voice-role"));
    const response = await readRecording();
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("streams a visible call for an assigned Voice Intake operator and preserves range privacy headers", async () => {
    resolveContext.mockResolvedValue(context(operatorId));
    upstream.mockResolvedValue(new Response("synthetic-wave", { status: 206, headers: { "content-range": "bytes 0-13/14" } }));
    const response = await readRecording({ range: "bytes=0-13" });
    expect(response.status).toBe(206);
    expect(upstream).toHaveBeenCalledWith(recordingUrl, { headers: { range: "bytes=0-13" }, cache: "no-store" });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Range")).toBe("bytes 0-13/14");
    expect(await response.text()).toBe("synthetic-wave");
  });

  it("does not contact the provider for a call ID outside the authorized workspace", async () => {
    resolveContext.mockResolvedValue(context(operatorId, "ws-other-recording-test"));
    const response = await readRecording(undefined, "ws-other-recording-test");
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
