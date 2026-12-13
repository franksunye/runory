import type { NextRequest } from "next/server";
import { starterMilestone } from "@/lib/cloud-measurement-server";
import { applyFieldStarterWithOutcome, fieldReadiness } from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { assertBundledPack, isSelfHostCandidate } from "@/lib/self-host-catalog";
import { handleError, invalidInput, successResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
type Route = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Route) {
  try {
    const { ctx } = await requireWorkspaceContext(request, (await params).id, "admin");
    return successResponse(await fieldReadiness(ctx), 200, ctx.requestId);
  } catch (error) { return handleError(error); }
}

export async function POST(request: NextRequest, { params }: Route) {
  try {
    const { ctx } = await requireWorkspaceContext(request, (await params).id, "admin");
    const body = await request.json();
    if (!body || typeof body.id !== "string" || typeof body.version !== "string"
      || Object.keys(body).some(key => !["id", "version"].includes(key))) {
      return invalidInput("Supply an official starter ID and version only.", ctx.requestId);
    }
    if (isSelfHostCandidate()) await assertBundledPack("fsm-pack");
    const { readiness, appliedNow } = await applyFieldStarterWithOutcome(ctx, body.id, body.version);
    const response = successResponse(readiness, 200, ctx.requestId);
    if (appliedNow && readiness.configured) await starterMilestone(request, response, ctx, { event: "template_installed" });
    return response;
  } catch (error) { return handleError(error); }
}
