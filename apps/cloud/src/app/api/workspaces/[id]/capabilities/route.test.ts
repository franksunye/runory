import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError, createRequestContext } from "@runory/platform-core";
import { workspaceApiKeyScope } from "@/lib/api-key-policy";

const { context, modules, packs, inventory, resolvePlan, permission } = vi.hoisted(() => ({
  context: vi.fn(), modules: vi.fn(), packs: vi.fn(), inventory: vi.fn(), resolvePlan: vi.fn(), permission: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireWorkspaceContext: context }));
vi.mock("@runory/platform-core", async original => ({
  ...await original<typeof import("@runory/platform-core")>(),
  getInstallations: modules,
  getInstalledPacks: packs,
  getWorkspaceCommandContractInventory: inventory,
  resolveWorkspaceCommandPlan: resolvePlan,
  hasBusinessPermission: permission,
}));
import { GET } from "./route";

const request = () => new NextRequest("http://localhost/api/workspaces/acme/capabilities");
const params = { params: Promise.resolve({ id: "acme" }) };
const contract = {
  key: "quote.approve", contractVersion: "1.0.0", aggregate: "quote", operation: "transition",
  permission: "quote.approve", allowedActorTypes: ["user"], transition: { from: ["pending"], to: "approved" },
  requiresModules: [{ id: "runory.quote", version: "^1.0.0" }],
};

describe("installed capability discovery boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    context.mockResolvedValue({ workspaceId: "resolved-ws", ctx: createRequestContext({
      workspaceId: "resolved-ws", workspaceRole: "admin", principal: {
        userId: "owner", email: null, displayName: "Owner", authMethod: "api_key",
        apiKeyScopes: ["workspace:read"], apiKeyWorkspaceId: "resolved-ws",
      },
    }) });
    modules.mockResolvedValue([{ moduleId: "runory.quote", moduleVersion: "1.2.0", status: "installed" }]);
    packs.mockResolvedValue([{ packId: "sales-quote-pack", packVersion: "1.1.0", demoDataStatus: "none", installErrorMessage: "private diagnostic" }]);
    inventory.mockResolvedValue([{ commandKey: "quote.approve", providers: [{ capability: "quote.approval", resolvedVersion: "1.0.0" }] }]);
    resolvePlan.mockResolvedValue({ source: { kind: "module", id: "runory.quote", version: "1.2.0" }, contract, effects: [{
      requirement: { capability: "quote.approval", version: "^1.0.0", consistency: "atomic" },
      provider: { version: "1.0.0" },
    }] });
    permission.mockResolvedValue(true);
  });

  it("uses resolved workspace snapshots and separates discovery from execution prerequisites", async () => {
    expect(workspaceApiKeyScope("GET", request().nextUrl.pathname)).toBe("workspace:read");
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const { data } = await response.json();
    expect(data.workspaceId).toBe("resolved-ws");
    expect(data.modules[0].moduleVersion).toBe("1.2.0");
    expect(data.packs).toEqual([{ packId: "sales-quote-pack", packVersion: "1.1.0", demoDataStatus: "none" }]);
    expect(data.commands[0]).toMatchObject({
      contract, source: { version: "1.2.0" }, authorizationPrerequisites: {
        actorTypeAllowed: false, businessPermissionGranted: true, workspaceAllowsWrite: true, credentialAllowsWrite: false,
      },
    });
    expect(data.limits).toMatchObject({ discoveryOnly: true, completeCommandInputSchemas: false });
    for (const read of [modules, packs, inventory]) expect(read).toHaveBeenCalledWith("resolved-ws");
    expect(resolvePlan).toHaveBeenCalledWith("resolved-ws", "quote.approve");
  });

  it.each([new AuthenticationError(), new AuthorizationError()])("does not disclose installed assets before authorization: %s", async error => {
    context.mockRejectedValue(error);
    const response = await GET(request(), params);
    expect(response.status).toBe(error instanceof AuthenticationError ? 401 : 403);
    expect((await response.json()).data).toBeUndefined();
    for (const read of [modules, packs, inventory, resolvePlan]) expect(read).not.toHaveBeenCalled();
  });

  it("fails closed when a persisted contract cannot resolve its installed dependencies", async () => {
    resolvePlan.mockRejectedValue(new Error("Required installed module is missing"));
    const response = await GET(request(), params);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect((await response.json()).data).toBeUndefined();
  });

  it("reports revoked business permission independently of credential scope", async () => {
    permission.mockResolvedValue(false);
    const response = await GET(request(), params);
    expect((await response.json()).data.commands[0].authorizationPrerequisites.businessPermissionGranted).toBe(false);
  });
});
