import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { writeAuditEvent } from "./audit-service";
import { businessTable, TABLES } from "./contracts";
import { execute, now, query, queryAll, queryOne, runWithDatabaseTransaction } from "./db";
import { createRecord, getRecord, getRecords, updateRecord } from "./metadata";
import { enqueueOutboxMessage } from "./outbox";
import { createConversation, createNotificationMessage, createVoiceMessage } from "./messaging";
import { createVisit, triageWorkOrder } from "./fsm-commands";
import { bindOffer, confirmedDispatch, digest, voiceAuthority, voiceCapacity } from "./voice-dispatch";

export type Urgency = "low" | "medium" | "high" | "urgent";
export type VoiceCallStatus = "initiated" | "ringing" | "answered" | "ended" | "analyzed" | "failed";

export interface ServiceIntakeInput {
  providerCallId: string;
  callerPhone: string;
  contactName?: string;
  customerEmail?: string;
  serviceAddress?: string;
  serviceCategory?: string;
  issueDescription?: string;
  urgency?: Urgency;
  selectedSlotId?: string;
  confirmedFields?: string[];
}

export interface VoiceActor {
  provider: "retell";
  providerCallId: string;
  integrationPrincipalId: string;
}

function voiceActorLabel(actor: VoiceActor): string {
  return `Runory Voice Intake (${actor.provider})`;
}

async function recordVoiceCreationActivity(
  workspaceId: string,
  actor: VoiceActor,
  entityType: string,
  entity: Record<string, unknown>,
  details: Record<string, unknown>,
): Promise<void> {
  await writeAuditEvent({
    workspaceId,
    actorType: "agent",
    actorId: voiceActorLabel(actor),
    action: "record.create",
    entityType,
    entityId: String(entity.id),
    // Keep the feed useful without duplicating the complete caller payload.
    after: { id: entity.id, ...details, createdBy: actor.integrationPrincipalId },
  });
}

const REQUIRED_FIELDS: Array<keyof ServiceIntakeInput> = [
  "callerPhone", "contactName", "serviceAddress", "serviceCategory", "issueDescription", "urgency",
];
const CONFIRM_FIELDS: Array<keyof ServiceIntakeInput> = ["serviceAddress", "serviceCategory", "urgency"];
const STATUS_ORDER: Record<VoiceCallStatus, number> = {
  initiated: 0, ringing: 1, answered: 2, ended: 3, analyzed: 4, failed: 4,
};

export function normalizeE164(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  throw new Error("VOICE_INVALID_PHONE");
}

export function verifyRetellSignature(
  rawBody: string,
  signature: string | null,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!signature || !secret) return false;
  const match = /^v=(\d+),d=([a-f\d]+)$/i.exec(signature);
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowMs - timestamp) > 5 * 60 * 1000) return false;
  const expected = createHmac("sha256", secret).update(`${rawBody}${match[1]}`).digest("hex");
  const supplied = match[2];
  if (expected.length !== supplied.length) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
}

function intakeFingerprint(input: ServiceIntakeInput, actor: VoiceActor) {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  return digest([actor.provider, actor.integrationPrincipalId, actor.providerCallId,
    input.providerCallId, normalizeE164(input.callerPhone), text(input.contactName), text(input.customerEmail),
    text(input.serviceAddress), text(input.serviceCategory), text(input.issueDescription), input.urgency,
    Array.isArray(input.confirmedFields) ? [...new Set(input.confirmedFields)].sort() : []]);
}

async function replay<T>(workspaceId: string, key: string, operation: string, fingerprint?: string): Promise<T | undefined> {
  const row = await queryOne<{ operation: string; result_json: string }>(
    "SELECT operation, result_json FROM voice_intake_idempotency WHERE workspace_id = ? AND idempotency_key = ?",
    [workspaceId, key],
  );
  if (!row) return;
  const stored = JSON.parse(row.result_json);
  if (row.operation !== operation || (fingerprint && stored.fingerprint !== fingerprint)) {
    throw new Error("VOICE_IDEMPOTENCY_CONFLICT");
  }
  return (fingerprint ? stored.result : stored) as T;
}

async function remember(workspaceId: string, key: string, operation: string, result: unknown): Promise<void> {
  await execute(
    "INSERT INTO voice_intake_idempotency (workspace_id, idempotency_key, operation, result_json, created_at) VALUES (?, ?, ?, ?, ?)",
    [workspaceId, key, operation, JSON.stringify(result), now()],
  );
}

export async function resolveVoiceWorkspace(providerResourceId: string): Promise<{ workspaceId: string; principalId: string }> {
  const rows = await queryAll<{ workspace_id: string; id: string }>(
    `SELECT workspace_id, id FROM ${businessTable("voice_provider_reference")}
     WHERE provider = 'retell' AND provider_resource_id = ? AND status = 'active' AND deleted_at IS NULL LIMIT 2`,
    [providerResourceId],
  );
  if (rows.length !== 1) throw new Error("VOICE_WORKSPACE_NOT_MAPPED");
  const [row] = rows;
  return { workspaceId: row.workspace_id, principalId: `integration:${row.id}` };
}

export async function upsertVoiceCall(workspaceId: string, input: {
  providerCallId: string; callerPhone: string; calleePhone?: string; providerPhoneId?: string;
}): Promise<Record<string, unknown>> {
  return runWithDatabaseTransaction(() => upsertCallInTransaction(workspaceId, input));
}

async function upsertCallInTransaction(workspaceId: string, input: Parameters<typeof upsertVoiceCall>[1]) {
  const existing = await queryOne<Record<string, unknown>>(
    `SELECT * FROM ${businessTable("voice_call")} WHERE workspace_id = ? AND provider = 'retell' AND provider_call_id = ?`,
    [workspaceId, input.providerCallId],
  );
  if (existing?.deleted_at) throw new Error("VOICE_CALL_NOT_FOUND");
  if (existing) return existing;
  return createRecord(workspaceId, "voice_call", {
    provider: "retell",
    provider_call_id: input.providerCallId,
    provider_phone_id: input.providerPhoneId,
    caller_phone: normalizeE164(input.callerPhone),
    callee_phone: input.calleePhone ? normalizeE164(input.calleePhone) : undefined,
    status: "initiated",
    outcome: "pending",
    review_status: "unreviewed",
    last_event_sequence: 0,
  });
}

interface VoiceProviderEvent {
  eventId: string; providerCallId: string; eventType: string; status: VoiceCallStatus;
  sequence?: number; startedAt?: string; answeredAt?: string; endedAt?: string;
  durationSeconds?: number; transcript?: string; summary?: string; recordingReference?: string;
  payload?: unknown;
}

export async function ingestVoiceEvent(workspaceId: string, event: VoiceProviderEvent): Promise<{ duplicate: boolean; callId: string }> {
  // A receipt is evidence of a committed state change, never just an attempt.
  return runWithDatabaseTransaction(() => ingestVoiceEventInTransaction(workspaceId, event));
}

async function ingestVoiceEventInTransaction(workspaceId: string, event: VoiceProviderEvent): Promise<{ duplicate: boolean; callId: string }> {
  const duplicate = await queryOne<{ provider_event_id: string }>(
    "SELECT provider_event_id FROM voice_intake_provider_events WHERE workspace_id = ? AND provider = 'retell' AND provider_event_id = ?",
    [workspaceId, event.eventId],
  );
  const call = await queryOne<Record<string, unknown>>(
    `SELECT * FROM ${businessTable("voice_call")} WHERE workspace_id = ? AND provider = 'retell' AND deleted_at IS NULL AND provider_call_id = ?`,
    [workspaceId, event.providerCallId],
  );
  if (!call) throw new Error("VOICE_CALL_NOT_FOUND");
  if (duplicate) return { duplicate: true, callId: String(call.id) };

  await execute(
    "INSERT INTO voice_intake_provider_events (workspace_id, provider, provider_event_id, provider_call_id, event_type, sequence_number, received_at, payload_json) VALUES (?, 'retell', ?, ?, ?, ?, ?, ?)",
    [workspaceId, event.eventId, event.providerCallId, event.eventType, event.sequence ?? 0, now(), JSON.stringify(event.payload ?? {})],
  );

  const current = String(call.status) as VoiceCallStatus;
  const next = STATUS_ORDER[event.status] >= STATUS_ORDER[current] ? event.status : current;
  await updateRecord(workspaceId, "voice_call", String(call.id), {
    status: next,
    started_at: event.startedAt ?? call.started_at,
    answered_at: event.answeredAt ?? call.answered_at,
    ended_at: event.endedAt ?? call.ended_at,
    duration_seconds: event.durationSeconds ?? call.duration_seconds,
    transcript_text: event.transcript ?? call.transcript_text,
    summary: event.summary ?? call.summary,
    recording_reference: event.recordingReference ?? call.recording_reference,
    review_status: event.status === "failed" ? "needs_review" : call.review_status,
    outcome: event.status === "failed" ? "failed" : call.outcome,
    last_event_sequence: Math.max(Number(call.last_event_sequence ?? 0), event.sequence ?? 0),
  });
  return { duplicate: false, callId: String(call.id) };
}

export async function lookupCaller(workspaceId: string, callerPhone: string, hints?: {
  contactName?: string;
  serviceAddress?: string;
}) {
  const phone = normalizeE164(callerPhone);
  const contacts = await getRecords(workspaceId, "contact", { filters: { phone } });
  let candidate = contacts[0];
  let candidateSites: Record<string, unknown>[] = [];

  // Phone remains the primary identity.  When a caller uses a different number,
  // reuse CRM data only when both their spoken name and service address match.
  // This avoids attaching a job to an unrelated customer with the same name.
  if (!candidate && hints?.contactName && hints.serviceAddress) {
    const namedContacts = await getRecords(workspaceId, "contact", { filters: { name: hints.contactName } });
    for (const namedContact of namedContacts) {
      const sites = await getRecords(workspaceId, "service_site", {
        filters: { primary_contact_id: String(namedContact.id) },
        limit: 20,
      });
      const addressMatch = sites.filter(site => site.address === hints.serviceAddress);
      if (addressMatch.length > 0) {
        candidate = namedContact;
        candidateSites = addressMatch;
        break;
      }
    }
  }
  const sites = candidate
    ? (candidateSites.length > 0 ? candidateSites : await getRecords(workspaceId, "service_site", { filters: { primary_contact_id: String(candidate.id) }, limit: 5 }))
    : [];
  const openWork = candidate
    ? await queryAll<Record<string, unknown>>(
        `SELECT id, title, status, service_site_id FROM ${businessTable("work_order")}
         WHERE workspace_id = ? AND contact_id = ? AND status NOT IN ('completed','cancelled') ORDER BY created_at DESC LIMIT 5`,
        [workspaceId, candidate.id],
      )
    : [];
  return {
    matched: Boolean(candidate),
    contact: candidate ? { id: candidate.id, name: candidate.name } : null,
    sites: sites.map(site => ({ id: site.id, name: site.name, address: site.address })),
    openWorkCount: openWork.length,
  };
}

async function duplicateWork(workspaceId: string, input: ServiceIntakeInput, contactId: unknown) {
  if (!contactId || !input.issueDescription || !input.serviceAddress) return [];
  return queryAll<Record<string, unknown>>(
    `SELECT w.id, w.title, w.status FROM ${businessTable("work_order")} w
     JOIN ${businessTable("service_site")} s ON s.workspace_id=w.workspace_id AND s.id=w.service_site_id
     WHERE w.workspace_id=? AND w.contact_id=? AND w.status NOT IN ('completed','cancelled')
       AND w.deleted_at IS NULL AND s.deleted_at IS NULL AND lower(trim(s.address))=lower(trim(?))
       AND lower(trim(w.description))=lower(trim(?)) LIMIT 5`,
    [workspaceId, contactId, input.serviceAddress, input.issueDescription],
  );
}

export async function previewServiceIntake(workspaceId: string, input: ServiceIntakeInput) {
  return runWithDatabaseTransaction(() => previewInTransaction(workspaceId, input));
}

async function previewInTransaction(workspaceId: string, input: ServiceIntakeInput) {
  const callerPhone = normalizeE164(input.callerPhone);
  const missingFields = REQUIRED_FIELDS.filter(field => !input[field]);
  const confirmed = new Set(Array.isArray(input.confirmedFields) ? input.confirmedFields : []);
  const requiresConfirmation = CONFIRM_FIELDS.filter(field => input[field] && !confirmed.has(String(field)));
  const caller = await lookupCaller(workspaceId, callerPhone, input);
  const call = await queryOne<Record<string, unknown>>(
    `SELECT * FROM ${businessTable("voice_call")} WHERE workspace_id = ? AND provider = 'retell' AND deleted_at IS NULL AND provider_call_id = ?`,
    [workspaceId, input.providerCallId],
  );
  if (!call) throw new Error("VOICE_CALL_NOT_FOUND");

  if (call.work_order_id || call.service_visit_id) throw new Error("VOICE_ORDER_ALREADY_CREATED");
  const duplicateCandidates = await duplicateWork(workspaceId, input, caller.contact?.id);

  let session = await queryOne<Record<string, unknown>>(
    `SELECT * FROM ${businessTable("voice_intake_session")} WHERE workspace_id = ? AND voice_call_id = ?`,
    [workspaceId, call.id],
  );
  const values = { ...input, callerPhone };
  const payload = {
    voice_call_id: call.id,
    schema_key: "home-service-basic",
    schema_version: 1,
    status: missingFields.length || requiresConfirmation.length ? "collecting" : "ready",
    confirmed_values_json: JSON.stringify(values),
    inferred_values_json: JSON.stringify({ candidateContactId: caller.contact?.id ?? null, candidateServiceSiteId: caller.sites[0]?.id ?? null }),
    missing_fields_json: JSON.stringify(missingFields),
    conflicts_json: "[]",
    warnings_json: JSON.stringify(duplicateCandidates.length ? ["possible_duplicate_open_work"] : []),
    confirmation_state: requiresConfirmation.length ? "partially_confirmed" : "confirmed",
  };
  session = session
    ? await updateRecord(workspaceId, "voice_intake_session", String(session.id), payload)
    : await createRecord(workspaceId, "voice_intake_session", payload);
  if (!session) throw new Error("VOICE_INTAKE_SESSION_PERSIST_FAILED");

  return {
    intakeSessionId: session.id,
    candidateContactId: caller.contact?.id ?? null,
    candidateServiceSiteId: caller.sites[0]?.id ?? null,
    duplicateCandidates,
    warnings: duplicateCandidates.length ? ["possible_duplicate_open_work"] : [],
    missingFields,
    requiresConfirmation,
    nextCommands: missingFields.length || requiresConfirmation.length ? ["service_intake.preview", "service_intake.create_follow_up"] : ["service_intake.create_work_order", "service_intake.create_and_schedule"],
  };
}

async function resolveContactAndSite(workspaceId: string, input: ServiceIntakeInput) {
  const caller = await lookupCaller(workspaceId, input.callerPhone, input);
  const resolvedContact = caller.contact
    ? await getRecord(workspaceId, "contact", String(caller.contact.id))
    : await createRecord(workspaceId, "contact", {
        name: input.contactName,
        phone: normalizeE164(input.callerPhone),
        email: input.customerEmail?.trim() || undefined,
        source: "voice",
      });
  const contact = resolvedContact && input.customerEmail?.trim() && !resolvedContact.email
    ? await updateRecord(workspaceId, "contact", String(resolvedContact.id), { email: input.customerEmail.trim() })
    : resolvedContact;
  if (!contact) throw new Error("VOICE_CONTACT_RESOLUTION_FAILED");
  const matchingSite = caller.sites.find(site => site.address === input.serviceAddress);
  const site = matchingSite
    ? await getRecord(workspaceId, "service_site", String(matchingSite.id))
    : await createRecord(workspaceId, "service_site", {
        name: `${input.contactName ?? "Customer"} service site`, address: input.serviceAddress,
        primary_contact_id: contact.id, status: "active",
      });
  if (!site) throw new Error("VOICE_SITE_RESOLUTION_FAILED");
  return { contact, site };
}

export async function createVoiceWorkOrder(workspaceId: string, input: ServiceIntakeInput, actor: VoiceActor, idempotencyKey: string) {
  // Contact/site resolution, the work order, call/session state, activity,
  // notification/outbox intent and replay result must commit together.
  return runWithDatabaseTransaction(async () => {
    const operation = "service_intake.create_work_order";
    const fingerprint = intakeFingerprint(input, actor);
    const prior = await replay<Record<string, unknown>>(workspaceId, idempotencyKey, operation, fingerprint);
    if (prior) return prior;
    const call = await intakeCall(workspaceId, input, actor);
    if (call.work_order_id || call.service_visit_id) throw new Error("VOICE_ORDER_ALREADY_CREATED");
    const result = await createVoiceWorkOrderInTransaction(workspaceId, input, actor);
    await remember(workspaceId, idempotencyKey, operation, { fingerprint, result });
    return result;
  });
}

async function createVoiceWorkOrderInTransaction(workspaceId: string, input: ServiceIntakeInput, actor: VoiceActor, appointment?: { spokenLabel: string; startsAt: string; endsAt: string }) {
  const appointmentLabel = appointment?.spokenLabel;
  const preview = await previewServiceIntake(workspaceId, input);
  if (preview.missingFields.length || preview.requiresConfirmation.length) throw new Error("VOICE_INTAKE_NOT_CONFIRMED");
  const callerBeforeCreate = await lookupCaller(workspaceId, input.callerPhone, input);
  const { contact, site } = await resolveContactAndSite(workspaceId, input);
  const workOrder = await createRecord(workspaceId, "work_order", {
    title: `${input.serviceCategory}: ${input.issueDescription?.slice(0, 80)}`,
    description: input.issueDescription,
    status: "new",
    priority: input.urgency,
    contact_id: contact.id,
    service_site_id: site.id,
    requested_at: now(),
    source: "voice",
    source_type: "voice_call",
    source_id: input.providerCallId,
    notes: `Created automatically by ${voiceActorLabel(actor)}. Integration principal: ${actor.integrationPrincipalId}`,
    aggregate_version: 1,
  });
  const call = await queryOne<Record<string, unknown>>(
    `SELECT * FROM ${businessTable("voice_call")} WHERE workspace_id = ? AND provider = 'retell' AND deleted_at IS NULL AND provider_call_id = ?`,
    [workspaceId, input.providerCallId],
  );
  if (!call) throw new Error("VOICE_CALL_NOT_FOUND");
  await updateRecord(workspaceId, "voice_call", String(call.id), {
    contact_id: contact.id, service_site_id: site.id, work_order_id: workOrder.id,
    outcome: "work_order_created", review_status: "not_required", primary_intent: input.serviceCategory,
  });
  await updateRecord(workspaceId, "voice_intake_session", String(preview.intakeSessionId), { status: "completed", completed_at: now() });
  await recordVoiceCreationActivity(workspaceId, actor, "work_order", workOrder, {
    title: workOrder.title,
    source: "voice",
    voiceCallId: input.providerCallId,
    contactId: contact.id,
    serviceSiteId: site.id,
  });
  if (!callerBeforeCreate.contact?.id) {
    await recordVoiceCreationActivity(workspaceId, actor, "contact", contact, {
      name: contact.name,
      source: "voice",
      voiceCallId: input.providerCallId,
    });
  }
  if (!callerBeforeCreate.sites.some(siteRecord => String(siteRecord.id) === String(site.id))) {
    await recordVoiceCreationActivity(workspaceId, actor, "service_site", site, {
      name: site.name,
      contactId: contact.id,
      voiceCallId: input.providerCallId,
    });
  }
  await writeAuditEvent({
    workspaceId,
    actorType: "agent",
    actorId: voiceActorLabel(actor),
    action: "record.update",
    entityType: "voice_call",
    entityId: String(call.id),
    after: {
      outcome: "work_order_created",
      workOrderId: workOrder.id,
      contactId: contact.id,
      serviceSiteId: site.id,
      createdBy: actor.integrationPrincipalId,
    },
  });
  const recipientEmail = typeof contact.email === "string" ? contact.email.trim() : "";
  const confirmation = recipientEmail
    ? await (async () => {
        const conversation = await createConversation(workspaceId, {
          contactId: String(contact.id), workOrderId: String(workOrder.id), serviceSiteId: String(site.id), voiceCallId: String(call.id), subject: String(workOrder.title ?? "Service request"),
        });
        await createVoiceMessage(workspaceId, {
          conversationId: String(conversation.id), contactId: String(contact.id), voiceCallId: input.providerCallId,
          transcript: typeof call.transcript_text === "string" ? call.transcript_text : undefined,
          summary: typeof call.summary === "string" ? call.summary : undefined,
          createdAt: typeof call.ended_at === "string" ? call.ended_at : undefined,
        });
        const confirmationCode = String(workOrder.id).slice(-8).toUpperCase();
        const message = await createNotificationMessage(workspaceId, {
          conversationId: String(conversation.id), contactId: String(contact.id), workOrderId: String(workOrder.id),
          notificationType: "work_order_confirmation", channel: "email", recipientAddress: recipientEmail,
          subject: `Service request received — ${confirmationCode}`,
          bodyText: `Hi ${String(contact.name ?? "Customer")}, we received your service request and created work order ${confirmationCode}. ${String(workOrder.title)}. ${appointmentLabel ? `Your appointment is confirmed for ${appointmentLabel}.` : "Our team will follow up with scheduling details."}`,
          provider: "resend",
          payload: { source: "voice_intake", confirmationCode },
        });
        const outboxId = await enqueueOutboxMessage(workspaceId, "message_delivery.email", {
        to: recipientEmail,
        contactName: contact.name,
        workOrderId: workOrder.id,
        title: workOrder.title,
        priority: input.urgency,
        serviceAddress: input.serviceAddress,
          confirmationCode, appointmentLabel, startsAt: appointment?.startsAt, endsAt: appointment?.endsAt,
          conversationId: conversation.id,
          notificationId: message.notificationId,
          messageId: message.messageId,
          deliveryId: message.deliveryId,
        }, { correlationId: input.providerCallId });
        return { outboxId, conversationId: conversation.id, notificationId: message.notificationId, messageId: message.messageId, deliveryId: message.deliveryId };
      })()
    : null;
  return { workOrderId: workOrder.id, contactId: contact.id, serviceSiteId: site.id, confirmationCode: String(workOrder.id).slice(-8).toUpperCase(), confirmationEmailOutboxId: confirmation?.outboxId ?? null, conversationId: confirmation?.conversationId ?? null, notificationId: confirmation?.notificationId ?? null, messageId: confirmation?.messageId ?? null, deliveryId: confirmation?.deliveryId ?? null };
}

interface CallState {
  id: string; caller_phone: string; work_order_id: string | null; service_visit_id: string | null;
  review_status: string; outcome: string; status: string;
}

async function intakeCall(workspaceId: string, input: ServiceIntakeInput, actor: VoiceActor) {
  const call = await queryOne<CallState>(
    `SELECT * FROM ${businessTable("voice_call")} WHERE workspace_id=? AND provider='retell' AND deleted_at IS NULL AND provider_call_id=?`,
    [workspaceId, input.providerCallId],
  );
  if (!call) throw new Error("VOICE_CALL_NOT_FOUND");
  if (actor.providerCallId !== input.providerCallId || !input.callerPhone || call.caller_phone !== normalizeE164(input.callerPhone)) {
    throw new Error("VOICE_CALL_INVALID");
  }
  return call;
}

async function confirmedIntake(workspaceId: string, call: CallState, input: ServiceIntakeInput, actor: VoiceActor) {
  if (call.outcome !== "pending" || call.review_status === "needs_review" || call.status === "failed"
    || call.work_order_id || call.service_visit_id) return;
  const session = await queryOne<{ confirmed_values_json: string; id: string; warnings_json: string }>(
    `SELECT id, confirmed_values_json, warnings_json FROM ${businessTable("voice_intake_session")}
     WHERE workspace_id=? AND voice_call_id=? AND deleted_at IS NULL AND status='ready' AND confirmation_state='confirmed'`,
    [workspaceId, call.id],
  );
  if (!session || !session.confirmed_values_json || session.warnings_json !== "[]") return;
  let values: ServiceIntakeInput;
  try { values = JSON.parse(session.confirmed_values_json); }
  catch { return; }
  if (!values || !Array.isArray(values.confirmedFields) || !Array.isArray(input.confirmedFields)
    || !REQUIRED_FIELDS.every(f => typeof values[f] === "string" && String(values[f]).trim())
    || !CONFIRM_FIELDS.every(f => values.confirmedFields?.includes(f))) return;
  // Recheck even when the preview was clean. Another call may have booked
  // the same request since the customer was offered a choice.
  const matches = await getRecords(workspaceId, "contact", { filters: { phone: call.caller_phone }, limit: 2 });
  if (matches.length > 1) return;
  const caller = await lookupCaller(workspaceId, input.callerPhone, input);
  if ((await duplicateWork(workspaceId, input, caller.contact?.id)).length) return;
  const fingerprint = intakeFingerprint(values, actor);
  return intakeFingerprint(input, actor) === fingerprint ? digest([call.id, session.id, fingerprint]) : undefined;
}

// Keep a single actionable review on the call. A delayed callback must not
// reopen resolved work or replace a successful booking with a failure.
async function handOff(workspaceId: string, call: CallState, actor: VoiceActor) {
  if (call.work_order_id || call.service_visit_id || call.review_status === "resolved") return;
  if (await queryOne(`SELECT id FROM ${businessTable("voice_follow_up")}
    WHERE workspace_id=? AND voice_call_id=? AND deleted_at IS NULL AND status IN ('open','in_progress')`, [workspaceId, call.id])) return;
  const followUp = await createRecord(workspaceId, "voice_follow_up", {
    voice_call_id: call.id, reason: "Call back to verify the service request and agree on an available technician and time.",
    priority: "high", status: "open",
  });
  await updateRecord(workspaceId, "voice_call", call.id, { outcome: "follow_up_created", review_status: "needs_review" });
  await recordVoiceCreationActivity(workspaceId, actor, "voice_follow_up", followUp, { voiceCallId: call.id, status: "open" });
}

export async function getAvailableVoiceSlots(
  workspaceId: string, from = new Date(), count = 2, input?: ServiceIntakeInput, actor?: VoiceActor,
) {
  // The unbound legacy request has no confirmed caller or delegated authority.
  if (!input || !actor) return [];
  if (!Number.isFinite(from.getTime()) || !Number.isInteger(count) || count < 1 || count > 10) {
    throw new Error("VOICE_SLOT_QUERY_INVALID");
  }
  return runWithDatabaseTransaction(async () => {
    const call = await intakeCall(workspaceId, input, actor);
    const intake = await confirmedIntake(workspaceId, call, input, actor);
    const auth = intake && await voiceAuthority(workspaceId, actor);
    const slots: Array<{ id: string; startsAt: string; endsAt: string; spokenLabel: string }> = [];
    if (auth && intake) {
      const candidates = await voiceCapacity(auth, input.serviceCategory!, new Date(Math.max(Date.now(), from.getTime())));
      for (const candidate of candidates) {
        const { startsAt, endsAt, spokenLabel } = candidate;
        if (slots.some(slot => slot.startsAt === startsAt)) continue;
        const id = `slot_${randomUUID()}`;
        const expiresAt = new Date(Math.min(Date.parse(startsAt), Date.now() + 15 * 60_000)).toISOString();
        if (expiresAt <= now()) continue;
        await execute(
          `INSERT INTO voice_intake_slot_tokens (workspace_id, token, starts_at, ends_at, expires_at, subject_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [workspaceId, id, startsAt, endsAt, expiresAt, bindOffer(auth, intake, candidate, id, expiresAt), now()],
        );
        slots.push({ id, startsAt, endsAt, spokenLabel });
        if (slots.length === count) break;
      }
    }
    if (!slots.length) await handOff(workspaceId, call, actor);
    return slots;
  });
}

// A receipt proves the original commit. It cannot promise an appointment
// again after a dispatcher has cancelled, reassigned or moved it.
export async function voiceAppointmentCurrent(workspaceId: string, receipt: Record<string, unknown>) {
  return Boolean(await queryOne(
    `SELECT v.id FROM ${businessTable("service_visit")} v
     JOIN ${businessTable("work_order")} w ON w.workspace_id=v.workspace_id AND w.id=v.work_order_id
     JOIN ${TABLES.scheduleEntries} s ON s.workspace_id=v.workspace_id AND s.id=v.schedule_entry_id
       AND s.subject_id=v.id AND s.subject_type='service_visit'
     JOIN ${TABLES.assignments} a ON a.workspace_id=v.workspace_id AND a.id=v.assignment_id
       AND a.subject_id=v.id AND a.subject_type='service_visit' AND a.resource_id=s.resource_id
     WHERE v.workspace_id=? AND w.id=? AND w.deleted_at IS NULL AND w.status='planned'
       AND v.deleted_at IS NULL AND v.status='scheduled' AND a.status IN ('assigned','accepted')
       AND s.start_at=? AND s.end_at=? AND v.scheduled_start=s.start_at AND v.scheduled_end=s.end_at
       AND s.start_at>? AND s.status='confirmed' AND s.conflict_state='none'
       AND (? IS NULL OR (v.id=? AND a.id=? AND s.id=?))`,
    [workspaceId, receipt.workOrderId, receipt.startsAt, receipt.endsAt, now(),
      receipt.serviceVisitId ?? null, receipt.serviceVisitId ?? null, receipt.assignmentId ?? null, receipt.scheduleEntryId ?? null],
  ));
}

const SCHEDULE = "service_intake.create_and_schedule";
export async function createAndScheduleVoiceWork(
  workspaceId: string, input: ServiceIntakeInput, actor: VoiceActor, idempotencyKey: string,
) {
  const token = input.selectedSlotId;
  if (!token || typeof token !== "string") throw new Error("VOICE_SLOT_REQUIRED");
  const result = await runWithDatabaseTransaction(async () => {
    const call = await intakeCall(workspaceId, input, actor);
    const auth = await voiceAuthority(workspaceId, actor);
    if (!auth) return handOff(workspaceId, call, actor);
    const fingerprint = digest([intakeFingerprint(input, actor), token, auth.keyId]);
    const prior = await replay<Record<string, unknown>>(workspaceId, idempotencyKey, SCHEDULE, fingerprint);
    if (prior) {
      if (call.work_order_id !== prior.workOrderId || call.service_visit_id !== prior.serviceVisitId
        || !await voiceAppointmentCurrent(workspaceId, prior)) throw new Error("VOICE_BOOKING_CHANGED");
      return prior;
    }
    const intake = await confirmedIntake(workspaceId, call, input, actor);
    const slot = await queryOne<{ starts_at: string; ends_at: string; expires_at: string; subject_key: string }>(
      `SELECT starts_at, ends_at, expires_at, subject_key FROM voice_intake_slot_tokens
       WHERE workspace_id=? AND token=? AND consumed_at IS NULL AND expires_at>? AND starts_at>?`,
      [workspaceId, token, now(), now()],
    );
    if (!intake || !slot?.subject_key) return handOff(workspaceId, call, actor);
    const candidates = await voiceCapacity(auth, input.serviceCategory!, new Date(slot.starts_at));
    const match = candidates.find(c => c.startsAt === slot.starts_at && c.endsAt === slot.ends_at
      && bindOffer(auth, intake, c, token, slot.expires_at) === slot.subject_key);
    if (!match) return handOff(workspaceId, call, actor);

    const claimedAt = now();
    const claim = await query(
      `UPDATE voice_intake_slot_tokens SET consumed_at=?
       WHERE workspace_id=? AND token=? AND consumed_at IS NULL AND subject_key=? AND expires_at>? AND starts_at>?`,
      [claimedAt, workspaceId, token, slot.subject_key, claimedAt, claimedAt],
    );
    if (claim.rowsAffected !== 1) return handOff(workspaceId, call, actor);
    // No inner work-order receipt. Only the complete transaction may be replayed.
    const work = await createVoiceWorkOrderInTransaction(workspaceId, input, actor, match);
    const orderId = String(work.workOrderId);
    if (!await getRecord(workspaceId, "work_order", orderId, { visibilityScope: auth.visibilityScope })) {
      throw new Error("VOICE_DISPATCH_DENIED");
    }
    const triage = await triageWorkOrder(workspaceId, orderId, auth.dispatcher, 1);
    await createVisit(workspaceId, orderId, auth.dispatcher, triage.newVersion, {
      technicianId: match.technicianId, scheduledStart: match.startsAt, scheduledEnd: match.endsAt,
      notes: "Scheduled through Voice Intake",
    });
    const confirmed = await confirmedDispatch(workspaceId, orderId, match);
    if (!confirmed) throw new Error("VOICE_DISPATCH_NOT_CONFIRMED");
    await execute("UPDATE voice_intake_slot_tokens SET subject_key=? WHERE workspace_id=? AND token=?",
      [confirmed.serviceVisitId, workspaceId, token]);
    await updateRecord(workspaceId, "voice_call", call.id, {
      service_visit_id: confirmed.serviceVisitId, outcome: "visit_scheduled",
    });
    await writeAuditEvent({
      workspaceId, actorType: "agent", actorId: voiceActorLabel(actor), action: "record.update",
      entityType: "voice_call", entityId: call.id,
      after: { outcome: "visit_scheduled", workOrderId: orderId, ...confirmed, createdBy: actor.integrationPrincipalId,
        dispatchKeyId: auth.keyId, resourceId: match.resourceId, startsAt: match.startsAt, endsAt: match.endsAt },
    });
    const receipt = { ...work, ...confirmed, startsAt: match.startsAt, endsAt: match.endsAt };
    await remember(workspaceId, idempotencyKey, SCHEDULE, { fingerprint, result: receipt });
    return receipt;
  });
  // Business unavailability commits the operator task first. Unexpected write
  // failures propagate out of the transaction and leave the token retryable.
  if (!result) throw new Error("VOICE_SLOT_UNAVAILABLE");
  return result;
}

export async function createVoiceFollowUp(workspaceId: string, input: { providerCallId: string; callId?: string; reason: string; priority?: Urgency; callbackWindow?: string }, idempotencyKey: string) {
  return runWithDatabaseTransaction(() => followUpInTransaction(workspaceId, input, idempotencyKey));
}

async function followUpInTransaction(
  workspaceId: string, input: Parameters<typeof createVoiceFollowUp>[1], idempotencyKey: string,
) {
  const operation = "service_intake.create_follow_up";
  // The signed-in reviewer owns a separate receipt and validates edited fields.
  const fingerprint = input.callId ? undefined : digest([input.providerCallId, input.reason, input.priority, input.callbackWindow]);
  const prior = await replay<Record<string, unknown>>(workspaceId, idempotencyKey, operation, fingerprint);
  if (prior) return prior;
  const call = input.callId
    ? await getRecord(workspaceId, "voice_call", input.callId)
    : await queryOne<Record<string, unknown>>(`SELECT * FROM ${businessTable("voice_call")} WHERE workspace_id = ? AND provider = 'retell' AND deleted_at IS NULL AND provider_call_id = ?`, [workspaceId, input.providerCallId]);
  if (!call || call.provider_call_id !== input.providerCallId) throw new Error("VOICE_CALL_NOT_FOUND");
  if (!input.callId) {
    if (call.service_visit_id) throw new Error("VOICE_ORDER_ALREADY_CREATED");
    const existing = await queryOne<{ id: string }>(
      `SELECT id FROM ${businessTable("voice_follow_up")}
       WHERE workspace_id=? AND voice_call_id=? AND deleted_at IS NULL AND status IN ('open','in_progress') LIMIT 1`,
      [workspaceId, call.id]);
    if (existing) {
      const result = { followUpId: existing.id, accepted: true };
      await remember(workspaceId, idempotencyKey, operation, { fingerprint, result });
      return result;
    }
  }
  const followUp = await createRecord(workspaceId, "voice_follow_up", {
    voice_call_id: call.id, contact_id: call.contact_id, work_order_id: call.work_order_id,
    reason: input.reason, priority: input.priority ?? "high", callback_window: input.callbackWindow, status: "open",
  });
  await updateRecord(workspaceId, "voice_call", String(call.id), {
    outcome: call.service_visit_id ? "visit_scheduled" : "follow_up_created", review_status: "needs_review",
  });
  const result = { followUpId: followUp.id, accepted: true };
  await remember(workspaceId, idempotencyKey, operation, fingerprint ? { fingerprint, result } : result);
  return result;
}
