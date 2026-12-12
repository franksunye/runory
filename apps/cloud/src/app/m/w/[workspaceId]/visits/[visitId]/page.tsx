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

import { Suspense, useEffect, useState, useCallback, useRef, useId, type CSSProperties, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft, Loader2, AlertTriangle, AlertCircle, RefreshCw,
  MapPin, FileText, ClipboardList,
  ChevronDown, ChevronRight, Calendar, Phone, Mail, Building2, History, PlayCircle,
  CheckCircle2, MoreHorizontal, X,
} from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { formatOperationalDate as formatDateTime, readableOperationalLabel } from "@/lib/operational-display";
import { activityPresentation } from "@/lib/activity-display";
import { useFields, useRecordCommands, type MyWorkItem } from "@/lib/api-hooks";
import { commandLabel, commandPlacement, commandReasonPrompt, commandTone } from "@/lib/record-commands";
import { resolveCommandIcon } from "@/lib/command-icons";
import { recordStatusPresentation } from "@/lib/record-lifecycle";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import { ApiFetchError, apiFetch, apiPost } from "@/lib/api-fetch";
import useSWR, { useSWRConfig } from "swr";
import { VisitFieldRecords } from "@/components/forms/VisitFieldRecords";
import UserAvatar from "@/components/UserAvatar";
import type { RecordCommandOption } from "@runory/platform-core";
import styles from "./visit.module.css";
import { dayKey } from "@/components/mobile/reading-data";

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
  const { workspaceId, visitId } = useParams<{ workspaceId: string; visitId: string }>();
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-slate-400" />
        </div>
      }
    >
      <MobileVisitDetailPage key={`${workspaceId}/${visitId}`} />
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
  const { data: recordCommands, error: commandsError, isLoading: commandsLoading, mutate: mutateCommands } = useRecordCommands(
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
  const [timelineError, setTimelineError] = useState(false);
  const [workItem, setWorkItem] = useState<MyWorkItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lifecycleExecuting, setLifecycleExecuting] = useState<string | null>(null);
  const [lifecycleToast, setLifecycleToast] = useState<{ type: "success" | "error"; message: string; scheduleConflict?: boolean } | null>(null);
  const [actionSheet, setActionSheet] = useState<"more" | RecordCommandOption | null>(null);
  const [commandReason, setCommandReason] = useState("");
  const commandInFlight = useRef(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const mounted = useRef(true);
  const loadSequence = useRef(0);
  const workSequence = useRef(0);

  const clearVisitState = useCallback(() => {
    loadSequence.current += 1;
    workSequence.current += 1;
    setLoading(false);
    setRefreshing(false);
    setVisit(null);
    setVisitContext({ workOrder: null, technician: null, customer: null, contact: null, site: null, asset: null, scheduleEntry: null, serviceReports: [] });
    setWorkItem(null);
    setTimeline([]);
    setTimelineError(false);
    setActionSheet(null);
    setCommandReason("");
    setLifecycleToast(null);
  }, []);

  const load = useCallback(
    async (isRefresh = false) => {
      const sequence = ++loadSequence.current;
      const current = () => mounted.current && sequence === loadSequence.current;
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

        if (!current()) return;
        if (!visitJson.success) {
          throw new Error(visitJson.error?.message ?? t("mobile.errorOccurred"));
        }
        const loadedVisit = visitJson.data ?? null;
        const context = await loadVisitContext(workspaceId, visitId, loadedVisit);
        if (!current()) return;
        setVisit(loadedVisit);
        setVisitContext(context);

        // A failed history read must not supply an old appointment fallback.
        setTimelineError(!timelineJson?.success);
        setTimeline(timelineJson?.success ? timelineJson.data?.entries ?? [] : []);
      } catch (e) {
        if (!current()) return;
        setActionSheet(null);
        setCommandReason("");
        if (e instanceof ApiFetchError && [401, 403, 404].includes(e.status)) clearVisitState();
        setError(e instanceof Error ? e.message : t("mobile.errorOccurred"));
      } finally {
        if (current()) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [workspaceId, visitId, t, mutate, clearVisitState]
  );

  // Separate fetch for the linked work item — non-blocking.
  const loadWorkItem = useCallback(async () => {
    const sequence = ++workSequence.current;
    const current = () => mounted.current && sequence === workSequence.current;
    try {
      const json = await apiFetch<{
        success: boolean;
        data?: { items: MyWorkItem[] };
      }>(
        `/api/workspaces/${workspaceId}/my-work`,
        { cache: "no-store" }
      );
      if (!current()) return;
      if (!json.success) { setWorkItem(null); return; }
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
      // The entry is optional, but a failed read must not retain a stale link.
      if (current()) setWorkItem(null);
    }
  }, [workspaceId, visitId]);

  useEffect(() => {
    mounted.current = true;
    void load();
    void loadWorkItem();
    return () => {
      mounted.current = false;
      loadSequence.current += 1;
      workSequence.current += 1;
    };
  }, [load, loadWorkItem]);

  // ── Visit lifecycle commands (v0.5.1 Spec §4.2) ──
  //
  // The visit status field is governed by named commands:
  //   scheduled → start_travel → en_route → arrive → on_site → complete → completed
  //   (any state) → cancel → cancelled
  //
  // The mobile UI exposes these as contextual action buttons that call the
  // unified command API at /api/workspaces/{id}/commands/{commandType}.


  const executeVisitCommand = useCallback(
    async (option: RecordCommandOption, reason?: string) => {
      const allowed = recordCommands.find((command) => command.key === option.key);
      if (!mounted.current || !visit || error || commandsError || !allowed || commandInFlight.current || (allowed.requiresReason && !reason?.trim())) return;
      commandInFlight.current = true;
      setLifecycleExecuting(option.key);
      setLifecycleToast(null);
      try {
        const json = await apiPost<{ success: boolean; error?: { message: string } }>(
          `/api/workspaces/${workspaceId}/commands/${allowed.key}`,
          {
            ...allowed.input,
            aggregateId: visitId,
            expectedVersion: visit.aggregate_version ?? 1,
            ...(reason?.trim() ? { reason: reason.trim(), completionReason: reason.trim() } : {}),
          }
        );
        if (!json.success) {
          throw new Error(json.error?.message ?? t("mobile.actionFailed"));
        }
        notifyWorkspaceDataChanged();
        if (!mounted.current) return;
        setActionSheet(null);
        setLifecycleToast({ type: "success", message: t("mobile.actionSuccess") });
        await Promise.all([load(true), loadWorkItem(), mutateCommands()]);
      } catch (e) {
        if (!mounted.current) return;
        if (e instanceof ApiFetchError && [401, 403, 404].includes(e.status)) {
          clearVisitState();
          setError(e.message);
          void mutateCommands();
        }
        setLifecycleToast({ type: "error", message: e instanceof Error ? e.message : t("mobile.actionFailed"),
          scheduleConflict: e instanceof ApiFetchError && (e.code === "SCHEDULE_CONFLICT" || e.message.startsWith("SCHEDULE_CONFLICT:")) });
      } finally {
        commandInFlight.current = false;
        if (mounted.current) setLifecycleExecuting(null);
      }
    },
    [visit, error, commandsError, recordCommands, workspaceId, visitId, load, loadWorkItem, mutateCommands, clearVisitState, t]
  );

  const requestVisitCommand = (option: RecordCommandOption) => {
    const allowed = recordCommands.find((command) => command.key === option.key);
    if (!visit || error || commandsError || commandsLoading || !allowed || commandInFlight.current) return;
    setLifecycleToast(null);
    setCommandReason("");
    if (allowed.requiresReason || commandTone(allowed) === "danger") {
      setActionSheet(allowed);
      return;
    }
    setActionSheet(null);
    void executeVisitCommand(allowed);
  };

  // ── Derived display values ──

  const title = visit ? str(visit.title) || t("mobile.visitTitleDefault") : "";
  const status = visit ? str(visit.status) || "unplanned" : "unplanned";
  const statusPresentation = recordStatusPresentation(
    "service_visit",
    objectDetail?.lifecycle,
    status,
    t
  );

  // Prefer the current schedule. A work item's due_at is a deadline, so it
  // must never become an appointment when scheduling context is unavailable.
  const timelineSchedule = timeline.find(
    (entry) => entry.metadata?.source === "schedule" && entry.metadata?.start_at
  );
  const scheduledStart = pickFirst(
    visitContext.scheduleEntry?.startAt,
    visitContext.scheduleEntry?.start_at,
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
  const primaryCommand = recordCommands.find((option) =>
    commandPlacement(option) === "inline" && commandTone(option) === "primary"
  );
  const moreCommands = recordCommands.filter((option) => option !== primaryCommand);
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
  const technicianAvatar = pickFirst(
    visitContext.technician?.user_id_avatar_url,
    visitContext.technician?.avatar_url,
    str(visitContext.technician?.resource_id) &&
      str(visitContext.technician?.resource_id) === str(visitContext.scheduleEntry?.resourceId ?? visitContext.scheduleEntry?.resource_id)
      ? visitContext.scheduleEntry?.resourceAvatarUrl ?? visitContext.scheduleEntry?.resource_avatar_url
      : ""
  );
  const showStartWork = Boolean(workItem && !(workItem.instance_id.startsWith("visit_execution:") && workItem.form_binding_id));
  const hasMoreActions = showStartWork || moreCommands.length > 0;
  const planningParams = new URLSearchParams();
  if (scheduledStart && Number.isFinite(Date.parse(scheduledStart))) planningParams.set("date", dayKey(new Date(scheduledStart)));
  const showDock = Boolean(visit && !loading && !error && (commandsLoading || commandsError || primaryCommand || hasMoreActions));
  const pendingCommand = actionSheet && actionSheet !== "more"
    ? recordCommands.find((option) => option.key === actionSheet.key) ?? null
    : null;
  const reasonPrompt = pendingCommand ? commandReasonPrompt(pendingCommand, t) : null;
  const busy = Boolean(lifecycleExecuting || refreshing);
  const PrimaryIcon = primaryCommand ? resolveCommandIcon(primaryCommand) : null;
  const zh = locale === "zh";
  const hasWorkDetails = Boolean(workOrderLabel || assetName || instructions || actualStart || outcome);

  useEffect(() => {
    const dock = dockRef.current;
    if (!dock || !showDock) {
      setDockHeight(0);
      return;
    }
    const update = () => setDockHeight(Math.ceil(dock.getBoundingClientRect().height));
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [showDock]);

  useEffect(() => {
    setActionSheet(null);
    setCommandReason("");
    setLifecycleToast(null);
  }, [workspaceId, visitId]);

  useEffect(() => {
    if (actionSheet && (!visit || error || commandsError || (actionSheet !== "more" && !commandsLoading && !pendingCommand))) {
      setActionSheet(null);
      setCommandReason("");
    }
  }, [actionSheet, visit, error, commandsError, commandsLoading, pendingCommand]);

  const refresh = () => {
    void load(true);
    void loadWorkItem();
    void mutateCommands();
  };

  return (
    <div className={styles.page} style={{ "--visit-dock-height": `${dockHeight}px` } as CSSProperties}>
      <header className={`sticky ${styles.header}`}>
        <button type="button" onClick={() => {
          if (window.history.length > 1) router.back();
          else router.replace(`/m/w/${workspaceId}`);
        }} className={styles.backButton} aria-label={t("mobile.visitBack")}>
          <ArrowLeft size={19} aria-hidden />
          <span>{t("mobile.visitBack")}</span>
        </button>
        <button type="button" onClick={refresh} disabled={busy} className={styles.iconButton} aria-label={t("workspace.refresh")}>
          {refreshing ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <RefreshCw size={18} aria-hidden />}
        </button>
      </header>

      <div className={styles.content}>
        {loading ? (
          <div className={styles.pageState} role="status">
            <Loader2 size={28} className="animate-spin" aria-hidden />
            <p>{t("mobile.loading")}</p>
          </div>
        ) : error ? (
          <div className={styles.pageState} role="alert">
            <AlertTriangle size={28} aria-hidden />
            <p>{error}</p>
            <button type="button" onClick={() => void load()} className={styles.secondaryButton}>{t("mobile.retry")}</button>
          </div>
        ) : !visit ? (
          <div className={styles.pageState}>
            <AlertCircle size={28} aria-hidden />
            <p>{t("mobile.visitNotFound")}</p>
            <Link href={`/m/w/${workspaceId}`} className={styles.secondaryButton}>{t("mobile.todayTitle")}</Link>
          </div>
        ) : (
          <>
            <div className={styles.eyebrow}>
              <span>{t("mobile.visitEyebrow")}</span>
              <span className={`${styles.status} ${statusPresentation.badgeClass}`}>
                <span className={`${styles.statusDot} ${statusPresentation.dotClass}`} aria-hidden />
                {statusPresentation.label}
              </span>
            </div>
            <h1 className={styles.title}>{title}</h1>

            {(hasCustomerContext || hasSiteContext) && (
              <section className={`${styles.card} ${styles.customerCard}`} aria-label={`${t("mobile.visitCustomerContext")} · ${t("mobile.visitSiteContext")}`}>
                {(customerName || siteName) && (
                  <div className={styles.customerHeading}>
                    <span className={styles.customerGlyph}><Building2 size={18} aria-hidden /></span>
                    <div>
                      <h2 className={styles.customerName}>{customerName || siteName}</h2>
                      {customerName && siteName && <p className={styles.siteName}>{siteName}</p>}
                    </div>
                  </div>
                )}
                {siteAddress && (
                  <div className={styles.address}>
                    <MapPin size={17} aria-hidden />
                    <p>{siteAddress}</p>
                  </div>
                )}
                {(contactName || contactPhone || contactEmail) && (
                  <div className={styles.contact}>
                    <div className={styles.contactIdentity}>
                      <p className={styles.label}>{t("mobile.visitContact")}</p>
                      {contactName && <p className={styles.contactName}>{contactName}</p>}
                    </div>
                    {contactPhone && <a href={`tel:${contactPhone}`} className={styles.contactAction} aria-label={`${zh ? "致电" : "Call"} ${contactName || contactPhone}: ${contactPhone}`} title={contactPhone}><Phone size={18} aria-hidden /></a>}
                    {contactEmail && <a href={`mailto:${contactEmail}`} className={styles.contactAction} aria-label={`${zh ? "发送邮件" : "Email"} ${contactName || contactEmail}: ${contactEmail}`} title={contactEmail}><Mail size={18} aria-hidden /></a>}
                  </div>
                )}
              </section>
            )}

            <section className={`${styles.card} ${styles.appointmentCard}`} aria-label={t("mobile.visitAppointment")}>
              <div className={styles.infoRow}>
                <span className={styles.infoIcon}><Calendar size={20} aria-hidden /></span>
                <div className={styles.infoContent}>
                  <p className={styles.label}>{t("mobile.visitAppointment")}</p>
                  {scheduledStart ? (
                    <div className={styles.appointment}>
                      <time className={styles.infoValue} dateTime={scheduledStart}>{formatDateLabel(scheduledStart, locale)}</time>
                      <span className={styles.appointmentTime}>
                        {formatTime(scheduledStart)}
                        {scheduledEnd && <> – {!sameCalendarDay(scheduledStart, scheduledEnd) && `${formatDateLabel(scheduledEnd, locale)} `}{formatTime(scheduledEnd)}</>}
                      </span>
                    </div>
                  ) : <p className={styles.infoValue}>—</p>}
                </div>
              </div>
              {technicianName && (
                <div className={styles.infoRow}>
                  <span className={styles.infoIcon}><UserAvatar name={technicianName} avatarUrl={technicianAvatar} size="md" className={styles.avatar} /></span>
                  <div className={styles.infoContent}>
                    <p className={styles.label}>{t("mobile.visitTechnician")}</p>
                    <p className={styles.infoValue}>{technicianName}</p>
                  </div>
                </div>
              )}
            </section>

            <FieldRecordsSection key={`${workspaceId}/${visitId}`} workspaceId={workspaceId} visitId={visitId} technicianUserId={str(visitContext.technician?.user_id)} />

            {hasWorkDetails && (
              <VisitSection id="visit-work-details" icon={FileText} title={zh ? "作业详情" : "Work details"} subtitle={[str(visitContext.workOrder?.work_order_number), assetName].filter(Boolean).join(" · ")}>
                <dl className={styles.detailsList}>
                  {workOrderLabel && (
                    <div>
                      <dt>{t("mobile.visitWorkOrder")}</dt>
                      <dd>{visitContext.workOrder?.id
                        ? <Link href={`/m/w/${encodeURIComponent(workspaceId)}/work-orders/${encodeURIComponent(str(visitContext.workOrder.id))}`}>{workOrderLabel}<ChevronRight size={14} aria-hidden /></Link>
                        : workOrderLabel}</dd>
                    </div>
                  )}
                  {assetName && <div><dt>{t("mobile.visitAsset")}</dt><dd>{assetName}</dd></div>}
                  {instructions && <div><dt>{t("mobile.visitInstructions")}</dt><dd className={styles.bodyCopy}>{instructions}</dd></div>}
                  {actualStart && <div><dt>{t("mobile.visitActualTime")}</dt><dd>{formatDateLabel(actualStart, locale)} · {formatTime(actualStart)}{actualEnd && <> – {!sameCalendarDay(actualStart, actualEnd) && `${formatDateLabel(actualEnd, locale)} `}{formatTime(actualEnd)}</>}</dd></div>}
                  {outcome && <div><dt>{t("mobile.visitOutcome")}</dt><dd className={styles.bodyCopy}>{outcome}</dd></div>}
                </dl>
              </VisitSection>
            )}

            {visitContext.serviceReports.length > 0 && (
              <VisitSection id="visit-service-reports" icon={FileText} title={t("workspace.nav.objectServiceReport")} subtitle={zh ? `${visitContext.serviceReports.length} 份报告` : `${visitContext.serviceReports.length} ${visitContext.serviceReports.length === 1 ? "report" : "reports"}`}>
                <div className={styles.reports}>
                  {visitContext.serviceReports.map((report) => {
                    const photos = str(report.photos).split(",").map((photo) => photo.trim()).filter(Boolean);
                    return <article key={str(report.id)} className={styles.report}>
                      <h3>{pickFirst(report.summary, t("workspace.nav.objectServiceReport"))}</h3>
                      {report.resolution && <p className={styles.bodyCopy}>{str(report.resolution)}</p>}
                      <div className={styles.reportMeta}>
                        {report.customer_signature && <span>{t("mobile.visitContact")}: {str(report.customer_signature)}</span>}
                        {photos.length > 0 && <span>{t("forms.blockEvidence")}: {photos.length}</span>}
                        {report.completed_at && <time dateTime={str(report.completed_at)}>{formatDateTime(str(report.completed_at), locale)}</time>}
                      </div>
                    </article>;
                  })}
                </div>
              </VisitSection>
            )}

            <VisitSection id="visit-service-history" icon={History} title={t("mobile.visitServiceHistory")} subtitle={timelineError ? (zh ? "暂时无法读取历史" : "History could not be loaded") : timeline.length ? (zh ? `${timeline.length} 条记录` : `${timeline.length} ${timeline.length === 1 ? "event" : "events"}`) : t("mobile.visitNoHistory")}>
              {timelineError ? <div className={styles.sectionError} role="status"><p>{zh ? "无法读取服务历史。" : "Service history could not be loaded."}</p><button type="button" onClick={refresh} disabled={busy} className={styles.secondaryButton}>{t("mobile.retry")}</button></div>
                : timeline.length === 0 ? <p className={styles.emptyCopy}>{t("mobile.visitNoHistory")}</p>
                : <ol className={styles.timeline}>{timeline.map((entry) => {
                  const actorName = toTimelineActor(entry, visitContext.technician, technicianName, locale);
                  const scheduleRange = toTimelineRange(entry, locale);
                  return <li key={entry.id}>
                    <span className={styles.timelineDot} aria-hidden><CheckCircle2 size={13} /></span>
                    <div className={styles.timelineContent}>
                      <div className={styles.timelineHeading}><p>{toTimelineSummary(entry, locale)}</p><span>{toTimelineSourceLabel(entry)}</span></div>
                      {scheduleRange && <p className={styles.timelineRange}>{scheduleRange}</p>}
                      <p className={styles.timelineTime}><time dateTime={entry.occurred_at}>{formatDateTime(entry.occurred_at, locale)}</time>{actorName ? ` · ${actorName}` : ""}</p>
                    </div>
                  </li>;
                })}</ol>}
            </VisitSection>
          </>
        )}
      </div>

      {showDock && (
        <div ref={dockRef} className={styles.actionDock} role="region" aria-label={t("mobile.workItemActions")}>
          {commandsError ? <div className={styles.dockMessage} role="status"><p>{zh ? "暂时无法读取可用操作。" : "Visit actions could not be loaded."}</p><button type="button" onClick={() => void mutateCommands()} className={styles.secondaryButton}>{t("mobile.retry")}</button></div>
            : commandsLoading ? <p className={styles.dockLoading} role="status"><Loader2 size={18} className="animate-spin" aria-hidden />{t("mobile.loading")}</p>
            : <>
              {primaryCommand && PrimaryIcon && <button type="button" className={styles.primaryButton} onClick={() => requestVisitCommand(primaryCommand)} disabled={busy} data-command={primaryCommand.key}>
                {lifecycleExecuting === primaryCommand.key ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <PrimaryIcon size={18} aria-hidden />}
                <span>{commandLabel(primaryCommand, t)}</span>
              </button>}
              {hasMoreActions && <button type="button" className={primaryCommand ? styles.moreButton : styles.moreOnlyButton} onClick={() => { setLifecycleToast(null); setActionSheet("more"); }} disabled={busy} aria-label={t("workspace.moreActions")} aria-haspopup="dialog" aria-expanded={Boolean(actionSheet)}>
                <MoreHorizontal size={21} aria-hidden />{!primaryCommand && <span>{t("workspace.moreActions")}</span>}
              </button>}
            </>}
        </div>
      )}

      {lifecycleToast && !actionSheet && <div className={`${styles.feedback} ${lifecycleToast.type === "error" ? styles.feedbackError : ""}`} role={lifecycleToast.type === "error" ? "alert" : "status"}>
        {lifecycleToast.type === "success" ? <CheckCircle2 size={17} aria-hidden /> : <AlertTriangle size={17} aria-hidden />}
        <div><p>{lifecycleToast.message}</p>
          {lifecycleToast.scheduleConflict && <>
            <p>{zh ? "请调度员确认或重新安排此次上门。" : "Ask dispatch to confirm or reschedule this visit."}</p>
            <Link className="inline-flex min-h-11 items-center font-semibold underline" href={`/m/w/${encodeURIComponent(workspaceId)}/schedule?${planningParams}`}>
              {zh ? "查看日程" : "View schedule"}
            </Link>
          </>}
        </div>
        <button type="button" onClick={() => setLifecycleToast(null)} aria-label={t("workspace.dismiss")}><X size={17} aria-hidden /></button>
      </div>}

      {actionSheet && <VisitBottomSheet title={pendingCommand ? commandLabel(pendingCommand, t) : (zh ? "上门操作" : "Visit actions")} closeLabel={zh ? "关闭" : "Close"} busy={Boolean(lifecycleExecuting)} onClose={() => { setActionSheet(null); setCommandReason(""); }}>
        {pendingCommand ? (
          <form onSubmit={(event) => { event.preventDefault(); void executeVisitCommand(pendingCommand, commandReason); }} className={styles.confirmForm}>
            <p className={styles.bodyCopy}>{zh ? "请确认后继续此操作。" : "Please confirm before continuing."}</p>
            {reasonPrompt && <div className={styles.reasonField}><label htmlFor="visit-command-reason">{reasonPrompt}</label><textarea id="visit-command-reason" value={commandReason} onChange={(event) => setCommandReason(event.target.value)} required rows={4} autoFocus disabled={Boolean(lifecycleExecuting)} /></div>}
            {lifecycleToast?.type === "error" && <p className={styles.confirmError} role="alert">{lifecycleToast.message}</p>}
            <div className={styles.confirmActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => { setActionSheet(null); setCommandReason(""); }} disabled={Boolean(lifecycleExecuting)}>{t("workspace.cancel")}</button>
              <button type="submit" className={`${styles.primaryButton} ${commandTone(pendingCommand) === "danger" ? styles.dangerButton : ""}`} disabled={Boolean(lifecycleExecuting || commandsError || (pendingCommand.requiresReason && !commandReason.trim()))}>
                {lifecycleExecuting && <Loader2 size={17} className="animate-spin" aria-hidden />}{commandLabel(pendingCommand, t)}
              </button>
            </div>
          </form>
        ) : <div className={styles.sheetActions}>
          {showStartWork && workItem && <Link href={`/m/w/${encodeURIComponent(workspaceId)}/work/${encodeURIComponent(workItem.id)}`} className={styles.sheetAction} onClick={() => setActionSheet(null)}><PlayCircle size={18} aria-hidden /><span>{t("mobile.visitStartWork")}</span><ChevronRight size={16} aria-hidden /></Link>}
          {moreCommands.map((option) => {
            const Icon = resolveCommandIcon(option);
            return <button type="button" key={option.key} onClick={() => requestVisitCommand(option)} disabled={busy || Boolean(commandsError)} className={`${styles.sheetAction} ${commandTone(option) === "danger" ? styles.dangerAction : ""}`} data-command={option.key}><Icon size={18} aria-hidden /><span>{commandLabel(option, t)}</span></button>;
          })}
        </div>}
      </VisitBottomSheet>}
    </div>
  );
}

function VisitSection({ id, icon: Icon, title, subtitle, children }: {
  id: string; icon: typeof Building2; title: string; subtitle?: string; children: ReactNode;
}) {
  return <details id={id} className={`${styles.card} ${styles.section}`}>
    <summary><span className={styles.sectionGlyph}><Icon size={18} aria-hidden /></span><span className={styles.sectionHeading}><h2>{title}</h2>{subtitle && <span className={styles.sectionSubtitle}>{subtitle}</span>}</span><ChevronDown size={16} className={styles.chevron} aria-hidden /></summary>
    <div className={styles.sectionBody}>{children}</div>
  </details>;
}

function FieldRecordsSection({ workspaceId, visitId, technicianUserId }: { workspaceId: string; visitId: string; technicianUserId: string }) {
  const { locale, t } = useI18n();
  const zh = locale === "zh";
  // The existing renderer uses the same SWR key, so the summary and full
  // receipt share one permission-checked response and its loading/error state.
  const { data, error, isLoading } = useSWR<{ requirements: { id: string }[] }>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/service-visits/${encodeURIComponent(visitId)}/execution`,
  );
  const [expanded, setExpanded] = useState<boolean | undefined>();
  const count = data?.requirements.length;
  const subtitle = error ? (zh ? "暂时无法读取现场记录" : "Field record could not be loaded")
    : isLoading || count === undefined ? t("mobile.loading")
    : count === 0 ? (zh ? "未分派表单" : "No form assigned")
    : zh ? `${count} 份表单` : `${count} ${count === 1 ? "form" : "forms"}`;
  return <details id="visit-field-records" className={`${styles.card} ${styles.section}`} open={expanded ?? Boolean(error || count)} onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary><span className={styles.sectionGlyph}><ClipboardList size={18} aria-hidden /></span><span className={styles.sectionHeading}><h2>{zh ? "现场记录" : "Field record"}</h2><span className={styles.sectionSubtitle}>{subtitle}</span></span><ChevronDown size={16} className={styles.chevron} aria-hidden /></summary>
    <div className={`${styles.sectionBody} ${styles.fieldRecordContent}`}><VisitFieldRecords workspaceId={workspaceId} visitId={visitId} technicianUserId={technicianUserId} /></div>
  </details>;
}

// Reuse the native modal-dialog approach already used by Planning's
// AppointmentDetails. Native modality makes the background inert; the local
// keyboard loop, scroll lock and cleanup preserve mobile and keyboard focus.
function VisitBottomSheet({ title, closeLabel, busy, onClose, children }: {
  title: string; closeLabel: string; busy: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    const previousBodyOverflow = document.body.style.overflow;
    const previousRootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousRootOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialogRef} className={styles.sheet} aria-labelledby={titleId} aria-busy={busy}
    onCancel={(event) => { event.preventDefault(); if (!busy) closeRef.current(); }}
    onClick={(event) => {
      if (busy || event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeRef.current();
    }}
    onKeyDown={(event) => {
      if (event.key !== "Tab") return;
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], textarea:not(:disabled), input:not(:disabled), [tabindex="0"]')).filter((element) => element.getClientRects().length > 0);
      const first = controls[0], last = controls[controls.length - 1];
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>
    <div className={styles.sheetHandle} aria-hidden />
    <header className={styles.sheetHeader}><h2 id={titleId}>{title}</h2><button type="button" onClick={onClose} disabled={busy} aria-label={closeLabel} className={styles.iconButton}><X size={19} aria-hidden /></button></header>
    {children}
  </dialog>;
}
