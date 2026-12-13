import { locale } from "./adapters";
import { records, type Visit } from "./records";

// A single local date anchor for all the read-only workspace views in this tab.
export const visits: Visit[] = records(new Date(), locale);

function technicianRecords() {
  return Array.from(new Map(visits.map(v => [v.resource_id, {
    id: v.resource_id,
    resource_id: v.resource_id,
    name: v.resource_name,
    avatar_url: v.resource_avatar_url,
    skills: v.trade,
  }])).values());
}

function planningEntries(params: URLSearchParams) {
  const from = params.has("from") ? Date.parse(params.get("from")!) : -Infinity;
  const to = params.has("to") ? Date.parse(params.get("to")!) : Infinity;
  const overlap = params.get("overlap") === "true";
  const resources = params.get("resourceIds")?.split(",").map(id => id.trim()).filter(Boolean);
  const subject = params.get("subjectType");
  const status = params.get("status");

  const entries = visits.filter(v => {
    if (resources?.length && !resources.includes(v.resource_id)) return false;
    if (subject && subject !== v.subject_type) return false;
    if (status && status !== v.status) return false;
    const start = Date.parse(v.start_at);
    const end = Date.parse(v.end_at);
    // Match getScheduleEntryPage, including visits crossing a range boundary.
    return overlap ? end > from && start < to : start >= from && end <= to;
  }).map(v => ({
    // PlanningPage accepts the shared PlanningEntry shape. Synthetic sites
    // intentionally have no coordinates, so the app uses its unlocated list.
    ...v, latitude: null, longitude: null,
  }));
  return { entries, total: entries.length, truncated: false };
}

// Return parsed apiFetch payloads. Unrelated routes are left to other local
// adapters. No request or credential is ever sent to a workspace server.
export async function planningFetch(url: string, options?: RequestInit) {
  if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  if ((options?.method ?? "GET").toUpperCase() !== "GET" || options?.body != null) {
    throw new Error("Read-only demo");
  }
  const [path, query] = url.split("?", 2);
  switch (path) {
    case "/api/demo/session":
      // Omitting showcaseDate and timeZone preserves PlanningPage's normal
      // current-week view and the local civil dates of the sample records.
      return { success: true, data: { workspaceId: "acme", workspaceSlug: "acme", role: "viewer" } };
    case "/api/workspaces/acme/objects/technician/records":
      return { success: true, data: technicianRecords() };
    case "/api/workspaces/acme/planning/entries":
      return { success: true, data: planningEntries(new URLSearchParams(query)) };
  }
}
