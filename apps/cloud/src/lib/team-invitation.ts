import type { NextRequest } from "next/server";
import {
  AuthorizationError, NotFoundError, canInvite, getInvitationById,
  type Invitation,
} from "@runory/platform-core";
import { requireOrganizationAccess, type OrganizationMembership } from "./auth";
import { successResponse } from "./http";

export async function invitationManager(request: NextRequest, organizationId: string) {
  const { membership } = await requireOrganizationAccess(request, organizationId);
  if (!canInvite(membership.role)) throw new AuthorizationError();
  return membership;
}

// Membership in the URL's organization does not grant access to invitations
// belonging to another one. Check the binding before rotation or revocation.
export async function managedInvitation(membership: OrganizationMembership, id: string) {
  const invitation = await getInvitationById(id);
  if (!invitation || invitation.organizationId !== membership.organizationId) {
    throw new NotFoundError("Invitation not found");
  }
  return invitation;
}

// Delivery begins only after the transaction has committed. A failed handoff
// leaves a pending record that can be revoked or resent using its new id.
export async function invitationResponse(
  result: {
    invitation: Invitation;
    token: string;
    deliver: (token: string) => Promise<{ delivery: string; devToken?: string }>;
  },
  status: number,
  requestId: string,
) {
  const { invitation, token, deliver } = result;
  const { delivery, devToken } = await deliver(token);
  return successResponse({
    id: invitation.id,
    email: invitation.emailNormalized,
    role: invitation.organizationRole,
    status: invitation.status,
    expiresAt: invitation.expiresAt,
    workspaceGrants: invitation.workspaceGrants,
    delivery,
    devToken,
  }, status, requestId, "no-store");
}
