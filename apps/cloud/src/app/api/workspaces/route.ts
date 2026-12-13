import { accountMilestone } from "@/lib/cloud-measurement-server";
import { NextRequest } from "next/server";
import { createWorkspace, listUserWorkspaces, enforceQuota, resolveApiKey, requireApiKeyScope, AuthenticationError } from "@runory/platform-core";
import { getRequestActor, requirePrincipal, requestApiKeyToken } from "@/lib/auth";
import { successResponse, handleError, invalidInput, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

// GET /api/workspaces — list workspaces accessible to the current user
export async function GET(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    // A workspace key can discover only its own workspace, even when its
    // creator belongs to other organizations. Never widen it to a user session.
    const token = requestApiKeyToken(request);
    if (token !== null) {
      const key = await resolveApiKey(token);
      if (!key) throw new AuthenticationError("Invalid or expired API key");
      requireApiKeyScope(key.principal, "workspace:read", key.workspaceId);
      const workspaces = await listUserWorkspaces(key.principal.userId, key.workspaceId);
      return successResponse({ workspaces }, 200, requestId);
    }
    const principal = await requirePrincipal(request);
    const workspaces = await listUserWorkspaces(principal.userId);
    return successResponse({ workspaces }, 200, requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}

export async function POST(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const body = (await request.json()) as { name?: string; templateId?: string; organizationId?: string };
    if (!body.name || typeof body.name !== "string") {
      return invalidInput("name is required", requestId);
    }
    if (body.organizationId) await enforceQuota(body.organizationId, "workspaces");
    const actor = await getRequestActor(request);
    const workspace = await createWorkspace(body.name, body.templateId, actor);
    const response = successResponse(workspace, 201, requestId);
    // The automatic default workspace belongs to sign_up, not this explicit action.
    accountMilestone(request, response, actor.email, "workspace_created");
    return response;
  } catch (e) {
    return handleError(e, requestId);
  }
}
