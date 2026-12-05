"use client";

// ── Mobile Form Submission Page (v0.5.1) ──
//
// Per v0.5.1 Mobile Field-Work Spec §4.2 & §5.5:
// Fetches the work item, resolves its form binding to a form definition,
// renders the MobileFormRenderer, and on submit creates an immutable form
// submission then completes the work item.

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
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
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import { useI18n } from "@/i18n/locale-provider";
import { apiFetch, apiPost } from "@/lib/api-fetch";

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

interface EvidenceEntryLike {
  id: string;
  status: string;
  file?: File;
  previewUrl: string;
}

interface ChecklistItemAnswerLike {
  result: "pass" | "fail" | "na" | null;
  notes: string;
}

interface SignatureAnswerLike {
  signerLabel: string;
  acknowledged: boolean;
  timestamp: string;
}

type PageState = "loading" | "ready" | "submitting" | "delivery-pending" | "success" | "error";

// ── Answer transformation ──
//
// Converts the MobileFormRenderer's internal answer format into the structure
// expected by the backend submitForm / validateAnswers conventions:
//  - Field blocks:   answers[field_key ?? block.id] = typed value
//  - Checklist blocks: answers[block.id] = { [itemId]: "pass"|"fail"|"na" }
//  - Evidence blocks:  answers[block.id] = { attachments: string[] }
//  - Signature blocks: answers[block.id] = { acknowledged, signedBy, timestamp }

function transformAnswers(
  blocks: FormBlock[],
  raw: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const block of blocks) {
    switch (block.block_type) {
      case "field": {
        const key = block.field_key ?? block.id;
        out[key] = raw[key];
        break;
      }

      case "checklist": {
        const blockAnswers = raw[block.id] as
          | Record<string, ChecklistItemAnswerLike>
          | undefined;
        if (blockAnswers) {
          const simplified: Record<string, string> = {};
          for (const [itemId, val] of Object.entries(blockAnswers)) {
            if (val?.result) {
              simplified[itemId] = val.result;
            }
          }
          out[block.id] = simplified;
        }
        break;
      }

      case "evidence": {
        const entries = raw[block.id] as EvidenceEntryLike[] | undefined;
        if (entries && entries.length > 0) {
          out[block.id] = {
            attachments: [...new Set(entries.filter((entry) => entry.status === "uploaded").map((entry) => entry.id))],
          };
        }
        break;
      }

      case "signature": {
        const sig = raw[block.id] as SignatureAnswerLike | undefined;
        if (sig) {
          out[block.id] = {
            acknowledged: sig.acknowledged,
            signedBy: sig.signerLabel,
            timestamp: sig.timestamp,
          };
        }
        break;
      }

      case "header":
      default:
        break;
    }
  }

  return out;
}

// ── Draft answer recovery ──
//
// Reverse of `transformAnswers`: converts a draft submission's backend-stored
// answers back into the MobileFormRenderer's internal answer format so a
// recovered draft can pre-fill the form.
//  - Field blocks:      answers[field_key ?? block.id] = typed value
//  - Checklist blocks:  answers[block.id] = { [itemId]: { result, notes } }
//  - Evidence blocks:   answers[block.id] = EvidenceEntry[] (no File object —
//                       only the attachment id is recovered; previews are not
//                       available for restored entries)
//  - Signature blocks:  answers[block.id] = { signerLabel, acknowledged, timestamp }
function restoreDraftAnswers(
  blocks: FormBlock[],
  backend: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const block of blocks) {
    switch (block.block_type) {
      case "field": {
        const key = block.field_key ?? block.id;
        if (backend[key] !== undefined) {
          out[key] = backend[key];
        }
        break;
      }

      case "checklist": {
        const simplified = backend[block.id] as
          | Record<string, string>
          | undefined;
        if (simplified) {
          const restored: Record<string, ChecklistItemAnswerLike> = {};
          for (const [itemId, result] of Object.entries(simplified)) {
            restored[itemId] = {
              result: (result as "pass" | "fail" | "na") ?? null,
              notes: "",
            };
          }
          out[block.id] = restored;
        }
        break;
      }

      case "evidence": {
        const ev = backend[block.id] as
          | { attachments?: string[] }
          | undefined;
        if (ev?.attachments && ev.attachments.length > 0) {
          out[block.id] = ev.attachments.map((id, idx) => ({
            localId: `rec-${idx}-${id}`,
            // The entry id becomes the real attachment id so that on submit
            // the evidence block stores attachment ids.
            id,
            attachmentId: id,
            status: "uploaded" as const,
            progress: 100,
            previewUrl: "",
          }));
        }
        break;
      }

      case "signature": {
        const sig = backend[block.id] as
          | { acknowledged?: boolean; signedBy?: string; timestamp?: string }
          | undefined;
        if (sig) {
          out[block.id] = {
            signerLabel: sig.signedBy ?? "",
            acknowledged: sig.acknowledged ?? false,
            timestamp: sig.timestamp ?? "",
          };
        }
        break;
      }

      case "header":
      default:
        break;
    }
  }

  return out;
}

// ── Page (Suspense wrapper) ──

export default function MobileFormPageWrapper() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-slate-400" />
        </div>
      }
    >
      <MobileFormPage />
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
  const [toast, setToast] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  // Draft recovery (v0.5.1 Spec §5.4): if a draft submission exists for this
  // work item, we prompt the user before rendering the form. `initialAnswers`
  // is set only when the user chooses to continue from the draft.
  const [draftPrompt, setDraftPrompt] = useState<{
    id: string;
    answers: Record<string, unknown>;
    updatedAt: string;
  } | null>(null);
  const draftId = useRef<string | null>(null);
  const savingDraft = useRef<Promise<boolean> | null>(null);
  const submitting = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const [initialAnswers, setInitialAnswers] = useState<
    Record<string, unknown> | undefined
  >(undefined);

  const showToast = useCallback(
    (type: "success" | "error", message: string) => {
      setToast({ type, message });
      window.setTimeout(() => setToast(null), 3000);
    },
    []
  );

  // ── Load work item + form definition ──

  const load = useCallback(async () => {
    try {
      setState("loading");
      setErrorMessage(null);

      // 1. Fetch the work item
      const wiJson = await apiFetch<{
        success: boolean;
        error?: { message: string };
        data: WorkItemDetail;
      }>(
        `/api/workspaces/${workspaceId}/my-work/${workItemId}`,
        { cache: "no-store" }
      );
      if (!wiJson.success) {
        throw new Error(
          wiJson.error?.message ?? "Failed to load work item"
        );
      }
      const item = wiJson.data as WorkItemDetail;
      setWorkItem(item);

      // Visits submit against the version pinned by Plan & dispatch, not a
      // later edited active form. Other work items keep the standard active
      // definition behaviour.
      setFormVersionId(null);
      let resolvedFormKey: string | null = null;
      let resolvedFormVersionId: string | null = null;
      let visitDraftId: string | null = null;
      if (item.instance_id.startsWith("visit_execution:") && item.subject_type === "service_visit" && item.subject_id) {
        const executionJson = await apiFetch<{
          success: boolean;
          data?: { requirements?: Array<{ id: string; form_version_id: string; form_key: string; submission_id?: string; submission_status?: string }> };
        }>(
          `/api/workspaces/${workspaceId}/service-visits/${item.subject_id}/execution`,
          { cache: "no-store" }
        );
        const requirement = executionJson.data?.requirements?.find((entry) => entry.id === item.step_id);
        if (!requirement?.form_version_id) {
          throw new Error("The dispatched form snapshot is unavailable. Refresh the visit or contact dispatch.");
        }
        if (requirement.submission_id && ["submitted", "accepted"].includes(requirement.submission_status ?? "")) {
          setState(item.status === "completed" ? "success" : "delivery-pending");
          return;
        }
        if (requirement.submission_status === "draft") visitDraftId = requirement.submission_id ?? null;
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
      if (!defJson.success) {
        throw new Error("Failed to load form definition schema");
      }

      const definition = defJson.data.definition as FormDefinitionMeta;
      const formSchema = defJson.data.schema as FormSchemaData;

      setFormDefId(definition.id);
      setFormName(definition.name ?? formKey);
      setSchema(formSchema);

      // 4. Check for an existing draft submission for this work item
      //    (v0.5.1 Spec §5.4: "Online form drafts SHOULD persist server-side").
      //    If one exists, surface a "Continue from draft?" prompt before
      //    rendering the form. This is best-effort: a failure here never blocks
      //    the form from rendering.
      setDraftPrompt(null);
      draftId.current = null;
      setInitialAnswers(undefined);
      try {
        let draft: Record<string, unknown> | undefined;
        if (resolvedFormVersionId && visitDraftId) {
          const response = await apiFetch<{data: Record<string, unknown>}>(
            `/api/workspaces/${workspaceId}/forms/submissions/${encodeURIComponent(visitDraftId)}`, {cache: "no-store"},
          );
          if (response.data.status === "draft") draft = response.data;
        } else if (!resolvedFormVersionId) {
          const response = await apiFetch<{data: Array<Record<string, unknown>>}>(
            `/api/workspaces/${workspaceId}/forms/submissions?workItemId=${encodeURIComponent(workItemId)}&status=draft`,
            {cache: "no-store"},
          );
          draft = response.data[0];
        }
        if (draft) {
          const recoveredId = draft.id as string;
          draftId.current = recoveredId;
          const raw = draft.answers_json as string | undefined;
          let parsed: Record<string, unknown> = {};
          if (raw) {
            try {
              parsed = JSON.parse(raw) as Record<string, unknown>;
            } catch {
              parsed = {};
            }
          }
          if (Object.keys(parsed).length > 0) {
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
        // Draft recovery is best-effort; never block form rendering on it.
      }

      setState("ready");
    } catch (e) {
      setErrorMessage(
        e instanceof Error ? e.message : "An unexpected error occurred"
      );
      setState("error");
    }
  }, [workspaceId, workItemId]);

  useEffect(() => {
    void load();
  }, [load]);

  // ── Submit handler ──

  const finishTask = useCallback(async (item: WorkItemDetail) => {
    setFinishing(true);
    setErrorMessage(null);
    try {
      if (item.status !== "completed") {
        await apiPost(`/api/workspaces/${workspaceId}/work-items/${item.id}/complete`, {
          expectedVersion: item.version,
        });
      }
      notifyWorkspaceDataChanged();
      setState("success");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("mobile.errorOccurred"));
      setState("delivery-pending");
    } finally {
      setFinishing(false);
    }
  }, [workspaceId, t]);

  const handleSubmit = useCallback(async (rawAnswers: Record<string, unknown>) => {
    if (!workItem || !formDefId || !schema || submitting.current) return;
    submitting.current = true;
    setState("submitting");
    try {
      // An in-flight autosave may have just created the draft we must promote.
      await savingDraft.current;
      await apiPost(`/api/workspaces/${workspaceId}/forms/submissions`, {
        formDefinitionId: formDefId,
        subjectType: workItem.subject_type ?? undefined,
        subjectId: workItem.subject_id ?? undefined,
        workItemId: workItem.id,
        bindingId: workItem.form_binding_id ?? undefined,
        formVersionId: formVersionId ?? undefined,
        answers: transformAnswers(schema.blocks, rawAnswers),
        draftSubmissionId: draftId.current ?? undefined,
      }, formVersionId ? {
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "Idempotency-Key": `visit-form:${workItem.id}:${draftId.current ?? "initial"}`,
        },
      } : undefined);
      await finishTask(workItem);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : t("mobile.errorOccurred"));
      setState("ready");
    } finally {
      submitting.current = false;
    }
  }, [workItem, formDefId, formVersionId, schema, workspaceId, showToast, finishTask, t]);

  const handleSaveDraft = useCallback(async (rawAnswers: Record<string, unknown>): Promise<boolean> => {
    if (!workItem || !formDefId || !schema || submitting.current) return false;
    if (savingDraft.current) await savingDraft.current;
    if (submitting.current) return false;
    const operation = apiPost<{data: {submissionId: string}}>(
      `/api/workspaces/${workspaceId}/commands/form_submission.save_draft`, {
        formDefinitionId: formDefId,
        subjectType: workItem.subject_type ?? undefined,
        subjectId: workItem.subject_id ?? undefined,
        workItemId: workItem.id,
        bindingId: workItem.form_binding_id ?? undefined,
        answers: transformAnswers(schema.blocks, rawAnswers),
      },
    ).then((response) => {
      draftId.current = response.data.submissionId;
      return true;
    }).catch(() => false);
    savingDraft.current = operation;
    try {
      return await operation;
    } finally {
      if (savingDraft.current === operation) savingDraft.current = null;
    }
  }, [workItem, formDefId, schema, workspaceId]);

  // ── Draft recovery handlers ──

  const handleContinueDraft = useCallback(() => {
    if (!draftPrompt || !schema) {
      setDraftPrompt(null);
      return;
    }
    const restored = restoreDraftAnswers(schema.blocks, draftPrompt.answers);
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

  return (
    <div className="flex min-h-[100dvh] flex-col">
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
      <header className="sticky top-0 z-10 border-b border-slate-100 bg-white/95 px-4 py-3 backdrop-blur-md">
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
      </header>

      {/* Body */}
      <div className="flex-1">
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
              try {
                const {data: item} = await apiFetch<{data: WorkItemDetail}>(`/api/workspaces/${workspaceId}/my-work/${workItemId}`, {cache: "no-store"});
                await finishTask(item);
              } catch (error) {
                setErrorMessage(error instanceof Error ? error.message : t("mobile.errorOccurred"));
              }
            }}>{locale === "zh" ? "完成交付任务" : "Finish delivery task"}</button>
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

        {state === "ready" && schema && draftPrompt && (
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
              <button
                onClick={handleStartFresh}
                className="flex min-h-[48px] w-full items-center justify-center rounded-xl border border-slate-200 px-6 text-sm font-semibold text-slate-700 active:bg-slate-100"
              >
                {t("form.startFresh")}
              </button>
            </div>
          </div>
        )}

        {(state === "ready" || state === "submitting") && schema && !draftPrompt && (
          <MobileFormRenderer
            schema={schema}
            initialAnswers={initialAnswers}
            onSubmit={(answers) => void handleSubmit(answers)}
            submitting={state === "submitting"}
            workspaceId={workspaceId}
            draftContext={
              workItem && formDefId
                ? {
                    formDefinitionId: formDefId,
                    bindingId: workItem.form_binding_id ?? undefined,
                    subjectType: workItem.subject_type ?? undefined,
                    subjectId: workItem.subject_id ?? undefined,
                    workItemId: workItem.id,
                  }
                : undefined
            }
            onSaveDraft={handleSaveDraft}
          />
        )}

        {state === "submitting" && schema && (
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/20">
              <div className="flex flex-col items-center gap-3 rounded-2xl bg-white px-8 py-6 shadow-xl">
                <Loader2 size={28} className="animate-spin text-indigo-600" />
                <p className="text-sm font-semibold text-slate-700">
                  {locale === "zh" ? "正在提交表单…" : "Submitting form…"}
                </p>
              </div>
            </div>
        )}
      </div>
    </div>
  );
}
