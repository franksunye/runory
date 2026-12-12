import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createDemoSession, getDemoSessionMetadata, isDemoDeploymentConfigured, DemoUnavailableError } from "@runory/platform-core";
import { GET, POST } from "@/app/api/demo/session/route";
import { middleware } from "@/middleware";

vi.mock("@runory/platform-core", async importOriginal => {
  const original = await importOriginal<typeof import("@runory/platform-core")>();
  return { ...original, createDemoSession: vi.fn(), getDemoSessionMetadata: vi.fn(), isDemoDeploymentConfigured: vi.fn() };
});

function request(body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://runory-demo.vercel.app/api/demo/session", {
    method: body === undefined ? "GET" : "POST",
    headers: { host: "runory-demo.vercel.app", origin: "https://runory-demo.vercel.app", "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.mocked(isDemoDeploymentConfigured).mockReturnValue(true);
  vi.mocked(getDemoSessionMetadata).mockResolvedValue({ enabled: true, instanceId: "demo-test", workspaceId: "ws_demo", workspaceSlug: "runory-demo", workspaceName: "Runory Demo", sessionTtlSeconds: 3600, roles: [] });
  vi.mocked(createDemoSession).mockResolvedValue({ role: "owner", workspaceId: "ws_demo", workspaceSlug: "runory-demo", redirectPath: "/w/runory-demo", expiresAt: "2026-12-12T12:00:00.000Z", principal: { userId: "usr_demo_owner", displayName: "Demo Owner" }, sessionToken: "a".repeat(64) });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("protected Demo session route", () => {
  it("stays unavailable outside the explicit Demo deployment without reading its database", async () => {
    vi.mocked(isDemoDeploymentConfigured).mockReturnValue(false);
    expect((await GET(request())).status).toBe(404);
    expect((await POST(request({ role: "owner" }))).status).toBe(404);
    expect(getDemoSessionMetadata).not.toHaveBeenCalled();
    expect(createDemoSession).not.toHaveBeenCalled();
  });

  it("serves guarded metadata without caching and hides a missing/unready marker", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(getDemoSessionMetadata).toHaveBeenCalledOnce();
    vi.mocked(getDemoSessionMetadata).mockRejectedValue(new DemoUnavailableError());
    expect((await GET(request())).status).toBe(404);
  });

  it.each([{ role: "stranger" }, { role: "owner", userId: "real-owner" }, { role: "owner", workspaceId: "real-workspace" }, { role: "owner", redirect: "https://outside.invalid" }, {}])("rejects identities, workspaces or redirects supplied by the caller: %j", async body => {
    expect((await POST(request(body))).status).toBe(400);
    expect(createDemoSession).not.toHaveBeenCalled();
  });

  it("never converts a Bearer API key or malformed authorization to an Owner cookie", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect((await POST(request({ role: "owner" }, { authorization: "Bearer some-api-key" }))).status).toBe(403);
      expect((await POST(request({ role: "owner" }, { authorization: "Basic malformed" }))).status).toBe(401);
      expect(createDemoSession).not.toHaveBeenCalled();
    } finally { consoleError.mockRestore(); }
  });

  it("sets only the ordinary secure, HttpOnly one-hour session and never exposes the token in JSON", async () => {
    const response = await POST(request({ role: "owner" }, { cookie: `platform_session=${"b".repeat(64)}` }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const cookie = response.headers.get("set-cookie");
    expect(cookie).toContain("platform_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("Max-Age=3600");
    expect(cookie?.toLowerCase()).toContain("samesite=lax");
    expect(await response.text()).not.toContain("a".repeat(64));
    expect(createDemoSession).toHaveBeenCalledWith("owner", expect.objectContaining({ previousToken: "b".repeat(64) }));
  });

  it("retains middleware's same-origin rejection for the new endpoint", () => {
    expect(middleware(request({ role: "owner" }, { origin: "https://outside.invalid" })).status).toBe(403);
    expect(middleware(request({ role: "owner" })).status).toBe(200);
  });
});
