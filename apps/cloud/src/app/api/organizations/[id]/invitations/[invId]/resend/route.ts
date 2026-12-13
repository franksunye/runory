import { NextRequest } from "next/server";
import { resendInvitation, prepareInvitationMail, runWithDatabaseTransaction } from "@runory/platform-core";
import { invitationManager, invitationResponse, managedInvitation } from "@/lib/team-invitation";
import { successResponse, handleError, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/organizations/:id/invitations/:invId/resend
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; invId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const p = await params;
    const result = await runWithDatabaseTransaction(async () => {
      const manager = await invitationManager(request, p.id);
      const existing = await managedInvitation(manager, p.invId);
      const deliver = await prepareInvitationMail(existing.emailNormalized, manager.userId);
      const issued = await resendInvitation(p.invId, manager.userId, manager.role);
      return { ...issued, deliver };
    });
    return await invitationResponse(result, 200, requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}
