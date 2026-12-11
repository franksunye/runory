/** A proposed calendar window is navigation context, never a booking. */
export interface DispatchSuggestion {
  resourceId: string;
  startsAt: string;
  endsAt: string;
}

type Query = Pick<URLSearchParams, "get">;

export function dispatchSuggestion(query: Query): DispatchSuggestion | null {
  if (query.get("dispatch") !== "1") return null;
  const resourceId = query.get("resourceId")?.trim();
  const startsAt = query.get("startsAt") ?? "";
  const endsAt = query.get("endsAt") ?? "";
  // Links created by this surface use UTC ISO strings. Reject incomplete,
  // timezone-free, normalized-invalid, and reversed dates instead of guessing.
  const valid = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
  };
  if (!resourceId || !valid(startsAt) || !valid(endsAt) || Date.parse(startsAt) >= Date.parse(endsAt)) return null;
  return { resourceId, startsAt, endsAt };
}

export function dispatchSuggestionHref(workspaceId: string, workOrderId: string, suggestion: DispatchSuggestion, callId?: string) {
  const query = new URLSearchParams({ dispatch: "1", ...suggestion });
  if (callId) query.set("fromCall", callId);
  return `/w/${encodeURIComponent(workspaceId)}/work-orders/${encodeURIComponent(workOrderId)}?${query}`;
}

export function localDateTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function technicianForResource(records: Array<{ id?: unknown; resource_id?: unknown }>, resourceId: string): string {
  const matching = records.filter(record => record.resource_id === resourceId && typeof record.id === "string");
  return matching.length === 1 ? String(matching[0].id) : "";
}

export function selectedCallVisit(directId: string, selectedId: string, related: Array<{ id?: unknown }>): string {
  const ids = related.map(record => typeof record.id === "string" ? record.id : "").filter(Boolean);
  if (selectedId && (selectedId === directId || ids.includes(selectedId))) return selectedId;
  if (directId) return directId;
  return ids.length === 1 ? ids[0] : "";
}

export interface DispatchScheduleEntry {
  id: string;
  subjectId: string;
  subjectType: string;
  scheduleStatus?: string;
  status: string;
  conflictState?: string;
}

export function dispatchScheduleState(entry?: DispatchScheduleEntry): "confirmed" | "conflict" | "unverified" {
  if (!entry) return "unverified";
  if (entry.conflictState === "conflict") return "conflict";
  return (entry.scheduleStatus ?? entry.status) === "confirmed" ? "confirmed" : "unverified";
}
