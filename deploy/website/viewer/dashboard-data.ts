import type { WidgetDataResponse } from "@/components/widgets/WidgetRenderer";
import { locale } from "./adapters";
import { visits } from "./planning-data";

const zh = locale === "zh";
const moduleId = "runory.service-visit";
const instance = "default";
const object = "service_visit";

function metric(status: string, label: string, icon: string, tone: string): WidgetDataResponse {
  return {
    widget: {
      key: status, label, icon, tone, type: "metric_card",
      data: { object, kind: "count", where: `status = '${status}'` },
    },
    data: { kind: "count", count: visits.filter(v => v.status === status).length },
  };
}

function byTechnician(): WidgetDataResponse {
  const counts = new Map<string, number>();
  for (const visit of visits) {
    counts.set(visit.resource_name, (counts.get(visit.resource_name) ?? 0) + 1);
  }
  return {
    widget: {
      key: "visits_by_technician", type: "breakdown", label: zh ? "各技师的预约数" : "Visits by technician",
      icon: "users", tone: "indigo", visualization: { type: "bar" },
      data: { object, kind: "group_count", groupBy: "technician_id" },
    },
    data: { kind: "group_count", groups: Array.from(counts, ([key, count]) => ({ key, count })) },
  };
}

// WidgetRenderer labels this chart as new records per UTC day. Group by
// creation time, not scheduled start, and include dates with zero bookings.
function createdByDay(): WidgetDataResponse {
  const counts = new Map<string, number>();
  for (const visit of visits) {
    const day = visit.created_at.slice(0, 10);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const today = new Date();
  const series = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(today);
    day.setUTCDate(today.getUTCDate() - 29 + i);
    const date = day.toISOString().slice(0, 10);
    return { date, count: counts.get(date) ?? 0 };
  });
  return {
    widget: {
      key: "new_visits", type: "trend_chart", label: zh ? "每日新增预约" : "New visits by day",
      icon: "trending-up", tone: "indigo", visualization: { type: "bar" },
      data: { object, kind: "timeseries", groupBy: "created_at", range: "30d" },
    },
    data: { kind: "timeseries", series },
  };
}

function dashboard() {
  const widgets = [
    metric("scheduled", zh ? "已安排" : "Scheduled", "clock", "indigo"),
    metric("in_progress", zh ? "服务中" : "In progress", "activity", "amber"),
    metric("completed", zh ? "已完成" : "Completed", "check-circle", "emerald"),
    metric("cancelled", zh ? "已取消" : "Cancelled", "list-checks", "slate"),
    createdByDay(), byTechnician(),
  ];
  return widgets.map(({ widget, data }, position) => ({
    moduleId, instance, widgetKey: widget.key, widget, data, position,
    zone: widget.type === "metric_card" ? "metrics" : "trends",
  }));
}

// The real dashboard reads layout via GET and resolves widget data using
// a read-only batch POST. Only public fixture data can satisfy these calls.
export async function dashboardFetch(url: string, options?: RequestInit) {
  if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const method = (options?.method ?? "GET").toUpperCase();
  if (url === "/api/workspaces/acme/dashboard/layout" && method === "GET" && options?.body == null) {
    const layout = dashboard().map(({ data, ...item }) => ({ ...item, hidden: false, configOverride: null }));
    return { success: true, data: { layout, availableWidgets: [] } };
  }
  if (url === "/api/workspaces/acme/widgets/batch" && method === "POST" && typeof options?.body === "string") {
    const request = JSON.parse(options.body);
    if (!Array.isArray(request?.items)) throw new Error("Invalid widget request");
    const widgets = dashboard();
    const results = widgets.filter(widget => request.items.some((item: typeof widget) =>
      item?.moduleId === moduleId && item.instance === instance
      && item.widgetKey === widget.widgetKey && item.zone === widget.zone
    )).map(({ widget, data }) => ({
      key: `${moduleId}:${widget.key}:${instance}`, ok: true, widget, data,
    }));
    return { success: true, data: { results } };
  }
  // Leave other GET routes to the local record adapter.
  if (method !== "GET" || options?.body != null) throw new Error("Read-only demo");
}
