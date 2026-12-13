import { NextRequest } from "next/server";
import { getInvitationByToken, normalizeEmail, queryOne, TABLES } from "@runory/platform-core";
import { requirePrincipal } from "@/lib/auth";
import { successResponse, handleError, notFound, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

// Read-only consent screen. Never grant membership on navigation or sign-in.
export async function POST(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const principal = await requirePrincipal(request);
    const token = (await request.json().catch(() => null))?.token;
    const invitation = typeof token === "string" && /^[a-f0-9]{64}$/.test(token)
      ? await getInvitationByToken(token) : null;
    if (!invitation || !principal.email || invitation.emailNormalized !== normalizeEmail(principal.email)
        || invitation.status !== "pending" || !(Date.parse(invitation.expiresAt) > Date.now())) {
      return notFound("Invitation unavailable for this account", requestId);
    }
    const org = await queryOne<{ name: string }>(
      `SELECT name FROM ${TABLES.organizations} WHERE id = ?`, [invitation.organizationId]
    );
    if (!org) return notFound("Invitation unavailable for this account", requestId);
    return successResponse({
      organizationName: org.name,
      role: invitation.organizationRole,
      workspaceGrants: invitation.workspaceGrants,
    }, 200, requestId, "private, no-store");
  } catch (error) {
    return handleError(error, requestId);
  }
}
