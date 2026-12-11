import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceApiKeyScope } from "@/lib/api-key-policy";

const { resolveContext, act, read } = vi.hoisted(() => ({
  resolveContext: vi.fn(), act: vi.fn(), read: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireWorkspaceContext: resolveContext }));
vi.mock("@runory/platform-core", async (original) => ({
  ...await original<typeof import("@runory/platform-core")>(),
  getFieldHandoff: read,
  actOnFieldHandoff: act,
}));

import { GET, POST } from "./route";

const path = "/api/workspaces/acme/work-orders/wo-1/handoff";
const params = { params: Promise.resolve({ id: "acme", workOrderId: "wo-1" }) };
const request = (body: unknown) => new NextRequest("http://localhost" + path, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("customer handoff HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveContext.mockResolvedValue({ ctx: { principal: { authMethod: "api_key" }, requestId: "req-1" }, workspaceId: "ws" });
    read.mockResolvedValue({ sources: [], drafts: [] });
    act.mockResolvedValue({ sources: [], drafts: [] });
  });
  it("reads from the resolved workspace without caching private notes", async () => {
    const response = await GET(new NextRequest("http://localhost" + path), params);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ requestId: "req-1" }), "wo-1");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });
  it("allows a write-scoped key to request preparation from one evidence ID", async () => {
    expect(workspaceApiKeyScope("POST", path)).toBe("records:write");
    expect(workspaceApiKeyScope("DELETE", path)).toBeNull();
    const action = { action: "prepare", submissionId: "src" };
    expect((await POST(request(action), params)).status).toBe(200);
    expect(act).toHaveBeenCalledWith(expect.anything(), "wo-1", action);
  });
  it.each(["save", "publish"])("requires a human session for %s even with a write key", async (action) => {
    const response = await POST(request({ action, submissionId: "src", expectedVersion: 1, summary: "Changed seal", resolution: "" }), params);
    expect(response.status).toBe(403);
    expect(act).not.toHaveBeenCalled();
  });
  it("keeps customer-visible reports behind a human session on generic record writes", () => {
    for (const key of ["service_report", "service%5Freport"]) {
      const collection = `/api/workspaces/acme/objects/${key}/records`;
      expect(workspaceApiKeyScope("GET", collection)).toBe("workspace:read");
      expect(workspaceApiKeyScope("POST", collection)).toBeNull();
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        expect(workspaceApiKeyScope(method, collection + "/report-1")).toBeNull();
      }
    }
  });
  it("rejects an incomplete revision or an unrecognized action before writing", async () => {
    for (const invalid of [{ action: "publish", submissionId: "src" }, { action: "prepare", submissionId: "src", summary: "unverified" }]) {
      expect((await POST(request(invalid), params)).status).toBe(400);
    }
    expect(act).not.toHaveBeenCalled();
  });
});
