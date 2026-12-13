/**
 * POST /api/push/subscribe
 *
 * Spec: v0.9 PWA Notification Technical Spec §5 (Principal and subscription contract), §9
 *
 * Subscribe the current device for Web Push. The principal type and ID are
 * server-derived from the authenticated session (customer-access or workspace),
 * never from caller-supplied fields.
 *
 * Request body:
 *   { endpoint, keys: { p256dh, auth }, userAgentSummary? }
 * Legacy flat p256dh/auth keys remain supported.
 *
 * Returns a safe subscription view (no endpoint or key material).
 */

import { NextRequest } from "next/server";
import { createPushSubscription, toSafeSubscription, SESSION_COOKIE_NAME, pushEnrollmentSessionId, AuthenticationError, supportedPushEndpoint } from "@runory/platform-core";
import { webPushEnabled } from "@runory/platform-core";
import { forbidden, successResponse, handleError, invalidInput, getOrCreateRequestId } from "@/lib/http";
import { resolvePushPrincipal } from "../_principal";
import { parseSubscription } from "../_payload";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const principal = await resolvePushPrincipal(request);
    if (principal.principalType !== "workspace_membership" || !webPushEnabled()) return forbidden("Push notifications are disabled.", principal.requestId);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return invalidInput("Invalid JSON body", principal.requestId);
    }

    const input = parseSubscription(body);
    if (!input || !supportedPushEndpoint(input.endpoint)) {
      return invalidInput(
        "A valid HTTPS endpoint and subscription keys are required",
        principal.requestId,
      );
    }

    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const sessionId = principal.principalType === "workspace_membership" && token
      ? await pushEnrollmentSessionId(token, principal.workspaceId, principal.principalId) : undefined;
    if (principal.principalType === "workspace_membership" && !sessionId && process.env.NODE_ENV === "production") {
      throw new AuthenticationError("Sign in again before enabling notifications.");
    }
    const subscription = await createPushSubscription({
      sessionId,
      workspaceId: principal.workspaceId,
      principalType: principal.principalType,
      principalId: principal.principalId,
      ...input,
    });

    return successResponse(
      toSafeSubscription(subscription),
      200,
      principal.requestId,
    );
  } catch (error) {
    return handleError(error, requestId);
  }
}
