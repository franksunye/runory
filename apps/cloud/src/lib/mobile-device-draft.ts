import type { FormBlock } from "@runory/contracts";

// Device copies are optional, short-lived recovery aids, never a command queue.
export const DEVICE_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
export const DEVICE_DRAFT_MAX_BYTES = 128 * 1024;
export const DEVICE_DRAFT_MAX_RECORDS = 10;
export const DEVICE_DRAFT_PREFIX = "runory:mobile-draft:v1:";
export const DEVICE_DRAFT_IDENTITY_KEY = `${DEVICE_DRAFT_PREFIX}identity`;
export const DEVICE_DRAFT_CLEAR_EVENT = "runory:device-drafts-cleared";

type DraftStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
export interface DeviceDraftLease { userId: string; epoch: string }
export interface DeviceDraftAccess {
  id: string;
  workspaceRole?: string | null;
  organizationRole?: string | null;
  currentUser?: { userId: string } | null;
  accessSummary?: { permissions: string[] } | null;
}
interface DraftWorkItem {
  workspace_id: string;
  instance_id: string;
  status: string;
  assignee_type: string | null;
  assignee_id: string | null;
  claimed_by: string | null;
}
export interface DeviceDraftScope {
  userId: string;
  workspaceId: string;
  workspaceRouteId?: string;
  workItemId: string;
  workItemVersion: number;
  formDefinitionId: string;
  formVersionId: string | null;
  subjectType: string | null;
  subjectId: string | null;
  schema: string;
}
export interface DeviceDraftSnapshot {
  answers: Record<string, unknown>;
  incompleteEvidence: number;
  signatureOmitted: boolean;
  hasChecklistNotes: boolean;
}
interface StoredDraft {
  version: 1;
  scope: DeviceDraftScope;
  updatedAt: number;
  snapshot?: DeviceDraftSnapshot;
  closed?: true;
  acknowledged?: true;
  disabled?: true;
  workspaceRoutes?: string[];
}
export type DeviceDraftRead =
  | { status: "found"; snapshot: DeviceDraftSnapshot; updatedAt: number }
  | { status: "none" | "stale" | "unavailable" | "closed" | "disabled" };
export type DeviceDraftWrite = "saved" | "unavailable" | "full" | "closed" | "disabled";

/** A conservative UI gate, never a replacement for command authorization. */
export function canRecoverDeviceDraft(access: DeviceDraftAccess, item: DraftWorkItem): boolean {
  const userId = access.currentUser?.userId;
  const admin = access.workspaceRole === "admin" || ["owner", "admin"].includes(access.organizationRole ?? "");
  const permissions = access.accessSummary?.permissions ?? [];
  const permission = (value: string) => permissions.includes("*") || permissions.includes(value);
  if (!userId || access.id !== item.workspace_id || (!admin && access.workspaceRole !== "member")
    || !["ready", "active", "returned"].includes(item.status) || !permission("forms.submission.submit")) return false;
  const visit = item.instance_id.startsWith("visit_execution:");
  if (visit && !permission("visit.execute")) return false;
  if (visit && admin) return true;
  if (item.claimed_by && item.claimed_by !== userId) return false;
  return (item.assignee_type === "user" && item.assignee_id === userId)
    || (item.assignee_type !== "user" && item.claimed_by === userId);
}

function storageOrNull(): DraftStorage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function key(scope: DeviceDraftScope) {
  // Isolate revisions as well as identities. A late pagehide in an older tab
  // must not overwrite a newer task/schema's unsent inputs. Include key bytes
  // in the per-record budget below; no lossy hash is an isolation boundary.
  return `${DEVICE_DRAFT_PREFIX}${encodeURIComponent(scopeIdentity(scope))}`;
}
function scopeIdentity(scope: DeviceDraftScope) { return JSON.stringify({...scope, workspaceRouteId: undefined}); }
function sameScope(left: DeviceDraftScope, right: DeviceDraftScope) {
  return scopeIdentity(left) === scopeIdentity(right);
}
function workspaceRoutes(scope: DeviceDraftScope, current?: StoredDraft | null) {
  return [...new Set([scope.workspaceId, scope.workspaceRouteId, current?.scope.workspaceRouteId, ...(current?.workspaceRoutes ?? [])]
    .filter((value): value is string => typeof value === "string"))].slice(0, 8);
}
function owns(storage: DraftStorage, lease: DeviceDraftLease, scope?: DeviceDraftScope): boolean {
  const current = JSON.parse(storage.getItem(DEVICE_DRAFT_IDENTITY_KEY) ?? "null");
  return current?.userId === lease.userId && current?.epoch === lease.epoch
    && (!scope || scope.userId === lease.userId);
}
function keys(storage: DraftStorage) {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((value): value is string => Boolean(value?.startsWith(DEVICE_DRAFT_PREFIX)) && value !== DEVICE_DRAFT_IDENTITY_KEY);
}
function parse(value: string | null, now: number): StoredDraft | null {
  if (!value || value.length * 2 > DEVICE_DRAFT_MAX_BYTES) return null;
  const data = JSON.parse(value) as StoredDraft;
  if (data.version !== 1 || !object(data.scope) || !Number.isFinite(data.updatedAt)
    || data.updatedAt > now + 60_000 || now - data.updatedAt >= DEVICE_DRAFT_TTL_MS
    || (!data.closed && !data.acknowledged && !data.disabled && (!object(data.snapshot) || !object(data.snapshot.answers)))) return null;
  return data;
}
function prune(storage: DraftStorage, now: number) {
  for (const entry of keys(storage)) {
    try { if (!parse(storage.getItem(entry), now)) storage.removeItem(entry); }
    catch { storage.removeItem(entry); }
  }
}

/** Only call after current online workspace authentication has identified the user. */
export function activateDeviceDraftIdentity(userId: string, storage = storageOrNull(), now = Date.now()): DeviceDraftLease | null {
  if (!storage || !userId) return null;
  try {
    let current: DeviceDraftLease | null = null;
    try { current = JSON.parse(storage.getItem(DEVICE_DRAFT_IDENTITY_KEY) ?? "null"); } catch { /* Start clean. */ }
    if (current?.userId !== userId || typeof current.epoch !== "string") {
      for (const entry of keys(storage)) storage.removeItem(entry);
      current = { userId, epoch: `${now}-${Math.random().toString(36).slice(2)}` };
      storage.setItem(DEVICE_DRAFT_IDENTITY_KEY, JSON.stringify(current));
    }
    prune(storage, now);
    return current;
  } catch { return null; }
}

/** Invalidating the lease also prevents an older tab/save callback recreating a copy. */
export function clearDeviceDrafts(storage = storageOrNull()) {
  if (storage) {
    try {
      storage.removeItem(DEVICE_DRAFT_IDENTITY_KEY);
      for (const entry of keys(storage)) storage.removeItem(entry);
    } catch { /* Storage may be disabled or unavailable. */ }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DEVICE_DRAFT_CLEAR_EVENT));
}

/** Pause stale tabs while retaining same-account recovery until reauthentication. */
export function suspendDeviceDrafts(storage = storageOrNull()) {
  if (storage) {
    try {
      const previous = JSON.parse(storage.getItem(DEVICE_DRAFT_IDENTITY_KEY) ?? "null") as DeviceDraftLease | null;
      storage.removeItem(DEVICE_DRAFT_IDENTITY_KEY);
      if (typeof previous?.userId === "string") storage.setItem(DEVICE_DRAFT_IDENTITY_KEY, JSON.stringify({
        userId: previous.userId, epoch: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      } satisfies DeviceDraftLease));
    } catch { /* Open forms are still paused by the event below. */ }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DEVICE_DRAFT_CLEAR_EVENT));
}

/** Called only after successful OTP verification returned the authenticated user. */
export function confirmDeviceDraftSignIn(userId: string, storage = storageOrNull()) {
  activateDeviceDraftIdentity(userId, storage);
  suspendDeviceDrafts(storage);
}

/** Only an authoritative workspace access denial calls this, never a command rejection. */
export function clearWorkspaceDeviceDrafts(workspaceId: string, storage = storageOrNull()) {
  if (storage) {
    try {
      for (const entry of keys(storage)) {
        let draft: StoredDraft | null;
        try { draft = JSON.parse(storage.getItem(entry) ?? "null") as StoredDraft | null; } catch { draft = null; }
        if (!draft?.scope || draft.scope.workspaceId === workspaceId || draft.scope.workspaceRouteId === workspaceId
          || draft.workspaceRoutes?.includes(workspaceId)) storage.removeItem(entry);
      }
    } catch { /* Storage cleanup cannot replace the server's access decision. */ }
  }
  // Stop already-open writers from recreating a revoked workspace's copy.
  // Other workspace copies remain available after fresh online re-entry.
  suspendDeviceDrafts(storage);
}

export function isDeviceDraftIdentityActive(lease: DeviceDraftLease, storage = storageOrNull()): boolean {
  try { return Boolean(storage && owns(storage, lease)); } catch { return false; }
}

export function hasDeviceDraftIdentityChanged(lease: DeviceDraftLease, storage = storageOrNull()): boolean {
  // Unavailable optional storage is not proof that server authentication changed.
  try { return Boolean(storage && !owns(storage, lease)); } catch { return false; }
}

/** Whitelist form inputs. Never serialize upload files/URLs, auth state, or signature blocks. */
export function deviceDraftSnapshot(blocks: FormBlock[], raw: Record<string, unknown>): DeviceDraftSnapshot {
  const answers: Record<string, unknown> = Object.create(null);
  let incompleteEvidence = 0;
  let signatureOmitted = false;
  let hasChecklistNotes = false;
  for (const block of blocks) {
    const answerKey = block.field_key ?? block.id;
    const value = raw[block.block_type === "field" ? answerKey : block.id];
    if (block.block_type === "field" && (value === null || typeof value === "string" || typeof value === "boolean"
      || (typeof value === "number" && Number.isFinite(value)))) answers[answerKey] = value;
    if (block.block_type === "checklist" && object(value)) {
      const items: Record<string, unknown> = Object.create(null);
      for (const item of block.items ?? []) {
        const entry = value[item.id];
        if (!object(entry)) continue;
        const notes = typeof entry.notes === "string" ? entry.notes : "";
        hasChecklistNotes ||= notes.length > 0;
        items[item.id] = { result: ["pass", "fail", "na"].includes(String(entry.result)) ? entry.result : null, notes };
      }
      answers[block.id] = items;
    }
    if (block.block_type === "evidence" && Array.isArray(value)) {
      const ids = new Set<string>();
      for (const entry of value) {
        if (object(entry) && entry.status === "uploaded" && typeof entry.id === "string"
          && /^[A-Za-z0-9_-]{1,256}$/.test(entry.id)) ids.add(entry.id);
        else incompleteEvidence += 1;
      }
      answers[block.id] = [...ids].map((id) => ({ localId: `recovered-${id}`, id, attachmentId: id,
        status: "uploaded", progress: 100, previewUrl: "" }));
    }
    if (block.block_type === "signature" && value !== undefined) signatureOmitted = true;
  }
  return { answers, incompleteEvidence, signatureOmitted, hasChecklistNotes };
}

function sanitizeSnapshot(scope: DeviceDraftScope, snapshot: DeviceDraftSnapshot): DeviceDraftSnapshot {
  const blocks = (JSON.parse(scope.schema) as { blocks: FormBlock[] }).blocks;
  const safe = deviceDraftSnapshot(blocks, snapshot.answers);
  safe.incompleteEvidence = Math.max(safe.incompleteEvidence, Math.max(0, Math.min(1000, Number(snapshot.incompleteEvidence) || 0)));
  safe.signatureOmitted ||= snapshot.signatureOmitted === true;
  return safe;
}

export function readDeviceDraft(scope: DeviceDraftScope, lease: DeviceDraftLease, storage = storageOrNull(), now = Date.now()): DeviceDraftRead {
  if (!storage) return { status: "unavailable" };
  try {
    if (!owns(storage, lease, scope)) return { status: "unavailable" };
    const stored = storage.getItem(key(scope));
    if (!stored) {
      // A different revision is never restored or deleted by this reader:
      // another tab may still be saving that revision. Expiry bounds retention.
      const stale = keys(storage).some((entry) => {
        try {
          const other = parse(storage.getItem(entry), now);
          return other?.scope.userId === scope.userId && other.scope.workspaceId === scope.workspaceId
            && other.scope.workItemId === scope.workItemId && !sameScope(other.scope, scope);
        } catch { return false; }
      });
      return { status: stale ? "stale" : "none" };
    }
    let draft: StoredDraft | null;
    try { draft = parse(stored, now); } catch { draft = null; }
    if (!draft || !sameScope(draft.scope, scope)) {
      storage.removeItem(key(scope));
      return { status: "stale" };
    }
    // Remember only bounded route aliases for later authoritative access-loss
    // cleanup; aliases do not change the canonical recovery identity or TTL.
    const routes = workspaceRoutes(scope, draft);
    if (JSON.stringify(routes) !== JSON.stringify(draft.workspaceRoutes)) {
      const encoded = JSON.stringify({...draft, workspaceRoutes: routes});
      if ((key(scope).length + encoded.length) * 2 <= DEVICE_DRAFT_MAX_BYTES) {
        try { storage.setItem(key(scope), encoded); } catch { /* Reading a valid copy can still succeed. */ }
      }
    }
    if (draft.closed) return { status: "closed" };
    if (draft.disabled) return { status: "disabled" };
    if (draft.acknowledged) return { status: "none" };
    // Re-sanitize storage against the freshly authenticated current form schema.
    return { status: "found", snapshot: sanitizeSnapshot(scope, draft.snapshot!), updatedAt: draft.updatedAt };
  } catch { return { status: "unavailable" }; }
}

export function writeDeviceDraft(scope: DeviceDraftScope, lease: DeviceDraftLease, snapshot: DeviceDraftSnapshot, storage = storageOrNull(), now = Date.now()): DeviceDraftWrite {
  if (!storage) return "unavailable";
  try {
    if (!owns(storage, lease, scope)) return "unavailable";
    prune(storage, now);
    const current = parse(storage.getItem(key(scope)), now);
    if (current?.closed && sameScope(current.scope, scope)) return "closed";
    if (current?.disabled && sameScope(current.scope, scope)) return "disabled";
    if (!current && keys(storage).length >= DEVICE_DRAFT_MAX_RECORDS) return "full";
    const encoded = JSON.stringify({ version: 1, scope, updatedAt: now, snapshot: sanitizeSnapshot(scope, snapshot), workspaceRoutes: workspaceRoutes(scope, current) } satisfies StoredDraft);
    if ((key(scope).length + encoded.length) * 2 > DEVICE_DRAFT_MAX_BYTES) return "full";
    storage.setItem(key(scope), encoded);
    return "saved";
  } catch { return "unavailable"; }
}

/**
 * Remove only the exact server-acknowledged copy; a slower save must not erase
 * newer input. The mobile draft transport preserves checklist results/notes,
 * including note-only entries. Pending upload files still cannot be recovered
 * from that server draft and must keep their local recovery warning.
 */
export function acknowledgeDeviceDraft(scope: DeviceDraftScope, lease: DeviceDraftLease, snapshot: DeviceDraftSnapshot, storage = storageOrNull()): boolean {
  if (!storage || snapshot.incompleteEvidence) return false;
  try {
    if (!owns(storage, lease, scope)) return false;
    const current = parse(storage.getItem(key(scope)), Date.now());
    if (!current) return true;
    if (current.acknowledged && sameScope(current.scope, scope)) return true;
    if (!sameScope(current.scope, scope) || JSON.stringify(current.snapshot) !== JSON.stringify(snapshot)) return false;
    // Keep only prior-consent metadata so final submit can close this scope
    // even after its recoverable answers have been acknowledged and removed.
    storage.setItem(key(scope), JSON.stringify({version: 1, scope, updatedAt: current.updatedAt, acknowledged: true, workspaceRoutes: workspaceRoutes(scope, current)} satisfies StoredDraft));
    return true;
  } catch { return false; }
}

export function discardDeviceDraft(scope: DeviceDraftScope, lease: DeviceDraftLease, storage = storageOrNull(), submitted = false) {
  if (!storage) return;
  try {
    if (!owns(storage, lease, scope)) return;
    const current = parse(storage.getItem(key(scope)), Date.now());
    if (submitted) {
      // Do not create task metadata for a form that never kept a device copy.
      if (current) storage.setItem(key(scope), JSON.stringify({ version: 1, scope, updatedAt: Date.now(), closed: true, workspaceRoutes: workspaceRoutes(scope, current) } satisfies StoredDraft));
    }
    else {
      if (current && !current.closed) storage.setItem(key(scope), JSON.stringify({ version: 1, scope, updatedAt: Date.now(), disabled: true, workspaceRoutes: workspaceRoutes(scope, current) } satisfies StoredDraft));
    }
  } catch { /* A storage failure must not turn a server acknowledgement into an error. */ }
}

/** An explicit opt-in can reopen a disabled recovery copy, never a submitted task. */
export function enableDeviceDraft(scope: DeviceDraftScope, lease: DeviceDraftLease, storage = storageOrNull()) {
  if (!storage) return;
  try {
    if (!owns(storage, lease, scope)) return;
    const current = parse(storage.getItem(key(scope)), Date.now());
    if (current?.disabled) storage.removeItem(key(scope));
  } catch { /* The following write reports unavailable storage in the UI. */ }
}
