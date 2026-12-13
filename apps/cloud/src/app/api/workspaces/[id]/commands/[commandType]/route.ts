import { starterMilestone } from "@/lib/cloud-measurement-server";
import { NextRequest } from "next/server";
import {
  submitForApproval,
  approveQuote,
  rejectQuote,
  returnForChanges,
  withdrawQuote,
  markSent,
  acceptQuote,
  markDeclined,
  expireQuote,
  recalculateQuoteCommand,
  createRevision,
  convertToWorkOrder,
  createQuoteDraft,
  addQuoteLine,
  updateQuoteLine,
  removeQuoteLine,
  restoreQuoteLine,
  configureDispatch,
  InvalidInputError,
  triageWorkOrder,
  createVisitWithOutcome,
  startWorkOrder,
  blockWorkOrder,
  unblockWorkOrder,
  completeWorkOrder,
  cancelWorkOrder,
  reopenWorkOrder,
  startTravel,
  arriveOnSite,
  submitWork,
  completeVisit,
  cancelVisit,
  proposeAssignment,
  assignAssignment,
  acceptAssignment,
  rejectAssignment,
  reassignAssignment,
  releaseAssignment,
  planSchedule,
  rescheduleSchedule,
  cancelSchedule,
  submitForm,
  saveFormDraft,
  getFormSubmission,
  reviseFormSubmission,
  returnFormSubmission,
  acceptFormSubmission,
  approvalDecide,
  claimWorkItem,
  releaseWorkItem,
  completeWorkItem,
  returnWorkItem,
  cancelWorkItem,
  cancelWorkflow,
  retryWorkflowSystemCommand,
  startWorkflow,
  triggerPushForCommand,
  transactionalPushCommands,
  type CommandActor,
  type CommandHandlerResult,
  issueInvoiceFromWorkOrder,
  voidInvoice,
  getRecord,
} from "@runory/platform-core";
import { validateDraftCustomer, validateStoredQuoteParties } from "@/lib/quote-record-policy";
import { requireWorkspaceContext } from "@/lib/auth";
import { successResponse, handleError, getOrCreateRequestId, notFound } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// These commands have not moved onto the Contract Runtime yet. Governed
// commands derive authorization from their persisted Workspace Contract.
const LEGACY_COMMAND_PERMISSIONS: Record<string, string> = {
  "assignment.propose": "assignment.manage",
  "assignment.assign": "assignment.manage",
  "assignment.accept": "assignment.respond",
  "assignment.reject": "assignment.respond",
  "assignment.reassign": "assignment.manage",
  "assignment.release": "assignment.manage",

  // Schedule commands (§6.2)
  "schedule.plan": "schedule.manage",
  "schedule.reschedule": "schedule.manage",
  "schedule.cancel": "schedule.manage",

  "workflow.start": "workflow.manage",
  "workflow.cancel": "workflow.manage",
  "workflow.retry_system_command": "workflow.manage",
};

// Commands that create a brand-new aggregate and therefore do NOT require an
// `aggregateId` in the request body (they take their inputs as body fields).
const CREATE_COMMANDS = new Set([
  "technician.create_dispatchable",
  "assignment.propose",
  "schedule.plan",
  "form_submission.save_draft",
  "form_submission.submit",
  "quote.create_draft",
  "invoice.issue_from_work_order",
  "workflow.start",
]);

// Commands that don't use optimistic locking (no expectedVersion needed).
// These commands either create new aggregates, use their own identity-based
// authorization, or operate on workflow instances (not versioned aggregates).
const NO_VERSION_COMMANDS = new Set([
  ...CREATE_COMMANDS,
  "assignment.assign",
  "assignment.accept",
  "assignment.reject",
  "assignment.reassign",
  "assignment.release",
  "schedule.reschedule",
  "schedule.cancel",
  "form_submission.return",
  "form_submission.revise",
  "form_submission.accept",
  "workflow.cancel",
  "workflow.retry_system_command",
]);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; commandType: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, commandType } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "member");

    // Check business permission
    const requiredPermission = LEGACY_COMMAND_PERMISSIONS[commandType];
    if (requiredPermission) {
      const { requireBusinessPermission } = await import("@runory/platform-core");
      await requireBusinessPermission(ctx, requiredPermission);
    }

    const body = await request.json() as {
      aggregateId: string;
      expectedVersion?: number;
      [key: string]: unknown;
    };

    // Create commands take their inputs as body fields, not an aggregateId.
    if (!CREATE_COMMANDS.has(commandType) && !body?.aggregateId) {
      return handleError(new Error("aggregateId is required"), requestId);
    }

    const idempotencyKey = request.headers.get("idempotency-key") ?? undefined;
    // Commands that use optimistic locking must supply the current aggregate
    // version. Defaulting to 1 would silently allow stale writes against
    // aggregates that have been modified since version 1.
    if (!NO_VERSION_COMMANDS.has(commandType) && body.expectedVersion === undefined) {
      return handleError(new Error("expectedVersion is required for this command"), requestId);
    }
    const expectedVersion = body.expectedVersion ?? 1;

    // Agent commands use the same record visibility as the UI.
    // A known ID (including a related record ID) never grants cross-workspace
    // or hidden-record access. The Contract Runtime still authorizes execution.
    const quoteCommand = commandType === "quote.recalculate" || commandType === "quote.submit_for_approval" ||
      commandType === "quote.convert_to_work_order";
    if (quoteCommand || commandType === "work_order.triage" || commandType === "work_order.create_visit") {
      const visibilityScope = {
        userId: ctx.principal!.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole,
      };
      const targets: Array<[string, unknown]> = [[quoteCommand ? "quote" : "work_order", body.aggregateId]];
      if (commandType === "work_order.triage") {
        if (body.companyId !== undefined) targets.push(["company", body.companyId]);
        if (body.contactId !== undefined) targets.push(["contact", body.contactId]);
      } else if (commandType === "work_order.create_visit" && body.technicianId !== undefined) {
        targets.push(["technician", body.technicianId]);
      }
      for (const [objectKey, recordId] of targets) {
        const target = typeof recordId === "string" && await getRecord(workspaceId, objectKey, recordId, { visibilityScope });
        if (!target) return notFound("A command target or related record is not available in this workspace.", ctx.requestId);
        // Replays of completed transitions must reach the command runtime even
        // if an associated customer record has since been archived.
        if (objectKey === "quote" && target.aggregate_version === expectedVersion &&
          ((commandType === "quote.submit_for_approval" && target.status === "draft") ||
           (commandType === "quote.convert_to_work_order" && target.status === "accepted"))) {
          await validateStoredQuoteParties(workspaceId, target);
        }
      }
    }

    if (["form_submission.return", "form_submission.accept", "form_submission.revise"].includes(commandType)) {
      await getFormSubmission(workspaceId, body.aggregateId, { userId: ctx.principal!.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole });
    }

    const actor: CommandActor = {
      id: ctx.principal?.userId ?? "unknown",
      type: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
    };

    let result;
    let newVisitEvent: string | undefined;

    switch (commandType) {
      case "technician.configure_dispatch":
      case "technician.create_dispatchable": {
        const edit = commandType === "technician.configure_dispatch";
        if (!idempotencyKey || (edit && (!Number.isSafeInteger(body.expectedVersion) || typeof body.aggregateId !== "string"))) {
          throw new InvalidInputError("Provide Idempotency-Key and the current version for configuration.");
        }
        if (edit && !await getRecord(workspaceId, "technician", body.aggregateId as string, {
          visibilityScope: { userId: actor.id, role: ctx.workspaceRole, organizationRole: ctx.organizationRole },
        })) return notFound("Technician unavailable.", ctx.requestId);
        result = await configureDispatch(workspaceId, actor, idempotencyKey, body.userId as string | undefined,
          edit ? { id: body.aggregateId as string, expectedVersion } : undefined);
        break;
      }

      case "invoice.issue_from_work_order":
        result = await issueInvoiceFromWorkOrder(
          workspaceId,
          body.workOrderId as string,
          actor,
          {
            totalMinor: body.totalMinor as number | undefined,
            currency: body.currency as string | undefined,
            dueAt: body.dueAt as string | undefined,
            memo: body.memo as string | undefined,
          },
          idempotencyKey,
        );
        break;
      case "invoice.void":
        result = await voidInvoice(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.reason as string | undefined,
          idempotencyKey,
        );
        break;
      case "quote.submit_for_approval":
        result = await submitForApproval(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.approve":
        result = await approveQuote(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.reject":
        result = await rejectQuote(workspaceId, body.aggregateId, actor, expectedVersion, body.reason as string ?? "Rejected", idempotencyKey);
        break;
      case "quote.return_for_changes":
        result = await returnForChanges(workspaceId, body.aggregateId, actor, expectedVersion, body.comment as string | null ?? null, idempotencyKey);
        break;
      case "quote.withdraw":
        result = await withdrawQuote(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.mark_sent":
        result = await markSent(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.accept":
        result = await acceptQuote(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.mark_declined":
        result = await markDeclined(workspaceId, body.aggregateId, actor, expectedVersion, body.reason as string | null, idempotencyKey);
        break;
      case "quote.expire":
        result = await expireQuote(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.recalculate":
        result = await recalculateQuoteCommand(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.add_line":
        result = await addQuoteLine(workspaceId, body.aggregateId, actor, expectedVersion, {
          product_service_id: body.product_service_id as string | null | undefined,
          description: body.description as string | undefined,
          quantity: body.quantity as number | undefined,
          unit: body.unit as string | null | undefined,
          unit_price: body.unit_price as number | undefined,
          discount_amount: body.discount_amount as number | null | undefined,
          tax_amount: body.tax_amount as number | null | undefined,
          sort_order: body.sort_order as number | undefined,
          line_total: body.line_total as number | null | undefined,
        }, idempotencyKey);
        break;
      case "quote.update_line":
        result = await updateQuoteLine(
          workspaceId,
          body.aggregateId,
          body.lineId as string,
          actor,
          expectedVersion,
          {
            product_service_id: body.product_service_id as string | null | undefined,
            description: body.description as string | undefined,
            quantity: body.quantity as number | undefined,
            unit: body.unit as string | null | undefined,
            unit_price: body.unit_price as number | undefined,
            discount_amount: body.discount_amount as number | null | undefined,
            tax_amount: body.tax_amount as number | null | undefined,
            sort_order: body.sort_order as number | undefined,
            line_total: body.line_total as number | null | undefined,
          },
          idempotencyKey,
        );
        break;
      case "quote.remove_line":
        result = await removeQuoteLine(
          workspaceId,
          body.aggregateId,
          body.lineId as string,
          actor,
          expectedVersion,
          { hard: body.hard === true },
          idempotencyKey,
        );
        break;
      case "quote.restore_line":
        result = await restoreQuoteLine(
          workspaceId,
          body.aggregateId,
          body.lineId as string,
          actor,
          expectedVersion,
          idempotencyKey,
        );
        break;
      case "quote.create_revision":
        result = await createRevision(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;
      case "quote.convert_to_work_order":
        result = await convertToWorkOrder(workspaceId, body.aggregateId, actor, expectedVersion, idempotencyKey);
        break;

      // ── Work Order FSM Commands ──
      case "work_order.triage":
        result = await triageWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          {
            priority: body.priority as string | undefined,
            companyId: body.companyId as string | undefined,
            contactId: body.contactId as string | undefined,
          },
          idempotencyKey
        );
        break;

      case "work_order.create_visit": {
        const visit = await createVisitWithOutcome(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          {
            title: body.title as string | undefined,
            technicianId: body.technicianId as string | undefined,
            scheduledStart: body.scheduledStart as string | undefined,
            scheduledEnd: body.scheduledEnd as string | undefined,
            notes: body.notes as string | undefined,
          },
          idempotencyKey
        );
        result = visit.result;
        if (visit.createdNow && result.status === "succeeded") newVisitEvent = result.eventIds[0];
        break;
      }

      case "work_order.start":
        result = await startWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey
        );
        break;

      case "work_order.block":
        result = await blockWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.reason as string,
          idempotencyKey
        );
        break;

      case "work_order.unblock":
        result = await unblockWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey
        );
        break;

      case "work_order.complete":
        result = await completeWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.completionReason as string | undefined,
          idempotencyKey
        );
        break;

      case "work_order.cancel":
        result = await cancelWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.reason as string,
          idempotencyKey
        );
        break;

      case "work_order.reopen":
        result = await reopenWorkOrder(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.reason as string,
          idempotencyKey
        );
        break;

      // ── Service Visit FSM Commands ──
      case "visit.start_travel":
        result = await startTravel(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey
        );
        break;

      case "visit.arrive":
        result = await arriveOnSite(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey
        );
        break;

      case "visit.submit_work":
        result = await submitWork(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey
        );
        break;

      case "visit.complete":
        result = await completeVisit(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey
        );
        break;

      case "visit.cancel":
        result = await cancelVisit(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.reason as string,
          idempotencyKey
        );
        break;

      // ── Quote Create Draft (§6.1) ──
      case "quote.create_draft":
        await validateDraftCustomer(ctx, workspaceId, body, idempotencyKey);
        result = await createQuoteDraft(
          workspaceId,
          {
            title: body.title as string | undefined,
            dealId: body.dealId as string | undefined,
            companyId: body.companyId as string | undefined,
            contactId: body.contactId as string | undefined,
            currency: body.currency as string | undefined,
            priceBookId: body.priceBookId as string | undefined,
          },
          actor,
          idempotencyKey
        );
        break;

      // ── Assignment Commands (§6.2) ──
      case "assignment.propose":
        result = await proposeAssignment(workspaceId, {
          subjectType: body.subjectType as string,
          subjectId: body.subjectId as string,
          resourceId: body.resourceId as string,
          roleKey: body.roleKey as string | undefined,
          proposedBy: actor.id,
          effectiveFrom: body.effectiveFrom as string | undefined,
        });
        break;

      case "assignment.assign":
        result = await assignAssignment(workspaceId, body.aggregateId, actor.id);
        break;

      case "assignment.accept":
        result = await acceptAssignment(workspaceId, body.aggregateId, actor.id);
        break;

      case "assignment.reject":
        result = await rejectAssignment(
          workspaceId,
          body.aggregateId,
          actor.id,
          body.reason as string
        );
        break;

      case "assignment.reassign":
        result = await reassignAssignment(
          workspaceId,
          body.aggregateId,
          body.resourceId as string,
          actor.id
        );
        break;

      case "assignment.release":
        result = await releaseAssignment(
          workspaceId,
          body.aggregateId,
          actor.id,
          body.reason as string | undefined
        );
        break;

      // ── Schedule Commands (§6.2) ──
      case "schedule.plan":
        result = await planSchedule(workspaceId, {
          subjectType: body.subjectType as string,
          subjectId: body.subjectId as string,
          resourceId: body.resourceId as string,
          startAt: body.startAt as string,
          endAt: body.endAt as string,
          timezone: body.timezone as string | undefined,
          locationType: body.locationType as string | undefined,
          locationId: body.locationId as string | undefined,
          latitude: body.latitude as number | undefined,
          longitude: body.longitude as number | undefined,
        });
        break;

      case "schedule.reschedule":
        result = await rescheduleSchedule(
          workspaceId,
          body.aggregateId,
          body.startAt as string,
          body.endAt as string,
          actor.id
        );
        break;

      case "schedule.cancel":
        result = await cancelSchedule(
          workspaceId,
          body.aggregateId,
          actor.id,
          body.reason as string | undefined
        );
        break;

      // ── Form Submission Commands (§6.2) ──
      case "form_submission.save_draft":
        result = await saveFormDraft(workspaceId, {
          formDefinitionId: body.formDefinitionId as string,
          subjectType: body.subjectType as string | undefined,
          subjectId: body.subjectId as string | undefined,
          workItemId: body.workItemId as string | undefined,
          bindingId: body.bindingId as string | undefined,
          answers: body.answers as Record<string, unknown>,
          submittedBy: actor.id,
        }, idempotencyKey, ctx.requestId, actor);
        break;

      case "form_submission.submit":
        result = await submitForm(workspaceId, {
          formDefinitionId: body.formDefinitionId as string,
          subjectType: body.subjectType as string | undefined,
          subjectId: body.subjectId as string | undefined,
          workItemId: body.workItemId as string | undefined,
          bindingId: body.bindingId as string | undefined,
          formVersionId: body.formVersionId as string | undefined,
          answers: body.answers as Record<string, unknown>,
          submittedBy: actor.id,
          supersedesSubmissionId: body.supersedesSubmissionId as string | undefined,
          draftSubmissionId: body.draftSubmissionId as string | undefined,
        }, idempotencyKey, ctx.requestId, actor);
        break;

      case "form_submission.return":
        result = await returnFormSubmission(
          workspaceId,
          body.aggregateId,
          actor.id,
          body.reason as string,
          idempotencyKey,
          ctx.requestId,
          actor
        );
        break;

      case "form_submission.revise":
        result = await reviseFormSubmission(
          workspaceId,
          body.aggregateId,
          actor.id,
          body.reason as string | undefined,
          idempotencyKey,
          ctx.requestId,
          actor
        );
        break;

      case "form_submission.accept":
        result = await acceptFormSubmission(
          workspaceId,
          body.aggregateId,
          actor.id,
          idempotencyKey,
          ctx.requestId,
          actor
        );
        break;

      // ── Workflow / Approval Commands (§6.3) ──
      // Work item commands now use executeCommand() internally, so the
      // idempotencyKey header is passed as commandId for idempotency tracking.
      case "approval.decide":
        result = await approvalDecide(
          workspaceId,
          body.aggregateId,
          actor,
          body.outcome as "approved" | "rejected" | "returned",
          (body.comment as string | null) ?? null,
          expectedVersion,
          idempotencyKey,
          ctx.requestId
        );
        break;

      case "workflow.start":
        {
          const wfResult = await startWorkflow(
            workspaceId,
            body.workflowKey as string,
            body.subjectType as string,
            body.subjectId as string,
            actor
          );
          // Wrap in a consistent CommandResult-like shape so the API
          // response matches other commands (aggregate + status).
          result = {
            aggregate: { instanceId: wfResult.instanceId },
            newVersion: 1,
            eventIds: [],
            workItemIds: [],
            status: "succeeded" as const,
          };
        }
        break;

      case "workflow.cancel":
        result = await cancelWorkflow(
          workspaceId,
          body.aggregateId,
          actor,
          (body.reason as string) ?? "Cancelled"
        );
        break;

      case "workflow.retry_system_command":
        await retryWorkflowSystemCommand(
          workspaceId,
          body.aggregateId,
          actor
        );
        result = { status: "succeeded" as const };
        break;

      case "work_item.claim":
        result = await claimWorkItem(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey,
          ctx.requestId
        );
        break;

      case "work_item.release":
        result = await releaseWorkItem(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          idempotencyKey,
          ctx.requestId
        );
        break;

      case "work_item.complete":
        result = await completeWorkItem(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.formData as Record<string, unknown> | undefined,
          idempotencyKey,
          ctx.requestId
        );
        break;

      case "work_item.return":
        result = await returnWorkItem(
          workspaceId,
          body.aggregateId,
          actor,
          (body.reason as string | null) ?? null,
          expectedVersion,
          idempotencyKey,
          ctx.requestId
        );
        break;

      case "work_item.cancel":
        result = await cancelWorkItem(
          workspaceId,
          body.aggregateId,
          actor,
          expectedVersion,
          body.reason as string | undefined,
          idempotencyKey,
          ctx.requestId
        );
        break;

      default:
        return handleError(new Error(`Unknown command type: ${commandType}`), requestId);
    }

    // The command runtime already enqueues dispatched visits and work items.
    // Finish other local enqueues before the serverless request ends.
    if (!transactionalPushCommands.has(commandType)) {
      const outcome = await triggerPushForCommand({
        workspaceId, commandType, aggregateId: body.aggregateId,
        result: result as Record<string, unknown>, input: body,
      });
      if (outcome.errors.length) console.warn("[push] enqueue failed", commandType);
    }
    const response = successResponse(result, 200, ctx.requestId);
    if (newVisitEvent) {
      await starterMilestone(request, response, ctx, { event: "first_visit_scheduled", eventId: newVisitEvent });
    }
    return response;
  } catch (e) {
    return handleError(e, requestId);
  }
}
