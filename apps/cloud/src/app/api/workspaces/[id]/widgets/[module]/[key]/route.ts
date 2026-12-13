import { NextRequest } from "next/server";
import { resolveWidgetsBatch, workspaceReadScope } from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { successResponse, handleError, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

// GET /api/workspaces/[id]/widgets/[module]/[key]
// Returns widget data for a single widget instance.
// Query params:
//   - instance: widget instance key (defaults to "default")
//   - zone: zone the widget is in (for resolving config override)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; module: string; key: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, module: moduleId, key: widgetKey } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "viewer");

    const url = new URL(request.url);
    const instance = url.searchParams.get("instance") ?? "default";
    const zone = url.searchParams.get("zone") ?? "";
    const [result] = await resolveWidgetsBatch(workspaceId, [
      { moduleId, widgetKey, instance, zone },
    ], await workspaceReadScope(workspaceId, ctx));
    if (!result.ok) throw new Error(result.error);
    const { widget, data, sub, events } = result;
    return successResponse(
      events ? { widget, data: { kind: "activity_feed", events } } : { widget, data, sub },
      200,
      ctx.requestId
    );
  } catch (e) {
    return handleError(e, requestId);
  }
}
