import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authorizeWorkspaceApiKey, workspaceApiKeyScope } from "@/lib/api-key-policy";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getRecord: vi.fn(), getRecords: vi.fn(), createRecord: vi.fn(), updateRecord: vi.fn(),
  deleteRecord: vi.fn(), restoreRecord: vi.fn(), writeAuditEvent: vi.fn(),
  getGovernedPaymentRecord: vi.fn(), listGovernedPaymentRecords: vi.fn(),
}));
vi.mock("@runory/platform-core", async original => ({
  ...await original<typeof import("@runory/platform-core")>(), ...mocks,
  canCreateRecord: vi.fn(async () => true), enforceQuota: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  requireWorkspaceContext: vi.fn(async () => ({
    workspaceId: "ws_voice_boundary",
    ctx: {
      requestId: "req_voice_boundary", organizationId: null, workspaceRole: "admin", organizationRole: "owner",
      principal: { userId: "usr_voice_reviewer", authMethod: "session" },
    },
  })),
}));
vi.mock("@/lib/identity", () => ({
  enrichUserReferences: vi.fn(async (records: unknown[]) => records),
  listUserReferenceFieldKeys: vi.fn(async () => []),
}));

import { GET as listRecords, POST as createRecord } from "./route";
import { GET as readRecord, PUT as updateRecord, DELETE as deleteRecord, PATCH as patchRecord } from "./[recordId]/route";

const objectKeys = ["voice_call", "voice_intake_session", "voice_follow_up"];
const pathFor = (objectKey: string) => `/api/workspaces/ws_voice_boundary/objects/${objectKey}/records`;
const paramsFor = (objectKey: string) => ({
  collection: { params: Promise.resolve({ id: "ws_voice_boundary", objectKey }) },
  item: { params: Promise.resolve({ id: "ws_voice_boundary", objectKey, recordId: "record-1" }) },
});
const request = (path: string, method: string, body?: unknown) => new NextRequest(`http://localhost${path}`, {
  method, headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

describe("Voice Intake generic record HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRecord.mockResolvedValue({ id: "record-1", status: "open" });
    mocks.getRecords.mockResolvedValue([{ id: "record-1", status: "open" }]);
    mocks.createRecord.mockResolvedValue({ id: "record-1" });
    mocks.updateRecord.mockResolvedValue({ id: "record-1" });
    mocks.deleteRecord.mockResolvedValue(true);
    mocks.restoreRecord.mockResolvedValue(true);
    mocks.writeAuditEvent.mockResolvedValue(undefined);
  });

  it.each(objectKeys)("rejects every generic mutation of %s even for a workspace admin", async objectKey => {
    const path = pathFor(objectKey);
    const params = paramsFor(objectKey);
    const responses = [
      await createRecord(request(path, "POST", { status: "completed" }), params.collection),
      await updateRecord(request(path + "/record-1", "PUT", { status: "completed", voice_call_id: "another-call" }), params.item),
      await deleteRecord(request(path + "/record-1", "DELETE"), params.item),
      await deleteRecord(request(path + "/record-1?hard=true", "DELETE"), params.item),
      ...await Promise.all(["restore", "publish", "unpublish"].map(action =>
        patchRecord(request(path + "/record-1", "PATCH", { action }), params.item))),
    ];
    for (const response of responses) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ success: false, error: { code: "GOVERNED_FIELD_REQUIRES_COMMAND" } });
    }
    for (const mutation of [mocks.createRecord, mocks.updateRecord, mocks.deleteRecord, mocks.restoreRecord, mocks.writeAuditEvent]) {
      expect(mutation).not.toHaveBeenCalled();
    }
  });

  it.each(objectKeys)("retains visibility-filtered metadata reads for %s", async objectKey => {
    const path = pathFor(objectKey);
    const params = paramsFor(objectKey);
    const listed = await listRecords(request(path, "GET"), params.collection);
    const record = await readRecord(request(path + "/record-1", "GET"), params.item);
    expect(listed.status).toBe(200);
    expect(record.status).toBe(200);
    expect(await listed.json()).toMatchObject({ success: true, data: [{ id: "record-1" }] });
    expect(await record.json()).toMatchObject({ success: true, data: { id: "record-1" } });
    const visible = { visibilityScope: { userId: "usr_voice_reviewer", role: "admin", organizationRole: "owner" } };
    expect(mocks.getRecords).toHaveBeenCalledWith("ws_voice_boundary", objectKey, expect.objectContaining(visible));
    expect(mocks.getRecord).toHaveBeenCalledWith("ws_voice_boundary", objectKey, "record-1", expect.objectContaining(visible));
    expect(mocks.getGovernedPaymentRecord).not.toHaveBeenCalled();
    expect(mocks.listGovernedPaymentRecords).not.toHaveBeenCalled();
  });

  it.each(objectKeys)("denies API-key writes to %s for both literal and encoded paths", objectKey => {
    const principal = {
      userId: "usr_voice_reviewer", displayName: "Agent", email: null, authMethod: "api_key" as const,
      apiKeyId: "key-voice-boundary", apiKeyWorkspaceId: "ws_voice_boundary", apiKeyScopes: ["workspace:read", "records:write"] as const,
    };
    const encoded = Array.from(objectKey).map(character => `%${character.charCodeAt(0).toString(16)}`).join("");
    for (const key of [objectKey, encoded]) {
      for (const path of [pathFor(key), pathFor(key) + "/record-1"]) {
        for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
          expect(workspaceApiKeyScope(method, path)).toBeNull();
          expect(() => authorizeWorkspaceApiKey({ ...principal, apiKeyScopes: [...principal.apiKeyScopes] }, "ws_voice_boundary", method, path)).toThrow("authenticated user session");
        }
        for (const method of ["GET", "HEAD"]) expect(workspaceApiKeyScope(method, path)).toBe("workspace:read");
      }
    }
  });

  it("preserves the existing provider-reference configuration path", async () => {
    const objectKey = "voice_provider_reference";
    const path = pathFor(objectKey);
    const params = paramsFor(objectKey);
    expect(workspaceApiKeyScope("POST", path)).toBe("records:write");
    expect((await createRecord(request(path, "POST", { provider: "retell" }), params.collection)).status).toBe(201);
    expect((await updateRecord(request(path + "/record-1", "PUT", { status: "inactive" }), params.item)).status).toBe(200);
    expect((await deleteRecord(request(path + "/record-1", "DELETE"), params.item)).status).toBe(200);
    expect((await patchRecord(request(path + "/record-1", "PATCH", { action: "restore" }), params.item)).status).toBe(200);
  });
});
