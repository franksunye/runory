import { after } from "next/server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDemoSessionMetadata, isDemoDeploymentConfigured, isDemoWorkspaceIdentity, refreshDemoOperatingWindow } from "@runory/platform-core";
import { requestApiKeyToken, requireWorkspaceContext } from "@/lib/auth";
import { POST } from "@/app/api/demo/refresh/route";
import { middleware } from "@/middleware";

vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requestApiKeyToken: vi.fn(), requireWorkspaceContext: vi.fn() }));
vi.mock("@runory/platform-core", async original => ({ ...await original<typeof import("@runory/platform-core")>(),
  getDemoSessionMetadata: vi.fn(), isDemoDeploymentConfigured: vi.fn(), isDemoWorkspaceIdentity: vi.fn(), refreshDemoOperatingWindow: vi.fn(),
}));
const request = () => new NextRequest("https://demo.test/api/demo/refresh", { method: "POST", headers: { host: "demo.test", origin: "https://demo.test" } });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isDemoDeploymentConfigured).mockReturnValue(true);
  vi.mocked(requestApiKeyToken).mockReturnValue(null);
  vi.mocked(isDemoWorkspaceIdentity).mockResolvedValue(true);
  vi.mocked(requireWorkspaceContext).mockResolvedValue({ workspaceId: "ws_demo", ctx: { principal: { userId: "fixed-viewer" } } } as Awaited<ReturnType<typeof requireWorkspaceContext>>);
  vi.mocked(getDemoSessionMetadata).mockResolvedValue({ enabled: true, instanceId: "demo", workspaceId: "ws_demo", workspaceSlug: "demo", workspaceName: "Acme", roles: [], sessionTtlSeconds: 3600,
    freshness: { status: "stale", businessDate: "2026-12-12", timeZone: "Asia/Shanghai", lastUpdatedAt: null } });
  vi.mocked(refreshDemoOperatingWindow).mockResolvedValue({ status: "REFRESHED", addedVisits: 5 });
});
describe("isolated Demo refresh entry", () => {
  it("never connects outside Demo or accepts an API key", async () => {
    vi.mocked(isDemoDeploymentConfigured).mockReturnValue(false);
    expect((await POST(request())).status).toBe(404);
    expect(getDemoSessionMetadata).not.toHaveBeenCalled();
    vi.mocked(isDemoDeploymentConfigured).mockReturnValue(true);
    vi.mocked(requestApiKeyToken).mockReturnValue("key");
    expect((await POST(request())).status).toBe(403);
    expect(getDemoSessionMetadata).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });
  it("requires the ordinary session and an exact fixed Demo identity", async () => {
    vi.mocked(isDemoWorkspaceIdentity).mockResolvedValue(false);
    expect((await POST(request())).status).toBe(403);
    expect(requireWorkspaceContext).toHaveBeenCalledWith(expect.anything(), "ws_demo", "viewer");
    expect(isDemoWorkspaceIdentity).toHaveBeenCalledWith("fixed-viewer", "ws_demo");
    expect(after).not.toHaveBeenCalled();
  });
  it("returns before the bounded worker runs and leaves its daily fence authoritative", async () => {
    const response = await POST(request());
    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(refreshDemoOperatingWindow).not.toHaveBeenCalled();
    const callback = vi.mocked(after).mock.calls[0][0] as () => Promise<void>;
    await callback();
    expect(refreshDemoOperatingWindow).toHaveBeenCalledOnce();
  });
  it("does not enqueue work for a current day and retains same-origin protection", async () => {
    const metadata = await getDemoSessionMetadata();
    vi.mocked(getDemoSessionMetadata).mockResolvedValue({ ...metadata, freshness: { ...metadata.freshness!, status: "current" } });
    expect((await POST(request())).status).toBe(200);
    expect(after).not.toHaveBeenCalled();
    const crossOrigin = new NextRequest("https://demo.test/api/demo/refresh", { method: "POST", headers: { host: "demo.test", origin: "https://outside.test" } });
    expect(middleware(crossOrigin).status).toBe(403);
  });
});
