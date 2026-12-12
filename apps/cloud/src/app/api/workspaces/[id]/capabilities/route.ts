import { NextRequest } from "next/server";
import {
  canAccessWorkspace,
  getInstallations,
  getInstalledPacks,
  getWorkspaceCommandContractInventory,
  hasBusinessPermission,
  resolveWorkspaceCommandPlan,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { successResponse, handleError, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Read exact installed assets and contracts, never infer execution authority. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "viewer");
    const actorType = ctx.principal?.authMethod === "api_key" ? "api_key" : "user";
    const credentialAllowsWrite = actorType !== "api_key"
      || ctx.principal?.apiKeyScopes?.includes("records:write") === true;
    const [modules, packs, inventory] = await Promise.all([
      getInstallations(workspaceId),
      getInstalledPacks(workspaceId),
      getWorkspaceCommandContractInventory(workspaceId),
    ]);
    const permissions = new Map<string, boolean>();
    const commands = [];
    for (const entry of inventory) {
      // Resolve the persisted snapshot, including installed module requirements
      // and providers. A missing/invalid dependency fails discovery closed.
      const plan = await resolveWorkspaceCommandPlan(workspaceId, entry.commandKey);
      if (!permissions.has(plan.contract.permission)) {
        permissions.set(plan.contract.permission, await hasBusinessPermission(ctx, plan.contract.permission));
      }
      commands.push({
        source: plan.source,
        contract: plan.contract,
        providers: plan.effects.map(({ requirement, provider }) => ({
          capability: requirement.capability,
          requiredVersion: requirement.version,
          resolvedVersion: provider.version,
          consistency: requirement.consistency,
        })),
        authorizationPrerequisites: {
          actorTypeAllowed: plan.contract.allowedActorTypes.includes(actorType),
          businessPermissionGranted: permissions.get(plan.contract.permission) === true,
          workspaceAllowsWrite: canAccessWorkspace(ctx, "write"),
          credentialAllowsWrite,
        },
      });
    }
    return successResponse({
      schemaVersion: "1.0",
      workspaceId,
      actorType,
      modules: modules.map(({ moduleId, moduleVersion, packId, status }) => ({ moduleId, moduleVersion, packId, status })),
      packs: packs.map(({ packId, packVersion, demoDataStatus }) => ({ packId, packVersion, demoDataStatus })),
      commands,
      limits: {
        discoveryOnly: true,
        completeCommandInputSchemas: false,
        executionAuthorization: "Rechecked by the command runtime; record state, visibility, assignment and human approval may add restrictions.",
        recordDiscovery: "Use record.commands for a visible record's current command surface. Discovery does not add an MCP execution tool.",
      },
    }, 200, ctx.requestId, "private, no-store");
  } catch (error) {
    return handleError(error, requestId);
  }
}
