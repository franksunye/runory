import type { PushPreferencesRecord, PushPreferencesUpdate, PushSubscriptionSafe } from "@runory/platform-core";
import { apiFetch, apiPatch, apiPost, type ApiResult } from "@/lib/api-fetch";

export interface PushConfig {
  configured: boolean;
  publicKey?: string | null;
}

export interface PushStatus {
  subscriptions: PushSubscriptionSafe[];
  preferences: PushPreferencesRecord;
  currentSubscriptionId: string | null;
}

function endpoint(action: string, workspace: string): string {
  return `/api/push/${action}?${new URLSearchParams({ w: workspace })}`;
}

export async function loadPushSettings(workspace: string, deviceEndpoint?: string) {
  const [config, status] = await Promise.all([
    apiFetch<ApiResult<PushConfig>>("/api/push/config", { cache: "no-store" }),
    deviceEndpoint
      ? apiPost<ApiResult<PushStatus>>(endpoint("status", workspace), { endpoint: deviceEndpoint }, { cache: "no-store" })
      : apiFetch<ApiResult<PushStatus>>(endpoint("status", workspace), { cache: "no-store" }),
  ]);
  return { config: config.data, status: status.data };
}

export async function subscribePushDevice(workspace: string, subscription: PushSubscriptionJSON) {
  return (await apiPost<ApiResult<PushSubscriptionSafe>>(endpoint("subscribe", workspace), subscription)).data;
}

export async function disablePushDevice(workspace: string, subscriptionId: string) {
  await apiFetch(endpoint("unsubscribe", workspace), {
    method: "DELETE",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify({ subscriptionId }),
  });
}

export async function savePushPreferences(workspace: string, update: PushPreferencesUpdate) {
  return (await apiPatch<ApiResult<PushPreferencesRecord>>(endpoint("preferences", workspace), update)).data;
}

export async function sendPushTest(workspace: string) {
  return (await apiPost<ApiResult<{ dispatched: boolean; notificationId: string | null }>>(endpoint("test-remote", workspace))).data;
}
