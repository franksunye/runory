"use client";

// ── Mobile Visit Detail Page (v0.5.1) ──
//
// Per v0.5.1 Mobile Field-Work Spec §4.2:
// "Technician opens the Visit and sees customer/site contact context, asset,
//  instructions, and service history allowed by permission."
//
// Fetches:
//   - Visit record:  /api/workspaces/{workspaceId}/objects/service_visit/records/{visitId}
//   - Timeline:      /api/workspaces/{workspaceId}/timeline?subjectType=service_visit&subjectId={visitId}
//   - My Work items:  /api/workspaces/{workspaceId}/my-work  (to find a linked work item)

import { Suspense, useEffect, useState, useCallback, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft, Loader2, AlertTriangle, AlertCircle, RefreshCw,
  Clock, MapPin, User, Wrench, FileText, ClipboardList,
  ChevronRight, Calendar, Phone, Mail, Building2, History, PlayCircle,
  CheckCircle2,
} from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { formatOperationalDate as formatDateTime, readableOperationalLabel } from "@/lib/operational-display";
import { activityPresentation } from "@/lib/activity-display";
import { useFields, useRecordCommands, type MyWorkItem } from "@/lib/api-hooks";
import { commandLabel, commandPlacement, commandTone } from "@/lib/record-commands";
import { resolveCommandIcon } from "@/lib/command-icons";
import { recordStatusPresentation } from "@/lib/record-lifecycle";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import { apiFetch, apiPost } from "@/lib/api-fetch";
import { useSWRConfig } from "swr";
import { VisitFieldRecords } from "@/components/forms/VisitFieldRecords";
import type { RecordCommandOption } from "@runory/platform-core";

export const dynamic = "force-dynamic";

// ── Types ──

type VisitRecord = Record<string, string | number | boolean | null>;

interface TimelineEntry {
  id: string;
  event_type: string;
  occurred_at: string;
  subject_type: string;
  subject_id: string;
  actor_id: string | null;
  summary: string;
  metadata: Record<string, unknown>;
}

interface TimelineResponse {
  entries: TimelineEntry[];
  nextCursor: string | null;
}

interface VisitContext {
  workOrder: VisitRecord | null;
  technician: VisitRecord | null;
  customer: VisitRecord | null;
  contact: VisitRecord | null;
  site: VisitRecord | null;
  asset: VisitRecord | null;
  scheduleEntry: VisitRecord | null;
  serviceReports: VisitRecord[];
}

// ── Helpers ──

function pad(n: number): string {
  return String(n).padStart(2, "0");
}


function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function sameCalendarDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return false;
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

function str(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

function pickFirst(...values: unknown[]): string {
  for (const value of values) {
    const s = str(value).trim();
    if (s) return s;
  }
  return "";
}

function toTimelineSummary(entry: TimelineEntry, locale: string): string {
  // Domain events and their audit counterparts describe the same recorded
  // action. Reuse the factual activity labels, without exposing storage keys.
  const action = entry.event_type.replace(/^audit\./, "");
  const commandActions: Record<string, string> = {
    "visit.travel_started": "visit.start_travel",
    "visit.arrived_on_site": "visit.arrive",
    "visit.work_submitted": "visit.submit_work",
    "visit.completed": "visit.complete",
    "visit.cancelled": "visit.cancel",
    "visit_execution.deliverable_complete": "work_item.complete",
  };
  if (entry.metadata.source === "form" && entry.summary) return entry.summary;
  return activityPresentation({
    action: commandActions[action] ?? action,
    entityType: entry.subject_type,
    actorType: str(entry.metadata.actor_type),
  }, locale).action;
}

function toTimelineRange(entry: TimelineEntry, locale: string): string | null {
  if (entry.metadata.source !== "schedule") return null;
  const start = new Date(str(entry.metadata.start_at));
  const end = new Date(str(entry.metadata.end_at));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) return null;
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).formatRange(start, end);
}

function toTimelineActor(entry: TimelineEntry, technician: VisitRecord | null, technicianName: string, locale: string): string | null {
  // The technician record was already loaded under this page's access scope.
  // Assignment alone does not identify an actor; require the actual user ID.
  const actorType = str(entry.metadata.actor_type);
  if ((!actorType || actorType === "user") && entry.actor_id && entry.actor_id === technician?.user_id) {
    return readableOperationalLabel(technicianName);
  }
  if (!["agent", "system", "api_key", "customer"].includes(actorType)) return null;
  return activityPresentation({ action: entry.event_type, entityType: entry.subject_type, actorType }, locale).actor;
}

function toTimelineSourceLabel(entry: TimelineEntry): string {
  const source = String(entry.metadata?.source ?? entry.event_type.split(".")[0] ?? "");
  switch (source) {
    case "workflow":
      return "Workflow";
    case "audit":
      return "Audit";
    case "form":
      return "Form";
    case "schedule":
      return "Schedule";
    default:
      return source.charAt(0).toUpperCase() + source.slice(1);
  }
}

async function fetchRecordOrNull(
  workspaceId: string,
  objectKey: string,
  recordId: string | null | undefined
): Promise<VisitRecord | null> {
  const id = str(recordId);
  if (!id) return null;
  try {
    const json = await apiFetch<{
      success: boolean;
      data?: VisitRecord | null;
    }>(
      `/api/workspaces/${workspaceId}/objects/${objectKey}/records/${encodeURIComponent(id)}`,
      { cache: "no-store" }
    );
    return json.success ? json.data ?? null : null;
  } catch {
    return null;
  }
}

async function loadVisitContext(
  workspaceId: string,
  visitId: string,
  visit: VisitRecord | null
): Promise<VisitContext> {
  if (!visit) {
    return {
      workOrder: null,
      technician: null,
      customer: null,
      contact: null,
      site: null,
      asset: null,
      scheduleEntry: null,
      serviceReports: [],
    };
  }

  const windowStart = new Date();
  windowStart.setDate(windowStart.getDate() - 30);
  const windowEnd = new Date();
  windowEnd.setDate(windowEnd.getDate() + 30);

  const [workOrder, technician, reportJson, scheduleJson] = await Promise.all([
    fetchRecordOrNull(workspaceId, "work_order", str(visit.work_order_id)),
    fetchRecordOrNull(workspaceId, "technician", str(visit.technician_id)),
    apiFetch<{
      success: boolean;
      data?: VisitRecord[];
    }>(
      `/api/workspaces/${workspaceId}/objects/service_report/records?limit=100`,
      { cache: "no-store" }
    ).catch(() => null),
    apiFetch<{
      success: boolean;
      data?: { entries?: VisitRecord[] };
    }>(
      `/api/workspaces/${workspaceId}/planning/entries?subjectType=service_visit&from=${encodeURIComponent(windowStart.toISOString())}&to=${encodeURIComponent(windowEnd.toISOString())}`,
      { cache: "no-store" }
    ).catch(() => null),
  ]);

  const [customer, contact, site, asset] = await Promise.all([
    fetchRecordOrNull(workspaceId, "company", str(workOrder?.company_id)),
    fetchRecordOrNull(workspaceId, "contact", str(workOrder?.contact_id)),
    fetchRecordOrNull(workspaceId, "service_site", str(workOrder?.service_site_id)),
    fetchRecordOrNull(workspaceId, "asset", str(workOrder?.asset_id)),
  ]);

  const allReports = reportJson?.success && Array.isArray(reportJson.data)
    ? reportJson.data
    : [];
  const serviceReports = allReports.filter(
    (report) =>
      str(report.service_visit_id) === visitId ||
      (workOrder?.id && str(report.work_order_id) === str(workOrder.id))
  );
  const scheduleEntry = scheduleJson?.success && Array.isArray(scheduleJson.data?.entries)
    ? scheduleJson.data.entries.find((entry) => str(entry.subjectId ?? entry.subject_id) === visitId) ?? null
    : null;

  return {
    workOrder,
    technician,
    customer,
    contact,
    site,
    asset,
    scheduleEntry,
    serviceReports,
  };
}

// ── Page (Suspense wrapper) ──

export default function MobileVisitDetailPageWrapper() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-slate-400" />
        </div>
      }
    >
      <MobileVisitDetailPage />
    </Suspense>
  );
}

function MobileVisitDetailPage() {
  const params = useParams();
  const workspaceId = params.workspaceId as string;
  const visitId = params.visitId as string;
  const router = useRouter();
  const { t, locale } = useI18n();
  const {mutate} = useSWRConfig();
  const { data: objectDetail } = useFields(workspaceId, "service_visit");
  const { data: recordCommands, mutate: mutateCommands } = useRecordCommands(
    workspaceId,
    "service_visit",
    visitId
  );

  const [visit, setVisit] = useState<VisitRecord | null>(null);
  const [visitContext, setVisitContext] = useState<VisitContext>({
    workOrder: null,
    technician: null,
    customer: null,
    contact: null,
    site: null,
    asset: null,
    scheduleEntry: null,
    serviceReports: [],
  });
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [workItem, setWorkItem] = useState<MyWorkItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
          void mutate(`/api/workspaces/${encodeURIComponent(workspaceId)}/service-visits/${encodeURIComponent(visitId)}/execution`);
        } else {
          setLoading(true);
        }
        setError(null);

        // Fetch visit record + timeline in parallel.
        const [visitJson, timelineJson] = await Promise.all([
          apiFetch<{
            success: boolean;
            error?: { message: string };
            data?: VisitRecord | null;
          }>(
            `/api/workspaces/${workspaceId}/objects/service_visit/records/${visitId}`,
            { cache: "no-store" }
          ),
          apiFetch<{
            success: boolean;
            data?: TimelineResponse;
          }>(
            `/api/workspaces/${workspaceId}/timeline?subjectType=service_visit&subjectId=${encodeURIComponent(visitId)}`,
            { cache: "no-store" }
          ).catch(() => null),
        ]);

        if (!visitJson.success) {
          throw new Error(visitJson.error?.message ?? t("mobile.errorOccurred"));
        }
        const loadedVisit = visitJson.data ?? null;
        setVisit(loadedVisit);
        setVisitContext(await loadVisitContext(workspaceId, visitId, loadedVisit));

        // Timeline may fail independently without blocking the visit view.
        if (timelineJson?.success) {
          const data = timelineJson.data as TimelineResponse;
          setTimeline(data?.entries ?? []);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : t("mobile.errorOccurred"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [workspaceId, visitId, t, mutate]
  );

  // Separate fetch for the linked work item — non-blocking.
  const loadWorkItem = useCallback(async () => {
    try {
      const json = await apiFetch<{
        success: boolean;
        data?: { items: MyWorkItem[] };
      }>(
        `/api/workspaces/${workspaceId}/my-work`,
        { cache: "no-store" }
      );
      if (!json.success) return;
      const items: MyWorkItem[] = json.data?.items ?? [];
      // Find an active work item referencing this visit as its subject.
      const linked = items.find(
        (i) =>
          i.subject_type === "service_visit" &&
          i.subject_id === visitId &&
          i.status !== "completed" &&
          i.status !== "cancelled"
      );
      setWorkItem(linked ?? null);
    } catch {
      // Non-critical — the work-item link is optional.
    }
  }, [workspaceId, visitId]);

  useEffect(() => {
    void load();
    void loadWorkItem();
  }, [load, loadWorkItem]);

  // ── Visit lifecycle commands (v0.5.1 Spec §4.2) ──
  //
  // The visit status field is governed by named commands:
  //   scheduled → start_travel → en_route → arrive → on_site → complete → completed
  //   (any state) → cancel → cancelled
  //
  // The mobile UI exposes these as contextual action buttons that call the
  // unified command API at /api/workspaces/{id}/commands/{commandType}.

  const [lifecycleExecuting, setLifecycleExecuting] = useState<string | null>(null);
  const [lifecycleToast, setLifecycleToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const executeVisitCommand = useCallback(
    async (option: RecordCommandOption) => {
      if (!visit) return;
      setLifecycleExecuting(option.key);
      setLifecycleToast(null);
      try {
        const json = await apiPost<{ success: boolean; error?: { message: string } }>(
          `/api/workspaces/${workspaceId}/commands/${option.key}`,
          {
            aggregateId: visitId,
            expectedVersion: visit.aggregate_version ?? 1,
          }
        );
        if (!json.success) {
          throw new Error(json.error?.message ?? t("mobile.actionFailed"));
        }
        notifyWorkspaceDataChanged();
        setLifecycleToast({ type: "success", message: t("mobile.actionSuccess") });
        await Promise.all([load(), mutateCommands()]);
      } catch (e) {
        setLifecycleToast({
          type: "error",
          message: e instanceof Error ? e.message : t("mobile.actionFailed"),
        });
      } finally {
        setLifecycleExecuting(null);
      }
    },
    [visit, workspaceId, visitId, load, mutateCommands, t]
  );

  // ── Derived display values ──

  const title = visit ? str(visit.title) || t("mobile.visitTitleDefault") : "";
  const status = visit ? str(visit.status) || "unplanned" : "unplanned";
  const statusPresentation = recordStatusPresentation(
    "service_visit",
    objectDetail?.lifecycle,
    status,
    t
  );

  // Prefer the schedule-backed My Work appointment when present. Demo visit
  // records may carry historical scheduled_* fields, while v0.5.1 Planning/My
  // Work are current-date-safe through schedule entries.
  const timelineSchedule = timeline.find(
    (entry) => entry.metadata?.source === "schedule" && entry.metadata?.start_at
  );
  const scheduledStart = pickFirst(
    visitContext.scheduleEntry?.startAt,
    visitContext.scheduleEntry?.start_at,
    workItem?.due_at,
    timelineSchedule?.metadata?.start_at,
    visit?.scheduled_start
  );
  const rawScheduledEnd = visit ? str(visit.scheduled_end) : "";
  const contextScheduledEnd = pickFirst(
    visitContext.scheduleEntry?.endAt,
    visitContext.scheduleEntry?.end_at,
    timelineSchedule?.metadata?.end_at
  );
  const scheduledEnd = pickFirst(
    contextScheduledEnd,
    scheduledStart && rawScheduledEnd && sameCalendarDay(scheduledStart, rawScheduledEnd)
      ? rawScheduledEnd
      : ""
  );
  const actualStart = visit ? str(visit.actual_start) : "";

  // Availability comes from the Workspace Command Contracts; weight and glyph
  // follow the declared intent / icon token, so a new visit command needs no
  // change here.
  const lifecycleButtons = useMemo(() => {
    if (!visit) return [];
    return recordCommands.map((option) => {
      const primary = commandPlacement(option) === "inline"
        && commandTone(option) !== "danger"
        && option.advancesSpine;
      const tone = commandTone(option);
      return {
        option,
        primary,
        icon: resolveCommandIcon(option),
        style: primary
          ? (tone === "primary"
            ? "bg-indigo-600 text-white active:bg-indigo-700"
            : "bg-slate-900 text-white active:bg-slate-800")
          : "border border-slate-200 bg-white text-slate-500 active:bg-slate-50",
      };
    });
  }, [visit, recordCommands]);
  const actualEnd = visit ? str(visit.actual_end) : "";
  const notes = visit ? str(visit.notes) : "";
  const outcome = visit ? str(visit.outcome) : "";

  // Customer / site / asset context — these may be denormalized onto the visit
  // record or provided via extensions. We read defensively.
  const customerName = pickFirst(visit?.customer_name, visitContext.customer?.name, visitContext.workOrder?.company_name);
  const contactName = pickFirst(visit?.contact_name, visitContext.contact?.name, visitContext.contact?.full_name);
  const contactPhone = pickFirst(visit?.contact_phone, visitContext.contact?.phone);
  const contactEmail = pickFirst(visit?.contact_email, visitContext.contact?.email);
  const siteName = pickFirst(visit?.site_name, visitContext.site?.name);
  const siteAddress = pickFirst(
    visit?.site_address,
    visitContext.site?.address
      ? [
          visitContext.site.address,
          visitContext.site.city,
          visitContext.site.region,
          visitContext.site.postal_code,
        ]
          .map(str)
          .filter(Boolean)
          .join(", ")
      : ""
  );
  const assetName = pickFirst(visit?.asset_name, visitContext.asset?.name);
  const technicianName = pickFirst(
    visit?.technician_name,
    visitContext.technician?.name,
    visitContext.technician?.display_name,
    visitContext.technician?.full_name,
  );
  const workOrderLabel = pickFirst(
    visitContext.workOrder?.title,
    visitContext.workOrder?.work_order_number,
    visit?.work_order_title,
    visit?.work_order_number,
  );
  const instructions = pickFirst(
    visit?.instructions,
    notes,
    visitContext.workOrder?.description,
    visitContext.site?.service_notes,
    visitContext.asset?.notes
  );

  const hasCustomerContext = Boolean(customerName || contactName || contactPhone || contactEmail);
  const hasSiteContext = Boolean(siteName || siteAddress);
  const hasAssetContext = Boolean(assetName);

  return (
    <div className="flex min-h-[100dvh] flex-col">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-slate-100 bg-white/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.back()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 active:bg-slate-100"
            aria-label={t("mobile.visitBack")}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {t("mobile.visitEyebrow")}
            </p>
            <h1 className="mt-0.5 truncate text-base font-bold text-slate-900">
              {title}
            </h1>
          </div>
          <button
            onClick={() => void load(true)}
            disabled={refreshing}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 active:bg-slate-200"
            aria-label={t("workspace.refresh")}
          >
            {refreshing ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <RefreshCw size={18} />
            )}
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 px-4 py-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Loader2 size={28} className="animate-spin text-slate-400" />
            <p className="mt-3 text-xs text-slate-400">{t("mobile.loading")}</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20">
            <AlertTriangle size={28} className="text-red-400" />
            <p className="text-center text-sm text-red-600">{error}</p>
            <button
              onClick={() => void load()}
              className="flex min-h-[44px] items-center rounded-lg border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 active:bg-slate-100"
            >
              {t("mobile.retry")}
            </button>
          </div>
        ) : !visit ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20">
            <AlertCircle size={28} className="text-slate-400" />
            <p className="text-sm text-slate-500">{t("mobile.visitNotFound")}</p>
            <button
              onClick={() => router.push(`/m/w/${workspaceId}`)}
              className="flex min-h-[44px] items-center rounded-lg border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 active:bg-slate-100"
            >
              {t("mobile.tabToday")}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Status & appointment card */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${statusPresentation.dotClass}`} />
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusPresentation.badgeClass}`}
                >
                  {statusPresentation.label}
                </span>
              </div>

              <dl className="mt-3 space-y-2.5">
                {/* Appointment time */}
                <div className="flex items-start gap-3">
                  <dt className="flex w-28 shrink-0 items-center gap-1.5 text-xs text-slate-400">
                    <Calendar size={12} />
                    {t("mobile.visitAppointment")}
                  </dt>
                  <dd className="min-w-0 flex-1 text-sm font-medium text-slate-800">
                    {scheduledStart ? (
                      <>
                        <span className="block">{formatDateLabel(scheduledStart, locale)}</span>
                        <span className="text-slate-500">
                          {formatTime(scheduledStart)}
                          {scheduledEnd ? ` – ${formatTime(scheduledEnd)}` : ""}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>

                {/* Actual times */}
                {actualStart && (
                  <div className="flex items-start gap-3">
                    <dt className="flex w-28 shrink-0 items-center gap-1.5 text-xs text-slate-400">
                      <Clock size={12} />
                      {t("mobile.visitActualTime")}
                    </dt>
                    <dd className="min-w-0 flex-1 text-sm font-medium text-slate-800">
                      {formatTime(actualStart)}
                      {actualEnd ? ` – ${formatTime(actualEnd)}` : ""}
                    </dd>
                  </div>
                )}

                {/* Technician — never print raw resource/user IDs */}
                {technicianName && (
                  <div className="flex items-start gap-3">
                    <dt className="flex w-28 shrink-0 items-center gap-1.5 text-xs text-slate-400">
                      <User size={12} />
                      {t("mobile.visitTechnician")}
                    </dt>
                    <dd className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800">
                      {technicianName}
                    </dd>
                  </div>
                )}

                {/* Related work order — title or number only, never raw id */}
                {workOrderLabel && (
                  <div className="flex items-start gap-3">
                    <dt className="flex w-28 shrink-0 items-center gap-1.5 text-xs text-slate-400">
                      <ClipboardList size={12} />
                      {t("mobile.visitWorkOrder")}
                    </dt>
                    <dd className="min-w-0 flex-1 text-sm font-medium text-slate-800">
                      {workOrderLabel}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            <VisitFieldRecords key={workspaceId + "/" + visitId} workspaceId={workspaceId} visitId={visitId} technicianUserId={str(visitContext.technician?.user_id)} />

            {/* Start work execution link */}
            {workItem && !(workItem.instance_id.startsWith("visit_execution:") && workItem.form_binding_id) && (
              <Link
                href={`/m/w/${workspaceId}/work/${workItem.id}`}
                className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm active:bg-indigo-700"
              >
                <span className="flex items-center gap-2">
                  <PlayCircle size={18} />
                  {t("mobile.visitStartWork")}
                </span>
                <ChevronRight size={18} />
              </Link>
            )}

            {/* Visit lifecycle command buttons (v0.5.1 Spec §4.2) */}
            {lifecycleButtons.length > 0 && (
              <div className="space-y-2">
                {lifecycleButtons
                  .filter((btn) => btn.primary)
                  .map((btn) => {
                  const Icon = btn.icon;
                  const isExecuting = lifecycleExecuting === btn.option.key;
                  return (
                    <button
                      key={btn.option.key}
                      onClick={() => void executeVisitCommand(btn.option)}
                      disabled={!!lifecycleExecuting}
                      className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm transition active:scale-[0.98] disabled:opacity-50 ${btn.style}`}
                    >
                      {isExecuting ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <Icon size={18} />
                      )}
                      {commandLabel(btn.option, t)}
                    </button>
                  );
                })}
                {lifecycleButtons
                  .filter((btn) => !btn.primary)
                  .map((btn) => {
                  const Icon = btn.icon;
                  const isExecuting = lifecycleExecuting === btn.option.key;
                  return (
                    <button
                      key={btn.option.key}
                      onClick={() => void executeVisitCommand(btn.option)}
                      disabled={!!lifecycleExecuting}
                      className={`flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition active:scale-[0.98] disabled:opacity-50 ${btn.style}`}
                    >
                      {isExecuting ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Icon size={14} />
                      )}
                      {commandLabel(btn.option, t)}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Lifecycle toast */}
            {lifecycleToast && (
              <div
                className={`fixed left-1/2 top-4 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold text-white shadow-lg ${
                  lifecycleToast.type === "success" ? "bg-green-600" : "bg-red-600"
                }`}
                style={{ top: "calc(env(safe-area-inset-top) + 16px)" }}
              >
                {lifecycleToast.type === "success" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                {lifecycleToast.message}
              </div>
            )}

            {/* Customer / contact context */}
            {hasCustomerContext && (
              <ContextCard
                icon={Building2}
                title={t("mobile.visitCustomerContext")}
              >
                {customerName && (
                  <ContextRow label={t("mobile.visitCustomer")}>
                    {customerName}
                  </ContextRow>
                )}
                {contactName && (
                  <ContextRow label={t("mobile.visitContact")}>
                    {contactName}
                  </ContextRow>
                )}
                {contactPhone && (
                  <a
                    href={`tel:${contactPhone}`}
                    className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 -mx-3 text-sm font-medium text-indigo-600 active:bg-indigo-50"
                  >
                    <Phone size={14} />
                    {contactPhone}
                  </a>
                )}
                {contactEmail && (
                  <a
                    href={`mailto:${contactEmail}`}
                    className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 -mx-3 text-sm font-medium text-indigo-600 active:bg-indigo-50"
                  >
                    <Mail size={14} />
                    {contactEmail}
                  </a>
                )}
              </ContextCard>
            )}

            {/* Site context */}
            {hasSiteContext && (
              <ContextCard
                icon={MapPin}
                title={t("mobile.visitSiteContext")}
              >
                {siteName && (
                  <ContextRow label={t("mobile.visitSiteName")}>
                    {siteName}
                  </ContextRow>
                )}
                {siteAddress && (
                  <ContextRow label={t("mobile.visitSiteAddress")}>
                    {siteAddress}
                  </ContextRow>
                )}
              </ContextCard>
            )}

            {/* Asset context */}
            {hasAssetContext && (
              <ContextCard
                icon={Wrench}
                title={t("mobile.visitAsset")}
              >
                <ContextRow label={t("mobile.visitAssetName")}>
                  {assetName}
                </ContextRow>
              </ContextCard>
            )}

            {/* Instructions */}
            {instructions && (
              <ContextCard
                icon={FileText}
                title={t("mobile.visitInstructions")}
              >
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-600">
                  {instructions}
                </p>
              </ContextCard>
            )}

            {/* Outcome */}
            {outcome && (
              <ContextCard
                icon={CheckCircle2}
                title={t("mobile.visitOutcome")}
              >
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-600">
                  {outcome}
                </p>
              </ContextCard>
            )}

            {/* Service reports / evidence */}
            {visitContext.serviceReports.length > 0 && (
              <ContextCard
                icon={FileText}
                title={t("workspace.nav.objectServiceReport")}
              >
                <div className="space-y-3">
                  {visitContext.serviceReports.map((report) => {
                    const photos = str(report.photos)
                      .split(",")
                      .map((p) => p.trim())
                      .filter(Boolean);
                    return (
                      <div
                        key={str(report.id)}
                        className="rounded-lg border border-slate-100 bg-slate-50 p-3"
                      >
                        <p className="text-sm font-bold text-slate-800">
                          {pickFirst(report.summary, t("workspace.nav.objectServiceReport"))}
                        </p>
                        {report.resolution && (
                          <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-600">
                            {str(report.resolution)}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-500">
                          {report.customer_signature && (
                            <span className="rounded-full bg-white px-2 py-1">
                              {t("mobile.visitContact")}: {str(report.customer_signature)}
                            </span>
                          )}
                          {photos.length > 0 && (
                            <span className="rounded-full bg-white px-2 py-1">
                              {t("forms.blockEvidence")}: {photos.length}
                            </span>
                          )}
                          {report.completed_at && (
                            <span className="rounded-full bg-white px-2 py-1">
                              {formatDateTime(str(report.completed_at), locale)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </ContextCard>
            )}

            {/* Service history / timeline */}
            <div>
              <div className="mb-3 flex items-center gap-2 px-1">
                <History size={16} className="text-slate-400" />
                <h2 className="text-sm font-bold text-slate-700">
                  {t("mobile.visitServiceHistory")}
                </h2>
              </div>

              {timeline.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                  <p className="text-xs text-slate-400">
                    {t("mobile.visitNoHistory")}
                  </p>
                </div>
              ) : (
                <div className="relative">
                  {/* Vertical line */}
                  <div className="absolute bottom-0 left-[7px] top-2 w-0.5 bg-slate-200" />
                  <ol className="space-y-3">
                    {timeline.map((entry) => {
                      const actorName = toTimelineActor(entry, visitContext.technician, technicianName, locale);
                      const scheduleRange = toTimelineRange(entry, locale);
                      return <li key={entry.id} className="relative pl-8">
                        <div className="absolute left-0 top-1.5 h-4 w-4 rounded-full border-2 border-white bg-slate-300" />
                        <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                          <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 flex-1 break-words text-xs font-semibold text-slate-700">
                              {toTimelineSummary(entry, locale)}
                            </p>
                            <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-slate-400">
                              {toTimelineSourceLabel(entry)}
                            </span>
                          </div>
                          {scheduleRange && (
                            <p className="mt-1 text-xs text-slate-600">{scheduleRange}</p>
                          )}
                          <p className="mt-1 text-[11px] text-slate-400">
                            {formatDateTime(entry.occurred_at, locale)}
                            {actorName ? ` · ${actorName}` : ""}
                          </p>
                        </div>
                      </li>;
                    })}
                  </ol>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Reusable context card ──

interface ContextCardProps {
  icon: typeof Building2;
  title: string;
  children: React.ReactNode;
}

function ContextCard({ icon: Icon, title, children }: ContextCardProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-2">
        <Icon size={16} className="text-slate-400" />
        <h3 className="text-sm font-bold text-slate-700">{title}</h3>
      </div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function ContextRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <dt className="w-20 shrink-0 text-xs text-slate-400">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm font-medium text-slate-700">
        {children}
      </dd>
    </div>
  );
}
