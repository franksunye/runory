import { createECDH, randomBytes } from "node:crypto";
import webpush from "web-push";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildPushPayload, sendPushNotification } from "./web-push-provider";
import { hashEndpoint, type PushSubscriptionRecord } from "./push-subscriptions";

// Validate the actual encrypted HTTP request locally. Replace only the transport,
// retaining web-push's real VAPID, encryption and Topic validation.
const browser = createECDH("prime256v1");
const endpoint = "https://fcm.googleapis.com/fcm/send/qa";
const subscription: PushSubscriptionRecord = {
  id: "device-qa", workspaceId: "ws-qa", principalType: "workspace_membership",
  principalId: "member-qa", endpoint, endpointHash: hashEndpoint(endpoint),
  p256dh: browser.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url"),
  status: "active", userAgentSummary: null, createdAt: new Date().toISOString(),
  lastVerifiedAt: null, lastAcceptedAt: null, lastErrorCode: null,
};
const transport = vi.spyOn(webpush, "sendNotification").mockImplementation(async (device, payload, options) => {
  if (!payload) throw new Error("Missing payload");
  const request = webpush.generateRequestDetails(device, payload, options);
  if (!request.body.length) throw new Error("No encrypted body");
  return { statusCode: 201, body: "", headers: {} };
});

beforeAll(() => {
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "mailto:push@example.invalid");
});

afterAll(() => {
  transport.mockRestore();
  vi.unstubAllEnvs();
});

it.each(["push-test", "assignment:asgn_123", "schedule:sched_123", "work-item:wi_123",
  "quote:cag_123", "visit-complete:cag_123", "x".repeat(45)])(
  "constructs an encrypted provider request for the notification tag %s", async (tag) => {
    transport.mockClear();
    const payload = buildPushPayload({
      notificationId: "ntf-qa", title: "Work updated", body: "Open to review.", route: "/m", tag,
    });
    const result = await sendPushNotification(subscription, payload);
    expect(transport).toHaveBeenCalledTimes(1);
    const [, serialized, options] = transport.mock.calls[0];
    expect(JSON.parse(String(serialized))).toMatchObject({ tag, version: 1, route: "/m" });
    // The optional provider Topic is distinct from the browser's visible notification tag.
    if (options?.topic !== undefined) expect(options.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(result).toMatchObject({ accepted: true, statusCode: 201, expired: false });
  },
);

it("never contacts an arbitrary HTTPS endpoint", async () => {
  transport.mockClear();
  const payload = buildPushPayload({ notificationId: "ntf", title: "Review", body: "Open", route: "/m" });
  for (const url of ["https://unrelated.invalid/path", "https://fcm.googleapis.com.unrelated.invalid/path"]) {
    expect(await sendPushNotification({ ...subscription, endpoint: url }, payload)).toMatchObject({ accepted: false });
  }
  expect(transport).not.toHaveBeenCalled();
});
