import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server";

const target = { workspaceId: "demo ws", quoteId: "q-1" };
const write = { ...target, expectedVersion: 3, idempotencyKey: "quote-1" };
const quote = { id: "q-1", aggregate_version: 4, status: "in_review", grand_total: 300, currency: "USD" };
const receipt = {
  commandId: "quote-1", status: "succeeded", aggregate: quote, newVersion: 4, eventIds: ["event"], workItemIds: ["item"],
};
const ok = (data: unknown) => ({ success: true, data });
const denied = { success: false, error: { code: "AUTH_FORBIDDEN", message: "Denied" } };

function responses(...sequence: unknown[]) {
  const fetch = vi.fn();
  for (const value of sequence) {
    if (value instanceof Error) fetch.mockRejectedValueOnce(value);
    else fetch.mockResolvedValueOnce({ json: async () => value });
  }
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function call(name: string, args: Record<string, unknown>) {
  const client = new Client({ name: "quote-test", version: "1" });
  const [transport, other] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer().connect(other), client.connect(transport)]);
  try {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, data: JSON.parse((result.content as { text: string }[])[0].text) };
  } finally { await client.close(); }
}

afterEach(() => vi.unstubAllGlobals());

describe("quote actions", () => {
  it.each([
    ["in_review", "quote.approve", "reviewer"],
    ["approved", "quote.mark_sent", "sender"],
    ["sent", "quote.accept", "customer"],
  ])("keeps %s decisions in the responsible human's hands even when a contract exposes them", async (status, key, role) => {
    const http = responses(ok({ ...quote, status }), ok({ commands: [{ key }] }));
    const { data } = await call("quote.next_step", target);
    expect(data.transitions).toEqual([]);
    expect(data.humanAction).toContain(role);
    expect(http.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "GET"]);
  });

  it("reports only transitions available through this key and the named tools", async () => {
    responses(ok({ ...quote, status: "draft" }), ok({ commands: [{ key: "quote.submit_for_approval" }, { key: "quote.withdraw" }] }));
    const { data } = await call("quote.next_step", target);
    expect(data.transitions).toEqual(["quote.submit_for_approval"]);
  });

  it("uses current record visibility and does not probe command availability after a denial", async () => {
    const http = responses(denied);
    expect(await call("quote.next_step", target)).toEqual({ isError: true, data: denied.error });
    expect(http).toHaveBeenCalledOnce();
  });

  it("uses the installed command route and caller key, keeping replay separate from newer state", async () => {
    const http = responses(ok(receipt), ok({ ...quote, status: "approved", aggregate_version: 5, notes: "internal" }));
    const result = await call("quote.submit_for_approval", write);
    expect(http).toHaveBeenNthCalledWith(1, expect.stringMatching(/demo%20ws\/commands\/quote\.submit_for_approval$/), expect.objectContaining({
      method: "POST", body: JSON.stringify({ aggregateId: "q-1", expectedVersion: 3 }),
      headers: expect.objectContaining({ "Idempotency-Key": "quote-1" }),
    }));
    expect(result).toMatchObject({ isError: false, data: {
      command: receipt, readBack: { status: "verified", humanAction: expect.stringContaining("sender"), quote: { status: "approved" } },
    } });
    expect(result.data.readBack.quote).not.toHaveProperty("notes");
  });

  it.each([denied, { success: false, error: { code: "VERSION_CONFLICT" } }])("preserves denied or stale commands", async failure => {
    const http = responses(failure);
    expect(await call("quote.recalculate", write)).toEqual({ isError: true, data: failure.error });
    expect(http).toHaveBeenCalledOnce();
  });

  it.each([
    [300, "USD", "verified"],
    [299, "USD", "unavailable"],
    [300, "EUR", "unavailable"],
  ])("checks recalculated total %s %s at the same version", async (grand_total, currency, status) => {
    const draft = { ...quote, status: "draft" };
    const command = { ...receipt, aggregate: draft, workItemIds: [] };
    responses(ok(command), ok({ ...draft, grand_total, currency }));
    expect(await call("quote.recalculate", write)).toMatchObject({
      isError: false, data: { command, readBack: { status } },
    });
  });

  it.each([
    new Error("connection closed"),
    ok({ ...receipt, commandId: "wrong" }),
    ok({ ...receipt, aggregate: { ...quote, status: "draft" } }),
  ])("does not assume success after an uncertain or mismatched receipt", async response => {
    const http = responses(response);
    expect(await call("quote.submit_for_approval", write)).toMatchObject({
      isError: true, data: { code: "COMMAND_OUTCOME_UNKNOWN", idempotencyKey: "quote-1" },
    });
    expect(http).toHaveBeenCalledOnce();
  });

  it("does not verify a replay for a different expected version from an older server", async () => {
    const draft = { ...quote, status: "draft" };
    const http = responses(ok({ ...receipt, aggregate: draft }), ok(draft));
    expect(await call("quote.recalculate", { ...write, expectedVersion: 4 })).toMatchObject({
      isError: true, data: { code: "COMMAND_VERSION_MISMATCH" },
    });
    expect(http).toHaveBeenCalledOnce();
  });

  it.each([denied, ok({ ...quote, id: "wrong" }), ok({ ...quote, aggregate_version: 2 })])("leaves the receipt intact after unverifiable read-back", async response => {
    responses(ok(receipt), response);
    expect(await call("quote.submit_for_approval", write)).toMatchObject({
      isError: false, data: { command: receipt, readBack: { status: "unavailable" } },
    });
  });

  it.each([
    ["q-1", 3, "verified"], ["q-1", 4, "verified"], ["q-other", 3, "unavailable"],
  ])("matches the reverse Work Order source link for %s at v%s", async (source, expectedVersion, status) => {
    const converted = { ...quote, status: "converted", work_order_id: "wo-5" };
    const workOrder = { id: "wo-5", source_type: "quote", source_id: source, status: "new", aggregate_version: 1 };
    const http = responses(ok({ ...receipt, aggregate: converted }), ok(converted), ok(workOrder));
    const { data } = await call("quote.convert_to_work_order", { ...write, expectedVersion });
    expect(http.mock.calls[2][0]).toMatch(/demo%20ws\/objects\/work_order\/records\/wo-5$/);
    expect(data.readBack.status).toBe(status);
    if (status === "verified") expect(data.readBack.workOrder).toEqual(workOrder);
    else expect(data.readBack).not.toHaveProperty("workOrder");
  });
});
