import { NextRequest } from "next/server";
import { z } from "zod";
import { actOnCallFollowUps, getCallFollowUps } from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { forbidden, getOrCreateRequestId, handleError, invalidInput, successResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; callId: string }> };
const status = z.enum(["open", "in_progress", "completed", "cancelled"]);
const schema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), requestKey: z.string().regex(/^[a-zA-Z0-9-]{16,80}$/), reason: z.string().trim().min(1).max(1000),
    priority: z.enum(["low", "medium", "high", "urgent"]), callbackWindow: z.string().trim().max(200).optional() }),
  z.strictObject({ action: z.literal("status"), followUpId: z.string().min(1), expectedStatus: status, status: z.enum(["in_progress", "completed", "cancelled"]) }),
]);

export async function GET(request: NextRequest, { params }: RouteContext) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, callId } = await params;
    const { ctx } = await requireWorkspaceContext(request, id, "viewer");
    return successResponse(await getCallFollowUps(ctx, callId), 200, ctx.requestId, "private, no-store");
  } catch (error) { return handleError(error, requestId); }
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, callId } = await params;
    const { ctx } = await requireWorkspaceContext(request, id, "member");
    if (ctx.principal?.authMethod === "api_key") return forbidden("A signed-in call reviewer is required.", ctx.requestId);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return invalidInput("Invalid follow-up action.", ctx.requestId);
    return successResponse(await actOnCallFollowUps(ctx, callId, parsed.data), 200, ctx.requestId, "private, no-store");
  } catch (error) { return handleError(error, requestId); }
}
