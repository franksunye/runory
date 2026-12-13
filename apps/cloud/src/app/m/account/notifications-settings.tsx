"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  BellRing,
  BellOff,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Smartphone,
  Send,
  Loader2,
  CheckCircle2,
  XCircle,
  Monitor,
} from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import type { MessageKey } from "@/i18n/messages";
import type { PushPreferencesRecord, PushPreferencesUpdate, PushSubscriptionSafe } from "@runory/platform-core";
import { disablePushDevice, loadPushSettings, savePushPreferences, sendPushTest, subscribePushDevice, type PushConfig } from "./push-settings-client";

// Only expose the categories applicable to workspace members.
const NOTIFICATION_CATEGORIES: ReadonlyArray<{
  key: keyof PushPreferencesUpdate;
  labelKey: MessageKey;
}> = [
  { key: "globalEnabled", labelKey: "mobile.notificationsCategoryAll" },
  { key: "workAssignmentEnabled", labelKey: "mobile.notificationsCategoryAssignment" },
  { key: "scheduleChangeEnabled", labelKey: "mobile.notificationsCategorySchedule" },
  { key: "workReturnedEnabled", labelKey: "mobile.notificationsCategoryReturned" },
  { key: "approvalReadyEnabled", labelKey: "mobile.notificationsCategoryApproval" },
];

// ── Helpers ──

/**
 * Convert a base64url-encoded VAPID public key to an ArrayBuffer,
 * suitable for `pushManager.subscribe({ applicationServerKey })`.
 *
 * Returns ArrayBuffer (not Uint8Array) to satisfy the BufferSource type
 * in TypeScript 5.7+ where Uint8Array is generic over ArrayBufferLike.
 */
function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return buffer;
}

/**
 * Returns true if the page is running in standalone (PWA) mode.
 */
function isStandalonePWA(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari uses navigator.standalone
    (window.navigator as unknown as { standalone?: boolean }).standalone ===
      true
  );
}

// ── Toggle sub-component ──

function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
        checked ? "bg-indigo-600" : "bg-slate-200"
      } ${disabled ? "opacity-50" : "active:scale-95"}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

// ── Main component ──

export function NotificationsSettings({ workspaceId }: { workspaceId?: string }) {
  const { t, locale } = useI18n();
  const [installation, setInstallation] = useState<"apple" | "android" | "other">("other");

  // Browser capability state
  const [pushSupported, setPushSupported] = useState(false);
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermission>("default");
  const [standalone, setStandalone] = useState(false);

  // API state
  const [config, setConfig] = useState<PushConfig | null>(null);
  const [preferences, setPreferences] = useState<PushPreferencesRecord | null>(null);
  const [subscriptions, setSubscriptions] = useState<PushSubscriptionSafe[]>(
    []
  );
  const [currentSubscriptionId, setCurrentSubscriptionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Action state
  const [actionLoading, setActionLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Read the selected membership and reconcile the current browser endpoint
  // without returning endpoint/key material or putting it in a URL.
  const loadAll = useCallback(async () => {
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const registration = "serviceWorker" in navigator && "PushManager" in window
        ? await navigator.serviceWorker.getRegistration()
        : undefined;
      const local = await registration?.pushManager.getSubscription();
      const { config: nextConfig, status } = await loadPushSettings(workspaceId, local?.endpoint);
      setConfig(nextConfig);
      setPreferences(status.preferences);
      setSubscriptions(status.subscriptions);
      setCurrentSubscriptionId(status.currentSubscriptionId);
    } catch (error) {
      setConfig(null);
      setPreferences(null);
      setSubscriptions([]);
      setCurrentSubscriptionId(null);
      setStatusMessage({ type: "error", text: error instanceof Error ? error.message : t("mobile.errorOccurred") });
    } finally {
      setLoading(false);
    }
  }, [workspaceId, t]);

  useEffect(() => {
    // Browser capability checks (client-side only)
    setPushSupported(
      typeof window !== "undefined" &&
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window
    );
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotificationPermission(Notification.permission);
    }
    setStandalone(isStandalonePWA());
    if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) setInstallation("apple");
    else if (/Android/.test(navigator.userAgent)) setInstallation("android");

    void loadAll();
  }, [loadAll]);

  // Permission is requested only from this explicit user action.
  const handleEnablePush = useCallback(async () => {
    if (!workspaceId || !pushSupported || !config?.configured || !config.publicKey || notificationPermission === "denied") return;
    setStatusMessage(null);
    setActionLoading(true);
    try {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission !== "granted") {
        setStatusMessage({ type: "error", text: t("mobile.notificationsPermissionRequired") });
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) throw new Error(t("mobile.notificationsWorkerNotReady"));
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
      const saved = await subscribePushDevice(workspaceId, subscription.toJSON());
      setCurrentSubscriptionId(saved.id);
      setStatusMessage({ type: "success", text: t("mobile.notificationsEnabled") });
      await loadAll();
    } catch (error) {
      setStatusMessage({ type: "error", text: error instanceof Error ? error.message : t("mobile.errorOccurred") });
    } finally {
      setActionLoading(false);
    }
  }, [workspaceId, pushSupported, config, notificationPermission, t, loadAll]);

  const handleDisablePush = useCallback(async () => {
    if (!workspaceId || !currentSubscriptionId) return;
    setStatusMessage(null);
    setActionLoading(true);
    try {
      // Disable only this membership's device registration. The browser endpoint
      // may serve another workspace; unsubscribing it would disable those too.
      await disablePushDevice(workspaceId, currentSubscriptionId);
      setCurrentSubscriptionId(null);
      setStatusMessage({ type: "success", text: t("mobile.notificationsDisabled") });
      await loadAll();
    } catch (error) {
      setStatusMessage({ type: "error", text: error instanceof Error ? error.message : t("mobile.errorOccurred") });
    } finally {
      setActionLoading(false);
    }
  }, [workspaceId, currentSubscriptionId, t, loadAll]);

  const handleTogglePreference = useCallback(
    async (category: keyof PushPreferencesUpdate, enabled: boolean) => {
      if (!workspaceId || !preferences) return;
      const previous = preferences;
      setPreferences({ ...previous, [category]: enabled });
      setActionLoading(true);
      try {
        setPreferences(await savePushPreferences(workspaceId, { [category]: enabled }));
      } catch (error) {
        setPreferences(previous);
        setStatusMessage({ type: "error", text: error instanceof Error ? error.message : t("mobile.errorOccurred") });
      } finally {
        setActionLoading(false);
      }
    },
    [workspaceId, preferences, t]
  );

  const handleSendTest = useCallback(async () => {
    if (!workspaceId) return;
    setStatusMessage(null);
    setActionLoading(true);
    try {
      const result = await sendPushTest(workspaceId);
      setStatusMessage({
        type: result.dispatched ? "success" : "error",
        text: t(result.dispatched ? "mobile.notificationsTestSent" : "mobile.notificationsTestNotQueued"),
      });
    } catch (error) {
      setStatusMessage({ type: "error", text: error instanceof Error ? error.message : t("mobile.errorOccurred") });
    } finally {
      setActionLoading(false);
    }
  }, [workspaceId, t]);

  // A device registration can survive the server turning Web Push off.
  const vapidConfigured = Boolean(config?.configured && config.publicKey);
  const pushEnabled = vapidConfigured && pushSupported && Boolean(currentSubscriptionId)
    && notificationPermission === "granted" && Boolean(preferences?.globalEnabled);

  if (!workspaceId) {
    return <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
      <a href="/m" className="font-semibold text-indigo-600">{t("mobile.notificationsSelectWorkspace")}</a>
    </section>;
  }

  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-slate-400">
        {t("mobile.notificationsTitle")}
      </h2>

      <div className="space-y-3">
        {/* ── Push status card ── */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${
                pushEnabled ? "bg-green-50" : "bg-slate-100"
              }`}
            >
              {pushEnabled ? (
                <BellRing size={20} className="text-green-600" />
              ) : (
                <BellOff size={20} className="text-slate-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900">
                {t("mobile.notificationsPushStatus")}
              </p>
              <p className="text-xs text-slate-500">
                {loading
                  ? t("mobile.loading")
                  : pushEnabled
                    ? t("mobile.notificationsPushEnabled")
                    : t("mobile.notificationsPushDisabled")}
              </p>
            </div>
          </div>

          {/* VAPID configuration indicator */}
          {!loading && (
            <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
              {vapidConfigured ? (
                <ShieldCheck size={14} className="text-green-500" />
              ) : (
                <ShieldAlert size={14} className="text-amber-500" />
              )}
              <span className="text-xs text-slate-500">
                {vapidConfigured
                  ? t("mobile.notificationsVapidConfigured")
                  : t("mobile.notificationsVapidNotConfigured")}
              </span>
            </div>
          )}

          {/* Warning: browser does not support Push API */}
          {!loading && !pushSupported && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3">
              <AlertTriangle
                size={16}
                className="mt-0.5 shrink-0 text-amber-500"
              />
              <p className="text-xs leading-relaxed text-amber-700">
                {t("mobile.notificationsBrowserNotSupported")}
              </p>
            </div>
          )}

          {/* Warning: permission denied — guide user to browser settings */}
          {!loading &&
            pushSupported &&
            notificationPermission === "denied" && (
              <div className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 p-3">
                <AlertTriangle
                  size={16}
                  className="mt-0.5 shrink-0 text-red-500"
                />
                <p className="text-xs leading-relaxed text-red-700">
                  {t("mobile.notificationsPermissionDenied")}
                </p>
              </div>
            )}

          {/* Hint: install as PWA for best push support */}
          {!loading &&
            notificationPermission !== "denied" &&
            !standalone && (
              <div className="mt-3 flex items-start gap-2 rounded-lg bg-blue-50 p-3">
                <Smartphone
                  size={16}
                  className="mt-0.5 shrink-0 text-blue-500"
                />
                <p className="text-xs leading-relaxed text-blue-700">
                  {installation === "apple"
                    ? (locale === "zh" ? "用 Safari 打开本页，点「分享」→「添加到主屏幕」。从主屏幕打开 Runory 后再启用通知。" : "In Safari, tap Share → Add to Home Screen. Open Runory from the Home Screen to enable notifications.")
                    : installation === "android"
                      ? (locale === "zh" ? "在 Chrome 菜单中选择「添加到主屏幕」或「安装应用」，然后从主屏幕打开 Runory。" : "In Chrome, open the menu and choose Add to Home screen or Install app. Launch Runory from your Home screen.")
                      : t("mobile.notificationsInstallPWA")}
                </p>
              </div>
            )}

          {/* Inline status message (success / error) */}
          {statusMessage && (
            <div
              className={`mt-3 flex items-start gap-2 rounded-lg p-3 ${
                statusMessage.type === "success"
                  ? "bg-green-50"
                  : "bg-red-50"
              }`}
            >
              {statusMessage.type === "success" ? (
                <CheckCircle2
                  size={16}
                  className="mt-0.5 shrink-0 text-green-500"
                />
              ) : (
                <XCircle
                  size={16}
                  className="mt-0.5 shrink-0 text-red-500"
                />
              )}
              <p
                className={`text-xs leading-relaxed ${
                  statusMessage.type === "success"
                    ? "text-green-700"
                    : "text-red-700"
                }`}
              >
                {statusMessage.text}
              </p>
            </div>
          )}

          {/* Action buttons */}
          {!loading && (pushSupported || currentSubscriptionId) && (
            <div className="mt-4 space-y-2">
              {!currentSubscriptionId ? (
                <button
                  onClick={() => void handleEnablePush()}
                  disabled={actionLoading || !vapidConfigured || notificationPermission === "denied"}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition active:bg-indigo-700 disabled:opacity-50"
                >
                  {actionLoading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Bell size={16} />
                  )}
                  {actionLoading
                    ? t("mobile.notificationsSubscribing")
                    : t("mobile.notificationsEnable")}
                </button>
              ) : (
                <button
                  onClick={() => void handleDisablePush()}
                  disabled={actionLoading}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-600 transition active:bg-red-50 disabled:opacity-50"
                >
                  {actionLoading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <BellOff size={16} />
                  )}
                  {t("mobile.notificationsDisable")}
                </button>
              )}

              {pushEnabled && (
                <button
                  onClick={() => void handleSendTest()}
                  disabled={actionLoading || !preferences?.approvalReadyEnabled}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition active:bg-slate-50 disabled:opacity-50"
                >
                  {actionLoading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Send size={16} />
                  )}
                  {t("mobile.notificationsSendTest")}
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── Notification preferences card ── */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-bold text-slate-900">
              {t("mobile.notificationsPreferences")}
            </p>
          </div>
          <div>
            {NOTIFICATION_CATEGORIES.map((cat, idx) => (
              <div
                key={cat.key}
                className={`flex min-h-[48px] items-center gap-3 px-4 ${
                  idx > 0 ? "border-t border-slate-100" : ""
                }`}
              >
                <span className="flex-1 text-sm font-medium text-slate-700">
                  {t(cat.labelKey)}
                </span>
                <Toggle
                  label={t(cat.labelKey)}
                  checked={preferences?.[cat.key] ?? true}
                  onChange={() =>
                    void handleTogglePreference(
                      cat.key,
                      !(preferences?.[cat.key] ?? true)
                    )
                  }
                  disabled={loading || actionLoading || !preferences || (cat.key !== "globalEnabled" && !preferences.globalEnabled)}
                />
              </div>
            ))}
          </div>
        </div>

        {/* ── Active devices (subscription list) card ── */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-bold text-slate-900">
              {t("mobile.notificationsSubscriptions")}
            </p>
          </div>
          {loading ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 size={20} className="animate-spin text-slate-400" />
            </div>
          ) : subscriptions.length === 0 ? (
            <div className="px-4 py-6 text-center">
              <Monitor size={20} className="mx-auto text-slate-300" />
              <p className="mt-2 text-xs text-slate-400">
                {t("mobile.notificationsNoSubscriptions")}
              </p>
            </div>
          ) : (
            <div>
              {subscriptions.map((sub, idx) => (
                <div
                  key={sub.id}
                  className={`flex items-center gap-3 px-4 py-3 ${
                    idx > 0 ? "border-t border-slate-100" : ""
                  }`}
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100">
                    <Monitor size={14} className="text-slate-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs font-semibold text-slate-700">
                      {sub.id === currentSubscriptionId ? t("mobile.notificationsThisDevice") : `${t("mobile.notificationsDevice")} ${idx + 1}`}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {sub.status}
                    </p>
                  </div>
                  {sub.lastAcceptedAt && (
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {new Date(sub.lastAcceptedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
