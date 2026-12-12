import { describe, expect, it } from "vitest";
import { isDemoDestination } from "./demo-navigation";

describe("Demo entry destinations", () => {
  it("accepts the workspace and its supported role entry points", () => {
    for (const suffix of ["", "/calls", "/my-work", "/companies", "/work-orders", "/work-orders/rec_real-record?tab=handoff"]) {
      expect(isDemoDestination(`/w/acme-demo${suffix}`, "acme-demo")).toBe(true);
    }
  });
  it("rejects other tenants, external destinations, extra queries and encoded traversal", () => {
    for (const path of [
      "/w/another-workspace/calls", "https://evil.invalid/w/acme-demo", "//evil.invalid/w/acme-demo",
      "/w/acme-demo/../platform", "/w/acme-demo/settings", "/w/acme-demo/calls?next=https://evil.invalid",
      "/w/acme-demo/work-orders/%2f..%2fplatform?tab=handoff", "/w/acme-demo/work-orders/record?tab=handoff&next=/platform",
      "/w/acme-demo/work-orders/record?tab=handoff#other", "/w/acme-demo/work-orders/record\\?tab=handoff",
    ]) expect(isDemoDestination(path, "acme-demo")).toBe(false);
    expect(isDemoDestination("/w/acme/demo/calls", "acme/demo")).toBe(false);
  });
});
