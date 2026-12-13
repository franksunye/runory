import { NextRequest } from "next/server";
import {
  getRecord,
  InvalidInputError,
  getGovernedPaymentRecord,
  requireBusinessPermission,
  updateRecord,
  deleteRecord,
  restoreRecord,
  writeAuditEvent,
  now,
  isManagedField,
  getManagedFieldCommand,
  updateQuoteLine,
  removeQuoteLine,
  restoreQuoteLine,
  ERROR_CODES,
  type CommandActor,
  type QuoteLineWriteInput,
  type VisibilityScope,
  type GovernedPaymentObjectKey,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { successResponse, handleError, invalidInput, notFound, errorResponse, getOrCreateRequestId } from "@/lib/http";
import { enrichUserReferences, listUserReferenceFieldKeys } from "@/lib/identity";
import { enrichDemoTechnicianPortraits } from "@/lib/demo-technician-portraits";
import { quoteLineParent, quotePartyLabels, withCommercialWrite } from "@/lib/quote-record-policy";
import { voiceIntakeWriteRestriction } from "@/lib/voice-intake-write-policy";

export const dynamic = "force-dynamic";

const COMMAND_ONLY_OBJECTS = new Set([
  "invoice",
  "invoice_line",
  "invoice_payment_allocation",
  "payment_request",
  "payment",
  "refund",
  "payment_provider_account",
  "payment_provider_reference",
]);

function visibilityScopeFor(ctx: { principal: { userId: string } | null; workspaceRole: string | null; organizationRole: string | null }): VisibilityScope | undefined {
  return ctx.principal
    ? { userId: ctx.principal.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole }
    : undefined;
}

function quoteLineInput(data: Record<string, unknown>): QuoteLineWriteInput {
  return {
    product_service_id: data.product_service_id as string | null | undefined,
    description: data.description as string | undefined,
    quantity: data.quantity as number | undefined,
    unit: data.unit as string | null | undefined,
    unit_price: data.unit_price as number | undefined,
    discount_amount: data.discount_amount as number | null | undefined,
    tax_amount: data.tax_amount as number | null | undefined,
    sort_order: data.sort_order as number | undefined,
    line_total: data.line_total as number | null | undefined,
  };
}

function commandActorFor(ctx: { principal: { userId: string; authMethod: string } | null }): CommandActor {
  return {
    id: ctx.principal?.userId ?? "unknown",
    type: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; objectKey: string; recordId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, objectKey, recordId } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id);
    if (objectKey.startsWith("invoice")) {
      await requireBusinessPermission(ctx, "invoice.read");
    } else if (COMMAND_ONLY_OBJECTS.has(objectKey)) {
      await requireBusinessPermission(ctx, "payment.view");
    }
    const url = new URL(request.url);
    const includeDeleted = url.searchParams.get("includeDeleted") === "true";
    if (COMMAND_ONLY_OBJECTS.has(objectKey) && !objectKey.startsWith("invoice")) {
      const record = await getGovernedPaymentRecord(
        workspaceId,
        objectKey as GovernedPaymentObjectKey,
        recordId,
        { includeDeleted },
      );
      if (!record) return notFound(`Record ${recordId} not found`, ctx.requestId);
      return successResponse(record, 200, ctx.requestId);
    }
    const record = await getRecord(workspaceId, objectKey, recordId, {
      includeDeleted,
      visibilityScope: visibilityScopeFor(ctx),
    });
    if (!record) {
      return notFound(`Record ${recordId} not found`, ctx.requestId);
    }
    if (objectKey === "quote") {
      try {
        Object.assign(record, await quotePartyLabels(ctx, workspaceId, record));
      } catch (error) {
        // Historical quotes remain readable after a related customer is removed.
        if (!(error instanceof InvalidInputError)) throw error;
      }
    }
    const userFieldKeys = await listUserReferenceFieldKeys(workspaceId, objectKey);
    const [enrichedRecord] = await enrichUserReferences([record], userFieldKeys);
    const [presentedRecord] = await enrichDemoTechnicianPortraits(workspaceId, objectKey, [enrichedRecord]);
    return successResponse(presentedRecord, 200, ctx.requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; objectKey: string; recordId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, objectKey, recordId } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "member");
    const voiceRestriction = voiceIntakeWriteRestriction(objectKey);
    if (voiceRestriction) {
      return errorResponse(ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND, voiceRestriction, 409, ctx.requestId);
    }
    if (COMMAND_ONLY_OBJECTS.has(objectKey)) {
      return errorResponse(
        ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND,
        `'${objectKey}' is a governed financial object and can only be changed through named financial commands.`,
        409,
        ctx.requestId,
      );
    }
    const data = await request.json() as Record<string, unknown>;
    if (!data || typeof data !== "object" || Array.isArray(data)) return invalidInput("Record data must be an object", ctx.requestId);

    // ── Guard: managed lifecycle fields require a named command (v0.5.1 P0) ──
    // Generic record CRUD MUST NOT directly change managed lifecycle fields such
    // as status / stage / revision_number / snapshot_hash. Those can only be
    // mutated via the command directory. UI / API / automation / MCP / future
    // Agents all share that single entry point.
    const managedViolations: { field: string; command: string }[] = [];
    for (const field of Object.keys(data)) {
      if (isManagedField(objectKey, field)) {
        managedViolations.push({
          field,
          command: getManagedFieldCommand(objectKey, field) ?? "(see command directory)",
        });
      }
    }
    if (managedViolations.length > 0) {
      const message = managedViolations
        .map(
          (v) =>
            `Field '${v.field}' on '${objectKey}' is managed by command(s): ${v.command}. Use the command API instead of generic update.`
        )
        .join(" ");
      return errorResponse(
        ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND,
        message,
        409,
        ctx.requestId
      );
    }

    const before = await getRecord(workspaceId, objectKey, recordId, { visibilityScope: visibilityScopeFor(ctx) });
    if (!before) return notFound(`Record ${recordId} not found`, ctx.requestId);

    if (objectKey === "quote_line") {
      const quoteId = before.quote_id;
      if (typeof quoteId !== "string" || !quoteId) {
        return invalidInput(`Quote Line ${recordId} has no quote_id`, ctx.requestId);
      }
      if (data.quote_id !== undefined && data.quote_id !== quoteId) {
        return invalidInput("Moving a Quote Line between Quotes is not supported; remove and add it atomically instead.", ctx.requestId);
      }
      const quote = await quoteLineParent(ctx, workspaceId, quoteId, "quote_line.update");
      if (!quote) return notFound(`Quote ${quoteId} not found`, ctx.requestId);
      if (typeof quote.aggregate_version !== "number") {
        return invalidInput(`Quote ${quoteId} has no aggregate_version`, ctx.requestId);
      }
      const result = await updateQuoteLine(
        workspaceId,
        quoteId,
        recordId,
        commandActorFor(ctx),
        quote.aggregate_version,
        quoteLineInput(data),
        request.headers.get("idempotency-key") ?? requestId,
      );
      return successResponse(result.aggregate.line, 200, ctx.requestId);
    }

    const record = await withCommercialWrite(ctx, workspaceId, objectKey, recordId, before, data,
      () => updateRecord(workspaceId, objectKey, recordId, data));
    if (!record) {
      return notFound(`Record ${recordId} not found`, ctx.requestId);
    }

    writeAuditEvent({
      workspaceId,
      actorType: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
      actorId: ctx.principal?.userId ?? "unknown",
      action: "record.update",
      entityType: objectKey,
      entityId: recordId,
      before: before ?? null,
      after: record,
      requestId: ctx.requestId,
    }).catch((err) => {
      console.error("[audit] Failed to write audit event:", err);
    });
    return successResponse(record, 200, ctx.requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; objectKey: string; recordId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, objectKey, recordId } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "member");
    const voiceRestriction = voiceIntakeWriteRestriction(objectKey);
    if (voiceRestriction) {
      return errorResponse(ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND, voiceRestriction, 409, ctx.requestId);
    }
    if (COMMAND_ONLY_OBJECTS.has(objectKey)) {
      return errorResponse(
        ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND,
        `'${objectKey}' is a governed financial object and cannot be deleted through generic record APIs.`,
        409,
        ctx.requestId,
      );
    }
    const url = new URL(request.url);
    const hard = url.searchParams.get("hard") === "true";
    const before = await getRecord(workspaceId, objectKey, recordId, {
      includeDeleted: true,
      visibilityScope: visibilityScopeFor(ctx),
    });
    if (!before) return notFound(`Record ${recordId} not found`, ctx.requestId);

    if (objectKey === "quote_line") {
      const quoteId = before.quote_id;
      if (typeof quoteId !== "string" || !quoteId) {
        return invalidInput(`Quote Line ${recordId} has no quote_id`, ctx.requestId);
      }
      const quote = await quoteLineParent(ctx, workspaceId, quoteId, "quote_line.delete");
      if (!quote) return notFound(`Quote ${quoteId} not found`, ctx.requestId);
      if (typeof quote.aggregate_version !== "number") {
        return invalidInput(`Quote ${quoteId} has no aggregate_version`, ctx.requestId);
      }
      await removeQuoteLine(
        workspaceId,
        quoteId,
        recordId,
        commandActorFor(ctx),
        quote.aggregate_version,
        { hard },
        request.headers.get("idempotency-key") ?? requestId,
      );
      return successResponse({ deleted: true, hard }, 200, ctx.requestId);
    }

    const deleted = await withCommercialWrite(ctx, workspaceId, objectKey, recordId, before, undefined,
      () => deleteRecord(workspaceId, objectKey, recordId, { hard, deletedBy: ctx.principal?.userId ?? "unknown" }));
    if (!deleted) {
      return notFound(`Record ${recordId} not found`, ctx.requestId);
    }

    writeAuditEvent({
      workspaceId,
      actorType: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
      actorId: ctx.principal?.userId ?? "unknown",
      action: "record.delete",
      entityType: objectKey,
      entityId: recordId,
      before: before ?? null,
      after: { hard, softDeleted: !hard },
      requestId: ctx.requestId,
    }).catch((err) => {
      console.error("[audit] Failed to write audit event:", err);
    });
    return successResponse({ deleted: true, hard }, 200, ctx.requestId);
  } catch (e) {
    return handleError(e, requestId);
  }
}

// ── Restore a soft-deleted record, or publish/unpublish public content (v0.3.6) ──
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; objectKey: string; recordId: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id, objectKey, recordId } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "member");
    const voiceRestriction = voiceIntakeWriteRestriction(objectKey);
    if (voiceRestriction) {
      return errorResponse(ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND, voiceRestriction, 409, ctx.requestId);
    }
    if (COMMAND_ONLY_OBJECTS.has(objectKey)) {
      return errorResponse(
        ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND,
        `'${objectKey}' is a governed financial object and can only be changed through Payment commands.`,
        409,
        ctx.requestId,
      );
    }
    const body = await request.json().catch(() => ({})) as { action?: string };

    // ── Restore action ──
    if (body.action === "restore") {
      const before = await getRecord(workspaceId, objectKey, recordId, {
        includeDeleted: true,
        visibilityScope: visibilityScopeFor(ctx),
      });
      if (!before) return notFound(`Record ${recordId} not found`, ctx.requestId);

      if (objectKey === "quote_line") {
        const quoteId = before.quote_id;
        if (typeof quoteId !== "string" || !quoteId) {
          return invalidInput(`Quote Line ${recordId} has no quote_id`, ctx.requestId);
        }
        const quote = await quoteLineParent(ctx, workspaceId, quoteId, "quote_line.create");
        if (!quote) return notFound(`Quote ${quoteId} not found`, ctx.requestId);
        if (typeof quote.aggregate_version !== "number") {
          return invalidInput(`Quote ${quoteId} has no aggregate_version`, ctx.requestId);
        }
        await restoreQuoteLine(
          workspaceId,
          quoteId,
          recordId,
          commandActorFor(ctx),
          quote.aggregate_version,
          request.headers.get("idempotency-key") ?? requestId,
        );
        return successResponse({ restored: true }, 200, ctx.requestId);
      }

      const restored = await withCommercialWrite(ctx, workspaceId, objectKey, recordId, before, undefined,
        () => restoreRecord(workspaceId, objectKey, recordId));
      if (!restored) {
        return notFound(`Record ${recordId} not found or not deleted`, ctx.requestId);
      }
      writeAuditEvent({
        workspaceId,
        actorType: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
        actorId: ctx.principal?.userId ?? "unknown",
        action: "record.update",
        entityType: objectKey,
        entityId: recordId,
        before,
        after: { restored: true },
        requestId: ctx.requestId,
      }).catch((err) => {
        console.error("[audit] Failed to write audit event:", err);
      });
      return successResponse({ restored: true }, 200, ctx.requestId);
    }

    // ── Publish action (v0.3.6: public content unpublish) ──
    if (body.action === "publish") {
      // Guard: if `status` is a managed field for this object, the publish
      // action cannot directly write it — the caller must use the command API.
      if (isManagedField(objectKey, "status")) {
        const cmd = getManagedFieldCommand(objectKey, "status") ?? "(see command directory)";
        return errorResponse(
          ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND,
          `Field 'status' on '${objectKey}' is managed by command(s): ${cmd}. Use the command API instead of publish action.`,
          409,
          ctx.requestId
        );
      }
      const before = await getRecord(workspaceId, objectKey, recordId, { visibilityScope: visibilityScopeFor(ctx) });
      if (!before) return notFound(`Record ${recordId} not found`, ctx.requestId);
      const updateData: Record<string, unknown> = { status: "published" };
      // Auto-set published_at if the object has a published_at field and it's empty
      if (before.published_at === null || before.published_at === undefined || before.published_at === "") {
        updateData.published_at = now();
      }
      const record = await updateRecord(workspaceId, objectKey, recordId, updateData);
      writeAuditEvent({
        workspaceId,
        actorType: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
        actorId: ctx.principal?.userId ?? "unknown",
        action: "record.update",
        entityType: objectKey,
        entityId: recordId,
        before,
        after: record ?? null,
        requestId: ctx.requestId,
      }).catch((err) => {
        console.error("[audit] Failed to write audit event:", err);
      });
      return successResponse({ published: true, record }, 200, ctx.requestId);
    }

    // ── Unpublish action (v0.3.6: public content unpublish) ──
    if (body.action === "unpublish") {
      // Guard: same as publish — managed `status` field cannot be written directly.
      if (isManagedField(objectKey, "status")) {
        const cmd = getManagedFieldCommand(objectKey, "status") ?? "(see command directory)";
        return errorResponse(
          ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND,
          `Field 'status' on '${objectKey}' is managed by command(s): ${cmd}. Use the command API instead of unpublish action.`,
          409,
          ctx.requestId
        );
      }
      const before = await getRecord(workspaceId, objectKey, recordId, { visibilityScope: visibilityScopeFor(ctx) });
      if (!before) return notFound(`Record ${recordId} not found`, ctx.requestId);
      const record = await updateRecord(workspaceId, objectKey, recordId, { status: "unpublished" });
      writeAuditEvent({
        workspaceId,
        actorType: ctx.principal?.authMethod === "api_key" ? "api_key" : "user",
        actorId: ctx.principal?.userId ?? "unknown",
        action: "record.update",
        entityType: objectKey,
        entityId: recordId,
        before,
        after: record ?? null,
        requestId: ctx.requestId,
      }).catch((err) => {
        console.error("[audit] Failed to write audit event:", err);
      });
      return successResponse({ unpublished: true, record }, 200, ctx.requestId);
    }

    return successResponse(
      { error: "Unsupported PATCH action. Use { action: 'restore' | 'publish' | 'unpublish' }." },
      400,
      ctx.requestId
    );
  } catch (e) {
    return handleError(e, requestId);
  }
}
