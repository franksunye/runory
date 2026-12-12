import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { disablePushDevice, loadPushSettings, savePushPreferences, sendPushTest, subscribePushDevice } from "./push-settings-client";

const fetchMock = vi.fn();
const workspace = "repair workspace/+";
const device = { endpoint: "https://push.example.test/device-secret", keys: { p256dh: "public-key", auth: "secret-key" } };
const status = {
  subscriptions: [{ id: "sub-device", status: "active" }],
  preferences: { globalEnabled: true, scheduleChangeEnabled: true },
  currentSubscriptionId: "sub-device",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async (input: string) => {
    const path = new URL(input, "https://runory.example.test").pathname;
    const data = path.endsWith("/config") ? { configured: true, publicKey: "vapid-public" }
      : path.endsWith("/status") ? status
      : path.endsWith("/test-remote") ? { dispatched: false, notificationId: null }
      : path.endsWith("/subscribe") ? status.subscriptions[0]
      : status.preferences;
    return Response.json({ success: true, data });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("mobile notification settings use the server contract", () => {
  it("loads configured state and combined status; device endpoints are body-only", async () => {
    const result = await loadPushSettings(workspace, device.endpoint);
    expect(result.config.configured).toBe(true);
    expect(result.status).toEqual(status);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, options] = fetchMock.mock.calls.find(([url]) => url.includes("/status"))!;
    expect(new URL(url, "https://runory.example.test").searchParams.get("w")).toBe(workspace);
    expect(url).not.toContain("device-secret");
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body)).toEqual({ endpoint: device.endpoint });
    expect(options.cache).toBe("no-store");
  });

  it("uses the compatible GET status when no browser device exists", async () => {
    await loadPushSettings(workspace);
    const [, options] = fetchMock.mock.calls.find(([url]) => url.includes("/status"))!;
    expect(options.method).toBeUndefined();
    expect(options.body).toBeUndefined();
  });

  it("sends browser keys, typed preferences and an owned subscription ID to their actual routes", async () => {
    await subscribePushDevice(workspace, device);
    await savePushPreferences(workspace, { scheduleChangeEnabled: false });
    await disablePushDevice(workspace, "sub-device");
    expect(fetchMock.mock.calls.map(([url, options]) => ({
      path: new URL(url, "https://runory.example.test").pathname,
      workspace: new URL(url, "https://runory.example.test").searchParams.get("w"),
      method: options.method,
      body: JSON.parse(options.body),
    }))).toEqual([
      { path: "/api/push/subscribe", workspace, method: "POST", body: device },
      { path: "/api/push/preferences", workspace, method: "PATCH", body: { scheduleChangeEnabled: false } },
      { path: "/api/push/unsubscribe", workspace, method: "DELETE", body: { subscriptionId: "sub-device" } },
    ]);
  });

  it("preserves not-dispatched test results and does not report them as delivery", async () => {
    expect(await sendPushTest(workspace)).toEqual({ dispatched: false, notificationId: null });
  });

  it("surfaces status failures instead of silently showing an empty settings state", async () => {
    fetchMock.mockResolvedValue(Response.json({ success: false, error: { message: "Membership required" } }, { status: 401 }));
    await expect(loadPushSettings(workspace)).rejects.toThrow("Membership required");
  });
});
