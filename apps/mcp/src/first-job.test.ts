import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server";

const common = { workspaceId: "ws-1", workOrderId: "wo-1", expectedVersion: 1, idempotencyKey: "logical-job-1" };
const dispatch = {
  ...common, technicianId: "tech-1", title: "Synthetic repair", notes: "Customer-approved time window",
  scheduledStart: "2026-12-15T10:00:00+08:00", scheduledEnd: "2026-12-15T03:00:00Z",
};
const command = { commandId: common.idempotencyKey, status: "succeeded", aggregate: { id: "wo-1", aggregate_version: 2 }, newVersion: 2, eventIds: ["event-exact"], workItemIds: ["execution-1"] };

async function call(name: string, input: Record<string, unknown>) {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "first-job-test", version: "1.0.0" }, { capabilities: {} });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const result = await client.callTool({ name, arguments: input });
    const content = result.content as Array<{ type: string; text?: string }>;
    return { isError: "isError" in result && result.isError === true, data: JSON.parse(content[0].text!) };
  } finally { await client.close(); }
}

function responses(...values: unknown[]) {
  const mock = vi.fn();
  for (const value of values) mock.mockResolvedValueOnce({ json: async () => value });
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => vi.unstubAllGlobals());

describe("named first-job MCP actions", () => {
  it("preserves complete triage inputs, the caller's retry key and independent current read-back", async () => {
    const mock = responses(
      { success: true, data: command },
      { success: true, data: { id: "wo-1", status: "planned", aggregate_version: 3 } },
    );
    const result = await call("work_order.triage", { ...common, priority: "urgent", companyId: "company-1", contactId: "contact-1" });
    expect(mock).toHaveBeenNthCalledWith(1, expect.stringMatching(/\/commands\/work_order.triage$/), expect.objectContaining({
      method: "POST", headers: expect.objectContaining({ "Idempotency-Key": "logical-job-1" }),
      body: JSON.stringify({ aggregateId: "wo-1", expectedVersion: 1, priority: "urgent", companyId: "company-1", contactId: "contact-1" }),
    }));
    expect(result.isError).not.toBe(true);
    expect(result.data).toMatchObject({ command, readBack: { status: "verified", workOrder: { status: "planned", aggregate_version: 3 } } });
  });

  it.each(["confirmed", "tentative"])("correlates the exact dispatch event and reads a %s reservation without inferring it from Visit state", async scheduleStatus => {
    const mock = responses(
      { success: true, data: command },
      { success: true, data: { id: "wo-1", status: "planned" } },
      { success: true, data: { entries: [
        { id: "newer-unrelated-event", event_type: "work_order.visit_created", metadata: { payload: { workOrderId: "wo-1", visitId: "wrong-visit", assignmentId: "wrong", scheduleEntryId: "wrong" } } },
        { id: "event-exact", event_type: "work_order.visit_created", metadata: { payload: { workOrderId: "wo-1", visitId: "visit-1", assignmentId: "assignment-1", scheduleEntryId: "schedule-1" } } },
      ] } },
      { success: true, data: { id: "visit-1", work_order_id: "wo-1", status: "scheduled", schedule_entry_id: "schedule-1", scheduled_start: "2026-12-15T02:00:00.000Z", scheduled_end: "2026-12-15T03:00:00.000Z" } },
      { success: true, data: { entries: [{ id: "schedule-1", subjectType: "service_visit", subjectId: "visit-1", resourceId: "resource-1", startAt: "2026-12-15T02:00:00.000Z", endAt: "2026-12-15T03:00:00.000Z", status: "scheduled", scheduleStatus, conflictState: scheduleStatus === "tentative" ? "conflict" : "none" }] } },
    );
    const result = await call("work_order.create_visit", dispatch);
    expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({
      aggregateId: "wo-1", expectedVersion: 1, technicianId: "tech-1", title: dispatch.title, notes: dispatch.notes,
      scheduledStart: "2026-12-15T02:00:00.000Z", scheduledEnd: "2026-12-15T03:00:00.000Z",
    });
    expect(mock.mock.calls[3][0]).toMatch(/\/objects\/service_visit\/records\/visit-1$/);
    expect(result.data).toMatchObject({ command, readBack: { status: "verified", visit: { status: "scheduled" }, schedule: { status: scheduleStatus } } });
  });

  it("returns command denials as MCP errors without follow-up reads", async () => {
    const error = { code: "VERSION_CONFLICT", message: "Reload before changing the request", requestId: "request-1" };
    const mock = responses({ success: false, error });
    const result = await call("work_order.triage", common);
    expect(result.isError).toBe(true);
    expect(result.data).toEqual(error);
    expect(mock).toHaveBeenCalledOnce();
  });

  it("keeps command success separate from a denied verification read", async () => {
    responses({ success: true, data: command }, { success: false, error: { code: "AUTH_FORBIDDEN" } });
    const result = await call("work_order.triage", common);
    expect(result.isError).not.toBe(true);
    expect(result.data).toMatchObject({ command, readBack: { status: "unavailable", error: { code: "AUTH_FORBIDDEN" } } });
  });

  it("does not match a different Visit when the exact dispatch event is outside the bounded read", async () => {
    responses({ success: true, data: command }, { success: true, data: { id: "wo-1" } }, { success: true, data: { entries: [] } });
    const result = await call("work_order.create_visit", dispatch);
    expect(result.isError).not.toBe(true);
    expect(result.data.readBack.status).toBe("unavailable");
    expect(result.data.readBack).not.toHaveProperty("visit");
  });

  it("retains the retry key when the mutation response is ambiguous", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network lost")));
    const result = await call("work_order.triage", common);
    expect(result.isError).toBe(true);
    expect(result.data).toMatchObject({ code: "COMMAND_OUTCOME_UNKNOWN", idempotencyKey: "logical-job-1" });
  });

  it("rejects a reversed real time window before sending a command", async () => {
    const mock = responses();
    const result = await call("work_order.create_visit", { ...dispatch, scheduledEnd: "2026-12-15T01:59:00Z" });
    expect(result.isError).toBe(true);
    expect(result.data.code).toBe("INVALID_INPUT");
    expect(mock).not.toHaveBeenCalled();
  });
});
