import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceApiKeyScope } from "@/lib/api-key-policy";
const { resolveContext, read, act } = vi.hoisted(() => ({ resolveContext: vi.fn(), read: vi.fn(), act: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireWorkspaceContext: resolveContext }));
vi.mock("@runory/platform-core", async original => ({ ...await original<typeof import("@runory/platform-core")>(), getCallFollowUps: read, actOnCallFollowUps: act }));
import { GET, POST } from "./route";
const path = "/api/workspaces/acme/calls/call-1/follow-ups";
const params = { params: Promise.resolve({ id: "acme", callId: "call-1" }) };
const request = (body: unknown) => new NextRequest("http://localhost" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("call follow-up HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveContext.mockResolvedValue({ ctx: { requestId: "req-review", principal: { authMethod: "session" } } });
    read.mockResolvedValue({ canManage: true, items: [] }); act.mockResolvedValue({ canManage: true, items: [] });
  });
  it("reads private follow-ups for the requested call", async () => {
    const response = await GET(new NextRequest("http://localhost" + path), params);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ requestId: "req-review" }), "call-1");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("requires a session for human follow-up writes", async () => {
    expect(workspaceApiKeyScope("POST", path)).toBeNull();
    resolveContext.mockResolvedValue({ ctx: { requestId: "req-review", principal: { authMethod: "api_key" } } });
    expect((await POST(request({ action: "create" }), params)).status).toBe(403);
    expect(act).not.toHaveBeenCalled();
  });
  it("requires a bounded action and rejects client-supplied identity", async () => {
    for (const body of [{ action: "create", reason: "" }, { action: "status", followUpId: "f1", status: "completed" },
      { action: "create", requestKey: "follow-up-request-0001", reason: "Call back", priority: "high", userId: "someone-else" }]) {
      expect((await POST(request(body), params)).status).toBe(400);
    }
    expect(act).not.toHaveBeenCalled();
  });
  it("passes a status change with its expected state through the governed service", async () => {
    const action = { action: "status", followUpId: "f1", expectedStatus: "open", status: "completed" };
    expect((await POST(request(action), params)).status).toBe(200);
    expect(act).toHaveBeenCalledWith(expect.anything(), "call-1", action);
  });
});
