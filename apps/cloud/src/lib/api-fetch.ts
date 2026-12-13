import { fetchWithMilestone } from "@/lib/cloud-measurement-client";
import { clearDeviceDrafts, clearWorkspaceDeviceDrafts, suspendDeviceDrafts } from "./mobile-device-draft";

/**
 * Unified client-side fetch wrapper.
 *
 * Prevents the class of bug where a `fetch().then(r => r.json())` call
 * receives an HTML response (404/500 page) and throws
 * "Unexpected token '<', '<!DOCTYPE'... is not valid JSON".
 *
 * Usage:
 *   import { apiFetch, apiPost } from "@/lib/api-fetch";
 *
 *   // GET
 *   const json = await apiFetch<MyDataType>("/api/workspaces/123/objects");
 *
 *   // POST
 *   const json = await apiPost<MyDataType>("/api/workspaces/123/commands/quote.submit", { recordId: "x" });
 *
 *   // With custom options
 *   const json = await apiFetch<MyDataType>(url, { headers: { "X-Requested-With": "XMLHttpRequest" } });
 */

export interface ApiResult<T> {
  success: boolean;
  data: T;
  error?: { message: string; code?: string; status?: number };
}

/** Preserve HTTP authority failures without changing existing Error handling. */
export class ApiFetchError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = "ApiFetchError";
  }
}

/**
 * Fetch a JSON API endpoint with automatic error handling.
 * Throws a descriptive Error if the response is not ok or not valid JSON.
 */
export async function apiFetch<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetchWithMilestone(url, init);

  if (res.headers.get("X-Runory-Clear-UI-State") === "true"
    || (res.ok && init?.method?.toUpperCase() === "POST" && ["/api/auth/logout", "/api/auth/sessions"].includes(url))) {
    clearDeviceDrafts();
  } else if (res.status === 401 && /^\/api\/(workspaces(?:\/|$|\?)|auth\/)/.test(url)) {
    suspendDeviceDrafts();
    if (typeof window !== "undefined" && url.startsWith("/api/workspaces")) {
      window.dispatchEvent(new Event("runory:workspace-session-expired"));
    }
  } else if ((res.status === 403 || res.status === 404) && (!init?.method || init.method.toUpperCase() === "GET")) {
    const workspace = url.match(/^\/api\/workspaces\/([^/?]+)\/?(?:\?.*)?$/)?.[1];
    if (workspace) clearWorkspaceDeviceDrafts(decodeURIComponent(workspace));
  }

  if (!res.ok) {
    // Try to parse a JSON error body; fall back to HTTP status.
    // Note: the throw must happen OUTSIDE the try/catch, otherwise the
    // catch would swallow it and replace it with a generic message.
    let message: string | null = null;
    let code: string | undefined;
    try {
      const body = await res.clone().json();
      message = body?.error?.message ?? null;
      code = typeof body?.error?.code === "string" ? body.error.code : undefined;
    } catch {
      // Response was not JSON (likely HTML error page) — fall through
    }
    throw new ApiFetchError(message ?? `Request failed: ${res.status} ${res.statusText}`, res.status, code);
  }

  const json = await res.json();
  if (url === "/api/auth/me" && (!init?.method || init.method.toUpperCase() === "GET") && json?.data?.authenticated === false) suspendDeviceDrafts();
  return json as T;
}

/**
 * POST to a JSON API endpoint with automatic error handling.
 * Automatically sets Content-Type: application/json and X-Requested-With header.
 */
export async function apiPost<T = unknown>(
  url: string,
  body?: unknown,
  init?: RequestInit
): Promise<T> {
  return apiFetch<T>(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      ...(init?.headers ?? {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    ...init,
  });
}

/**
 * PATCH a JSON API endpoint with automatic error handling.
 * Automatically sets Content-Type: application/json and X-Requested-With header.
 */
export async function apiPatch<T = unknown>(
  url: string,
  body?: unknown,
  init?: RequestInit
): Promise<T> {
  return apiFetch<T>(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      ...(init?.headers ?? {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    ...init,
  });
}

/**
 * DELETE a JSON API endpoint with automatic error handling.
 */
export async function apiDelete<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<T> {
  return apiFetch<T>(url, {
    method: "DELETE",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
}
