import { webPushEnabled } from "./push-config";
import { canActOnReturnedTask, subscribedReviewers } from "./push-review";
/**
 * v0.9.2 PWA Notification — Web Push Outbox processing.
 *
 * Spec: v0.9 PWA Notification Technical Spec §4 (One notification model),
 *   §10 (Delivery, retry, and diagnostics)
 *
 * This module processes outbox messages of type `message_delivery.web_push`.
 * It follows the same pattern as `resend-outbox.ts` for email delivery:
 *   claim → send → mark delivered/failed → update subscription state
 */

import { TABLES } from "./contracts";
import { queryOne, queryAll, runWithDatabaseTransaction } from "./db";
import {
  getOutboxMessage,
  listDueOutboxMessageIds,
  claimOutboxMessage,
  markOutboxDelivered,
  markOutboxFailed,
} from "./outbox";
import {
  markMessageDeliveryAccepted,
  markMessageDeliveryFailed,
} from "./messaging";
import {
  sendPushNotification,
  buildPushPayload,
} from "./web-push-provider";
import {
  markPushSubscriptionAccepted,
  expirePushSubscription,
  type PushSubscriptionRecord,
} from "./push-subscriptions";
import { now } from "./db";
import { getPushPreferences, isCategoryEnabled, type PushCategory } from "./push-preferences";

export interface WebPushOutboxPayload {
  principalId: string;
  principalType: PushSubscriptionRecord["principalType"];
  category: PushCategory;
  subscriptionId: string;
  notificationId: string;
  messageId: string;
  deliveryId: string;
  title: string;
  body: string;
  route: string;
  tag?: string;
}

/**
 * Process one `message_delivery.web_push` outbox message.
 * Returns true if the message was processed (delivered or permanently failed),
 * false if it should be retried later.
 */
export async function deliverWebPushMessage(
  workspaceId: string,
  outboxMessageId: string,
): Promise<{ processed: boolean; expired: boolean; error?: string }> {
  if (!webPushEnabled()) return { processed: false, expired: false, error: "push_disabled" };
  const job = await getOutboxMessage(workspaceId, outboxMessageId);
  if (job?.messageType !== "message_delivery.web_push") {
    return { processed: false, expired: false, error: "not a push job" };
  }
  const outboxMsg = await claimOutboxMessage(workspaceId, outboxMessageId);
  if (!outboxMsg?.lockedAt) {
    return { processed: false, expired: false, error: "unable to claim" };
  }

  const payload = outboxMsg.payload as unknown as WebPushOutboxPayload;

  const lock = outboxMsg.lockedAt;
  // Check the persisted recipient and notification before using any keys.
  const sub = await queryOne<Record<string, unknown>>(
    `SELECT s.*, n.source_type, n.source_id FROM ${TABLES.pushSubscriptions} s
      JOIN ${TABLES.workspaces} w ON w.id = s.workspace_id AND w.status = 'active'
      JOIN ${TABLES.messageDeliveries} d ON d.workspace_id = s.workspace_id AND d.recipient_address = s.id
        AND d.provider = 'web-push' AND d.channel = 'web' AND d.id = ?
      JOIN ${TABLES.messages} m ON m.workspace_id = s.workspace_id AND m.id = d.message_id AND m.id = ?
      JOIN ${TABLES.notifications} n ON n.workspace_id = s.workspace_id AND n.id = m.notification_id
        AND n.id = ? AND n.notification_type = ?
      WHERE s.id = ? AND s.workspace_id = ? AND s.status = 'active'
        AND s.principal_type = ? AND s.principal_id = ?
        AND s.principal_type = 'workspace_membership' AND EXISTS (
          SELECT 1 FROM ${TABLES.workspaceMemberships} wm
          JOIN ${TABLES.users} u ON u.id = wm.user_id AND u.status = 'active'
          WHERE wm.workspace_id = s.workspace_id AND wm.id = s.principal_id AND wm.status = 'active' AND wm.role != 'viewer'
          AND (s.session_id IS NOT NULL OR ? = 0)
          AND (s.session_id IS NULL OR EXISTS (
            SELECT 1 FROM ${TABLES.sessions} login WHERE login.id = s.session_id AND login.user_id = wm.user_id
              AND login.status = 'active' AND login.expires_at > ?
          ))
          AND (n.source_type IS NULL OR n.source_type != 'cancelled_visit' OR EXISTS (
            SELECT 1 FROM ${TABLES.visitExecutionItems} v JOIN ${TABLES.resources} r
              ON r.id = v.resource_id AND r.workspace_id = v.workspace_id AND r.active = 1
              WHERE v.workspace_id = s.workspace_id AND v.visit_id = n.source_id
                AND v.status = 'cancelled' AND r.user_id = wm.user_id))
          AND (n.source_type IS NULL OR n.source_type NOT IN ('assignment', 'schedule_entry', 'schedule_cancelled', 'work_item', 'approval')
            OR (n.source_type = 'assignment' AND EXISTS (
              SELECT 1 FROM ${TABLES.assignments} a
              JOIN ${TABLES.resources} r ON r.workspace_id = a.workspace_id AND r.id = a.resource_id AND r.active = 1
              LEFT JOIN ${TABLES.visitExecutionItems} v ON v.workspace_id = a.workspace_id
                AND a.subject_type = 'service_visit' AND v.visit_id = a.subject_id
              WHERE a.workspace_id = s.workspace_id AND a.id = n.source_id AND r.user_id = wm.user_id
                AND a.status IN ('assigned','accepted')
                AND (v.id IS NULL OR (v.assignment_id = a.id AND v.resource_id = r.id AND v.status IN ('ready','active')))
            )) OR (n.source_type IN ('schedule_entry','schedule_cancelled') AND EXISTS (
              SELECT 1 FROM ${TABLES.scheduleEntries} se
              JOIN ${TABLES.resources} r ON r.workspace_id = se.workspace_id AND r.id = se.resource_id AND r.active = 1
              LEFT JOIN ${TABLES.visitExecutionItems} v ON v.workspace_id = se.workspace_id AND v.schedule_entry_id = se.id
              WHERE se.workspace_id = s.workspace_id AND se.id = n.source_id AND r.user_id = wm.user_id
                AND (v.id IS NULL OR (v.resource_id = r.id AND v.status IN ('ready','active')))
                AND ((n.source_type = 'schedule_entry' AND se.status IN ('tentative','confirmed'))
                  OR (n.source_type = 'schedule_cancelled' AND se.status = 'cancelled'))
            )) OR (n.source_type IN ('work_item','approval') AND EXISTS (
              SELECT 1 FROM ${TABLES.workItems} wi WHERE wi.workspace_id = s.workspace_id AND wi.id = n.source_id
                AND wi.assignee_type = 'user' AND wi.assignee_id = wm.user_id
                AND (wi.subject_type IS NOT 'service_visit' OR EXISTS (
                  SELECT 1 FROM ${TABLES.visitExecutionItems} v JOIN ${TABLES.resources} r
                    ON r.id = v.resource_id AND r.workspace_id = v.workspace_id AND r.active = 1
                   JOIN ${TABLES.assignments} a ON a.workspace_id = v.workspace_id AND a.id = v.assignment_id
                     AND a.resource_id = r.id AND a.subject_type = 'service_visit' AND a.subject_id = v.visit_id
                     AND a.status IN ('assigned','accepted')
                   WHERE v.workspace_id = wi.workspace_id AND v.visit_id = wi.subject_id
                     AND v.status IN ('ready','active','completed') AND r.user_id = wm.user_id
                ))
                AND (wi.status IN ('ready','active') OR (wi.status = 'completed' AND EXISTS (
                  SELECT 1 FROM ${TABLES.formSubmissions} f WHERE f.workspace_id = wi.workspace_id
                    AND f.work_item_id = wi.id AND f.status = 'draft' AND f.supersedes_submission_id IS NOT NULL
                )))
            )))
        )`,
    [payload.deliveryId, payload.messageId, payload.notificationId, payload.category ?? null, payload.subscriptionId,
      workspaceId, payload.principalType ?? null, payload.principalId ?? null, Number(process.env.NODE_ENV === "production"), now()],
  );
  let eligible = Boolean(sub);
  if (sub?.source_type === "review") {
    eligible = (await subscribedReviewers(workspaceId, String(sub.source_id), payload.principalId)).length > 0;
  } else if (sub?.source_type === "work_item" || sub?.source_type === "approval") {
    eligible = await canActOnReturnedTask(workspaceId, String(sub.source_id), payload.principalId);
  }
  if (!sub || !eligible || !isCategoryEnabled(
    await getPushPreferences(workspaceId, payload.principalType, payload.principalId), payload.category,
  )) {
    await runWithDatabaseTransaction(async () => {
      if (!await markOutboxDelivered(workspaceId, outboxMessageId, lock)) return;
      await markMessageDeliveryFailed(workspaceId, payload.deliveryId, "subscription_inactive");
    });
    return { processed: true, expired: !sub, error: "subscription_inactive" };
  }

  const subscription: PushSubscriptionRecord = {
    id: sub.id as string,
    workspaceId: sub.workspace_id as string,
    principalType: sub.principal_type as "workspace_membership" | "customer_access_grant",
    principalId: sub.principal_id as string,
    endpointHash: sub.endpoint_hash as string,
    endpoint: sub.endpoint as string,
    p256dh: sub.p256dh as string,
    auth: sub.auth as string,
    userAgentSummary: (sub.user_agent_summary as string) || null,
    status: sub.status as "active" | "disabled" | "expired" | "revoked",
    createdAt: sub.created_at as string,
    lastVerifiedAt: (sub.last_verified_at as string) || null,
    lastAcceptedAt: (sub.last_accepted_at as string) || null,
    lastErrorCode: (sub.last_error_code as string) || null,
  };

  // 3. Build and send the push notification
  const pushPayload = buildPushPayload({
    notificationId: payload.notificationId,
    title: payload.title,
    body: payload.body,
    route: payload.route,
    tag: payload.tag,
  });

  const result = await sendPushNotification(subscription, pushPayload).catch(() => ({
    accepted: false, expired: false, statusCode: 0, errorCode: "push_transport",
  }));
  const stale = { processed: false, expired: false, error: "claim_lost" };

  // Settle the outbox lease and delivery together, after network I/O.
  return runWithDatabaseTransaction(async () => {
    if (result.accepted) {
      if (!await markOutboxDelivered(workspaceId, outboxMessageId, lock)) return stale;
      await markPushSubscriptionAccepted(subscription.id);
      if (payload.deliveryId) {
        await markMessageDeliveryAccepted(workspaceId, payload.deliveryId, subscription.id);
      }
      return { processed: true, expired: false };
    }

    // 5. Handle failure
    if (result.expired) {
      // 404/410 — expire subscription, don't retry
      if (!await markOutboxDelivered(workspaceId, outboxMessageId, lock)) return stale;
      await expirePushSubscription(subscription.id, result.errorCode || `${result.statusCode}`);
      if (payload.deliveryId) {
        await markMessageDeliveryFailed(workspaceId, payload.deliveryId, `expired:${result.errorCode}`);
      }
      return { processed: true, expired: true, error: result.errorCode };
    }

    // Transient failure — mark outbox failed for retry
    const isPermanent = result.statusCode >= 400 && result.statusCode < 500
      && result.statusCode !== 408 && result.statusCode !== 429;
    if (!await markOutboxFailed(workspaceId, outboxMessageId, result.errorCode || `http_${result.statusCode}`, {
      claimLockedAt: lock, maxAttempts: isPermanent ? 1 : 5,
    })) return stale;

    if (payload.deliveryId) {
      await markMessageDeliveryFailed(workspaceId, payload.deliveryId, result.errorCode || `http_${result.statusCode}`);
    }

    return {
      processed: isPermanent,
      expired: false,
      error: result.errorCode,
    };
  });
}

/**
 * Process pending `message_delivery.web_push` outbox messages for a workspace.
 */
export async function processPendingWebPushMessages(
  workspaceId: string,
  limit = 10,
): Promise<{ processed: number; delivered: number; failed: number }> {
  const messages = await queryAll<{ id: string }>(
    `SELECT id FROM ${TABLES.outboxMessages}
     WHERE workspace_id = ? AND message_type = 'message_delivery.web_push'
       AND ((status IN ('pending', 'failed') AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
         OR (status = 'processing' AND locked_at <= ?))
     ORDER BY created_at ASC
     LIMIT ?`,
    [workspaceId, now(), new Date(Date.now() - 300_000).toISOString(), limit],
  );

  let processed = 0;
  let delivered = 0;
  let failed = 0;

  for (const msg of messages) {
    const result = await deliverWebPushMessage(workspaceId, msg.id);
    processed++;
    if (result.expired) {
      failed++;
    } else if (result.processed && !result.error) {
      delivered++;
    } else if (result.error) {
      failed++;
    }
  }

  return { processed, delivered, failed };
}


/** Called after authorized scheduler ticks only. Never return endpoints or messages. */
export async function runWebPushTick() {
  const jobs = await listDueOutboxMessageIds("message_delivery.web_push", {
    createdAfter: new Date(Date.now() - 24 * 3600_000).toISOString(), limit: 4,
  });
  const results = await Promise.allSettled(jobs.map(job => deliverWebPushMessage(job.workspaceId, job.id)));
  const accepted = results.filter(result => result.status === "fulfilled" && result.value.processed && !result.value.error).length;
  return { attempted: jobs.length, accepted, failedOrSkipped: jobs.length - accepted };
}
