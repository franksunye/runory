import { requireApiKeyScope } from "./api-keys";
import { writeAuditEvent } from "./audit-service";
import { canAccessWorkspace, requireWorkspaceAccess } from "./authorization";
import { AuthorizationError, ConflictError, InvalidInputError, NotFoundError, requirePrincipal, type RequestContext } from "./context";
import { TABLES, businessTable } from "./contracts";
import { execute, now, queryAll, queryOne, runWithDatabaseTransaction } from "./db";
import type { FormSchema } from "./forms";
import { checkSoftDeleteColumns, createRecord, getObject, getRecord } from "./metadata";
import { canCreateRecord, resolveRecordVisibility, type VisibilityScope } from "./visibility";

export type FieldHandoffAction =
  | { action: "prepare"; submissionId: string }
  | { action: "save" | "publish"; submissionId: string; expectedVersion: number; summary: string; resolution: string };

export interface FieldHandoffDraft {
  version: number;
  status: "draft" | "published";
  summary: string;
  resolution: string;
  preparedByType: "api_key" | "user";
  preparedByName: string | null;
  preparedByAvatarUrl: string | null;
  preparedAt: string;
  updatedAt: string;
  publishedAt: string | null;
  reportId: string | null;
}

export interface FieldHandoffSource {
  submissionId: string;
  visitId: string;
  visitTitle: string;
  revision: number;
  formName: string;
  submittedAt: string;
  submittedBy: string | null;
  submittedByAvatarUrl: string | null;
  workPerformed: string;
  result: string;
  resultFieldKey: "test_result" | "system_status_after_service" | null;
  photos: Array<{ id: string; name: string }>;
  draft: FieldHandoffDraft | null;
}

export interface FieldHandoffView {
  workOrder: {
    id: string;
    title: string;
    number: string | null;
    asset: { id: string; name: string } | null;
    customer: { id: string; name: string } | null;
    site: { id: string; name: string } | null;
  };
  canPrepare: boolean;
  canPublish: boolean;
  sources: FieldHandoffSource[];
}

interface SourceRow {
  submissionId: string;
  visitId: string;
  visitTitle: string | null;
  revision: number;
  formName: string;
  submittedAt: string;
  submittedBy: string | null;
  submittedByAvatarUrl: string | null;
  authorId: string | null;
  workItem: string | null;
  answers: string;
  schema: string;
  version: number | null;
  summary: string;
  resolution: string;
  preparedByType: "api_key" | "user";
  preparedByName: string | null;
  preparedByAvatarUrl: string | null;
  preparedAt: string;
  updatedAt: string;
  publishedAt: string | null;
  reportId: string | null;
}

function sourceFields(row: SourceRow) {
  const { blocks } = JSON.parse(row.schema) as FormSchema;
  const answers: Record<string, unknown> = JSON.parse(row.answers);
  const keys = new Set(blocks.filter(b => b.block_type === "field").map(b => b.field_key || b.id));
  const read = (...names: string[]) => {
    for (const name of names) {
      const value = answers[name];
      if (keys.has(name) && typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  };
  // Explicitly select reportable evidence fields. Signatures, internal checklists
  // and arbitrary text are never auto-copied into a customer-facing draft.
  const photoIds = new Set<string>();
  for (const block of blocks) {
    if (block.block_type !== "evidence") continue;
    const value = answers[block.id] as { attachments?: unknown } | null;
    if (Array.isArray(value?.attachments)) {
      for (const id of value.attachments) if (typeof id === "string") photoIds.add(id);
    }
  }
  const resultFieldKey = (["test_result", "system_status_after_service"] as const).find(key => read(key)) ?? null;
  return {
    workPerformed: read("work_performed", "technician_note", "field_note"),
    result: resultFieldKey ? read(resultFieldKey) : "", resultFieldKey,
    photoIds: [...photoIds],
  };
}

// Shared by the mobile visit receipt and the handoff. A supervisor can finish
// a field task on behalf of its assignee. In that case the durable completion
// event identifies the supervisor; workspace membership alone is insufficient.
export const FIELD_REPORT_ITEM_AUTHOR_SQL = `(
  (item.assignee_type='user' AND item.assignee_id=candidate.submitted_by)
  OR EXISTS (SELECT 1 FROM ${TABLES.domainEvents} completion
    WHERE completion.workspace_id=item.workspace_id AND completion.aggregate_type='work_item'
      AND completion.aggregate_id=item.id AND completion.event_type='work_item.completed'
      AND completion.actor_type='user' AND completion.actor_id=candidate.submitted_by)
)`;

async function readSources(workspaceId: string, workOrderId: string, scope: VisibilityScope) {
  const visibility = await resolveRecordVisibility(workspaceId, "service_visit", scope);
  if (!visibility.canRead) return [];
  const softDelete = await checkSoftDeleteColumns(businessTable("service_visit"));
  // The same set of scoped sources drives display AND each mutation. A corrected
  // or returned revision can no longer be approved, even from a stale open tab.
  const rows = await queryAll<SourceRow>(
    `SELECT candidate.id AS submissionId, t.id AS visitId, t.title AS visitTitle, candidate.revision_number AS revision,
            def.name AS formName, candidate.submitted_at AS submittedAt, u.display_name AS submittedBy,
            u.avatar_url AS submittedByAvatarUrl,
            candidate.submitted_by AS authorId, candidate.work_item_id AS workItem, candidate.answers_json AS answers,
            v.schema_json AS schema, d.version, d.summary, d.resolution, d.prepared_by_type AS preparedByType,
            d.prepared_by_name AS preparedByName, preparer.avatar_url AS preparedByAvatarUrl, d.prepared_at AS preparedAt,
            d.updated_at AS updatedAt, d.published_at AS publishedAt, d.report_id AS reportId
     FROM ${businessTable("service_visit")} t
     JOIN ${TABLES.formSubmissions} candidate ON candidate.workspace_id=t.workspace_id AND candidate.subject_type='service_visit' AND candidate.subject_id=t.id
     JOIN ${TABLES.formDefinitions} def ON def.workspace_id=candidate.workspace_id AND def.id=candidate.form_definition_id
     JOIN ${TABLES.formDefinitionVersions} v ON v.workspace_id=candidate.workspace_id AND v.id=candidate.form_version_id AND v.form_definition_id=def.id
     LEFT JOIN ${TABLES.formBindings} b ON b.workspace_id=candidate.workspace_id AND b.id=candidate.binding_id AND b.form_definition_id=def.id
     LEFT JOIN ${TABLES.users} u ON u.id=candidate.submitted_by
     LEFT JOIN ${TABLES.fieldReportDrafts} d ON d.workspace_id=candidate.workspace_id AND d.submission_id=candidate.id AND d.work_order_id=t.work_order_id AND d.visit_id=t.id
     LEFT JOIN ${TABLES.users} preparer ON d.prepared_by_type='user' AND preparer.id=d.prepared_by_id
     WHERE t.workspace_id=? AND t.work_order_id=? AND candidate.submitted_at IS NOT NULL
       ${softDelete.deletedAt ? "AND t.deleted_at IS NULL" : ""}
       ${visibility.rowFilterSql ? "AND (" + visibility.rowFilterSql + ")" : ""}
       AND (b.usage_type='service_deliverable' OR (def.form_key='service-deliverable-checklist' AND (candidate.binding_id IS NULL OR b.usage_type='workflow_step')))
       AND (d.report_id IS NOT NULL OR (candidate.status IN ('submitted','accepted')
         AND (NOT EXISTS (SELECT 1 FROM ${TABLES.visitExecutionRequirements} req WHERE req.workspace_id=t.workspace_id AND req.visit_id=t.id)
           OR EXISTS (
             SELECT 1 FROM ${TABLES.visitExecutionRequirements} req
             JOIN ${TABLES.workItems} item ON item.workspace_id=req.workspace_id AND item.step_id=req.id
               AND item.instance_id='visit_execution:' || req.visit_id AND item.subject_type='service_visit'
               AND item.subject_id=req.visit_id AND item.form_binding_id=req.binding_id
             WHERE req.workspace_id=t.workspace_id AND req.visit_id=t.id AND req.binding_id=candidate.binding_id
               AND req.form_definition_id=candidate.form_definition_id AND req.form_version_id=candidate.form_version_id
               AND item.id=candidate.work_item_id AND item.kind='human_task' AND item.status='completed'
               AND ${FIELD_REPORT_ITEM_AUTHOR_SQL}))
         AND NOT EXISTS (SELECT 1 FROM ${TABLES.formSubmissions} newer WHERE newer.workspace_id=candidate.workspace_id
           AND newer.supersedes_submission_id=candidate.id AND newer.status!='void'
           AND newer.subject_type=candidate.subject_type AND newer.subject_id=candidate.subject_id
           AND newer.binding_id IS candidate.binding_id AND newer.work_item_id IS candidate.work_item_id
           AND newer.form_definition_id=candidate.form_definition_id AND newer.form_version_id=candidate.form_version_id)))
     ORDER BY candidate.submitted_at DESC, candidate.revision_number DESC, candidate.id`,
    [workspaceId, workOrderId, ...visibility.rowFilterArgs]
  );

  const sources: FieldHandoffSource[] = [];
  for (const row of rows) {
    const { workPerformed, result, resultFieldKey, photoIds } = sourceFields(row);
    // Forms with no narrative can still be reviewed; they cannot generate a
    // report without an actual work note. Never invent missing test outcomes.
    const photos = photoIds.length ? await queryAll<{id: string; name: string}>(
      `SELECT id, file_name AS name FROM ${TABLES.attachments}
       WHERE workspace_id=? AND deleted_at IS NULL AND content_type LIKE 'image/%'
         AND id IN (SELECT value FROM json_each(?))
         AND (form_submission_id=? OR (form_submission_id IS NULL AND work_item_id=?)
           OR (form_submission_id IS NULL AND work_item_id IS NULL AND owner_type='form_submission' AND owner_id=?)
           OR (form_submission_id IS NULL AND work_item_id IS NULL AND owner_type='evidence_block' AND owner_id=id AND uploaded_by=?))
       ORDER BY created_at, id`,
      [workspaceId, JSON.stringify(photoIds), row.submissionId, row.workItem, row.submissionId, row.authorId]
    ) : [];
    sources.push({
      submissionId: row.submissionId, visitId: row.visitId, visitTitle: row.visitTitle || row.visitId,
      revision: row.revision, formName: row.formName, submittedAt: row.submittedAt,
      submittedBy: row.submittedBy, submittedByAvatarUrl: row.submittedByAvatarUrl, workPerformed, result, resultFieldKey, photos,
      draft: row.version == null ? null : {
        version: row.version, status: row.reportId ? "published" : "draft", summary: row.summary,
        resolution: row.resolution, preparedByType: row.preparedByType, preparedByName: row.preparedByName,
        preparedByAvatarUrl: row.preparedByAvatarUrl,
        preparedAt: row.preparedAt, updatedAt: row.updatedAt,
        publishedAt: row.publishedAt, reportId: row.reportId,
      },
    });
  }
  return sources;
}

export async function getFieldHandoff(ctx: RequestContext, workOrderId: string): Promise<FieldHandoffView> {
  requireWorkspaceAccess(ctx, "read");
  const workspaceId = ctx.workspaceId!;
  const principal = requirePrincipal(ctx);
  requireApiKeyScope(principal, "workspace:read", workspaceId);
  const scope: VisibilityScope = { userId: principal.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole };
  if (!await getObject(workspaceId, "work_order")) throw new NotFoundError("Work order unavailable.");
  const work = await getRecord(workspaceId, "work_order", workOrderId, { visibilityScope: scope });
  if (!work) throw new NotFoundError("Work order unavailable.");
  // Related context is independently permission-filtered. A readable work order
  // must not turn its linked customer or service site into an access bypass.
  async function linkedRecord(object: string, id: unknown) {
    if (typeof id !== "string" || !id || !await getObject(workspaceId, object)) return null;
    const record = await getRecord(workspaceId, object, id, { visibilityScope: scope });
    return record ? { id: String(record.id), name: String(record.name || "") } : null;
  }
  const [asset, customer, site] = await Promise.all([
    linkedRecord("asset", work.asset_id),
    linkedRecord("company", work.company_id),
    linkedRecord("service_site", work.service_site_id),
  ]);
  const number = typeof work.work_order_number === "string" && work.work_order_number.trim() ? work.work_order_number.trim() : null;
  const workOrder = {id: workOrderId, title: String(work.title || number || "Work order"), number, asset, customer, site};
  if (!await getObject(workspaceId, "service_report") || !await getObject(workspaceId, "service_visit")) {
    return {workOrder, canPrepare: false, canPublish: false, sources: []};
  }
  const reportRead = await resolveRecordVisibility(workspaceId, "service_report", scope);
  if (!reportRead.canRead) throw new AuthorizationError("Service reports are unavailable to this role.");
  const canPrepare = canAccessWorkspace(ctx, "write")
    && (principal.authMethod !== "api_key" || Boolean(principal.apiKeyScopes?.includes("records:write")))
    && await canCreateRecord(workspaceId, "service_report", scope);
  return {
    workOrder, canPrepare, canPublish: canPrepare && ctx.organizationRole === "owner" && principal.authMethod !== "api_key",
    sources: await readSources(workspaceId, workOrderId, scope),
  };
}

export async function actOnFieldHandoff(ctx: RequestContext, workOrderId: string, action: FieldHandoffAction): Promise<FieldHandoffView> {
  requireWorkspaceAccess(ctx, "write");
  const principal = requirePrincipal(ctx);
  const workspaceId = ctx.workspaceId!;
  requireApiKeyScope(principal, "records:write", workspaceId);
  if (!action || !["prepare", "save", "publish"].includes(action.action) ||
      typeof action.submissionId !== "string" || !action.submissionId) throw new InvalidInputError("Invalid report operation or source.");
  return runWithDatabaseTransaction(async () => {
    const view = await getFieldHandoff(ctx, workOrderId);
    if (!(action.action === "prepare" ? view.canPrepare : view.canPublish)) throw new AuthorizationError("This report action is not permitted.");
    const source = view.sources.find(s => s.submissionId === action.submissionId);
    if (!source) throw new ConflictError("Source unavailable or superseded. Reload the work order.");
    const current = source.draft;
    const ts = now();
    let reportId: string | null = null;
    if (action.action === "prepare") {
      if (current) return view;
      if (!source.workPerformed) throw new InvalidInputError("The field submission has no recorded work note.");
      const byKey = principal.authMethod === "api_key";
      if (byKey && !principal.apiKeyId) throw new AuthorizationError("An identified workspace credential is required.");
      const key = byKey ? await queryOne<{name: string}>(
        `SELECT name FROM ${TABLES.apiKeys} WHERE workspace_id=? AND id=? AND user_id=?`,
        [workspaceId, principal.apiKeyId, principal.userId]
      ) : null;
      await execute(
        `INSERT INTO ${TABLES.fieldReportDrafts}
          (workspace_id,work_order_id,visit_id,submission_id,version,summary,resolution,prepared_by_type,prepared_by_id,prepared_by_name,prepared_at,updated_at)
         VALUES (?,?,?,?,1,?,?,?,?,?,?,?)`,
        [workspaceId, workOrderId, source.visitId, source.submissionId, source.workPerformed, source.result,
          byKey ? "api_key" : "user", principal.apiKeyId ?? principal.userId, byKey ? key?.name ?? null : principal.displayName, ts, ts]
      );
    } else {
      if (!current) throw new ConflictError("Prepare a report before reviewing it.");
      if (!Number.isSafeInteger(action.expectedVersion) || action.expectedVersion < 1 ||
          typeof action.summary !== "string" || typeof action.resolution !== "string") throw new InvalidInputError("A version and report text are required.");
      const summary = action.summary.trim();
      const resolution = action.resolution.trim();
      if (!summary) throw new InvalidInputError("The report summary is required.");
      const identical = summary === current.summary && resolution === current.resolution;
      const replay = identical && action.expectedVersion + 1 === current.version;
      if (current.status === "published") {
        if (action.action === "publish" && identical && (replay || action.expectedVersion === current.version)) return view;
        throw new ConflictError("The report has already been published.");
      }
      // The first explicit human save records the reviewed text, even if it
      // matches the extracted source. Retries and later unchanged edits are no-ops.
      if (action.action === "save" && identical && (replay || (current.version > 1 && action.expectedVersion === current.version))) return view;
      if (current.version !== action.expectedVersion) throw new ConflictError("The report has changed. Reload before reviewing it again.");
      if (action.action === "publish") {
        const record = await createRecord(workspaceId, "service_report", {
          work_order_id: workOrderId, service_visit_id: source.visitId, summary, resolution: resolution || null,
          completed_at: ts, created_by: principal.userId,
        });
        reportId = record.id;
      }
      const updated = await queryOne<{ version: number }>(
        `UPDATE ${TABLES.fieldReportDrafts} SET version=version+1, summary=?, resolution=?, updated_at=?, published_at=?, report_id=?
          WHERE workspace_id=? AND work_order_id=? AND visit_id=? AND submission_id=? AND version=? AND report_id IS NULL RETURNING version`,
        [summary, resolution, ts, reportId ? ts : null, reportId, workspaceId, workOrderId, source.visitId, source.submissionId, current.version]
      );
      if (!updated) throw new ConflictError("The report has changed. Reload before reviewing it again.");
    }
    await writeAuditEvent({
      workspaceId, actorType: principal.authMethod === "api_key" ? "api_key" : "user",
      actorId: principal.apiKeyId || principal.userId, action: `field_report.${action.action}`,
      entityType: "work_order", entityId: workOrderId, requestId: ctx.requestId,
      before: current ? {reportVersion: current.version, status: current.status, summary: current.summary, resolution: current.resolution} : null,
      after: { summary: action.action === "prepare" ? source.workPerformed : action.summary.trim(),
        resolution: action.action === "prepare" ? source.result : action.resolution.trim(),
        visitId: source.visitId, submissionId: source.submissionId, sourceRevision: source.revision,
        assetId: view.workOrder.asset?.id ?? null, reportVersion: (current?.version ?? 0) + 1, reportId },
    });
    return getFieldHandoff(ctx, workOrderId);
  });
}
