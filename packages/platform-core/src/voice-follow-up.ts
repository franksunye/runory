import { requireApiKeyScope } from "./api-keys";
import { writeAuditEvent } from "./audit-service";
import { canAccessWorkspace, hasBusinessPermission, requireBusinessPermission, requireWorkspaceAccess } from "./authorization";
import { AuthorizationError, ConflictError, InvalidInputError, NotFoundError, requirePrincipal, type RequestContext } from "./context";
import { queryOne, runWithDatabaseTransaction } from "./db";
import { getObject, getRecord, getRecords, updateRecord } from "./metadata";
import { createVoiceFollowUp, type Urgency } from "./voice-intake";
import type { VisibilityScope } from "./visibility";

export type CallFollowUpStatus = "open" | "in_progress" | "completed" | "cancelled";
export type CallFollowUpAction =
  | { action: "create"; requestKey: string; reason: string; priority: Urgency; callbackWindow?: string }
  | { action: "status"; followUpId: string; expectedStatus: CallFollowUpStatus; status: "in_progress" | "completed" | "cancelled" };
export interface CallFollowUpView {
  canManage: boolean;
  items: Array<{ id: string; reason: string; priority: string; callbackWindow: string; status: CallFollowUpStatus; createdAt: string }>;
}

async function callContext(ctx: RequestContext, callId: string) {
  requireWorkspaceAccess(ctx, "read");
  const principal = requirePrincipal(ctx);
  const workspaceId = ctx.workspaceId!;
  requireApiKeyScope(principal, "workspace:read", workspaceId);
  const canReview = await hasBusinessPermission(ctx, "voice_intake.review");
  if (!canReview) await requireBusinessPermission(ctx, "voice_intake.read");
  const scope: VisibilityScope = { userId: principal.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole };
  if (!await getObject(workspaceId, "voice_call")) throw new NotFoundError("Call unavailable.");
  const call = await getRecord(workspaceId, "voice_call", callId, { visibilityScope: scope });
  if (!call) throw new NotFoundError("Call unavailable.");
  return { workspaceId, principal, scope, call, canManage: canReview && canAccessWorkspace(ctx, "write") && principal.authMethod !== "api_key" };
}

export async function getCallFollowUps(ctx: RequestContext, callId: string): Promise<CallFollowUpView> {
  const { workspaceId, scope, canManage } = await callContext(ctx, callId);
  const rows = await getRecords(workspaceId, "voice_follow_up", {
    filters: { voice_call_id: callId }, sortBy: "created_at", sortOrder: "desc", limit: 100, visibilityScope: scope,
  });
  return { canManage, items: rows.map(row => ({
    id: String(row.id), reason: String(row.reason ?? ""), priority: String(row.priority ?? "high"),
    callbackWindow: String(row.callback_window ?? ""), status: row.status as CallFollowUpStatus, createdAt: String(row.created_at ?? ""),
  })) };
}

export async function actOnCallFollowUps(ctx: RequestContext, callId: string, action: CallFollowUpAction): Promise<CallFollowUpView> {
  requireWorkspaceAccess(ctx, "write");
  const { workspaceId, principal, scope, call, canManage } = await callContext(ctx, callId);
  if (!canManage) throw new AuthorizationError("A signed-in call reviewer is required.");
  await runWithDatabaseTransaction(async () => {
    if (action.action === "create") {
      const reason = action.reason.trim();
      const callbackWindow = action.callbackWindow?.trim() || "";
      if (!reason || reason.length > 1000 || callbackWindow.length > 200 || !/^[a-zA-Z0-9-]{16,80}$/.test(action.requestKey)
        || !["low", "medium", "high", "urgent"].includes(action.priority)) throw new InvalidInputError("Invalid follow-up details.");
      // A retry is scoped to this user and call; it cannot replay another call's result.
      const key = `human-follow-up:${principal.userId}:${callId}:${action.requestKey}`;
      const prior = await queryOne("SELECT result_json FROM voice_intake_idempotency WHERE workspace_id = ? AND idempotency_key = ?", [workspaceId, key]);
      const result = await createVoiceFollowUp(workspaceId, {
        callId, providerCallId: String(call.provider_call_id), reason, priority: action.priority, callbackWindow,
      }, key);
      const record = await getRecord(workspaceId, "voice_follow_up", String(result.followUpId), { visibilityScope: scope });
      if (!record || record.voice_call_id !== callId) throw new NotFoundError("Follow-up unavailable.");
      if (record.reason !== reason || record.priority !== action.priority || String(record.callback_window ?? "") !== callbackWindow) {
        throw new ConflictError("This request was already saved with different details.");
      }
      if (!prior) await writeAuditEvent({
        workspaceId, actorType: "user", actorId: principal.userId, action: "record.create", entityType: "voice_follow_up", entityId: String(record.id),
        after: { voice_call_id: callId, status: "open", priority: action.priority }, requestId: ctx.requestId,
      });
    } else {
      const record = await getRecord(workspaceId, "voice_follow_up", action.followUpId, { visibilityScope: scope });
      if (!record || record.voice_call_id !== callId) throw new NotFoundError("Follow-up unavailable.");
      if (record.status === action.status) return;
      if (record.status !== action.expectedStatus) throw new ConflictError("This follow-up changed. Refresh before continuing.");
      if (!["open", "in_progress"].includes(String(record.status)) || !["in_progress", "completed", "cancelled"].includes(action.status)) {
        throw new InvalidInputError("This follow-up is already closed.");
      }
      await updateRecord(workspaceId, "voice_follow_up", action.followUpId, { status: action.status });
      await writeAuditEvent({
        workspaceId, actorType: "user", actorId: principal.userId, action: "record.update", entityType: "voice_follow_up", entityId: action.followUpId,
        before: { status: record.status }, after: { status: action.status }, requestId: ctx.requestId,
      });
      const remaining = await Promise.all(["open", "in_progress"].map(status => getRecords(workspaceId, "voice_follow_up", {
        filters: { voice_call_id: callId, status }, limit: 1,
      })));
      if (remaining.every(rows => rows.length === 0)) {
        await updateRecord(workspaceId, "voice_call", callId, { review_status: "resolved" });
        await writeAuditEvent({ workspaceId, actorType: "user", actorId: principal.userId, action: "record.update", entityType: "voice_call", entityId: callId,
          after: { review_status: "resolved" }, requestId: ctx.requestId });
      }
    }
  });
  return getCallFollowUps(ctx, callId);
}
