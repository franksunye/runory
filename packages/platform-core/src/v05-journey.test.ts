// ── v0.5 Commercial FSM Journey & Contract/Concurrency Tests ──
//
// End-to-end test suite covering:
// 1. The full v0.5 Commercial FSM journey (quote → approval → work order → visit → completion)
// 2. Contract and concurrency guarantees (self-approval, permissions, version conflicts, idempotency)
//
// Testing patterns:
// - resetDatabase() from fsm-pack.test.ts (NOT createWorkspace/deleteWorkspace)
// - installPack from ./installer
// - Assignment/schedule/forms functions take `string` (userId), not CommandActor
// - returnForChanges 5th param: comment: string | null
// - completeWorkOrder 5th param: completionReason?: string
// - getMyWork takes actorId: string, returns { items, total }
// - Permission groups created manually via syncPackPermissionGroups
// - ConflictError has no .code → use rejects.toThrow(/pattern/)
// - BusinessError has .code → use rejects.toMatchObject({ code })
// - createRecord does NOT enforce governed field checks (only updateRecord does)
// - Work order planned -> in_progress transition uses work_order.start
// - Form must be accepted before completeVisit (which checks for pending submissions)

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { db, execute, genId, now, queryOne, queryAll } from "./db";
import { runMigrations } from "./migrations";
import { visitPhotoPair } from "./test/visit-attachment";
import { TABLES, businessTable } from "./contracts";
import { installPack } from "./installer";
import {
  createRecord,
  getRecords,
  updateRecord,
  _clearSoftDeleteColumnCache,
} from "./metadata";
import {
  submitForApproval,
  approveQuote,
  rejectQuote,
  returnForChanges,
  markSent,
  acceptQuote,
  addQuoteLine,
  recalculateQuoteCommand,
  createRevision,
  convertToWorkOrder,
} from "./quote-commands";
import {
  triageWorkOrder,
  createVisit,
  startWorkOrder,
  completeWorkOrder,
  startTravel,
  arriveOnSite,
  submitWork,
  completeVisit,
} from "./fsm-commands";
import {
  proposeAssignment,
  assignAssignment,
  acceptAssignment,
  getCurrentAssignment,
} from "./assignment";
import {
  planSchedule,
  confirmSchedule,
  detectConflicts,
  getScheduleEntries,
} from "./schedule";
import {
  submitForm,
  acceptFormSubmission,
  publishFormDefinition,
  createFormBinding,
} from "./forms";
import {
  getWorkflowHistory,
  publishWorkflowDefinition,
  startWorkflow,
  approvalDecide,
  claimWorkItem,
  claimWorkItemHandler,
  releaseWorkItem,
  cancelWorkItem,
  returnWorkItem,
  completeWorkItem,
} from "./workflow";
import { executeCommand, getCommandHistory, hashInput, type CommandActor } from "./command-runtime";
import "./system-command-executors/quote";
import {
  getWorkspaceCommandContractInventory,
  prepareCommandContractEffects,
  resolveWorkspaceCommandPlan,
} from "./command-contracts";
import { requireBusinessPermission } from "./authorization";
import { createRequestContext } from "./context";
import {
  syncPackPermissionGroups,
  getPackPermissionGroups,
  assignPackPermissionGroup,
  assignBusinessRole,
  removeBusinessRoleAssignment,
  getUserPermissionGroups,
} from "./permission-groups";
import { createAutomation, runAutomation } from "./automation";
import { issueInvoiceFromWorkOrder } from "./invoice-commands";
import {
  applyProviderPaymentEvent,
  requestPayment,
  upsertPaymentProviderAccount,
} from "./payment-commands";

// Ensure the data directory exists for SQLite
const dataDir = join(process.cwd(), "data");
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

// ── Database helpers (from fsm-pack.test.ts pattern) ──

async function resetDatabase(): Promise<void> {
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearSoftDeleteColumnCache();

  await db.execute({ sql: "PRAGMA foreign_keys = OFF" });
  const tables = await db.execute({
    sql: "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  });
  for (const row of tables.rows as unknown as Array<{ name: string }>) {
    await db.execute({ sql: `DROP TABLE IF EXISTS "${row.name}"` });
  }
  await db.execute({ sql: "PRAGMA foreign_keys = ON" });
  await runMigrations();
}

async function createTestWorkspace(name = "v0.5 Test WS"): Promise<string> {
  const ts = now();
  const wsId = genId("ws");
  await execute(
    `INSERT INTO ${TABLES.workspaces} (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    [wsId, name, `ws-${wsId}`, ts, ts],
  );
  return wsId;
}

async function setupPermissionGroups(wsId: string): Promise<void> {
  const identities = [
    {
      externalId: "persona:sales-rep",
      displayName: "Test Sales Representative",
      packId: "sales-quote-pack",
      groupKey: "sales_representative",
    },
    {
      externalId: "persona:sales-manager",
      displayName: "Test Sales Manager",
      packId: "sales-quote-pack",
      groupKey: "sales_manager",
    },
    {
      externalId: "persona:dispatcher",
      displayName: "Test Dispatcher",
      packId: "fsm-pack",
      groupKey: "dispatcher",
    },
  ];
  for (const identity of identities) {
    const ts = now();
    const existing = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.users} WHERE external_id = ?`,
      [identity.externalId],
    );
    const userId = existing?.id ?? genId("usr");
    if (!existing) {
      await execute(
        `INSERT INTO ${TABLES.users}
         (id, external_id, display_name, status, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?)`,
        [userId, identity.externalId, identity.displayName, ts, ts],
      );
    }
    const membership = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.workspaceMemberships}
       WHERE workspace_id = ? AND user_id = ?`,
      [wsId, userId],
    );
    if (!membership) {
      await execute(
        `INSERT INTO ${TABLES.workspaceMemberships}
         (id, workspace_id, user_id, role, status, created_at, updated_at)
         VALUES (?, ?, ?, 'member', 'active', ?, ?)`,
        [genId("wsmem"), wsId, userId, ts, ts],
      );
    }
    const groups = await getPackPermissionGroups(wsId, identity.packId);
    const group = groups.find((candidate) => candidate.groupKey === identity.groupKey);
    expect(group).toBeDefined();
    await assignPackPermissionGroup(wsId, group!.id, userId, "system");
  }
}

async function resolveActor(externalId: string): Promise<CommandActor> {
  const user = await queryOne<{ id: string }>(
    `SELECT id FROM ${TABLES.users} WHERE external_id = ?`,
    [externalId],
  );
  expect(user).toBeDefined();
  return { type: "user", id: user!.id };
}

// ════════════════════════════════════════════════════════════════════
// v0.5 Commercial FSM Journey
// ════════════════════════════════════════════════════════════════════

describe("v0.5 Commercial FSM Journey", () => {
  let workspaceId: string;

  let salesRep: CommandActor;
  let salesManager: CommandActor;
  let dispatcher: CommandActor;
  let technician: CommandActor;
  let supervisor: CommandActor;

  let companyId: string;
  let contactId: string;
  let quoteId: string;
  let workOrderId: string;
  let visitId: string;
  let assignmentId: string;
  let scheduleEntryId: string;
  let formSubmissionId: string;
  let workflowInstanceId: string;
  let technicianRecordId: string;
  let technicianResourceId: string;

  let quoteVersion = 1;
  let woVersion = 1;

  beforeAll(async () => {
    await resetDatabase();
    workspaceId = await createTestWorkspace();
    await installPack(workspaceId, "sales-quote-pack");
    await installPack(workspaceId, "fsm-pack", { includeDemoData: true });
    await setupPermissionGroups(workspaceId);
    salesRep = await resolveActor("persona:sales-rep");
    salesManager = await resolveActor("persona:sales-manager");
    dispatcher = await resolveActor("persona:dispatcher");
    technician = await resolveActor("persona:technician");
    supervisor = await resolveActor("persona:supervisor");
    const dispatchableTechnician = await queryOne<{ id: string; resource_id: string }>(
      `SELECT id, resource_id FROM ${businessTable("technician")}
       WHERE workspace_id = ? AND resource_id IS NOT NULL
       LIMIT 1`,
      [workspaceId],
    );
    expect(dispatchableTechnician).toBeDefined();
    technicianRecordId = dispatchableTechnician!.id;
    technicianResourceId = dispatchableTechnician!.resource_id;
  });

  afterAll(async () => {
    await resetDatabase();
  });

  it("snapshots installed Module contracts into the workspace registry", async () => {
    const snapshot = await queryOne<{
      source_kind: string;
      source_id: string;
      source_version: string;
      contract_version: string;
    }>(
      `SELECT source_kind, source_id, source_version, contract_version
       FROM ${TABLES.workspaceCommandContracts}
       WHERE workspace_id = ? AND command_key = 'visit.complete'`,
      [workspaceId],
    );
    expect(snapshot).toEqual({
      source_kind: "module",
      source_id: "runory.service-visit",
      source_version: "1.1.0",
      contract_version: "1.0.0",
    });
    const platformSnapshot = await queryOne<{
      source_kind: string;
      source_id: string;
      source_version: string;
    }>(
      `SELECT source_kind, source_id, source_version
       FROM ${TABLES.workspaceCommandContracts}
       WHERE workspace_id = ? AND command_key = 'form_submission.accept'`,
      [workspaceId],
    );
    expect(platformSnapshot).toEqual({
      source_kind: "platform_service",
      source_id: "runory.forms",
      source_version: "1.0.0",
    });

    const plan = await resolveWorkspaceCommandPlan(workspaceId, "visit.complete");
    expect(plan?.contract.key).toBe("visit.complete");
    expect(plan?.effects[0].provider.capability).toBe("scheduling.complete_reservation");

    const registered = await queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${TABLES.workspaceCommandContracts}
       WHERE workspace_id = ?`,
      [workspaceId],
    );
    expect(registered?.count).toBe(60);
    expect((await resolveWorkspaceCommandPlan(workspaceId, "visit.start_travel"))?.effects)
      .toHaveLength(1);
    expect((await resolveWorkspaceCommandPlan(workspaceId, "work_order.cancel"))?.effects)
      .toHaveLength(3);
    expect((await resolveWorkspaceCommandPlan(workspaceId, "quote.approve"))?.effects)
      .toHaveLength(0);

    const inventory = await getWorkspaceCommandContractInventory(workspaceId);
    expect(inventory).toHaveLength(60);
    expect(inventory.find((entry) => entry.commandKey === "visit.complete")).toMatchObject({
      sourceKind: "module",
      sourceId: "runory.service-visit",
      sourceVersion: "1.1.0",
      contractVersion: "1.0.0",
      aggregate: "service_visit",
      providers: [{
        capability: "scheduling.complete_reservation",
        requiredVersion: "^1.0.0",
        resolvedVersion: "1.0.0",
        consistency: "atomic",
      }],
    });
    expect(inventory.find((entry) => entry.commandKey === "form_submission.accept"))
      .toMatchObject({
        sourceKind: "platform_service",
        sourceId: "runory.forms",
        sourceVersion: "1.0.0",
        contractVersion: "1.0.0",
        aggregate: "form_submission",
      });
  });

  // ── Test 1: Create customer, contact, quote, and quote lines ──
  it("creates customer, contact, quote, and quote lines", async () => {
    const company = await createRecord(workspaceId, "company", {
      name: "Acme HVAC Corp",
      domain: "acme-hvac.example",
      phone: "555-0100",
      industry: "services",
      lifecycle_stage: "customer",
    });
    companyId = company.id;

    const contact = await createRecord(workspaceId, "contact", {
      primary_company_id: companyId,
      name: "John Customer",
      email: "john@acme-hvac.example",
      phone: "555-0101",
      role: "Facility Manager",
    });
    contactId = contact.id;

    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-V05-001",
      title: "Commercial HVAC Service Quote",
      status: "draft",
      version: 1,
      currency: "USD",
      company_id: companyId,
      contact_id: contactId,
      valid_until: "2026-12-31",
      owner: "Sarah Rep",
      terms: "Net 30",
      notes: "v0.5 journey test quote",
    });
    quoteId = quote.id;

    // Create two quote lines
    // Line 1: qty=4, unit_price=1000, discount=400, tax=560 → line_total=4160
    const firstLine = await addQuoteLine(workspaceId, quoteId, salesRep, quoteVersion, {
      description: "HVAC inspection service",
      quantity: 4,
      unit: "each",
      unit_price: 1000,
      discount_amount: 400,
      tax_amount: 560,
      line_total: 4160,
      sort_order: 1,
    }, "v05-add-line-1");
    quoteVersion = firstLine.newVersion;

    // The client-supplied total is ignored; the Command persists the derived 4080.
    const secondLine = await addQuoteLine(workspaceId, quoteId, salesRep, quoteVersion, {
      description: "Compressor replacement",
      quantity: 2,
      unit: "each",
      unit_price: 2000,
      discount_amount: 200,
      tax_amount: 280,
      line_total: 0,
      sort_order: 2,
    }, "v05-add-line-2");
    quoteVersion = secondLine.newVersion;

    // Verify quote and lines exist
    const quoteRow = await queryOne<{ id: string; status: string }>(
      `SELECT id, status FROM ${businessTable("quote")} WHERE workspace_id = ? AND id = ?`,
      [workspaceId, quoteId],
    );
    expect(quoteRow).toBeDefined();
    expect(quoteRow!.status).toBe("draft");

    const lines = await queryAll<{ description: string; quantity: number }>(
      `SELECT description, quantity FROM ${businessTable("quote_line")} WHERE workspace_id = ? AND quote_id = ? ORDER BY sort_order`,
      [workspaceId, quoteId],
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].description).toBe("HVAC inspection service");
    expect(lines[1].description).toBe("Compressor replacement");
  });

  // ── Test 2: Recalculate quote totals from line items ──
  it("recalculates quote totals from line items", async () => {
    // Expected: subtotal=8000, discount=600, tax=840, total=8240
    const result = await recalculateQuoteCommand(
      workspaceId,
      quoteId,
      salesRep,
      quoteVersion,
    );
    quoteVersion = result.newVersion;
    expect(quoteVersion).toBe(4);

    const updatedQuote = await queryOne<{
      subtotal: number | null;
      discount_total: number | null;
      tax_total: number | null;
      grand_total: number | null;
    }>(
      `SELECT subtotal, discount_total, tax_total, grand_total
       FROM ${businessTable("quote")}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, quoteId],
    );
    expect(updatedQuote!.subtotal).toBe(8000);
    expect(updatedQuote!.discount_total).toBe(600);
    expect(updatedQuote!.tax_total).toBe(840);
    expect(updatedQuote!.grand_total).toBe(8240);
    const persistedLineTotals = await queryAll<{ line_total: number | null }>(
      `SELECT line_total FROM ${businessTable("quote_line")}
       WHERE workspace_id = ? AND quote_id = ? ORDER BY sort_order`,
      [workspaceId, quoteId],
    );
    expect(persistedLineTotals.map((line) => line.line_total)).toEqual([4160, 4080]);
  });

  // ── Test 3: Submit quote for approval ──
  it("submits quote for approval and creates workflow instance", async () => {
    const result = await submitForApproval(
      workspaceId,
      quoteId,
      salesRep,
      quoteVersion,
    );
    quoteVersion = result.newVersion;
    expect(quoteVersion).toBe(5);
    expect(result.aggregate.status).toBe("in_review");
    expect(result.workItemIds).toHaveLength(1);

    // Query workflowInstances by record_id
    const wfInstance = await queryOne<{ id: string }>(
      `SELECT id FROM ${TABLES.workflowInstances} WHERE workspace_id = ? AND record_id = ?`,
      [workspaceId, quoteId],
    );
    expect(wfInstance).toBeDefined();
    workflowInstanceId = wfInstance!.id;
    const approvalItem = await queryOne<{ status: string; step_id: string }>(
      `SELECT status, step_id FROM ${TABLES.workItems}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, result.workItemIds[0]],
    );
    expect(approvalItem).toEqual({ status: "ready", step_id: "approval" });
  });

  // ── Test 4: Return quote for changes ──
  it("returns quote for changes", async () => {
    const result = await returnForChanges(
      workspaceId,
      quoteId,
      salesManager,
      quoteVersion,
      "Please revise pricing",
    );
    quoteVersion = result.newVersion;
    expect(quoteVersion).toBe(6);
    expect(result.aggregate.status).toBe("draft");
  });

  // ── Test 5: Re-submit and approve quote ──
  it("re-submits and approves the quote", async () => {
    const submitResult = await submitForApproval(
      workspaceId,
      quoteId,
      salesRep,
      quoteVersion,
    );
    quoteVersion = submitResult.newVersion;
    expect(quoteVersion).toBe(7);
    expect(submitResult.aggregate.status).toBe("in_review");

    const approveResult = await approveQuote(
      workspaceId,
      quoteId,
      salesManager,
      quoteVersion,
    );
    quoteVersion = approveResult.newVersion;
    expect(quoteVersion).toBe(8);
    expect(approveResult.aggregate.status).toBe("approved");
  });

  // ── Test 6: Mark quote as sent ──
  it("marks the approved quote as sent", async () => {
    const result = await markSent(
      workspaceId,
      quoteId,
      salesRep,
      quoteVersion,
    );
    quoteVersion = result.newVersion;
    expect(quoteVersion).toBe(9);
    expect(result.aggregate.status).toBe("sent");
  });

  // ── Test 7: Customer accepts quote ──
  it("accepts the quote on behalf of the customer", async () => {
    const result = await acceptQuote(
      workspaceId,
      quoteId,
      salesManager,
      quoteVersion,
    );
    quoteVersion = result.newVersion;
    expect(quoteVersion).toBe(10);
    expect(result.aggregate.status).toBe("accepted");
  });

  // ── Test 8: Convert quote to work order ──
  it("converts the accepted quote to a work order", async () => {
    const result = await convertToWorkOrder(
      workspaceId,
      quoteId,
      salesManager,
      quoteVersion,
    );
    quoteVersion = result.newVersion;
    expect(quoteVersion).toBe(11);
    workOrderId = result.aggregate.work_order_id!;
    expect(workOrderId).toBeDefined();

    const wo = await queryOne<{
      id: string;
      source_type: string;
      source_id: string;
      status: string;
    }>(
      `SELECT id, source_type, source_id, status
       FROM ${businessTable("work_order")}
       WHERE workspace_id = ? AND source_type = 'quote' AND source_id = ?`,
      [workspaceId, quoteId],
    );
    expect(wo).toBeDefined();
    expect(wo!.id).toBe(workOrderId);
    expect(wo!.source_type).toBe("quote");
    expect(wo!.source_id).toBe(quoteId);
    expect(wo!.status).toBe("new");

    woVersion = 1;
  });

  it("keeps the quoted customer and contact intact during triage", async () => {
    for (const change of [{ companyId: "otherCompany" }, { contactId: "otherContact" }]) {
      await expect(triageWorkOrder(workspaceId, workOrderId, dispatcher, woVersion, change))
        .rejects.toMatchObject({ code: "GOVERNED_FIELD_REQUIRES_COMMAND" });
    }
    expect(await queryOne(
      `SELECT status, aggregate_version FROM ${businessTable("work_order")} WHERE workspace_id = ? AND id = ?`,
      [workspaceId, workOrderId],
    )).toMatchObject({ status: "new", aggregate_version: woVersion });
  });

  // ── Test 9: Triage work order ──
  it("triages the work order", async () => {
    const result = await triageWorkOrder(
      workspaceId,
      workOrderId,
      dispatcher,
      woVersion,
    );
    woVersion = result.newVersion;
    expect(woVersion).toBe(2);
    expect(result.aggregate.status).toBe("triaged");
  });

  // ── Test 10: Create visit and assign technician ──
  it("creates a visit and assigns a technician", async () => {
    const visitResult = await createVisit(
      workspaceId,
      workOrderId,
      dispatcher,
      woVersion,
      {
        technicianId: technicianRecordId,
        scheduledStart: "2026-07-15T09:00:00Z",
        scheduledEnd: "2026-07-15T11:00:00Z",
      },
    );
    woVersion = visitResult.newVersion;
    expect(woVersion).toBe(3);

    // createVisit returns the work order as aggregate, not the visit.
    // Query the service_visit table to get the visit ID.
    const visit = await queryOne<{ id: string; assignment_id: string; schedule_entry_id: string }>(
      `SELECT id, assignment_id, schedule_entry_id
       FROM ${businessTable("service_visit")} WHERE workspace_id = ? AND work_order_id = ?`,
      [workspaceId, workOrderId],
    );
    expect(visit).toBeDefined();
    visitId = visit!.id;
    assignmentId = visit!.assignment_id;
    scheduleEntryId = visit!.schedule_entry_id;
    expect(visitResult.aggregate.status).toBe("planned");

    // Plan & dispatch creates the assignment atomically with the visit.
    const current = await queryOne<{ resource_id: string; status: string }>(
      `SELECT resource_id, status FROM ${TABLES.assignments}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, assignmentId],
    );
    expect(current).toBeDefined();
    expect(current!.resource_id).toBe(technicianResourceId);
    expect(current!.status).toBe("assigned");
  });

  // ── Test 11: Schedule the visit ──
  it("schedules the visit for the technician", async () => {
    expect(scheduleEntryId).toBeDefined();

    const entries = await getScheduleEntries(workspaceId, {
      resourceId: technicianResourceId,
    });
    expect(entries.length).toBeGreaterThan(0);
    const entry = entries.find((e) => e.id === scheduleEntryId);
    expect(entry).toBeDefined();
    expect(entry!.status).toBe("confirmed");
    expect(entry!.conflictState).toBe("none");
  });

  // ── Test 12: Execute visit lifecycle (travel → arrive → submit work) ──
  it("executes the visit lifecycle through to work submission", async () => {
    // Start travel
    const travelResult = await startTravel(
      workspaceId,
      visitId,
      technician,
      1,
    );
    expect(travelResult.newVersion).toBe(2);
    expect(travelResult.aggregate.status).toBe("en_route");
    const execution = await queryOne<{ status: string }>(
      `SELECT status FROM ${TABLES.visitExecutionItems}
       WHERE workspace_id = ? AND visit_id = ?`,
      [workspaceId, visitId],
    );
    expect(execution?.status).toBe("active");

    // Arrive on site
    const arriveResult = await arriveOnSite(
      workspaceId,
      visitId,
      technician,
      2,
    );
    expect(arriveResult.newVersion).toBe(3);
    expect(arriveResult.aggregate.status).toBe("on_site");

    // Submit work
    const submitResult = await submitWork(
      workspaceId,
      visitId,
      technician,
      3,
    );
    expect(submitResult.newVersion).toBe(3);
    expect(submitResult.aggregate.status).toBe("on_site");
  });

  // ── Test 13: Submit and accept a service report form ──
  it("submits and accepts a service report form", async () => {
    // Publish form definition
    const formDef = await publishFormDefinition(
      workspaceId,
      {
        formKey: "service-report-form",
        name: "Service Report Form",
        schema: {
          blocks: [
            {
              block_type: "field",
              id: "summary_field",
              field_key: "summary",
              field_type: "text",
              label: "Summary",
              required: true,
            },
            {
              block_type: "field",
              id: "resolution_field",
              field_key: "resolution",
              field_type: "text",
              label: "Resolution",
              required: true,
            },
            {
              block_type: "checklist",
              id: "safety_checklist",
              label: "Safety Checklist",
              items: [
                { id: "item1", label: "PPE worn", required: true, pass_fail_na: true },
                { id: "item2", label: "Area secured", required: true, pass_fail_na: true },
              ],
            },
            {
              block_type: "evidence",
              id: "photo_evidence",
              label: "Photo Evidence",
              required: true,
              required_count: 1,
              accepted_types: ["image/jpeg", "image/png"],
            },
            {
              block_type: "signature",
              id: "customer_sig",
              label: "Customer Signature",
              required: true,
              acknowledgment_text: "I acknowledge the work was completed",
            },
          ],
        },
      },
      technician.id,
    );
    expect(formDef.definitionId).toBeDefined();

    // Create form binding
    const binding = await createFormBinding(workspaceId, formDef.definitionId, {
      usageType: "service_deliverable",
      requirementPolicy: "required",
    });
    expect(binding.bindingId).toBeDefined();

    // Submit form (subjectType=work_order so service_report projection has work_order_id)
    const submission = await submitForm(workspaceId, {
      formDefinitionId: formDef.definitionId,
      subjectType: "work_order",
      subjectId: workOrderId,
      bindingId: binding.bindingId,
      answers: {
        summary: "HVAC system repaired and tested",
        resolution: "Replaced faulty compressor and cleaned condenser coils",
        safety_checklist: { item1: "pass", item2: "pass" },
        photo_evidence: { attachments: ["photo-001", "photo-002"] },
        customer_sig: { acknowledged: true, signedBy: "John Customer" },
      },
      submittedBy: technician.id,
    });
    formSubmissionId = submission.submissionId;
    expect(formSubmissionId).toBeDefined();

    // Accept form submission
    const acceptResult = await acceptFormSubmission(
      workspaceId,
      formSubmissionId,
      supervisor.id,
    );
    expect(acceptResult.accepted).toBe(true);
    expect(acceptResult.serviceReportId).toBeDefined();

    // Verify service_report projection exists
    const reports = await getRecords(workspaceId, "service_report");
    expect(reports.length).toBeGreaterThan(0);
    const report = reports.find((r: Record<string, unknown>) => r.work_order_id === workOrderId);
    expect(report).toBeDefined();
    expect(report!.summary).toBe("HVAC system repaired and tested");
    expect(report!.resolution).toBe("Replaced faulty compressor and cleaned condenser coils");
    expect(report!.customer_signature).toBe("John Customer");

    // The dispatch-time requirement is immutable and is the delivery gate for
    // Visit completion. Submit the exact snapshotted version, not merely an
    // arbitrary service report created later in the journey.
    const requirement = await queryOne<{
      form_definition_id: string;
      form_version_id: string;
      binding_id: string;
    }>(
      `SELECT form_definition_id, form_version_id, binding_id
       FROM ${TABLES.visitExecutionRequirements}
       WHERE workspace_id = ? AND visit_id = ?`,
      [workspaceId, visitId],
    );
    expect(requirement).toBeDefined();
    await submitForm(workspaceId, {
      formDefinitionId: requirement!.form_definition_id,
      formVersionId: requirement!.form_version_id,
      bindingId: requirement!.binding_id,
      subjectType: "service_visit",
      subjectId: visitId,
      answers: {
        work_performed: "HVAC system repaired and tested",
        system_status_after_service: "operational",
        "cl-pre-service": { "cl-1": "pass", "cl-2": "pass", "cl-3": "pass", "cl-4": "pass" },
        "evi-photos": { attachments: await visitPhotoPair(workspaceId, technician.id) },
        "sig-customer": { acknowledged: true, signedBy: "John Customer" },
      },
      submittedBy: technician.id,
    });
  });

  it("projects only acknowledged, nonblank optional signatures into service reports", async () => {
    const definition = await publishFormDefinition(workspaceId, {
      formKey: "optional-signature-regression", name: "Optional customer signature",
      schema: { blocks: [{ id: "signature", block_type: "signature", required: false }] },
    }, technician.id);
    const binding = await createFormBinding(workspaceId, definition.definitionId, { usageType: "service_deliverable", requirementPolicy: "optional" });
    for (const [signature, expected] of [
      [undefined, null],
      [{ acknowledged: false, signedBy: "Unconfirmed Customer" }, null],
      [{ acknowledged: true, signedBy: " " }, null],
      [{ acknowledged: true, signedBy: "Confirmed Customer" }, "Confirmed Customer"],
    ] as const) {
      const submitted = await submitForm(workspaceId, { formDefinitionId: definition.definitionId,
        subjectType: "work_order", subjectId: workOrderId, bindingId: binding.bindingId,
        answers: signature ? { signature } : {}, submittedBy: technician.id });
      const accepted = await acceptFormSubmission(workspaceId, submitted.submissionId, supervisor.id);
      const report = await queryOne<{ customer_signature: string | null }>(`SELECT customer_signature FROM ${businessTable("service_report")} WHERE id = ?`, [accepted.serviceReportId!]);
      expect(report!.customer_signature).toBe(expected);
      const original = await queryOne<{ answers_json: string }>(`SELECT answers_json FROM ${TABLES.formSubmissions} WHERE id = ?`, [submitted.submissionId]);
      expect(JSON.parse(original!.answers_json)).toEqual(signature ? { signature } : {});
    }
  });

  // ── Test 14: Complete visit and work order ──
  it("completes the visit and work order", async () => {
    // Complete the visit (requires accepted form, no pending submissions)
    const visitResult = await completeVisit(
      workspaceId,
      visitId,
      technician,
      3,
    );
    expect(visitResult.newVersion).toBe(4);
    expect(visitResult.aggregate.status).toBe("completed");

    const completedVisitSchedule = await queryOne<{ status: string }>(
      `SELECT status FROM ${TABLES.scheduleEntries}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, scheduleEntryId],
    );
    expect(completedVisitSchedule?.status).toBe("completed");

    // A completed Visit no longer reserves the technician's slot. Reusing
    // that interval for a direct Work Order booking must be conflict-free.
    const workOrderSchedule = await planSchedule(workspaceId, {
      subjectType: "work_order",
      subjectId: workOrderId,
      resourceId: technicianResourceId,
      startAt: "2026-07-15T09:00:00Z",
      endAt: "2026-07-15T11:00:00Z",
      timezone: "UTC",
    });
    expect(workOrderSchedule.conflicts).toHaveLength(0);
    await confirmSchedule(workspaceId, workOrderSchedule.scheduleEntryId, dispatcher.id);

    const startResult = await startWorkOrder(
      workspaceId,
      workOrderId,
      supervisor,
      woVersion,
    );
    expect(startResult.newVersion).toBe(4);
    expect(startResult.aggregate.status).toBe("in_progress");
    woVersion = 4;

    // Complete work order.
    const woResult = await completeWorkOrder(
      workspaceId,
      workOrderId,
      supervisor,
      woVersion,
      "All work completed successfully",
    );
    expect(woResult.newVersion).toBe(5);
    expect(woResult.aggregate.status).toBe("completed");
    woVersion = 5;

    const completedWorkOrderSchedule = await queryOne<{ status: string }>(
      `SELECT status FROM ${TABLES.scheduleEntries}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, workOrderSchedule.scheduleEntryId],
    );
    expect(completedWorkOrderSchedule?.status).toBe("completed");
  });

  // ── Test 15: Issue and collect the final Invoice ──
  it("closes the completed Work Order through a paid Invoice", async () => {
    const invoice = await issueInvoiceFromWorkOrder(
      workspaceId,
      workOrderId,
      supervisor,
      { dueAt: "2026-08-15T00:00:00.000Z" },
      "v07-journey-invoice",
    );
    expect(invoice.aggregate).toMatchObject({
      status: "issued",
      quote_id: quoteId,
      work_order_id: workOrderId,
      total_minor: 824_000,
      balance_due_minor: 824_000,
      currency: "USD",
    });

    await upsertPaymentProviderAccount({
      workspaceId,
      id: "v07-journey-stripe",
      provider: "stripe",
      mode: "test",
      providerAccountRef: "acct_v07_journey",
    });
    const paymentRequest = await requestPayment(workspaceId, {
      sourceObjectType: "invoice",
      sourceObjectId: invoice.aggregate.id,
      purpose: "final",
      amountMinor: 824_000,
      currency: "USD",
      providerAccountId: "v07-journey-stripe",
      description: "Final HVAC repair Invoice",
      successUrl: "https://runory.example/success",
      cancelUrl: "https://runory.example/cancel",
    }, supervisor, "v07-journey-payment-request");
    await applyProviderPaymentEvent(workspaceId, "v07-journey-stripe", {
      type: "payment.succeeded",
      provider: "stripe",
      providerEventId: "evt_v07_journey_paid",
      providerAccountId: "acct_v07_journey",
      providerPaymentId: "pi_v07_journey_paid",
      paymentRequestRef: paymentRequest.aggregate.id,
      amountMinor: 824_000,
      currency: "USD",
      occurredAt: now(),
    });

    const paid = await queryOne<{
      status: string;
      amount_paid_minor: number;
      balance_due_minor: number;
    }>(
      `SELECT status, amount_paid_minor, balance_due_minor
       FROM ${businessTable("invoice")}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, invoice.aggregate.id],
    );
    expect(paid).toEqual({
      status: "paid",
      amount_paid_minor: 824_000,
      balance_due_minor: 0,
    });
  });

  // ── Test 16: Verify command history and workflow events ──
  it("verifies command history and workflow events", async () => {
    // Verify command history for the quote aggregate
    const history = await getCommandHistory(workspaceId, "quote", quoteId);
    expect(history.length).toBeGreaterThanOrEqual(8);

    const commandTypes = history.map((h) => h.commandType);
    expect(commandTypes).toContain("quote.recalculate");
    expect(commandTypes).toContain("quote.submit_for_approval");
    expect(commandTypes).toContain("quote.return_for_changes");
    expect(commandTypes).toContain("quote.approve");
    expect(commandTypes).toContain("quote.mark_sent");
    expect(commandTypes).toContain("quote.accept");
    expect(commandTypes).toContain("quote.convert_to_work_order");

    const recalculation = history.find((entry) => entry.commandType === "quote.recalculate");
    expect(recalculation).toMatchObject({
      contractSourceKind: "module",
      contractSourceId: "runory.quote",
      contractSourceVersion: "1.1.0",
      contractVersion: "1.0.0",
      providerVersions: [{
        capability: "quote.persist_calculation",
        requiredVersion: "^1.0.0",
        resolvedVersion: "1.0.0",
        consistency: "atomic",
      }],
    });
    const approval = history.find((entry) => entry.commandType === "quote.approve");
    expect(approval).toMatchObject({
      contractSourceKind: "module",
      contractSourceId: "runory.quote",
      contractSourceVersion: "1.1.0",
      contractVersion: "1.0.0",
      providerVersions: [],
    });

    // Verify workflow events
    const wfEvents = await getWorkflowHistory(
      workspaceId,
      workflowInstanceId,
    );
    expect(wfEvents.length).toBeGreaterThan(0);
    expect(wfEvents[0].event_type).toBe("workflow.started");

    // Verify events are in sequence order
    for (let i = 1; i < wfEvents.length; i++) {
      expect(wfEvents[i].sequence).toBeGreaterThan(wfEvents[i - 1].sequence);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// v0.5 Contract and Concurrency
// ════════════════════════════════════════════════════════════════════

describe("v0.5 Contract and Concurrency", () => {
  let workspaceId: string;

  let salesRep: CommandActor;
  let salesManager: CommandActor;
  let dispatcher: CommandActor;

  beforeAll(async () => {
    await resetDatabase();
    workspaceId = await createTestWorkspace();
    await installPack(workspaceId, "sales-quote-pack");
    await installPack(workspaceId, "fsm-pack");
    await setupPermissionGroups(workspaceId);
    salesRep = await resolveActor("persona:sales-rep");
    salesManager = await resolveActor("persona:sales-manager");
    dispatcher = await resolveActor("persona:dispatcher");
  });

  describe("Sales Quote review claims", () => {
    const denied = { code: "PERMISSION_DENIED" };
    async function install() {
      const ws = await createTestWorkspace("Standalone quote approvals");
      await installPack(ws, "sales-quote-pack");
      for (const actor of [salesRep, salesManager, dispatcher]) {
        await execute(
          `INSERT INTO ${TABLES.workspaceMemberships}
           (id,workspace_id,user_id,role,status,created_at,updated_at) VALUES (?,?,?,'member','active',?,?)`,
          [genId("member"), ws, actor.id, now(), now()],
        );
      }
      await assignBusinessRole(ws, "sales_representative", salesRep.id, "system");
      const groups = await getPackPermissionGroups(ws, "sales-quote-pack");
      const manager = groups.find(group => group.groupKey === "sales_manager")!;
      expect(manager.permissions).not.toContain("workflow.work_item.act");
      return { ws, manager };
    }
    async function review(ws: string, submitter = salesRep) {
      const quote = await createRecord(ws, "quote", {
        quote_number: genId("quote"), title: "Independent review", status: "draft", version: 1, currency: "USD",
      });
      const submission = await submitForApproval(ws, quote.id, submitter, 1);
      return submission.workItemIds[0];
    }

    it("allows assigned managers to claim, release their own reservation, then decide with no generic task powers", async () => {
      const { ws, manager } = await install();
      await assignPackPermissionGroup(ws, manager.id, salesManager.id, "system");
      await assignBusinessRole(ws, "sales_manager", dispatcher.id, "system");
      const item = await review(ws);
      await expect(claimWorkItem(ws, item, { ...salesManager, type: "api_key" }, 1)).rejects.toMatchObject(denied);
      await expect(claimWorkItem(ws, item, salesRep, 1)).rejects.toMatchObject(denied);
      await expect(claimWorkItem(workspaceId, item, salesManager, 1)).rejects.toMatchObject(denied);
      await expect(cancelWorkItem(ws, item, salesManager, 1)).rejects.toMatchObject(denied);
      await expect(returnWorkItem(ws, item, salesManager, null, 1)).rejects.toMatchObject(denied);
      await expect(completeWorkItem(ws, item, salesManager, 1)).rejects.toMatchObject(denied);
      const claimed = await claimWorkItem(ws, item, salesManager, 1, "manager-claim");
      expect(claimed.aggregate).toMatchObject({ status: "active", claimed_by: salesManager.id });
      await expect(claimWorkItem(ws, item, salesManager, 1, "manager-claim")).resolves.toEqual(claimed);
      await expect(releaseWorkItem(ws, item, dispatcher, 2)).rejects.toMatchObject(denied);
      const released = await releaseWorkItem(ws, item, salesManager, 2, "manager-release");
      expect(released.aggregate).toMatchObject({ status: "ready", claimed_by: null });
      await expect(releaseWorkItem(ws, item, salesManager, 2, "manager-release")).resolves.toEqual(released);
      await claimWorkItem(ws, item, dispatcher, 3);
      const decision = await approvalDecide(ws, item, dispatcher, "approved", null, 4);
      expect(decision.status).toBe("succeeded");
      expect(await queryOne(
        `SELECT q.status FROM ${businessTable("quote")} q JOIN ${TABLES.workItems} i
           ON i.workspace_id = q.workspace_id AND i.subject_id = q.id WHERE i.workspace_id = ? AND i.id = ?`,
        [ws, item],
      )).toEqual({ status: "approved" });
      expect(await getPackPermissionGroups(ws, "sales-quote-pack")).toContainEqual(manager);
    });

    it("works with existing direct assignments without reinstallation and excludes custom groups or unrelated steps", async () => {
      const { ws, manager } = await install();
      await assignPackPermissionGroup(ws, manager.id, salesManager.id, "system");
      const item = await review(ws);
      // Simulate an installed group from before stable business role keys.
      await execute(`UPDATE ${TABLES.packPermissionGroups} SET business_role_key = NULL WHERE id = ?`, [manager.id]);
      await syncPackPermissionGroups(ws, "custom-sales", [{
        key: "sales_manager", label: "Custom manager", permissions: manager.permissions,
      }]);
      const [custom] = await getPackPermissionGroups(ws, "custom-sales");
      await assignPackPermissionGroup(ws, custom.id, dispatcher.id, "system");
      await expect(claimWorkItem(ws, item, dispatcher, 1)).rejects.toMatchObject(denied);
      const own = await review(ws, salesManager);
      await expect(claimWorkItem(ws, own, salesManager, 1)).rejects.toMatchObject(denied);
      const unrelated = await review(ws);
      await execute(`UPDATE ${TABLES.workItems} SET step_id = 'other' WHERE id = ?`, [unrelated]);
      await expect(claimWorkItem(ws, unrelated, salesManager, 1)).rejects.toMatchObject(denied);
      await execute(`UPDATE ${TABLES.workItems} SET step_id = 'approval', assignee_id = NULL WHERE id = ?`, [unrelated]);
      await expect(claimWorkItem(ws, unrelated, salesManager, 1)).rejects.toMatchObject(denied);
      await expect(claimWorkItem(ws, item, salesManager, 1)).resolves.toMatchObject({ newVersion: 2 });
      expect(await getPackPermissionGroups(ws, "custom-sales")).toEqual([custom]);
      expect((await getUserPermissionGroups(ws, salesManager.id))[0].permissions).toEqual(manager.permissions);
    });

    it("rechecks an existing role at commit and denies replay when access is removed", async () => {
      const { ws } = await install();
      const item = await review(ws);
      await assignBusinessRole(ws, "sales_manager", salesManager.id, "system");
      await expect(executeCommand({
        commandId: genId("cmd"), workspaceId: ws, commandType: "work_item.claim", aggregateType: "work_item",
        aggregateId: item, expectedVersion: 1, actor: salesManager, input: { workItemId: item, expectedVersion: 1 }, occurredAt: now(),
      }, async () => {
        const prepared = await claimWorkItemHandler(ws, item, salesManager, 1);
        await removeBusinessRoleAssignment(ws, "sales_manager", salesManager.id);
        return prepared;
      })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
      expect(await getCommandHistory(ws, "work_item", item)).toEqual([]);
      await expect(claimWorkItem(ws, item, salesManager, 1)).rejects.toMatchObject(denied);
      await assignBusinessRole(ws, "sales_manager", salesManager.id, "system");
      await claimWorkItem(ws, item, salesManager, 1, "manager-claim");
      await removeBusinessRoleAssignment(ws, "sales_manager", salesManager.id);
      await expect(claimWorkItem(ws, item, salesManager, 1, "manager-claim")).rejects.toMatchObject(denied);
      await expect(releaseWorkItem(ws, item, salesManager, 2)).rejects.toMatchObject(denied);
    });
  });

  // ── Test 1: Rejects self-approval ──
  it("rejects self-approval when the assignee attempts to approve", async () => {
    // Create a quote
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-SELF-001",
      title: "Self-approval test quote",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    const qId = quote.id;

    // Publish a custom workflow definition with assigneeRule = userId
    await publishWorkflowDefinition(
      workspaceId,
      {
        workflowKey: "self-approval-test-wf",
        name: "Self Approval Test Workflow",
        targetObject: "quote",
        initialState: "draft",
        steps: [
          { id: "start", kind: "start", next: "approval" },
          {
            id: "approval",
            kind: "approval",
            assigneeRule: { userId: salesManager.id },
            policy: { allowSelfApproval: false },
            next: "end",
          },
          { id: "end", kind: "end" },
        ],
      },
      salesManager.id,
    );

    // Start workflow instance
    const { instanceId } = await startWorkflow(
      workspaceId,
      "self-approval-test-wf",
      "quote",
      qId,
      salesManager,
    );
    expect(instanceId).toBeDefined();

    // Query the pending work item
    const workItem = await queryOne<{ id: string; version: number }>(
      `SELECT id, version FROM ${TABLES.workItems}
       WHERE workspace_id = ? AND instance_id = ? AND status = 'ready'`,
      [workspaceId, instanceId],
    );
    expect(workItem).toBeDefined();

    // Attempt self-approval → should be rejected
    await expect(
      approvalDecide(
        workspaceId,
        workItem!.id,
        salesManager,
        "approved",
        null,
        workItem!.version,
      ),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL_NOT_ALLOWED" });
  });

  // ── Test 2: Rejects unauthorized actor ──
  it("rejects unauthorized actor without required permission", async () => {
    // Create a permission group with only quote.read (not quote.approve)
    await syncPackPermissionGroups(workspaceId, "test-pack", [
      {
        key: "read_only",
        label: "Read Only",
        description: "Users with read-only access",
        permissions: ["quote.read"],
      },
    ]);

    const groups = await getPackPermissionGroups(workspaceId, "test-pack");
    const readOnlyGroup = groups.find((g) => g.groupKey === "read_only");
    expect(readOnlyGroup).toBeDefined();

    const userId = "user_no_approve";
    await assignPackPermissionGroup(
      workspaceId,
      readOnlyGroup!.id,
      userId,
      "system",
    );

    const ctx = createRequestContext({
      principal: {
        userId,
        email: null,
        displayName: "No Approve User",
        authMethod: "dev_bootstrap",
      },
      workspaceId,
      workspaceRole: "member",
    });

    await expect(requireBusinessPermission(ctx, "quote.approve")).rejects.toMatchObject(
      { code: "PERMISSION_DENIED" },
    );
  });

  // ── Test 3: Version conflict on stale expectedVersion ──
  it("rejects commands with stale expectedVersion (version conflict)", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-VC-001",
      title: "Version conflict test quote",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    const qId = quote.id;

    // Submit for approval (v1 → v2)
    await submitForApproval(workspaceId, qId, salesRep, 1);

    // Approve (v2 → v3)
    await approveQuote(workspaceId, qId, salesManager, 2);

    // Try approve again with stale version → VERSION_CONFLICT
    await expect(approveQuote(workspaceId, qId, salesManager, 2)).rejects.toMatchObject(
      { code: "VERSION_CONFLICT" },
    );
  });

  // ── Test 4: Idempotent command returns same result on retry ──
  it("returns the same result when an idempotent command is retried", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-IDEM-001",
      title: "Idempotency test quote",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    const qId = quote.id;

    // Move quote through to accepted status (v1 → v5)
    await submitForApproval(workspaceId, qId, salesRep, 1);
    await approveQuote(workspaceId, qId, salesManager, 2);
    await markSent(workspaceId, qId, salesRep, 3);
    await acceptQuote(workspaceId, qId, salesManager, 4);

    // Convert to work order with explicit commandId
    const result1 = await convertToWorkOrder(
      workspaceId,
      qId,
      salesManager,
      5,
      "cmd-idem-001",
    );
    expect(result1.aggregate.work_order_id).toBeDefined();

    // Retry with same commandId → should return same result
    const result2 = await convertToWorkOrder(
      workspaceId,
      qId,
      salesManager,
      5,
      "cmd-idem-001",
    );
    expect(result2.aggregate.work_order_id).toBe(result1.aggregate.work_order_id);
  });

  it("creates an immutable Quote revision and clones its lines atomically", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-REV-001",
      title: "Revision provider test",
      status: "accepted",
      version: 1,
      aggregate_version: 1,
      revision_number: 1,
      currency: "USD",
    });
    await createRecord(workspaceId, "quote_line", {
      quote_id: quote.id,
      description: "Revision line",
      quantity: 1,
      unit_price: 125,
      line_total: 125,
      sort_order: 1,
    });

    const result = await createRevision(workspaceId, quote.id, salesRep, 1);
    const source = await queryOne<{ locked_at: string | null; aggregate_version: number }>(
      `SELECT locked_at, aggregate_version FROM ${businessTable("quote")}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, quote.id],
    );
    const copy = await queryOne<{ status: string; previous_version_id: string }>(
      `SELECT status, previous_version_id FROM ${businessTable("quote")}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, result.aggregate.id],
    );
    const copiedLines = await queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${businessTable("quote_line")}
       WHERE workspace_id = ? AND quote_id = ?`,
      [workspaceId, result.aggregate.id],
    );

    expect(source?.locked_at).not.toBeNull();
    expect(source?.aggregate_version).toBe(2);
    expect(copy).toEqual({ status: "draft", previous_version_id: quote.id });
    expect(copiedLines?.count).toBe(1);
  });

  it("fails closed for a composition command when its optional Module is absent", async () => {
    const quoteOnlyWorkspace = await createTestWorkspace("Quote-only contract workspace");
    await installPack(quoteOnlyWorkspace, "sales-quote-pack");

    await expect(resolveWorkspaceCommandPlan(
      quoteOnlyWorkspace,
      "quote.convert_to_work_order",
    )).rejects.toMatchObject({ code: "COMMAND_CONTRACT_INCOMPLETE" });
  });

  it("keeps quote command receipts bound to both operation and actor", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-KEY-001", title: "Quote tool key", status: "draft", version: 1, currency: "USD",
    });
    const actor = { ...salesRep, type: "api_key" as const };
    const commandId = "cmd-quote-key-001";
    const saved = await recalculateQuoteCommand(workspaceId, quote.id, actor, 1, commandId);
    await expect(recalculateQuoteCommand(workspaceId, quote.id, actor, 1, commandId)).resolves.toEqual(saved);
    // Submit and recalculate have the same payload hash for the same quote.
    await expect(submitForApproval(workspaceId, quote.id, actor, 1, commandId))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(recalculateQuoteCommand(workspaceId, quote.id, salesRep, 1, commandId))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(recalculateQuoteCommand(workspaceId, quote.id, { ...actor, id: salesManager.id }, 1, commandId))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    const submitted = await submitForApproval(workspaceId, quote.id, actor, 2, "cmd-quote-key-002");
    expect(submitted.aggregate.status).toBe("in_review");
    expect(submitted.workItemIds).toHaveLength(1);
  });

  it("binds new and legacy quote receipts to the original expectedVersion", async () => {
    const draft = await createRecord(workspaceId, "quote", {
      quote_number: "Q-REPLAY-001", title: "Draft", status: "draft", version: 1, currency: "USD",
    });
    const accepted = await createRecord(workspaceId, "quote", {
      quote_number: "Q-REPLAY-002", title: "Accepted", status: "accepted", version: 1, currency: "USD",
    });
    async function checkReplay(
      quoteId: string, original: number, changed: number,
      invoke: (version: number, key: string) => Promise<unknown>,
    ) {
      const key = genId("cmd");
      const receipt = await invoke(original, key);
      const verify = async () => {
        await expect(invoke(changed, key)).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
        await expect(invoke(original, key)).resolves.toEqual(receipt);
      };
      await verify();
      // Simulate the input hash on receipts committed before version binding.
      await execute(
        `UPDATE ${TABLES.commandExecutions} SET input_hash = ? WHERE workspace_id = ? AND command_id = ?`,
        [hashInput({ quoteId }), workspaceId, key],
      );
      await verify();
    }
    await checkReplay(draft.id, 1, 2, (v, key) => recalculateQuoteCommand(workspaceId, draft.id, salesRep, v, key));
    await checkReplay(draft.id, 2, 3, (v, key) => submitForApproval(workspaceId, draft.id, salesRep, v, key));
    const convert = (v: number, key: string) => convertToWorkOrder(workspaceId, accepted.id, salesManager, v, key);
    await checkReplay(accepted.id, 1, 2, convert);
    // A fresh key on the already converted Quote returns v2 without advancing it.
    await checkReplay(accepted.id, 2, 1, convert);
  });

  it("does not commit quote effects or receipts if the versioned write affects no rows", async () => {
    const draft = await createRecord(workspaceId, "quote", {
      quote_number: "Q-RACE-001", title: "Quote in review", status: "draft", version: 1, currency: "USD",
    });
    const accepted = await createRecord(workspaceId, "quote", {
      quote_number: "Q-RACE-002", title: "Quote for conversion", status: "accepted", version: 1, currency: "USD",
    });
    async function expectConflict() {
      const conflict = { code: "VERSION_CONFLICT" };
      await expect(recalculateQuoteCommand(workspaceId, draft.id, salesRep, 1)).rejects.toMatchObject(conflict);
      await expect(submitForApproval(workspaceId, draft.id, salesRep, 1)).rejects.toMatchObject(conflict);
      await expect(convertToWorkOrder(workspaceId, accepted.id, salesManager, 1)).rejects.toMatchObject(conflict);
    }
    // Simulate a failed compare-and-set after a successful optimistic precheck.
    await execute(`CREATE TRIGGER skip_quote_write BEFORE UPDATE OF aggregate_version ON ${businessTable("quote")}
                   BEGIN SELECT RAISE(IGNORE); END`);
    try {
      await expectConflict();
    } finally {
      await execute("DROP TRIGGER skip_quote_write");
    }
    // Soft deletion leaves the version unchanged and must still block writes.
    await execute(
      `UPDATE ${businessTable("quote")} SET deleted_at = ? WHERE workspace_id = ? AND id IN (?, ?)`,
      [now(), workspaceId, draft.id, accepted.id],
    );
    await expectConflict();
    expect(await getCommandHistory(workspaceId, "quote", draft.id)).toEqual([]);
    expect(await getCommandHistory(workspaceId, "quote", accepted.id)).toEqual([]);
    expect(await queryAll(
      `SELECT id FROM ${businessTable("work_order")} WHERE workspace_id = ? AND source_id = ?`,
      [workspaceId, accepted.id],
    )).toEqual([]);
  });

  // ── Test 5: Different input with same commandId is rejected ──
  it("rejects different input with the same commandId (idempotency key reused)", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-REUSE-001",
      title: "Idempotency key reuse test quote",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    const qId = quote.id;

    // Submit for approval (v1 → v2)
    await submitForApproval(workspaceId, qId, salesRep, 1);

    // Reject with commandId "cmd-reuse-001" and reason1
    await rejectQuote(
      workspaceId,
      qId,
      salesManager,
      2,
      "reason1",
      "cmd-reuse-001",
    );

    // Retry with same commandId but different reason → IDEMPOTENCY_KEY_REUSED
    await expect(
      rejectQuote(
        workspaceId,
        qId,
        salesManager,
        2,
        "reason2",
        "cmd-reuse-001",
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  // ── Test 6: Governed field cannot be updated directly ──
  it("prevents direct update of governed fields via updateRecord", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-GOV-001",
      title: "Governed field test quote",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    const qId = quote.id;

    // Attempt to update a governed field directly → ConflictError (no .code)
    // Use toThrow because ConflictError does not have a .code property
    await expect(
      updateRecord(workspaceId, "quote", qId, { status: "approved" }),
    ).rejects.toThrow(/GOVERNED_FIELD_REQUIRES_COMMAND/);
    expect((await queryOne<{ status: string }>(
      `SELECT status FROM ${businessTable("quote")} WHERE workspace_id = ? AND id = ?`,
      [workspaceId, qId],
    ))?.status).toBe("draft");
  });

  it("prevents Automation set_field from bypassing a governed transition", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-AUTO-GOV-001",
      title: "Automation governed transition test",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    await createAutomation(workspaceId, {
      id: "attempt-governed-quote-update",
      name: "Attempt governed quote update",
      trigger: { type: "manual" },
      conditions: [],
      actions: [{
        type: "set_field",
        targetObject: "quote",
        fields: { status: "approved" },
      }],
      enabled: true,
    }, "system");

    const run = await runAutomation(
      workspaceId,
      "attempt-governed-quote-update",
      "manual",
      { record: quote },
    );

    expect(run.status).toBe("failed");
    expect(run.errorMessage).toMatch(/GOVERNED_FIELD_REQUIRES_COMMAND/);
    expect((await queryOne<{ status: string }>(
      `SELECT status FROM ${businessTable("quote")} WHERE workspace_id = ? AND id = ?`,
      [workspaceId, quote.id],
    ))?.status).toBe("draft");
  });

  it("prevents Workflow definitions from applying a governed transition directly", async () => {
    const quote = await createRecord(workspaceId, "quote", {
      quote_number: "Q-WF-GOV-001",
      title: "Workflow governed transition test",
      status: "draft",
      version: 1,
      currency: "USD",
    });
    await publishWorkflowDefinition(workspaceId, {
      workflowKey: "attempt-direct-quote-approval",
      name: "Attempt direct quote approval",
      targetObject: "quote",
      initialState: "draft",
      steps: [
        { id: "start", kind: "start", next: "approve" },
        {
          id: "approve",
          kind: "system_command",
          command: "quote.approve",
          next: "end",
        },
        { id: "end", kind: "end" },
      ],
    }, "system");

    await startWorkflow(
      workspaceId,
      "attempt-direct-quote-approval",
      "quote",
      quote.id,
      { type: "system", id: "workflow-test" },
    );

    expect((await queryOne<{ status: string }>(
      `SELECT status FROM ${businessTable("quote")} WHERE workspace_id = ? AND id = ?`,
      [workspaceId, quote.id],
    ))?.status).toBe("draft");
    expect(await getCommandHistory(workspaceId, "quote", quote.id)).toEqual([]);
  });

  // ── Test 7: Schedule conflict detection ──
  it("detects scheduling conflicts for overlapping time windows", async () => {
    const resourceId = "user_technician_conflict";

    // Plan and confirm a schedule entry for 10:00–11:00
    const planResult = await planSchedule(workspaceId, {
      subjectType: "service_visit",
      subjectId: genId("visit"),
      resourceId,
      startAt: "2026-07-20T10:00:00Z",
      endAt: "2026-07-20T11:00:00Z",
    });
    expect(planResult.scheduleEntryId).toBeDefined();

    await confirmSchedule(workspaceId, planResult.scheduleEntryId, dispatcher.id);

    // Detect conflicts for an overlapping window 10:30–11:30
    const conflicts = await detectConflicts(
      workspaceId,
      resourceId,
      "2026-07-20T10:30:00Z",
      "2026-07-20T11:30:00Z",
    );
    expect(conflicts.length).toBeGreaterThan(0);
    expect(conflicts[0].id).toBe(planResult.scheduleEntryId);
  });

  it("fails a contracted Visit completion plan when its required Schedule is missing", async () => {
    const plan = await resolveWorkspaceCommandPlan(workspaceId, "visit.complete");

    await expect(prepareCommandContractEffects(plan, {
      commandId: "cmd-missing-schedule",
      workspaceId,
      commandType: "visit.complete",
      aggregateType: "service_visit",
      aggregateId: "visit-without-schedule",
      expectedVersion: 3,
      actor: dispatcher,
      input: { visitId: "visit-without-schedule" },
      occurredAt: "2026-07-14T00:00:00.000Z",
    }, {
      statements: [],
      aggregate: {},
      newVersion: 4,
    })).rejects.toMatchObject({ code: "COMMAND_CONTRACT_INCOMPLETE" });
  });

  it("rejects incomplete or out-of-range schedule coordinates", async () => {
    const base = {
      subjectType: "service_visit",
      subjectId: genId("visit"),
      resourceId: "user_technician_coordinates",
      startAt: "2026-07-21T10:00:00Z",
      endAt: "2026-07-21T11:00:00Z",
    };

    await expect(planSchedule(workspaceId, { ...base, latitude: 91, longitude: 10 }))
      .rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(planSchedule(workspaceId, { ...base, latitude: 10 }))
      .rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
