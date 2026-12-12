"use client";

// ── Mobile Form Submission Page (v0.5.1) ──
//
// Per v0.5.1 Mobile Field-Work Spec §4.2 & §5.5:
// Fetches the work item, resolves its form binding to a form definition,
// renders the MobileFormRenderer, and on submit creates an immutable form
// submission then completes the work item.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  FileText,
  Clock,
} from "lucide-react";
import type { FormBlock } from "@runory/contracts";
import { fieldRecordLabel } from "@/components/forms/field-record-label";
import { MobileFormRenderer } from "@/components/forms/MobileFormRenderer";
import { FieldRecordContext, MobileFieldRecordFrame } from "@/components/forms/MobileFieldRecordFrame";
import { requireReceiptContext, type FieldRecordSubmission, loadVisitFieldContext, type VisitFieldContext, type VisitFieldRequirement } from "@/components/forms/visit-field-record-data";
import { restoreMobileDraftAnswers, transformMobileFormAnswers } from "@/components/forms/mobile-form-answers";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import { useI18n } from "@/i18n/locale-provider";
import { ApiFetchError, apiFetch, apiPost, type ApiResult } from "@/lib/api-fetch";
import {
  activateDeviceDraftIdentity, canRecoverDeviceDraft, discardDeviceDraft, hasDeviceDraftIdentityChanged, readDeviceDraft,
  DEVICE_DRAFT_CLEAR_EVENT, DEVICE_DRAFT_IDENTITY_KEY,
  type DeviceDraftAccess, type DeviceDraftLease, type DeviceDraftScope, type DeviceDraftSnapshot,
} from "@/lib/mobile-device-draft";

export const dynamic = "force-dynamic";

// ── Types ──

interface WorkItemDetail {
  id: string;
  workspace_id: string;
  instance_id: string;
  step_id: string;
  kind: string;
  status: string;
  subject_type: string | null;
  subject_id: string | null;
  assignee_type: string | null;
  assignee_id: string | null;
  candidate_rule_json: string | null;
  due_at: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  completed_at: string | null;
  form_binding_id: string | null;
  input_snapshot_json: string | null;
  input_snapshot_hash: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

interface FormDefinitionMeta {
  id: string;
  form_key: string;
  name: string;
  status: string;
}

interface FormSchemaData {
  blocks: FormBlock[];
}

type PageState = "loading" | "ready" | "submitting" | "delivery-pending" | "success" | "error";

// ── Page (Suspense wrapper) ──

export default function MobileFormPageWrapper() {
  const params = useParams();
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-slate-400" />
        </div>
      }
    >
      <MobileFormPage key={JSON.stringify([params.workspaceId, params.workItemId])} />
    </Suspense>
  );
}

// ── Page ──

function MobileFormPage() {
  const params = useParams();
  const workspaceId = params.workspaceId as string;
  const workItemId = params.workItemId as string;
  const router = useRouter();
  const { t, locale } = useI18n();

  const [state, setState] = useState<PageState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [workItem, setWorkItem] = useState<WorkItemDetail | null>(null);
  const [formDefId, setFormDefId] = useState<string | null>(null);
  const [formVersionId, setFormVersionId] = useState<string | null>(null);
  const [formName, setFormName] = useState<string>("");
  const [schema, setSchema] = useState<FormSchemaData | null>(null);
  const [visitContext, setVisitContext] = useState<VisitFieldContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextFailed, setContextFailed] = useState(false);
  const [submittedRecordId, setSubmittedRecordId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  // Draft recovery (v0.5.1 Spec §5.4): if a draft submission exists for this
  // work item, we prompt the user before rendering the form. `initialAnswers`
  // is set only when the user chooses to continue from the draft.
  const [correction, setCorrection] = useState<{ original: string; reason: string } | null>(null);
  const [draftPrompt, setDraftPrompt] = useState<{
    id: string;
    answers: Record<string, unknown>;
    updatedAt: string;
  } | null>(null);
  const draftId = useRef<string | null>(null);
  const savingDraft = useRef<Promise<boolean> | null>(null);
  const submitting = useRef(false);
  // A lost response is not a rejected submission. Hold the same answers and
  // draft key until the pinned execution has been checked, including on retry.
  const uncertain = useRef<Record<string, unknown> | null>(null);
  const checking = useRef(false);
  const actor = useRef<string | null>(null);
  const [recovery, setRecovery] = useState<"check" | "retry" | "conflict" | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [initialAnswers, setInitialAnswers] = useState<
    Record<string, unknown> | undefined
  >(undefined);
  const [deviceDraft, setDeviceDraft] = useState<{ scope: DeviceDraftScope; lease: DeviceDraftLease }>();
  const [devicePrompt, setDevicePrompt] = useState<{ snapshot: DeviceDraftSnapshot; updatedAt: number } | null>(null);
  const [deviceRecovered, setDeviceRecovered] = useState<DeviceDraftSnapshot | null>(null);
  const [deviceNotice, setDeviceNotice] = useState<"stale" | "unavailable" | null>(null);
  const loadRun = useRef(0);
  const draftContext = useMemo(() => workItem && formDefId ? {
    formDefinitionId: formDefId,
    bindingId: workItem.form_binding_id ?? undefined,
    subjectType: workItem.subject_type ?? undefined,
    subjectId: workItem.subject_id ?? undefined,
    workItemId: workItem.id,
  } : undefined, [workItem, formDefId]);

  const showToast = useCallback(
    (type: "success" | "error", message: string) => {
      setToast({ type, message });
      window.setTimeout(() => setToast(null), 3000);
    },
    []
  );

  const loadContext = useCallback(async (visitId: string, canonicalWorkspaceId?: string) => {
    const run = loadRun.current;
    setContextLoading(true);
    setContextFailed(false);
    try {
      const context = await loadVisitFieldContext(workspaceId, visitId, { canonicalWorkspaceId });
      if (run === loadRun.current) setVisitContext(context);
    } catch {
      if (run === loadRun.current) {
        setVisitContext(null);
        setContextFailed(true);
      }
    } finally {
      if (run === loadRun.current) setContextLoading(false);
    }
  }, [workspaceId]);

  // ── Load work item + form definition ──

  const load = useCallback(async () => {
    const run = ++loadRun.current;
    const current = () => run === loadRun.current;
    try {
      uncertain.current = null;
      setRecovery(null);
      setState("loading");
      setErrorMessage(null);
      setWorkItem(null);
      setCorrection(null);
      setFormDefId(null);
      setFormName("");
      setSchema(null);
      setVisitContext(null);
      setContextLoading(false);
      setContextFailed(false);
      setSubmittedRecordId(null);
      setDeviceDraft(undefined);
      setDevicePrompt(null);
      setDeviceRecovered(null);
      setDeviceNotice(null);
      setDraftPrompt(null);
      setInitialAnswers(undefined);
      draftId.current = null;

      // 1. Revalidate identity and the task online before inspecting any device
      // copy. The service worker does not cache either authenticated response.
      const [wiJson, accessJson] = await Promise.all([
        apiFetch<{success: boolean; error?: {message: string}; data: WorkItemDetail}>(
          `/api/workspaces/${workspaceId}/my-work/${workItemId}`, { cache: "no-store" },
        ),
        apiFetch<{success: boolean; data: DeviceDraftAccess}>(
          `/api/workspaces/${workspaceId}`, { cache: "no-store" },
        ),
      ]);
      if (!current()) return;
      if (!wiJson.success) {
        throw new Error(
          wiJson.error?.message ?? "Failed to load work item"
        );
      }
      const item = wiJson.data as WorkItemDetail;
      if (!accessJson.success || !accessJson.data.currentUser?.userId) throw new Error("Sign in again to open this form.");
      const access = accessJson.data;
      if (item.id !== workItemId || item.workspace_id !== access.id) throw new Error("The selected task is unavailable.");
      actor.current = access.currentUser!.userId;
      const lease = activateDeviceDraftIdentity(access.currentUser!.userId);
      setWorkItem(item);

      // Visits submit against the version pinned by Plan & dispatch, not a
      // later edited active form. Other work items keep the standard active
      // definition behaviour.
      setFormVersionId(null);
      let resolvedFormKey: string | null = null;
      let resolvedFormVersionId: string | null = null;
      let visitDraftId: string | null = null;
      let returnedId: string | null = null;
      let pinnedDefinition: string | null = null;
      if (item.instance_id.startsWith("visit_execution:") && item.subject_type === "service_visit" && item.subject_id) {
        void loadContext(item.subject_id, access.id);
        const executionJson = await apiFetch<{
          success: boolean;
          data?: { requirements?: VisitFieldRequirement[] };
        }>(
          `/api/workspaces/${workspaceId}/service-visits/${item.subject_id}/execution`,
          { cache: "no-store" }
        );
        if (!current()) return;
        const requirement = executionJson.data?.requirements?.find((entry) => entry.id === item.step_id);
        if (!executionJson.success || !requirement?.form_version_id || !requirement.form_key || !requirement.form_definition_id
          || requirement.work_item_id !== item.id || !item.form_binding_id || requirement.binding_id !== item.form_binding_id) {
          throw new Error("The dispatched form snapshot is unavailable. Refresh the visit or contact dispatch.");
        }
        if (requirement.submission_id && ["submitted", "accepted"].includes(requirement.submission_status ?? "")) {
          setSubmittedRecordId(requirement.submission_id);
          setState(item.status === "completed" ? "success" : "delivery-pending");
          if (item.status === "completed") {
            router.replace(`/m/w/${encodeURIComponent(workspaceId)}/visits/${encodeURIComponent(item.subject_id)}/records/${encodeURIComponent(requirement.submission_id)}`);
          }
          return;
        }
        if (requirement.submission_status === "draft") {
          visitDraftId = requirement.submission_id;
          if (!visitDraftId) throw new Error("The field record draft is unavailable.");
          returnedId = requirement.returned_submission_id ?? null;
          if (returnedId) {
            if (!requirement.assigned_to_me) throw new Error("Only the assigned technician can correct this record.");
            setCorrection({ original: returnedId, reason: requirement.return_reason ?? "" });
          }
        }
        pinnedDefinition = requirement.form_definition_id;
        setFormVersionId(requirement.form_version_id);
        resolvedFormVersionId = requirement.form_version_id;
        resolvedFormKey = requirement.form_key;
      }

      if (!item.form_binding_id) {
        throw new Error(
          "This work item has no form binding. A form definition is required to render the form."
        );
      }

      // 2. Visit execution resolves the exact form through its immutable
      // requirement snapshot. Generic workflow form tasks retain the binding
      // lookup fallback until they gain the same snapshot contract.
      let formKey = resolvedFormKey;
      if (!formKey) {
        const [bindingsJson, definitionsJson] = await Promise.all([
          apiFetch<{ success: boolean; data: Array<Record<string, unknown>> }>(
            `/api/workspaces/${workspaceId}/forms/bindings`,
            { cache: "no-store" }
          ),
          apiFetch<{ success: boolean; data: Array<Record<string, unknown>> }>(
            `/api/workspaces/${workspaceId}/forms/definitions`,
            { cache: "no-store" }
          ),
        ]);
        if (!current()) return;
        if (!bindingsJson.success || !definitionsJson.success) {
          throw new Error("Failed to load form bindings or definitions");
        }
        const binding = bindingsJson.data.find((candidate) => candidate.id === item.form_binding_id);
        const definitionId = binding?.form_definition_id as string | undefined;
        const definition = definitionsJson.data.find((candidate) => candidate.id === definitionId);
        formKey = definition?.form_key as string | undefined ?? null;
      }
      if (!formKey) throw new Error("The required form definition could not be resolved.");

      // 3. Fetch the full definition (with schema) by form_key
      const defJson = await apiFetch<{
        success: boolean;
        error?: { message: string };
        data: { definition: FormDefinitionMeta; schema: FormSchemaData };
      }>(
        `/api/workspaces/${workspaceId}/forms/definitions/${formKey}${resolvedFormVersionId ? `?versionId=${encodeURIComponent(resolvedFormVersionId)}` : ""}`,
        { cache: "no-store" }
      );
      if (!current()) return;
      if (!defJson.success) {
        throw new Error("Failed to load form definition schema");
      }

      const definition = defJson.data.definition as FormDefinitionMeta;
      if (pinnedDefinition && (definition.id !== pinnedDefinition || definition.form_key !== formKey)) {
        throw new Error("The dispatched form snapshot is unavailable.");
      }
      const formSchema = defJson.data.schema as FormSchemaData;

      setFormDefId(definition.id);
      setFormName(definition.name ?? formKey);
      setSchema(formSchema);

      // 4. Check for an existing draft submission for this work item
      //    (v0.5.1 Spec §5.4: "Online form drafts SHOULD persist server-side").
      //    If one exists, surface a "Continue from draft?" prompt before
      //    rendering the form. Never replace a known Visit draft with a blank form.
      setDraftPrompt(null);
      draftId.current = null;
      setInitialAnswers(undefined);
      try {
        let draft: Record<string, unknown> | undefined;
        if (resolvedFormVersionId && visitDraftId) {
          const response = await apiFetch<{success: boolean; data: Record<string, unknown>}>(
            `/api/workspaces/${workspaceId}/forms/submissions/${encodeURIComponent(visitDraftId)}`, {cache: "no-store"},
          );
          if (!current()) return;
          draft = response.data;
          if (!response.success || draft?.status !== "draft" || draft.id !== visitDraftId
            || draft.workspace_id !== access.id || draft.work_item_id !== item.id
            || draft.subject_type !== item.subject_type || draft.subject_id !== item.subject_id
            || draft.binding_id !== item.form_binding_id || draft.form_definition_id !== definition.id
            || draft.form_version_id !== resolvedFormVersionId || typeof draft.answers_json !== "string"
            || (returnedId && draft.supersedes_submission_id !== returnedId)) {
            throw new Error("The stored Visit draft does not match this task.");
          }
        } else if (!resolvedFormVersionId) {
          const response = await apiFetch<{data: Array<Record<string, unknown>>}>(
            `/api/workspaces/${workspaceId}/forms/submissions?workItemId=${encodeURIComponent(workItemId)}&status=draft`,
            {cache: "no-store"},
          );
          if (!current()) return;
          draft = response.data[0];
        }
        if (draft) {
          const recoveredId = draft.id as string;
          draftId.current = recoveredId;
          const raw = draft.answers_json as string | undefined;
          let parsed: Record<string, unknown> = {};
          if (raw || visitDraftId) {
            parsed = JSON.parse(raw ?? "") as Record<string, unknown>;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid draft answers");
          }
          if (returnedId || Object.keys(parsed).length > 0) {
            setDraftPrompt({
              id: recoveredId,
              answers: parsed,
              updatedAt:
                (draft.updated_at as string) ??
                (draft.created_at as string) ??
                "",
            });
          }
        }
      } catch {
        if (visitDraftId) throw new Error("Unable to load the saved Visit draft. Retry before continuing.");
      }

      if (!current()) return;
      if (lease && hasDeviceDraftIdentityChanged(lease)) throw new Error("Your sign-in changed. Reload before continuing.");
      if (!returnedId && canRecoverDeviceDraft(access, item)) {
        if (!lease) setDeviceNotice("unavailable");
        else {
          const scope: DeviceDraftScope = {
            userId: access.currentUser!.userId, workspaceId: access.id,
            workspaceRouteId: workspaceId,
            workItemId: item.id, workItemVersion: item.version,
            formDefinitionId: definition.id, formVersionId: resolvedFormVersionId,
            subjectType: item.subject_type, subjectId: item.subject_id,
            schema: JSON.stringify(formSchema),
          };
          setDeviceDraft({scope, lease});
          const recovery = readDeviceDraft(scope, lease);
          if (recovery.status === "found") setDevicePrompt(recovery);
          if (recovery.status === "stale" || recovery.status === "unavailable") setDeviceNotice(recovery.status);
        }
      }
      setState("ready");
    } catch (e) {
      if (!current()) return;
      setErrorMessage(
        e instanceof Error ? e.message : "An unexpected error occurred"
      );
      setState("error");
    }
  }, [workspaceId, workItemId, loadContext, router]);

  useEffect(() => {
    void load();
    return () => { loadRun.current += 1; };
  }, [load]);

  useEffect(() => {
    const endIdentity = () => {
      // Also cancel an older in-flight load so logout cannot reactivate a
      // storage lease from a response requested before the sign-in changed.
      loadRun.current += 1;
      uncertain.current = null;
      setInitialAnswers(undefined);
      setDevicePrompt(null);
      setDraftPrompt(null);
      setDeviceRecovered(null);
      setDeviceDraft(undefined);
      setVisitContext(null);
      setSubmittedRecordId(null);
      setErrorMessage(locale === "zh" ? "登录身份已改变，请重新载入后继续。" : "Your sign-in changed. Reload before continuing.");
      setState("error");
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === DEVICE_DRAFT_IDENTITY_KEY || event.key === null) endIdentity();
    };
    window.addEventListener(DEVICE_DRAFT_CLEAR_EVENT, endIdentity);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DEVICE_DRAFT_CLEAR_EVENT, endIdentity);
      window.removeEventListener("storage", onStorage);
    };
  }, [locale]);

  // ── Submit handler ──

  const finishTask = useCallback(async (item: WorkItemDetail, submissionId?: string | null) => {
    const run = loadRun.current;
    setFinishing(true);
    setErrorMessage(null);
    try {
      if (item.status !== "completed") {
        const completion = await apiPost<ApiResult<{ aggregate?: { id: string; status: string } }>>(
          `/api/workspaces/${workspaceId}/work-items/${item.id}/complete`, { expectedVersion: item.version },
        );
        if (!completion.success || (item.instance_id.startsWith("visit_execution:") &&
          (completion.data?.aggregate?.id !== item.id || completion.data.aggregate.status !== "completed"))) {
          throw new Error(t("mobile.errorOccurred"));
        }
      }
      if (run !== loadRun.current) return;
      notifyWorkspaceDataChanged();
      setState("success");
      if (item.instance_id.startsWith("visit_execution:") && item.subject_type === "service_visit" && item.subject_id && submissionId) {
        router.replace(`/m/w/${encodeURIComponent(workspaceId)}/visits/${encodeURIComponent(item.subject_id)}/records/${encodeURIComponent(submissionId)}`);
      }
    } catch (error) {
      if (run !== loadRun.current) return;
      setErrorMessage(error instanceof Error ? error.message : t("mobile.errorOccurred"));
      setState("delivery-pending");
    } finally {
      if (run === loadRun.current) setFinishing(false);
    }
  }, [workspaceId, t, router]);

  const reconcileVisit = useCallback(async () => {
    if (checking.current || !uncertain.current || !workItem || !formVersionId || !schema) return;
    const run = loadRun.current;
    checking.current = true;
    setRecovery(null);
    try {
      const execution = await apiFetch<ApiResult<{ requirements: VisitFieldRequirement[] }>>(
        `/api/workspaces/${workspaceId}/service-visits/${encodeURIComponent(workItem.subject_id!)}/execution`,
        { cache: "no-store" },
      );
      if (run !== loadRun.current) return;
      const row = execution.data?.requirements?.find(entry => entry.id === workItem.step_id);
      if (!execution.success || !row || row.work_item_id !== workItem.id ||
        row.binding_id !== workItem.form_binding_id || row.form_definition_id !== formDefId ||
        row.form_version_id !== formVersionId) throw new Error("Unverified execution");
      if (row.submission_id && ["submitted", "accepted"].includes(row.submission_status ?? "")) {
        const original = await apiFetch<ApiResult<FieldRecordSubmission>>(
          `/api/workspaces/${workspaceId}/forms/submissions/${encodeURIComponent(row.submission_id)}`,
          { cache: "no-store" },
        );
        if (run !== loadRun.current || !uncertain.current) return;
        if (!original.success) throw new Error("Original unavailable");
        const data = original.data;
        requireReceiptContext({ workspaceId: workItem.workspace_id, visitId: workItem.subject_id!, submissionId: row.submission_id }, data, [row]);
        // A different tab may have submitted this task while we were offline.
        if ((draftId.current && data.id !== draftId.current) || data.submitted_by !== actor.current ||
          !["submitted", "accepted"].includes(data.status) ||
          data.answers_json !== JSON.stringify(transformMobileFormAnswers(schema.blocks, uncertain.current))) {
          setRecovery("conflict");
          return;
        }
        uncertain.current = null;
        if (deviceDraft) discardDeviceDraft(deviceDraft.scope, deviceDraft.lease, undefined, true);
        setSubmittedRecordId(row.submission_id);
        if (row.work_item_status === "completed") {
          setState("success");
          router.replace(`/m/w/${encodeURIComponent(workspaceId)}/visits/${encodeURIComponent(workItem.subject_id!)}/records/${encodeURIComponent(row.submission_id)}`);
        } else {
          setState("delivery-pending");
        }
      } else if (row.submission_id === draftId.current &&
        row.submission_status === (draftId.current ? "draft" : null)) {
        // No new server version. Only an explicit retry may replay the exact
        // same request. Do not let autosave promote this into a second key.
        setRecovery("retry");
      } else {
        setState("error");
        setErrorMessage(t("mobile.formLoadFailed"));
      }
    } catch (error) {
      if (run !== loadRun.current) return;
      if (error instanceof ApiFetchError && [401, 403, 404].includes(error.status)) {
        uncertain.current = null;
        setVisitContext(null);
        setErrorMessage(t("mobile.formLoadFailed"));
        setState("error");
      } else setRecovery("check");
    } finally {
      checking.current = false;
    }
  }, [workItem, formDefId, formVersionId, deviceDraft, router, workspaceId, t, schema]);

  const handleSubmit = useCallback(async (rawAnswers: Record<string, unknown>) => {
    if (!workItem || !formDefId || !schema || submitting.current) return;
    if (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease)) return;
    const run = loadRun.current;
    if (uncertain.current && uncertain.current !== rawAnswers) return;
    submitting.current = true;
    setRecovery(null);
    setState("submitting");
    try {
      // An in-flight autosave may have just created the draft we must promote.
      await savingDraft.current;
      if (run !== loadRun.current || (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease))) return;
      const response = await apiPost<ApiResult<{submissionId: string}>>(`/api/workspaces/${workspaceId}/forms/submissions`, {
        formDefinitionId: formDefId,
        subjectType: workItem.subject_type ?? undefined,
        subjectId: workItem.subject_id ?? undefined,
        workItemId: workItem.id,
        bindingId: workItem.form_binding_id ?? undefined,
        formVersionId: formVersionId ?? undefined,
        answers: transformMobileFormAnswers(schema.blocks, rawAnswers),
        draftSubmissionId: draftId.current ?? undefined,
      }, formVersionId ? {
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "Idempotency-Key": `visit-form:${workItem.id}:${draftId.current ?? "initial"}`,
        },
      } : undefined);
      if (run !== loadRun.current || (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease))) return;
      if (!response.success || !response.data?.submissionId) {
        if (formVersionId) {
          uncertain.current = rawAnswers;
          await reconcileVisit();
          return;
        }
        // Re-read the authoritative task before offering another submit.
        setErrorMessage(t("mobile.formLoadFailed"));
        setState("error");
        return;
      }
      // A successful submission closes recovery even if completing the task
      // needs a later retry. No form data is ever replayed by recovery itself.
      if (deviceDraft) discardDeviceDraft(deviceDraft.scope, deviceDraft.lease, undefined, true);
      uncertain.current = null;
      const submissionId = response.data.submissionId;
      setSubmittedRecordId(submissionId);
      await finishTask(workItem, submissionId);
    } catch (error) {
      if (run !== loadRun.current) return;
      if (formVersionId && error instanceof ApiFetchError && (error.code === "IDEMPOTENCY_KEY_REUSED" || error.message.startsWith("IDEMPOTENCY_KEY_REUSED"))) {
        uncertain.current = rawAnswers;
        setRecovery("conflict");
        return;
      }
      if (formVersionId && (!(error instanceof ApiFetchError) || error.status >= 500 || [408, 409, 429].includes(error.status))) {
        uncertain.current = rawAnswers;
        await reconcileVisit();
        return;
      }
      uncertain.current = null;
      if (error instanceof ApiFetchError && [401, 403, 404].includes(error.status)) {
        setVisitContext(null);
        setState("error");
        setErrorMessage(t("mobile.formLoadFailed"));
        return;
      }
      showToast("error", error instanceof Error ? error.message : t("mobile.errorOccurred"));
      setState("ready");
    } finally {
      submitting.current = false;
    }
  }, [workItem, formDefId, formVersionId, schema, workspaceId, showToast, finishTask, t, deviceDraft, reconcileVisit]);

  const handleSaveDraft = useCallback(async (rawAnswers: Record<string, unknown>): Promise<boolean> => {
    if (!workItem || !formDefId || !schema || submitting.current || uncertain.current) return false;
    if (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease)) return false;
    const run = loadRun.current;
    if (savingDraft.current) await savingDraft.current;
    if (run !== loadRun.current || submitting.current || uncertain.current || (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease))) return false;
    const operation = apiPost<ApiResult<{submissionId: string}>>(
      `/api/workspaces/${workspaceId}/commands/form_submission.save_draft`, {
        formDefinitionId: formDefId,
        subjectType: workItem.subject_type ?? undefined,
        subjectId: workItem.subject_id ?? undefined,
        workItemId: workItem.id,
        bindingId: workItem.form_binding_id ?? undefined,
        answers: transformMobileFormAnswers(schema.blocks, rawAnswers),
      },
    ).then((response) => {
      if (run !== loadRun.current || (deviceDraft && hasDeviceDraftIdentityChanged(deviceDraft.lease))) return false;
      if (!response.success || !response.data?.submissionId) return false;
      draftId.current = response.data.submissionId;
      return true;
    }).catch(() => false);
    savingDraft.current = operation;
    try {
      return await operation;
    } finally {
      if (savingDraft.current === operation) savingDraft.current = null;
    }
  }, [workItem, formDefId, schema, workspaceId, deviceDraft]);

  // ── Draft recovery handlers ──

  const handleContinueDraft = useCallback(() => {
    if (!draftPrompt || !schema) {
      setDraftPrompt(null);
      return;
    }
    const restored = restoreMobileDraftAnswers(schema.blocks, draftPrompt.answers);
    setInitialAnswers(restored);
    setDraftPrompt(null);
  }, [draftPrompt, schema]);

  const handleStartFresh = useCallback(() => {
    // Per Spec §5.4: declining does NOT delete the draft — the server keeps
    // it. We simply start the form blank.
    setInitialAnswers(undefined);
    setDraftPrompt(null);
  }, []);

  // ── Render ──

  const isVisitForm = workItem?.subject_type === "service_visit" && Boolean(workItem.subject_id) && workItem.instance_id.startsWith("visit_execution:");
  const visitHref = isVisitForm
    ? `/m/w/${encodeURIComponent(workspaceId)}/visits/${encodeURIComponent(workItem!.subject_id!)}`
    : `/m/w/${encodeURIComponent(workspaceId)}`;
  const content = (
    <>
      {/* Toast */}
      {toast && (
        <div
          className={`fixed left-1/2 top-4 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold text-white shadow-lg ${
            toast.type === "success" ? "bg-green-600" : "bg-red-600"
          }`}
          style={{ top: "calc(env(safe-area-inset-top) + 16px)" }}
        >
          {toast.type === "success" ? (
            <CheckCircle2 size={16} />
          ) : (
            <AlertTriangle size={16} />
          )}
          {toast.message}
        </div>
      )}

      {/* Header */}
      {!isVisitForm && <header className="sticky top-0 z-10 border-b border-slate-100 bg-white/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 active:bg-slate-100"
            aria-label="Back"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <p className="app-eyebrow">{workItem?.subject_type === "service_visit" ? (locale === "zh" ? "现场记录" : "Field record") : t("forms.eyebrow")}</p>
            <h1 className="mt-0.5 truncate text-base font-bold text-slate-900">
              {fieldRecordLabel(formName, locale) || (locale === "zh" ? "表单" : "Form")}
            </h1>
          </div>
        </div>
      </header>}

      {/* Body */}
      <div className="flex-1">
        {isVisitForm && formName && state !== "loading" && state !== "error" && (
          <FieldRecordContext
            formName={fieldRecordLabel(formName, locale)}
            context={visitContext}
          >
            {correction && <aside className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <strong>{locale === "zh" ? "退回待修改" : "Correction needed"}</strong>
              <p className="mt-1 whitespace-pre-wrap break-words">{correction.reason}</p>
              <p className="mt-1">{locale === "zh" ? "请核对原有记录和照片，如需签名请重新签署。" : "Check the saved answers and photos. Collect any required signature again."}</p>
              <Link className="inline-flex min-h-11 items-center font-semibold underline" href={visitHref + "/records/" + encodeURIComponent(correction.original)}>
                {locale === "zh" ? "查看原件" : "View original"}
              </Link>
            </aside>}
            {contextLoading && <p role="status" className="mt-3 text-xs text-slate-500">{locale === "zh" ? "正在读取上门信息…" : "Loading visit context…"}</p>}
            {contextFailed && <div role="status" className="mt-3 text-sm text-slate-600">
              {locale === "zh" ? "暂时无法读取上门信息。" : "Visit context could not be loaded."}
              <button type="button" onClick={() => void loadContext(workItem!.subject_id!)} className="ml-1 inline-flex min-h-11 items-center px-2 font-medium text-indigo-700 underline">{t("mobile.retry")}</button>
            </div>}
          </FieldRecordContext>
        )}
        {state === "loading" && (
          <div className="flex flex-col items-center justify-center py-20">
            <Loader2 size={28} className="animate-spin text-slate-400" />
            <p className="mt-3 text-xs text-slate-400">{t("mobile.formLoading")}</p>
          </div>
        )}

        {state === "error" && (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-20">
            <AlertCircle size={28} className="text-red-400" />
            <p className="text-center text-sm text-red-600">
              {errorMessage ?? t("mobile.formLoadFailed")}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => void load()}
                className="flex min-h-[44px] items-center rounded-lg border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 active:bg-slate-100"
              >
                {t("mobile.formRetry")}
              </button>
              <button
                onClick={() =>
                  router.push(`/m/w/${workspaceId}/work/${workItemId}`)
                }
                className="flex min-h-[44px] items-center rounded-lg border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 active:bg-slate-100"
              >
                {t("mobile.formBackToWorkItem")}
              </button>
            </div>
          </div>
        )}

        {state === "delivery-pending" && workItem && (
          <section className="mx-auto max-w-sm space-y-4 px-5 py-12" aria-live="polite">
            <h2 className="text-lg font-semibold">{locale === "zh" ? "现场记录已保存" : "Field record saved"}</h2>
            <p className="text-sm text-slate-600">{locale === "zh" ? "请完成交付任务，已填写的内容会保留。" : "Finish the delivery task. Your submitted record is saved."}</p>
            {errorMessage && <p role="alert" className="text-sm text-red-700">{errorMessage}</p>}
            <button disabled={finishing} className="min-h-11 rounded-lg bg-indigo-700 px-4 text-sm font-semibold text-white disabled:opacity-50" onClick={async () => {
              const run = loadRun.current;
              setFinishing(true);
              try {
                const {data: item} = await apiFetch<{data: WorkItemDetail}>(`/api/workspaces/${workspaceId}/my-work/${workItemId}`, {cache: "no-store"});
                if (run !== loadRun.current) return;
                if (item.id !== workItem.id || item.workspace_id !== workItem.workspace_id
                  || item.subject_id !== workItem.subject_id || item.form_binding_id !== workItem.form_binding_id) {
                  throw new Error(t("mobile.formLoadFailed"));
                }
                await finishTask(item, submittedRecordId);
              } catch (error) {
                if (run !== loadRun.current) return;
                setFinishing(false);
                setErrorMessage(error instanceof Error ? error.message : t("mobile.errorOccurred"));
              }
            }}>{locale === "zh" ? "完成交付任务" : "Finish delivery task"}</button>
            {isVisitForm && submittedRecordId && <Link className="flex min-h-11 items-center text-sm font-semibold text-indigo-700 underline" href={`${visitHref}/records/${encodeURIComponent(submittedRecordId)}`}>
              {locale === "zh" ? "查看已提交记录" : "View submitted record"}
            </Link>}
          </section>
        )}

        {state === "success" && (
          <div className="flex flex-col items-center justify-center gap-4 px-6 py-20">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-green-100">
              <CheckCircle2 size={40} className="text-green-600" />
            </div>
            <div className="text-center">
              <h2 className="text-lg font-bold text-slate-900">
                {t("mobile.formSubmitted")}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {t("mobile.formSubmittedHelp")}
              </p>
            </div>
            <button
              onClick={() => {
                if (
                  workItem?.subject_type === "service_visit" &&
                  workItem.subject_id
                ) {
                  router.push(
                    `/m/w/${workspaceId}/visits/${workItem.subject_id}`
                  );
                  return;
                }
                router.push(`/m/w/${workspaceId}`);
              }}
              className="flex min-h-[48px] w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 active:bg-indigo-700"
            >
              <FileText size={16} />
              {workItem?.subject_type === "service_visit"
                ? t("mobile.backToVisit")
                : t("mobile.backToMyWork")}
            </button>
          </div>
        )}

        {state === "ready" && devicePrompt && deviceDraft && (
          <section className="mx-auto max-w-md space-y-4 px-6 py-12">
            <h2 className="text-lg font-bold">{locale === "zh" ? "恢复此设备上的输入？" : "Recover entries from this device?"}</h2>
            <p className="text-sm text-slate-600">
              {locale === "zh" ? "这些输入尚未确认提交。" : "These entries are not a confirmed submission."}{" "}
              {new Date(devicePrompt.updatedAt).toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}
            </p>
            <p className="text-sm text-slate-600">{locale === "zh" ? "恢复后请检查内容，再手动保存草稿或提交。设备副本最长保留 24 小时，可随时关闭。" : "Review recovered entries before saving a draft or submitting. Device copies expire after 24 hours and can be turned off."}</p>
            {devicePrompt.snapshot.incompleteEvidence > 0 && <p className="text-sm text-amber-800">{locale === "zh" ? "未完成上传的照片无法恢复，请重新选择并上传。" : "Unfinished photo uploads cannot be recovered. Select and upload them again."}</p>}
            {devicePrompt.snapshot.signatureOmitted && <p className="text-sm text-amber-800">{locale === "zh" ? "签名确认没有保存在设备上，请重新填写。" : "Signature acknowledgements were not kept on this device. Enter them again."}</p>}
            <button type="button" className="min-h-11 w-full rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white" onClick={() => {
              if (hasDeviceDraftIdentityChanged(deviceDraft.lease)) { void load(); return; }
              setInitialAnswers(devicePrompt.snapshot.answers);
              setDeviceRecovered(devicePrompt.snapshot);
              setDraftPrompt(null);
              setDevicePrompt(null);
            }}>{locale === "zh" ? "恢复设备输入" : "Recover device entries"}</button>
            <button type="button" className="min-h-11 w-full rounded-xl border border-slate-200 px-4 py-3 font-semibold" onClick={() => {
              discardDeviceDraft(deviceDraft.scope, deviceDraft.lease);
              setDevicePrompt(null);
            }}>{locale === "zh" ? "清除设备副本并继续" : "Discard device copy and continue"}</button>
          </section>
        )}

        {state === "ready" && deviceNotice && <p role="status" className="mx-4 mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {deviceNotice === "stale"
            ? (locale === "zh" ? "设备副本已过期，或任务及表单已更改。请使用当前表单。" : "The device copy expired, or the task or form changed. Use the current form.")
            : (locale === "zh" ? "此浏览器无法保留设备副本。请保持页面打开，并在线保存草稿。" : "Device recovery is unavailable in this browser. Keep this page open and save a draft online.")}
        </p>}

        {state === "ready" && schema && draftPrompt && !devicePrompt && (
          <div className="flex flex-col items-center justify-center gap-5 px-6 py-16">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-indigo-100">
              <Clock size={32} className="text-indigo-600" />
            </div>
            <div className="text-center">
              <h2 className="text-base font-bold text-slate-900">
                {t("form.continueDraft")}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                {t("form.continueDraftDesc", {
                  time: draftPrompt.updatedAt
                    ? new Date(draftPrompt.updatedAt).toLocaleString(
                        locale === "zh" ? "zh-CN" : "en-US"
                      )
                    : "",
                })}
              </p>
            </div>
            <div className="flex w-full max-w-xs flex-col gap-2">
              <button
                onClick={handleContinueDraft}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 active:bg-indigo-700"
              >
                {t("workspace.workflow.confirm")}
              </button>
              {!correction && <button
                onClick={handleStartFresh}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-slate-200 px-6 text-sm font-semibold text-slate-700 active:bg-slate-100"
              >
                {t("form.startFresh")}
              </button>}
            </div>
          </div>
        )}

        {(state === "ready" || state === "submitting") && schema && !draftPrompt && !devicePrompt && (
          <div inert={state === "submitting"}>
          <MobileFormRenderer
            key={`${workspaceId}:${workItemId}:${deviceDraft?.lease.epoch ?? "server"}`}
            schema={schema}
            initialAnswers={initialAnswers}
            onSubmit={(answers) => void handleSubmit(answers)}
            submitting={state === "submitting"}
            workspaceId={workspaceId}
            draftContext={draftContext}
            onSaveDraft={handleSaveDraft}
            deviceDraft={deviceDraft}
            deviceDraftInitiallyEnabled={Boolean(deviceRecovered)}
            deviceDraftRecoveryWarning={deviceRecovered ?? undefined}
            presentation={isVisitForm ? "field-record" : "default"}
          />
          </div>
        )}

        {state === "submitting" && schema && (
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/20">
              {recovery === "conflict" ? (
                <section role="alert" className="mx-5 max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                  <p>{locale === "zh" ? "检测到另一份提交。当前输入尚未确认，请先核对上门记录。" : "A different submission exists. Your entries are unconfirmed. Compare the Visit record before continuing."}</p>
                  <Link className="mt-3 flex min-h-11 items-center text-indigo-700 underline" target="_blank" rel="noopener" href={visitHref}>{t("mobile.backToVisit")}</Link>
                </section>
              ) : recovery ? (
                <section role="alert" className="mx-5 max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                  <p className="text-sm font-semibold text-slate-700">{recovery === "check"
                    ? (locale === "zh" ? "提交结果尚未确认，请联网后重新检查。" : "Submission unconfirmed. Reconnect and check the status.")
                    : (locale === "zh" ? "未查到已提交的记录。可用相同内容重试。" : "No submission found. Retry with the same answers.")}</p>
                  <button autoFocus type="button" className="mt-4 min-h-11 rounded-xl bg-indigo-700 px-4 text-white" onClick={() => {
                    if (recovery === "check") void reconcileVisit();
                    else if (uncertain.current) void handleSubmit(uncertain.current);
                  }}>{recovery === "check" ? (locale === "zh" ? "重新检查提交状态" : "Check submission status") : t("mobile.retry")}</button>
                </section>
              ) : <div className="flex flex-col items-center gap-3 rounded-2xl bg-white px-8 py-6 shadow-xl">
                <Loader2 size={28} className="animate-spin text-indigo-600" />
                <p className="text-sm font-semibold text-slate-700">
                  {locale === "zh" ? "正在提交表单…" : "Submitting form…"}
                </p>
              </div>}
            </div>
        )}
      </div>
    </>
  );
  return isVisitForm
    ? <MobileFieldRecordFrame backHref={visitHref}>{content}</MobileFieldRecordFrame>
    : <div className="flex min-h-[100dvh] flex-col">{content}</div>;
}
