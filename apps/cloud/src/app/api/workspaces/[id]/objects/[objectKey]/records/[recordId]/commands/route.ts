import { NextRequest } from "next/server";
import {
  canAccessWorkspace,
  getRecord,
  hasBusinessPermission,
  resolveRecordCommands,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import {
  successResponse,
  handleError,
  notFound,
  getOrCreateRequestId,
} from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/workspaces/[id]/objects/[objectKey]/records/[recordId]/commands
 *
 * The Commands this record admits for this caller, derived from the Command
 * Contracts the Workspace was provisioned with. Surfaces render what they are
 * given rather than restating the state machine, so the office, the field app
 * and the portal cannot disagree with each other or with the runtime.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; objectKey: string; recordId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, objectKey, recordId } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "viewer");

    const record = await getRecord(workspaceId, objectKey, recordId, {
      visibilityScope: ctx.principal ? {
        userId: ctx.principal.userId,
        role: ctx.workspaceRole,
        organizationRole: ctx.organizationRole,
      } : undefined,
    });
    if (!record) {
      return notFound(`Record ${recordId} not found`, ctx.requestId);
    }

    const actorType = ctx.principal?.authMethod === "api_key" ? "api_key" : "user";
    const canRequestWrite = canAccessWorkspace(ctx, "write")
      && (actorType !== "api_key" || ctx.principal?.apiKeyScopes?.includes("records:write") === true);
    const commands = await resolveRecordCommands(workspaceId, objectKey, record, {
      actorType,
      hasPermission: (permission) => canRequestWrite ? hasBusinessPermission(ctx, permission) : Promise.resolve(false),
    });
    return successResponse({ commands }, 200, ctx.requestId, "private, no-store");
  } catch (e) {
    return handleError(e, requestId);
  }
}
