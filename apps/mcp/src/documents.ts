import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

interface DocumentApi {
  callApi(path: string): Promise<{ success?: boolean; data?: unknown; error?: unknown }>;
  resolveWorkspace(workspaceId?: string): string;
}

const id = z.string().trim().min(1).refine(s => s !== "." && s !== "..");
const workspaceId = id.optional().describe("Workspace ID or slug. Defaults to RUNORY_WORKSPACE_ID.");
const revision = z.number().int().nonnegative();
const currency = z.string().regex(/^[A-Z]{3}$/);
const quoteSummary = z.object({
  quoteId: id, revision, status: z.string(), quoteNumber: z.string(), generatedAt: z.string(),
  snapshotHash: z.string().nullable(), watermark: z.boolean(), amountUnit: z.literal("major"),
  currency, subtotal: z.number().nullable(), discountTotal: z.number().nullable(),
  taxTotal: z.number().nullable(), grandTotal: z.number().nullable(),
  lines: z.array(z.object({
    description: z.string(), quantity: z.number(), unit: z.string().nullish(), unitPrice: z.number(),
    discount: z.number().nullish(), tax: z.number().nullish(), lineTotal: z.number().nullable(),
  })),
}).refine(q => (q.status === "draft" && q.watermark) ||
  (q.subtotal !== null && q.discountTotal !== null && q.taxTotal !== null &&
    q.grandTotal !== null && q.lines.every(l => l.lineTotal !== null)));
// Whitelist invoice details. Generic record responses may contain customer,
// user, provider and extension fields that do not belong in this view.
const invoiceSummary = z.object({
  id, invoice_number: z.string(), status: z.enum(["issued", "partially_paid", "paid", "void"]),
  aggregate_version: z.number().int().positive(), work_order_id: id, quote_id: id.nullish(),
  currency, total_minor: z.number().int(), amount_paid_minor: z.number().int(),
  balance_due_minor: z.number().int(), issued_at: z.string(), due_at: z.string().nullish(),
  paid_at: z.string().nullish(), voided_at: z.string().nullish(), source_snapshot_hash: z.string().nullish(),
});

function result(value: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], ...(isError ? { isError } : {}) };
}

export function registerDocumentTools(server: McpServer, api: DocumentApi) {
  const base = (ws?: string) => "/api/workspaces/" + encodeURIComponent(id.parse(api.resolveWorkspace(ws)));
  const unavailable = () => result({ code: "DOCUMENT_UNAVAILABLE", message: "Cannot verify this document. Check the installed version, access and target." }, true);

  server.registerTool("quote.inspect_document", {
    description: "Inspect the exact current quote revision with line items, server totals in major currency units and draft watermark. Uncalculated draft amounts may be null. Requires visibility of the quote and all its lines. Generates an audit entry. Never sends or approves the quote.",
    inputSchema: { workspaceId, quoteId: id, revision: revision.describe("The quote revision_number, distinct from aggregate_version.") },
    annotations: { readOnlyHint: true },
  }, async input => {
    try {
      const path = base(input.workspaceId) + "/quotes/" + encodeURIComponent(input.quoteId) + "/document";
      const response = await api.callApi(path + "?format=json&revision=" + input.revision);
      if (!response.success) return result(response.error ?? { code: "DOCUMENT_UNAVAILABLE" }, true);
      const doc = quoteSummary.safeParse(response.data);
      return doc.success && doc.data.quoteId === input.quoteId && doc.data.revision === input.revision
        ? result(doc.data) : unavailable();
    } catch { return unavailable(); }
  });

  server.registerTool("invoice.inspect", {
    description: "Inspect an authorized invoice, its linked order, status, stored balance and totals in minor currency units. Requires invoice.read. No payment or delivery is initiated.",
    inputSchema: { workspaceId, invoiceId: id },
    annotations: { readOnlyHint: true },
  }, async input => {
    try {
      const response = await api.callApi(base(input.workspaceId) + "/objects/invoice/records/" + encodeURIComponent(input.invoiceId));
      if (!response.success) return result(response.error ?? { code: "DOCUMENT_UNAVAILABLE" }, true);
      const doc = invoiceSummary.safeParse(response.data);
      return doc.success && doc.data.id === input.invoiceId
        ? result({ ...doc.data, amountUnit: "minor" }) : unavailable();
    } catch { return unavailable(); }
  });
}
