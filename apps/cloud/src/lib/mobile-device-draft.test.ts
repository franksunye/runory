import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormBlock } from "@runory/contracts";
import { apiPost } from "./api-fetch";
import { restoreMobileDraftAnswers, transformMobileFormAnswers } from "@/components/forms/mobile-form-answers";
import {
  acknowledgeDeviceDraft, activateDeviceDraftIdentity, canRecoverDeviceDraft, clearDeviceDrafts,
  clearWorkspaceDeviceDrafts, confirmDeviceDraftSignIn, suspendDeviceDrafts,
  enableDeviceDraft,
  DEVICE_DRAFT_IDENTITY_KEY, DEVICE_DRAFT_MAX_BYTES, DEVICE_DRAFT_MAX_RECORDS, DEVICE_DRAFT_PREFIX, DEVICE_DRAFT_TTL_MS,
  deviceDraftSnapshot, discardDeviceDraft, hasDeviceDraftIdentityChanged, isDeviceDraftIdentityActive,
  readDeviceDraft, writeDeviceDraft, type DeviceDraftAccess, type DeviceDraftScope,
} from "./mobile-device-draft";

class MemoryStorage {
  data = new Map<string, string>();
  denyWrites = false;
  denyReads = false;
  denyRemoval = false;
  get length() { return this.data.size; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  getItem(key: string) { if (this.denyReads) throw new Error("Storage disabled"); return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { if (this.denyWrites) throw new Error("QuotaExceededError"); this.data.set(key, value); }
  removeItem(key: string) { if (this.denyRemoval) throw new Error("Storage disabled"); this.data.delete(key); }
}

const blocks: FormBlock[] = [
  { id: "summary-block", block_type: "field", field_key: "summary", field_type: "text", label: "Summary" },
  { id: "count", block_type: "field", field_type: "number", label: "Count" },
  { id: "safe", block_type: "field", field_type: "boolean", label: "Safe" },
  { id: "check", block_type: "checklist", label: "Checks", items: [{id: "door", label: "Door", required: false}] },
  { id: "photos", block_type: "evidence", label: "Photos" },
  { id: "signature", block_type: "signature", label: "Signature" },
];
const scope: DeviceDraftScope = {
  userId: "tech-a", workspaceId: "workspace-a", workItemId: "task-a", workItemVersion: 2,
  formDefinitionId: "form-a", formVersionId: "version-a", subjectType: "service_visit", subjectId: "visit-a",
  schema: JSON.stringify({blocks}),
};
const access: DeviceDraftAccess = {
  id: scope.workspaceId, workspaceRole: "member", currentUser: {userId: scope.userId},
  accessSummary: {permissions: ["forms.submission.submit", "visit.execute"]},
};
const item = {
  workspace_id: scope.workspaceId, instance_id: "visit_execution:visit-a", status: "ready",
  assignee_type: "user", assignee_id: scope.userId, claimed_by: null as string | null,
};
const snapshot = (summary = "Replace the hinge") => deviceDraftSnapshot(blocks, {summary});
function storedKeys(storage: MemoryStorage) {
  return [...storage.data.keys()].filter(key => key.startsWith(DEVICE_DRAFT_PREFIX) && key !== DEVICE_DRAFT_IDENTITY_KEY);
}
function savedAnswers(storage: MemoryStorage, target = scope, lease = activateDeviceDraftIdentity(target.userId, storage)!) {
  const found = readDeviceDraft(target, lease, storage);
  expect(found.status).toBe("found");
  return found.status === "found" ? found.snapshot.answers : {};
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-12T00:00:00Z")); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("mobile device draft authentication and scope", () => {
  it("offers recovery only for an authenticated, writable, active and eligible task", () => {
    expect(canRecoverDeviceDraft(access, item)).toBe(true);
    expect(canRecoverDeviceDraft({...access, currentUser: null}, item)).toBe(false);
    expect(canRecoverDeviceDraft({...access, workspaceRole: "viewer"}, item)).toBe(false);
    expect(canRecoverDeviceDraft(access, {...item, workspace_id: "elsewhere"})).toBe(false);
    expect(canRecoverDeviceDraft(access, {...item, assignee_id: "tech-b"})).toBe(false);
    expect(canRecoverDeviceDraft(access, {...item, claimed_by: "tech-b"})).toBe(false);
    expect(canRecoverDeviceDraft(access, {...item, status: "completed"})).toBe(false);
    expect(canRecoverDeviceDraft(access, {...item, status: "cancelled"})).toBe(false);
    expect(canRecoverDeviceDraft({...access, accessSummary: {permissions: ["visit.execute"]}}, item)).toBe(false);
    expect(canRecoverDeviceDraft({...access, accessSummary: {permissions: ["forms.submission.submit"]}}, item)).toBe(false);
  });

  it("keeps the Visit supervisor exception bounded and requires generic tasks to be assigned or claimed", () => {
    const admin = {...access, workspaceRole: "admin", accessSummary: {permissions: ["*"]}};
    expect(canRecoverDeviceDraft(admin, {...item, assignee_id: "tech-b"})).toBe(true);
    expect(canRecoverDeviceDraft(admin, {...item, instance_id: "workflow-a", assignee_id: "tech-b"})).toBe(false);
    expect(canRecoverDeviceDraft(access, {...item, instance_id: "workflow-a", assignee_type: "permission_group", assignee_id: "team", claimed_by: scope.userId})).toBe(true);
    expect(canRecoverDeviceDraft(access, {...item, assignee_type: null, assignee_id: null})).toBe(false);
  });

  it("survives a reload after the same identity is revalidated and makes no network request", () => {
    const network = vi.fn(); vi.stubGlobal("fetch", network);
    const storage = new MemoryStorage();
    const originalLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    expect(writeDeviceDraft(scope, originalLease, snapshot(), storage)).toBe("saved");
    const revalidatedLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    expect(revalidatedLease).toEqual(originalLease);
    expect(savedAnswers(storage, scope, revalidatedLease)).toEqual({summary: "Replace the hinge"});
    expect(network).not.toHaveBeenCalled();
  });

  it("isolates workspaces and tasks without deleting another workspace's pending entries", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot(), storage);
    expect(readDeviceDraft({...scope, workspaceId: "workspace-b"}, lease, storage).status).toBe("none");
    expect(readDeviceDraft({...scope, workItemId: "task-b"}, lease, storage).status).toBe("none");
    expect(savedAnswers(storage)).toEqual({summary: "Replace the hinge"});
  });

  it("uses canonical workspace identity across its supported route aliases", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft({...scope, workspaceRouteId: "friendly-name"}, lease, snapshot(), storage);
    expect(savedAnswers(storage, {...scope, workspaceRouteId: scope.workspaceId}, lease)).toEqual(snapshot().answers);
    writeDeviceDraft({...scope, workspaceRouteId: scope.workspaceId}, lease, snapshot("Edited through the canonical route"), storage);
    clearWorkspaceDeviceDrafts("friendly-name", storage);
    expect(storedKeys(storage)).toHaveLength(0);
  });

  it.each([
    {workItemVersion: 3}, {formDefinitionId: "form-b"}, {formVersionId: "version-b"},
    {subjectId: "visit-b"}, {subjectType: "asset"}, {schema: JSON.stringify({blocks: blocks.slice(0, 1)})},
  ])("does not recover a mismatched task/form/subject/schema: %o", (change) => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot(), storage);
    expect(readDeviceDraft({...scope, ...change}, lease, storage).status).toBe("stale");
  });

  it("an old tab cannot overwrite, discard, or acknowledge a newer revision's unsent entries", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const newer = {...scope, workItemVersion: 3, formVersionId: "version-b"};
    writeDeviceDraft(scope, lease, snapshot("Older"), storage);
    writeDeviceDraft(newer, lease, snapshot("Newer"), storage);
    writeDeviceDraft(scope, lease, snapshot("Late old pagehide"), storage);
    acknowledgeDeviceDraft(scope, lease, snapshot("Late old pagehide"), storage);
    discardDeviceDraft(scope, lease, storage);
    expect(savedAnswers(storage, newer, lease)).toEqual({summary: "Newer"});
  });

  it("clears other accounts and prevents a stale tab from recreating or deleting a copy", () => {
    const storage = new MemoryStorage(); const oldLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, oldLease, snapshot(), storage);
    const nextScope = {...scope, userId: "tech-b"};
    const newLease = activateDeviceDraftIdentity("tech-b", storage)!;
    expect(storedKeys(storage)).toHaveLength(0);
    expect(readDeviceDraft(scope, oldLease, storage).status).toBe("unavailable");
    expect(writeDeviceDraft(scope, oldLease, snapshot("Late old save"), storage)).toBe("unavailable");
    writeDeviceDraft(nextScope, newLease, snapshot("Tech B"), storage);
    discardDeviceDraft(nextScope, oldLease, storage);
    expect(acknowledgeDeviceDraft(nextScope, oldLease, snapshot("Tech B"), storage)).toBe(false);
    expect(savedAnswers(storage, nextScope, newLease)).toEqual({summary: "Tech B"});
  });

  it("logout revokes the old lease, including when the same account signs in again", () => {
    const storage = new MemoryStorage(); const oldLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, oldLease, snapshot(), storage);
    clearDeviceDrafts(storage);
    expect(storage.length).toBe(0);
    expect(hasDeviceDraftIdentityChanged(oldLease, storage)).toBe(true);
    const newLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    expect(isDeviceDraftIdentityActive(oldLease, storage)).toBe(false);
    expect(newLease.epoch).not.toBe(oldLease.epoch);
    expect(writeDeviceDraft(scope, oldLease, snapshot(), storage)).toBe("unavailable");
    expect(readDeviceDraft(scope, newLease, storage).status).toBe("none");
  });

  it("expires an open tab's authority while preserving same-user inputs through reauthentication", () => {
    const storage = new MemoryStorage(); const oldLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, oldLease, snapshot(), storage);
    suspendDeviceDrafts(storage);
    expect(writeDeviceDraft(scope, oldLease, snapshot("After expiry"), storage)).toBe("unavailable");
    confirmDeviceDraftSignIn(scope.userId, storage);
    const freshLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    expect(savedAnswers(storage, scope, freshLease)).toEqual(snapshot().answers);
    confirmDeviceDraftSignIn("tech-b", storage);
    expect(storedKeys(storage)).toHaveLength(0);
    expect(writeDeviceDraft(scope, freshLease, snapshot(), storage)).toBe("unavailable");
  });

  it("workspace access removal clears canonical/route aliases and invalidates stale writers, retaining other workspaces", () => {
    const storage = new MemoryStorage(); const oldLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const target = {...scope, workspaceRouteId: "friendly-name"};
    const other = {...scope, workspaceId: "workspace-b"};
    writeDeviceDraft(target, oldLease, snapshot(), storage);
    writeDeviceDraft(other, oldLease, snapshot("Keep workspace B"), storage);
    clearWorkspaceDeviceDrafts("friendly-name", storage);
    expect(writeDeviceDraft(target, oldLease, snapshot(), storage)).toBe("unavailable");
    const newLease = activateDeviceDraftIdentity(scope.userId, storage)!;
    expect(readDeviceDraft(target, newLease, storage).status).toBe("none");
    expect(savedAnswers(storage, other, newLease)).toEqual({summary: "Keep workspace B"});
  });
});

describe("allowlisted inputs and bounded retention", () => {
  it("retains scalar fields/checklist notes/completed IDs and excludes Files, previews, signatures and auth state", () => {
    const file = new File(["private photo bytes"], "private.jpg", {type: "image/jpeg"});
    const safe = deviceDraftSnapshot(blocks, {
      summary: "Typed note", count: 0, safe: false, authToken: "secret-token",
      check: {door: {result: "fail", notes: "Loose hinge"}, unknown: {result: "pass", notes: "Ignore"}},
      photos: [
        {id: "attachment_1", status: "uploaded", file, previewUrl: "blob:private", errorMessage: "private error"},
        {id: "attachment_1", status: "uploaded"},
        {id: "pending", status: "uploading", file}, {id: "failed", status: "error", file},
        {id: "https://unsafe.example/file", status: "uploaded"},
      ],
      signature: {signerLabel: "Private signer", acknowledged: true, timestamp: "now"},
    });
    expect(safe.answers).toMatchObject({summary: "Typed note", count: 0, safe: false, check: {door: {result: "fail", notes: "Loose hinge"}}});
    expect(safe.answers.photos).toEqual([{localId: "recovered-attachment_1", id: "attachment_1", attachmentId: "attachment_1", status: "uploaded", progress: 100, previewUrl: ""}]);
    expect(safe).toMatchObject({incompleteEvidence: 3, signatureOmitted: true, hasChecklistNotes: true});
    expect(JSON.stringify(safe)).not.toMatch(/private|Private|secret-token|authToken|unknown|https:/);
  });

  it("sanitizes again on persistence and recovery and rejects unsupported field objects/numbers", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const unsafe = {...snapshot(), answers: {summary: {password: "secret"}, count: Infinity, safe: false, extra: "secret"}};
    expect(writeDeviceDraft(scope, lease, unsafe, storage)).toBe("saved");
    expect(savedAnswers(storage)).toEqual({safe: false});
    expect(storage.getItem(storedKeys(storage)[0])).not.toContain("secret");
    const entry = storedKeys(storage)[0]; const tampered = JSON.parse(storage.getItem(entry)!);
    tampered.snapshot.answers.extra = "unexpected";
    tampered.snapshot.answers.signature = {acknowledged: true};
    storage.setItem(entry, JSON.stringify(tampered));
    expect(savedAnswers(storage)).toEqual({safe: false});
  });

  it("expires copies after 24 hours and prunes them on fresh authenticated entry", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot(), storage);
    vi.advanceTimersByTime(DEVICE_DRAFT_TTL_MS - 1);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("found");
    vi.advanceTimersByTime(1);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("stale");
    expect(storedKeys(storage)).toHaveLength(0);
    writeDeviceDraft(scope, lease, snapshot(), storage);
    vi.advanceTimersByTime(DEVICE_DRAFT_TTL_MS);
    activateDeviceDraftIdentity(scope.userId, storage);
    expect(storedKeys(storage)).toHaveLength(0);
  });

  it.each(["not-json", JSON.stringify({version: 99}), "null"])("rejects malformed or unsupported stored envelopes: %s", (bad) => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot(), storage);
    storage.setItem(storedKeys(storage)[0], bad);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("stale");
    expect(storedKeys(storage)).toHaveLength(0);
  });

  it("limits record bytes including scope keys and does not silently erase the previous copy on overflow", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot("Earlier recoverable input"), storage);
    expect(writeDeviceDraft(scope, lease, snapshot("x".repeat(DEVICE_DRAFT_MAX_BYTES)), storage)).toBe("full");
    expect(savedAnswers(storage)).toEqual({summary: "Earlier recoverable input"});
    const key = storedKeys(storage)[0];
    expect((key.length + storage.getItem(key)!.length) * 2).toBeLessThanOrEqual(DEVICE_DRAFT_MAX_BYTES);
  });

  it("caps records without evicting another task, then permits new drafts after expiry", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    for (let index = 0; index < DEVICE_DRAFT_MAX_RECORDS; index++) {
      expect(writeDeviceDraft({...scope, workItemId: `task-${index}`}, lease, snapshot(), storage)).toBe("saved");
    }
    expect(writeDeviceDraft(scope, lease, snapshot(), storage)).toBe("full");
    expect(storedKeys(storage)).toHaveLength(DEVICE_DRAFT_MAX_RECORDS);
    vi.advanceTimersByTime(DEVICE_DRAFT_TTL_MS);
    expect(writeDeviceDraft(scope, lease, snapshot(), storage)).toBe("saved");
    expect(storedKeys(storage)).toHaveLength(1);
  });

  it("handles unavailable storage/quota without claiming durability or treating it as changed server auth", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    storage.denyWrites = true;
    expect(writeDeviceDraft(scope, lease, snapshot(), storage)).toBe("unavailable");
    expect(readDeviceDraft(scope, lease, storage).status).toBe("none");
    storage.denyReads = true;
    expect(readDeviceDraft(scope, lease, storage).status).toBe("unavailable");
    expect(hasDeviceDraftIdentityChanged(lease, storage)).toBe(false);
    expect(activateDeviceDraftIdentity("other", storage)).toBeNull();
    expect(writeDeviceDraft(scope, lease, snapshot(), null)).toBe("unavailable");
    expect(() => clearDeviceDrafts(storage)).not.toThrow();
  });
});

describe("server acknowledgement and recovery races", () => {
  it("an older save resolving after new checklist notes cannot clear the newer unsent snapshot", async () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const old = deviceDraftSnapshot(blocks, {check: {door: {result: "fail", notes: "Before request"}}});
    const latest = deviceDraftSnapshot(blocks, {check: {door: {result: "fail", notes: "Edited during request"}}});
    writeDeviceDraft(scope, lease, old, storage);
    let resolve!: () => void;
    const saving = new Promise<void>(done => { resolve = done; }).then(() => acknowledgeDeviceDraft(scope, lease, old, storage));
    writeDeviceDraft(scope, lease, latest, storage);
    resolve();
    expect(await saving).toBe(false);
    expect(savedAnswers(storage)).toEqual(latest.answers);
    expect(acknowledgeDeviceDraft(scope, lease, latest, storage)).toBe(true);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("none");
  });

  it("keeps incomplete upload warnings after other answers have been saved", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const pending = deviceDraftSnapshot(blocks, {summary: "Keep", photos: [{id: "local", status: "uploading"}]});
    writeDeviceDraft(scope, lease, pending, storage);
    expect(acknowledgeDeviceDraft(scope, lease, pending, storage)).toBe(false);
    expect(savedAnswers(storage)).toEqual(pending.answers);
  });

  it.each(["fail", null])("acknowledges %s checklist notes only after the transport preserves them and succeeds", async (result) => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const raw = {check: {door: {result, notes: "Loose hinge\nKeep isolated until repaired."}}};
    const local = deviceDraftSnapshot(blocks, raw);
    expect(local.hasChecklistNotes).toBe(true);
    writeDeviceDraft(scope, lease, local, storage);

    let release!: () => void;
    const responseReady = new Promise<void>(resolve => { release = resolve; });
    let serverAnswers: Record<string, unknown> | undefined;
    const transport = vi.fn(async (_url: string, init?: RequestInit) => {
      serverAnswers = JSON.parse(init!.body as string).answers;
      await responseReady;
      return Response.json({success: true, data: {submissionId: "draft-one"}});
    });
    vi.stubGlobal("fetch", transport);
    const url = `/api/workspaces/${scope.workspaceId}/commands/form_submission.save_draft`;
    const saving = apiPost<{data: {submissionId: string}}>(url, {
      formDefinitionId: scope.formDefinitionId,
      workItemId: scope.workItemId,
      answers: transformMobileFormAnswers(blocks, raw),
    }).then(response => {
      expect(response.data.submissionId).toBe("draft-one");
      return acknowledgeDeviceDraft(scope, lease, local, storage);
    });

    expect(transport).toHaveBeenCalledWith(url, expect.objectContaining({method: "POST"}));
    expect(serverAnswers).toEqual(raw);
    expect(restoreMobileDraftAnswers(blocks, serverAnswers!)).toEqual(raw);
    expect(savedAnswers(storage)).toEqual(local.answers);
    release();
    expect(await saving).toBe(true);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("none");
  });

  it("keeps checklist notes when the draft transport fails", async () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const raw = {check: {door: {result: null, notes: "Still unsent"}}};
    const local = deviceDraftSnapshot(blocks, raw);
    writeDeviceDraft(scope, lease, local, storage);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({error: {message: "Unavailable"}}, {status: 503})));
    const saved = await apiPost(`/api/workspaces/${scope.workspaceId}/commands/form_submission.save_draft`, {
      formDefinitionId: scope.formDefinitionId, answers: transformMobileFormAnswers(blocks, raw),
    }).then(() => acknowledgeDeviceDraft(scope, lease, local, storage)).catch(() => false);
    expect(saved).toBe(false);
    expect(savedAnswers(storage)).toEqual(local.answers);
  });

  it("does not claim a copy was cleared when storage removal fails", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot(), storage);
    storage.denyWrites = true;
    expect(acknowledgeDeviceDraft(scope, lease, snapshot(), storage)).toBe(false);
    expect(savedAnswers(storage)).toEqual(snapshot().answers);
  });

  it("successful final submission removes answers and closes late writes without any replay", () => {
    const network = vi.fn(); vi.stubGlobal("fetch", network);
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    writeDeviceDraft(scope, lease, snapshot("Private input"), storage);
    discardDeviceDraft(scope, lease, storage, true);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("closed");
    expect(writeDeviceDraft(scope, lease, snapshot("Late pagehide"), storage)).toBe("closed");
    expect(storage.getItem(storedKeys(storage)[0])).not.toContain("Private input");
    expect(network).not.toHaveBeenCalled();
  });

  it("closes a previously consented scope after server draft cleanup, but stores nothing for a never-consented form", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    discardDeviceDraft(scope, lease, storage, true);
    expect(storedKeys(storage)).toHaveLength(0);
    writeDeviceDraft(scope, lease, snapshot(), storage);
    expect(acknowledgeDeviceDraft(scope, lease, snapshot(), storage)).toBe(true);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("none");
    expect(storage.getItem(storedKeys(storage)[0])).not.toContain("Replace the hinge");
    discardDeviceDraft(scope, lease, storage, true);
    expect(writeDeviceDraft(scope, lease, snapshot("Late same-scope tab"), storage)).toBe("closed");
  });

  it("discard/opt-out removes only that exact recovery copy", () => {
    const storage = new MemoryStorage(); const lease = activateDeviceDraftIdentity(scope.userId, storage)!;
    const another = {...scope, workItemId: "another-task"};
    writeDeviceDraft(scope, lease, snapshot(), storage);
    writeDeviceDraft(another, lease, snapshot("Another"), storage);
    discardDeviceDraft(scope, lease, storage);
    expect(readDeviceDraft(scope, lease, storage).status).toBe("disabled");
    expect(savedAnswers(storage, another, lease)).toEqual({summary: "Another"});
    expect(writeDeviceDraft(scope, lease, snapshot("Late pagehide"), storage)).toBe("disabled");
    enableDeviceDraft(scope, lease, storage);
    expect(writeDeviceDraft(scope, lease, snapshot("Explicitly enabled again"), storage)).toBe("saved");
  });
});
