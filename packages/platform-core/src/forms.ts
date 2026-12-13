// ── Forms 2.0 Runtime (v0.5) ──
//
// Per v0.5 Commercial FSM Technical Specification §5.6:
// Form definitions are versioned and immutable once published.
// Submissions are immutable and revisioned (returned submissions spawn a new
// draft revision linked via supersedes_submission_id).
// Checklist, evidence, and signature are first-class form blocks — not separate
// runtime modules. Service reports are projected from accepted form submissions
// when a binding's usage_type is 'service_deliverable'.

import {
  genId,
  now,
  queryOne,
  queryAll,
  execute,
  batch,
  type BatchStatement,
} from "./db";
import { resolveRecordVisibility, type VisibilityScope } from "./visibility";
import { TABLES, businessTable } from "./contracts";
import { visitEvidenceGuards } from "./visit-evidence";
import { AuthorizationError, BusinessError, NotFoundError, InvalidInputError } from "./context";
import { ERROR_CODES } from "./errors";
import {
  executeCommand,
  type CommandActor,
  type CommandHandlerResult,
  type CommandResult,
} from "./command-runtime";

// ── Types ──

export interface FormBlock {
  block_type: "header" | "field" | "checklist" | "evidence" | "signature";
  id: string;
  label?: string;
  // For field blocks:
  field_key?: string;
  field_type?: "text" | "number" | "date" | "select" | "boolean";
  required?: boolean;
  options?: string[];
  // For checklist blocks:
  items?: Array<{
    id: string;
    label: string;
    required: boolean;
    pass_fail_na?: boolean;
    note_required_on_fail?: boolean;
  }>;
  // For evidence blocks:
  required_count?: number;
  accepted_types?: string[];
  // For signature blocks:
  acknowledgment_text?: string;
}

export interface FormSchema {
  blocks: FormBlock[];
}

export interface FormDefinitionInput {
  formKey: string;
  name: string;
  schema: FormSchema;
  layout?: Record<string, unknown>;
}

// ── Row Types ──

interface FormDefinitionRow {
  id: string;
  workspace_id: string;
  form_key: string;
  name: string;
  status: string;
  active_version_id: string | null;
  created_at: string;
  updated_at: string;
}

interface FormDefinitionVersionRow {
  id: string;
  workspace_id: string;
  form_definition_id: string;
  version_number: number;
  schema_json: string;
  layout_json: string | null;
  published_by: string | null;
  published_at: string;
}

interface FormBindingRow {
  id: string;
  workspace_id: string;
  form_definition_id: string;
  usage_type: string;
  usage_key: string | null;
  label_override: string | null;
  timing_json: string | null;
  requirement_policy: string;
  target_mapping_json: string | null;
  active: number;
  created_at: string;
  updated_at: string;
}

export type PostSubmissionPolicy =
  | "editable_after_submission"
  | "reason_required"
  | "approval_required";

export const DEFAULT_POST_SUBMISSION_POLICY: PostSubmissionPolicy = "reason_required";

function parsePostSubmissionPolicy(timingJson: string | null): PostSubmissionPolicy {
  if (!timingJson) return DEFAULT_POST_SUBMISSION_POLICY;
  try {
    const timing = JSON.parse(timingJson) as { postSubmissionPolicy?: unknown };
    if (
      timing.postSubmissionPolicy === "editable_after_submission"
      || timing.postSubmissionPolicy === "reason_required"
      || timing.postSubmissionPolicy === "approval_required"
    ) {
      return timing.postSubmissionPolicy;
    }
  } catch {
    // Invalid legacy timing metadata falls back to the safe commercial default.
  }
  return DEFAULT_POST_SUBMISSION_POLICY;
}

async function assertSubmissionIsLatest(
  workspaceId: string,
  submissionId: string
): Promise<void> {
  const newer = await queryOne<{ id: string; revision_number: number }>(
    `SELECT id, revision_number FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND supersedes_submission_id = ? AND status != 'void'
     ORDER BY revision_number DESC LIMIT 1`,
    [workspaceId, submissionId]
  );
  if (newer) {
    throw new BusinessError(
      ERROR_CODES.INVALID_TRANSITION,
      `Submission has a newer revision (${newer.revision_number}); only the current revision can be changed or reviewed`,
      409
    );
  }
}

interface FormSubmissionRow {
  id: string;
  workspace_id: string;
  form_definition_id: string;
  form_version_id: string;
  binding_id: string | null;
  subject_type: string | null;
  subject_id: string | null;
  work_item_id: string | null;
  revision_number: number;
  status: string;
  answers_json: string;
  submitted_by: string | null;
  submitted_at: string | null;
  accepted_by: string | null;
  accepted_at: string | null;
  return_reason: string | null;
  supersedes_submission_id: string | null;
  created_at: string;
  updated_at: string;
}

// ── Validation Helper ──

/**
 * Validate answers against a form schema.
 *
 * Answer conventions:
 *  - Field blocks:   answers[field_key] holds the typed value.
 *  - Checklist blocks: answers[block.id] = { [itemId]: result | { result, notes } }.
 *    Legacy scalar results remain valid for their pinned schema; a configured
 *    failed-item note requires the structured answer with nonblank notes.
 *  - Evidence blocks: answers[block.id] = { attachments: string[] }.
 *  - Signature blocks: answers[block.id] = { acknowledged: boolean, signedBy?: string }.
 *
 * Throws BusinessError with REQUIRED_INPUT_MISSING when a required block is
 * not satisfied.
 */
export function validateAnswers(
  schema: FormSchema,
  answers: Record<string, unknown>
): void {
  const missing: string[] = [];

  for (const block of schema.blocks) {
    switch (block.block_type) {
      case "field": {
        if (block.required) {
          const key = block.field_key ?? block.id;
          const value = answers[key];
          if (value === undefined || value === null || value === "") {
            missing.push(`field '${key}'${block.label ? ` (${block.label})` : ""}`);
          }
        }
        break;
      }

      case "checklist": {
        const blockAnswers = answers[block.id] as
          | Record<string, unknown>
          | undefined;
        for (const item of block.items ?? []) {
          // Published legacy versions use scalar results. New versions may
          // retain an item's note beside its result (including draft nulls).
          const answer = blockAnswers?.[item.id];
          const structured = answer !== null && typeof answer === "object"
            ? answer as { result?: unknown; notes?: unknown } : undefined;
          const result = structured ? structured.result : answer;
          if (item.required) {
            const validResults = item.pass_fail_na
              ? ["pass", "fail", "na"]
              : ["pass", "fail"];
            if (typeof result !== "string" || !validResults.includes(result)) {
              missing.push(
                `checklist item '${item.id}'${item.label ? ` (${item.label})` : ""}`
              );
            }
          }
          if (item.note_required_on_fail && result === "fail"
            && (typeof structured?.notes !== "string" || !structured.notes.trim())) {
            missing.push(`checklist item '${item.id}' requires a note for a failed result`);
          }
        }
        break;
      }

      case "evidence": {
        if (block.required) {
          const required = block.required_count ?? 1;
          const evidenceAnswers = answers[block.id] as
            | { attachments?: unknown[] }
            | undefined;
          const attachments = evidenceAnswers?.attachments ?? [];
          const distinctIds = new Set(Array.isArray(attachments)
            ? attachments.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
            : []);
          if (distinctIds.size < required) {
            missing.push(
              `evidence block '${block.id}'${block.label ? ` (${block.label})` : ""} (requires ${required} distinct attachment(s))`
            );
          }
        }
        break;
      }

      case "signature": {
        if (block.required) {
          const sigAnswers = answers[block.id] as
            | { acknowledged?: unknown; signedBy?: unknown }
            | undefined;
          if (!sigAnswers || sigAnswers.acknowledged !== true) {
            missing.push(
              `signature block '${block.id}'${block.label ? ` (${block.label})` : ""}`
            );
          } else if (typeof sigAnswers.signedBy !== "string" || sigAnswers.signedBy.trim() === "") {
            // Per v0.5.1 Spec §5.5: a drawn or typed acknowledgment records
            // signer label. Server-side validation ensures it is present.
            missing.push(
              `signature block '${block.id}'${block.label ? ` (${block.label})` : ""} (requires signer label)`
            );
          }
        }
        break;
      }

      case "header":
      default:
        // Header blocks carry no answerable data.
        break;
    }
  }

  if (missing.length > 0) {
    throw new BusinessError(
      ERROR_CODES.REQUIRED_INPUT_MISSING,
      `REQUIRED_INPUT_MISSING: The following required inputs are missing or invalid: ${missing.join(", ")}`,
      400
    );
  }
}

// ── publishFormDefinition ──

/**
 * Create or bump the version of a form definition.
 *
 * If no form_definition exists for the given form_key, a new one is created
 * with status='active'. A new immutable form_definition_version is always
 * inserted with an incremented version_number, and the definition's
 * active_version_id is updated to point at it.
 */
export async function publishFormDefinition(
  workspaceId: string,
  input: FormDefinitionInput,
  publishedBy: string
): Promise<{ definitionId: string; versionId: string; versionNumber: number }> {
  if (!input.formKey) {
    throw new InvalidInputError("formKey is required");
  }
  if (!input.name) {
    throw new InvalidInputError("name is required");
  }
  if (!input.schema || !Array.isArray(input.schema.blocks)) {
    throw new InvalidInputError("schema.blocks must be an array");
  }

  const ts = now();

  // Find or create the definition record
  const existing = await queryOne<Pick<FormDefinitionRow, "id" | "active_version_id">>(
    `SELECT id, active_version_id FROM ${TABLES.formDefinitions}
     WHERE workspace_id = ? AND form_key = ?`,
    [workspaceId, input.formKey]
  );

  let definitionId: string;
  let versionNumber: number;

  if (!existing) {
    definitionId = genId("fdef");
    versionNumber = 1;
    await execute(
      `INSERT INTO ${TABLES.formDefinitions}
       (id, workspace_id, form_key, name, status, active_version_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', NULL, ?, ?)`,
      [definitionId, workspaceId, input.formKey, input.name, ts, ts]
    );
  } else {
    definitionId = existing.id;
    const lastVer = await queryOne<{ version_number: number }>(
      `SELECT MAX(version_number) as version_number FROM ${TABLES.formDefinitionVersions}
       WHERE form_definition_id = ?`,
      [definitionId]
    );
    versionNumber = (lastVer?.version_number ?? 0) + 1;
  }

  // Create the immutable version
  const versionId = genId("fver");
  const schemaJson = JSON.stringify(input.schema);
  const layoutJson = input.layout ? JSON.stringify(input.layout) : null;

  await batch([
    {
      sql: `INSERT INTO ${TABLES.formDefinitionVersions}
            (id, workspace_id, form_definition_id, version_number, schema_json,
             layout_json, published_by, published_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        versionId,
        workspaceId,
        definitionId,
        versionNumber,
        schemaJson,
        layoutJson,
        publishedBy,
        ts,
      ],
    },
    {
      sql: `UPDATE ${TABLES.formDefinitions}
          SET active_version_id = ?, status = 'active', updated_at = ?
          WHERE id = ?`,
      args: [versionId, ts, definitionId],
    },
  ]);

  return { definitionId, versionId, versionNumber };
}

// ── createFormBinding ──

/**
 * Bind a form definition to a usage context (e.g. a workflow step, a record
 * action, a service deliverable, or a marketing capture point).
 */
export async function createFormBinding(
  workspaceId: string,
  formDefinitionId: string,
  params: {
    usageType: string;
    usageKey?: string;
    labelOverride?: string;
    timing?: Record<string, unknown>;
    requirementPolicy?: "optional" | "required";
    targetMapping?: Record<string, unknown>;
  }
): Promise<{ bindingId: string }> {
  if (!params.usageType) {
    throw new InvalidInputError("usageType is required");
  }

  // Verify the form definition exists
  const def = await queryOne<Pick<FormDefinitionRow, "id">>(
    `SELECT id FROM ${TABLES.formDefinitions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, formDefinitionId]
  );
  if (!def) {
    throw new NotFoundError(`Form definition not found: ${formDefinitionId}`);
  }

  // Re-saving the same usage policy must not multiply a Visit's required
  // deliverables. Multiple different forms may intentionally share a usage
  // context, so idempotency is scoped to definition + type + key.
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM ${TABLES.formBindings}
     WHERE workspace_id = ? AND form_definition_id = ?
       AND usage_type = ?
       AND ((usage_key IS NULL AND ? IS NULL) OR usage_key = ?)
       AND active = 1
     ORDER BY created_at DESC
     LIMIT 1`,
    [
      workspaceId,
      formDefinitionId,
      params.usageType,
      params.usageKey ?? null,
      params.usageKey ?? null,
    ]
  );
  if (existing) {
    // The binding identity is stable, but its business policy is editable.
    // Updating in place prevents duplicate Visit requirements while allowing
    // administrators to evolve requirement and post-submission behaviour.
    await execute(
      `UPDATE ${TABLES.formBindings}
       SET label_override = ?, timing_json = ?, requirement_policy = ?,
           target_mapping_json = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [
        params.labelOverride ?? null,
        params.timing ? JSON.stringify(params.timing) : null,
        params.requirementPolicy ?? "optional",
        params.targetMapping ? JSON.stringify(params.targetMapping) : null,
        now(),
        existing.id,
        workspaceId,
      ]
    );
    return { bindingId: existing.id };
  }

  const ts = now();
  const bindingId = genId("fbnd");

  await execute(
    `INSERT INTO ${TABLES.formBindings}
     (id, workspace_id, form_definition_id, usage_type, usage_key,
      label_override, timing_json, requirement_policy, target_mapping_json,
      active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      bindingId,
      workspaceId,
      formDefinitionId,
      params.usageType,
      params.usageKey ?? null,
      params.labelOverride ?? null,
      params.timing ? JSON.stringify(params.timing) : null,
      params.requirementPolicy ?? "optional",
      params.targetMapping ? JSON.stringify(params.targetMapping) : null,
      ts,
      ts,
    ]
  );

  return { bindingId };
}

// ── submitForm ──

/**
 * Create an immutable form submission.
 *
 * Validates answers against the form schema (required fields, checklist
 * items, evidence, signatures) before persisting. The submission is created
 * with status='submitted'. If supersedesSubmissionId is set, the revision
 * chain is continued (revision_number is incremented from the prior
 * submission).
 *
 * Per v0.5 Spec §11.4 ("lost audit event = 0"), the audit event is written
 * atomically with the business state change via executeCommand() — no
 * fire-and-forget audit writes.
 */

export interface SubmitFormParams {
  formDefinitionId: string;
  subjectType?: string;
  subjectId?: string;
  workItemId?: string;
  bindingId?: string;
  /** Immutable version selected by a governed requirement snapshot. */
  formVersionId?: string;
  answers: Record<string, unknown>;
  submittedBy: string;
  supersedesSubmissionId?: string;
  /** Promote an existing draft revision instead of inserting another row. */
  draftSubmissionId?: string;
}

export interface SubmitFormAggregate {
  submissionId: string;
  revisionNumber: number;
}

// Completed work items retain their historical assignee after dispatch changes.
// Check the current Visit allocation both on read and within the command batch.
async function visitWriteGuards(workspaceId: string, params: SaveFormDraftParams, pinned: string | null): Promise<BatchStatement[]> {
  if (!pinned) return [];
  // This policy is specific to revisions. Initial records also support supervised
  // entry. Older handoff tasks can have a pinned requirement but no dispatch row.
  const revision = await queryOne<{ dispatched: number; returned: number }>(
    `SELECT EXISTS (SELECT 1 FROM ${TABLES.visitExecutionItems} v
         WHERE v.workspace_id = f.workspace_id AND v.visit_id = f.subject_id) AS dispatched,
       (prior.status = 'returned') AS returned
     FROM ${TABLES.formSubmissions} f JOIN ${TABLES.formSubmissions} prior
       ON prior.workspace_id = f.workspace_id AND prior.id = f.supersedes_submission_id
     WHERE f.workspace_id = ? AND f.work_item_id = ? AND f.subject_id = ?
       AND f.binding_id = ? AND f.status = 'draft' ORDER BY f.revision_number DESC LIMIT 1`,
    [workspaceId, params.workItemId, params.subjectId, params.bindingId],
  );
  if (!revision) return [];
  if (!revision.dispatched && !revision.returned) {
    const legacy = `SELECT id FROM ${TABLES.workItems} WHERE workspace_id = ? AND id = ?
      AND instance_id = 'visit_execution:' || subject_id AND subject_id = ? AND form_binding_id = ?
      AND assignee_type = 'user' AND assignee_id = ? AND status != 'cancelled'`;
    const args = [workspaceId, params.workItemId, params.subjectId, params.bindingId, params.submittedBy];
    if (!await queryOne(legacy, args)) throw new AuthorizationError("Only the assigned technician can write this Visit record.");
    return [{ sql: `UPDATE ${TABLES.workItems} SET id = id WHERE id IN (${legacy})`, args, expectedRowsAffected: 1 }];
  }
  const sql = `SELECT i.id FROM ${TABLES.workItems} i
    JOIN ${TABLES.visitExecutionItems} v ON v.workspace_id = i.workspace_id AND v.visit_id = i.subject_id
    JOIN ${TABLES.visitExecutionRequirements} req ON req.workspace_id = i.workspace_id
      AND req.id = i.step_id AND req.visit_id = v.visit_id AND req.binding_id = i.form_binding_id
    JOIN ${TABLES.resources} r ON r.workspace_id = v.workspace_id AND r.id = v.resource_id AND r.active = 1
    JOIN ${TABLES.assignments} a ON a.workspace_id = v.workspace_id AND a.id = v.assignment_id
      AND a.resource_id = r.id AND a.subject_type = 'service_visit' AND a.subject_id = v.visit_id
    WHERE i.workspace_id = ? AND i.id = ? AND i.subject_type = 'service_visit' AND v.visit_id = ?
      AND i.instance_id = 'visit_execution:' || v.visit_id AND i.form_binding_id = ?
      AND req.form_version_id = ? AND req.form_definition_id = ?
      AND i.assignee_type = 'user' AND i.assignee_id = ? AND r.user_id = i.assignee_id
      AND i.status IN ('ready','active','completed') AND a.status IN ('assigned','accepted')
      AND (v.status IN ('ready','active') OR (v.status = 'completed' AND i.status = 'completed'))`;
  const args = [workspaceId, params.workItemId, params.subjectId, params.bindingId, pinned, params.formDefinitionId, params.submittedBy];
  if (!await queryOne(sql, args)) throw new AuthorizationError("Only the assigned technician can write this Visit record.");
  return [{ sql: `UPDATE ${TABLES.workItems} SET id = id WHERE id IN (${sql})`, args, expectedRowsAffected: 1 }];
}

async function dispatchedFormVersion(workspaceId: string, params: SaveFormDraftParams): Promise<string | null> {
  if (params.subjectType !== "service_visit" || !params.workItemId) return null;
  const item = await queryOne<{
    instance_id: string; subject_id: string; binding_id: string | null;
    form_definition_id: string | null; form_version_id: string | null;
  }>(
    `SELECT item.instance_id, item.subject_id, requirement.binding_id, requirement.form_definition_id, requirement.form_version_id
     FROM ${TABLES.workItems} item
     LEFT JOIN ${TABLES.visitExecutionRequirements} requirement
       ON requirement.workspace_id = item.workspace_id AND requirement.id = item.step_id
       AND requirement.visit_id = item.subject_id AND requirement.binding_id = item.form_binding_id
     WHERE item.workspace_id = ? AND item.id = ?`, [workspaceId, params.workItemId],
  );
  if (!item?.instance_id.startsWith("visit_execution:")) return null;
  if (!item.form_version_id || item.subject_id !== params.subjectId
    || item.binding_id !== params.bindingId || item.form_definition_id !== params.formDefinitionId) {
    throw new InvalidInputError("The form does not match the dispatched visit requirement.");
  }
  return item.form_version_id;
}

/**
 * Handler: does all reads/validation and returns batch statements + audit +
 * aggregate. The wrapper (submitForm) calls executeCommand() to persist these
 * atomically.
 */
export async function submitFormHandler(
  workspaceId: string,
  params: SubmitFormParams
): Promise<CommandHandlerResult<SubmitFormAggregate>> {
  if (!params.formDefinitionId) {
    throw new InvalidInputError("formDefinitionId is required");
  }
  if (!params.answers || typeof params.answers !== "object") {
    throw new InvalidInputError("answers is required");
  }

  // Fetch the form definition and the requested immutable version (or the
  // current active version for ordinary forms).
  const def = await queryOne<
    Pick<FormDefinitionRow, "id" | "active_version_id">
  >(
    `SELECT id, active_version_id FROM ${TABLES.formDefinitions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, params.formDefinitionId]
  );
  if (!def) {
    throw new NotFoundError(
      `Form definition not found: ${params.formDefinitionId}`
    );
  }
  if (!def.active_version_id) {
    throw new BusinessError(
      ERROR_CODES.INVALID_INPUT,
      `Form definition ${params.formDefinitionId} has no published version`,
      400
    );
  }

  const pinned = await dispatchedFormVersion(workspaceId, params);
  if (pinned && params.formVersionId && pinned !== params.formVersionId) {
    throw new InvalidInputError("The submitted version must match the dispatched visit requirement.");
  }
  const resolvedVersionId = pinned ?? params.formVersionId ?? def.active_version_id;
  const versionRow = await queryOne<
    Pick<FormDefinitionVersionRow, "id" | "schema_json">
  >(
    `SELECT id, schema_json FROM ${TABLES.formDefinitionVersions}
     WHERE id = ? AND workspace_id = ? AND form_definition_id = ?`,
    [resolvedVersionId, workspaceId, params.formDefinitionId]
  );
  if (!versionRow) {
    throw new NotFoundError(
      `Form definition version not found: ${resolvedVersionId}`
    );
  }

  let schema: FormSchema;
  try {
    schema = JSON.parse(versionRow.schema_json) as FormSchema;
  } catch {
    throw new BusinessError(
      ERROR_CODES.INTERNAL_ERROR,
      `Failed to parse form schema for version ${versionRow.id}`,
      500
    );
  }

  // Validate answers against schema
  validateAnswers(schema, params.answers);

  const ts = now();

  if (params.draftSubmissionId) {
    const draft = await queryOne<FormSubmissionRow>(
      `SELECT * FROM ${TABLES.formSubmissions}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, params.draftSubmissionId]
    );
    if (!draft) throw new NotFoundError(`Draft submission not found: ${params.draftSubmissionId}`);
    if (draft.status !== "draft") {
      throw new BusinessError(
        ERROR_CODES.INVALID_TRANSITION,
        `Cannot submit form revision in status '${draft.status}'; expected 'draft'`,
        409
      );
    }
    if (
      draft.form_definition_id !== params.formDefinitionId
      || (draft.form_version_id !== versionRow.id && !(pinned && !draft.supersedes_submission_id))
      || (pinned && (draft.work_item_id !== params.workItemId || draft.binding_id !== params.bindingId))
      || (draft.subject_type ?? null) !== (params.subjectType ?? null)
      || (draft.subject_id ?? null) !== (params.subjectId ?? null)
    ) {
      throw new InvalidInputError("Draft submission does not match this form and subject");
    }
    // A supervisor may open a revision but cannot delegate it by changing
    // the POST body. Recheck the stored task in the same transaction.
    const correction = draft.supersedes_submission_id && draft.subject_type === "service_visit"
      && draft.work_item_id && await queryOne(
        `SELECT id FROM ${TABLES.workItems} WHERE workspace_id = ? AND id = ? AND instance_id = 'visit_execution:' || subject_id`,
        [workspaceId, draft.work_item_id],
      );
    const guards = await visitWriteGuards(workspaceId, params, pinned);
    if (correction && (!pinned || !guards.length)) {
      throw new AuthorizationError("Only the assigned technician can submit this Visit correction.");
    }
    guards.push(...await visitEvidenceGuards(workspaceId, params, versionRow.id, draft, pinned ? schema : undefined));
    return {
      statements: [
        ...guards,
        {
          sql: `UPDATE ${TABLES.formSubmissions}
                SET status = 'submitted', answers_json = ?, submitted_by = ?, form_version_id = ?,
                    submitted_at = ?, updated_at = ?
                WHERE id = ? AND workspace_id = ? AND status = 'draft'`,
          args: [JSON.stringify(params.answers), params.submittedBy, versionRow.id, ts, ts, draft.id, workspaceId],
          expectedRowsAffected: 1,
        },
      ],
      events: [{
        aggregateType: "form_submission",
        aggregateId: draft.id,
        eventType: "form_submission.submitted",
        payload: { submissionId: draft.id, revisionNumber: draft.revision_number },
      }],
      audit: {
        action: "form_submission.submit",
        entityType: params.subjectType ?? "form_submission",
        entityId: draft.id,
        before: { status: "draft", revision_number: draft.revision_number },
        after: {
          status: "submitted",
          revision_number: draft.revision_number,
          supersedes_submission_id: draft.supersedes_submission_id,
        },
      },
      aggregate: { submissionId: draft.id, revisionNumber: draft.revision_number },
      newVersion: 1,
    };
  }

  const submissionId = genId("fsub");

  // Determine revision number (handle revision chain)
  let revisionNumber = 1;
  if (params.supersedesSubmissionId) {
    const prior = await queryOne<
      FormSubmissionRow
    >(
      `SELECT * FROM ${TABLES.formSubmissions}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, params.supersedesSubmissionId]
    );
    if (!prior) {
      throw new NotFoundError(
        `Prior submission not found: ${params.supersedesSubmissionId}`
      );
    }
    if (!["submitted", "accepted"].includes(prior.status)
      || prior.form_definition_id !== params.formDefinitionId
      || prior.subject_type !== (params.subjectType ?? null) || prior.subject_id !== (params.subjectId ?? null)
      || prior.work_item_id !== (params.workItemId ?? null) || prior.binding_id !== (params.bindingId ?? null)) {
      throw new InvalidInputError("A revision requires a matching submitted or accepted original.");
    }
    if (pinned) throw new InvalidInputError("Submit the dispatched revision using its draft.");
    await assertSubmissionIsLatest(workspaceId, params.supersedesSubmissionId);
    revisionNumber = prior.revision_number + 1;
  }

  if ((await visitWriteGuards(workspaceId, params, pinned)).length) {
    throw new InvalidInputError("Submit the dispatched revision using its draft.");
  }
  const statements: BatchStatement[] = [
    ...await visitEvidenceGuards(workspaceId, params, versionRow.id, null, pinned ? schema : undefined),
    {
      sql: params.supersedesSubmissionId
        ? `INSERT INTO ${TABLES.formSubmissions}
            (id, workspace_id, form_definition_id, form_version_id, binding_id,
             subject_type, subject_id, work_item_id, revision_number, status,
             answers_json, submitted_by, submitted_at, accepted_by, accepted_at,
             return_reason, supersedes_submission_id, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, NULL, NULL, NULL, ?, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM ${TABLES.formSubmissions}
             WHERE workspace_id = ? AND supersedes_submission_id = ? AND status != 'void'
           )`
        : `INSERT INTO ${TABLES.formSubmissions}
            (id, workspace_id, form_definition_id, form_version_id, binding_id,
             subject_type, subject_id, work_item_id, revision_number, status,
             answers_json, submitted_by, submitted_at, accepted_by, accepted_at,
             return_reason, supersedes_submission_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
      args: [
        submissionId,
        workspaceId,
        params.formDefinitionId,
        versionRow.id,
        params.bindingId ?? null,
        params.subjectType ?? null,
        params.subjectId ?? null,
        params.workItemId ?? null,
        revisionNumber,
        JSON.stringify(params.answers),
        params.submittedBy,
        ts,
        params.supersedesSubmissionId ?? null,
        ts,
        ts,
        ...(params.supersedesSubmissionId
          ? [workspaceId, params.supersedesSubmissionId]
          : []),
      ],
      expectedRowsAffected: params.supersedesSubmissionId ? 1 : undefined,
    },
  ];

  return {
    statements,
    events: [{
      aggregateType: "form_submission",
      aggregateId: submissionId,
      eventType: "form_submission.submitted",
      payload: { submissionId, revisionNumber },
    }],
    audit: {
      action: "form_submission.submit",
      entityType: params.subjectType ?? "form_submission",
      entityId: submissionId,
      before: null,
      after: {
        form_definition_id: params.formDefinitionId,
        form_version_id: versionRow.id,
        binding_id: params.bindingId ?? null,
        subject_type: params.subjectType ?? null,
        subject_id: params.subjectId ?? null,
        work_item_id: params.workItemId ?? null,
        revision_number: revisionNumber,
        supersedes_submission_id: params.supersedesSubmissionId ?? null,
      },
    },
    aggregate: { submissionId, revisionNumber },
    newVersion: 1,
  };
}

/**
 * Wrapper: builds a CommandEnvelope and calls executeCommand() so that the
 * submission INSERT, audit event, and command_execution record are committed
 * in a single atomic batch transaction.
 */
export async function submitForm(
  workspaceId: string,
  params: SubmitFormParams,
  commandId?: string,
  requestId?: string | null,
  actorOverride?: CommandActor,
): Promise<SubmitFormAggregate> {
  const result = await executeCommand<SubmitFormAggregate>(
    {
      commandId: commandId ?? genId("cmd"),
      workspaceId,
      commandType: "form_submission.submit",
      aggregateType: "form_submission",
      aggregateId: params.formDefinitionId,
      expectedVersion: null,
      actor: actorOverride ?? { type: "user", id: params.submittedBy },
      input: params as unknown as Record<string, unknown>,
      occurredAt: now(),
      requestId: requestId ?? null,
    },
    async () => submitFormHandler(workspaceId, params)
  );
  return result.aggregate;
}

// ── saveFormDraft ──

/**
 * form_submission.save_draft — create or update a draft form submission.
 *
 * If a draft submission already exists for the same form definition + subject +
 * submitter, its answers are updated in place (so the draft is reused rather
 * than duplicated). Otherwise a new submission is created with status='draft'.
 *
 * Drafts are NOT validated against the form schema — they may be incomplete.
 *
 * Per v0.5 Spec §11.4 ("lost audit event = 0"), the audit event is written
 * atomically with the business state change via executeCommand().
 */

export interface SaveFormDraftParams {
  formDefinitionId: string;
  subjectType?: string;
  subjectId?: string;
  workItemId?: string;
  bindingId?: string;
  answers: Record<string, unknown>;
  submittedBy: string;
}

export interface SaveFormDraftAggregate {
  submissionId: string;
}

/**
 * Handler: resolves whether to UPDATE an existing draft or INSERT a new one,
 * then returns the batch statement + audit + aggregate.
 */
export async function saveFormDraftHandler(
  workspaceId: string,
  params: SaveFormDraftParams
): Promise<CommandHandlerResult<SaveFormDraftAggregate>> {
  if (!params.formDefinitionId) {
    throw new InvalidInputError("formDefinitionId is required");
  }
  if (!params.answers || typeof params.answers !== "object") {
    throw new InvalidInputError("answers is required");
  }

  const ts = now();

  const pinned = await dispatchedFormVersion(workspaceId, params);
  // Visit corrections can be opened by a supervisor and completed by the
  // assigned technician. A correction takes precedence over any old initial draft.
  const existing = await queryOne<Pick<FormSubmissionRow, "id" | "answers_json" | "work_item_id" | "binding_id" | "form_version_id">>(
    `SELECT id, answers_json, work_item_id, binding_id, form_version_id FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND form_definition_id = ? AND status = 'draft'
       AND (submitted_by = ? OR (? IS NOT NULL AND supersedes_submission_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM ${TABLES.workItems} item WHERE item.workspace_id = ? AND item.id = ?
           AND item.assignee_type = 'user' AND item.assignee_id = ?)))
       AND subject_type IS ? AND subject_id IS ?
       AND (? IS NULL OR (work_item_id = ? AND binding_id = ?))
     ORDER BY revision_number DESC, created_at DESC LIMIT 1`,
    [workspaceId, params.formDefinitionId, params.submittedBy, pinned, workspaceId, params.workItemId ?? null, params.submittedBy, params.subjectType ?? null,
      params.subjectId ?? null, pinned, params.workItemId ?? null, params.bindingId ?? null],
  );

  const guards = await visitWriteGuards(workspaceId, params, pinned);
  if (existing) {
    guards.push(...await visitEvidenceGuards(workspaceId, params, pinned ?? existing.form_version_id, existing));
    // Update the existing draft's answers in place
    return {
      statements: [
        ...guards,
        {
          sql: `UPDATE ${TABLES.formSubmissions}
                SET answers_json = ?, updated_at = ?, form_version_id = COALESCE(?, form_version_id)
                WHERE id = ? AND workspace_id = ? AND status = 'draft'
                  AND answers_json = ?`,
          args: [
            JSON.stringify(params.answers),
            ts,
            pinned,
            existing.id,
            workspaceId,
            existing.answers_json,
          ],
          expectedRowsAffected: 1,
        },
      ],
      events: [{
        aggregateType: "form_submission",
        aggregateId: existing.id,
        eventType: "form_submission.draft_saved",
        payload: { submissionId: existing.id, updated: true },
      }],
      audit: {
        action: "form_submission.save_draft",
        entityType: "form_submission",
        entityId: existing.id,
        before: { status: "draft" },
        after: { status: "draft", updated: true },
      },
      aggregate: { submissionId: existing.id },
      newVersion: 1,
    };
  }

  // No existing draft — resolve the active form definition version
  const def = await queryOne<
    Pick<FormDefinitionRow, "id" | "active_version_id">
  >(
    `SELECT id, active_version_id FROM ${TABLES.formDefinitions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, params.formDefinitionId]
  );
  if (!def) {
    throw new NotFoundError(
      `Form definition not found: ${params.formDefinitionId}`
    );
  }
  if (!def.active_version_id) {
    throw new BusinessError(
      ERROR_CODES.INVALID_INPUT,
      `Form definition ${params.formDefinitionId} has no published version`,
      400
    );
  }

  // Create a new draft submission. submitted_at is NULL until the draft is
  // formally submitted via submitForm.
  const submissionId = genId("fsub");
  guards.push(...await visitEvidenceGuards(workspaceId, params, pinned ?? def.active_version_id, null));

  return {
    statements: [
      ...guards,
      {
        sql: `INSERT INTO ${TABLES.formSubmissions}
              (id, workspace_id, form_definition_id, form_version_id, binding_id,
               subject_type, subject_id, work_item_id, revision_number, status,
               answers_json, submitted_by, submitted_at, accepted_by, accepted_at,
               return_reason, supersedes_submission_id, created_at, updated_at)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, 1, 'draft', ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?
              WHERE NOT EXISTS (
                SELECT 1 FROM ${TABLES.formSubmissions}
                WHERE workspace_id = ? AND form_definition_id = ?
                  AND status = 'draft' AND submitted_by = ?
                  AND subject_type IS ? AND subject_id IS ?
                  AND supersedes_submission_id IS NULL
                  AND (? IS NULL OR (work_item_id = ? AND binding_id = ?))
              )`,
        args: [
          submissionId,
          workspaceId,
          params.formDefinitionId,
          pinned ?? def.active_version_id,
          params.bindingId ?? null,
          params.subjectType ?? null,
          params.subjectId ?? null,
          params.workItemId ?? null,
          JSON.stringify(params.answers),
          params.submittedBy,
          ts,
          ts,
          workspaceId,
          params.formDefinitionId,
          params.submittedBy,
          params.subjectType ?? null,
          params.subjectId ?? null,
          pinned, params.workItemId ?? null, params.bindingId ?? null,
        ],
        expectedRowsAffected: 1,
      },
    ],
    events: [{
      aggregateType: "form_submission",
      aggregateId: submissionId,
      eventType: "form_submission.draft_saved",
      payload: { submissionId, updated: false },
    }],
    audit: {
      action: "form_submission.save_draft",
      entityType: "form_submission",
      entityId: submissionId,
      before: null,
      after: {
        form_definition_id: params.formDefinitionId,
        status: "draft",
        revision_number: 1,
      },
    },
    aggregate: { submissionId },
    newVersion: 1,
  };
}

/**
 * Wrapper: builds a CommandEnvelope and calls executeCommand() so that the
 * draft INSERT/UPDATE, audit event, and command_execution record are committed
 * in a single atomic batch transaction.
 */
export async function saveFormDraft(
  workspaceId: string,
  params: SaveFormDraftParams,
  commandId?: string,
  requestId?: string | null,
  actorOverride?: CommandActor,
): Promise<SaveFormDraftAggregate> {
  const result = await executeCommand<SaveFormDraftAggregate>(
    {
      commandId: commandId ?? genId("cmd"),
      workspaceId,
      commandType: "form_submission.save_draft",
      aggregateType: "form_submission",
      aggregateId: params.formDefinitionId,
      expectedVersion: null,
      actor: actorOverride ?? { type: "user", id: params.submittedBy },
      input: params as unknown as Record<string, unknown>,
      occurredAt: now(),
      requestId: requestId ?? null,
    },
    async () => saveFormDraftHandler(workspaceId, params)
  );
  return result.aggregate;
}

// ── reviseFormSubmission ──

export interface ReviseFormSubmissionAggregate {
  draftSubmissionId: string;
  revisionNumber: number;
  policy: PostSubmissionPolicy;
  reused: boolean;
}

async function revisionAnswers(workspaceId: string, submission: FormSubmissionRow) {
  const submissionId = submission.id;
  let copiedAnswers: Record<string, unknown> = {};
  try {
    copiedAnswers = JSON.parse(submission.answers_json) as Record<string, unknown>;
  } catch {
    throw new BusinessError(
      ERROR_CODES.INTERNAL_ERROR,
      `Cannot revise submission ${submissionId}: stored answers are invalid`,
      500
    );
  }
  // A signature attests to one immutable answer set. A new revision may carry
  // forward ordinary answers and evidence, but it must be signed again.
  const version = await queryOne<Pick<FormDefinitionVersionRow, "schema_json">>(
    `SELECT schema_json FROM ${TABLES.formDefinitionVersions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, submission.form_version_id]
  );
  if (version) {
    try {
      const schema = JSON.parse(version.schema_json) as FormSchema;
      for (const block of schema.blocks) {
        if (block.block_type === "signature") delete copiedAnswers[block.id];
      }
    } catch {
      throw new BusinessError(
        ERROR_CODES.INTERNAL_ERROR,
        `Cannot revise submission ${submissionId}: form schema is invalid`,
        500
      );
    }
  } else {
    throw new NotFoundError(`Form definition version not found: ${submission.form_version_id}`);
  }
  return copiedAnswers;
}

/**
 * Start an auditable correction without overwriting the submitted record.
 * The previous answers and immutable form version are copied into a new draft
 * revision. Whether a reason or later approval is required is governed by the
 * binding's postSubmissionPolicy, allowing the capability to be reused by any
 * pack and business context.
 */
export async function reviseFormSubmissionHandler(
  workspaceId: string,
  submissionId: string,
  revisedBy: string,
  reason?: string | null
): Promise<CommandHandlerResult<ReviseFormSubmissionAggregate>> {
  const submission = await queryOne<FormSubmissionRow>(
    `SELECT * FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, submissionId]
  );
  if (!submission) throw new NotFoundError(`Form submission not found: ${submissionId}`);
  if (submission.status !== "submitted" && submission.status !== "accepted") {
    throw new BusinessError(
      ERROR_CODES.INVALID_TRANSITION,
      `Cannot revise submission in status '${submission.status}'; expected 'submitted' or 'accepted'`,
      409
    );
  }
  const binding = submission.binding_id
    ? await queryOne<Pick<FormBindingRow, "timing_json">>(
        `SELECT timing_json FROM ${TABLES.formBindings}
         WHERE workspace_id = ? AND id = ?`,
        [workspaceId, submission.binding_id]
      )
    : undefined;
  const policy = parsePostSubmissionPolicy(binding?.timing_json ?? null);
  const normalizedReason = reason?.trim() || null;
  if (policy === "reason_required" && !normalizedReason) {
    throw new InvalidInputError("A correction reason is required by this form's usage policy");
  }

  const existingDraft = await queryOne<Pick<FormSubmissionRow, "id" | "revision_number">>(
    `SELECT id, revision_number FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND supersedes_submission_id = ? AND status = 'draft'
     ORDER BY created_at DESC LIMIT 1`,
    [workspaceId, submissionId]
  );
  if (existingDraft) {
    return {
      statements: [],
      events: [{
        aggregateType: "form_submission",
        aggregateId: submissionId,
        eventType: "form_submission.revision_opened",
        payload: { submissionId, draftSubmissionId: existingDraft.id, reused: true },
      }],
      audit: {
        action: "form_submission.revise",
        entityType: "form_submission",
        entityId: submissionId,
        before: { status: submission.status, revision_number: submission.revision_number },
        after: { draft_submission_id: existingDraft.id, reused: true },
      },
      aggregate: {
        draftSubmissionId: existingDraft.id,
        revisionNumber: existingDraft.revision_number,
        policy,
        reused: true,
      },
      newVersion: 1,
    };
  }
  await assertSubmissionIsLatest(workspaceId, submissionId);

  const ts = now();
  const draftSubmissionId = genId("fsub");
  const revisionNumber = submission.revision_number + 1;
  const copiedAnswers = await revisionAnswers(workspaceId, submission);
  return {
    statements: [
      {
        sql: `INSERT INTO ${TABLES.formSubmissions}
              (id, workspace_id, form_definition_id, form_version_id, binding_id,
               subject_type, subject_id, work_item_id, revision_number, status,
               answers_json, submitted_by, submitted_at, accepted_by, accepted_at,
               return_reason, supersedes_submission_id, created_at, updated_at)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, NULL, NULL, NULL, ?, ?, ?, ?
              WHERE EXISTS (
                SELECT 1 FROM ${TABLES.formSubmissions}
                WHERE workspace_id = ? AND id = ? AND status IN ('submitted', 'accepted')
              )
                AND NOT EXISTS (
                  SELECT 1 FROM ${TABLES.formSubmissions}
                  WHERE workspace_id = ? AND supersedes_submission_id = ?
                    AND status != 'void'
                )`,
        args: [
          draftSubmissionId,
          workspaceId,
          submission.form_definition_id,
          submission.form_version_id,
          submission.binding_id,
          submission.subject_type,
          submission.subject_id,
          submission.work_item_id,
          revisionNumber,
          JSON.stringify(copiedAnswers),
          revisedBy,
          normalizedReason,
          submissionId,
          ts,
          ts,
          workspaceId,
          submissionId,
          workspaceId,
          submissionId,
        ],
        expectedRowsAffected: 1,
      },
    ],
    events: [{
      aggregateType: "form_submission",
      aggregateId: submissionId,
      eventType: "form_submission.revision_opened",
      payload: { submissionId, draftSubmissionId, revisionNumber, reused: false },
    }],
    audit: {
      action: "form_submission.revise",
      entityType: submission.subject_type ?? "form_submission",
      entityId: submission.subject_id ?? submissionId,
      before: { submission_id: submissionId, status: submission.status, revision_number: submission.revision_number },
      after: {
        draft_submission_id: draftSubmissionId,
        revision_number: revisionNumber,
        reason: normalizedReason,
        policy,
      },
    },
    aggregate: { draftSubmissionId, revisionNumber, policy, reused: false },
    newVersion: 1,
  };
}

export async function reviseFormSubmission(
  workspaceId: string,
  submissionId: string,
  revisedBy: string,
  reason?: string | null,
  commandId?: string,
  requestId?: string | null,
  actorOverride?: CommandActor,
): Promise<ReviseFormSubmissionAggregate> {
  const result = await executeCommand<ReviseFormSubmissionAggregate>(
    {
      commandId: commandId ?? genId("cmd"),
      workspaceId,
      commandType: "form_submission.revise",
      aggregateType: "form_submission",
      aggregateId: submissionId,
      expectedVersion: null,
      actor: actorOverride ?? { type: "user", id: revisedBy },
      input: { submissionId, revisedBy, reason: reason ?? null },
      occurredAt: now(),
      requestId: requestId ?? null,
    },
    async () => reviseFormSubmissionHandler(workspaceId, submissionId, revisedBy, reason)
  );
  return result.aggregate;
}

// ── returnFormSubmission ──

/**
 * Return a submission for revision. Marks the old submission as 'returned'
 * with a return_reason, then creates a new draft submission with
 * revision_number + 1 linked via supersedes_submission_id.
 *
 * Per v0.5 Spec §11.4 ("lost audit event = 0"), the audit event is written
 * atomically with the business state change via executeCommand().
 */

export interface ReturnFormSubmissionAggregate {
  newSubmissionId: string;
  revisionNumber: number;
}

/**
 * Handler: fetches the submission, validates it is in 'submitted' status, then
 * returns batch statements (mark old returned + insert new draft) + audit +
 * aggregate.
 */
export async function returnFormSubmissionHandler(
  workspaceId: string,
  submissionId: string,
  returnedBy: string,
  returnReason: string
): Promise<CommandHandlerResult<ReturnFormSubmissionAggregate>> {
  if (typeof returnReason !== "string" || !returnReason.trim()) {
    throw new InvalidInputError("A return reason is required.");
  }
  returnReason = returnReason.trim();
  const ts = now();

  const submission = await queryOne<FormSubmissionRow>(
    `SELECT * FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, submissionId]
  );
  if (!submission) {
    throw new NotFoundError(`Form submission not found: ${submissionId}`);
  }

  if (submission.status !== "submitted") {
    throw new BusinessError(
      ERROR_CODES.INVALID_TRANSITION,
      `Cannot return submission in status '${submission.status}'; expected 'submitted'`,
      409
    );
  }
  await assertSubmissionIsLatest(workspaceId, submissionId);

  const copiedAnswers = await revisionAnswers(workspaceId, submission);
  const newSubmissionId = genId("fsub");
  const newRevisionNumber = submission.revision_number + 1;

  const statements: BatchStatement[] = [
    // Mark old submission as returned
    {
      sql: `UPDATE ${TABLES.formSubmissions}
            SET status = 'returned', return_reason = ?, updated_at = ?
            WHERE id = ? AND workspace_id = ? AND status = 'submitted'
              AND NOT EXISTS (
                SELECT 1 FROM ${TABLES.formSubmissions} child
                WHERE child.workspace_id = ? AND child.supersedes_submission_id = ? AND child.status != 'void'
              )`,
      args: [returnReason, ts, submissionId, workspaceId, workspaceId, submissionId],
      expectedRowsAffected: 1,
    },
    // Create new draft submission carrying the prior answers, linked to the chain
    {
      sql: `INSERT INTO ${TABLES.formSubmissions}
            (id, workspace_id, form_definition_id, form_version_id, binding_id,
             subject_type, subject_id, work_item_id, revision_number, status,
             answers_json, submitted_by, submitted_at, accepted_by, accepted_at,
             return_reason, supersedes_submission_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, NULL, NULL, NULL, NULL,
                    NULL, ?, ?, ?)`,
      args: [
        newSubmissionId,
        workspaceId,
        submission.form_definition_id,
        submission.form_version_id,
        submission.binding_id,
        submission.subject_type,
        submission.subject_id,
        submission.work_item_id,
        newRevisionNumber,
        JSON.stringify(copiedAnswers),
        submissionId,
        ts,
        ts,
      ],
    },
  ];

  return {
    statements,
    events: [{
      aggregateType: "form_submission",
      aggregateId: submissionId,
      eventType: "form_submission.returned",
      payload: { submissionId, newSubmissionId, revisionNumber: newRevisionNumber },
    }],
    audit: {
      action: "form_submission.return",
      entityType: "form_submission",
      entityId: submissionId,
      before: { status: "submitted", revision_number: submission.revision_number },
      after: {
        status: "returned",
        return_reason: returnReason,
        new_submission_id: newSubmissionId,
        new_revision_number: newRevisionNumber,
      },
    },
    aggregate: { newSubmissionId, revisionNumber: newRevisionNumber },
    newVersion: 1,
  };
}

/**
 * Wrapper: builds a CommandEnvelope and calls executeCommand() so that the
 * UPDATE + INSERT, audit event, and command_execution record are committed in
 * a single atomic batch transaction.
 */
export async function returnFormSubmission(
  workspaceId: string,
  submissionId: string,
  returnedBy: string,
  returnReason: string,
  commandId?: string,
  requestId?: string | null,
  actorOverride?: CommandActor,
): Promise<ReturnFormSubmissionAggregate> {
  const result = await executeCommand<ReturnFormSubmissionAggregate>(
    {
      commandId: commandId ?? genId("cmd"),
      workspaceId,
      commandType: "form_submission.return",
      aggregateType: "form_submission",
      aggregateId: submissionId,
      expectedVersion: null,
      actor: actorOverride ?? { type: "user", id: returnedBy },
      input: { submissionId, returnedBy, returnReason },
      occurredAt: now(),
      requestId: requestId ?? null,
    },
    async () => returnFormSubmissionHandler(workspaceId, submissionId, returnedBy, returnReason)
  );
  return result.aggregate;
}

// ── acceptFormSubmission ──

/**
 * Accept a submission. Verifies the submission is in 'submitted' status,
 * transitions it to 'accepted', and — when the bound form has
 * usage_type='service_deliverable' — projects a service_report record.
 * If the submission is linked to a work_item, the work item is advanced.
 *
 * Per v0.5 Spec §11.4 ("lost audit event = 0"), the audit event is written
 * atomically with the business state change via executeCommand(). All
 * statements (submission UPDATE + service_report INSERT + work_item UPDATE)
 * are committed in a single batch transaction — no fire-and-forget writes.
 */

export interface AcceptFormSubmissionAggregate {
  accepted: boolean;
  serviceReportId?: string;
}

/**
 * Handler: fetches the submission + binding, builds ALL statements (accept
 * UPDATE + optional service_report INSERT + optional work_item UPDATE) in a
 * single batch, plus the audit event. The wrapper calls executeCommand() to
 * persist these atomically.
 */
export async function acceptFormSubmissionHandler(
  workspaceId: string,
  submissionId: string,
  acceptedBy: string,
  actor?: CommandActor,
): Promise<CommandHandlerResult<AcceptFormSubmissionAggregate>> {
  const ts = now();

  const submission = await queryOne<FormSubmissionRow>(
    `SELECT * FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND id = ?`,
    [workspaceId, submissionId]
  );
  if (!submission) {
    throw new NotFoundError(`Form submission not found: ${submissionId}`);
  }

  if (submission.status !== "submitted") {
    throw new BusinessError(
      ERROR_CODES.INVALID_TRANSITION,
      `Cannot accept submission in status '${submission.status}'; expected 'submitted'`,
      409
    );
  }
  await assertSubmissionIsLatest(workspaceId, submissionId);

  // Resolve the binding (if any) to determine whether a service report
  // projection should be created.
  let usageType: string | null = null;
  let targetMapping: Record<string, unknown> | null = null;
  if (submission.binding_id) {
    const binding = await queryOne<FormBindingRow>(
      `SELECT * FROM ${TABLES.formBindings}
       WHERE workspace_id = ? AND id = ?`,
      [workspaceId, submission.binding_id]
    );
    if (binding) {
      usageType = binding.usage_type;
      if (binding.target_mapping_json) {
        try {
          targetMapping = JSON.parse(binding.target_mapping_json);
        } catch {
          targetMapping = null;
        }
      }
    }
  }

  const statements: BatchStatement[] = [
    {
      sql: `UPDATE ${TABLES.formSubmissions}
            SET status = 'accepted', accepted_by = ?, accepted_at = ?, updated_at = ?
            WHERE id = ? AND workspace_id = ? AND status = 'submitted'
              AND NOT EXISTS (
                SELECT 1 FROM ${TABLES.formSubmissions} child
                WHERE child.workspace_id = ? AND child.supersedes_submission_id = ? AND child.status != 'void'
              )`,
      args: [acceptedBy, ts, ts, submissionId, workspaceId, workspaceId, submissionId],
      expectedRowsAffected: 1,
    },
  ];

  // Accepting a visit record verifies its evidence. Its customer report is
  // issued separately when the Owner reviews and publishes the handoff.
  const projectReport = usageType === "service_deliverable" && submission.subject_type !== "service_visit";
  if (projectReport && actor?.type === "api_key") {
    throw new AuthorizationError("Publishing a customer report requires a human reviewer.");
  }
  const serviceReportId = projectReport ? genId("rec") : undefined;

  return {
    statements,
    events: [{
      aggregateType: "form_submission",
      aggregateId: submissionId,
      eventType: "form_submission.accepted",
      payload: {
        submissionId,
        serviceReportId: serviceReportId ?? null,
        workItemId: submission.work_item_id ?? null,
      },
    }],
    audit: {
      action: "form_submission.accept",
      entityType: "form_submission",
      entityId: submissionId,
      before: { status: "submitted", revision_number: submission.revision_number },
      after: {
        status: "accepted",
        service_report_id: serviceReportId ?? null,
        work_item_id: submission.work_item_id ?? null,
      },
    },
    aggregate: { accepted: true, serviceReportId },
    newVersion: 1,
    effectInputs: {
      "forms.project_service_report": {
        enabled: projectReport,
        submission: submission as unknown as Record<string, unknown>,
        acceptedBy,
        targetMapping,
        reportId: serviceReportId,
      },
      "workflow.complete_linked_work_item": {
        workItemId: submission.work_item_id ?? undefined,
        occurredAt: ts,
      },
    },
  };
}

/**
 * Wrapper: builds a CommandEnvelope and calls executeCommand() so that all
 * business writes + audit event + command_execution record are committed in a
 * single atomic batch transaction.
 */
export async function acceptFormSubmission(
  workspaceId: string,
  submissionId: string,
  acceptedBy: string,
  commandId?: string,
  requestId?: string | null,
  actorOverride?: CommandActor,
): Promise<AcceptFormSubmissionAggregate> {
  const result = await executeCommand<AcceptFormSubmissionAggregate>(
    {
      commandId: commandId ?? genId("cmd"),
      workspaceId,
      commandType: "form_submission.accept",
      aggregateType: "form_submission",
      aggregateId: submissionId,
      expectedVersion: null,
      actor: actorOverride ?? { type: "user", id: acceptedBy },
      input: { submissionId, acceptedBy },
      occurredAt: now(),
      requestId: requestId ?? null,
    },
    async () => acceptFormSubmissionHandler(workspaceId, submissionId, acceptedBy, actorOverride)
  );
  return result.aggregate;
}

// ── getFormSubmissions ──

/** Reuse the Visit read policy before returning rows or computing parent totals. */
export async function visibleVisitIds(workspaceId: string, scope: VisibilityScope) {
  const visitTable = businessTable("service_visit");
  const visibility = await resolveRecordVisibility(workspaceId, "service_visit", scope);
  const columns = visibility.canRead ? await queryAll<{ name: string }>(`PRAGMA table_info(${visitTable})`) : [];
  // The Forms runtime can be installed without FSM or its Visit table.
  if (!columns.length) return { sql: "SELECT NULL WHERE 0", args: [] };
  return {
    sql: `SELECT t.id FROM ${visitTable} t WHERE t.workspace_id = ?
      ${columns.some(column => column.name === "deleted_at") ? "AND t.deleted_at IS NULL" : ""}
      ${visibility.rowFilterSql ? "AND (" + visibility.rowFilterSql + ")" : ""}`,
    args: [workspaceId, ...visibility.rowFilterArgs],
  };
}

async function submissionScope(workspaceId: string, scope?: VisibilityScope) {
  if (!scope) return { predicate: "1 = 1", args: [] };
  const visits = await visibleVisitIds(workspaceId, scope);
  return { predicate: `(subject_type IS NOT 'service_visit' OR subject_id IN (${visits.sql}))`, args: visits.args };
}

export async function getFormSubmissions(
  workspaceId: string,
  filters: {
    subjectType?: string;
    subjectId?: string;
    workItemId?: string;
    bindingId?: string;
    status?: string;
  },
  scope?: VisibilityScope,
): Promise<Record<string, unknown>[]> {
  const filter = await submissionScope(workspaceId, scope);
  const conditions: string[] = ["workspace_id = ?", filter.predicate];
  const args: unknown[] = [workspaceId, ...filter.args];

  if (filters.subjectType) {
    conditions.push("subject_type = ?");
    args.push(filters.subjectType);
  }
  if (filters.subjectId) {
    conditions.push("subject_id = ?");
    args.push(filters.subjectId);
  }
  if (filters.workItemId) {
    conditions.push("work_item_id = ?");
    args.push(filters.workItemId);
  }
  if (filters.bindingId) {
    conditions.push("binding_id = ?");
    args.push(filters.bindingId);
  }
  if (filters.status) {
    conditions.push("status = ?");
    args.push(filters.status);
  }

  const where = conditions.join(" AND ");

  return queryAll<Record<string, unknown>>(
    `SELECT * FROM ${TABLES.formSubmissions} WHERE ${where}
     ORDER BY created_at DESC`,
    args
  );
}

// ── getFormBinding ──

/**
 * Fetch an active form binding by usage_type + usage_key.
 */
export async function getFormBinding(
  workspaceId: string,
  usageType: string,
  usageKey: string
): Promise<Record<string, unknown> | undefined> {
  return queryOne<Record<string, unknown>>(
    `SELECT * FROM ${TABLES.formBindings}
     WHERE workspace_id = ? AND usage_type = ? AND usage_key = ? AND active = 1
     ORDER BY created_at DESC
     LIMIT 1`,
    [workspaceId, usageType, usageKey]
  );
}

// ── getFormDefinition ──

/**
 * Get the active version of a form definition (definition + parsed schema).
 */
export async function getFormDefinition(
  workspaceId: string,
  formKey: string,
  versionId?: string
): Promise<
  { definition: Record<string, unknown>; schema: FormSchema } | undefined
> {
  const def = await queryOne<FormDefinitionRow>(
    `SELECT * FROM ${TABLES.formDefinitions}
     WHERE workspace_id = ? AND form_key = ?`,
    [workspaceId, formKey]
  );
  if (!def || (!def.active_version_id && !versionId)) {
    return undefined;
  }

  const versionRow = await queryOne<FormDefinitionVersionRow>(
    `SELECT * FROM ${TABLES.formDefinitionVersions}
     WHERE id = ? AND workspace_id = ? AND form_definition_id = ?`,
    [versionId ?? def.active_version_id, workspaceId, def.id]
  );
  if (!versionRow) {
    return undefined;
  }

  let schema: FormSchema;
  try {
    schema = JSON.parse(versionRow.schema_json) as FormSchema;
  } catch {
    throw new BusinessError(
      ERROR_CODES.INTERNAL_ERROR,
      `Failed to parse form schema for version ${versionRow.id}`,
      500
    );
  }

  return {
    definition: {
      id: def.id,
      form_key: def.form_key,
      name: def.name,
      status: def.status,
      active_version_id: def.active_version_id,
      version_number: versionRow.version_number,
      published_by: versionRow.published_by,
      published_at: versionRow.published_at,
      layout: versionRow.layout_json
        ? JSON.parse(versionRow.layout_json)
        : undefined,
    },
    schema,
  };
}

// ── getFormSubmission ──

/**
 * Fetch a single form submission by ID.
 */
export async function getFormSubmission(
  workspaceId: string,
  submissionId: string,
  scope?: VisibilityScope,
): Promise<FormSubmissionRow> {
  const filter = await submissionScope(workspaceId, scope);
  const row = await queryOne<FormSubmissionRow>(
    `SELECT * FROM ${TABLES.formSubmissions}
     WHERE workspace_id = ? AND id = ? AND ${filter.predicate}`,
    [workspaceId, submissionId, ...filter.args]
  );
  if (!row) {
    throw new NotFoundError(`Form submission not found: ${submissionId}`);
  }
  return row;
}

// ── listFormDefinitions ──

/**
 * List form definitions for a workspace, optionally filtered by status.
 */
export async function listFormDefinitions(
  workspaceId: string,
  status?: string
): Promise<Record<string, unknown>[]> {
  const conditions: string[] = ["workspace_id = ?"];
  const args: unknown[] = [workspaceId];

  if (status) {
    conditions.push("status = ?");
    args.push(status);
  }

  const where = conditions.join(" AND ");

  return queryAll<Record<string, unknown>>(
    `SELECT * FROM ${TABLES.formDefinitions} WHERE ${where}
     ORDER BY created_at DESC`,
    args
  );
}

// ── listFormBindings ──

/**
 * List form bindings for a workspace, optionally filtered by usage_type.
 */
export async function listFormBindings(
  workspaceId: string,
  usageType?: string
): Promise<Record<string, unknown>[]> {
  const conditions: string[] = ["workspace_id = ?"];
  const args: unknown[] = [workspaceId];

  if (usageType) {
    conditions.push("usage_type = ?");
    args.push(usageType);
  }

  const where = conditions.join(" AND ");

  return queryAll<Record<string, unknown>>(
    `SELECT * FROM ${TABLES.formBindings} WHERE ${where}
     ORDER BY created_at DESC`,
    args
  );
}
