import { after, NextRequest } from "next/server";
import { getDemoSessionMetadata, isDemoDeploymentConfigured, isDemoWorkspaceIdentity, refreshDemoOperatingWindow } from "@runory/platform-core";
import { requestApiKeyToken, requireWorkspaceContext } from "@/lib/auth";
import { forbidden, getOrCreateRequestId, handleError, notFound, successResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** An authenticated, same-origin Demo visit may request bounded maintenance.
 * The daily fence and all project/instance checks remain inside the worker.
 * A slow refresh cannot block role entry, and a stopped worker is resumable. */
export async function POST(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  if (!isDemoDeploymentConfigured()) return notFound("Demo is not available", requestId);
  try {
    if (requestApiKeyToken(request) !== null) return forbidden("Demo maintenance requires its fixed role session", requestId);
    const metadata = await getDemoSessionMetadata();
    const { ctx, workspaceId } = await requireWorkspaceContext(request, metadata.workspaceId, "viewer");
    if (!ctx.principal || !await isDemoWorkspaceIdentity(ctx.principal.userId, workspaceId)) {
      return forbidden("Demo maintenance requires its fixed role session", requestId);
    }
    if (!metadata.freshness || metadata.freshness.status === "current") {
      return successResponse({ status: "current" }, 200, requestId, "no-store");
    }
    after(async () => {
      try { await refreshDemoOperatingWindow(); }
      catch { console.warn(JSON.stringify({ operation: "demo-operating-refresh", status: "DEFERRED" })); }
    });
    return successResponse({ status: "refreshing" }, 202, requestId, "no-store");
  } catch (error) { return handleError(error, requestId); }
}
