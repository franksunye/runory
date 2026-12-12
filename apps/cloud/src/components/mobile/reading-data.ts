import { apiFetch, ApiFetchError } from "@/lib/api-fetch";

export type Row = Record<string, unknown> & { id: string };
export const pageSize = 25;

export function label(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

export function validId(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/^(\.|\.\.)$|[\\/\x00-\x1f]/.test(value);
}

export function workspaceApi(workspace: string) {
  return "/api/workspaces/" + encodeURIComponent(workspace);
}

export function mobilePath(workspace: string) {
  return "/m/w/" + encodeURIComponent(workspace);
}

export function recordsUrl(workspace: string, object: string) {
  return workspaceApi(workspace) + "/objects/" + object + "/records";
}

export function pageQuery(page: number, search?: string, relation?: [string, string]) {
  const query = new URLSearchParams({ limit: String(pageSize + 1), offset: String((page - 1) * pageSize) });
  if (search) query.set("search", search);
  if (relation) query.set("filter." + relation[0], relation[1]);
  return "?" + query;
}

export async function read<T>(url: string, signal: AbortSignal) {
  const result = await apiFetch<{success: boolean; data: T; error?: {status?: number}}>(url, {cache: "no-store", signal});
  if (!result?.success) throw new ApiFetchError("Read failed", result?.error?.status ?? 500);
  return result.data;
}

export function checkRow(data: Row | null, id: string) {
  if (!data || !validId(data.id) || data.id !== id) throw new ApiFetchError("Record unavailable", 404);
  return data;
}

export function checkPage(rows: Row[], relation?: [string, string]) {
  if (!Array.isArray(rows) || rows.length > pageSize + 1 ||
    rows.some(row => !validId(row?.id) || (relation && row[relation[0]] !== relation[1]))) {
    throw new Error("Invalid result page");
  }
  return rows;
}

export function dayKey(day: Date) {
  return [day.getFullYear(), String(day.getMonth()+1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
}

export function dayWindow(date: string | null, now = new Date()) {
  let start = new Date(date + "T00:00:00");
  if (!date || !Number.isFinite(start.getTime()) || dayKey(start) !== date) {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  // Calendar increments also work on 23- and 25-hour days.
  const shift = (delta: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + delta);
  const end = shift(1);
  const query = new URLSearchParams({ from: start.toISOString(), to: end.toISOString(), overlap: "true" });
  return { start, previous: dayKey(shift(-1)), next: dayKey(end), query };
}

export function scheduleLink(workspace: string, item: Row) {
  const subject = label(item.subjectType, item.subject_type);
  const id = label(item.subjectId, item.subject_id);
  if (!validId(id)) return null;
  const path = subject === "service_visit" ? "visits" : subject === "work_order" ? "work-orders" : null;
  return path ? mobilePath(workspace) + "/" + path + "/" + encodeURIComponent(id) : null;
}

export function scheduleState(item: Row) {
  const status = label(item.status);
  const detail = label(item.subjectStatus, item.subject_status);
  return status === "in_progress" && ["en_route", "on_site", "blocked"].includes(detail) ? detail : status;
}
