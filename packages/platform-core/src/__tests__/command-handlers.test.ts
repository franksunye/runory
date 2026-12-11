import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Mock the db module ──
//
// All handlers in workflow.ts call queryOne / genId / now from "./db".
// We mock the entire module so no real database connection is needed.
// genId uses a closure-scoped counter so every call returns a unique id.
vi.mock("../db", () => {
  let idCounter = 0;
  return {
    queryOne: vi.fn(),
    queryAll: vi.fn(),
    execute: vi.fn(),
    batch: vi.fn(),
    genId: vi.fn((prefix: string) => `${prefix}_mock_${++idCounter}`),
    now: vi.fn(() => "2026-07-08T00:00:00.000Z"),
  };
});

// ── Mock permission-groups ──
//
// checkCandidateEligibility() calls getUserPermissionGroups() when the work
// item has a permission-group assignment.  Mocking this module prevents any
// database round-trip and returns an empty group list.
vi.mock("../permission-groups", () => ({
  getUserPermissionGroups: vi.fn().mockResolvedValue([]),
}));

import { queryOne, type BatchStatement } from "../db";
import {
  claimWorkItemHandler,
  cancelWorkItemHandler,
  approvalDecideHandler,
  returnWorkItemHandler,
  type WorkItemRow,
  type WorkflowInstanceRow,
  type WorkflowDefinitionVersionRow,
} from "../workflow";
import type { CommandActor } from "../command-runtime";

// ── Test Fixtures ──

const actor: CommandActor = { type: "user", id: "user-1" };

const baseWorkItem: WorkItemRow = {
  id: "wi-1",
  workspace_id: "ws-1",
  instance_id: "wfi-1",
  step_id: "step-1",
  kind: "human_task",
  status: "ready",
  subject_type: "record",
  subject_id: "rec-1",
  assignee_type: null,
  assignee_id: null,
  candidate_rule_json: null,
  due_at: null,
  claimed_by: null,
  claimed_at: null,
  completed_at: null,
  form_binding_id: null,
  input_snapshot_json: null,
  input_snapshot_hash: null,
  version: 1,
  created_at: "2026-07-08T00:00:00.000Z",
  updated_at: "2026-07-08T00:00:00.000Z",
};

const approvalWorkItem: WorkItemRow = {
  ...baseWorkItem,
  id: "wi-approval-1",
  step_id: "approval-1",
  kind: "approval",
  status: "ready",
};

const mockInstance: WorkflowInstanceRow = {
  id: "wfi-1",
  workspace_id: "ws-1",
  workflow_definition_id: "wfd-1",
  definition_version_id: "wfv-1",
  object_type: "record",
  record_id: "rec-1",
  status: "running",
  current_step_id: "step-1",
  version: 1,
  next_event_sequence: 1,
  started_by: "user-1",
  started_at: "2026-07-08T00:00:00.000Z",
  completed_at: null,
  created_at: "2026-07-08T00:00:00.000Z",
  updated_at: "2026-07-08T00:00:00.000Z",
};

const workflowDefinitionJson = JSON.stringify({
  workflowKey: "test-workflow",
  name: "Test Workflow",
  targetObject: "record",
  initialState: "draft",
  steps: [
    { id: "start", kind: "start", next: "step-1" },
    { id: "step-1", kind: "human_task", next: "approval-1" },
    { id: "approval-1", kind: "approval", onApprove: "end" },
    { id: "end", kind: "end" },
  ],
});

const mockDefVersionRow: WorkflowDefinitionVersionRow = {
  id: "wfv-1",
  workspace_id: "ws-1",
  workflow_definition_id: "wfd-1",
  version_number: 1,
  definition_json: workflowDefinitionJson,
  schema_version: "2.0",
  published_by: "user-1",
  published_at: "2026-07-08T00:00:00.000Z",
  created_at: "2026-07-08T00:00:00.000Z",
};

const mockedQueryOne = vi.mocked(queryOne);

/** Legacy writers may have appended events after the counter was backfilled. */
function expectAtomicEventAppend(statements: BatchStatement[], offset: number) {
  const [reconcile, insert, increment] = statements.slice(offset, offset + 3);
  // Reconcile before consuming the sequence, without moving the counter back.
  expect(reconcile.sql).toMatch(/UPDATE.*workflow_instances.*SET next_event_sequence = MAX\(next_event_sequence,/is);
  expect(reconcile.sql).toMatch(/SELECT COALESCE\(MAX\(sequence\), 0\) \+ 1 FROM .*workflow_events.*WHERE instance_id = \?/is);
  expect(reconcile.sql).toMatch(/WHERE id = \? AND workspace_id = \?/i);
  expect(reconcile.args).toEqual(["wfi-1", "wfi-1", "ws-1"]);
  expect(reconcile.expectedRowsAffected).toBe(1);
  // The event consumes that reconciled counter; only then does it advance.
  expect(insert.sql).toMatch(/INSERT INTO .*workflow_events/is);
  expect(insert.sql).toMatch(/SELECT next_event_sequence FROM .*workflow_instances WHERE id = \?/is);
  expect(insert.args?.slice(1, 4)).toEqual(["ws-1", "wfi-1", "wfi-1"]);
  expect(increment.sql).toMatch(/UPDATE.*workflow_instances.*SET next_event_sequence = next_event_sequence \+ 1/is);
  expect(increment.args).toEqual(["wfi-1"]);
  expect(increment.expectedRowsAffected).toBe(1);
}

beforeEach(() => {
  mockedQueryOne.mockReset();
});

// ── Tests ──

describe("claimWorkItemHandler", () => {
  it("returns CommandHandlerResult with correct structure", async () => {
    // queryOne is called once:
    //   1. SELECT * FROM work_items  →  the work item
    // (sequence is now allocated via subquery, no separate MAX query)
    mockedQueryOne.mockResolvedValueOnce(baseWorkItem);

    const result = await claimWorkItemHandler("ws-1", "wi-1", actor, 1);

    // Structure: returns { statements, audit, aggregate, newVersion }
    expect(result).toHaveProperty("statements");
    expect(result).toHaveProperty("audit");
    expect(result).toHaveProperty("aggregate");
    expect(result).toHaveProperty("newVersion");

    // audit.action is "work_item.claim"
    expect(result.audit?.action).toBe("work_item.claim");
    expect(result.audit?.entityType).toBe("work_item");
    expect(result.audit?.entityId).toBe("wi-1");

    // newVersion is expectedVersion + 1
    expect(result.newVersion).toBe(2);

    // UPDATE work item, then reconcile counter + INSERT event + advance counter.
    expect(result.statements).toHaveLength(4);
    expect(result.statements[0].sql).toMatch(/UPDATE/i);
    expectAtomicEventAppend(result.statements, 1);

    // aggregate reflects the claimed state
    expect(result.aggregate).toMatchObject({
      id: "wi-1",
      status: "active",
      claimed_by: "user-1",
    });
  });
});

describe("cancelWorkItemHandler", () => {
  it("returns CommandHandlerResult with correct structure", async () => {
    // queryOne is called twice:
    //   1. SELECT * FROM work_items         →  the work item
    //   2. SELECT * FROM workflow_instances →  the instance (for status validation)
    mockedQueryOne
      .mockResolvedValueOnce(baseWorkItem)
      .mockResolvedValueOnce(mockInstance);

    const result = await cancelWorkItemHandler(
      "ws-1",
      "wi-1",
      actor,
      1,
      "Not needed",
    );

    // audit.action is "work_item.cancel"
    expect(result.audit?.action).toBe("work_item.cancel");
    expect(result.audit?.entityType).toBe("work_item");
    expect(result.audit?.entityId).toBe("wi-1");

    // newVersion is expectedVersion + 1
    expect(result.newVersion).toBe(2);

    // statements: UPDATE work item + UPDATE instance + UPDATE remaining items
    //           + UPDATE timers + reconcile counter + INSERT event + advance counter
    expect(result.statements).toHaveLength(7);
    expect(result.statements[0].sql).toMatch(/UPDATE.*work_items/is);
    expectAtomicEventAppend(result.statements, 4);

    // aggregate reflects the cancelled state
    expect(result.aggregate).toMatchObject({
      id: "wi-1",
      status: "cancelled",
    });
  });
});

describe("approvalDecideHandler", () => {
  it("returns CommandHandlerResult with correct structure", async () => {
    // queryOne is called three times in order:
    //   1. SELECT * FROM work_items            →  approval work item
    //   2. SELECT * FROM workflow_instances    →  instance
    //   3. SELECT definition_json ...          →  definition version
    // (sequence is now allocated via subquery, no separate MAX query)
    mockedQueryOne
      .mockResolvedValueOnce(approvalWorkItem)
      .mockResolvedValueOnce(mockInstance)
      .mockResolvedValueOnce({ definition_json: workflowDefinitionJson } as unknown as Record<string, unknown>);

    const result = await approvalDecideHandler(
      "ws-1",
      "wi-approval-1",
      actor,
      "approved",
      "Looks good",
      1,
    );

    // audit.action is "work_item.approval_decide"
    expect(result.audit?.action).toBe("work_item.approval_decide");
    expect(result.audit?.entityType).toBe("work_item");
    expect(result.audit?.entityId).toBe("wi-approval-1");

    // aggregate includes instanceId and nextStepId
    expect(result.aggregate).toHaveProperty("instanceId");
    expect(result.aggregate).toHaveProperty("nextStepId");
    expect(result.aggregate.instanceId).toBe("wfi-1");
    // outcome "approved" → currentStep.onApprove → "end"
    expect(result.aggregate.nextStepId).toBe("end");

    // newVersion is expectedVersion + 1
    expect(result.newVersion).toBe(2);
  });
});

describe("returnWorkItemHandler", () => {
  it("creates a new work item (INSERT, not just UPDATE)", async () => {
    // queryOne is called three times in order:
    //   1. SELECT * FROM work_items            →  work item
    //   2. SELECT * FROM workflow_instances    →  instance
    //   3. SELECT * FROM workflow_definition_versions →  definition version
    // (sequence is now allocated via subquery, no separate MAX query)
    mockedQueryOne
      .mockResolvedValueOnce(baseWorkItem)
      .mockResolvedValueOnce(mockInstance)
      .mockResolvedValueOnce(mockDefVersionRow);

    const result = await returnWorkItemHandler(
      "ws-1",
      "wi-1",
      actor,
      "Needs revision",
      1,
    );

    // The statements array must contain an INSERT for a new work item
    // (not just an UPDATE of the existing one).
    const insertStatements = result.statements.filter(
      (s) => s.sql.includes("INSERT") && s.sql.includes("work_items"),
    );
    expect(insertStatements.length).toBe(1);

    // There should also be an UPDATE for the existing work item
    const updateStatements = result.statements.filter(
      (s) => s.sql.includes("UPDATE") && s.sql.includes("work_items"),
    );
    expect(updateStatements.length).toBe(1);

    // Total statements: UPDATE existing work item + UPDATE cancel SLA timer
    //                 + reconcile counter + INSERT event + advance counter
    //                 + INSERT new work item
    expect(result.statements).toHaveLength(6);
    expectAtomicEventAppend(result.statements, 2);

    // Verify the SLA timer cancellation statement is present
    const timerStatements = result.statements.filter(
      (s) => s.sql.includes("UPDATE") && s.sql.includes("workflow_timers") && s.sql.includes("cancelled"),
    );
    expect(timerStatements.length).toBe(1);

    // workItemIds should contain the new work item ID
    expect(result.workItemIds).toHaveLength(1);

    // audit.action is "work_item.return"
    expect(result.audit?.action).toBe("work_item.return");
    expect(result.newVersion).toBe(2);
  });
});
