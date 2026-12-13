import { expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv-provider.js";
import type { JsonSchemaType } from "@modelcontextprotocol/sdk/validation/types.js";
import { createRequire } from "node:module";
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

it("initializes the actual stdio server and exposes usable Zod-generated tool schemas", async () => {
  // Discovery must not contact a Cloud API. Block fetch inside the child as
  // well as omitting all parent credentials from its environment.
  const noHttp = `globalThis.fetch = async () => {
    process.stderr.write("UNEXPECTED_HTTP_REQUEST\\n");
    throw new Error("Tool discovery must not make HTTP requests");
  };`;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      "--import", pathToFileURL(require.resolve("tsx")).href,
      "--import", `data:text/javascript,${encodeURIComponent(noHttp)}`,
      fileURLToPath(new URL("./server.ts", import.meta.url)),
    ],
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: {
      NODE_ENV: "test",
      VITEST: "", // Exercise the real executable entry point, not createServer().
      RUNORY_API_BASE: "http://127.0.0.1:1",
      RUNORY_API_KEY: "",
      RUNORY_WORKSPACE_ID: "",
    },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  const client = new Client({ name: "runory-stdio-integration", version: "1.0.0" }, { capabilities: {} });
  let childPid: number | null = null;
  try {
    // Client.connect performs the MCP initialize / initialized exchange.
    await client.connect(transport, { timeout: 5_000 });
    childPid = transport.pid;
    expect(childPid).toBeGreaterThan(0);
    expect(client.getServerVersion()).toMatchObject({ name: "runory-cloud", version: "0.10.0" });
    expect(client.getServerCapabilities()?.tools).toBeDefined();

    const { tools } = await client.listTools({}, { timeout: 5_000 });
    expect(tools).toHaveLength(38);
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      "workspace.list", "workspace.inspect", "pack.install", "extension.plan",
      "extension.preview", "extension.apply", "extension.rollback", "audit.search",
      "record.create", "record.list", "record.update", "record.delete",
      "workspace.capabilities", "record.commands",
      "starter.plan", "starter.readiness", "starter.apply", "technician.create_dispatchable", "technician.configure_dispatch",
      "work_order.triage", "work_order.create_visit",
      "quote.next_step", "quote.recalculate", "quote.submit_for_approval", "quote.convert_to_work_order",
      "quote.inspect_document", "invoice.inspect",
    ]));

    const validator = new AjvJsonSchemaValidator();
    const schemas = new Map(tools.map((tool) => {
      expect(tool.inputSchema.type, tool.name).toBe("object");
      return [tool.name, validator.getValidator(tool.inputSchema as JsonSchemaType)] as const;
    }));
    const accepts = (name: string, input: unknown) => schemas.get(name)!(input).valid;
    const command = { workOrderId: "wo-1", expectedVersion: 1, idempotencyKey: "first-triage-1" };
    expect(accepts("work_order.triage", command)).toBe(true);
    expect(accepts("work_order.triage", { ...command, expectedVersion: 0 })).toBe(false);
    expect(accepts("work_order.triage", { ...command, idempotencyKey: "bad\nheader" })).toBe(false);
    expect(accepts("work_order.create_visit", command)).toBe(false);
    expect(accepts("work_order.create_visit", { ...command, technicianId: "tech-1", scheduledStart: "2026-12-15T10:00:00+08:00", scheduledEnd: "2026-12-15T11:00:00+08:00" })).toBe(true);
    const quote = { quoteId: "q-1", expectedVersion: 3, idempotencyKey: "quote-submit-1" };
    for (const name of ["quote.recalculate", "quote.submit_for_approval", "quote.convert_to_work_order"]) {
      expect(accepts(name, quote)).toBe(true);
      expect(accepts(name, { ...quote, expectedVersion: -1 })).toBe(false);
      expect(accepts(name, { ...quote, idempotencyKey: "bad\nheader" })).toBe(false);
      expect(accepts(name, { quoteId: "q-1" })).toBe(false);
    }
    expect(accepts("quote.next_step", { quoteId: "q-1" })).toBe(true);
    expect(accepts("workspace.capabilities", {})).toBe(true);
    expect(accepts("record.commands", { objectKey: "work_order", recordId: "job-1" })).toBe(true);
    expect(accepts("record.commands", { objectKey: "work_order" })).toBe(false);
    expect(accepts("record.commands", { objectKey: "", recordId: "job-1" })).toBe(false);
    expect(accepts("field_handoff.inspect", { workOrderId: "wo-1" })).toBe(true);
    expect(accepts("field_handoff.prepare", { workOrderId: "wo-1" })).toBe(false);
    expect(accepts("field_handoff.prepare", { workOrderId: "wo-1", submissionId: "evidence-1" })).toBe(true);
    expect(accepts("workspace.list", {})).toBe(true);
    expect(accepts("workspace.list", [])).toBe(false);
    expect(accepts("pack.install", { packId: "crm-lite-pack", includeDemoData: false })).toBe(true);
    expect(accepts("pack.install", {})).toBe(false);
    expect(accepts("pack.install", { packId: "crm-lite-pack", includeDemoData: "false" })).toBe(false);
    expect(accepts("record.create", { objectKey: "contact", data: '{"name":"Synthetic"}' })).toBe(true);
    expect(accepts("record.create", { objectKey: "contact", data: { name: "Synthetic" } })).toBe(false);
    expect(accepts("record.list", { objectKey: "contact", limit: 1, offset: 0 })).toBe(true);
    expect(accepts("record.list", { objectKey: "contact", limit: 0 })).toBe(false);
    expect(accepts("record.list", { objectKey: "contact", offset: -1 })).toBe(false);
    expect(stderr).not.toContain("UNEXPECTED_HTTP_REQUEST");
  } catch (error) {
    throw new Error(`MCP stdio compatibility check failed. Child stderr:\n${stderr}`, { cause: error });
  } finally {
    childPid ??= transport.pid;
    try {
      await client.close();
    } finally {
      await transport.close();
    }
    expect(transport.pid).toBeNull();
    if (childPid !== null) {
      await expect.poll(() => processIsRunning(childPid!), { timeout: 2_000 }).toBe(false);
    }
  }
}, 15_000);

it("calls discovery through stdio and HTTP with the bound key, preserving access denials", async () => {
  const requests: Array<{ method?: string; url?: string; authorization?: string }> = [];
  const api = createHttpServer((request, response) => {
    requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization });
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/workspaces/ws-bound/capabilities") {
      response.end(JSON.stringify({ success: true, data: { workspaceId: "ws-bound", limits: { discoveryOnly: true } } }));
    } else {
      response.statusCode = 403;
      response.end(JSON.stringify({ success: false, error: { code: "AUTH_FORBIDDEN", message: "Record is not visible" } }));
    }
  });
  await new Promise<void>(resolve => api.listen(0, "127.0.0.1", resolve));
  const address = api.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback HTTP listener");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", pathToFileURL(require.resolve("tsx")).href, fileURLToPath(new URL("./server.ts", import.meta.url))],
    env: {
      NODE_ENV: "test", VITEST: "",
      RUNORY_API_BASE: `http://127.0.0.1:${address.port}`,
      RUNORY_API_KEY: "synthetic-discovery-key", RUNORY_WORKSPACE_ID: "ws-bound",
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "runory-discovery-http", version: "1.0.0" }, { capabilities: {} });
  try {
    await client.connect(transport, { timeout: 5_000 });
    const capabilities = await client.callTool({ name: "workspace.capabilities", arguments: {} });
    expect(capabilities.content).toEqual([{ type: "text", text: JSON.stringify({ workspaceId: "ws-bound", limits: { discoveryOnly: true } }, null, 2) }]);
    const denied = await client.callTool({ name: "record.commands", arguments: { objectKey: "work_order", recordId: "private-job" } });
    expect(denied.isError).toBe(true);
    expect(denied.content).toEqual([{ type: "text", text: JSON.stringify({ code: "AUTH_FORBIDDEN", message: "Record is not visible" }, null, 2) }]);
    expect(requests).toEqual([
      { method: "GET", url: "/api/workspaces/ws-bound/capabilities", authorization: "Bearer synthetic-discovery-key" },
      { method: "GET", url: "/api/workspaces/ws-bound/objects/work_order/records/private-job/commands", authorization: "Bearer synthetic-discovery-key" },
    ]);
  } finally {
    try { await client.close(); } finally {
      await transport.close();
      await new Promise<void>((resolve, reject) => api.close(error => error ? reject(error) : resolve()));
    }
  }
}, 15_000);
