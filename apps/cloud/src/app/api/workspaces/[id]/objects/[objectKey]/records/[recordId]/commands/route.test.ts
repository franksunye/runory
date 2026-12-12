import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestContext, type Principal, type RecordCommandContext } from "@runory/platform-core";

const { context, record, commands, permission } = vi.hoisted(() => ({
  context: vi.fn(), record: vi.fn(), commands: vi.fn(), permission: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireWorkspaceContext: context }));
vi.mock("@runory/platform-core", async original => ({
  ...await original<typeof import("@runory/platform-core")>(),
  getRecord: record, resolveRecordCommands: commands, hasBusinessPermission: permission,
}));
import { GET } from "./route";

const request = () => new NextRequest("http://localhost/api/workspaces/acme/objects/quote/records/q-1/commands");
const params = { params: Promise.resolve({ id: "acme", objectKey: "quote", recordId: "q-1" }) };
function principal(authMethod: Principal["authMethod"], scopes: string[] = []): Principal {
  return { userId: "caller", email: null, displayName: "Caller", authMethod, apiKeyScopes: scopes };
}
function authorize(actor: Principal, workspaceRole: "member" | "viewer" = "member") {
  context.mockResolvedValue({ workspaceId: "resolved-ws", ctx: createRequestContext({
    workspaceId: "resolved-ws", workspaceRole, principal: actor,
  }) });
}

describe("record command discovery authority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authorize(principal("api_key", ["workspace:read", "records:write"]));
    record.mockResolvedValue({ id: "q-1", status: "pending" });
    commands.mockResolvedValue([]);
    permission.mockResolvedValue(true);
  });

  it("passes the API-key actor type to the shared resolver instead of impersonating a human", async () => {
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const commandContext: RecordCommandContext = commands.mock.calls[0][3];
    expect(commandContext.actorType).toBe("api_key");
    expect(await commandContext.hasPermission("quote.approve")).toBe(true);
    expect(record).toHaveBeenCalledWith("resolved-ws", "quote", "q-1", { visibilityScope: {
      userId: "caller", role: "member", organizationRole: null,
    } });
  });

  it.each([
    { actor: principal("api_key", ["workspace:read"]), role: "member" as const },
    { actor: principal("api_key", ["workspace:read", "records:write"]), role: "viewer" as const },
  ])("does not advertise write permissions beyond the credential or membership ceiling", async ({ actor, role }) => {
    authorize(actor, role);
    await GET(request(), params);
    const commandContext: RecordCommandContext = commands.mock.calls[0][3];
    expect(await commandContext.hasPermission("quote.approve")).toBe(false);
    expect(permission).not.toHaveBeenCalled();
  });

  it("preserves a human session's actor type and business permission check", async () => {
    authorize(principal("session"));
    permission.mockResolvedValue(false);
    await GET(request(), params);
    const commandContext: RecordCommandContext = commands.mock.calls[0][3];
    expect(commandContext.actorType).toBe("user");
    expect(await commandContext.hasPermission("quote.approve")).toBe(false);
  });

  it("never resolves commands for a record outside the caller's visibility", async () => {
    record.mockResolvedValue(null);
    const response = await GET(request(), params);
    expect(response.status).toBe(404);
    expect(commands).not.toHaveBeenCalled();
  });
});
