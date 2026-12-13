"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  Calendar,
  Clock,
  MapPin,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Users,
} from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import type { MessageKey } from "@/i18n/messages";
import type { PlanningEntry, WorkspaceRecord } from "@/lib/api-hooks";
import { apiFetch } from "@/lib/api-fetch";
import { PlanningMap } from "@/components/planning/PlanningMap";
import { AppointmentDetails } from "./AppointmentDetails";
import { CalendarDayGrid } from "./CalendarDayGrid";
import { PlanningMapList } from "./PlanningMapList";
import { PlanningTimeZoneProvider } from "./PlanningTimeZone";
import { ResourceSchedule } from "./ResourceSchedule";
import { PlanningAgenda } from "./PlanningAgenda";
import { bookedMinutes, calendarHours, calendarDateForInstant, durationLabel, entriesForDay, entryContext, monthGridDays, moveMonth, planningLinkDate, timeLabel, zonedBoundary } from "./planning-presentation";

// ── Status styling ──

type StatusBucket = "scheduled" | "in_progress" | "completed" | "cancelled";
type PlanningRange = "day" | "week" | "month";

interface StatusStyle {
  block: string; // background + text color for entry block
  border: string; // border color
  accent: string; // left accent border color
  bar: string; // solid color bar (timeline)
  badge: string; // app-badge classes
  labelKey: MessageKey;
}

const STATUS_STYLE: Record<StatusBucket, StatusStyle> = {
  scheduled: {
    block: "bg-blue-50 text-blue-900",
    border: "border-blue-300",
    accent: "border-l-blue-500",
    bar: "bg-blue-500",
    badge: "bg-blue-50 text-blue-700",
    labelKey: "planning.statusScheduled",
  },
  in_progress: {
    block: "bg-green-50 text-green-900",
    border: "border-green-300",
    accent: "border-l-green-500",
    bar: "bg-green-500",
    badge: "bg-green-50 text-green-700",
    labelKey: "planning.statusInProgress",
  },
  completed: {
    block: "bg-slate-100 text-slate-700",
    border: "border-slate-300",
    accent: "border-l-slate-400",
    bar: "bg-slate-400",
    badge: "bg-slate-100 text-slate-600",
    labelKey: "planning.statusCompleted",
  },
  cancelled: {
    block: "bg-red-50 text-red-900",
    border: "border-red-300",
    accent: "border-l-red-500",
    bar: "bg-red-500",
    badge: "bg-red-50 text-red-600",
    labelKey: "planning.statusCancelled",
  },
};

function statusBucket(status: string): StatusBucket {
  switch (status) {
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "in_progress":
      return "in_progress";
    case "scheduled":
    case "confirmed":
    case "tentative":
    default:
      return "scheduled";
  }
}

// ── Date helpers ──

/** Monday 00:00 of the week containing `date` (week starts Monday). */
function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0 = Sunday ... 6 = Saturday
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function startOfMonth(date: Date): Date {
  const d = new Date(date);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date: Date, n: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

const addMonths = moveMonth;

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysBetween(start: Date, endExclusive: Date): Date[] {
  const result: Date[] = [];
  for (let d = new Date(start); d < endExclusive; d = addDays(d, 1)) {
    result.push(d);
  }
  return result;
}


function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}


// ── API normalization ──
//
// The planning API returns camelCase fields (startAt, endAt, resourceName, …)
// while the shared `PlanningEntry` type uses snake_case. Normalize so the page
// can rely on the documented `PlanningEntry` contract and still work at runtime.

interface PlanningEntryRaw {
  id: string;
  workspace_id?: string;
  workspaceId?: string;
  resource_id?: string;
  resourceId?: string;
  subject_type?: string;
  subjectType?: string;
  subject_id?: string;
  subjectId?: string;
  start_at?: string;
  startAt?: string;
  end_at?: string;
  endAt?: string;
  status: string;
  schedule_status?: string;
  scheduleStatus?: string;
  notes?: string | null;
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  updatedAt?: string;
  resource_name?: string | null;
  resourceName?: string | null;
  resource_type?: string | null;
  resourceType?: string | null;
  resource_avatar_url?: string | null;
  resourceAvatarUrl?: string | null;
  subject_name?: string | null;
  subjectName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  location_type?: string | null;
  locationType?: string | null;
  location_id?: string | null;
  locationId?: string | null;
  conflict_state?: string;
  conflictState?: string;
  customer_name?: string | null;
  customerName?: string | null;
  location_name?: string | null;
  locationName?: string | null;
  work_order_number?: string | null;
  workOrderNumber?: string | null;
  address?: string | null;
}

type PlanningEntryWithAvatar = PlanningEntry & {
  resource_avatar_url?: string | null;
  customer_name?: string | null;
  location_name?: string | null;
  work_order_number?: string | null;
  address?: string | null;
};

function normalizeEntry(raw: PlanningEntryRaw): PlanningEntryWithAvatar {
  const r = raw ?? {};
  return {
    id: r.id,
    workspace_id: r.workspace_id ?? r.workspaceId ?? "",
    resource_id: r.resource_id ?? r.resourceId ?? "",
    subject_type: r.subject_type ?? r.subjectType ?? "",
    subject_id: r.subject_id ?? r.subjectId ?? "",
    start_at: r.start_at ?? r.startAt ?? "",
    end_at: r.end_at ?? r.endAt ?? "",
    status: r.status,
    schedule_status: r.schedule_status ?? r.scheduleStatus,
    notes: r.notes ?? null,
    created_at: r.created_at ?? r.createdAt ?? "",
    updated_at: r.updated_at ?? r.updatedAt ?? "",
    resource_name: r.resource_name ?? r.resourceName ?? undefined,
    resource_type: r.resource_type ?? r.resourceType ?? undefined,
    resource_avatar_url: r.resource_avatar_url ?? r.resourceAvatarUrl ?? null,
    subject_name: r.subject_name ?? r.subjectName ?? undefined,
    latitude: r.latitude ?? null,
    longitude: r.longitude ?? null,
    locationType: r.location_type ?? r.locationType ?? null,
    locationId: r.location_id ?? r.locationId ?? null,
    conflictState: r.conflict_state ?? r.conflictState ?? "none",
    customer_name: r.customer_name ?? r.customerName ?? null,
    location_name: r.location_name ?? r.locationName ?? null,
    work_order_number: r.work_order_number ?? r.workOrderNumber ?? null,
    address: r.address ?? null,
  };
}

// ── Page ──

export default function PlanningPage() {
  const workspaceId = useParams().workspaceId as string;
  const { t, locale } = useI18n();

  const [allEntries, setAllEntries] = useState<PlanningEntryWithAvatar[]>([]);
  const [loading, setLoading] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [rangeMode, setRangeMode] = useState<PlanningRange>("week");
  const [anchorDate, setAnchorDate] = useState<Date>(() => startOfDay(new Date()));
  const [calendarTimeZone, setCalendarTimeZone] = useState<string | undefined>();
  const [localTimeZone, setLocalTimeZone] = useState("");
  const formatTime = (iso: string) => timeLabel(iso, locale, calendarTimeZone);
  useEffect(() => {
    setLocalTimeZone(Intl.DateTimeFormat(locale, { timeZone: calendarTimeZone, timeZoneName: "short" }).formatToParts(zonedBoundary(anchorDate, calendarTimeZone)).find(part => part.type === "timeZoneName")?.value ?? "");
  }, [anchorDate, locale, calendarTimeZone]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = allEntries.find((entry) => entry.id === selectedId);
  const selectEntry = useCallback((entry: PlanningEntry) => setSelectedId(entry.id), []);
  const activeLoad = useRef<AbortController | null>(null);

  // The shared Demo keeps its bookings and user edits. Start its calendar on
  // the sample business day instead of moving stored visits on every login.
  // A deliberate deep link or a person's date choice always takes precedence.
  const calendarInteracted = useRef(false);
  const [demoRefreshVersion, setDemoRefreshVersion] = useState(0);
  useEffect(() => {
    if (document.body.dataset.runoryDemo !== "true") return;
    const controller = new AbortController();
    const noteInteraction = () => { calendarInteracted.current = true; };
    document.addEventListener("pointerdown", noteInteraction, { once: true });
    document.addEventListener("keydown", noteInteraction, { once: true });
    void apiFetch<{ success: boolean; data?: { workspaceId: string; workspaceSlug: string; showcaseDate?: string; freshness?: { timeZone?: string } } }>(
      "/api/demo/session", { cache: "no-store", signal: controller.signal },
    ).then(result => {
      const data = result.data;
      if (!result.success || !data || controller.signal.aborted
        || (workspaceId !== data.workspaceId && workspaceId !== data.workspaceSlug)) return;
      if (data.freshness?.timeZone) {
        try {
          new Intl.DateTimeFormat("en", { timeZone: data.freshness.timeZone }).format();
          setCalendarTimeZone(data.freshness.timeZone);
        } catch { /* Invalid metadata never breaks the ordinary local calendar. */ }
      }
      const query = new URLSearchParams(window.location.search);
      if (calendarInteracted.current || query.has("date") || query.has("at")
        || !data.showcaseDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.showcaseDate)) return;
      const date = new Date(`${data.showcaseDate}T00:00:00`);
      if (Number.isNaN(date.getTime()) || dateKey(date) !== data.showcaseDate) return;
      setAnchorDate(date);
      setRangeMode("day");
    }).catch(() => { /* Ordinary calendar behavior remains available. */ });
    return () => {
      controller.abort();
      document.removeEventListener("pointerdown", noteInteraction);
      document.removeEventListener("keydown", noteInteraction);
    };
  }, [workspaceId, demoRefreshVersion]);

  // A linked instant resolves after Demo timezone metadata arrives. An explicit
  // ?date remains the person's civil-date choice and always takes precedence.
  useEffect(() => {
    const followLink = () => {
      const query = new URLSearchParams(window.location.search);
      const date = planningLinkDate(query, calendarTimeZone);
      if (date) {
        setAnchorDate(date);
        setRangeMode("day");
      }
      setSelectedId(query.get("entry"));
    };
    followLink();
    window.addEventListener("popstate", followLink);
    return () => window.removeEventListener("popstate", followLink);
  }, [workspaceId, calendarTimeZone]);
  const [view, setView] = useState<"calendar" | "timeline" | "resource" | "map">("calendar");
  const [resources, setResources] = useState<Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
  }>>([]);
  const [mapResourceId, setMapResourceId] = useState("all");
  const [mapStatus, setMapStatus] = useState<"all" | StatusBucket>("all");
  const entries = useMemo(() => allEntries.filter(entry =>
    (mapResourceId === "all" || (entry.resource_id || "unassigned") === mapResourceId) &&
    (mapStatus === "all" || statusBucket(entry.status) === mapStatus)
  ), [allEntries, mapResourceId, mapStatus]);

  const rangeStart = useMemo(() => {
    if (rangeMode === "day") return startOfDay(anchorDate);
    if (rangeMode === "month") return startOfMonth(anchorDate);
    return startOfWeek(anchorDate);
  }, [anchorDate, rangeMode]);
  const rangeEnd = useMemo(() => {
    if (rangeMode === "day") return addDays(rangeStart, 1);
    if (rangeMode === "month") return addMonths(rangeStart, 1);
    return addDays(rangeStart, 7);
  }, [rangeMode, rangeStart]);
  const days = useMemo(() => daysBetween(rangeStart, rangeEnd), [rangeStart, rangeEnd]);
  const monthGrid = useMemo(
    () => (rangeMode === "month" ? monthGridDays(rangeStart) : []),
    [rangeMode, rangeStart]
  );
  const visibleHours = useMemo(() => calendarHours(entries, days, calendarTimeZone), [entries, days, calendarTimeZone]);

  const showToast = useCallback((type: "success" | "error", message: string) => {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 3000);
  }, []);

  const load = useCallback(
    async (isRefresh = false) => {
      activeLoad.current?.abort();
      const controller = new AbortController();
      activeLoad.current = controller;
      try {
        setLoading(true);
        setError(null);
        const params = new URLSearchParams({
          from: zonedBoundary(rangeStart, calendarTimeZone).toISOString(),
          to: zonedBoundary(rangeEnd, calendarTimeZone).toISOString(),
        });
        params.set("overlap", "true");
        const json = await apiFetch<{
          success: boolean;
          error?: { message: string };
          data?: { entries: PlanningEntryRaw[]; truncated?: boolean };
        }>(
          `/api/workspaces/${workspaceId}/planning/entries?${params.toString()}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (!json.success) {
          throw new Error(json.error?.message ?? "Failed to load planning entries");
        }
        const raw: PlanningEntryRaw[] = json.data?.entries ?? [];
        if (!controller.signal.aborted) {
          setAllEntries(raw.map(normalizeEntry));
          setTruncated(json.data?.truncated === true);
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        setAllEntries([]);
        const msg = e instanceof Error ? e.message : "Failed to load planning entries";
        setError(msg);
        if (isRefresh) showToast("error", msg);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [workspaceId, rangeStart, rangeEnd, calendarTimeZone, showToast]
  );

  useEffect(() => {
    void load(false);
    return () => activeLoad.current?.abort();
  }, [load]);

  // A completed Demo refresh invalidates every current date range. Reload the
  // records, but only the pristine calendar may follow the new business date.
  useEffect(() => {
    const refresh = () => { setDemoRefreshVersion(version => version + 1); void load(false); };
    window.addEventListener("runory:demo-data-refreshed", refresh);
    return () => window.removeEventListener("runory:demo-data-refreshed", refresh);
  }, [load]);

  // Normal permission-filtered technician records populate the shared team
  // filter and keep unscheduled people visible on the resource board.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const json = await apiFetch<{
          success: boolean;
          data?: WorkspaceRecord[];
        }>(
          `/api/workspaces/${workspaceId}/objects/technician/records?limit=200`,
          { cache: "no-store" }
        );
        if (cancelled) return;
        if (!json.success) {
          setResources([]);
          return;
        }
        const rows: WorkspaceRecord[] = Array.isArray(json.data) ? json.data : [];
        const mapped = rows
          .map((r) => ({
            id: String(r.resource_id ?? r.id ?? r._id ?? ""),
            name: String(
              r.name ?? r.display_name ?? r.full_name ?? r.title ?? ""
            ),
            avatarUrl: typeof r.user_id_avatar_url === "string" ? r.user_id_avatar_url
              : typeof r.avatar_url === "string" ? r.avatar_url : null,
          }))
          .filter((r) => r.id);
        setResources(mapped);
      } catch {
        if (!cancelled) setResources([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const entriesByDay = useMemo<PlanningEntryWithAvatar[][]>(
    () => days.map(day => entriesForDay(entries, day, calendarTimeZone)),
    [days, entries, calendarTimeZone],
  );

  const entriesByDateKey = useMemo(() => new Map(
    days.map((day, index) => [dateKey(day), entriesByDay[index]] as const)
  ), [days, entriesByDay]);

  // Display name lookup for every resource id we know about.
  const resourceNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of resources) if (r.name) m.set(r.id, r.name);
    for (const e of entries) {
      if (e.resource_id && !m.has(e.resource_id) && e.resource_name) {
        m.set(e.resource_id, e.resource_name);
      }
    }
    return m;
  }, [resources, entries]);

  // Resource rows for the current period. The team board shows real bookings
  // and booked hours; it makes no claim about staff capacity or live presence.
  // Includes the full technician roster (even resources with no entries) plus
  // any resource ids referenced by entries but absent from the roster, with the
  // "unassigned" bucket kept last.
  const resourceRows = useMemo(() => {
    const byResource = new Map<string, PlanningEntryWithAvatar[]>();
    for (const e of entries) {
      const rid = e.resource_id || "unassigned";
      if (!byResource.has(rid)) byResource.set(rid, []);
      byResource.get(rid)!.push(e);
    }
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const r of resources) {
      if (!seen.has(r.id)) {
        ordered.push(r.id);
        seen.add(r.id);
      }
    }
    for (const rid of byResource.keys()) {
      if (!seen.has(rid)) {
        ordered.push(rid);
        seen.add(rid);
      }
    }
    if (seen.has("unassigned")) {
      const idx = ordered.indexOf("unassigned");
      if (idx >= 0) {
        ordered.splice(idx, 1);
        ordered.push("unassigned");
      }
    }
    return ordered.filter(rid => mapResourceId === "all" || rid === mapResourceId).map((rid) => {
      const resource = resources.find((candidate) => candidate.id === rid);
      const entryWithAvatar = (byResource.get(rid) ?? []).find((entry) => entry.resource_avatar_url);
      return {
        id: rid,
        name:
          rid === "unassigned"
            ? t("planning.unassigned")
            : resourceNameMap.get(rid) || "—",
        avatarUrl: resource?.avatarUrl ?? entryWithAvatar?.resource_avatar_url ?? null,
        entries: (byResource.get(rid) || [])
          .slice()
          .sort((a, b) => a.start_at.localeCompare(b.start_at)),
      };
    });
  }, [entries, resources, resourceNameMap, mapResourceId, t]);

  // Entries that carry coordinates — used by the interactive map view.
  const geolocatedEntries = useMemo(
    () => entries.filter((e) => e.latitude != null && e.longitude != null),
    [entries]
  );

  const mapResourceOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const resource of resources) options.set(resource.id, resource.name || "—");
    for (const entry of allEntries) {
      const id = entry.resource_id || "unassigned";
      if (!options.has(id)) options.set(id, id === "unassigned" ? t("planning.unassigned") : entry.resource_name || "—");
    }
    return Array.from(options, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [allEntries, resources, t]);

  const matchesMapFilters = useCallback(
    (entry: PlanningEntry) =>
      (mapResourceId === "all" || (entry.resource_id || "unassigned") === mapResourceId) &&
      (mapStatus === "all" || statusBucket(entry.status) === mapStatus),
    [mapResourceId, mapStatus]
  );

  const filteredMapEntries = useMemo(
    () => geolocatedEntries.filter(matchesMapFilters),
    [geolocatedEntries, matchesMapFilters]
  );
  const unlocatedMapEntries = useMemo(
    () => entries.filter((entry) => (entry.latitude == null || entry.longitude == null) && matchesMapFilters(entry)),
    [entries, matchesMapFilters]
  );

  const isToday = useCallback((d: Date) => sameDay(d, calendarDateForInstant(new Date(), calendarTimeZone)), [calendarTimeZone]);

  const rangeLabel = useMemo(() => {
    if (rangeMode === "day") {
      return rangeStart.toLocaleDateString(locale, {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    }
    if (rangeMode === "month") {
      return rangeStart.toLocaleDateString(locale, { month: "long", year: "numeric" });
    }
    const end = addDays(rangeStart, 6);
    const s = rangeStart.toLocaleDateString(locale, { month: "short", day: "numeric" });
    const e = end.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
    return `${s} – ${e}`;
  }, [rangeMode, rangeStart, locale]);

  const entryLabel = (e: PlanningEntry): string =>
    e.subject_name ?? "—";

  const currentRangeKey: MessageKey =
    rangeMode === "day"
      ? "planning.today"
      : rangeMode === "week"
        ? "planning.thisWeek"
        : "planning.thisMonth";

  return (
    <PlanningTimeZoneProvider timeZone={calendarTimeZone}>
    <div className="space-y-4" role="region" aria-label={locale === "zh" ? "计划排程" : "Planning schedule"} aria-busy={loading}>
      {/* Toast */}
      {toast && (
        <div
          className={`fixed right-4 top-20 z-[70] flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold text-white shadow-lg ${
            toast.type === "success" ? "bg-green-600" : "bg-red-600"
          }`}
        >
          {toast.type === "error" && <AlertTriangle size={16} />}
          {toast.message}
        </div>
      )}

      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            {t("planning.title")}
          </h1>
          <p className="mt-1.5 text-xs text-slate-500">
            {loading ? (locale === "zh" ? "正在加载排班…" : "Loading schedule…") : <>{t("planning.appointmentCount", { count: entries.length })} · {durationLabel(bookedMinutes(entries, zonedBoundary(rangeStart, calendarTimeZone), zonedBoundary(rangeEnd, calendarTimeZone)), locale)} {locale === "zh" ? "已排时长" : "booked"}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              aria-pressed={view === "calendar"}
              onClick={() => setView("calendar")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                view === "calendar"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Calendar size={14} />
              {t("planning.viewCalendar")}
            </button>
            <button
              type="button"
              aria-pressed={view === "timeline"}
              onClick={() => setView("timeline")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                view === "timeline"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Clock size={14} />
              {t("planning.viewTimeline")}
            </button>
            <button
              type="button"
              aria-pressed={view === "resource"}
              onClick={() => setView("resource")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                view === "resource"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Users size={14} />
              {t("planning.viewResource")}
            </button>
            <button
              type="button"
              aria-pressed={view === "map"}
              onClick={() => setView("map")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                view === "map"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <MapPin size={14} />
              {t("planning.viewMap")}
            </button>
          </div>
          <button
            onClick={() => void load(true)}
            disabled={loading}
            className="app-button-secondary"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            {t("workspace.refresh")}
          </button>
        </div>
      </header>

      {/* Range navigation */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">{rangeLabel}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {(["day", "week", "month"] as PlanningRange[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={rangeMode === mode}
                onClick={() => setRangeMode(mode)}
                className={`rounded-md px-2 py-1.5 text-xs font-semibold transition sm:px-3 ${
                  rangeMode === mode
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {t(
                  mode === "day"
                    ? "planning.rangeDay"
                    : mode === "week"
                      ? "planning.rangeWeek"
                      : "planning.rangeMonth"
                )}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() =>
                setAnchorDate((d) =>
                  rangeMode === "month"
                    ? addMonths(d, -1)
                    : addDays(d, rangeMode === "day" ? -1 : -7)
                )
              }
              className="app-button-ghost"
              aria-label={t("planning.previousRange")}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              onClick={() => setAnchorDate(calendarDateForInstant(new Date(), calendarTimeZone))}
              className="app-button-secondary"
            >
              {t(currentRangeKey)}
            </button>
            <button
              onClick={() =>
                setAnchorDate((d) =>
                  rangeMode === "month"
                    ? addMonths(d, 1)
                    : addDays(d, rangeMode === "day" ? 1 : 7)
                )
              }
              className="app-button-ghost"
              aria-label={t("planning.nextRange")}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <Users size={14} />{locale === "zh" ? "人员" : "Team"}
            <select aria-label={t("planning.mapFilterResource")} value={mapResourceId} onChange={event => { setMapResourceId(event.target.value); setSelectedId(null); }} className="max-w-44 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700">
              <option value="all">{t("planning.mapAllResources")}</option>
              {mapResourceOptions.map(resource => <option key={resource.id} value={resource.id}>{resource.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-500">
            {t("planning.mapFilterStatus")}
            <select aria-label={t("planning.mapFilterStatus")} value={mapStatus} onChange={event => { setMapStatus(event.target.value as "all" | StatusBucket); setSelectedId(null); }} className="max-w-44 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700">
              <option value="all">{t("planning.mapAllStatuses")}</option>
              {(Object.keys(STATUS_STYLE) as StatusBucket[]).map(status => <option key={status} value={status}>{t(STATUS_STYLE[status].labelKey)}</option>)}
            </select>
          </label>
          {(mapResourceId !== "all" || mapStatus !== "all") && <button type="button" onClick={() => { setMapResourceId("all"); setMapStatus("all"); }} className="text-xs font-semibold text-indigo-700 hover:underline">{locale === "zh" ? "清除筛选" : "Clear filters"}</button>}
        </div>
        <p className="text-[11px] text-slate-400">{calendarTimeZone ? (locale === "zh" ? "业务时间" : "Business time") : t("planning.localTime")}{localTimeZone ? ` · ${localTimeZone}` : ""}</p>
      </div>

      {!loading && !error && truncated && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{t("planning.truncated")}</p>}

      {/* Error */}
      {error && (
        <div className="app-error">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle size={16} />
            {error}
          </span>
        </div>
      )}

      <div className={selected && !loading ? "grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]" : "min-w-0"}>
      <div className="min-w-0">
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-slate-400" />
        </div>
      ) : error ? null : entries.length === 0 && view !== "resource" && !(view === "calendar" && rangeMode === "day" && resourceRows.length) ? (
        <div className="app-card flex flex-col items-center p-12 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
            <Calendar size={24} className="text-slate-400" />
          </div>
          <p className="text-sm font-medium text-slate-500">{t("planning.noEntries")}</p>
        </div>
      ) : view === "calendar" && rangeMode === "month" ? (
        <div className="app-card overflow-x-auto">
          <div className="min-w-[700px]">
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
            {Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(new Date()), i)).map((d, i) => (
              <div
                key={i}
                className="border-r border-slate-200 px-2 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400 last:border-r-0"
              >
                {d.toLocaleDateString(locale, { weekday: "short" })}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {monthGrid.map((d, i) => {
              const key = dateKey(d);
              const dayEntries = entriesByDateKey.get(key) ?? [];
              const inMonth = d.getMonth() === rangeStart.getMonth();
              const today = isToday(d);
              return (
                <div
                  key={`${key}-${i}`}
                  className={`min-h-[118px] border-r border-t border-slate-100 p-2 last:border-r-0 ${
                    inMonth ? "bg-white" : "bg-slate-50/70 text-slate-300"
                  } ${today ? "ring-1 ring-inset ring-indigo-200" : ""}`}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <button type="button" onClick={() => { setAnchorDate(d); setRangeMode("day"); }} aria-label={t("planning.dayDetail", { date: d.toLocaleDateString(locale) })}
                      className={`grid size-6 place-items-center rounded-full text-xs font-bold ${
                        today
                          ? "bg-indigo-600 text-white"
                          : inMonth
                            ? "text-slate-700"
                            : "text-slate-300"
                      }`}
                    >
                      {d.getDate()}
                    </button>
                    {dayEntries.length > 0 && (
                      <span className="text-[10px] font-semibold text-slate-400">
                        {dayEntries.length}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    {dayEntries.slice(0, 3).map((e) => {
                      const style = STATUS_STYLE[statusBucket(e.status)];
                      return (
                        <button
                          key={e.id}
                          onClick={() => selectEntry(e)}
                          className={`block w-full rounded border px-1.5 py-1.5 text-left text-[11px] ${style.border} ${style.block}`}
                          title={`${formatTime(e.start_at)} · ${entryLabel(e)} · ${entryContext(e)}`}
                          aria-label={`${formatTime(e.start_at)} · ${entryLabel(e)} · ${entryContext(e)}`}
                        >
                          <span className="block text-[10px] font-medium tabular-nums opacity-70">{formatTime(e.start_at)}</span>
                          <span className="line-clamp-2 font-semibold leading-4">{e.customer_name || entryLabel(e)}</span>
                        </button>
                      );
                    })}
                    {dayEntries.length > 3 && (
                      <button
                        onClick={() => {
                          setRangeMode("day");
                          setAnchorDate(d);
                        }}
                        className="text-[10px] font-semibold text-indigo-600 hover:text-indigo-800"
                      >
                        +{dayEntries.length - 3} {locale === "zh" ? "更多" : "more"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </div>
      ) : view === "calendar" ? (
        <CalendarDayGrid
          days={days}
          dayEntries={entriesByDay}
          resources={resourceRows}
          mode={rangeMode === "day" ? "day" : "week"}
          firstHour={visibleHours.first}
          lastHour={visibleHours.last}
          selectedId={selectedId}
          onSelect={selectEntry}
          onDay={(day) => { setAnchorDate(day); setRangeMode("day"); }}
        />
      ) : view === "timeline" ? (
        <PlanningAgenda days={days} dayEntries={entriesByDay} selectedId={selectedId} onSelect={selectEntry}
          onDay={day => { setAnchorDate(day); setRangeMode("day"); }} />
      ) : view === "resource" ? (
        <ResourceSchedule resources={resourceRows} days={days} mode={rangeMode} selectedId={selectedId} onSelect={selectEntry}
          onDay={(day, resourceId) => { setAnchorDate(day); setRangeMode("day"); setMapResourceId(resourceId); setSelectedId(null); }} />
      ) : (
        /* Site coordinates are service locations, never technician tracking. */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <p>{locale === "zh" ? "服务地点" : "Service locations"} · {t("planning.mapVisibleCount", { count: filteredMapEntries.length })}</p>
            <p>{locale === "zh" ? "显示预约地点，不表示人员实时位置。" : "Appointment sites, not live technician locations."}</p>
          </div>
          {filteredMapEntries.length > 0 ? <PlanningMap entries={filteredMapEntries} onSelect={selectEntry} loadErrorLabel={t("planning.mapLoadError")} /> : <div className="app-card px-5 py-8 text-center text-sm text-slate-500">{t("planning.noGeolocated")}</div>}
          <PlanningMapList key={`located-${rangeStart.toISOString()}-${rangeMode}-${mapResourceId}-${mapStatus}`} entries={filteredMapEntries} selectedId={selectedId} showDate={rangeMode !== "day"} onSelect={selectEntry} />
          {unlocatedMapEntries.length > 0 && <section className="app-card p-4">
            <h3 className="mb-3 text-xs font-semibold text-slate-700">{t("planning.mapUnlocated", { count: unlocatedMapEntries.length })}</h3>
            <PlanningMapList key={`unlocated-${rangeStart.toISOString()}-${rangeMode}-${mapResourceId}-${mapStatus}`} entries={unlocatedMapEntries} selectedId={selectedId} showDate={rangeMode !== "day"} onSelect={selectEntry} />
          </section>}
        </div>
      )}

      </div>
      {selected && !loading && (
        <AppointmentDetails workspaceId={workspaceId} entry={selected} onClose={() => setSelectedId(null)} />
      )}
      </div>
    </div>
    </PlanningTimeZoneProvider>
  );
}
