import type { NextRequest } from "next/server";
import { planFieldStarter } from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { assertBundledPack, isSelfHostCandidate } from "@/lib/self-host-catalog";
import { handleError, successResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { ctx } = await requireWorkspaceContext(request, (await params).id, "admin");
    if (isSelfHostCandidate()) await assertBundledPack("fsm-pack");
    return successResponse(await planFieldStarter(ctx), 200, ctx.requestId);
  } catch (error) { return handleError(error); }
}
