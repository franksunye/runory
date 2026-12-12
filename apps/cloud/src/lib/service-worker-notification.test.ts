import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const origin = "https://runory.example.test";
const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

function client(path: string) {
  return { url: new URL(path, origin).href, focus: vi.fn().mockResolvedValue(undefined), navigate: vi.fn() };
}

function worker(windows: ReturnType<typeof client>[] = []) {
  const handlers = new Map<string, (event: unknown) => void>();
  const clients = { matchAll: vi.fn().mockResolvedValue(windows), openWindow: vi.fn().mockResolvedValue(undefined) };
  runInNewContext(source, {
    URL,
    self: {
      location: { origin },
      clients,
      addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    },
  });
  return {
    clients,
    async click(route: unknown) {
      let work: Promise<unknown> | undefined;
      const close = vi.fn();
      handlers.get("notificationclick")!({
        notification: { data: { route }, close },
        waitUntil: (pending: Promise<unknown>) => { work = pending; },
      });
      await work;
      expect(close).toHaveBeenCalledOnce();
    },
  };
}

describe("notification clicks reach the requested authenticated route", () => {
  const target = "/m/w/acme/visits/visit-1?work=review#evidence";

  it("keeps an open field form intact when receiving another job", async () => {
    const editing = client("/m/w/acme/work/abc/form?draft=2");
    const sw = worker([editing]);
    await sw.click(target);
    expect(editing.navigate).not.toHaveBeenCalled();
    expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + target);
  });

  it("opens the full task URL when the PWA is closed", async () => {
    const sw = worker();
    await sw.click(target);
    expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + target);
  });

  it("focuses an exact existing task including its query and hash", async () => {
    const exact = client(target);
    const sw = worker([exact]);
    await sw.click(target);
    expect(exact.focus).toHaveBeenCalledOnce();
    expect(exact.navigate).not.toHaveBeenCalled();
    expect(sw.clients.openWindow).not.toHaveBeenCalled();
  });

  it("navigates an already-open different task before focusing the result", async () => {
    const open = client("/m/w/acme/visits/visit-1?work=other");
    const destination = client(target);
    open.navigate.mockResolvedValue(destination);
    const sw = worker([open]);
    await sw.click(target);
    expect(open.navigate).toHaveBeenCalledWith(origin + target);
    expect(destination.focus).toHaveBeenCalledOnce();
    expect(open.focus).not.toHaveBeenCalled();
    expect(sw.clients.openWindow).not.toHaveBeenCalled();
  });

  it("lets normal navigation enforce sign-in or changed record access", async () => {
    const open = client("/m");
    const signIn = client("/login");
    open.navigate.mockResolvedValue(signIn);
    const sw = worker([open]);
    await sw.click(target);
    expect(open.navigate).toHaveBeenCalledWith(origin + target);
    expect(signIn.focus).toHaveBeenCalledOnce();
    expect(sw.clients.openWindow).not.toHaveBeenCalled();
  });

  it("does not focus or navigate a lookalike origin", async () => {
    const lookalike = client("https://runory.example.test.evil.test/m");
    const sw = worker([lookalike]);
    await sw.click(target);
    expect(lookalike.navigate).not.toHaveBeenCalled();
    expect(lookalike.focus).not.toHaveBeenCalled();
    expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + target);
  });

  it.each(["https://evil.test", "//evil.test", "/\\evil.test", "/\nevil.test", "javascript:alert(1)", "/api/auth/logout", "/m/../admin", null])(
    "uses the mobile entry for unsafe targets: %s", async (route) => {
      const sw = worker();
      await sw.click(route);
      expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + "/m");
    },
  );

  it("retains the supported customer-access destination", async () => {
    const sw = worker();
    await sw.click("/en/access?view=invoice");
    expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + "/en/access?view=invoice");
  });

  it("opens a new window if a matching client closes during navigation", async () => {
    const closed = client("/m");
    closed.navigate.mockRejectedValue(new Error("Client closed"));
    const sw = worker([closed]);
    await sw.click(target);
    expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + target);
  });
});
