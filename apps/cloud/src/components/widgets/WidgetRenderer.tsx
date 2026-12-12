"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import Link from "next/link";
import useSWR, { SWRConfig } from "swr";
import {
  Activity, AlertCircle, BarChart3, CheckCircle2, Clock, LineChart, ListChecks,
  PieChart, RefreshCw, TrendingUp, Users,
} from "lucide-react";
import type { WidgetDeclaration } from "@runory/contracts";
import type { FieldDefinition } from "@runory/platform-core";
import { useI18n } from "@/i18n/locale-provider";
import type { MessageKey } from "@/i18n/messages";
import { formatRelativeTime } from "../SchemaTable";
import { apiFetch } from "@/lib/api-fetch";
import type { ObjectDetailResponse } from "@/lib/api-hooks";
import { formatDateValue, formatNumberValue, humanizeSelectValue } from "@/components/fields/format";

// ── Types ──

export interface WidgetDataResponse {
  widget: WidgetDeclaration;
  data: {
    kind: string;
    count?: number;
    groups?: Array<{ key: string; count: number }>;
    records?: Array<Record<string, unknown>>;
    series?: Array<{ date: string; count: number }>;
    events?: Array<{
      id: string; action: string; entityType: string; entityId: string;
      createdAt: string; actorType: string; actorId: string;
      afterJson: string | null;
    }>;
  };
  sub?: { count: number; label: string } | null;
}

interface WidgetRendererProps {
  workspaceId: string;
  moduleId: string;
  widgetKey: string;
  instance: string;
  zone: string;
  widget: WidgetDeclaration;
  editMode?: boolean;
  onRefresh?: () => void;
  /** When provided, the widget runs in batch mode and uses pre-fetched data. */
  batchData?: WidgetDataResponse | null;
  /** Error message from a batch fetch. */
  batchError?: string | null;
  /** Whether a batch fetch is in progress. */
  batchLoading?: boolean;
  /** Refresh handler for batch mode (re-fetches all widgets). */
  onRefreshAll?: () => void;
}

// ── Icon mapping ──

const ICON_MAP: Record<string, typeof Users> = {
  users: Users,
  "user-plus": Users,
  "list-checks": ListChecks,
  "check-circle": CheckCircle2,
  "check-square": CheckCircle2,
  "pie-chart": PieChart,
  "trending-up": TrendingUp,
  clock: Clock,
  activity: Activity,
};

function getIcon(name: string): typeof Users {
  return ICON_MAP[name] ?? Activity;
}

// ── Tone mapping ──

const TONE_MAP: Record<string, string> = {
  indigo: "bg-indigo-50 text-indigo-600",
  emerald: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  green: "bg-green-50 text-green-600",
  red: "bg-red-50 text-red-600",
  slate: "bg-slate-100 text-slate-600",
};

const CHART_COLOR_MAP: Record<string, string> = {
  indigo: "#6366f1",
  blue: "#3b82f6",
  emerald: "#10b981",
  green: "#22c55e",
  amber: "#f59e0b",
  red: "#ef4444",
  slate: "#64748b",
};

function getTone(name: string): string {
  return TONE_MAP[name] ?? TONE_MAP.slate;
}

// ── Label key maps ──

const BREAKDOWN_LABEL_KEY: Record<string, MessageKey> = {
  todo: "workspace.table.statusTodo",
  in_progress: "workspace.table.statusInProgress",
  done: "workspace.table.statusDone",
  cancelled: "workspace.table.statusCancelled",
  low: "workspace.table.priorityLow",
  medium: "workspace.table.priorityMedium",
  high: "workspace.table.priorityHigh",
  urgent: "workspace.table.priorityUrgent",
};

const ACTION_LABEL_KEY: Record<string, MessageKey> = {
  "record.create": "widget.action.recordCreate",
  "record.update": "widget.action.recordUpdate",
  "record.delete": "widget.action.recordDelete",
  "extension.apply": "widget.action.extensionApply",
  "extension.rollback": "widget.action.extensionRollback",
  "api_key.create": "widget.action.apiKeyCreate",
  "api_key.revoke": "widget.action.apiKeyRevoke",
};

const ACTION_FALLBACK_LABEL: Record<string, string> = {
  "form_submission.submit": "Submitted form",
  "form_submission.accept": "Accepted form",
  "form_submission.return": "Returned form",
  "automation.create": "Created automation",
  "workflow.start": "Started workflow",
  "workflow.complete": "Completed workflow",
  "work_item.create": "Created work item",
  "work_item.complete": "Completed work item",
};

type TFunc = (key: MessageKey, params?: Record<string, string | number>) => string;

// ── Main WidgetRenderer ──

export default function WidgetRenderer({
  workspaceId,
  moduleId,
  widgetKey,
  instance,
  zone,
  widget,
  editMode = false,
  onRefresh,
  batchData,
  batchError,
  batchLoading,
  onRefreshAll,
}: WidgetRendererProps) {
  const { t } = useI18n();
  const isBatchMode = batchLoading !== undefined;
  const [data, setData] = useState<WidgetDataResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const prevBatchDataRef = useRef<WidgetDataResponse | null | undefined>(undefined);

  const loadData = useCallback(async () => {
    try {
      const params = new URLSearchParams({ instance, zone });
      const json = await apiFetch<{
        success: boolean;
        error?: { message: string };
        data: WidgetDataResponse;
      }>(
        `/api/workspaces/${workspaceId}/widgets/${moduleId}/${widgetKey}?${params}`,
        { cache: "no-store" }
      );
      if (!json.success) throw new Error(json.error?.message ?? t("workspace.loadFailed"));
      setData(json.data);
      setError(null);
      setLastUpdated(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : t("workspace.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, moduleId, widgetKey, instance, zone, t]);

  // Standalone mode: fetch on mount.
  useEffect(() => {
    if (isBatchMode) return;
    void loadData();
  }, [loadData, isBatchMode]);

  // Batch mode: track lastUpdated when data changes.
  useEffect(() => {
    if (!isBatchMode) return;
    if (prevBatchDataRef.current !== batchData) {
      prevBatchDataRef.current = batchData;
      if (batchData) setLastUpdated(Date.now());
    }
  }, [batchData, isBatchMode]);

  const handleRefresh = () => {
    if (isBatchMode) {
      onRefreshAll?.();
      return;
    }
    setLoading(true);
    void loadData();
    onRefresh?.();
  };

  if (isBatchMode) {
    if (batchError && !batchData) return <WidgetError widget={widget} error={batchError} onRetry={handleRefresh} />;
    if (batchLoading && !batchData) return <WidgetSkeleton widget={widget} />;
    if (!batchData) return null;
    return (
      <div className="relative min-w-0">
        {editMode && <EditModeOverlay widget={widget} />}
        {batchError && (
          <div className="absolute right-2 top-2 z-10 rounded bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-600">
            {batchError}
          </div>
        )}
        <WidgetContent widget={batchData.widget} data={batchData} workspaceId={workspaceId} onRefresh={handleRefresh} />
        <FreshnessIndicator lastUpdated={lastUpdated} onRefresh={handleRefresh} />
      </div>
    );
  }

  if (loading) return <WidgetSkeleton widget={widget} />;
  if (error) return <WidgetError widget={widget} error={error} onRetry={handleRefresh} />;
  if (!data) return null;

  return (
    <div className="relative min-w-0">
      {editMode && <EditModeOverlay widget={widget} />}
      <WidgetContent widget={widget} data={data} workspaceId={workspaceId} onRefresh={handleRefresh} />
      <FreshnessIndicator lastUpdated={lastUpdated} onRefresh={handleRefresh} />
    </div>
  );
}

// ── Freshness Indicator ──
// Shows a subtle "updated X ago" badge; turns amber when stale (>5 min).

function formatFreshness(ageMin: number, t: TFunc): string {
  if (ageMin < 1) return t("workspace.table.justNow");
  if (ageMin < 60) return t("workspace.table.minutesAgo", { min: ageMin });
  const hours = Math.floor(ageMin / 60);
  if (hours < 24) return t("workspace.table.hoursAgo", { hr: hours });
  return t("widget.freshnessLongAgo");
}

function FreshnessIndicator({
  lastUpdated,
  onRefresh,
}: {
  lastUpdated: number | null;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const [, force] = useState(0);
  // Re-render every 60s so relative time stays fresh
  useEffect(() => {
    const timer = setInterval(() => force((n) => n + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  if (lastUpdated === null) return null;
  const ageMs = Date.now() - lastUpdated;
  const ageMin = Math.floor(ageMs / 60000);
  const isStale = ageMin >= 5;
  const label = formatFreshness(ageMin, t);

  return (
    <button
      onClick={onRefresh}
      title={t("widget.freshnessUpdated", { label })}
      className={`absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium transition opacity-60 hover:opacity-100 ${
        isStale ? "bg-amber-50 text-amber-600" : "bg-slate-50 text-slate-400"
      }`}
    >
      <span className={`size-1 rounded-full ${isStale ? "bg-amber-500" : "bg-emerald-400"}`} />
      {label}
    </button>
  );
}

// ── Widget Content (dispatches by type) ──

function WidgetContent({
  widget,
  data,
  workspaceId,
  onRefresh,
}: {
  widget: WidgetDeclaration;
  data: WidgetDataResponse;
  workspaceId: string;
  onRefresh: () => void;
}) {
  switch (widget.type) {
    case "metric_card":
      return <MetricCardWidget widget={widget} data={data} workspaceId={workspaceId} />;
    case "trend_chart":
      return <TrendChartWidget widget={widget} data={data} />;
    case "breakdown":
      return <BreakdownWidget widget={widget} data={data} />;
    case "list":
      return <ListWidget widget={widget} data={data} workspaceId={workspaceId} />;
    case "activity_feed":
      return <ActivityFeedWidget widget={widget} data={data} />;
    default:
      return <WidgetError widget={widget} error={`Unknown widget type: ${widget.type}`} onRetry={onRefresh} />;
  }
}

// ── Metric Card Widget ──

function MetricCardWidget({
  widget,
  data,
  workspaceId,
}: {
  widget: WidgetDeclaration;
  data: WidgetDataResponse;
  workspaceId: string;
}) {
  const Icon = getIcon(widget.icon);
  const tone = getTone(widget.tone);
  const value = data.data.count ?? 0;
  const subLabel = data.sub?.label;

  const content = (
    <div className="app-card min-h-32 p-4 transition hover:border-slate-300 hover:shadow-sm sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-slate-600">{widget.label}</p>
        <div className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}>
          <Icon size={16} />
        </div>
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-[-.035em] text-slate-950">{value}</p>
      {subLabel && <p className="mt-1 text-xs text-slate-500">{subLabel}</p>}
    </div>
  );

  if (widget.link) {
    return <Link href={`/w/${workspaceId}${widget.link}`}>{content}</Link>;
  }
  return content;
}

// ── Trend Chart Widget ──

function TrendChartWidget({ widget, data }: { widget: WidgetDeclaration; data: WidgetDataResponse }) {
  const { t } = useI18n();
  const series = data.data.series ?? [];
  if (series.length === 0) {
    return (
      <div className="app-card p-5">
        <h3 className="font-bold text-slate-900">{widget.label}</h3>
        <p className="mt-4 text-sm text-slate-400">{t("workspace.table.noData")}</p>
      </div>
    );
  }

  const maxValue = Math.max(...series.map((s) => s.count), 1);
  const total = series.reduce((sum, point) => sum + point.count, 0);
  const barWidth = 100 / series.length;
  const requestedStyle = widget.visualization?.type ?? "bar";
  const chartStyle = requestedStyle === "line" || requestedStyle === "area" ? requestedStyle : "bar";
  const chartColor = CHART_COLOR_MAP[widget.tone] ?? CHART_COLOR_MAP.indigo;
  const points = series.map((point, index) => ({
    ...point,
    x: series.length === 1 ? 50 : 2 + (index / (series.length - 1)) * 96,
    y: 92 - (point.count / maxValue) * 82,
  }));
  const linePath = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
  const areaPath = points.length > 0
    ? `${linePath} L${points[points.length - 1].x},92 L${points[0].x},92 Z`
    : "";
  const ChartIcon = chartStyle === "bar" ? BarChart3 : LineChart;

  return (
    <div className="app-card p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">{widget.label}</h3>
          <p className="mt-1 text-xs text-slate-500">{total} total · {series.length} periods</p>
        </div>
        <div className="grid size-8 place-items-center rounded-lg bg-slate-50 text-slate-500">
          <ChartIcon size={16} />
        </div>
      </div>
      <div className="relative h-44" role="img" aria-label={`${widget.label}: ${total} total`}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
          {[10, 37, 64, 92].map((y) => (
            <line key={y} x1="0" y1={y} x2="100" y2={y} stroke="#e2e8f0" strokeWidth="0.35" vectorEffect="non-scaling-stroke" />
          ))}
          {chartStyle === "area" && <path d={areaPath} fill={chartColor} opacity="0.12" />}
          {chartStyle === "line" || chartStyle === "area" ? (
            <>
              <path d={linePath} fill="none" stroke={chartColor} strokeWidth="2" vectorEffect="non-scaling-stroke" />
              {points.map((point) => (
                <circle key={point.date} cx={point.x} cy={point.y} r="1.4" fill="white" stroke={chartColor} strokeWidth="1.5" vectorEffect="non-scaling-stroke">
                  <title>{point.date}: {point.count}</title>
                </circle>
              ))}
            </>
          ) : series.map((point, index) => {
              const x = index * barWidth + barWidth * 0.18;
              const width = barWidth * 0.64;
              const height = (point.count / maxValue) * 82;
              return (
                <rect key={point.date} x={x} y={92 - height} width={width} height={height} fill={chartColor} rx="0.7" opacity="0.88">
                  <title>{point.date}: {point.count}</title>
                </rect>
              );
            })}
        </svg>
      </div>
      <div className="mt-2 flex justify-between text-[10px] text-slate-400">
        <span>{series[0]?.date.slice(5)}</span>
        <span>{series[Math.floor(series.length / 2)]?.date.slice(5)}</span>
        <span>{series[series.length - 1]?.date.slice(5)}</span>
      </div>
    </div>
  );
}

// ── Breakdown Widget ──

function BreakdownWidget({ widget, data }: { widget: WidgetDeclaration; data: WidgetDataResponse }) {
  const { t } = useI18n();
  const groups = data.data.groups ?? [];
  const total = groups.reduce((sum, g) => sum + g.count, 0);

  if (total === 0) {
    return (
      <div className="app-card p-5">
        <h3 className="font-bold text-slate-900">{widget.label}</h3>
        <p className="mt-4 text-sm text-slate-400">{t("workspace.table.noData")}</p>
      </div>
    );
  }

  const colors = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"];
  const chartStyle = widget.visualization?.type === "donut" ? "donut" : "bar";
  let offset = 0;
  const donutSegments = groups.map((group, index) => {
    const start = offset;
    offset += (group.count / total) * 100;
    return `${colors[index % colors.length]} ${start}% ${offset}%`;
  }).join(", ");

  return (
    <div className="app-card p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">{widget.label}</h3>
          <p className="mt-1 text-xs text-slate-500">{total} total</p>
        </div>
        <div className="grid size-8 place-items-center rounded-lg bg-slate-50 text-slate-500">
          {chartStyle === "donut" ? <PieChart size={16} /> : <BarChart3 size={16} />}
        </div>
      </div>
      {chartStyle === "donut" && (
        <div className="mb-5 flex justify-center">
          <div
            className="grid size-36 place-items-center rounded-full"
            style={{ background: `conic-gradient(${donutSegments})` }}
            role="img"
            aria-label={`${widget.label}: ${total} total`}
          >
            <div className="grid size-24 place-items-center rounded-full bg-white text-center shadow-inner">
              <div><p className="text-2xl font-semibold text-slate-950">{total}</p><p className="text-[10px] uppercase tracking-wide text-slate-400">Total</p></div>
            </div>
          </div>
        </div>
      )}
      <div className={chartStyle === "donut" ? "grid gap-2 sm:grid-cols-2" : "space-y-3"}>
        {groups.map((g, i) => {
          const pct = total > 0 ? (g.count / total) * 100 : 0;
          const color = colors[i % colors.length];
          const key = BREAKDOWN_LABEL_KEY[g.key];
          const label = key ? t(key) : humanizeSelectValue(g.key);
          return (
            <div key={g.key}>
              <div className="mb-1 flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 text-slate-700">
                  <span className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />
                  {label}
                </span>
                <span className="font-medium text-slate-900">{g.count}</span>
              </div>
              {chartStyle === "bar" && <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
              </div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── List Widget ──

function formatCellValue(value: unknown, t: TFunc, locale: string): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") {
    // A relation may still be loading or unavailable. Never turn its internal
    // identifier into a plausible-looking business label.
    if (/^(?:rec|usr)_[\w-]+$/.test(value) || /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) return "—";
    if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return formatDateValue(value, locale) ?? value;
    if (/[_-]/.test(value) && !value.includes(" ") && !value.startsWith("usr_")) return humanizeSelectValue(value);
    return value;
  }
  if (typeof value === "number") return formatNumberValue(value, locale) ?? String(value);
  if (typeof value === "boolean") return value ? t("workspace.yes") : t("workspace.no");
  return String(value);
}

function ListWidget({
  widget,
  data,
  workspaceId,
}: {
  widget: WidgetDeclaration;
  data: WidgetDataResponse;
  workspaceId: string;
}) {
  // Keep record labels inside this widget's lifetime, rather than reusing the
  // global detail cache after a user/role switches and the widget remounts.
  return (
    <SWRConfig key={workspaceId} value={{ provider: () => new Map(), shouldRetryOnError: false }}>
      <ListWidgetTable widget={widget} data={data} workspaceId={workspaceId} />
    </SWRConfig>
  );
}

function WidgetRelationValue({ workspaceId, field, value }: {
  workspaceId: string;
  field: FieldDefinition;
  value: unknown;
}) {
  const target = field.validation?.targetObject;
  const path = typeof target === "string" && typeof value === "string" && value
    ? `/api/workspaces/${encodeURIComponent(workspaceId)}/objects/${encodeURIComponent(target)}/records/${encodeURIComponent(value)}`
    : null;
  // This is the ordinary detail endpoint: target-object permission, assignment
  // visibility, workspace isolation and soft deletion all remain enforced.
  const { data: record, error } = useSWR<Record<string, unknown>>(path);
  const label = !error && record
    ? ["name", "title", "subject", "summary", "number", "code", "email", "label", "work_order_number"]
      .map(key => record[key]).find((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    : undefined;
  if (!label) return <span className="text-slate-400">—</span>;
  const number = typeof record?.work_order_number === "string" ? record.work_order_number : null;
  return (
    <span className="block min-w-32">
      <span className="block font-medium text-slate-800">{label}</span>
      {number && number !== label && <span className="mt-0.5 block text-xs text-slate-400">{number}</span>}
    </span>
  );
}

function ListWidgetTable({ widget, data, workspaceId }: {
  widget: WidgetDeclaration;
  data: WidgetDataResponse;
  workspaceId: string;
}) {
  const { t, locale } = useI18n();
  const records = data.data.records ?? [];
  const columns = widget.data.columns ?? [];
  // Runtime schedule widgets have no business-object metadata endpoint.
  const runtimeObject = ["schedule_entries", "resources", "assignments"].includes(widget.data.object);
  const { data: metadata } = useSWR<ObjectDetailResponse>(!runtimeObject && records.length > 0
    ? `/api/workspaces/${encodeURIComponent(workspaceId)}/objects/${encodeURIComponent(widget.data.object)}`
    : null);
  const fields = new Map(metadata?.fields.map(field => [field.fieldKey, field]));

  if (records.length === 0) {
    return (
      <div className="app-card p-5">
        <h3 className="font-bold text-slate-900">{widget.label}</h3>
        <p className="mt-4 text-sm text-slate-400">{t("workspace.table.noData")}</p>
      </div>
    );
  }

  return (
    <div className="app-card overflow-hidden">
      <div className="border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 font-bold text-slate-900">
          <ListChecks size={18} className="text-slate-600" />
          {widget.label}
        </h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/50">
              {columns.map((col) => (
                <th key={col} className="px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  {fields.get(col)?.label ?? humanizeSelectValue(col.replace(/_id$/, ""))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.map((record, i) => (
              <tr key={(record.id as string) ?? i} className="border-b border-slate-50 last:border-0">
                {columns.map((col) => {
                  const field = fields.get(col);
                  return (
                    <td key={col} className="px-4 py-2.5 text-slate-700">
                      {field?.type === "lookup"
                        ? <WidgetRelationValue workspaceId={workspaceId} field={field} value={record[col]} />
                        : !field && col.endsWith("_id")
                          ? <span className="text-slate-400">—</span>
                          : formatCellValue(record[col], t, locale)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {widget.link && (
        <div className="border-t border-slate-100 px-5 py-3">
          <Link href={`/w/${workspaceId}${widget.link}`} className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
            {t("widget.viewAll")} →
          </Link>
        </div>
      )}
    </div>
  );
}

// ── Activity Feed Widget ──

function translateAction(action: string, t: TFunc): { label: string; color: string } {
  const colorMap: Record<string, string> = {
    "record.create": "text-emerald-600",
    "record.update": "text-blue-600",
    "record.delete": "text-red-600",
    "extension.apply": "text-violet-600",
    "extension.rollback": "text-orange-600",
    "api_key.create": "text-slate-600",
    "api_key.revoke": "text-slate-600",
    "form_submission.submit": "text-purple-600",
    "form_submission.accept": "text-emerald-600",
    "form_submission.return": "text-amber-600",
    "automation.create": "text-blue-600",
    "workflow.start": "text-indigo-600",
    "workflow.complete": "text-emerald-600",
    "work_item.create": "text-cyan-600",
    "work_item.complete": "text-emerald-600",
  };
  const key = ACTION_LABEL_KEY[action];
  return key
    ? { label: t(key), color: colorMap[action] ?? "text-slate-600" }
    : { label: ACTION_FALLBACK_LABEL[action] ?? humanizeToken(action), color: colorMap[action] ?? "text-slate-600" };
}

function ActivityFeedWidget({ widget, data }: { widget: WidgetDeclaration; data: WidgetDataResponse }) {
  const { t } = useI18n();
  const events = data.data.events ?? [];

  if (events.length === 0) {
    return (
      <div className="app-card p-5">
        <h3 className="font-bold text-slate-900">{widget.label}</h3>
        <p className="mt-4 text-sm text-slate-400">{t("widget.noActivity")}</p>
      </div>
    );
  }

  return (
    <div className="app-card overflow-hidden">
      <div className="border-b border-slate-100 px-5 py-4">
        <h3 className="flex items-center gap-2 font-bold text-slate-900">
          <Activity size={18} className="text-slate-600" />
          {widget.label}
        </h3>
      </div>
      <div className="divide-y divide-slate-50">
        {events.map((event) => {
          const { label, color } = translateAction(event.action, t);
          const entityName = getEntityName(event);
          return (
            <div key={event.id} className="flex items-start gap-3 px-5 py-3">
              <div className={`mt-1.5 size-2 shrink-0 rounded-full ${color.replace("text-", "bg-")}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-slate-700">
                  <span className={`font-medium ${color}`}>{label}</span>
                  {" "}
                  <span className="text-slate-600">{entityName}</span>
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {formatRelativeTime(event.createdAt, t)}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function getEntityName(event: {
  action?: string;
  entityType?: string;
  entityId: string;
  afterJson: string | null;
}): string {
  const generic = humanizeToken(event.entityType ?? "business event");
  if (!event.afterJson) return generic;
  try {
    const after = JSON.parse(event.afterJson);
    if (after.name || after.title || after.label) return after.name ?? after.title ?? after.label;
    if (after.subject_type) return `${humanizeToken(after.subject_type)} form`;
    if (after.form_definition_id) return "Form submission";
    if (after.return_reason) return "Revision requested";
    if (event.action?.startsWith("form_submission.")) return "Form submission";
    return generic;
  } catch {
    return generic;
  }
}

function humanizeToken(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

// ── Skeleton ──

function WidgetSkeleton({ widget }: { widget: WidgetDeclaration }) {
  const { t } = useI18n();
  return (
    <div className="app-card p-5">
      <div className="flex items-center gap-3">
        <div className="size-10 animate-pulse rounded-lg bg-slate-200" />
        <div className="flex-1">
          <div className="h-3 w-20 animate-pulse rounded bg-slate-200" />
        </div>
      </div>
      <div className="mt-4 h-8 w-16 animate-pulse rounded bg-slate-200" />
      <div className="mt-2 h-3 w-24 animate-pulse rounded bg-slate-100" />
      <p className="sr-only">{t("widget.loading", { label: widget.label })}</p>
    </div>
  );
}

// ── Error State ──

function WidgetError({
  widget,
  error,
  onRetry,
}: {
  widget: WidgetDeclaration;
  error: string;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="app-card p-5">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg bg-red-50">
          <AlertCircle size={20} className="text-red-600" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-medium text-slate-900">{widget.label}</p>
          <p className="mt-0.5 text-xs text-red-600">{error}</p>
        </div>
      </div>
      <button
        onClick={onRetry}
        className="mt-3 flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
      >
        <RefreshCw size={12} />{t("workspace.retry")}
      </button>
    </div>
  );
}

// ── Edit Mode Overlay ──

function EditModeOverlay({ widget }: { widget: WidgetDeclaration }) {
  return (
    <div className="absolute right-2 top-2 z-10 flex gap-1">
      <span className="rounded bg-slate-900/70 px-2 py-0.5 text-[10px] font-medium text-white">
        {widget.key}
      </span>
    </div>
  );
}
