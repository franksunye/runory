import { NextRequest } from "next/server";
import { z } from "zod";
import { actOnFieldHandoff, getFieldHandoff } from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { forbidden, getOrCreateRequestId, handleError, invalidInput, successResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; workOrderId: string }> };
const submissionId = z.string().min(1);
const reviewFields = {
  submissionId,
  expectedVersion: z.number().int().positive(),
  summary: z.string(),
  resolution: z.string(),
};
const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("prepare"), submissionId }),
  z.strictObject({ action: z.literal("save"), ...reviewFields }),
  z.strictObject({ action: z.literal("publish"), ...reviewFields }),
]);

export async function GET(request: NextRequest, { params }: RouteContext) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, workOrderId } = await params;
    const { ctx } = await requireWorkspaceContext(request, id, "viewer");
    const view = await getFieldHandoff(ctx, workOrderId);
    return successResponse(view, 200, ctx.requestId, "private, no-store");
  } catch (error) {
    return handleError(error, requestId);
  }
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, workOrderId } = await params;
    const { ctx } = await requireWorkspaceContext(request, id, "member");
    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return invalidInput("Invalid customer handoff action or revision.", ctx.requestId);
    if (ctx.principal?.authMethod === "api_key" && parsed.data.action !== "prepare") {
      return forbidden("A signed-in Owner must review and publish the customer report.", ctx.requestId);
    }
    const view = await actOnFieldHandoff(ctx, workOrderId, parsed.data);
    return successResponse(view, 200, ctx.requestId, "private, no-store");
  } catch (error) {
    return handleError(error, requestId);
  }
}
