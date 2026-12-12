/**
 * GET /api/push/status
 *
 * Spec: v0.9 PWA Notification Technical Spec §9 (API boundary)
 *
 * Returns the current principal's active push subscriptions and notification
 * preferences. Subscriptions are returned in a safe view (no endpoint or key
 * material). Preferences are auto-created with defaults on first access.
 *
 * Response:
 *   { subscriptions: PushSubscriptionSafe[], preferences: PushPreferencesRecord }
 */

import { NextRequest } from "next/server";
import {
  getActiveSubscriptionsForPrincipal,
  getPushPreferences,
  toSafeSubscription,
  hashEndpoint,
} from "@runory/platform-core";
import { successResponse, handleError, invalidInput, getOrCreateRequestId } from "@/lib/http";
import { resolvePushPrincipal } from "../_principal";
import { isObject, isPushEndpoint } from "../_payload";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return readStatus(request);
}

/** Read-only device lookup; endpoints stay out of URLs and response bodies. */
export async function POST(request: NextRequest) {
  return readStatus(request, true);
}

async function readStatus(request: NextRequest, identifyDevice = false) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const principal = await resolvePushPrincipal(request);
    let endpoint: string | undefined;
    if (identifyDevice) {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return invalidInput("Invalid JSON body", principal.requestId);
      }
      if (!isObject(body) || !isPushEndpoint(body.endpoint)) {
        return invalidInput("A valid HTTPS endpoint is required", principal.requestId);
      }
      endpoint = body.endpoint;
    }

    const [subscriptions, preferences] = await Promise.all([
      getActiveSubscriptionsForPrincipal(
        principal.workspaceId,
        principal.principalType,
        principal.principalId,
      ),
      getPushPreferences(
        principal.workspaceId,
        principal.principalType,
        principal.principalId,
      ),
    ]);

    return successResponse(
      {
        subscriptions: subscriptions.map(toSafeSubscription),
        preferences,
        currentSubscriptionId: endpoint
          ? subscriptions.find((subscription) => subscription.endpointHash === hashEndpoint(endpoint))?.id ?? null
          : null,
      },
      200,
      principal.requestId,
      "no-store",
    );
  } catch (error) {
    return handleError(error, requestId);
  }
}
