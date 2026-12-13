import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { cloudMeasurementEnabled, CLOUD_HOST, MILESTONE_HEADER } from "./cloud-measurement";
import { fetchWithMilestone } from "./cloud-measurement-client";
import { accountMilestone } from "./cloud-measurement-server";

const hosted = { NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production" };
const origin = "https://" + CLOUD_HOST;
const optedIn = { [MILESTONE_HEADER]: "request" };
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("hosted Cloud measurement", () => {
  it("keeps Vercel previews, self-host, local verification and the protected Demo free of tag permissions", () => {
    expect(cloudMeasurementEnabled(hosted)).toBe(true);
    for (const overrides of [
      { VERCEL_ENV: "preview" }, { VERCEL: undefined }, { NODE_ENV: "test" }, { RUNORY_DEMO_ENABLED: "true" },
      { RUNORY_SELF_HOST_CANDIDATE: "1" }, { RUNORY_ISOLATED_VERIFICATION: "true" }, { PLATFORM_DEPLOYMENT_MODE: "local" },
    ]) expect(cloudMeasurementEnabled({ ...hosted, ...overrides })).toBe(false);
    for (const [key, value] of Object.entries(hosted)) vi.stubEnv(key, value);
    const policy = (base: string) => middleware(new NextRequest(base + "/en/login")).headers.get("Content-Security-Policy");
    expect(policy(origin)).toContain("https://www.googletagmanager.com");
    expect(policy(origin)).toContain("https://*.google-analytics.com");
    expect(policy("https://demo.getrunory.com")).not.toContain("googletagmanager");
    vi.stubEnv("RUNORY_DEMO_ENABLED", "true");
    expect(policy(origin)).not.toContain("googletagmanager");
  });

  it("excludes non-Cloud and unconsented requests, internal accounts and test identities", () => {
    for (const [key, value] of Object.entries(hosted)) vi.stubEnv(key, value);
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "admin@fixture.tenant");
    const response = (base: string, headers: HeadersInit, email: string) => {
      const reply = new Response();
      accountMilestone(new NextRequest(base, { headers }), reply, email, "login");
      return reply.headers.get(MILESTONE_HEADER);
    };
    expect(response(origin, {}, "owner@fixture.tenant")).toBeNull();
    expect(response("https://preview.example", optedIn, "owner@fixture.tenant")).toBeNull();
    for (const email of ["admin@fixture.tenant", "owner@example.com", "team@getrunory.com", "user@domain.test", ""]) {
      expect(response(origin, optedIn, email)).toBeNull();
    }
    expect(response(origin, optedIn, "owner@fixture.tenant")).toBe("login");
  });

  it("requires consent at request and response, a matching route, and a successful, allowlisted milestone", async () => {
    const track = vi.fn();
    const enabled = vi.fn(() => true);
    vi.stubGlobal("window", { runoryAnalyticsEnabled: enabled, runoryTrack: track });
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response("{}", { headers: { [MILESTONE_HEADER]: "sign_up" } }));
    vi.stubGlobal("fetch", send);
    const verify = () => fetchWithMilestone("/api/auth/verify-otp", { method: "POST", body: "private", headers: { "X-Test": "kept" } });
    enabled.mockReturnValueOnce(false);
    await verify();
    expect(new Headers(send.mock.calls[0][1].headers).has(MILESTONE_HEADER)).toBe(false);
    enabled.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await verify();
    await fetchWithMilestone("/api/workspaces", { method: "POST" });
    await fetchWithMilestone("/api/auth/verify-otp", { method: "GET" });
    send.mockResolvedValueOnce(new Response("{}", { status: 403, headers: { [MILESTONE_HEADER]: "sign_up" } }));
    await verify();
    expect(track).not.toHaveBeenCalled();
    await verify();
    const headers = new Headers(send.mock.calls.at(-1)![1].headers);
    expect(headers.get(MILESTONE_HEADER)).toBe("request");
    expect(headers.get("X-Test")).toBe("kept");
    expect(track.mock.calls).toEqual([["sign_up"]]);
    track.mockImplementationOnce(() => { throw new Error("blocked"); });
    expect((await verify()).ok).toBe(true);
  });
});
