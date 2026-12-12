/**
 * v0.9.2 PWA Notification — Push dispatch.
 *
 * Spec: v0.9 PWA Notification Technical Spec §2 (P0 value and events),
 *   §4 (One notification model), §8 (Privacy and content rules)
 *
 * This module is the entry point for business events that should trigger
 * a push notification. It:
 *   1. Resolves the recipient set for the event
 *   2. Checks preferences
 *   3. Creates Notification → Message → MessageDelivery records
 *   4. Enqueues `message_delivery.web_push` outbox messages
 *
 * Privacy: titles and bodies contain no customer name, address, payment
 * amount, or sensitive business content.
 */

import { webPushEnabled } from "./push-config";
import { TABLES } from "./contracts";
import { genId, now, batch } from "./db";
import { enqueueOutboxStatement } from "./outbox";
import {
  getActiveSubscriptionsForPrincipal,
  type PushPrincipalType,
} from "./push-subscriptions";
import {
  getPushPreferences,
  isCategoryEnabled,
  type PushCategory,
} from "./push-preferences";
import type { WebPushOutboxPayload } from "./push-delivery";

export interface PushDispatchInput {
  workspaceId: string;
  category: PushCategory;
  principalType: PushPrincipalType;
  principalId: string;
  title: string;
  body: string;
  route: string;
  tag?: string;
  sourceType?: string;
  sourceId?: string;
}

export interface PushDispatchResult {
  dispatched: number;
  skipped: number;
  notificationId: string;
}

/**
 * Dispatch a push notification to all active devices for a principal.
 * Creates one Notification + one Message per dispatch, and one
 * MessageDelivery + Outbox message per active subscription.
 */
export async function dispatchPushNotification(
  input: PushDispatchInput,
): Promise<PushDispatchResult> {
  const notificationId = genId("ntf");
  if (input.principalType !== "workspace_membership" || !webPushEnabled()) return { dispatched: 0, skipped: 1, notificationId };
  const messageId = genId("msg");
  const ts = now();

  // 1. Check preferences
  const prefs = await getPushPreferences(input.workspaceId, input.principalType, input.principalId);
  if (!isCategoryEnabled(prefs, input.category)) {
    return { dispatched: 0, skipped: 1, notificationId };
  }

  // 2. Get active subscriptions for this principal
  const subscriptions = await getActiveSubscriptionsForPrincipal(
    input.workspaceId,
    input.principalType,
    input.principalId,
  );

  if (subscriptions.length === 0) {
    return { dispatched: 0, skipped: 1, notificationId };
  }

  // A notification and all its per-device jobs form one atomic write.
  const conversationId = genId("conv");
  const statements = [
    { sql: `INSERT INTO ${TABLES.conversations} (id, workspace_id, created_at, updated_at) VALUES (?, ?, ?, ?)`,
      args: [conversationId, input.workspaceId, ts, ts] },
    { sql: `INSERT INTO ${TABLES.notifications}
        (id, workspace_id, conversation_id, notification_type, status, source_type, source_id, payload_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      args: [notificationId, input.workspaceId, conversationId, input.category, input.sourceType ?? null,
        input.sourceId ?? null, JSON.stringify({ title: input.title, body: input.body, route: input.route }), ts, ts] },
    { sql: `INSERT INTO ${TABLES.messages}
        (id, workspace_id, conversation_id, direction, channel, author_type, notification_id, body_text, provider, created_at)
        VALUES (?, ?, ?, 'outbound', 'web', 'system', ?, ?, 'web-push', ?)`,
      args: [messageId, input.workspaceId, conversationId, notificationId, input.body, ts] },
  ] as Array<{ sql: string; args: unknown[] }>;
  for (const sub of subscriptions) {
    const deliveryId = genId("dlv");
    const payload: WebPushOutboxPayload = {
      subscriptionId: sub.id, notificationId, messageId, deliveryId,
      principalId: input.principalId, principalType: input.principalType, category: input.category,
      title: input.title, body: input.body, route: input.route, tag: input.tag,
    };
    statements.push({
      sql: `INSERT INTO ${TABLES.messageDeliveries}
          (id, workspace_id, message_id, channel, provider, recipient_address, status, attempts, created_at, updated_at)
          VALUES (?, ?, ?, 'web', 'web-push', ?, 'pending', 0, ?, ?)`,
      args: [deliveryId, input.workspaceId, messageId, sub.id, ts, ts],
    }, enqueueOutboxStatement(input.workspaceId, "message_delivery.web_push", { ...payload }, { correlationId: notificationId }));
  }
  await batch(statements);
  return { dispatched: subscriptions.length, skipped: 0, notificationId };
}

/**
 * Dispatch push notifications to multiple principals (e.g., all assignees of a work item).
 */
export async function dispatchPushToPrincipals(
  workspaceId: string,
  category: PushCategory,
  principals: Array<{ type: PushPrincipalType; id: string }>,
  title: string,
  body: string,
  route: string,
  tag?: string,
): Promise<{ totalDispatched: number; totalSkipped: number }> {
  let totalDispatched = 0;
  let totalSkipped = 0;

  for (const p of principals) {
    const result = await dispatchPushNotification({
      workspaceId,
      category,
      principalType: p.type,
      principalId: p.id,
      title,
      body,
      route,
      tag,
    });
    totalDispatched += result.dispatched;
    totalSkipped += result.skipped;
  }

  return { totalDispatched, totalSkipped };
}
