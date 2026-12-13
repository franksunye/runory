import { NextRequest } from "next/server";
import { revokeInvitation, runWithDatabaseTransaction } from "@runory/platform-core";
import { invitationManager, managedInvitation } from "@/lib/team-invitation";
import { successResponse, handleError, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/organizations/:id/invitations/:invId/revoke
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; invId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const p = await params;
    await runWithDatabaseTransaction(async () => {
      const manager = await invitationManager(request, p.id);
      await managedInvitation(manager, p.invId);
      await revokeInvitation(p.invId, manager.userId, manager.role);
    });
    return successResponse({ revoked: true }, 200, requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}
