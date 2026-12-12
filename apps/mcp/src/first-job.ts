import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

interface ApiResponse {
  success?: boolean;
  data?: unknown;
  error?: unknown;
}

interface FirstJobApi {
  callApi: (path: string, method?: string, body?: unknown, idempotencyKey?: string) => Promise<ApiResponse>;
  resolveWorkspace: (workspaceId: string | undefined) => string;
}

const commandInput = {
  workspaceId: z.string().optional().describe("Workspace ID or slug; defaults to RUNORY_WORKSPACE_ID."),
  workOrderId: z.string().min(1).describe("ID of an authorized, visible Work Order."),
  expectedVersion: z.number().int().positive().describe("Current aggregate_version from record.get. Keep it unchanged for an identical retry."),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/).describe(
    "Unique key for this logical command (1–128 letters, digits, dots, underscores, colons or hyphens). Retain the same key and inputs after an ambiguous response; never reuse it for different work.",
  ),
};

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function unavailable(reason: string, error?: unknown) {
  return {
    status: "unavailable" as const,
    reason,
    ...(error === undefined ? {} : { error }),
    nextStep: "The command succeeded. Do not create a replacement command to obtain read-back. Retain its receipt and idempotency key, and inspect the Work Order and Planning before reporting the current state.",
  };
}

const recordSchema = z.object({ id: z.string() }).passthrough();
const commandReceiptSchema = z.object({ eventIds: z.array(z.string()) });
const timelineSchema = z.object({ entries: z.array(z.object({
  id: z.string(),
  event_type: z.string(),
  metadata: z.object({ payload: z.unknown().optional() }).passthrough(),
}).passthrough()) });
const dispatchLinksSchema = z.object({
  workOrderId: z.string(), visitId: z.string(), assignmentId: z.string(), scheduleEntryId: z.string(),
});
const visitSchema = recordSchema.extend({
  work_order_id: z.string(),
  schedule_entry_id: z.string(),
  scheduled_start: z.string(),
  scheduled_end: z.string(),
});
const scheduleSchema = z.object({
  id: z.string(), subjectType: z.string(), subjectId: z.string(), resourceId: z.string(),
  startAt: z.string(), endAt: z.string(), scheduleStatus: z.string(), conflictState: z.string(),
});

/** Read only through the same authorized record, timeline and Planning routes as the UI. */
async function readBack(api: FirstJobApi, base: string, workOrderId: string, command: unknown, dispatched: boolean) {
  try {
    const orderResult = await api.callApi(`${base}/objects/work_order/records/${encodeURIComponent(workOrderId)}`);
    if (!orderResult.success) return unavailable("Work Order read-back was denied or failed.", orderResult.error);
    const order = recordSchema.safeParse(orderResult.data);
    if (!order.success || order.data.id !== workOrderId) return unavailable("Work Order read-back did not match the command target.");
    if (!dispatched) return { status: "verified", observedAt: new Date().toISOString(), workOrder: order.data };

    // Match the committed event ID, never the newest Visit or a title/time guess.
    // A bounded page can miss an old receipt; that is an unverified read, not a failed command.
    const receipt = commandReceiptSchema.safeParse(command);
    if (!receipt.success) return unavailable("The command receipt did not contain event IDs.");
    const timelineQuery = new URLSearchParams({ subjectType: "work_order", subjectId: workOrderId, limit: "100" });
    const timelineResult = await api.callApi(`${base}/timeline?${timelineQuery}`);
    if (!timelineResult.success) return unavailable("Dispatch event read-back was denied or failed.", timelineResult.error);
    const timeline = timelineSchema.safeParse(timelineResult.data);
    const event = timeline.success ? timeline.data.entries.find(entry =>
      receipt.data.eventIds.includes(entry.id) && entry.event_type === "work_order.visit_created") : undefined;
    const links = dispatchLinksSchema.safeParse(event?.metadata.payload);
    if (!links.success || links.data.workOrderId !== workOrderId) {
      return unavailable("The exact dispatch event was not available in the bounded timeline page.");
    }

    const visitResult = await api.callApi(`${base}/objects/service_visit/records/${encodeURIComponent(links.data.visitId)}`);
    if (!visitResult.success) return unavailable("Service Visit read-back was denied or failed.", visitResult.error);
    const visit = visitSchema.safeParse(visitResult.data);
    if (!visit.success || visit.data.id !== links.data.visitId || visit.data.work_order_id !== workOrderId) {
      return unavailable("Service Visit read-back did not match the dispatch receipt.");
    }

    const planningQuery = new URLSearchParams({
      subjectType: "service_visit", from: visit.data.scheduled_start, to: visit.data.scheduled_end, overlap: "true",
    });
    const planningResult = await api.callApi(`${base}/planning/entries?${planningQuery}`);
    if (!planningResult.success) return unavailable("Schedule read-back was denied or failed.", planningResult.error);
    const planning = z.object({ entries: z.array(scheduleSchema) }).safeParse(planningResult.data);
    const schedule = planning.success ? planning.data.entries.find(entry =>
      entry.id === visit.data.schedule_entry_id && entry.subjectType === "service_visit" && entry.subjectId === visit.data.id) : undefined;
    if (!schedule) return unavailable("The Visit's current reservation was not found in the authorized Planning page.");

    return {
      status: "verified", observedAt: new Date().toISOString(),
      created: links.data,
      workOrder: order.data,
      visit: visit.data,
      // Planning's `status` is a business status; scheduleStatus is the reservation lifecycle.
      schedule: { ...schedule, status: schedule.scheduleStatus },
    };
  } catch {
    return unavailable("A follow-up read could not be completed.");
  }
}

async function runCommand(
  api: FirstJobApi,
  commandType: "work_order.triage" | "work_order.create_visit",
  input: z.infer<z.ZodObject<typeof commandInput>>,
  data: Record<string, unknown>,
) {
  const base = `/api/workspaces/${encodeURIComponent(api.resolveWorkspace(input.workspaceId))}`;
  let result: ApiResponse;
  try {
    result = await api.callApi(`${base}/commands/${commandType}`, "POST", {
      aggregateId: input.workOrderId, expectedVersion: input.expectedVersion, ...data,
    }, input.idempotencyKey);
  } catch {
    return { ...text({
      code: "COMMAND_OUTCOME_UNKNOWN",
      message: "The command response could not be received. Retain the same idempotency key and identical inputs for retry; do not issue a replacement command.",
      idempotencyKey: input.idempotencyKey,
    }), isError: true };
  }
  if (!result.success) return { ...text(result.error ?? result), isError: true };
  return text({
    command: result.data,
    readBack: await readBack(api, base, input.workOrderId, result.data, commandType === "work_order.create_visit"),
  });
}

export function registerFirstJobTools(server: McpServer, api: FirstJobApi) {
  const workspace = { workspaceId: commandInput.workspaceId };
  const base = (id?: string) => `/api/workspaces/${encodeURIComponent(api.resolveWorkspace(id))}`;
  async function setup(path: string, body?: object, key?: string) {
    try {
      const response = await api.callApi(path, body ? "POST" : "GET", body, key);
      return response.success ? text(response.data) : { ...text(response.error ?? response), isError: true };
    } catch {
      return { ...text({ message: "Check starter.readiness and retry with identical inputs and key.", idempotencyKey: key }), isError: true };
    }
  }
  server.registerTool("starter.plan", {
    description: "Preview the official Field Service starter in this workspace. Returns template, Pack, module versions, dependencies, permissions, reuse and blockers. Read-only, requires workspace admin and workspace:read. Review with the owner before starter.apply.",
    inputSchema: workspace, annotations: { readOnlyHint: true },
  }, input => setup(base(input.workspaceId) + "/field-starter/plan"));
  server.registerTool("starter.readiness", {
    description: "Inspect Field Service versions, bindings and dispatch links as workspace admin with workspace:read. Check blockers before booking.",
    inputSchema: workspace, annotations: { readOnlyHint: true },
  }, input => setup(base(input.workspaceId) + "/field-starter"));
  server.registerTool("starter.apply", {
    description: "Apply the official Field Service starter to an existing approved workspace without examples. Requires workspace admin, workspace:read and extensions:manage.",
    inputSchema: { ...workspace, id: z.literal("small-business-field-service"), version: z.literal("1.0.0") },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, ({ workspaceId, id, version }) => setup(base(workspaceId) + "/field-starter", { id, version }));
  const member = {
    ...workspace, idempotencyKey: commandInput.idempotencyKey,
    userId: z.string().min(1).optional().describe("Approved active member. Omit for the key owner."),
  };
  server.registerTool("technician.create_dispatchable", {
    description: "Create a technician linked to an active member and resource. Requires records:write and technician.create. Never grants membership.",
    inputSchema: member, annotations: { readOnlyHint: false, idempotentHint: true },
  }, ({ workspaceId, idempotencyKey, ...body }) =>
    setup(base(workspaceId) + "/commands/technician.create_dispatchable", body, idempotencyKey));
  server.registerTool("technician.configure_dispatch", {
    description: "Link an existing technician without transferring identity. Requires records:write and technician.update. Read the current mapping version first.",
    inputSchema: { ...member, aggregateId: z.string().min(1), expectedVersion: commandInput.expectedVersion },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, ({ workspaceId, idempotencyKey, ...body }) =>
    setup(base(workspaceId) + "/commands/technician.configure_dispatch", body, idempotencyKey));

  server.registerTool("work_order.triage", {
    title: "Triage Work Order",
    description: "Triage a new Work Order through its installed Command Contract. Requires records:write, current business permission and visible records. Use workspace:read for follow-up verification. Does not approve a quote, publish a report or impersonate a human. Returns the command receipt and separate current record read-back.",
    inputSchema: {
      ...commandInput,
      priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
      companyId: z.string().min(1).optional().describe("Optional visible company record in this workspace."),
      contactId: z.string().min(1).optional().describe("Optional visible contact record in this workspace."),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, async input => runCommand(api, "work_order.triage", input, {
    priority: input.priority, companyId: input.companyId, contactId: input.contactId,
  }));

  server.registerTool("work_order.create_visit", {
    title: "Plan and Dispatch Service Visit",
    description: "Create a Visit, assignment, reservation and required form snapshots for a triaged/planned/in-progress Work Order through the installed command runtime. Supply an existing technician and real time window. Requires records:write and business permission; workspace:read enables exact read-back. Conflicts may produce a tentative reservation: scheduled Visit status alone is not confirmation. No human approvals or customer notifications are implied.",
    inputSchema: {
      ...commandInput,
      technicianId: z.string().min(1).describe("Visible technician business record ID, linked to an active dispatch resource; not a user or resource ID."),
      scheduledStart: z.string().datetime({ offset: true }).describe("ISO 8601 start with timezone offset; normalized to UTC before execution."),
      scheduledEnd: z.string().datetime({ offset: true }).describe("ISO 8601 end with timezone offset, strictly after the start."),
      title: z.string().min(1).optional(),
      notes: z.string().optional(),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, async input => {
    if (Date.parse(input.scheduledEnd) <= Date.parse(input.scheduledStart)) {
      return { ...text({ code: "INVALID_INPUT", message: "Scheduled end must be after scheduled start." }), isError: true };
    }
    return runCommand(api, "work_order.create_visit", input, {
      technicianId: input.technicianId,
      scheduledStart: new Date(input.scheduledStart).toISOString(),
      scheduledEnd: new Date(input.scheduledEnd).toISOString(),
      title: input.title,
      notes: input.notes,
    });
  });
}
