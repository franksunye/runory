/** Bounded browser payloads. Never include subscription material in errors. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function isSubscriptionKey(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && /^[A-Za-z0-9_-]+={0,2}$/.test(value);
}

export function parseSubscription(value: unknown) {
  if (!isObject(value) || !isPushEndpoint(value.endpoint)) return null;
  // Browser PushSubscription.toJSON() is canonical. Retain flat keys for
  // existing API clients; reject ambiguous mixed representations.
  const keys = value.keys === undefined ? value : value.keys;
  if (!isObject(keys) || !isSubscriptionKey(keys.p256dh) || !isSubscriptionKey(keys.auth)) return null;
  if (value.keys !== undefined && (value.p256dh !== undefined || value.auth !== undefined)) return null;
  if (value.userAgentSummary !== undefined && (typeof value.userAgentSummary !== "string" || value.userAgentSummary.length > 256)) return null;
  return {
    endpoint: value.endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    userAgentSummary: value.userAgentSummary as string | undefined,
  };
}
