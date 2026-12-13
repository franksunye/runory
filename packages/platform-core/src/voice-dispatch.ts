import { createHash } from "node:crypto";
import { resolveApiKey } from "./api-keys";
import { resolveWorkspaceCommandPlan } from "./command-contracts";
import { authorizeCommandActor } from "./command-contracts/authorization";
import { TABLES, businessTable } from "./contracts";
import { BusinessError, InvalidInputError } from "./context";
import { queryOne, queryAll } from "./db";
import { dispatchMember } from "./dispatch-member";
import { getRecord } from "./metadata";
import { detectConflicts } from "./schedule";
import { voiceWindows } from "./voice-windows";
import type { VoiceActor } from "./voice-intake";

interface DispatchPolicy {
  workspaceId: string;
  providerResourceId: string;
  timeZone: string;
  opensAt: string;
  closesAt: string;
  weekdays: number[];
  services: Record<string, { requiredSkill: string; durationMinutes: number }>;
}

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Dispatch is opt-in for one mapped installation. A provider credential alone
// cannot name a dispatcher, set working hours, or choose its own service duration.
export async function voiceAuthority(workspaceId: string, actor: VoiceActor) {
  let policy: DispatchPolicy;
  try { policy = JSON.parse(process.env.RUNORY_VOICE_DISPATCH_POLICY ?? ""); }
  catch { return; }
  const token = process.env.RUNORY_VOICE_DISPATCH_KEY;
  if (!token || policy?.workspaceId !== workspaceId || typeof policy.providerResourceId !== "string"
    || !policy.providerResourceId || actor.provider !== "retell") return;
  const mapping = await queryAll<{ workspace_id: string; id: string }>(
    `SELECT workspace_id, id FROM ${businessTable("voice_provider_reference")}
     WHERE provider='retell' AND resource_type='agent' AND provider_resource_id=? AND status='active' AND deleted_at IS NULL LIMIT 2`,
    [policy.providerResourceId],
  );
  if (mapping.length !== 1 || mapping[0].workspace_id !== workspaceId
    || actor.integrationPrincipalId !== `integration:${mapping[0].id}`) return;
  const key = await resolveApiKey(token, workspaceId);
  if (!key?.scopes.includes("records:write") || !key.scopes.includes("workspace:read")) return;
  const dispatcher = { type: "api_key" as const, id: key.principal.userId };
  try {
    for (const command of ["work_order.triage", "work_order.create_visit"]) {
      const plan = await resolveWorkspaceCommandPlan(workspaceId, command);
      await authorizeCommandActor(workspaceId, dispatcher, plan.contract);
    }
  } catch (error) {
    if (error instanceof BusinessError) return;
    throw error;
  }
  return { policy, dispatcher, keyId: key.principal.apiKeyId!,
    visibilityScope: { userId: dispatcher.id, role: key.workspaceRole } };
}

type Authority = NonNullable<Awaited<ReturnType<typeof voiceAuthority>>>;
interface Technician { id: string; resource_id: string; user_id: string; skills: string | null }

export async function voiceCapacity(auth: Authority, category: string, from: Date) {
  const { policy, visibilityScope } = auth;
  const { workspaceId } = policy;
  if (!policy.services || !Object.hasOwn(policy.services, category)) return [];
  const service = policy.services[category];
  if (typeof service?.requiredSkill !== "string" || !service.requiredSkill.trim()) return [];
  const windows = voiceWindows({ ...policy, durationMinutes: service.durationMinutes }, from);
  if (!windows.length) return [];
  // A mandatory completion form is a prerequisite of work_order.create_visit.
  const deliverable = await queryOne(
    `SELECT b.id FROM ${TABLES.formBindings} b JOIN ${TABLES.formDefinitions} d
     ON d.workspace_id=b.workspace_id AND d.id=b.form_definition_id
     WHERE b.workspace_id=? AND b.active=1 AND b.usage_type='service_deliverable'
       AND b.usage_key='service_visit_completion' AND b.requirement_policy='required'
       AND d.status='active' AND d.active_version_id IS NOT NULL LIMIT 1`, [workspaceId]);
  if (!deliverable) return [];
  const rows = await queryAll<Technician>(
    `SELECT t.id, t.user_id, t.resource_id, t.skills FROM ${businessTable("technician")} t
     JOIN ${TABLES.resources} r ON r.id=t.resource_id AND r.workspace_id=t.workspace_id AND r.user_id=t.user_id
     WHERE t.workspace_id=? AND t.deleted_at IS NULL AND t.availability_status='available' AND r.active=1 AND r.resource_type='technician'
       AND NOT EXISTS (SELECT 1 FROM ${TABLES.resources} alt WHERE alt.workspace_id=r.workspace_id
         AND alt.user_id=r.user_id AND alt.id<>r.id AND alt.resource_type='technician' AND alt.active=1)
       AND NOT EXISTS (SELECT 1 FROM ${businessTable("technician")} alt WHERE alt.workspace_id=t.workspace_id
         AND (alt.resource_id=t.resource_id OR alt.user_id=t.user_id) AND alt.id<>t.id)
     ORDER BY t.id`, [workspaceId],
  );
  const candidates = [];
  for (const tech of rows) {
    if (!tech.skills?.split(",").some(skill => skill.trim().toLowerCase() === service.requiredSkill.trim().toLowerCase())) continue;
    if (!await getRecord(workspaceId, "technician", tech.id, { visibilityScope })) continue;
    try { await dispatchMember(workspaceId, tech.user_id); }
    catch (error) {
      if (error instanceof InvalidInputError) continue;
      throw error;
    }
    const start = windows[0].startsAt;
    const end = windows[windows.length - 1].endsAt;
    // Check the whole range once per resource, without the Planning UI's page limit.
    const busy = await detectConflicts(workspaceId, tech.resource_id, start, end);
    const uncertain = await queryAll<{ startAt: string; endAt: string }>(
      `SELECT CASE WHEN julianday(start_at)<julianday(end_at) THEN start_at ELSE '' END AS startAt, end_at AS endAt FROM ${TABLES.scheduleEntries}
       WHERE workspace_id=? AND resource_id=? AND status IN ('tentative','confirmed')
       AND (COALESCE(julianday(start_at)<julianday(end_at),0)=0
         OR (status='tentative' AND julianday(start_at)<julianday(?) AND julianday(end_at)>julianday(?)))`,
      [workspaceId, tech.resource_id, end, start],
    );
    const intervals = [...busy, ...uncertain].map(row => [Date.parse(row.startAt), Date.parse(row.endAt)]);
    if (intervals.some(([s, e]) => !(s < e))) continue;
    const free = windows.filter(w => !intervals.some(([s, e]) => s < Date.parse(w.endsAt) && e > Date.parse(w.startsAt)));
    for (const window of free) {
      candidates.push({ ...window, technicianId: tech.id, resourceId: tech.resource_id, userId: tech.user_id });
    }
  }
  return candidates.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export type VoiceCapacity = Awaited<ReturnType<typeof voiceCapacity>>[number];

// subject_key holds only a commitment before selection and a Visit ID after it.
// This intentionally invalidates legacy tokens without changing the module schema.
export function bindOffer(auth: Authority, intake: string, slot: VoiceCapacity, token: string, expiresAt: string) {
  return digest([auth.policy, auth.keyId, intake, slot, token, expiresAt]);
}

export async function confirmedDispatch(workspaceId: string, orderId: string, slot: VoiceCapacity) {
  return queryOne<{ serviceVisitId: string; assignmentId: string; scheduleEntryId: string }>(
    `SELECT v.id AS serviceVisitId, a.id AS assignmentId, s.id AS scheduleEntryId
     FROM ${businessTable("service_visit")} v
     JOIN ${TABLES.assignments} a ON a.workspace_id=v.workspace_id AND a.id=v.assignment_id
       AND a.subject_type='service_visit' AND a.subject_id=v.id AND a.status='assigned'
     JOIN ${TABLES.scheduleEntries} s ON s.workspace_id=v.workspace_id AND s.id=v.schedule_entry_id
       AND s.subject_type='service_visit' AND s.subject_id=v.id AND s.resource_id=a.resource_id
       AND s.start_at=v.scheduled_start AND s.end_at=v.scheduled_end AND s.status='confirmed' AND s.conflict_state='none'
     JOIN ${TABLES.visitExecutionItems} x ON x.workspace_id=v.workspace_id AND x.visit_id=v.id
       AND x.assignment_id=a.id AND x.resource_id=s.resource_id AND x.schedule_entry_id=s.id AND x.status='ready'
     WHERE v.workspace_id=? AND v.work_order_id=? AND v.status='scheduled' AND v.technician_id=?
       AND s.resource_id=? AND s.start_at=? AND s.end_at=?`,
    [workspaceId, orderId, slot.technicianId, slot.resourceId, slot.startsAt, slot.endsAt],
  );
}
