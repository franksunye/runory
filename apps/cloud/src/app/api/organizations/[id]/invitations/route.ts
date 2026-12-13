import { NextRequest } from "next/server";
import { z } from "zod";
import {
  createInvitation, prepareInvitationMail, runWithDatabaseTransaction,
  listOrganizationInvitations,
} from "@runory/platform-core";
import { invitationManager, invitationResponse } from "@/lib/team-invitation";
import { requireOrganizationAccess } from "@/lib/auth";
import { successResponse, handleError, invalidInput, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

const inviteSchema = z.object({
  email: z.string().email(),
  organizationRole: z.enum(["member", "admin"]),
  workspaceGrants: z.array(z.object({
    workspaceId: z.string(),
    workspaceRole: z.enum(["admin", "member", "viewer"]),
  })).optional(),
});

// GET /api/organizations/:id/invitations — list invitations
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const organizationId = (await params).id;
    const { membership } = await requireOrganizationAccess(request, organizationId);
    const invitations = await listOrganizationInvitations(
      organizationId,
      membership.role
    );
    return successResponse(invitations, 200, requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}

// POST /api/organizations/:id/invitations — create invitation
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const organizationId = (await params).id;
    const parsed = inviteSchema.safeParse(await request.json());
    if (!parsed.success) {
      return invalidInput(parsed.error.message, requestId);
    }

    const result = await runWithDatabaseTransaction(async () => {
      const manager = await invitationManager(request, organizationId);
      const deliver = await prepareInvitationMail(parsed.data.email, manager.userId);
      const issued = await createInvitation(organizationId, manager.userId, manager.role, parsed.data);
      return { ...issued, deliver };
    });
    return await invitationResponse(result, 201, requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}
