// The consumer and the local HTTP integration test exercise the same client
// calls. Only the consumer executes the server inside the extracted image.
import { createRequire } from "node:module";

const expectedVersion = createRequire(import.meta.url)("../../mcp/package.json").version;
const quoteTools = [
  "quote.next_step", "quote.recalculate", "quote.submit_for_approval",
  "quote.convert_to_work_order", "quote.inspect_document", "invoice.inspect",
];

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

export function verifyQuoteSurface(server, tools) {
  check(server?.name === "runory-cloud" && server.version === expectedVersion, "wrong_mcp_version");
  check(quoteTools.every(name => tools.some(tool => tool.name === name)), "missing_quote_tools");
  return server.version;
}

async function invoke(client, name, args, expectedDenial) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 });
  check(result.content?.[0]?.type === "text", "missing_tool_payload");
  const value = JSON.parse(result.content[0].text);
  if (expectedDenial) {
    check(result.isError === true && value.code === expectedDenial, "expected_quote_denial");
  } else {
    check(!result.isError && !value.code, "unexpected_quote_error");
  }
  return value;
}

function isDraft(quote, id, version) {
  return quote?.id === id && quote.aggregate_version === version &&
    quote.status === "draft" && quote.currency === "USD" && quote.grand_total === 300;
}

// Stop at a draft. Never submit, approve, send, accept, convert or issue an invoice.
export async function calculateBundleQuote(client, companyId, siteId) {
  const create = (objectKey, data) => invoke(client, "record.create", { objectKey, data: JSON.stringify(data) });
  const draft = await create("quote", {
    title: "Synthetic repair estimate", quote_number: "BUNDLE-001", currency: "USD",
    company_id: companyId, service_site_id: siteId,
  });
  const quoteId = draft.id;
  check(quoteId, "missing_draft");
  const line = await create("quote_line", {
    quote_id: quoteId, description: "Labor", quantity: 2, unit_price: 150,
  });
  check(line.id && line.quote_id === quoteId, "missing_quote_line");

  // Adding a line changes the parent's version. The create response is stale.
  const current = await invoke(client, "record.get", { objectKey: "quote", recordId: quoteId });
  check(current.id === quoteId && current.company_id === companyId && current.service_site_id === siteId &&
    current.status === "draft" && Number.isSafeInteger(current.aggregate_version), "wrong_quote_parent");
  const input = { quoteId, expectedVersion: current.aggregate_version, idempotencyKey: "bundle-quote-total" };
  const version = input.expectedVersion + 1;
  const { command, readBack } = await invoke(client, "quote.recalculate", input);
  check(command?.commandId === input.idempotencyKey && command.newVersion === version &&
    isDraft(command.aggregate, quoteId, version) && command.eventIds.length === 1 &&
    readBack?.status === "verified" && isDraft(readBack.quote, quoteId, version), "quote_recalculation_failed");
  const replay = await invoke(client, "quote.recalculate", input);
  check(replay.command?.commandId === command.commandId && replay.command.newVersion === version &&
    replay.command.eventIds.length === 1 && replay.command.eventIds[0] === command.eventIds[0] &&
    replay.readBack?.status === "verified" && isDraft(replay.readBack.quote, quoteId, version), "quote_replay_mismatch");
  return { quoteId, version, revision: current.revision_number };
}

export async function verifyReadOnlyQuote(client, { quoteId, version, revision }) {
  const next = await invoke(client, "quote.next_step", { quoteId });
  check(isDraft(next.quote, quoteId, version) && next.transitions.length === 0, "unexpected_quote_transition");
  await invoke(client, "quote.recalculate",
    { quoteId, expectedVersion: version, idempotencyKey: "bundle-read-only" }, "AUTH_FORBIDDEN");
  const persisted = await invoke(client, "record.get", { objectKey: "quote", recordId: quoteId });
  check(isDraft(persisted, quoteId, version), "read_key_changed_quote");
  const doc = await invoke(client, "quote.inspect_document", { quoteId, revision });
  check(doc.quoteId === quoteId && doc.revision === revision && doc.status === "draft" && doc.watermark === true &&
    doc.amountUnit === "major" && doc.currency === "USD" && doc.grandTotal === 300 && doc.lines.length === 1 &&
    doc.lines[0].quantity === 2 && doc.lines[0].unitPrice === 150 && doc.lines[0].lineTotal === 300, "draft_document_mismatch");
}

export async function verifyRevokedQuote(client, { quoteId }) {
  await invoke(client, "quote.next_step", { quoteId }, "AUTH_REQUIRED");
}
