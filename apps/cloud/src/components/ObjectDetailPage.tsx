"use client";

import { useState, useMemo, useEffect } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  CreditCard,
  FileQuestion,
  FileText,
  Loader2,
  Minus,
  MoreHorizontal,
  PenLine,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  XCircle,
} from "lucide-react";
import useSWR from "swr";
import SchemaForm from "./SchemaForm";
import SchemaTable from "./SchemaTable";
import UserAvatar from "./UserAvatar";
import RecordWorkflowPanel from "./RecordWorkflowPanel";
import RecordTimelineSection, { isValidTimelineSubject } from "./RecordTimelineSection";
import { RecordLifecycleBar } from "./RecordLifecycleBar";
import type { FieldDefinition, RecordCommandOption } from "@runory/platform-core";
import { acknowledgedFormSigner, type FormBlock } from "@runory/contracts";
import {
  useFields,
  useViews,
  useRecord,
  useRecordCommands,
  useRecords,
  useRelations,
  useWorkspaceAccess,
  useWorkspaceChangeEvent,
  useRecordWorkflow,
  type WorkspaceRecord,
} from "@/lib/api-hooks";
import { canMutateDetail } from "@/lib/detail-actions";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import { useI18n } from "@/i18n/locale-provider";
import type { Locale } from "@/i18n/config";
import { objectKeyToRouteSegment } from "@/lib/dynamic-object";
import type { MessageKey } from "@/i18n/messages";
import { apiFetch, apiDelete, apiPost } from "@/lib/api-fetch";
import { formatMinorAmount, majorToMinor, minorToMajor, recordDisplayName, moneyFieldLabel } from "@/lib/money";
import { formatOperationalDate, readableOperationalLabel } from "@/lib/operational-display";
import { resolvePaymentPanelAccess } from "@/lib/payment-panel-access";
import { lifecycleStateLabel, statusBadgeClass, statusTone } from "@/lib/record-lifecycle";
import {
  commandLabel,
  commandPlacement,
  commandReasonPrompt,
  commandTone,
  type CommandTone,
} from "@/lib/record-commands";
import { resolveCommandIcon } from "@/lib/command-icons";
import { dispatchScheduleState, dispatchSuggestion, localDateTime, technicianForResource, type DispatchScheduleEntry } from "@/lib/dispatch-continuity";
import { LoadingState, ErrorState, EmptyState } from "@/components/states";
import { FieldDisplay } from "@/components/fields";
import { Card, CardContent, SectionHeader } from "@/components/layout";

const CustomerHandoffPanel = dynamic(() => import("./handoff/CustomerHandoffPanel"));

// Maps object keys to i18n label keys for backlink panel labels.
// Without this, backlink panels show the relation's child→parent label
// (e.g. "Related Company") instead of the correct parent→child label
// (e.g. "Related Deals").
const OBJECT_KEY_LABEL: Record<string, MessageKey> = {
  company: "workspace.nav.objectCompany",
  contact: "workspace.nav.objectContact",
  deal: "workspace.nav.objectDeal",
  task: "workspace.nav.objectTask",
  customer: "workspace.nav.objectCustomer",
  asset: "workspace.nav.objectAsset",
  "work-order": "workspace.nav.objectWorkOrder",
  work_order: "workspace.nav.objectWorkOrder",
  "service-site": "workspace.nav.objectServiceSite",
  service_site: "workspace.nav.objectServiceSite",
  technician: "workspace.nav.objectTechnician",
  "service-report": "workspace.nav.objectServiceReport",
  service_report: "workspace.nav.objectServiceReport",
  "service-visit": "workspace.nav.objectServiceVisit",
  service_visit: "workspace.nav.objectServiceVisit",
  campaign: "workspace.nav.objectCampaign",
  "landing-page": "workspace.nav.objectLandingPage",
  form: "workspace.nav.objectForm",
  submission: "workspace.nav.objectSubmission",
  ticket: "workspace.nav.objectTicket",
  conversation: "workspace.nav.objectConversation",
  knowledge: "workspace.nav.objectKnowledge",
  "product-service": "workspace.nav.objectProductService",
  product_service: "workspace.nav.objectProductService",
  "price-book": "workspace.nav.objectPriceBook",
  price_book: "workspace.nav.objectPriceBook",
  price_book_item: "workspace.nav.objectPriceBookItem",
  quote: "workspace.nav.objectQuote",
  quote_line: "workspace.nav.objectQuoteLine",
  "quote-approval": "workspace.nav.objectQuoteApproval",
  "entity-profile": "workspace.nav.objectEntityProfile",
  "citation-source": "workspace.nav.objectCitationSource",
  "answer-block": "workspace.nav.objectAnswerBlock",
  "question-map": "workspace.nav.objectQuestionMap",
  "ai-visibility-check": "workspace.nav.objectAiVisibilityCheck",
  "return-request": "workspace.nav.objectReturnRequest",
  "repair-request": "workspace.nav.objectRepairRequest",
  warranty: "workspace.nav.objectWarranty",
  "maintenance-plan": "workspace.nav.objectMaintenancePlan",
  "customer-success": "workspace.nav.objectCustomerSuccess",
  "support-sla": "workspace.nav.objectSupportSla",
  consent: "workspace.nav.objectConsent",
  invoice: "workspace.nav.objectInvoice",
};

function getObjectLabel(objectKey: string, t: (key: MessageKey) => string): string {
  const key = OBJECT_KEY_LABEL[objectKey];
  return key ? t(key) : objectKey;
}

function formatMetaDate(value: string | number | boolean | null | undefined, locale: Locale): string {
  if (value === null || value === undefined || value === "") return "—";
  try {
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(value);
  }
}

export interface ParentLinkConfig {
  /** Field on this record that holds the parent record's id */
  foreignKey: string;
  /** Object key of the parent (e.g. "company") */
  parentObjectKey: string;
  /** Section label, e.g. "Related companies" */
  label: string;
  /** Field on the parent record to display as link text */
  titleField?: string;
  /** Route base for the link, e.g. "/w/{workspaceId}/companies" */
  routeBase: string;
}

export interface RelatedRecordsConfig {
  /** Object key to fetch (e.g. "contact") */
  objectKey: string;
  /** Field on the related record that points back to this record's id */
  foreignKey: string;
  /** Section heading, e.g. "Related contacts" */
  label: string;
  /** Field to display as the link text */
  titleField?: string;
  /** Route base for links, e.g. "/w/{workspaceId}/contacts" — workspaceId will be substituted */
  routeBase: string;
  /** Optional secondary fields to show after the title */
  secondaryFields?: string[];
  composition?: {
    columns: Array<{ field: string; label?: string }>;
    allowCreate: boolean;
  };
  backlinkPresentation?: {
    mode: "compact" | "summary" | "hidden";
    columns?: Array<{ field: string; label?: string }>;
    limit: number;
  };
}

const DISPLAY_FIELD_CANDIDATES = [
  "name",
  "title",
  "subject",
  "summary",
  "number",
  "code",
  "email",
  "label",
];

// Browser-safe presentation metadata. The platform-core guard remains the
// authority that enforces these constraints on the server. Keep this aligned
// with packages/platform-core/src/governed-fields.ts so forms don't offer an
// edit that the command model must reject.
const GOVERNED_FIELD_KEYS: Record<string, string[]> = {
  quote: ["status", "aggregate_version", "subtotal", "discount_total", "tax_total", "grand_total", "approved_at", "accepted_at", "rejected_reason", "withdrawn_at", "snapshot_hash", "locked_at", "root_quote_id", "previous_version_id", "revision_number", "price_book_id", "currency"],
  work_order: ["status", "aggregate_version", "source_type", "source_id", "source_snapshot_hash", "owner_resource_id", "completed_at", "cancelled_at", "reopened_at", "completion_reason", "cancellation_reason", "reopen_reason"],
  service_visit: ["status", "aggregate_version", "assignment_id", "schedule_entry_id", "outcome", "actual_start", "actual_end"],
  invoice: ["invoice_number", "status", "work_order_id", "quote_id", "company_id", "contact_id", "currency", "total_minor", "amount_paid_minor", "balance_due_minor", "issued_at", "due_at", "paid_at", "voided_at", "source_snapshot_hash", "created_by", "aggregate_version"],
};

// How many state-specific commands keep their own header button before the rest
// spill into the overflow menu. Chosen so a full approval decision set (approve
// / decline / return) still reads as one row.
const MAX_INLINE_COMMANDS = 3;

// Work Order assignment/schedule scalar fields are retained only for legacy
// data compatibility. New FSM work is represented by Service Visit +
// Assignment + Schedule Entry, so showing empty legacy values beside the real
// Visit is actively misleading.
const CANONICAL_DETAIL_HIDDEN_FIELDS: Record<string, Set<string>> = {
  work_order: new Set(["assigned_to", "scheduled_start", "scheduled_end"]),
};

function getDisplayField(fields: FieldDefinition[], preferred?: string): string {
  if (preferred && fields.some((field) => field.fieldKey === preferred)) return preferred;
  return DISPLAY_FIELD_CANDIDATES.find((candidate) =>
    fields.some((field) => field.fieldKey === candidate)
  ) ?? "id";
}

export interface ObjectDetailPageProps {
  objectKey: string;
  viewKey: string;
  basePath: string;
  title: string;
  /** Singular noun shown in delete confirm, e.g. "company" */
  singularLabel?: string;
  backLabel?: string;
  /** Optional parent-record links (e.g. contact → company) */
  parentLinks?: ParentLinkConfig[];
  /** Optional related-records panels */
  related?: RelatedRecordsConfig[];
}

function ParentLinkPanel({
  workspaceId,
  record,
  config,
}: {
  workspaceId: string;
  record: WorkspaceRecord;
  config: ParentLinkConfig;
}) {
  const { t } = useI18n();
  const parentId = record[config.foreignKey] as string | undefined;
  const { data: parentDetail } = useFields(workspaceId, config.parentObjectKey);
  const { data: parentRecord, isLoading, error } = useSWR<WorkspaceRecord>(
    parentId ? `/api/workspaces/${workspaceId}/objects/${config.parentObjectKey}/records/${parentId}` : null
  );
  if (!parentId) return null;
  const displayField = getDisplayField(parentDetail?.fields ?? [], config.titleField);
  const routeBase = config.routeBase.replace("{workspaceId}", workspaceId);
  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      <p className="text-xs font-medium uppercase tracking-wider text-slate-500">{config.label}</p>
      <div className="mt-1 text-sm">
        {parentRecord && !error ? (
          <Link
            href={`${routeBase}/${parentId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-indigo-600 hover:text-indigo-800"
          >
            {readableOperationalLabel(parentRecord[displayField]) ?? recordDisplayName(parentRecord, config.label)}
          </Link>
        ) : (
          <span className="text-slate-400">{isLoading ? t("workspace.loading") : "—"}</span>
        )}
      </div>
    </div>
  );
}

function RelatedRecordsPanel({
  workspaceId,
  parentObjectKey,
  recordId,
  config,
  currency,
}: {
  workspaceId: string;
  parentObjectKey: string;
  recordId: string;
  config: RelatedRecordsConfig;
  currency?: string;
}) {
  const { t } = useI18n();
  const { data: relatedDetail } = useFields(workspaceId, config.objectKey);
  const { data: workspaceAccess } = useWorkspaceAccess(workspaceId);
  const compactLimit = config.backlinkPresentation?.mode === "compact"
    ? config.backlinkPresentation.limit
    : undefined;
  const { data: allRecords = [], isLoading: loadingRelated, error: relatedError } = useRecords(workspaceId, config.objectKey, {
    filters: { [config.foreignKey]: recordId },
    // Fetch one extra row so the panel can indicate that more results exist
    // without loading an unbounded transactional collection.
    limit: compactLimit ? compactLimit + 1 : undefined,
  });
  const hasMore = compactLimit !== undefined && allRecords.length > compactLimit;
  const readableRecords = relatedError ? [] : allRecords;
  const filtered = compactLimit ? readableRecords.slice(0, compactLimit) : readableRecords;
  if (filtered.length === 0 && !config.composition && !loadingRelated && !relatedError) return null;

  const routeBase = config.routeBase.replace("{workspaceId}", workspaceId);
  const displayField = getDisplayField(relatedDetail?.fields ?? [], config.titleField);
  const permissions = new Set(workspaceAccess?.accessSummary?.permissions ?? []);
  const createPermission = config.objectKey === "quote_line" ? "quote.edit_draft" : `${config.objectKey}.create`;
  const canCreate = workspaceAccess?.workspaceRole === "admin"
    || permissions.has("*")
    || permissions.has(createPermission);

  if (config.composition) {
    const returnTo = `/w/${workspaceId}/${objectKeyToRouteSegment(parentObjectKey)}/${recordId}`;
    const createHref = `${routeBase}/new?parentField=${encodeURIComponent(config.foreignKey)}&parentId=${encodeURIComponent(recordId)}&returnTo=${encodeURIComponent(returnTo)}`;
    return (
      <section className="app-card overflow-hidden p-0">
        <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{config.label}</h3>
            <p className="mt-1 text-xs text-slate-500">{t("workspace.recordCount", { count: filtered.length })}</p>
          </div>
          {config.composition.allowCreate && canCreate && (
            <Link href={createHref} className="app-button-secondary self-start">
              <Plus size={15} />{t("workspace.addRecord")}
            </Link>
          )}
        </div>
        <SchemaTable
          fields={relatedDetail?.fields ?? []}
          viewConfig={{ columns: config.composition.columns }}
          records={filtered}
          workspaceId={workspaceId}
          objectKey={config.objectKey}
          basePath={routeBase}
          embedded
          currency={currency}
          loading={loadingRelated}
          error={Boolean(relatedError)}
        />
      </section>
    );
  }

  if (config.backlinkPresentation?.mode === "compact") {
    const viewAllHref = `${routeBase}?filter.${encodeURIComponent(config.foreignKey)}=${encodeURIComponent(recordId)}`;
    return (
      <section className="app-card overflow-hidden p-0">
        <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{config.label}</h3>
            <p className="mt-1 text-xs text-slate-500">
              {t("workspace.recordCount", { count: hasMore ? `${filtered.length}+` : filtered.length })}
            </p>
          </div>
          {hasMore && (
            <Link href={viewAllHref} className="text-sm font-semibold text-indigo-600 hover:text-indigo-800">
              {t("widget.viewAll")} →
            </Link>
          )}
        </div>
        <SchemaTable
          fields={relatedDetail?.fields ?? []}
          viewConfig={{ columns: config.backlinkPresentation.columns ?? [] }}
          records={filtered}
          workspaceId={workspaceId}
          objectKey={config.objectKey}
          basePath={routeBase}
          embedded
          currency={currency}
          loading={loadingRelated}
          error={Boolean(relatedError)}
        />
      </section>
    );
  }

  return (
    <div className="app-card p-5 sm:p-6">
      <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
        {config.label} ({filtered.length})
      </p>
      {loadingRelated && <p className="mt-3 text-sm text-slate-500">{t("workspace.loading")}</p>}
      {relatedError && <p role="alert" className="mt-3 text-sm text-red-600">{t("workspace.loadFailed")}</p>}
      <ul className="mt-2 space-y-1">
        {filtered.map((r) => (
          <li key={String(r.id)}>
            <Link
              href={`${routeBase}/${r.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium text-indigo-600 hover:text-indigo-800"
            >
              {readableOperationalLabel(r[displayField]) ?? recordDisplayName(r, config.label)}
            </Link>
            {config.secondaryFields?.map((sf) =>
              r[sf] ? (
                <span key={sf} className="ml-2 text-xs text-slate-500">
                  {String(r[sf])}
                </span>
              ) : null
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface VisitRequirement {
  id: string;
  label: string;
  form_name: string;
  form_key: string;
  form_version_id: string;
  requirement_policy: string;
  work_item_id: string | null;
  work_item_status: string | null;
  submission_id: string | null;
  submission_status: string | null;
  submission_revision: number | null;
  submitted_at: string | null;
  assigned_to_me?: boolean;
  returned_submission_id?: string | null;
  return_reason?: string | null;
  post_submission_policy: "editable_after_submission" | "reason_required" | "approval_required";
}

interface FormDefinitionDetail {
  definition: {
    id: string;
    name: string;
    version_number: number;
  };
  schema: { blocks: FormBlock[] };
}

interface FormSubmissionDetail {
  id: string;
  status: string;
  answers_json: string;
  submitted_at: string | null;
  accepted_at: string | null;
}

interface WorkOrderDeliverableRequirement {
  id: string;
  label: string;
  policy: string;
  formKey: string | null;
  formName: string | null;
  workItemId: string | null;
  workItemStatus: string | null;
  submissionId: string | null;
  submissionStatus: string | null;
  submissionRevision: number | null;
}

function requirementStatusLabel(
  workItemStatus: string | null,
  submissionStatus: string | null
): { label: string; className: string; complete: boolean } {
  if (submissionStatus === "draft") {
    return { label: "Revision draft", className: "bg-amber-50 text-amber-700", complete: false };
  }
  if (submissionStatus === "returned") {
    return { label: "Returned", className: "bg-rose-50 text-rose-700", complete: false };
  }
  if (submissionStatus === "accepted") {
    return { label: "Accepted", className: "bg-emerald-50 text-emerald-700", complete: workItemStatus === "completed" };
  }
  if (submissionStatus === "submitted") {
    return { label: "Submitted", className: "bg-blue-50 text-blue-700", complete: workItemStatus === "completed" };
  }
  return { label: "Required", className: "bg-slate-100 text-slate-600", complete: false };
}

function parseSubmissionAnswers(value: string | null | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function humanizeFormValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Not provided";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") {
    return String(value).replaceAll("_", " ");
  }
  return "Captured";
}

function checklistResult(value: unknown): { result: string | null; notes: string | null } {
  if (typeof value === "string") return { result: value, notes: null };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { result: null, notes: null };
  }
  const answer = value as Record<string, unknown>;
  return {
    result: typeof answer.result === "string" ? answer.result : null,
    notes: typeof answer.notes === "string" && answer.notes.trim() ? answer.notes : null,
  };
}

function VisitFormBlockResult({
  block,
  answers,
}: {
  block: FormBlock;
  answers: Record<string, unknown>;
}) {
  if (block.block_type === "header") {
    return (
      <div className="border-b border-slate-200 pb-2 pt-2 first:pt-0">
        <h5 className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">
          {block.label}
        </h5>
      </div>
    );
  }

  if (block.block_type === "checklist") {
    const blockAnswer = answers[block.id];
    const itemAnswers = blockAnswer && typeof blockAnswer === "object" && !Array.isArray(blockAnswer)
      ? (blockAnswer as Record<string, unknown>)
      : {};
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h5 className="text-sm font-semibold text-slate-900">{block.label}</h5>
          <span className="text-xs font-medium text-slate-500">Checklist</span>
        </div>
        <ul className="divide-y divide-slate-100">
          {(block.items ?? []).map((item) => {
            const answer = checklistResult(itemAnswers[item.id]);
            const passed = answer.result === "pass";
            const failed = answer.result === "fail";
            const notApplicable = answer.result === "na";
            return (
              <li key={item.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                <span
                  className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full ${
                    passed
                      ? "bg-emerald-100 text-emerald-700"
                      : failed
                        ? "bg-rose-100 text-rose-700"
                        : notApplicable
                          ? "bg-slate-100 text-slate-500"
                          : "border border-slate-200 text-slate-400"
                  }`}
                >
                  {passed ? <Check size={14} /> : failed ? <XCircle size={14} /> : <Minus size={13} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-slate-800">{item.label}</span>
                  {answer.notes && <span className="mt-0.5 block text-xs text-slate-500">{answer.notes}</span>}
                </span>
                <span className={`text-xs font-semibold ${failed ? "text-rose-600" : passed ? "text-emerald-700" : "text-slate-500"}`}>
                  {passed ? "Pass" : failed ? "Fail" : notApplicable ? "N/A" : "Pending"}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  if (block.block_type === "evidence") {
    const value = answers[block.id];
    const attachments = value && typeof value === "object" && !Array.isArray(value)
      ? (value as { attachments?: unknown }).attachments
      : undefined;
    const count = Array.isArray(attachments) ? attachments.length : 0;
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
            <Camera size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-900">{block.label}</span>
            <span className="mt-0.5 block text-xs text-slate-500">
              {count > 0 ? `${count} file${count === 1 ? "" : "s"} captured` : "No evidence captured"}
              {block.required_count ? ` · ${block.required_count} required` : ""}
            </span>
          </span>
          {count > 0 && <CheckCircle2 size={18} className="text-emerald-600" />}
        </div>
      </div>
    );
  }

  if (block.block_type === "signature") {
    const value = answers[block.id];
    const signature = value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
    const signer = acknowledgedFormSigner(signature);
    const signedAt = typeof signature.timestamp === "string"
      ? signature.timestamp
      : typeof signature.signed_at === "string"
        ? signature.signed_at
        : null;
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
            <PenLine size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-900">{block.label}</span>
            {block.acknowledgment_text && (
              <span className="mt-1 block text-xs leading-5 text-slate-500">{block.acknowledgment_text}</span>
            )}
            <span className={`mt-2 block text-sm font-medium ${signer ? "text-slate-800" : "text-slate-400"}`}>
              {signer ? `Signed by ${signer}` : "Signature pending"}
            </span>
            {signer && signedAt && <span className="mt-0.5 block text-xs text-slate-500">{formatMetaDate(signedAt, "en")}</span>}
          </span>
          {signer && <CheckCircle2 size={18} className="mt-0.5 text-emerald-600" />}
        </div>
      </div>
    );
  }

  const answerKey = block.field_key ?? block.id;
  const value = answers[answerKey];
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {block.label}{block.required ? " *" : ""}
      </dt>
      <dd className={`mt-1.5 whitespace-pre-wrap text-sm leading-6 ${value === null || value === undefined || value === "" ? "text-slate-400" : "text-slate-800"}`}>
        {humanizeFormValue(value)}
      </dd>
    </div>
  );
}

function VisitRecordReview({ url, refresh }: { url: string; refresh: () => Promise<unknown> }) {
  const [action, setAction] = useState<"accept" | "return" | null>(null);
  const [reason, setReason] = useState("");
  const [attempt, setAttempt] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const decide = async () => {
    if (!action || pending || (action === "return" && !reason.trim())) return;
    setPending(true);
    setError("");
    try {
      const result = await apiPost<{
        success: boolean; data?: { newSubmissionId?: string; accepted?: boolean };
      }>(url, { action, returnReason: action === "return" ? reason.trim() : undefined }, {
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", "Idempotency-Key": attempt },
      });
      if (!result.success || !(action === "accept" ? result.data?.accepted : result.data?.newSubmissionId)) {
        throw new Error("The review could not be verified. Retry or refresh before continuing.");
      }
      await refresh();
      notifyWorkspaceDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to confirm review. Retry to check this decision.");
    } finally {
      setPending(false);
    }
  };
  if (!action) return (
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      <button type="button" className="app-button-secondary" onClick={() => {
        setAction("return"); setAttempt(crypto.randomUUID());
      }}>Return for correction</button>
      <button type="button" className="app-button-primary" onClick={() => {
        setAction("accept"); setAttempt(crypto.randomUUID());
      }}>Accept</button>
    </div>
  );
  return (
    <fieldset disabled={pending} className="mt-4 min-w-0 rounded-xl border border-slate-200 p-4 text-sm">
      {action === "return" ? (
        <label className="block font-semibold">
          What needs correcting?
          <textarea required value={reason} className="app-input mt-2 min-h-20" onChange={(event) => {
            setReason(event.target.value); setAttempt(crypto.randomUUID()); setError("");
          }} />
          <span className="mt-1 block text-xs font-normal text-slate-600">The technician will see this reason. The original remains on file and any signature must be collected again.</span>
        </label>
      ) : <p>Accept this field record? The visit and customer report are handled separately.</p>}
      {error && <p role="alert" className="mt-2 text-rose-700">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" className="app-button-secondary" onClick={() => {
          setAction(null); setReason(""); setError("");
        }}>Cancel</button>
        <button type="button" className="app-button-primary" disabled={pending || (action === "return" && !reason.trim())}
          onClick={() => void decide()}>
          {pending ? "Saving…" : action === "return" ? "Confirm return" : "Confirm acceptance"}
        </button>
      </div>
    </fieldset>
  );
}

function VisitRequirementDetails({
  workspaceId,
  requirement, canReview, canSubmit, canEdit, refresh,
}: {
  workspaceId: string;
  requirement: VisitRequirement;
  canReview: boolean;
  canSubmit: boolean;
  canEdit: boolean;
  refresh: () => Promise<unknown>;
}) {
  const definitionUrl = requirement.form_key && requirement.form_version_id
    ? `/api/workspaces/${workspaceId}/forms/definitions/${encodeURIComponent(requirement.form_key)}?versionId=${encodeURIComponent(requirement.form_version_id)}`
    : null;
  const { data: form, isLoading: formLoading, error: formError } = useSWR<FormDefinitionDetail>(definitionUrl);
  const submissionUrl = requirement.submission_id
    ? `/api/workspaces/${workspaceId}/forms/submissions/${requirement.submission_id}`
    : null;
  const { data: submission, isLoading: submissionLoading, error: submissionError } = useSWR<FormSubmissionDetail>(submissionUrl);
  const answers = useMemo(() => parseSubmissionAnswers(submission?.answers_json), [submission?.answers_json]);
  const status = requirementStatusLabel(requirement.work_item_status, requirement.submission_status);
  const router = useRouter();
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [revisionReason, setRevisionReason] = useState("");
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const [startingRevision, setStartingRevision] = useState(false);
  const canExecute = canSubmit && requirement.assigned_to_me && Boolean(requirement.work_item_id)
    && requirement.work_item_status !== "cancelled"
    && !status.complete
    && requirement.submission_status !== "submitted"
    && requirement.submission_status !== "accepted";
  const canRevise = canEdit && canSubmit && requirement.assigned_to_me && Boolean(requirement.submission_id && requirement.work_item_id)
    && (requirement.submission_status === "submitted" || requirement.submission_status === "accepted");

  const startRevision = async () => {
    if (!requirement.submission_id || !requirement.work_item_id) return;
    if (requirement.post_submission_policy === "reason_required" && !revisionReason.trim()) {
      setRevisionError("Enter a reason for this correction.");
      return;
    }
    try {
      setStartingRevision(true);
      setRevisionError(null);
      const response = await apiPost<{
        success: boolean;
        error?: { message?: string };
      }>(
        `/api/workspaces/${workspaceId}/forms/submissions/${requirement.submission_id}/revise`,
        { reason: revisionReason.trim() || undefined }
      );
      if (!response.success) throw new Error(response.error?.message ?? "Revision could not be started");
      router.push(`/m/w/${workspaceId}/work/${requirement.work_item_id}/form`);
    } catch (error) {
      setRevisionError(error instanceof Error ? error.message : "Revision could not be started");
    } finally {
      setStartingRevision(false);
    }
  };

  return (
    <li className="px-5 py-5 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${status.complete ? "bg-emerald-50 text-emerald-600" : "bg-indigo-50 text-indigo-600"}`}>
            {status.complete ? <CheckCircle2 size={18} /> : <ClipboardList size={17} />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-bold text-slate-900">{requirement.label}</span>
            <span className="mt-0.5 block text-xs text-slate-500">
              {requirement.form_name} · Version {form?.definition.version_number ?? "—"}
              {requirement.submission_revision ? ` · Revision ${requirement.submission_revision}` : ""}
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2 pl-12 sm:pl-0">
          <span className={`app-badge ${status.className}`}>{status.label}</span>
          {canExecute && requirement.work_item_id && (
            <Link
              href={`/m/w/${workspaceId}/work/${requirement.work_item_id}/form`}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
            >
              {submission ? "Continue" : "Start"} →
            </Link>
          )}
          {canRevise && (
            <button
              type="button"
              onClick={() => {
                if (requirement.post_submission_policy === "editable_after_submission") {
                  void startRevision();
                } else {
                  setRevisionOpen(true);
                }
              }}
              disabled={startingRevision}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
            >
              {startingRevision ? "Starting…" : "Edit submitted form"}
            </button>
          )}
        </div>
      </div>

      {requirement.return_reason && requirement.submission_status === "draft" && (
        <p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <strong>Returned for correction · </strong>{requirement.return_reason}
        </p>
      )}

      {revisionOpen && canRevise && (
        <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h5 className="text-sm font-bold text-slate-900">Create a new revision</h5>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Revision {requirement.submission_revision ?? 1} remains unchanged. Its answers will be copied into an editable revision.
                {requirement.post_submission_policy === "approval_required"
                  ? " The revised submission will require reviewer approval."
                  : " The correction reason is retained in the audit history."}
              </p>
            </div>
            <button type="button" onClick={() => setRevisionOpen(false)} className="text-slate-400 hover:text-slate-600">
              <XCircle size={17} />
            </button>
          </div>
          <label className="mt-3 block text-xs font-semibold text-slate-600">
            Correction reason{requirement.post_submission_policy === "reason_required" ? " *" : ""}
          </label>
          <textarea
            value={revisionReason}
            onChange={(event) => {
              setRevisionReason(event.target.value);
              setRevisionError(null);
            }}
            placeholder="Describe why the submitted field record needs to change"
            className="app-input mt-1 min-h-20 resize-y text-sm"
          />
          {revisionError && <p className="mt-2 text-xs font-medium text-rose-600">{revisionError}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setRevisionOpen(false)} className="app-button-secondary">
              Cancel
            </button>
            <button type="button" onClick={() => void startRevision()} disabled={startingRevision} className="app-button-primary">
              {startingRevision ? <Loader2 size={15} className="animate-spin" /> : <Pencil size={15} />}
              Create revision
            </button>
          </div>
        </div>
      )}

      {formLoading || submissionLoading ? (
        <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-50 px-4 py-5 text-sm text-slate-500">
          <Loader2 size={16} className="animate-spin" /> Loading field service form…
        </div>
      ) : formError || submissionError || !form ? (
        <div className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">
          The field service form could not be loaded.
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
          {!submission && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              This form is required and has not been submitted. The dispatched checklist is shown below.
            </div>
          )}
          <div className="space-y-3">
            {form.schema.blocks.map((block) => (
              <VisitFormBlockResult key={block.id} block={block} answers={answers} />
            ))}
          </div>
        </div>
      )}
      {canReview && !revisionOpen && form && !formError && !submissionError && submissionUrl
        && submission?.id === requirement.submission_id && submission?.status === "submitted"
        && requirement.submission_status === "submitted" && (
        <VisitRecordReview url={submissionUrl} refresh={refresh} />
      )}
    </li>
  );
}

function ServiceVisitRequiredWorkPanel({
  workspaceId,
  visitId,
}: {
  workspaceId: string;
  visitId: string;
}) {
  const { data, isLoading, error, mutate } = useSWR<{ requirements: VisitRequirement[] }>(
    `/api/workspaces/${workspaceId}/service-visits/${visitId}/execution`
  );
  const { data: workspaceAccess, error: accessError, isValidating } = useWorkspaceAccess(workspaceId);
  const allowed = (permission: string) => {
    const grants = workspaceAccess?.accessSummary?.permissions ?? [];
    return !accessError && workspaceAccess?.workspaceRole !== "viewer"
      && (grants.includes("*") || grants.includes(permission));
  };
  if (isLoading) return null;
  const requirements = data?.requirements ?? [];
  const completed = requirements.filter(
    (requirement) => requirement.work_item_status === "completed" && ["accepted", "submitted"].includes(requirement.submission_status ?? "")
  ).length;

  return (
    <section className="app-card overflow-hidden p-0">
      <div className="flex flex-col gap-2 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardList size={17} className="text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">Field service work</h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            The dispatched form, checklist results, evidence, and customer sign-off for this Visit.
          </p>
        </div>
        {requirements.length > 0 && (
          <span className="self-start rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
            {completed} / {requirements.length} completed
          </span>
        )}
      </div>

      {error ? (
        <p className="px-5 py-4 text-sm text-rose-600">Required work could not be loaded.</p>
      ) : requirements.length === 0 ? (
        <div className="px-5 py-5 sm:px-6">
          <p className="text-sm font-semibold text-slate-800">No required forms were captured for this Visit.</p>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Legacy or manually created Visits may not have a dispatch-time requirement snapshot.
          </p>
          {workspaceAccess?.workspaceRole === "admin" && (
            <Link href={`/w/${workspaceId}/forms`} className="mt-3 inline-flex text-sm font-semibold text-indigo-600 hover:text-indigo-800">
              Manage forms &amp; usage policies →
            </Link>
          )}
        </div>
      ) : (
        <fieldset disabled={isValidating} aria-busy={isValidating} className="min-w-0">
        <ul className="divide-y divide-slate-100">
          {requirements.map((requirement) => (
            <VisitRequirementDetails
              key={[requirement.id, requirement.submission_id, requirement.submission_status].join("/")}
              canReview={allowed("forms.submission.review")}
              canSubmit={allowed("forms.submission.submit")}
              canEdit={allowed("forms.submission.edit")}
              refresh={mutate}
              workspaceId={workspaceId}
              requirement={requirement}
            />
          ))}
        </ul>
        </fieldset>
      )}
    </section>
  );
}

function WorkOrderDeliverablesPanel({
  workspaceId,
  workOrderId,
}: {
  workspaceId: string;
  workOrderId: string;
}) {
  const { locale } = useI18n();
  const { data, isLoading, error } = useSWR<{
    summary: { total: number; completed: number };
    visits: Array<{
      id: string;
      title: string;
      status: string;
      scheduledStart: string | null;
      scheduledEnd: string | null;
      technicianName: string | null;
      requirements: WorkOrderDeliverableRequirement[];
    }>;
  }>(`/api/workspaces/${workspaceId}/work-orders/${workOrderId}/deliverables`);
  const { data: workspaceAccess } = useWorkspaceAccess(workspaceId);
  if (isLoading || (!error && (data?.visits.length ?? 0) === 0)) return null;

  return (
    <section className="app-card overflow-hidden p-0">
      <div className="flex flex-col gap-2 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardList size={17} className="text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">Service deliverables</h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">Required forms roll up from each Service Visit.</p>
        </div>
        {data && data.summary.total > 0 && (
          <span className="self-start rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
            {data.summary.completed} / {data.summary.total} completed
          </span>
        )}
      </div>

      {error ? (
        <p className="px-5 py-4 text-sm text-rose-600">Service deliverables could not be loaded.</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {data?.visits.map((visit) => (
            <div key={visit.id} className="px-5 py-4 sm:px-6">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <Link href={`/w/${workspaceId}/service-visits/${visit.id}`} className="text-sm font-bold text-slate-900 hover:text-indigo-700">
                  {visit.title}
                </Link>
                <span className="text-xs text-slate-500">
                  {[visit.technicianName, visit.scheduledStart ? formatOperationalDate(visit.scheduledStart, locale) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {visit.requirements.length === 0 ? (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="text-xs font-semibold text-amber-800">No dispatch-time form requirements were captured.</p>
                  {workspaceAccess?.workspaceRole === "admin" && (
                    <Link href={`/w/${workspaceId}/forms`} className="mt-1 inline-flex text-xs font-semibold text-amber-900 underline">
                      Review usage policies
                    </Link>
                  )}
                </div>
              ) : (
                <ul className="mt-3 space-y-2">
                  {visit.requirements.map((requirement) => {
                    const status = requirementStatusLabel(requirement.workItemStatus, requirement.submissionStatus);
                    return (
                      <li key={requirement.id} className="flex items-center gap-2 text-sm">
                        <CheckCircle2 size={15} className={status.complete ? "text-emerald-600" : "text-slate-300"} />
                        <span className="min-w-0 flex-1 truncate text-slate-700">{requirement.label}</span>
                        <span className={`app-badge shrink-0 ${status.className}`}>{status.label}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function buttonClassForTone(tone: CommandTone): string {
  if (tone === "danger") return "app-button-danger";
  if (tone === "primary") return "app-button-primary";
  return "app-button-secondary";
}

interface SourcePaymentRequest {
  id: string;
  number: string;
  purpose: string;
  amount_due_minor: number;
  currency: string;
  status: string;
  checkout_url?: string | null;
  payment?: { id: string; status: string; refunded_amount_minor: number } | null;
}

function SourcePaymentPanel({
  workspaceId,
  objectKey,
  recordId,
  record,
}: {
  workspaceId: string;
  objectKey: "quote" | "work_order" | "invoice";
  recordId: string;
  record: WorkspaceRecord;
}) {
  const { t, locale } = useI18n();
  const { data: workspaceAccess } = useWorkspaceAccess(workspaceId);
  const access = resolvePaymentPanelAccess(workspaceAccess);
  const endpoint = access.canView
    ? `/api/workspaces/${workspaceId}/payments/requests?sourceObjectType=${objectKey}&sourceObjectId=${encodeURIComponent(recordId)}`
    : null;
  const { data: requests = [], mutate } = useSWR<SourcePaymentRequest[]>(endpoint);
  const eligible = (objectKey === "quote" && record.status === "accepted")
    || (objectKey === "work_order" && record.status === "completed")
    || (objectKey === "invoice" && ["issued", "partially_paid"].includes(String(record.status)));
  const canCreateRequest = eligible && access.canRequest;

  // Only eligible writers need amount suggestions. A dispatcher can view
  // existing payment requests without reading the originating Quote.
  const woInvoiceKey = objectKey === "work_order" && canCreateRequest && access.canSuggestInvoice
    ? `/api/workspaces/${workspaceId}/objects/invoice/records?filter.work_order_id=${encodeURIComponent(recordId)}&limit=20`
    : null;
  const { data: woInvoices, isLoading: loadingWoInvoices } = useSWR<WorkspaceRecord[]>(woInvoiceKey);
  const sourceQuoteId = objectKey === "work_order" && canCreateRequest && access.canSuggestQuote
    && String(record.source_type ?? "") === "quote"
    && record.source_id
    ? String(record.source_id)
    : null;
  const sourceQuoteKey = sourceQuoteId
    ? `/api/workspaces/${workspaceId}/objects/quote/records/${encodeURIComponent(sourceQuoteId)}`
    : null;
  const { data: sourceQuote, isLoading: loadingSourceQuote } = useSWR<WorkspaceRecord>(sourceQuoteKey);

  const amountSuggestion = useMemo(() => {
    if (!canCreateRequest) return null;
    if (objectKey === "invoice") {
      const balance = Number(record.balance_due_minor ?? 0);
      return balance > 0
        ? { amountMinor: balance, currency: String(record.currency ?? "USD").toUpperCase(), source: "invoice" as const }
        : null;
    }
    if (objectKey === "quote") {
      const grand = Number(record.grand_total ?? 0);
      if (!(grand > 0)) return null;
      return {
        amountMinor: majorToMinor(grand),
        currency: String(record.currency ?? "USD").toUpperCase(),
        source: "quote" as const,
      };
    }
    // work_order
    const openInvoice = (woInvoices ?? []).find((invoice) => {
      const status = String(invoice.status ?? "");
      const balance = Number(invoice.balance_due_minor ?? 0);
      return (status === "issued" || status === "partially_paid") && balance > 0;
    });
    if (openInvoice) {
      return {
        amountMinor: Number(openInvoice.balance_due_minor),
        currency: String(openInvoice.currency ?? record.currency ?? "USD").toUpperCase(),
        source: "invoice" as const,
      };
    }
    if (sourceQuote) {
      const grand = Number(sourceQuote.grand_total ?? 0);
      if (grand > 0) {
        return {
          amountMinor: majorToMinor(grand),
          currency: String(sourceQuote.currency ?? record.currency ?? "USD").toUpperCase(),
          source: "quote" as const,
        };
      }
    }
    return null;
  }, [canCreateRequest, objectKey, record, woInvoices, sourceQuote]);

  const suggestionReady = objectKey !== "work_order"
    || ((!woInvoiceKey || !loadingWoInvoices) && (!sourceQuoteId || !loadingSourceQuote));

  const [amountMajor, setAmountMajor] = useState<number>(
    objectKey === "invoice" && Number(record.balance_due_minor ?? 0) > 0
      ? minorToMajor(Number(record.balance_due_minor))
      : objectKey === "quote" && Number(record.grand_total ?? 0) > 0
        ? Number(record.grand_total)
        : 0,
  );
  const [amountTouched, setAmountTouched] = useState(false);
  const [currency, setCurrency] = useState(String(record.currency ?? "USD").toUpperCase());
  const [purpose, setPurpose] = useState<"deposit" | "final" | "general">(
    objectKey === "quote" ? "deposit" : "final",
  );
  const [submitting, setSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [createdCheckoutUrl, setCreatedCheckoutUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (amountTouched || !amountSuggestion) return;
    setAmountMajor(minorToMajor(amountSuggestion.amountMinor));
    setCurrency(amountSuggestion.currency);
  }, [amountSuggestion, amountTouched]);

  const amountMinor = majorToMinor(amountMajor);
  const missingCommercialContext = objectKey === "work_order"
    && eligible
    && suggestionReady
    && !amountSuggestion
    && !amountTouched
    && amountMinor <= 0;

  const copyCheckoutUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setPaymentError(t("workspace.payment.copyFailed"));
    }
  };

  const createCheckout = async () => {
    if (!canCreateRequest) return;
    setSubmitting(true);
    setPaymentError(null);
    setCreatedCheckoutUrl(null);
    setCopied(false);
    try {
      const response = await apiPost<{
        success: boolean;
        data?: { checkoutUrl?: string | null };
        error?: { message?: string };
      }>(`/api/workspaces/${workspaceId}/payments/requests`, {
        sourceObjectType: objectKey,
        sourceObjectId: recordId,
        purpose,
        amountMinor,
        currency,
        description: `${objectKey === "quote" ? "Quote" : objectKey === "invoice" ? "Invoice" : "Work order"} ${String(record.number ?? record.quote_number ?? record.work_order_number ?? record.invoice_number ?? recordId)}`,
      }, {
        headers: {
          "Idempotency-Key": `payment.request:${objectKey}:${recordId}:${purpose}:${amountMinor}:${currency}:${crypto.randomUUID()}`,
        },
      });
      if (!response.success || !response.data?.checkoutUrl) {
        throw new Error(response.error?.message ?? t("workspace.payment.createFailed"));
      }
      await mutate();
      const checkoutUrl = response.data.checkoutUrl;
      setCreatedCheckoutUrl(checkoutUrl);
      try {
        await navigator.clipboard.writeText(checkoutUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } catch {
        setCopied(false);
      }
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : t("workspace.payment.createFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  // A read-only role can see existing requests but not the creation form.
  // Missing or not-yet-loaded access fails closed.
  if ((!access.canView || requests.length === 0) && !canCreateRequest) {
    return null;
  }

  const ineligibleLabel = objectKey === "quote"
    ? t("workspace.payment.acceptQuoteFirst")
    : objectKey === "invoice"
      ? t("workspace.payment.invoiceSettledOrVoid")
      : t("workspace.payment.completeWorkOrderFirst");

  return (
    <section className="app-card p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <CreditCard size={17} className="text-slate-500" />
            <h3 className="text-sm font-bold text-slate-900">{t("workspace.payment.title")}</h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {t("workspace.payment.help")}
          </p>
        </div>
        {!eligible && (
          <span className="app-badge self-start bg-amber-50 text-amber-700">
            {ineligibleLabel}
          </span>
        )}
      </div>

      {access.canView && requests.length > 0 && (
        <div className="mt-4 space-y-2">
          {requests.map((paymentRequest) => (
            <div key={paymentRequest.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">{paymentRequest.number}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {paymentRequest.purpose} · {formatMinorAmount(
                    paymentRequest.amount_due_minor,
                    paymentRequest.currency,
                    locale,
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="app-badge bg-slate-100 text-slate-700">
                  {paymentRequest.payment?.status ?? paymentRequest.status}
                </span>
                {paymentRequest.checkout_url && paymentRequest.status === "open" && (
                  <>
                    <button
                      type="button"
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                      onClick={() => void copyCheckoutUrl(paymentRequest.checkout_url!)}
                    >
                      {t("workspace.payment.copyLink")}
                    </button>
                    <a
                      href={paymentRequest.checkout_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      {t("workspace.payment.openForCustomer")}
                    </a>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {canCreateRequest && (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
            <label className="text-xs font-semibold text-slate-600">
              {t("workspace.payment.purpose")}
              <select value={purpose} onChange={(event) => setPurpose(event.target.value as typeof purpose)} className="app-input mt-1">
                <option value="deposit">{t("workspace.payment.purposeDeposit")}</option>
                <option value="final">{t("workspace.payment.purposeFinal")}</option>
                <option value="general">{t("workspace.payment.purposeGeneral")}</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              {t("workspace.payment.amount")}
              <input
                type="number"
                min={0.01}
                step={0.01}
                value={amountMajor > 0 ? amountMajor : ""}
                onChange={(event) => {
                  setAmountTouched(true);
                  setAmountMajor(Number(event.target.value));
                }}
                placeholder={missingCommercialContext ? t("workspace.payment.amountPlaceholder") : undefined}
                className="app-input mt-1"
              />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              {t("workspace.payment.currency")}
              <input value={currency} maxLength={3} onChange={(event) => setCurrency(event.target.value.toUpperCase())} className="app-input mt-1 uppercase" />
            </label>
            <button type="button" disabled={submitting || amountMinor <= 0 || currency.length !== 3} onClick={() => void createCheckout()} className="app-button-primary">
              {submitting ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />}
              {t("workspace.payment.request")}
            </button>
          </div>
          {missingCommercialContext && (
            <p className="text-xs text-amber-700">{t("workspace.payment.noCommercialAmount")}</p>
          )}
        </div>
      )}
      {canCreateRequest && createdCheckoutUrl && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <Check size={14} className="shrink-0" />
          <span className="font-semibold">
            {copied ? t("workspace.payment.linkCopied") : t("workspace.payment.linkReady")}
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1 font-semibold text-emerald-800 underline"
            onClick={() => void copyCheckoutUrl(createdCheckoutUrl)}
          >
            <Copy size={12} />
            {t("workspace.payment.copyAgain")}
          </button>
          <a
            href={createdCheckoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-emerald-800 underline"
          >
            {t("workspace.payment.openForCustomer")}
          </a>
        </div>
      )}
      {paymentError && <p className="mt-3 text-xs font-semibold text-rose-600">{paymentError}</p>}
    </section>
  );
}

function PaymentRefundPanel({
  workspaceId,
  payment,
  onChanged,
}: {
  workspaceId: string;
  payment: WorkspaceRecord;
  onChanged: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const amount = Number(payment.amount_minor ?? 0);
  const refunded = Number(payment.refunded_amount_minor ?? 0);
  const remaining = Math.max(0, amount - refunded);
  const refundable = ["succeeded", "partially_refunded"].includes(String(payment.status))
    && remaining > 0;
  const [refundAmountMajor, setRefundAmountMajor] = useState(
    remaining > 0 ? minorToMajor(remaining) : 0,
  );
  const [submitting, setSubmitting] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const refundAmountMinor = majorToMinor(refundAmountMajor);
  const currency = String(payment.currency ?? "USD");

  const requestRefund = async () => {
    setSubmitting(true);
    setRefundError(null);
    try {
      await apiPost(`/api/workspaces/${workspaceId}/payments/${payment.id}/refunds`, {
        amountMinor: refundAmountMinor,
        reason: "Operator-requested refund",
      }, {
        headers: {
          "Idempotency-Key": `payment.refund:${payment.id}:${refundAmountMinor}:${refunded}`,
        },
      });
      await onChanged();
      notifyWorkspaceDataChanged();
    } catch (error) {
      setRefundError(error instanceof Error ? error.message : t("workspace.refund.failed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="app-card p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <RotateCcw size={16} className="text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">{t("workspace.refund.title")}</h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {t("workspace.refund.balance", {
              amount: formatMinorAmount(remaining, currency, locale),
            })}
          </p>
        </div>
        {refundable && (
          <div className="flex items-end gap-2">
            <label className="text-xs font-semibold text-slate-600">
              {t("workspace.refund.amount")}
              <input
                type="number"
                min={0.01}
                max={minorToMajor(remaining)}
                step={0.01}
                value={refundAmountMajor}
                onChange={(event) => setRefundAmountMajor(Number(event.target.value))}
                className="app-input mt-1 w-44"
              />
            </label>
            <button type="button" disabled={submitting || refundAmountMinor <= 0 || refundAmountMinor > remaining} onClick={() => void requestRefund()} className="app-button-danger">
              {submitting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
              {t("workspace.refund.request")}
            </button>
          </div>
        )}
      </div>
      {refundError && <p className="mt-3 text-xs font-semibold text-rose-600">{refundError}</p>}
    </section>
  );
}

export default function ObjectDetailPage({
  objectKey,
  viewKey,
  basePath,
  title,
  singularLabel,
  backLabel,
  parentLinks: manualParentLinks = [],
  related: manualRelated = [],
}: ObjectDetailPageProps) {
  const params = useParams();
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams();
  const workspaceId = params.workspaceId as string;
  const recordId = params.id as string;
  const { t, locale } = useI18n();

  const { data: objDetail, isLoading: loadingObj } = useFields(workspaceId, objectKey);
  const { data: views = [], isLoading: loadingViews } = useViews(workspaceId, objectKey);
  const { data: record, error: recordError, isLoading: loadingRecord, mutate: mutateRecord } = useRecord(workspaceId, objectKey, recordId);
  const { data: recordCommands, error: commandsError, isLoading: loadingCommands, mutate: mutateCommands } = useRecordCommands(workspaceId, objectKey, recordId);
  const { data: relationsData } = useRelations(workspaceId, objectKey);
  const { data: workflowData } = useRecordWorkflow(workspaceId, objectKey, recordId);

  useWorkspaceChangeEvent(workspaceId);

  const access = useWorkspaceAccess(workspaceId);
  const actor = access.data?.currentUser?.userId;
  const grant = !!actor && !access.error && canMutateDetail(objectKey, access.data?.canWriteWorkspaceRecords);
  const writable = grant && !access.isLoading && !access.isValidating;
  const editorKey = JSON.stringify([workspaceId, objectKey, recordId, actor]);
  const [editor, setEditor] = useState<string | null>(null);
  const editing = grant && editor === editorKey;
  useEffect(() => {
    if (!grant || editor !== editorKey) setEditor(null);
  }, [grant, editor, editorKey]);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [runningCommand, setRunningCommand] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchTechnicianId, setDispatchTechnicianId] = useState("");
  const [dispatchStart, setDispatchStart] = useState("");
  const [dispatchEnd, setDispatchEnd] = useState("");
  const [dispatchNotes, setDispatchNotes] = useState("");
  const [dispatchResourceResolved, setDispatchResourceResolved] = useState(false);
  const [dispatchOutcome, setDispatchOutcome] = useState<{ state: "confirmed" | "conflict" | "unverified"; planningHref: string; visitId?: string } | null>(null);
  const dispatchRequested = objectKey === "work_order" && query.get("dispatch") === "1";
  const suggestion = dispatchRequested ? dispatchSuggestion(query) : null;
  const suggestedResource = suggestion?.resourceId ?? "";
  const suggestedStart = suggestion?.startsAt ?? "";
  const suggestedEnd = suggestion?.endsAt ?? "";
  const sourceCallId = objectKey === "work_order" ? query.get("fromCall") ?? "" : "";
  const sourceCallHref = sourceCallId ? `/w/${encodeURIComponent(workspaceId)}/calls/${encodeURIComponent(sourceCallId)}` : "";
  useEffect(() => {
    setDispatchOpen(dispatchRequested);
    setDispatchTechnicianId("");
    setDispatchStart(localDateTime(suggestedStart));
    setDispatchEnd(localDateTime(suggestedEnd));
    setDispatchNotes("");
    setDispatchResourceResolved(false);
    setDispatchOutcome(null);
  }, [workspaceId, recordId, objectKey, dispatchRequested, suggestedResource, suggestedStart, suggestedEnd, sourceCallId]);
  // The roster is only used by Plan & dispatch. Other detail pages must not
  // fetch it or revalidate it on every commercial/field Command.
  const { data: technicians = [], isLoading: loadingTechnicians, error: techniciansError, mutate: reloadTechnicians } = useRecords(
    workspaceId, "technician", { sortBy: "name", sortOrder: "asc", limit: 200 },
    objectKey === "work_order" && dispatchOpen,
  );
  // A calendar resource ID is not a technician record ID. Resolve the exact
  // mapping even when that technician falls outside the first roster page.
  const matchingTechnicians = useRecords(workspaceId, "technician", {
    filters: { resource_id: suggestedResource }, limit: 2,
  }, dispatchOpen && Boolean(suggestedResource));
  useEffect(() => {
    if (dispatchResourceResolved || !suggestedResource || !matchingTechnicians.data) return;
    setDispatchTechnicianId(technicianForResource(matchingTechnicians.data, suggestedResource));
    setDispatchResourceResolved(true);
  }, [suggestedResource, matchingTechnicians.data, dispatchResourceResolved]);
  const dispatchTechnicians = [...technicians, ...(matchingTechnicians.data ?? [])]
    .filter((technician, index, rows) => rows.findIndex(row => row.id === technician.id) === index);
  const dispatchOption = recordCommands.find(option => option.key === "work_order.create_visit");
  const triageOption = recordCommands.find(option => option.key === "work_order.triage");
  const dispatchWindowValid = Number.isFinite(Date.parse(dispatchStart)) && Date.parse(dispatchEnd) > Date.parse(dispatchStart);
  const dispatchCopy = (zh: string, en: string) => locale === "zh" ? zh : en;

  const loading = loadingObj || loadingViews || loadingRecord;
  const fields: FieldDefinition[] = objDetail?.fields ?? [];
  const viewConfig = views.find((v) => v.viewKey === viewKey)?.config ?? null;
  const label = singularLabel ?? title;
  const fieldMap = useMemo(() => new Map(fields.map((f) => [f.fieldKey, f])), [fields]);
  const viewSections = (viewConfig?.sections as Array<{ title: string; fields: Array<{ field: string; required?: boolean }> }> | undefined) ?? [];
  const readOnlyFields = useMemo(
    () => Object.fromEntries(
      (GOVERNED_FIELD_KEYS[objectKey] ?? []).map((fieldKey) => [
        fieldKey,
        "Managed by lifecycle actions. Use the record's business actions to change this value.",
      ])
    ),
    [objectKey]
  );

  // Derive parentLinks and related from relation metadata (v0.3.2).
  // Manual props take precedence; metadata fills in the rest.
  const metadataRelations = relationsData?.relations ?? [];
  const metadataBacklinks = relationsData?.backlinks ?? [];
  const hasHandoff = objectKey === "work_order" && metadataBacklinks.some(
    (link) => link.objectKey === "service_report" && link.foreignKey === "work_order_id"
  );
  const handoffOpen = hasHandoff && query.get("tab") === "handoff";
  const [handoffDirty, setHandoffDirty] = useState(false);
  function sectionHref(handoff: boolean) {
    const next = new URLSearchParams(query.toString());
    if (handoff) next.set("tab", "handoff");
    else next.delete("tab");
    return next.size ? pathname + "?" + next.toString() : pathname;
  }

  const parentLinks = useMemo(() => {
    const manualKeys = new Set(manualParentLinks.map((p) => p.foreignKey));
    const derived: ParentLinkConfig[] = metadataRelations
      .filter((r) => r.relationType === "many_to_one" && !manualKeys.has(r.foreignKey))
      .map((r) => ({
        foreignKey: r.foreignKey,
        parentObjectKey: r.targetObjectKey,
        label: r.label ?? t("workspace.relatedRecords", { target: r.targetObjectKey }),
        routeBase: `/w/{workspaceId}/${objectKeyToRouteSegment(r.targetObjectKey)}`,
      }));
    return [...manualParentLinks, ...derived];
  }, [manualParentLinks, metadataRelations]);

  const related = useMemo(() => {
    const manualKeys = new Set(manualRelated.map((r) => r.objectKey));
    const derived: RelatedRecordsConfig[] = metadataBacklinks
      // Database backlinks are not automatically product UI. A module must
      // explicitly opt in with composition or a presentation policy.
      .filter((r) => (
        !manualKeys.has(r.objectKey)
        && (Boolean(r.composition) || r.backlinkPresentation?.mode === "compact")
      ))
      .map((r) => ({
        objectKey: r.objectKey,
        foreignKey: r.foreignKey,
        // Use the child object's localized name, not the relation's label
        // (which is the child→parent perspective, e.g. "Related Company").
        label: t("workspace.relatedRecords", { target: getObjectLabel(r.objectKey, t) }),
        routeBase: `/w/{workspaceId}/${objectKeyToRouteSegment(r.objectKey)}`,
        composition: r.composition,
        backlinkPresentation: r.backlinkPresentation,
      }));
    return [...manualRelated, ...derived];
  }, [manualRelated, metadataBacklinks, t]);

  // Build a set of FK field keys to skip in the main <dl> — these are already
  // shown as proper links in the ParentLinkPanel below, so showing raw IDs in
  // the info section is redundant and confusing.
  const fkFieldKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const link of parentLinks) {
      keys.add(link.foreignKey);
    }
    return keys;
  }, [parentLinks]);

  // When a workflow is running with active (non-completed) work items, those work
  // items provide their own Approve/Reject/Complete buttons in the
  // RecordWorkflowPanel. Showing the same command twice is confusing, so the
  // ones already surfaced as work items are dropped here.
  const businessActions = useMemo(() => {
    const suppressed = new Set<string>();
    if (workflowData?.instance?.status === "running") {
      for (const item of workflowData.workItems) {
        if (item.status === "completed" || item.status === "cancelled") continue;
        if (item.kind === "approval") {
          suppressed.add("quote.approve");
          suppressed.add("quote.reject");
          suppressed.add("quote.return_for_changes");
        }
        if (item.kind === "human_task") {
          suppressed.add("work_order.complete");
        }
      }
    }
    return suppressed.size > 0
      ? recordCommands.filter((option) => !suppressed.has(option.key))
      : recordCommands;
  }, [recordCommands, workflowData]);

  // Commands live in the header toolbar: state-specific outcomes stay visible,
  // always-available escape hatches sit behind the overflow menu.
  const advanceActions = useMemo(
    () => businessActions.filter((option) => commandPlacement(option) === "inline"),
    [businessActions]
  );
  const overflowActions = useMemo(
    () => businessActions.filter((option) => commandPlacement(option) === "overflow"),
    [businessActions]
  );
  // The badge reuses the declared lifecycle vocabulary, so the header, the stage
  // bar and the record fields never disagree about what a state is called.
  const statusBadge = useMemo(() => {
    const spine = objDetail?.lifecycle;
    const status = String(record?.status ?? "");
    if (!spine || !status) return null;
    const tone = statusTone(spine, status);
    if (!tone) return null;
    return { tone, label: lifecycleStateLabel(objectKey, status, t) };
  }, [objDetail?.lifecycle, objectKey, record?.status, t]);
  // The header stays bounded no matter how many commands a state offers: the
  // first few keep their own button, the rest fall into the overflow menu ahead
  // of the escape hatches.
  const inlineActions = advanceActions.slice(0, MAX_INLINE_COMMANDS);
  const menuActions = [...advanceActions.slice(MAX_INLINE_COMMANDS), ...overflowActions];
  const canDelete = writable;

  const handleUpdate = async (data: Record<string, any>) => {
    if (!writable || !editing) return;
    setSubmitting(true);
    setError(null);
    try {
      const json = await apiFetch<{ success: boolean; error?: { message: string }; data: WorkspaceRecord }>(
        `/api/workspaces/${workspaceId}/objects/${objectKey}/records/${recordId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
          body: JSON.stringify(data),
        }
      );
      if (json.success) {
        await mutateRecord(json.data);
        notifyWorkspaceDataChanged();
        setEditor(null);
      } else {
        setError(json.error?.message ?? t("workspace.updateFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("workspace.updateFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!writable) return;
    if (!confirm(t("workspace.deleteConfirm", { label }))) return;
    setDeleting(true);
    setError(null);
    try {
      const json = await apiDelete<{ success: boolean; error?: { message: string } }>(
        `/api/workspaces/${workspaceId}/objects/${objectKey}/records/${recordId}`
      );
      if (json.success) {
        notifyWorkspaceDataChanged();
        router.push(basePath);
        router.refresh();
      } else {
        setError(json.error?.message ?? t("workspace.deleteFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("workspace.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  };

  const executeBusinessCommand = async (option: RecordCommandOption) => {
    if (!record) return;
    // Dispatching a visit needs a technician and a window; open the form first
    // and only then submit once those fields are filled.
    if (option.key === "work_order.create_visit" && !dispatchOpen) {
      setDispatchOpen(true);
      setDispatchOutcome(null);
      return;
    }
    if (option.key === "work_order.create_visit" && (!dispatchOption || !dispatchWindowValid || !dispatchTechnicianId)) {
      setError(dispatchCopy("请核对派工权限、技师和起止时间。", "Review dispatch access, the technician and the time window."));
      return;
    }
    const reasonPrompt = commandReasonPrompt(option, t);
    const reason = reasonPrompt ? window.prompt(reasonPrompt) : undefined;
    if (reasonPrompt && !reason) return;

    setRunningCommand(option.key);
    setError(null);
    try {
      const json = await apiFetch<{
        success: boolean;
        error?: { message: string };
        data?: { aggregate?: WorkspaceRecord & { id?: string }; workItemIds?: string[] };
      }>(
        `/api/workspaces/${workspaceId}/commands/${option.key}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "Idempotency-Key": `${option.key}:${recordId}:${Date.now()}`,
          },
          body: JSON.stringify({
            // A create Command acts on a new aggregate; the record it was issued
            // from travels as declared input (e.g. workOrderId) instead.
            ...(option.aggregate === objectKey
              ? {
                  aggregateId: recordId,
                  expectedVersion: Number(record.aggregate_version ?? 1),
                }
              : {}),
            reason,
            completionReason: reason,
            ...option.input,
            ...(option.key === "work_order.create_visit" ? {
              technicianId: dispatchTechnicianId,
              scheduledStart: dispatchStart ? new Date(dispatchStart).toISOString() : undefined,
              scheduledEnd: dispatchEnd ? new Date(dispatchEnd).toISOString() : undefined,
              notes: dispatchNotes || undefined,
            } : {}),
          }),
        }
      );
      if (!json.success) {
        setError(json.error?.message ?? "Command failed");
        return;
      }
      // Optimistic update: if the command returned the updated aggregate,
      // populate the SWR cache immediately so action buttons re-render
      // without waiting for the revalidation round-trip.
      if (json.data?.aggregate && option.aggregate === objectKey) {
        await mutateRecord(json.data.aggregate, { revalidate: true });
      } else {
        await mutateRecord();
      }
      await mutateCommands();
      notifyWorkspaceDataChanged();
      if (option.key === "invoice.issue_from_work_order" && json.data?.aggregate?.id) {
        router.push(`/w/${workspaceId}/invoices/${json.data.aggregate.id}`);
        return;
      }
      if (option.key === "work_order.create_visit") {
        setDispatchOpen(false);
        setDispatchNotes("");
        const planningParams = new URLSearchParams({ date: dispatchStart.slice(0, 10) });
        const planningHref = () => `/w/${encodeURIComponent(workspaceId)}/planning?${planningParams}`;
        setDispatchOutcome({ state: "unverified", planningHref: planningHref() });
        // The command returns the execution item followed by the required
        // form work items. Read a returned form item to identify this exact
        // Visit, rather than guessing from the newest work-order record.
        const fieldWorkItemId = json.data?.workItemIds?.at(-1);
        if (fieldWorkItemId) {
          try {
            const task = await apiFetch<{ success: boolean; data?: { subject_type: string; subject_id: string } }>(
              `/api/workspaces/${encodeURIComponent(workspaceId)}/my-work/${encodeURIComponent(fieldWorkItemId)}`, { cache: "no-store" },
            );
            if (task.success && task.data?.subject_type === "service_visit" && task.data.subject_id) {
              const visitId = task.data.subject_id;
              const scheduleQuery = new URLSearchParams({ from: new Date(dispatchStart).toISOString(), to: new Date(dispatchEnd).toISOString(), overlap: "true", subjectType: "service_visit" });
              const resourceId = dispatchTechnicians.find(technician => technician.id === dispatchTechnicianId)?.resource_id;
              if (typeof resourceId === "string" && resourceId) scheduleQuery.set("resourceIds", resourceId);
              const calendar = await apiFetch<{ success: boolean; data?: { entries: DispatchScheduleEntry[] } }>(
                `/api/workspaces/${encodeURIComponent(workspaceId)}/planning/entries?${scheduleQuery}`, { cache: "no-store" },
              );
              const entry = calendar.success ? calendar.data?.entries.find(row => row.subjectType === "service_visit" && row.subjectId === visitId) : undefined;
              if (entry) planningParams.set("entry", entry.id);
              setDispatchOutcome({ state: dispatchScheduleState(entry), planningHref: planningHref(), visitId });
            }
          } catch {
            // The mutation succeeded. A failed follow-up read must not invite
            // another dispatch or claim a confirmed appointment.
          }
        }
      }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Command failed");
    } finally {
      setRunningCommand(null);
    }
  };

  if (loading) {
    return <LoadingState variant="detail" />;
  }

  if (!record) {
    const errorMessage = error ?? (recordError instanceof Error ? recordError.message : null);
    const handleRetry = () => {
      mutateRecord();
    };
    return (
      <div className="space-y-4">
        {errorMessage ? (
          <ErrorState
            description={errorMessage}
            retryAction={{ label: t("surface.error.retry"), onClick: handleRetry }}
          />
        ) : (
          <EmptyState icon={FileQuestion} title={t("workspace.recordNotFound")} />
        )}
        <Link
          href={basePath}
          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 transition hover:text-slate-800"
        >
          <ArrowLeft size={14} />{backLabel ?? t("workspace.backToList", { title })}
        </Link>
      </div>
    );
  }

  const renderFieldRow = (field: FieldDefinition) => {
    const value = record[field.fieldKey];
    const resolvedDisplayValue = record[`${field.fieldKey}_display`];
    const isExtension = field.ownership === "workspace_extension";

    // Extension fields may carry workspace-specific or legacy types that fall
    // outside the closed FieldType union, so they stay on the proven manual
    // rendering path (with their purple badge) instead of FieldDisplay.
    if (isExtension) {
      let displayValue: React.ReactNode;
      if (field.type === "boolean") {
        displayValue = value ? t("workspace.yes") : t("workspace.no");
      } else if (value === null || value === undefined || value === "") {
        displayValue = "—";
      } else if (field.type === "user" && resolvedDisplayValue) {
        displayValue = String(resolvedDisplayValue);
      } else if (field.type === "date") {
        try {
          const date = new Date(String(value));
          displayValue = Number.isNaN(date.getTime())
            ? String(value)
            : date.toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", {
                year: "numeric",
                month: "short",
                day: "numeric",
              });
        } catch {
          displayValue = String(value);
        }
      } else {
        displayValue = String(value);
      }
      return (
        <div key={field.id} className="min-w-0">
          <dt className="flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-slate-500">
            {moneyFieldLabel(field, field.label)}
            <span className="rounded bg-purple-100 px-1 text-[10px] font-medium text-purple-700">
              {t("workspace.extension")}
            </span>
          </dt>
          <dd className="mt-1 break-words text-sm text-slate-900">{displayValue}</dd>
        </div>
      );
    }

    // min-w-0 keeps long identifiers from setting a min-content floor that
    // pushes the whole detail grid into a horizontal scroll.
    return (
      <div key={field.id} className="min-w-0">
        <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
          {moneyFieldLabel(field, field.label)}
        </dt>
        <dd className="mt-1 break-words text-sm text-slate-900">
          <FieldDisplay
            field={field}
            value={value}
            displayValue={resolvedDisplayValue != null ? String(resolvedDisplayValue) : undefined}
            locale={locale}
            currency={typeof record.currency === "string" ? record.currency : undefined}
          />
        </dd>
      </div>
    );
  };

  const identityAvatarUrl = typeof record.user_id_avatar_url === "string"
    ? record.user_id_avatar_url
    : typeof record.avatar_url === "string" ? record.avatar_url : null;
  // Prefer business identity (title / number) over the object-type label passed as `title`.
  const identityName = recordDisplayName(record as Record<string, unknown>, title);

  const fieldSectionPanels = viewSections.length > 0
    ? viewSections.map((section, sectionIndex) => {
        const sectionFields = section.fields
          .map((sectionField) => fieldMap.get(sectionField.field))
          .filter((field): field is FieldDefinition => (
            Boolean(field)
            && !fkFieldKeys.has(field!.fieldKey)
            && !CANONICAL_DETAIL_HIDDEN_FIELDS[objectKey]?.has(field!.fieldKey)
          ));
        if (sectionFields.length === 0) return null;
        return (
          <Card key={`${section.title}-${sectionIndex}`} className="rounded-xl shadow-[0_1px_2px_rgba(15,23,42,.03)]">
            <CardContent>
              <SectionHeader title={section.title} />
              <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                {sectionFields.map(renderFieldRow)}
              </dl>
            </CardContent>
          </Card>
        );
      })
    : (
      <Card className="rounded-xl shadow-[0_1px_2px_rgba(15,23,42,.03)]">
        <CardContent>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            {fields.filter((field) => !fkFieldKeys.has(field.fieldKey)).map(renderFieldRow)}
          </dl>
        </CardContent>
      </Card>
    );

  return (
    <div className="space-y-6 page-enter">
      {/* Pinned on desktop so identity, status and commands stay reachable in
          long records; left in flow on phones, where the shell header plus a
          pinned bar would eat most of the first screen. The negative margins
          let the band span the content gutters. */}
      {/* The toolbar only shares a row with the title from xl up, where the
          content column is wide enough that the record name still reads; below
          that it takes a full-width row of its own instead of being squeezed
          into a stacked column. */}
      <header className="z-20 -mx-4 flex flex-col gap-4 border-b border-slate-200/70 bg-white/95 px-4 pb-4 pt-3 backdrop-blur-xl sm:-mx-7 sm:px-7 md:sticky md:top-0 lg:-mx-10 lg:px-10 xl:flex-row xl:items-start xl:justify-between">
        {/* Keep the identity flexible so long business titles wrap without
            squeezing the action toolbar or disappearing on mobile. */}
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {identityAvatarUrl && (
            <UserAvatar
              name={identityName}
              avatarUrl={identityAvatarUrl}
              size="xl"
            />
          )}
          <div className="min-w-0">
            <Link
              href={basePath}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 transition hover:text-slate-800"
            >
              <ArrowLeft size={14} />{backLabel ?? t("workspace.backToList", { title })}
            </Link>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <p className="app-eyebrow">{title}</p>
              {statusBadge && (
                <span className={`app-badge ${statusBadgeClass(statusBadge.tone)}`}>{statusBadge.label}</span>
              )}
            </div>
            <h1 className="mt-1 break-words text-2xl font-bold leading-tight tracking-[-.03em] text-slate-950 sm:text-3xl">
              {identityName}
            </h1>
          </div>
        </div>
        {!editing && !handoffOpen && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 xl:self-start">
            {inlineActions.map((option) => {
              const ActionIcon = resolveCommandIcon(option);
              const tone = commandTone(option);
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => void executeBusinessCommand(option)}
                  disabled={runningCommand !== null}
                  className={buttonClassForTone(tone)}
                >
                  {runningCommand === option.key ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <ActionIcon size={15} />
                  )}
                  {commandLabel(option, t)}
                </button>
              );
            })}
            {writable && (
              <button
                type="button"
                onClick={() => setEditor(editorKey)}
                className="app-button-secondary"
              >
                <Pencil size={15} />{t("workspace.edit")}
              </button>
            )}
            {(menuActions.length > 0 || canDelete) && (
              <details className="group/detail-actions relative">
                <summary className="app-button-secondary flex cursor-pointer list-none px-3" aria-label={t("workspace.moreActions")}>
                  <MoreHorizontal size={18} />
                </summary>
                <div className="absolute right-0 top-full z-40 mt-1 min-w-[220px] rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  {menuActions.map((option) => {
                    const ActionIcon = resolveCommandIcon(option);
                    const menuTone = commandTone(option) === "danger"
                      ? "text-red-600 hover:bg-red-50"
                      : "text-slate-700 hover:bg-slate-100";
                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => void executeBusinessCommand(option)}
                        disabled={runningCommand !== null}
                        className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold disabled:opacity-50 ${menuTone}`}
                      >
                        {runningCommand === option.key ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <ActionIcon size={15} />
                        )}
                        {commandLabel(option, t)}
                      </button>
                    );
                  })}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 size={15} />{deleting ? t("workspace.deleting") : t("workspace.delete")}
                    </button>
                  )}
                </div>
              </details>
            )}
          </div>
        )}
      </header>

      {hasHandoff && !editing && (
        <nav className="flex gap-5 border-b border-slate-200" aria-label={locale === "zh" ? "工单视图" : "Work order views"}>
          {[
            { label: locale === "zh" ? "工单概览" : "Overview", handoff: false },
            { label: locale === "zh" ? "客户交接" : "Customer handoff", handoff: true },
          ].map((section) => (
            <Link key={section.label} href={sectionHref(section.handoff)} scroll={false}
              aria-current={section.handoff === handoffOpen ? "page" : undefined}
              onClick={(event) => {
                if (!section.handoff && handoffDirty && !window.confirm(locale === "zh" ? "放弃尚未保存的报告修改？" : "Discard your unsaved report changes?")) event.preventDefault();
              }}
              className={`border-b-2 py-2.5 text-sm font-semibold ${section.handoff === handoffOpen ? "border-indigo-700 text-indigo-800" : "border-transparent text-slate-500 hover:text-slate-900"}`}>
              {section.label}
            </Link>
          ))}
        </nav>
      )}
      {sourceCallHref && !dispatchOpen && !dispatchOutcome && <Link href={sourceCallHref} className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700"><ArrowLeft size={14}/>{dispatchCopy("返回原来电", "Return to the source call")}</Link>}
      {error && <div className="app-error">{error}</div>}

      {handoffOpen && !editing ? (
        <CustomerHandoffPanel key={workspaceId + "/" + recordId} workspaceId={workspaceId} workOrderId={recordId} onDirtyChange={setHandoffDirty} />
      ) : editing && viewConfig ? (
        <fieldset disabled={!writable || submitting} aria-busy={!writable || submitting} className="min-w-0">
          <SchemaForm
            fields={fields}
            viewConfig={viewConfig}
            initialValues={record}
            onSubmit={handleUpdate}
            onCancel={() => setEditor(null)}
            submitLabel={submitting ? t("workspace.saving") : t("workspace.save")}
            workspaceId={workspaceId}
            readOnlyFields={readOnlyFields}
          />
        </fieldset>
      ) : (
        <div className="space-y-6">
          <RecordLifecycleBar
            workspaceId={workspaceId}
            objectKey={objectKey}
            recordId={recordId}
            record={record}
            spine={objDetail?.lifecycle ?? null}
          />

          {(objectKey === "quote" || objectKey === "work_order" || objectKey === "invoice") && (
            <SourcePaymentPanel
              workspaceId={workspaceId}
              objectKey={objectKey}
              recordId={recordId}
              record={record}
            />
          )}
          {objectKey === "payment" && (
            <PaymentRefundPanel
              workspaceId={workspaceId}
              payment={record}
              onChanged={() => mutateRecord()}
            />
          )}

          {dispatchOutcome && objectKey === "work_order" && <section role="status" className={`rounded-xl border p-4 ${dispatchOutcome.state === "confirmed" ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
            <p className="text-sm font-semibold">{dispatchOutcome.state === "confirmed"
              ? dispatchCopy("上门记录已创建，排期已确认。", "Visit created and schedule confirmed.")
              : dispatchOutcome.state === "conflict"
                ? dispatchCopy("上门记录已创建，但排班存在冲突；请核对并调整后再执行。", "Visit created with a schedule conflict. Review and adjust the arrangement before field execution.")
                : dispatchCopy("上门记录已创建；请打开调度日历核实排期状态。", "Visit created. Open planning to verify its schedule status.")}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-sm font-semibold text-indigo-700">
              <Link href={dispatchOutcome.planningHref}>{dispatchCopy("查看调度日历", "Open dispatch calendar")} →</Link>
              {dispatchOutcome.visitId && <Link href={`/w/${encodeURIComponent(workspaceId)}/service-visits/${encodeURIComponent(dispatchOutcome.visitId)}`}>{dispatchCopy("查看上门记录", "Open visit")} →</Link>}
              {sourceCallHref && <Link href={sourceCallHref}>{dispatchCopy("返回来电", "Return to call")} →</Link>}
            </div>
          </section>}

          {dispatchOpen && objectKey === "work_order" && (
            <section className="app-card p-5 sm:p-6" aria-labelledby="plan-dispatch-title">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2 id="plan-dispatch-title" className="text-base font-bold text-slate-900">{dispatchCopy("计划与派工", "Plan & dispatch")}</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    {dispatchCopy("核对技师和时段后，创建上门安排、执行任务和必需现场记录。保存时会重新检查排班冲突。", "Review the technician and window to create the visit, execution work and required field records. Schedule conflicts are checked again when saving.")}
                  </p>
                  {sourceCallHref && <Link href={sourceCallHref} className="mt-2 inline-flex text-sm font-semibold text-indigo-700">{dispatchCopy("返回原来电", "Return to the source call")} →</Link>}
                </div>
                <button type="button" onClick={() => setDispatchOpen(false)} className="text-sm font-semibold text-slate-500 hover:text-slate-800">
                  {dispatchCopy("取消", "Cancel")}
                </button>
              </div>
              {dispatchRequested && <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">{suggestion
                ? dispatchCopy("已带入来电中比较的候选时段，尚未创建预约。请核对班次、资质和客户确认结果。", "The proposed window from the call is filled in; no visit has been booked yet. Verify shifts, qualifications and the customer’s confirmation.")
                : dispatchCopy("候选时段链接无效，请重新选择或手动填写。", "The proposed-window link is invalid. Choose a window again or enter it manually.")}</p>}
              {!dispatchOption && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
                <p>{loadingCommands ? dispatchCopy("正在读取可用操作…", "Reading available actions…")
                  : commandsError ? dispatchCopy("无法读取派工权限，请重试。", "Dispatch actions could not be loaded. Try again.")
                    : triageOption ? dispatchCopy("此工单需先受理并进入计划，之后可以确认派工。候选时段会保留。", "Accept this work order for planning before dispatching. The proposed window will stay filled in.")
                      : dispatchCopy("当前账户或工单状态不允许派工。请由有权限的负责人继续处理。", "This account or work order state does not currently allow dispatch. An authorized team member must continue.")}</p>
                {triageOption && <button type="button" className="mt-2 font-semibold underline" disabled={runningCommand !== null} onClick={() => void executeBusinessCommand(triageOption)}>{commandLabel(triageOption, t)}</button>}
                {commandsError && <button type="button" className="mt-2 font-semibold underline" onClick={() => void mutateCommands()}>{dispatchCopy("重试", "Try again")}</button>}
              </div>}
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">
                  {dispatchCopy("技师", "Technician")}
                  <select
                    value={dispatchTechnicianId}
                    disabled={loadingTechnicians || Boolean(techniciansError) || matchingTechnicians.isLoading}
                    aria-busy={loadingTechnicians || matchingTechnicians.isLoading}
                    onChange={(event) => { setDispatchTechnicianId(event.target.value); setDispatchResourceResolved(true); }}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    required
                  >
                    <option value="">{loadingTechnicians || matchingTechnicians.isLoading ? dispatchCopy("正在读取技师…", "Loading technicians…") : dispatchCopy("选择技师", "Select a technician")}</option>
                    {dispatchTechnicians.map((technician) => (
                      <option key={String(technician.id)} value={String(technician.id)}>
                        {String(technician.name ?? technician.id)}
                      </option>
                    ))}
                  </select>
                  {techniciansError && (
                    <button type="button" className="mt-1 block text-xs text-red-600 underline" onClick={() => void reloadTechnicians()}>
                      {dispatchCopy("无法读取技师，请重试", "Unable to load technicians. Retry")}
                    </button>
                  )}
                  {suggestedResource && !matchingTechnicians.isLoading && !dispatchTechnicianId && (matchingTechnicians.error || matchingTechnicians.data) && <span className="mt-1 block text-xs font-normal text-amber-700">{dispatchCopy("候选资源无法唯一匹配到可用技师，请重新选择。", "The proposed resource could not be matched to one available technician. Select a technician.")}</span>}
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  {dispatchCopy("计划开始时间", "Scheduled start")}
                  <input
                    type="datetime-local"
                    value={dispatchStart}
                    onChange={(event) => setDispatchStart(event.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    required
                  />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  {dispatchCopy("计划结束时间", "Scheduled end")}
                  <input
                    type="datetime-local"
                    value={dispatchEnd}
                    onChange={(event) => setDispatchEnd(event.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    required
                  />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  {dispatchCopy("派工备注", "Dispatch notes")} <span className="font-normal text-slate-400">{dispatchCopy("（选填）", "(optional)")}</span>
                  <input
                    value={dispatchNotes}
                    onChange={(event) => setDispatchNotes(event.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </label>
              </div>
              <p className="mt-3 text-xs text-slate-500">{dispatchCopy("显示时区", "Times in")} {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
              {dispatchStart && dispatchEnd && !dispatchWindowValid && <p role="alert" className="mt-2 text-sm text-red-700">{dispatchCopy("结束时间必须晚于开始时间。", "The end must be after the start.")}</p>}
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  disabled={loadingCommands || !dispatchOption || loadingTechnicians || Boolean(techniciansError) || matchingTechnicians.isLoading || !dispatchTechnicianId || !dispatchWindowValid || runningCommand !== null}
                  onClick={() => {
                    if (dispatchOption) void executeBusinessCommand(dispatchOption);
                  }}
                  className="app-button-primary"
                >
                  {runningCommand === "work_order.create_visit" ? <Loader2 size={15} className="animate-spin" /> : <Calendar size={15} />}
                  {dispatchCopy("确认派工", "Dispatch visit")}
                </button>
              </div>
            </section>
          )}

          <div className="grid gap-6 xl:grid-cols-[minmax(320px,.82fr)_minmax(0,1.18fr)] xl:items-start">
            <div className="min-w-0 space-y-4">
              {fieldSectionPanels}

              {/* Parent associations stay close to the record's primary fields. */}
              {parentLinks.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,.03)] sm:p-6">
                  {parentLinks.map((cfg) => (
                    <ParentLinkPanel
                      key={cfg.foreignKey}
                      workspaceId={workspaceId}
                      record={record}
                      config={cfg}
                    />
                  ))}
                </div>
              )}

              <div className="px-1 text-xs text-slate-400">
                <p>{t("workspace.createdAt", { time: formatMetaDate(record.created_at, locale) })}</p>
                <p>{t("workspace.updatedAt", { time: formatMetaDate(record.updated_at, locale) })}</p>
              </div>
            </div>

            <div className="min-w-0 space-y-6">
              {/* Workflow panel: fetches its own workflow data. */}
              <RecordWorkflowPanel
                workspaceId={workspaceId}
                objectKey={objectKey}
                recordId={recordId}
                hideWhenEmpty
              />

              {/* FSM execution requirements are first-class business context.
                  A Visit owns the immutable requirement snapshot; its Work Order
                  receives an aggregate, read-only roll-up across all Visits. */}
              {objectKey === "service_visit" && (
                <ServiceVisitRequiredWorkPanel workspaceId={workspaceId} visitId={recordId} />
              )}
              {objectKey === "work_order" && (
                <WorkOrderDeliverablesPanel workspaceId={workspaceId} workOrderId={recordId} />
              )}

              {/* Related collections, including composition-style child tables. */}
              {related.map((cfg) => (
                <RelatedRecordsPanel
                  key={`${cfg.objectKey}:${cfg.foreignKey}`}
                  workspaceId={workspaceId}
                  parentObjectKey={objectKey}
                  recordId={recordId}
                  config={cfg}
                  currency={typeof record.currency === "string" ? record.currency : undefined}
                />
              ))}

              {/* Activity Timeline (v0.5.1) */}
              {isValidTimelineSubject(objectKey) && (
                <RecordTimelineSection
                  workspaceId={workspaceId}
                  subjectType={objectKey}
                  subjectId={recordId}
                />
              )}
            </div>
          </div>

        </div>
      )}
    </div>
  );
}
