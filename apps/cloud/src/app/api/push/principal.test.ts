import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { membership, customerSession, workspaceAuth } = vi.hoisted(() => ({
  membership: vi.fn(), customerSession: vi.fn(), workspaceAuth: vi.fn(),
}));
vi.mock("@runory/platform-core", async (importOriginal) => ({
  ...await importOriginal<typeof import("@runory/platform-core")>(),
  queryOne: membership,
  resolveCustomerAccessSession: customerSession,
}));
vi.mock("@/lib/auth", () => ({ requireWorkspaceContext: workspaceAuth }));
import { AuthenticationError, CUSTOMER_ACCESS_COOKIE_NAME } from "@runory/platform-core";
import { resolvePushPrincipal } from "./_principal";

function request(query = "?w=selected-workspace") {
  return new NextRequest(`http://localhost/api/push/status${query}`, {
    headers: { cookie: `${CUSTOMER_ACCESS_COOKIE_NAME}=synthetic-customer-session` },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  customerSession.mockResolvedValue({ id: "grant-other", workspace_id: "customer-workspace" });
  workspaceAuth.mockResolvedValue({ workspaceId: "selected-workspace", ctx: { requestId: "principal-test", principal: { userId: "member-user" } } });
  membership.mockResolvedValue({ id: "selected-membership" });
});

describe("push principal selection", () => {
  it("uses the explicitly selected workspace even when a customer session also exists", async () => {
    expect(await resolvePushPrincipal(request())).toMatchObject({
      workspaceId: "selected-workspace", principalType: "workspace_membership", principalId: "selected-membership",
    });
    expect(customerSession).not.toHaveBeenCalled();
    expect(workspaceAuth).toHaveBeenCalledWith(expect.any(NextRequest), "selected-workspace", "viewer");
  });

  it("does not fall back to the customer cookie when workspace membership is absent", async () => {
    await expect(resolvePushPrincipal(request("?w="))).rejects.toThrow("Workspace reference");
    membership.mockResolvedValue(null);
    await expect(resolvePushPrincipal(request())).rejects.toThrow("Active workspace membership not found");
    expect(customerSession).not.toHaveBeenCalled();
    workspaceAuth.mockRejectedValue(new AuthenticationError("Workspace access denied"));
    await expect(resolvePushPrincipal(request())).rejects.toThrow("Workspace access denied");
    expect(customerSession).not.toHaveBeenCalled();
  });

  it("retains customer-only behavior when no workspace is selected", async () => {
    expect(await resolvePushPrincipal(request(""))).toMatchObject({
      workspaceId: "customer-workspace", principalType: "customer_access_grant", principalId: "grant-other",
    });
    expect(workspaceAuth).not.toHaveBeenCalled();
    expect(membership).not.toHaveBeenCalled();
  });

  it("rejects missing membership context and an invalid customer session", async () => {
    customerSession.mockResolvedValue(null);
    await expect(resolvePushPrincipal(request(""))).rejects.toThrow("Workspace reference");
  });
});
