import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

interface QuoteApi {
  callApi(path: string, method?: string, body?: unknown, idempotencyKey?: string): Promise<{
    success?: boolean; data?: unknown; error?: unknown;
  }>;
  resolveWorkspace(workspaceId?: string): string;
}

const id = z.string().trim().min(1).refine(s => s !== "." && s !== "..");
const target = {
  workspaceId: id.optional().describe("Workspace ID or slug. Defaults to RUNORY_WORKSPACE_ID."),
  quoteId: id.describe("Visible Quote record ID for the exact revision under consideration."),
};
const write = {
  ...target,
  expectedVersion: z.number().int().positive().describe("Current aggregate_version from record.get, unchanged for a retry."),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/).describe(
    "Unique key for this logical command. Retain the same key and inputs after an uncertain response.",
  ),
};

const quote = z.object({
  id, status: z.string(), aggregate_version: z.number().int().positive(),
  work_order_id: id.nullish(), grand_total: z.number().nullish(), currency: z.string().nullish(),
  revision_number: z.number().nullish(),
});
const commands = z.object({ commands: z.array(z.object({ key: z.string() })) });
const receipt = z.object({
  commandId: id, status: z.literal("succeeded"), newVersion: z.number().int().positive(),
  aggregate: quote, eventIds: z.array(id), workItemIds: z.array(id),
});
const order = z.object({ id, source_type: z.literal("quote"), source_id: id, status: z.string(), aggregate_version: z.number().int().positive() });

const actions = {
  "quote.recalculate": {
    receiptStatus: "draft",
    description: "Recalculate a draft Quote from its persisted lines. Requires quote.edit_draft. Recheck the resulting totals before submitting.",
  },
  "quote.submit_for_approval": {
    receiptStatus: "in_review",
    description: "Submit a reviewed draft for human approval. Requires quote.submit. This starts review and never approves or sends the Quote.",
  },
  "quote.convert_to_work_order": {
    receiptStatus: "converted",
    description: "Convert a customer-accepted Quote to a Work Order. Requires quote.convert and the Work Order module. Check both sides of the link before dispatch.",
  },
} as const;

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function error(value: unknown) {
  return { ...text(value), isError: true };
}

// These are handoffs, not permissions. The server's record command surface
// determines which transitions this credential can request.
function handoff(status: string) {
  switch (status) {
    case "in_review": return "An authorized reviewer must decide in the approval UI.";
    case "approved": return "The authorized sender must handle delivery and mark the quote sent.";
    case "sent": return "Await the customer's decision through their authorized channel.";
    default: return null;
  }
}

function unavailable(reason: string) {
  return { status: "unavailable", reason, nextStep: "Keep the successful receipt. Inspect the record before proceeding. Do not submit a replacement command." };
}

async function readBack(api: QuoteApi, base: string, command: z.infer<typeof receipt>, converted: boolean) {
  try {
    const current = await api.callApi(base + "/objects/quote/records/" + encodeURIComponent(command.aggregate.id));
    const observed = quote.safeParse(current.data);
    if (!current.success || !observed.success || observed.data.id !== command.aggregate.id ||
        observed.data.aggregate_version < command.newVersion) {
      return unavailable("The authorized Quote read did not confirm this revision.");
    }
    if (observed.data.aggregate_version === command.newVersion &&
        (observed.data.status !== command.aggregate.status ||
         observed.data.grand_total !== command.aggregate.grand_total ||
         observed.data.currency !== command.aggregate.currency)) {
      return unavailable("Quote status or totals differ from the receipt at the same version.");
    }

    const result = { status: "verified", quote: observed.data, humanAction: handoff(observed.data.status) };
    if (!converted) return result;

    const workOrderId = command.aggregate.work_order_id;
    if (!workOrderId || observed.data.status !== "converted" || observed.data.work_order_id !== workOrderId) {
      return unavailable("The Quote did not confirm the exact Work Order from this receipt.");
    }
    const linked = await api.callApi(base + "/objects/work_order/records/" + encodeURIComponent(workOrderId));
    const parsed = order.safeParse(linked.data);
    if (!linked.success || !parsed.success || parsed.data.id !== workOrderId || parsed.data.source_id !== observed.data.id) {
      return unavailable("The authorized Work Order read did not confirm the source Quote.");
    }
    return { ...result, workOrder: parsed.data };
  } catch {
    return unavailable("A follow-up read could not be completed.");
  }
}

export function registerQuoteTools(server: McpServer, api: QuoteApi) {
  const base = (ws?: string) => "/api/workspaces/" + encodeURIComponent(id.parse(api.resolveWorkspace(ws)));

  server.registerTool("quote.next_step", {
    description: "Read the visible Quote and current review or customer handoff. Returns named Agent transitions permitted on the record surface. Check workspace.capabilities for purpose-built quote.recalculate, which is not a transition. Requires workspace:read.",
    inputSchema: target,
    annotations: { readOnlyHint: true },
  }, async input => {
    const path = base(input.workspaceId) + "/objects/quote/records/" + encodeURIComponent(input.quoteId);
    const current = await api.callApi(path);
    if (!current.success) return error(current.error ?? current);
    const observed = quote.safeParse(current.data);
    if (!observed.success || observed.data.id !== input.quoteId) return error({ code: "QUOTE_READ_MISMATCH" });
    const surface = await api.callApi(path + "/commands");
    if (!surface.success) return error(surface.error ?? surface);
    const parsed = commands.safeParse(surface.data);
    if (!parsed.success) return error({ code: "COMMAND_SURFACE_UNAVAILABLE" });
    const transitions = parsed.data.commands.map(c => c.key)
      .filter(key => key === "quote.submit_for_approval" || key === "quote.convert_to_work_order");
    return text({ quote: observed.data, humanAction: handoff(observed.data.status), transitions });
  });

  for (const [name, { description, receiptStatus }] of Object.entries(actions)) {
    server.registerTool(name, {
      description: description + " Requires records:write and current business permission. Use workspace:read for independent read-back.",
      inputSchema: write,
      annotations: { readOnlyHint: false, idempotentHint: true },
    }, async input => {
      const root = base(input.workspaceId);
      const unknownOutcome = () => error({
        code: "COMMAND_OUTCOME_UNKNOWN", idempotencyKey: input.idempotencyKey,
        message: "No matching command receipt. Retry with the same key and identical inputs only.",
      });
      let result;
      try {
        result = await api.callApi(root + "/commands/" + name, "POST", {
          aggregateId: input.quoteId, expectedVersion: input.expectedVersion,
        }, input.idempotencyKey);
      } catch {
        return unknownOutcome();
      }
      if (result.success === false) return error(result.error ?? result);
      const parsed = receipt.safeParse(result.data);
      if (!result.success || !parsed.success || parsed.data.commandId !== input.idempotencyKey ||
          parsed.data.aggregate.status !== receiptStatus ||
          parsed.data.aggregate.id !== input.quoteId || parsed.data.newVersion !== parsed.data.aggregate.aggregate_version) {
        return unknownOutcome();
      }
      // Older servers could replay a key for a different input version. A
      // conversion that finds the existing Work Order is the only no-op.
      const conversion = name === "quote.convert_to_work_order";
      if (parsed.data.newVersion !== input.expectedVersion + 1 &&
          !(conversion && parsed.data.newVersion === input.expectedVersion)) {
        return error({
          code: "COMMAND_VERSION_MISMATCH",
          message: "The receipt does not match the requested version. Inspect the quote and command history before proceeding.",
        });
      }
      return text({ command: parsed.data, readBack: await readBack(api, root, parsed.data, conversion) });
    });
  }
}
