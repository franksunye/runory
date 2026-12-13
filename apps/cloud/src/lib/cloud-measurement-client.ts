import { MILESTONE_HEADER } from "./cloud-measurement";

declare global {
  interface Window {
    runoryAnalyticsEnabled?: () => boolean;
    runoryTrack?: (name: string) => boolean;
  }
}

export function trackPage() {
  try { window.runoryTrack?.("page_view"); } catch { /* Optional telemetry must never block navigation. */ }
}

// Only these four successful, server-verified actions can leave the application.
// No URLs, account details, request bodies, response data or IDs reach the tag.
function milestones(url: string) {
  if (url === "/api/auth/verify-otp") return ["sign_up", "login"];
  if (url === "/api/workspaces") return ["workspace_created"];
  if (/^\/api\/workspaces\/[^/?]+\/field-starter$/.test(url)) return ["template_installed"];
  if (/^\/api\/workspaces\/[^/?]+\/commands\/work_order\.create_visit$/.test(url)) return ["first_visit_scheduled"];
  return [];
}

export async function fetchWithMilestone(url: string, init?: RequestInit) {
  if (init?.method?.toUpperCase() !== "POST" || typeof window === "undefined") return fetch(url, init);
  const allowed = milestones(url);
  let enabled = false;
  try { enabled = allowed.length > 0 && window.runoryAnalyticsEnabled?.() === true; } catch { /* fail closed */ }
  if (!enabled) return fetch(url, init);
  const headers = new Headers(init.headers);
  headers.set(MILESTONE_HEADER, "request");
  const response = await fetch(url, { ...init, headers });
  try {
    const event = response.headers.get(MILESTONE_HEADER);
    if (response.ok && event && allowed.includes(event) && window.runoryAnalyticsEnabled?.()) {
      window.runoryTrack?.(event);
    }
  } catch { /* A blocked tag must not turn a committed command into a UI failure. */ }
  return response;
}
