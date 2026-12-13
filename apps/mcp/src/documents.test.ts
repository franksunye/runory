import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server";

const quoteInput = { workspaceId: "example", quoteId: "q1", revision: 4 };
const invoiceInput = { workspaceId: "example", invoiceId: "inv1" };

async function inspect(name: string, args: Record<string, unknown>, response: unknown) {
  const fetch = vi.fn().mockResolvedValue({ json: async () => response });
  vi.stubGlobal("fetch", fetch);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  const client = new Client({ name: "document-test", version: "1" }, { capabilities: {} });
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    const r = await client.callTool({ name, arguments: args });
    const data = JSON.parse((r.content as Array<{ text: string }>)[0].text);
    return { data, failed: !!r.isError, fetch };
  } finally { await client.close(); }
}
afterEach(() => vi.unstubAllGlobals());

const quote = {
  quoteId: "q1", revision: 4, status: "sent", quoteNumber: "Q1", generatedAt: "2026-12-12T03:45:00Z",
  snapshotHash: "abc", watermark: false, amountUnit: "major", currency: "USD",
  subtotal: 300, discountTotal: 0, taxTotal: 0, grandTotal: 300,
  lines: [{ description: "Repair", quantity: 2, unitPrice: 150, lineTotal: 300, private: "hidden" }],
};

describe("authorized MCP document inspection", () => {
  it("only uses the current audited document with stored major-unit totals", async () => {
    const r = await inspect("quote.inspect_document", quoteInput, { success: true, data: quote });
    expect(r.failed).toBe(false);
    expect(r.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/example\/quotes\/q1\/document\?format=json&revision=4$/), expect.objectContaining({ method: "GET" }));
    expect(r.data).toMatchObject({ amountUnit: "major", grandTotal: 300, revision: 4, lines: [{ lineTotal: 300 }] });
    expect(r.data.lines[0]).not.toHaveProperty("private");
  });

  it("preserves uncalculated totals only on watermarked drafts", async () => {
    const draft = { ...quote, status: "draft", watermark: true, revision: 0, lines: [],
      subtotal: null, discountTotal: null, taxTotal: null, grandTotal: null };
    const args = { ...quoteInput, revision: 0 };
    const read = await inspect("quote.inspect_document", args, { success: true, data: draft });
    expect(read.failed).toBe(false);
    expect(read.data).toMatchObject({ grandTotal: null, lines: [], watermark: true });
    const invalid = await inspect("quote.inspect_document", args,
      { success: true, data: { ...draft, status: "sent", watermark: false } });
    expect(invalid.failed).toBe(true);
  });

  it("rejects a mismatched revision even on a successful response", async () => {
    const r = await inspect("quote.inspect_document", { ...quoteInput, revision: 1 }, { success: true, data: quote });
    expect(r.failed).toBe(true);
    expect(r.data).not.toHaveProperty("grandTotal");
  });

  it("does not leak unrelated fields or infer payment from a zero balance", async () => {
    const invoice = { id: "inv1", invoice_number: "I-1", status: "void", aggregate_version: 3, work_order_id: "wo1", quote_id: "q1",
      currency: "USD", total_minor: 30000, amount_paid_minor: 0, balance_due_minor: 0, issued_at: "2026-12-12T03:45:00Z", memo: "private" };
    const r = await inspect("invoice.inspect", invoiceInput, { success: true, data: invoice });
    expect(r.failed).toBe(false);
    expect(r.data).toMatchObject({ status: "void", total_minor: 30000, amountUnit: "minor", amount_paid_minor: 0 });
    expect(r.data).not.toHaveProperty("memo");
    expect(r.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/example\/objects\/invoice\/records\/inv1$/), expect.objectContaining({ method: "GET" }));
    const other = await inspect("invoice.inspect", invoiceInput, { success: true, data: { ...invoice, id: "inv2" } });
    expect(other.failed).toBe(true);
  });

  it.each([["quote.inspect_document", quoteInput], ["invoice.inspect", invoiceInput]] as const)(
    "never retries a denied %s read through a different path", async (name, args) => {
      const result = await inspect(name, args, { success: false, error: { code: "AUTH_FORBIDDEN" } });
      expect(result.failed).toBe(true);
      expect(result.fetch).toHaveBeenCalledTimes(1);
      expect(result.data.code).toBe("AUTH_FORBIDDEN");
    },
  );
});
