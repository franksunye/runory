"use client";

// ── Mobile Form Renderer (v0.5.1) ──
//
// Per v0.5.1 Mobile Field-Work Spec §4.2 & §5.5:
// Renders form definition blocks (header, field, checklist, evidence, signature) in a
// mobile-first, card-based layout with large touch targets and inline
// validation.  File inputs support direct camera capture where the browser
// permits it.  Signatures record signer label, capturer, and timestamp.
//
// Evidence blocks upload files to the real attachment API
// (`POST /api/workspaces/{workspaceId}/uploads`) and store the returned
// attachment id in the form state — evidence is never kept as an untyped URL
// inside a form answer (Spec §5.5).  Uploads report real progress via
// XMLHttpRequest upload events and support explicit, idempotent retry.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { FormBlock } from "@runory/contracts";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Film,
  Loader2,
  RefreshCw,
  Send,
  Smartphone,
  Upload,
  X,
} from "lucide-react";
import { fieldRecordLabel } from "./field-record-label";
import {
  checklistItemAnswer, uploadedEvidenceCount, validateMobileFormAnswers,
  type ChecklistItemAnswer, type SignatureAnswer,
} from "./mobile-form-answers";
import { useI18n } from "@/i18n/locale-provider";
import type { AttachmentUploadPolicy } from "@/lib/attachment-upload-policy";
import {
  acknowledgeDeviceDraft, DEVICE_DRAFT_CLEAR_EVENT, DEVICE_DRAFT_IDENTITY_KEY,
  deviceDraftSnapshot, discardDeviceDraft, enableDeviceDraft, hasDeviceDraftIdentityChanged, readDeviceDraft, writeDeviceDraft,
  type DeviceDraftLease, type DeviceDraftScope, type DeviceDraftWrite,
} from "@/lib/mobile-device-draft";
import styles from "./mobile-form-renderer.module.css";
import frame from "./mobile-field-record.module.css";

// ── Internal answer value types ──

type ChecklistBlockAnswer = Record<string, ChecklistItemAnswer>;

type EvidenceStatus = "uploading" | "uploaded" | "error";

interface EvidenceEntry {
  /** Stable React key + XHR ref key (independent of the attachment id). */
  localId: string;
  /**
   * The attachment id once the upload succeeds; a temporary local id while
   * uploading. On submit this becomes the value stored against the evidence
   * block (`{ attachments: [id, ...] }`), so it MUST be the real attachment id
   * by the time the form is submitted (validation blocks submit otherwise).
   */
  id: string;
  /**
   * The underlying File object. Undefined for entries restored from a saved
   * draft (the original File is not retained server-side; only the attachment
   * id survives). Such entries render without a preview but still contribute
   * their attachment id on submit.
   */
  file?: File;
  /** Object URL for image previews; empty string for non-image types. */
  previewUrl: string;
  status: EvidenceStatus;
  /** Upload progress 0..100 (only meaningful while status === "uploading"). */
  progress: number;
  /** Server attachment id once uploaded. */
  attachmentId?: string;
  errorMessage?: string;
}

// ── Draft auto-save (v0.5.1 Spec §5.4) ──
//
// When a `draftContext` is supplied, the renderer periodically (and shortly
// after the user stops editing) persists the current answers server-side via
// the `form_submission.save_draft` command. Saving is fully non-blocking: it
// never awaits or prevents form submission. Failures surface only in the
// subtle status indicator in the form header — never as a modal or toast.

type DraftSaveStatus = "idle" | "unsaved" | "saving" | "saved" | "error";

export interface DraftContext {
  formDefinitionId: string;
  bindingId?: string;
  subjectType?: string | null;
  subjectId?: string | null;
  workItemId?: string;
}

// ── Props ──

export interface MobileFormRendererProps {
  schema: { blocks: FormBlock[] };
  initialAnswers?: Record<string, unknown>;
  onSubmit: (answers: Record<string, unknown>) => void;
  submitting?: boolean;
  workspaceId?: string;
  /**
   * When provided, enables debounced auto-save of the current answers. The
   * callback receives the renderer's raw internal answers and should persist
   * them (e.g. transform + POST to the save_draft command). Resolve `true` only
   * after the server acknowledges the full transformed answers, including
   * checklist notes and note-only draft entries. Resolve `false` (or reject)
   * on failure; the renderer handles status
   * indicator transitions and never throws back to the caller.
   */
  draftContext?: DraftContext;
  onSaveDraft?: (answers: Record<string, unknown>) => Promise<boolean>;
  deviceDraft?: { scope: DeviceDraftScope; lease: DeviceDraftLease };
  deviceDraftInitiallyEnabled?: boolean;
  deviceDraftRecoveryWarning?: { incompleteEvidence: number; signatureOmitted: boolean };
  /** Focused Visit presentation; keeps the same schema, answers and commands. */
  presentation?: "default" | "field-record";
}

// ── Helpers ──

export function evidenceUploadBody(file: File, draft?: DraftContext): FormData {
  const body = new FormData();
  body.append("file", file);
  if (draft?.subjectType === "service_visit" && draft.workItemId) {
    body.append("workItemId", draft.workItemId);
  }
  return body;
}

function fieldAnswerKey(block: FormBlock): string {
  return block.field_key ?? block.id;
}

function genId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageType(file?: File): boolean {
  return !!file && file.type.startsWith("image/");
}

function isVideoType(file?: File): boolean {
  return !!file && file.type.startsWith("video/");
}

/** Count configured requirements using the same validation as submission. */
function requiredProgress(blocks: FormBlock[], answers: Record<string, unknown>) {
  const requirements = blocks.flatMap((block): FormBlock[] => {
    if (block.block_type === "checklist") {
      const values = answers[block.id] as ChecklistBlockAnswer | undefined;
      return (block.items ?? [])
        .filter((item) => item.required || (item.note_required_on_fail && checklistItemAnswer(values?.[item.id]).result === "fail"))
        .map((item) => ({ ...block, items: [item] }));
    }
    return block.block_type !== "header" && block.required ? [block] : [];
  });
  return {
    total: requirements.length,
    complete: requirements.filter((block) => Object.keys(validateMobileFormAnswers([block], answers)).length === 0).length,
  };
}

// Pass/Fail/N/A button styles
const PFN_STYLES: Record<string, { active: string; idle: string }> = {
  pass: {
    active: "bg-green-600 text-white border-green-600",
    idle: "text-green-700 border-green-300 bg-white",
  },
  fail: {
    active: "bg-red-600 text-white border-red-600",
    idle: "text-red-700 border-red-300 bg-white",
  },
  na: {
    active: "bg-slate-500 text-white border-slate-500",
    idle: "text-slate-600 border-slate-300 bg-white",
  },
};

// ── Upload response envelope ──
// Matches the { success, data } | { success:false, error } shape returned by
// the cloud API helpers (see src/lib/http.ts and @runory/contracts `ok`/`err`).

interface UploadSuccessEnvelope {
  success: true;
  data: {
    attachmentId: string;
    fileName: string;
    contentType: string;
    size: number;
    uploadedAt: string;
  };
}
interface UploadErrorEnvelope {
  success: false;
  error: { code: string; message: string; requestId?: string };
}
type UploadEnvelope = UploadSuccessEnvelope | UploadErrorEnvelope;

// ── Component ──

export function MobileFormRenderer({
  schema,
  initialAnswers,
  onSubmit,
  submitting = false,
  workspaceId,
  draftContext,
  onSaveDraft,
  deviceDraft,
  deviceDraftInitiallyEnabled = false,
  deviceDraftRecoveryWarning,
  presentation = "default",
}: MobileFormRendererProps) {
  const [answers, setAnswers] = useState<Record<string, unknown>>(
    initialAnswers ?? {}
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { t, locale } = useI18n();
  const zh = locale === "zh";
  const fieldRecord = presentation === "field-record";
  const localized = (value: string | undefined) => fieldRecordLabel(value ?? "", locale);
  const [uploadPolicy, setUploadPolicy] = useState<AttachmentUploadPolicy | null>(null);
  const [uploadPolicyError, setUploadPolicyError] = useState(false);
  const [policyRetry, setPolicyRetry] = useState(0);
  const hasEvidence = schema.blocks.some((block) => block.block_type === "evidence");
  const [evidenceExpanded, setEvidenceExpanded] = useState<Record<string, boolean>>({});
  const [deviceExpanded, setDeviceExpanded] = useState(deviceDraftInitiallyEnabled);
  const dockRef = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);

  useEffect(() => {
    setUploadPolicy(null);
    setUploadPolicyError(false);
    if (!workspaceId || !hasEvidence) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/workspaces/${workspaceId}/uploads`, {
          cache: "no-store", signal: controller.signal,
        });
        const envelope = await response.json();
        const policy = envelope.data as AttachmentUploadPolicy | undefined;
        if (!response.ok || !envelope.success || !policy
          || !Number.isFinite(policy.maxFileSizeBytes) || policy.maxFileSizeBytes <= 0
          || !Array.isArray(policy.allowedContentTypes)) throw new Error("Upload policy unavailable");
        if (!controller.signal.aborted) setUploadPolicy(policy);
      } catch {
        if (!controller.signal.aborted) setUploadPolicyError(true);
      }
    })();
    return () => controller.abort();
  }, [workspaceId, hasEvidence, policyRetry]);

  // Hidden file input refs (one per evidence block for camera + gallery)
  const cameraInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const galleryInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  // In-flight XHRs keyed by entry.localId, so removal/retry can abort them.
  const xhrRefs = useRef<Record<string, XMLHttpRequest | null>>({});

  // ── Draft auto-save (v0.5.1 Spec §5.4) ──
  const [draftStatus, setDraftStatus] = useState<DraftSaveStatus>("idle");
  const [deviceEnabled, setDeviceEnabled] = useState(deviceDraftInitiallyEnabled);
  const [deviceStatus, setDeviceStatus] = useState<DeviceDraftWrite | "idle" | "server">("idle");
  const [identityEnded, setIdentityEnded] = useState(false);
  const identityEndedRef = useRef(false);
  const acknowledgedDeviceSnapshot = useRef<string | null>(null);
  const draftEnabled = Boolean(draftContext && onSaveDraft);

  // The focused action dock stays visible without covering the last field or
  // a validation message, including when translated copy wraps.
  useEffect(() => {
    const dock = dockRef.current;
    if (!fieldRecord || !dock || identityEnded) return;
    const measure = () => setDockHeight(Math.ceil(dock.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [fieldRecord, identityEnded]);
  // Latest answers/saver kept in refs so the save routine is stable and always
  // operates on current state without re-creating on every keystroke.
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const mountedAnswers = useRef(answers);
  const onSaveDraftRef = useRef(onSaveDraft);
  onSaveDraftRef.current = onSaveDraft;
  // Tracks whether there are unsaved edits since the last successful save.
  const dirtyRef = useRef(false);
  const draftSaveInFlight = useRef(false);
  // Debounce timer for change-triggered saves.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Compare actual edits, including under Strict Mode's repeated effects.
  // Restoring inputs or changing callback identity does not send a command.
  const lastObservedAnswers = useRef(answers);

  const snapshotForDevice = useCallback((raw: Record<string, unknown>) => {
    const snapshot = deviceDraftSnapshot(schema.blocks, raw);
    // Keep recovery warnings across another interruption. Missing Files cannot
    // be inferred to have been replaced by a later, different upload.
    snapshot.incompleteEvidence = Math.max(snapshot.incompleteEvidence, deviceDraftRecoveryWarning?.incompleteEvidence ?? 0);
    snapshot.signatureOmitted ||= deviceDraftRecoveryWarning?.signatureOmitted ?? false;
    return snapshot;
  }, [schema.blocks, deviceDraftRecoveryWarning]);

  const saveDeviceCopy = useCallback(() => {
    if (!deviceEnabled || !deviceDraft || identityEndedRef.current) return;
    if (!deviceDraftInitiallyEnabled && answersRef.current === mountedAnswers.current) return;
    const snapshot = snapshotForDevice(answersRef.current);
    if (acknowledgedDeviceSnapshot.current === JSON.stringify(snapshot)) return;
    setDeviceStatus(writeDeviceDraft(deviceDraft.scope, deviceDraft.lease, snapshot));
  }, [deviceEnabled, deviceDraft, snapshotForDevice, deviceDraftInitiallyEnabled]);

  // Persist small JSON inputs after each edit. pagehide also captures the last
  // edit; neither path sends a business request or stores a File/blob URL.
  useEffect(() => { saveDeviceCopy(); }, [answers, saveDeviceCopy]);
  useEffect(() => {
    if (!deviceDraft) return;
    const endIdentity = () => {
      identityEndedRef.current = true;
      dirtyRef.current = false;
      setIdentityEnded(true);
      setDeviceEnabled(false);
      setAnswers({});
    };
    const onStorage = (event: StorageEvent) => {
      if ((event.key === DEVICE_DRAFT_IDENTITY_KEY || event.key === null) && hasDeviceDraftIdentityChanged(deviceDraft.lease)) endIdentity();
      else if (readDeviceDraft(deviceDraft.scope, deviceDraft.lease).status === "disabled") setDeviceEnabled(false);
    };
    window.addEventListener("pagehide", saveDeviceCopy);
    window.addEventListener("storage", onStorage);
    window.addEventListener(DEVICE_DRAFT_CLEAR_EVENT, endIdentity);
    return () => {
      window.removeEventListener("pagehide", saveDeviceCopy);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(DEVICE_DRAFT_CLEAR_EVENT, endIdentity);
    };
  }, [deviceDraft, saveDeviceCopy]);

  const doSaveDraft = useCallback(async () => {
    if (!draftContext || !onSaveDraftRef.current) return;
    if (identityEndedRef.current || (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease))) return;
    if (!dirtyRef.current || draftSaveInFlight.current) return;
    draftSaveInFlight.current = true;
    setDraftStatus("saving");
    try {
      const snapshot = answersRef.current;
      const ok = await onSaveDraftRef.current(snapshot);
      if (ok && answersRef.current === snapshot) {
        dirtyRef.current = false;
        setDraftStatus("saved");
        if (deviceDraft) {
          const localSnapshot = snapshotForDevice(snapshot);
          const cleared = acknowledgeDeviceDraft(deviceDraft.scope, deviceDraft.lease, localSnapshot);
          if (cleared) {
            acknowledgedDeviceSnapshot.current = JSON.stringify(localSnapshot);
            setDeviceStatus("server");
          }
        }
      } else if (!ok) {
        setDraftStatus("error");
      } else {
        setDraftStatus("unsaved");
      }
    } catch {
      // Errors are surfaced only in the status indicator (Spec §5.4).
      setDraftStatus("error");
    } finally {
      draftSaveInFlight.current = false;
    }
  }, [draftContext, deviceDraft, snapshotForDevice]);

  // Change-triggered debounced save (a few seconds after the user stops
  // editing). The first effect run after mount is skipped so a restored draft
  // is not immediately re-written back to the server.
  useEffect(() => {
    if (!draftEnabled) return;
    if (lastObservedAnswers.current === answers) return;
    lastObservedAnswers.current = answers;
    dirtyRef.current = true;
    setDraftStatus("unsaved");
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void doSaveDraft();
    }, 4000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, draftEnabled, doSaveDraft]);

  // Periodic save every 30s while there are unsaved edits (Spec §5.4:
  // "every 30 seconds or when answers change").
  useEffect(() => {
    if (!draftEnabled) return;
    const interval = setInterval(() => {
      void doSaveDraft();
    }, 30000);
    return () => clearInterval(interval);
  }, [draftEnabled, doSaveDraft]);

  // A server draft contains attachment IDs, never files awaiting upload.
  // Guard ordinary navigation as well as the shell's service-worker refresh.
  useEffect(() => {
    const atRisk = () => !identityEndedRef.current && (submitting || dirtyRef.current
      || draftSaveInFlight.current || (deviceDraftInitiallyEnabled && draftStatus !== "saved")
      || schema.blocks.some(block => block.block_type === "evidence"
        && Array.isArray(answersRef.current[block.id])
        && (answersRef.current[block.id] as EvidenceEntry[]).some(file => file.status !== "uploaded")));
    const unload = (event: BeforeUnloadEvent) => {
      if (!atRisk()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    const update = (event: Event) => { if (atRisk()) event.preventDefault(); };
    const confirmExit = (event: Event) => {
      if (event.defaultPrevented || !atRisk()) return;
      if (submitting || !window.confirm(zh ? "尚有未保存的内容或照片。确定离开？" : "Some answers or photos aren’t saved. Leave this form?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const follow = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      if (link.origin === location.origin && link.pathname !== location.pathname) confirmExit(event);
    };
    const formUrl = location.href;
    const formState = history.state;
    let traversalConfirmed = false;
    const traverse = (event: Event) => {
      if (event.cancelable && (event as Event & { navigationType?: string }).navigationType === "traverse") {
        confirmExit(event);
        traversalConfirmed = !event.defaultPrevented;
      }
    };
    // Some browsers have no cancellable Navigation API. Intercept the
    // same-document transition before Next replaces the form on popstate.
    const onPopState = (event: Event) => {
      if (traversalConfirmed || location.href === formUrl) {
        traversalConfirmed = false;
        return;
      }
      const exit = new Event("leave", { cancelable: true });
      confirmExit(exit);
      if (exit.defaultPrevented) {
        event.preventDefault();
        history.pushState(formState, "", formUrl);
      }
    };
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    window.addEventListener("beforeunload", unload);
    window.addEventListener("runory:before-update", update);
    document.addEventListener("click", follow, true);
    navigation?.addEventListener("navigate", traverse);
    window.addEventListener("runory:field-history", onPopState);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("runory:before-update", update);
      document.removeEventListener("click", follow, true);
      navigation?.removeEventListener("navigate", traverse);
      window.removeEventListener("runory:field-history", onPopState);
    };
  }, [deviceDraftInitiallyEnabled, draftStatus, submitting, schema.blocks, zh]);

  // Stop timers and in-flight transfers on unmount.
  useEffect(() => {
    return () => {
      for (const xhr of Object.values(xhrRefs.current)) {
        if (!xhr) continue;
        xhr.onabort = null;
        xhr.abort();
      }
      xhrRefs.current = {};
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, []);

  // ── Generic answer setter ──
  const setAnswer = useCallback(
    (key: string, value: unknown) => {
      setAnswers((prev) => ({ ...prev, [key]: value }));
      setErrors((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    []
  );

  // ── Validation ──
  const validate = useCallback(
    () => validateMobileFormAnswers(schema.blocks, answers, zh),
    [schema.blocks, answers, zh],
  );

  // ── Submit handler ──
  const handleSubmit = useCallback(() => {
    if (identityEndedRef.current || (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease))) return;
    const validationErrors = validate();
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // Scroll to first error
      const firstErrorKey = Object.keys(validationErrors)[0];
      const el = document.querySelector(`[data-error-key="${CSS.escape(firstErrorKey)}"]`);
      if (el) {
        el.querySelector<HTMLElement>('input:not([type="file"]), textarea, select, button:not(:disabled)')?.focus({ preventScroll: true });
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    onSubmit(answers);
  }, [validate, answers, onSubmit, deviceDraft]);

  // ── Field answer getter ──
  const getFieldAnswer = useCallback(
    (block: FormBlock): unknown => {
      return answers[fieldAnswerKey(block)];
    },
    [answers]
  );

  // ── Checklist helpers ──
  const getChecklistAnswer = useCallback(
    (block: FormBlock): ChecklistBlockAnswer => {
      return (answers[block.id] as ChecklistBlockAnswer) ?? {};
    },
    [answers]
  );

  const setChecklistItem = useCallback(
    (
      block: FormBlock,
      itemId: string,
      updates: Partial<ChecklistItemAnswer>
    ) => {
      const current = (answers[block.id] as ChecklistBlockAnswer) ?? {};
      const existing = checklistItemAnswer(current[itemId]);
      const updated = {
        ...existing,
        ...updates,
      };
      setAnswer(block.id, {
        ...current,
        [itemId]: updated,
      });
    },
    [answers, setAnswer]
  );

  // ── Evidence helpers ──
  const getEvidenceFiles = useCallback(
    (block: FormBlock): EvidenceEntry[] => {
      return (answers[block.id] as EvidenceEntry[]) ?? [];
    },
    [answers]
  );

  // Patch a single evidence entry by localId.
  const patchEvidenceEntry = useCallback(
    (blockId: string, localId: string, patch: Partial<EvidenceEntry>) => {
      setAnswers((prev) => {
        const current = (prev[blockId] as EvidenceEntry[]) ?? [];
        return {
          ...prev,
          [blockId]: current.map((e) =>
            e.localId === localId ? { ...e, ...patch } : e
          ),
        };
      });
    },
    []
  );

  // ── Real upload via XMLHttpRequest (progress + retry) ──
  //
  // Per Spec §5.5: "Files show upload progress and explicit retry. Retrying an
  // attachment association MUST be idempotent." The server dedups by sha256, so
  // retrying the same file content resolves to the existing attachment instead
  // of duplicating storage.
  const uploadFile = useCallback(
    (blockId: string, localId: string, file: File) => {
      if (!workspaceId) {
        patchEvidenceEntry(blockId, localId, {
          status: "error",
          errorMessage: "Workspace context is missing — cannot upload.",
        });
        return;
      }
      if (!uploadPolicy) {
        patchEvidenceEntry(blockId, localId, {
          status: "error", errorMessage: "Upload limits are unavailable. Reload the limits and retry.",
        });
        return;
      }
      if (file.size > uploadPolicy.maxFileSizeBytes) {
        patchEvidenceEntry(blockId, localId, {
          status: "error",
          errorMessage: `File exceeds the ${uploadPolicy.maxFileSizeBytes / (1024 * 1024)} MiB limit. Choose a smaller file.`,
        });
        return;
      }
      if (!uploadPolicy.allowedContentTypes.includes(file.type)) {
        patchEvidenceEntry(blockId, localId, {
          status: "error", errorMessage: "This file type is not supported for uploads.",
        });
        return;
      }

      // Abort any in-flight XHR for this entry (e.g. on retry).
      const existing = xhrRefs.current[localId];
      if (existing) {
        try {
          existing.abort();
        } catch {
          /* ignore */
        }
      }

      const xhr = new XMLHttpRequest();
      xhrRefs.current[localId] = xhr;

      patchEvidenceEntry(blockId, localId, {
        status: "uploading",
        progress: 0,
        errorMessage: undefined,
      });

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const progress = Math.round((event.loaded / event.total) * 100);
          patchEvidenceEntry(blockId, localId, { progress });
        }
      };

      xhr.onload = () => {
        delete xhrRefs.current[localId];
        let envelope: UploadEnvelope | null = null;
        try {
          envelope = JSON.parse(xhr.responseText) as UploadEnvelope;
        } catch {
          envelope = null;
        }

        if (
          xhr.status >= 200 &&
          xhr.status < 300 &&
          envelope &&
          envelope.success &&
          envelope.data?.attachmentId
        ) {
          const attachmentId = envelope.data.attachmentId;
          patchEvidenceEntry(blockId, localId, {
            status: "uploaded",
            progress: 100,
            attachmentId,
            // The entry id becomes the real attachment id so that on submit the
            // evidence block stores attachment ids, not local temp ids.
            id: attachmentId,
          });
        } else {
          const message =
            (envelope && !envelope.success && envelope.error?.message) ||
            `Upload failed (HTTP ${xhr.status})`;
          patchEvidenceEntry(blockId, localId, {
            status: "error",
            errorMessage: message,
          });
        }
      };

      xhr.onerror = () => {
        delete xhrRefs.current[localId];
        patchEvidenceEntry(blockId, localId, {
          status: "error",
          errorMessage: "Network error during upload.",
        });
      };

      xhr.onabort = () => {
        delete xhrRefs.current[localId];
        patchEvidenceEntry(blockId, localId, {
          status: "error",
          errorMessage: "Upload cancelled.",
        });
      };

      xhr.open("POST", `/api/workspaces/${workspaceId}/uploads`);
      xhr.timeout = 90_000;
      xhr.ontimeout = () => {
        if (xhrRefs.current[localId] !== xhr) return;
        delete xhrRefs.current[localId];
        patchEvidenceEntry(blockId, localId, {
          status: "error", errorMessage: zh ? "上传超时，请重试。" : "Upload timed out. Please retry.",
        });
      };
      xhr.send(evidenceUploadBody(file, draftContext));
    },
    [workspaceId, draftContext, patchEvidenceEntry, uploadPolicy, zh]
  );

  const handleFilesSelected = useCallback(
    (block: FormBlock, fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const accept = block.accepted_types ?? ["image/*"];

      const current = (answers[block.id] as EvidenceEntry[]) ?? [];
      const newEntries: EvidenceEntry[] = [];

      for (const file of Array.from(fileList)) {
        // Basic type filtering: accept if the block allows image/* or the
        // file's MIME type is explicitly in the accepted_types list.
        if (
          !accept.includes("image/*") &&
          !accept.some((t) => file.type === t || file.type.startsWith(t.replace(/\/$/, "")))
        ) {
          continue;
        }
        const localId = genId("ev");
        newEntries.push({
          localId,
          id: localId, // temporary; replaced by attachment id on success
          file,
          previewUrl: isImageType(file) ? URL.createObjectURL(file) : "",
          status: "uploading",
          progress: 0,
        });
      }

      if (newEntries.length === 0) return;

      setAnswer(block.id, [...current, ...newEntries]);

      // Kick off uploads for each new entry (after state is queued).
      for (const entry of newEntries) {
        if (entry.file) uploadFile(block.id, entry.localId, entry.file);
      }
    },
    [answers, setAnswer, uploadFile]
  );

  const retryEvidenceFile = useCallback(
    (block: FormBlock, localId: string) => {
      const current = (answers[block.id] as EvidenceEntry[]) ?? [];
      const entry = current.find((e) => e.localId === localId);
      if (!entry || !entry.file) return;
      setErrors(current => {
        if (!current[block.id]) return current;
        const next = { ...current };
        delete next[block.id];
        return next;
      });
      // Idempotent retry: server dedups by sha256, so re-uploading the same
      // content either creates the attachment or returns the existing one.
      uploadFile(block.id, localId, entry.file);
    },
    [answers, uploadFile]
  );

  const removeEvidenceFile = useCallback(
    (block: FormBlock, localId: string) => {
      const current = (answers[block.id] as EvidenceEntry[]) ?? [];
      const entry = current.find((e) => e.localId === localId);

      // Abort any in-flight upload and release the object URL.
      const xhr = xhrRefs.current[localId];
      if (xhr) {
        try {
          xhr.abort();
        } catch {
          /* ignore */
        }
        delete xhrRefs.current[localId];
      }
      if (entry?.previewUrl) {
        URL.revokeObjectURL(entry.previewUrl);
      }
      setAnswer(
        block.id,
        current.filter((e) => e.localId !== localId)
      );
    },
    [answers, setAnswer]
  );

  // ── Signature helpers ──
  const getSignatureAnswer = useCallback(
    (block: FormBlock): SignatureAnswer => {
      return (
        (answers[block.id] as SignatureAnswer) ?? {
          signerLabel: "",
          acknowledged: false,
          timestamp: "",
        }
      );
    },
    [answers]
  );

  const setSignatureField = useCallback(
    (
      block: FormBlock,
      updates: Partial<SignatureAnswer>,
      recordTimestamp = false
    ) => {
      const current = getSignatureAnswer(block);
      const updated: SignatureAnswer = {
        ...current,
        ...updates,
      };
      if (recordTimestamp && updates.acknowledged) {
        updated.timestamp = new Date().toISOString();
      }
      if (!updated.acknowledged) {
        updated.timestamp = "";
      }
      setAnswer(block.id, updated);
    },
    [getSignatureAnswer, setAnswer]
  );

  // ── Block renderers ──

  const renderHeader = (block: FormBlock) => (
    <div className="px-1 py-2" data-error-key={block.id}>
      <h2 className="text-lg font-bold tracking-tight text-slate-950">
        {localized(block.label)}
      </h2>
    </div>
  );

  const renderField = (block: FormBlock) => {
    const key = fieldAnswerKey(block);
    const value = getFieldAnswer(block);
    const error = errors[key];
    const inputId = `field-${block.id}`;
    const isVisitNote = draftContext?.subjectType === "service_visit" && ["work_performed", "test_result"].includes(key);
    const workHelp = zh ? "记录现场处理。如已试机，请写下观察到的结果。" : "Describe the work performed. If you tested the equipment, record what you observed.";
    const descriptions = [
      isVisitNote && key === "work_performed" ? `${inputId}-help` : undefined,
      error ? `${inputId}-error` : undefined,
    ].filter(Boolean).join(" ");
    const inputAccessibility = {
      "aria-required": Boolean(block.required),
      "aria-invalid": Boolean(error),
      "aria-describedby": descriptions || undefined,
    };

    return (
      <div data-error-key={key} className={fieldRecord ? styles.field : undefined}>
        <label
          htmlFor={inputId}
          className={fieldRecord ? styles.fieldLabel : "mb-1.5 flex items-center gap-1 text-sm font-semibold text-slate-700"}
        >
          <span>{localized(block.label)}{!fieldRecord && block.required && <span className="ml-1 text-red-500">*</span>}</span>
          {fieldRecord && <span className={styles.qualifier}>{block.required ? (zh ? "必填" : "Required") : (zh ? "选填" : "Optional")}</span>}
        </label>

        {block.field_type === "text" && isVisitNote && (
          <>
            <textarea
              id={inputId}
              rows={4}
              placeholder={fieldRecord && key === "work_performed" ? workHelp : undefined}
              value={(value as string) ?? ""}
              onChange={(e) => setAnswer(key, e.target.value)}
              {...inputAccessibility}
              className={fieldRecord ? `${styles.input} ${key === "test_result" ? styles.resultInput : styles.noteInput}` : "app-input w-full resize-y leading-6"}
            />
            {key === "work_performed" && <p id={`${inputId}-help`} className={fieldRecord ? "sr-only" : "mt-1.5 text-xs leading-5 text-slate-500"}>
              {workHelp}
            </p>}
          </>
        )}

        {block.field_type === "text" && !isVisitNote && (
          <input
            id={inputId}
            type="text"
            value={(value as string) ?? ""}
            onChange={(e) => setAnswer(key, e.target.value)}
            {...inputAccessibility}
            className={fieldRecord ? styles.input : "app-input min-h-[48px]"}
            placeholder={localized(block.label)}
          />
        )}

        {block.field_type === "number" && (
          <input
            id={inputId}
            type="number"
            value={(value as string | number) ?? ""}
            onChange={(e) =>
              setAnswer(
                key,
                e.target.value === "" ? "" : Number(e.target.value)
              )
            }
            {...inputAccessibility}
            className={fieldRecord ? styles.input : "app-input min-h-[48px]"}
            placeholder={localized(block.label)}
            inputMode="numeric"
          />
        )}

        {block.field_type === "date" && (
          <input
            id={inputId}
            type="date"
            value={(value as string) ?? ""}
            onChange={(e) => setAnswer(key, e.target.value)}
            {...inputAccessibility}
            className={fieldRecord ? styles.input : "app-input min-h-[48px]"}
          />
        )}

        {block.field_type === "select" && (
          <select
            id={inputId}
            value={(value as string) ?? ""}
            onChange={(e) => setAnswer(key, e.target.value)}
            {...inputAccessibility}
            className={fieldRecord ? styles.input : "app-input min-h-[48px]"}
          >
            <option value="">{zh ? "请选择…" : "Select…"}</option>
            {(block.options ?? []).map((opt) => (
              <option key={opt} value={opt}>
                {key === "system_status_after_service" ? localized(opt) : opt}
              </option>
            ))}
          </select>
        )}

        {block.field_type === "boolean" && (
          <select
            id={inputId}
            value={value === true ? "true" : value === false ? "false" : ""}
            onChange={(e) => setAnswer(key, e.target.value === "" ? undefined : e.target.value === "true")}
            {...inputAccessibility}
            className={fieldRecord ? styles.input : "app-input min-h-[48px]"}
          >
            <option value="">{zh ? "请选择…" : "Select…"}</option>
            <option value="true">{zh ? "是" : "Yes"}</option>
            <option value="false">{zh ? "否" : "No"}</option>
          </select>
        )}

        {error && (
          <p id={`${inputId}-error`} className="mt-1.5 flex items-center gap-1 text-xs font-medium text-red-600">
            <AlertCircle size={12} />
            {error}
          </p>
        )}
      </div>
    );
  };

  const renderChecklist = (block: FormBlock) => {
    const blockAnswers = getChecklistAnswer(block);
    const error = errors[block.id];

    return (
      <div data-error-key={block.id}>
        <div className="mb-3 flex items-center gap-1 text-sm font-semibold text-slate-700">
          {localized(block.label)}
        </div>

        <div className="space-y-3">
          {(block.items ?? []).map((item) => {
            const itemAns = checklistItemAnswer(blockAnswers[item.id]);
            const notesRequired = item.note_required_on_fail && itemAns.result === "fail";
            const results = item.pass_fail_na
              ? (["pass", "fail", "na"] as const)
              : (["pass", "fail"] as const);

            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
              >
                <div className="flex items-start gap-2">
                  <p className="flex-1 text-sm font-medium text-slate-800">
                    {localized(item.label)}
                    {item.required && (
                      <span className="ml-1 text-red-500">*</span>
                    )}
                  </p>
                </div>

                {/* Pass / Fail / N/A buttons */}
                <div className="mt-2.5 flex gap-2">
                  {results.map((res) => {
                    const isActive = itemAns.result === res;
                    const styles = PFN_STYLES[res];
                    const labels: Record<string, string> = {
                      pass: zh ? "通过" : "Pass",
                      fail: zh ? "未通过" : "Fail",
                      na: zh ? "不适用" : "N/A",
                    };
                    return (
                      <button
                        key={res}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() =>
                          setChecklistItem(block, item.id, { result: res })
                        }
                        className={`flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-lg border text-sm font-semibold transition active:scale-[0.97] ${
                          isActive ? styles.active : styles.idle
                        }`}
                      >
                        {res === "pass" && <Check size={14} />}
                        {res === "fail" && <X size={14} />}
                        {labels[res]}
                      </button>
                    );
                  })}
                </div>

                {/* Notes */}
                <textarea
                  aria-label={zh ? `${localized(item.label)}备注` : `Notes for ${localized(item.label)}`}
                  aria-required={Boolean(notesRequired)}
                  value={itemAns.notes}
                  onChange={(e) =>
                    setChecklistItem(block, item.id, { notes: e.target.value })
                  }
                  placeholder={notesRequired
                    ? (zh ? "未通过时请填写备注" : "Notes (required for Fail)…")
                    : (zh ? "备注（选填）" : "Notes (optional)…")}
                  className="mt-2 min-h-[44px] w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-indigo-500"
                  rows={2}
                />
              </div>
            );
          })}
        </div>

        {error && (
          <p className="mt-2 flex items-center gap-1 text-xs font-medium text-red-600">
            <AlertCircle size={12} />
            {error}
          </p>
        )}
      </div>
    );
  };

  const renderEvidence = (block: FormBlock, hideHeading = false) => {
    const files = getEvidenceFiles(block);
    const error = errors[block.id];
    const required = block.required ? (block.required_count ?? 1) : 0;
    const uploadedCount = uploadedEvidenceCount(files);
    const hasDuplicates = files.filter((file) => file.status === "uploaded").length > uploadedCount;
    const isUploading = files.some((f) => f.status === "uploading");
    const imagesOnly = Boolean(block.accepted_types?.length && block.accepted_types.every((type) => type.startsWith("image/")));
    const formats: Record<string, string> = {
      "image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WebP", "image/heic": "HEIC", "application/pdf": "PDF", "video/mp4": "MP4",
    };
    const acceptedLabels = block.accepted_types?.map((type) => formats[type] ?? type).join(", ");

    // Gallery input accepts the full server whitelist unless the form author
    // restricted accepted_types. The camera input stays image-only because
    // capture="environment" only makes sense for photos.
    const galleryAccept =
      block.accepted_types && block.accepted_types.length > 0
        ? block.accepted_types.join(",")
        : "image/*,application/pdf,video/mp4";

    return (
      <div data-error-key={block.id}>
        {!hideHeading && <div className="mb-1.5 flex items-center justify-between">
          <label className="flex items-center gap-1 text-sm font-semibold text-slate-700">
            {localized(block.label)}
            {required > 0 && (
              <span className="ml-1 text-xs font-normal text-slate-400">
                ({uploadedCount}/{required})
              </span>
            )}
          </label>
        </div>}

        {hasDuplicates && <p role="status" className="mb-2 text-xs text-amber-800">
          {zh ? "相同文件只计一次。请选用不同的现场照片或附件。" : "Duplicate files count once. Choose different field photos or files."}
        </p>}
        {/* Upload buttons */}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!uploadPolicy}
            onClick={() => cameraInputRefs.current[block.id]?.click()}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 text-sm font-semibold text-indigo-700 active:bg-indigo-100 disabled:opacity-50"
          >
            <Camera size={16} />
            {zh ? "拍摄照片" : fieldRecord ? "Take photo" : "Take Photo"}
          </button>
          <button
            type="button"
            disabled={!uploadPolicy}
            onClick={() => galleryInputRefs.current[block.id]?.click()}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 active:bg-slate-50 disabled:opacity-50"
          >
            <Upload size={16} />
            {zh ? (fieldRecord && imagesOnly ? "选择照片" : "添加附件") : fieldRecord && imagesOnly ? "Choose photo" : "Attach File"}
          </button>
        </div>

        <p className="mt-2 text-xs text-slate-500" aria-live="polite">
          {fieldRecord && acceptedLabels && <span>{acceptedLabels}{zh ? " 格式。" : ". "}</span>}
          {uploadPolicy
            ? (zh ? `每个文件最大 ${uploadPolicy.maxFileSizeBytes / (1024 * 1024)} MiB。` : `Maximum ${uploadPolicy.maxFileSizeBytes / (1024 * 1024)} MiB per file.`)
            : uploadPolicyError ? "Upload limits are unavailable." : "Loading upload limits…"}
          {uploadPolicyError && (
            <button type="button" onClick={() => setPolicyRetry((value) => value + 1)} className="ml-2 font-medium text-indigo-700 underline">
              Retry
            </button>
          )}
        </p>

        {/* Hidden file inputs */}
        <input
          ref={(el) => {
            cameraInputRefs.current[block.id] = el;
          }}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(block, e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={(el) => {
            galleryInputRefs.current[block.id] = el;
          }}
          type="file"
          accept={galleryAccept}
          multiple
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(block, e.target.files);
            e.target.value = "";
          }}
        />

        {/* Block-level upload indicator */}
        {isUploading && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-indigo-50 px-3 py-2">
            <Loader2 size={14} className="animate-spin text-indigo-600" />
            <span className="text-xs font-medium text-indigo-700">
              Uploading…
            </span>
          </div>
        )}

        {/* File previews */}
        {files.length > 0 && (
          <div className={fieldRecord ? styles.previews : "mt-3 grid grid-cols-3 gap-2"}>
            {files.map((entry) => {
              const isImage = isImageType(entry.file);
              const isVideo = isVideoType(entry.file);
              const isFailed = entry.status === "error";
              // Entries restored from a saved draft have no local File object —
              // only the server attachment id survives. They render without a
              // preview but still submit their attachment id.
              const isRecovered = !entry.file;

              return (
                <div
                  key={entry.localId}
                  className={`group relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-lg border bg-slate-100 ${
                    isFailed
                      ? "border-red-400 bg-red-50"
                      : entry.status === "uploaded"
                        ? "border-green-300"
                        : "border-slate-200"
                  }`}
                >
                  {/* Preview / file icon */}
                  {isImage && entry.previewUrl ? (
                    <img
                      src={entry.previewUrl}
                      alt={entry.file?.name ?? "attachment"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 px-1 text-center">
                      {isRecovered ? (
                        <CheckCircle2 size={20} className="text-green-500" />
                      ) : isVideo ? (
                        <Film size={20} className="text-slate-500" />
                      ) : (
                        <FileText size={20} className="text-slate-500" />
                      )}
                      <span className="line-clamp-2 text-[9px] font-medium text-slate-600">
                        {isRecovered
                          ? "Recovered file"
                          : entry.file?.name}
                      </span>
                    </div>
                  )}

                  {/* Upload progress overlay */}
                  {entry.status === "uploading" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/50">
                      <Loader2
                        size={16}
                        className="animate-spin text-white"
                      />
                      <span className="text-[10px] font-semibold text-white">
                        {entry.progress}%
                      </span>
                      <div className="h-1 w-3/4 overflow-hidden rounded-full bg-white/30">
                        <div
                          className="h-full rounded-full bg-white transition-all"
                          style={{ width: `${entry.progress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Error overlay */}
                  {isFailed && (
                    <div className={`${fieldRecord ? styles.failure : ""} absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-50/90 px-1 text-center`}>
                      <AlertCircle size={16} className="text-red-600" />
                      <span className="line-clamp-2 text-[9px] font-medium text-red-700">
                        {entry.errorMessage ?? "Upload failed"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          retryEvidenceFile(block, entry.localId)
                        }
                        className="mt-0.5 flex items-center gap-1 rounded-md bg-red-600 px-2 py-0.5 text-[9px] font-semibold text-white active:bg-red-700"
                      >
                        <RefreshCw size={10} />
                        {zh ? "重试" : "Retry"}
                      </button>
                    </div>
                  )}

                  {/* Remove button */}
                  {entry.status !== "uploading" && (
                    <button
                      type="button"
                      onClick={() => removeEvidenceFile(block, entry.localId)}
                      className={`${fieldRecord ? styles.remove : ""} absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white active:bg-black/80`}
                      aria-label={zh ? "移除附件" : "Remove attachment"}
                    >
                      <X size={14} />
                    </button>
                  )}

                  {/* Uploaded check + size footer */}
                  <p className="absolute bottom-0 left-0 right-0 flex items-center gap-1 truncate bg-black/50 px-1 py-0.5 text-[9px] text-white">
                    {entry.status === "uploaded" && (
                      <Check size={9} className="shrink-0 text-green-300" />
                    )}
                    <span className="truncate">
                      {entry.file ? formatFileSize(entry.file.size) : "—"}
                    </span>
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {error && (
          <p className="mt-2 flex items-center gap-1 text-xs font-medium text-red-600">
            <AlertCircle size={12} />
            {error}
          </p>
        )}
      </div>
    );
  };

  const renderSignature = (block: FormBlock) => {
    const sig = getSignatureAnswer(block);
    const error = errors[block.id];

    return (
      <div data-error-key={block.id}>
        <div className="mb-2 flex items-center gap-1 text-sm font-semibold text-slate-700">
          {localized(block.label)}
          {block.required
            ? <span className="text-red-500">*</span>
            : <span className="font-normal text-slate-500">{zh ? "（选填）" : "(optional)"}</span>}
        </div>

        {/* Acknowledgment text */}
        {block.acknowledgment_text && (
          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm leading-relaxed text-slate-600">
              {localized(block.acknowledgment_text)}
            </p>
          </div>
        )}

        {/* Signer label */}
        <input
          type="text"
          value={sig.signerLabel}
          onChange={(e) =>
            setSignatureField(block, { signerLabel: e.target.value })
          }
          placeholder={zh ? "签收人姓名" : "Signer name (e.g. Customer Name)"}
          className="app-input min-h-[48px]"
        />

        {/* Acknowledge checkbox */}
        <button
          type="button"
          onClick={() =>
            setSignatureField(block, { acknowledged: !sig.acknowledged }, true)
          }
          className={`mt-3 flex min-h-[48px] w-full items-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold transition ${
            sig.acknowledged
              ? "border-green-500 bg-green-50 text-green-700"
              : "border-slate-300 bg-white text-slate-600"
          }`}
        >
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition ${
              sig.acknowledged
                ? "border-green-500 bg-green-500 text-white"
                : "border-slate-300 bg-white"
            }`}
          >
            {sig.acknowledged && <Check size={14} />}
          </span>
          {zh ? "我已确认" : "I acknowledge"}
        </button>

        {/* Timestamp display */}
        {sig.timestamp && (
          <p className="mt-2 flex items-center gap-1 text-xs text-slate-400">
            <FileText size={11} />
            {zh ? "签收时间" : "Signed at"} {new Date(sig.timestamp).toLocaleString(zh ? "zh-CN" : "en-US")}
          </p>
        )}

        {error && (
          <p className="mt-2 flex items-center gap-1 text-xs font-medium text-red-600">
            <AlertCircle size={12} />
            {error}
          </p>
        )}
      </div>
    );
  };

  // ── Render blocks ──
  const renderBlock = (block: FormBlock) => {
    // Headers render without a card wrapper
    if (block.block_type === "header") {
      return <div key={block.id}>{renderHeader(block)}</div>;
    }


    if (fieldRecord && block.block_type === "evidence" && !block.required
      && getEvidenceFiles(block).length === 0 && !errors[block.id] && !uploadPolicyError) {
      const photosOnly = block.accepted_types?.length && block.accepted_types.every(type => type.startsWith("image/"));
      return (
        <details key={block.id} className={styles.optionalEvidence} data-evidence-block={block.id}
          open={evidenceExpanded[block.id] ?? false}
          onToggle={(event) => {
            const open = event.currentTarget.open;
            setEvidenceExpanded((current) => current[block.id] === open ? current : { ...current, [block.id]: open });
          }}>
          <summary data-evidence-summary={block.id}>
            <span className={styles.evidenceIcon}>{photosOnly ? <Camera size={18} aria-hidden /> : <Upload size={18} aria-hidden />}</span>
            <span className={styles.summaryCopy}><span className={styles.summaryTitle}>{localized(block.label)}</span><span className={styles.summaryHint}>{photosOnly ? (zh ? "选填 · 尚未添加照片" : "Optional · No photos added") : (zh ? "选填 · 尚未添加附件" : "Optional · No attachments added")}</span></span>
            <ChevronDown size={17} className={styles.chevron} aria-hidden />
          </summary>
          <div className={styles.evidenceBody}>{renderEvidence(block, true)}</div>
        </details>
      );
    }

    return (
      <div key={block.id} className={fieldRecord ? styles.card : "app-card p-4 shadow-sm"} data-evidence-block={block.block_type === "evidence" ? block.id : undefined}>
        {block.block_type === "field" && renderField(block)}
        {block.block_type === "checklist" && renderChecklist(block)}
        {block.block_type === "evidence" && renderEvidence(block)}
        {block.block_type === "signature" && renderSignature(block)}
      </div>
    );
  };

  const hasErrors = Object.keys(errors).length > 0;

  // Evidence controls and their handlers also depend on the asynchronous
  // upload policy. Render from current state even when answers have not changed.
  const renderedBlocks = fieldRecord ? (() => {
    const result: ReactNode[] = [];
    let group: FormBlock[] = [];
    const flush = () => {
      if (!group.length) return;
      result.push(<section key={`fields:${group[0].id}`} className={styles.fieldGroup} aria-label={zh ? "记录内容" : "Record details"}>
        {group.map((block) => <div key={block.id}>{renderField(block)}</div>)}
      </section>);
      group = [];
    };
    for (const block of schema.blocks) {
      if (block.block_type === "field") group.push(block);
      else { flush(); result.push(renderBlock(block)); }
    }
    flush();
    return result;
  })() : schema.blocks.map(renderBlock);
  const progress = fieldRecord ? requiredProgress(schema.blocks, answers) : null;

  // ── Draft save status indicator (v0.5.1 Spec §5.4) ──
  // Subtle, non-blocking status shown only while a draft is being persisted
  // or after a save has settled. Hidden entirely when auto-save is disabled or
  // before the first save so it never competes with form content for attention.
  const renderDraftIndicator = () => {
    if (!draftEnabled || (!fieldRecord && draftStatus === "idle")) return null;
    let icon: React.ReactNode = null;
    let text = fieldRecord ? (zh ? "草稿" : "Draft") : "";
    let className = "text-slate-400";
    if (draftStatus === "unsaved") {
      text = zh ? "有未保存的更改" : "Unsaved changes";
      className = "text-amber-700";
    } else if (draftStatus === "saving") {
      icon = <Loader2 size={12} className="animate-spin" />;
      text = t("form.draftSaving");
      className = "text-indigo-500";
    } else if (draftStatus === "saved") {
      icon = <CheckCircle2 size={12} />;
      text = fieldRecord ? (zh ? "草稿已保存" : "Draft saved") : t("form.draftSaved");
      className = "text-slate-400";
    } else if (draftStatus === "error") {
      icon = <AlertCircle size={12} />;
      text = t("form.draftSaveFailed");
      className = "text-red-500";
    }
    const indicator = <span role="status" aria-live="polite"
      className={fieldRecord ? `${styles.draftStatus} ${draftStatus === "error" ? styles.statusError : draftStatus === "unsaved" ? styles.statusUnsaved : ""}` : `flex items-center gap-1 text-[11px] font-medium ${className}`}>
      {icon}{text}
    </span>;
    return fieldRecord ? indicator : <div className="flex items-center justify-end px-1 -mt-1 mb-1">{indicator}</div>;
  };

  const deviceChoice = deviceDraft && <label className={fieldRecord ? styles.deviceChoice : "flex min-h-11 items-start gap-3"}>
    <input type="checkbox" checked={deviceEnabled} className="mt-1 h-5 w-5" onChange={(event) => {
      const enabled = event.target.checked;
      setDeviceEnabled(enabled);
      acknowledgedDeviceSnapshot.current = null;
      if (enabled) enableDeviceDraft(deviceDraft.scope, deviceDraft.lease);
      if (!enabled) { discardDeviceDraft(deviceDraft.scope, deviceDraft.lease); setDeviceStatus("idle"); }
    }} />
    <span>{zh ? "在此设备保留未发送的输入，最长 24 小时。" : "Keep unsent entries on this device for up to 24 hours."}
      <span className="mt-1 block text-xs text-slate-500">{zh ? "仅在私人设备开启。照片文件和签名不会保留；退出登录会清除副本。" : "Use a private device. Photo files and signatures are not retained; signing out clears copies."}</span>
    </span>
  </label>;
  const deviceStatusText = deviceEnabled && <p role="status" aria-live="polite" className={`mt-2 text-xs leading-5 ${deviceStatus === "full" || deviceStatus === "unavailable" ? "text-red-600" : "text-slate-600"}`}>
    {deviceStatus === "saved" ? (zh ? "已保留设备副本，尚未确认提交。" : "Device copy kept. Submission is not confirmed.")
      : deviceStatus === "server" ? (zh ? "草稿已保存到服务器，设备副本已清除。" : "Draft saved to the server; device copy cleared.")
      : deviceStatus === "full" || deviceStatus === "unavailable" ? (zh ? "无法保留设备副本。请保持此页面打开并重试服务器保存。" : "Device copy unavailable. Keep this page open and retry the server save.")
      : deviceStatus === "closed" ? (zh ? "此任务已有提交，请重新载入。" : "This task already has a submission. Reload it.")
      : deviceStatus === "disabled" ? (zh ? "此设备上的恢复功能已关闭。可重新勾选以开启。" : "Recovery was turned off on this device. Select the option again to enable it.")
      : (zh ? "设备副本仅用于恢复输入，不会自动提交。" : "Recovery keeps inputs only; it never submits automatically.")}
  </p>;
  const deviceRecovery = deviceDraft && (fieldRecord ? <section className={styles.deviceRecovery}>
    <details data-device-recovery open={deviceExpanded} onToggle={(event) => setDeviceExpanded(event.currentTarget.open)}>
      <summary><Smartphone size={17} aria-hidden /><span>{zh ? "设备恢复" : "Device recovery"}</span><span className={styles.deviceValue}>{deviceEnabled ? (zh ? "已开启" : "On") : (zh ? "已关闭" : "Off")}</span><ChevronDown size={17} className={styles.chevron} aria-hidden /></summary>
      <div className={styles.deviceBody}>
        {deviceChoice}
        <p>{zh ? "在线登录并确认当前任务权限后，才能选择恢复。恢复输入不会自动保存或提交；后续编辑才会恢复在线草稿保存。" : "Recovery is available after online sign-in and current task access are checked. Restoring inputs does not save or submit them; a later edit resumes online draft saving."}</p>
        <p>{zh ? "关闭此选项会移除可恢复的输入。" : "Turning this option off removes the recoverable inputs."}</p>
      </div>
    </details>
    {deviceStatusText}
  </section> : <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">{deviceChoice}{deviceStatusText}</section>);

  if (identityEnded) {
    return <section role="alert" className="app-card m-4 p-4 text-sm">
      <p>{zh ? "登录身份已改变，请重新载入后继续。" : "Your sign-in changed. Reload before continuing."}</p>
      <button type="button" onClick={() => window.location.reload()} className="mt-3 min-h-11 font-semibold text-indigo-700">
        {zh ? "重新载入" : "Reload"}
      </button>
    </section>;
  }

  return (
    <div className={fieldRecord ? styles.renderer : "flex min-h-[100dvh] flex-col"}
      data-form-presentation={presentation}
      style={fieldRecord && dockHeight ? { "--mobile-form-dock-height": `${dockHeight}px` } as CSSProperties : undefined}>
      {/* Form body */}
      <div className={fieldRecord ? styles.body : "flex-1 space-y-4 px-4 py-4"}>
        {!fieldRecord && deviceRecovery}
        {deviceDraftRecoveryWarning && (deviceDraftRecoveryWarning.incompleteEvidence > 0 || deviceDraftRecoveryWarning.signatureOmitted) &&
          <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {deviceDraftRecoveryWarning.incompleteEvidence > 0 && (zh ? "部分照片尚未上传，无法从设备副本恢复。请重新选择并上传。 " : "Some photos had not finished uploading and could not be recovered. Select and upload them again. ")}
            {deviceDraftRecoveryWarning.signatureOmitted && (zh ? "请重新填写签名确认。" : "Enter the signature acknowledgement again.")}
          </p>}
        {fieldRecord ? <div className={styles.formState}>
          {renderDraftIndicator()}
          {progress && progress.total > 0 && <span className={styles.requiredProgress} data-required-progress>
            <strong>{progress.complete} {zh ? "/" : "of"} {progress.total}</strong>{zh ? " 必填已完成" : " required filled"}
          </span>}
        </div> : renderDraftIndicator()}
        {(draftStatus === "error" || (deviceDraftInitiallyEnabled && draftStatus === "idle")) && <button type="button" disabled={submitting} onClick={() => { dirtyRef.current = true; void doSaveDraft(); }} className="min-h-11 text-sm font-semibold text-indigo-700">
          {draftStatus === "error" ? (zh ? "重试保存草稿" : "Retry saving draft") : (zh ? "将恢复的输入保存为草稿" : "Save recovered entries as a draft")}
        </button>}
        {renderedBlocks}
        {fieldRecord && deviceRecovery}
        {fieldRecord && draftEnabled && <p className={styles.draftHelp}>{zh ? "在线编辑时自动保存草稿。" : "Drafts save as you edit online."}</p>}
      </div>

      {/* Sticky submit bar */}
      <div
        ref={dockRef}
        className={fieldRecord ? frame.dock : "sticky bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-md"}
        style={fieldRecord ? undefined : {
          paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)",
        }}
      >
        {hasErrors && (
          <p role="alert" className="mb-2 flex items-center gap-1.5 text-xs font-medium text-red-600">
            <AlertCircle size={13} />
            {zh ? "请检查标记的字段后提交。" : "Please fix the highlighted errors before submitting."}
          </p>
        )}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className={fieldRecord ? frame.primaryAction : "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 transition active:bg-indigo-700 disabled:opacity-50"}
        >
          {submitting ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            fieldRecord ? <Send size={18} aria-hidden /> : <Check size={18} />
          )}
          {submitting ? (zh ? "正在提交…" : "Submitting…") : fieldRecord ? (zh ? "提交记录" : "Submit record") : (zh ? "提交表单" : "Submit Form")}
        </button>
        {fieldRecord && <p className={styles.submitHelp}>{draftContext?.subjectType === "service_visit"
          ? (zh ? "提交本次记录，然后继续上门工作。" : "Submit this record, then continue your visit.")
          : (zh ? "完成填写后提交本次记录。" : "Submit this record when it's ready.")}</p>}
      </div>
    </div>
  );
}

export default MobileFormRenderer;
