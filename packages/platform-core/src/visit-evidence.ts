import { InvalidInputError } from "./context";
import { TABLES } from "./contracts";
import { queryAll, queryOne, type BatchStatement } from "./db";
import type { FormSchema, SaveFormDraftParams } from "./forms";

/** Shared by dispatched writes and the handoff's read-only photo projection. */
export function visitEvidenceQuery(
  workspaceId: string, ids: string[], blockIds: string[],
  submissionId: string | null, workItemId: string | null, authorId: string | null,
) {
  // A correction can retain an upload linked to an earlier revision or its
  // author only when the same evidence was actually carried down this chain.
  const sql = `WITH RECURSIVE sources(attachment, submission, author) AS (
    SELECT value, ?, ? FROM json_each(?)
    UNION ALL
    SELECT sources.attachment, prior.id, prior.submitted_by
    FROM sources
    JOIN ${TABLES.formSubmissions} child ON child.workspace_id = ? AND child.id = sources.submission
    JOIN ${TABLES.formSubmissions} prior ON prior.workspace_id = child.workspace_id
      AND prior.id = child.supersedes_submission_id AND prior.revision_number < child.revision_number
      AND prior.subject_type = 'service_visit' AND prior.subject_id = child.subject_id
      AND prior.binding_id = child.binding_id AND prior.work_item_id IS child.work_item_id
      AND prior.form_definition_id = child.form_definition_id AND prior.form_version_id = child.form_version_id
      AND prior.status IN ('submitted','accepted','returned')
    WHERE EXISTS (
      SELECT 1 FROM json_each(prior.answers_json) block
      JOIN json_each(CASE WHEN block.type = 'object' THEN block.value END, '$.attachments') photo
      WHERE block.key IN (SELECT value FROM json_each(?)) AND photo.value = sources.attachment
    )
  )
  SELECT DISTINCT a.id, a.file_name, a.content_type, a.created_at
  FROM sources JOIN ${TABLES.attachments} a ON a.id = sources.attachment
  WHERE a.workspace_id = ? AND a.deleted_at IS NULL AND (a.work_item_id IS NULL OR a.work_item_id = ?)
    AND (a.form_submission_id = sources.submission OR (a.form_submission_id IS NULL AND (
      a.work_item_id IS NOT NULL
      OR (a.owner_type = 'form_submission' AND a.owner_id = sources.submission)
      OR (a.owner_type = 'evidence_block' AND a.owner_id = a.id AND a.uploaded_by = sources.author)
    )))`;
  const args = [submissionId, authorId, JSON.stringify(ids), workspaceId, JSON.stringify(blockIds), workspaceId, workItemId];
  return { sql, args };
}

export async function visitEvidenceGuards(
  workspaceId: string, params: SaveFormDraftParams, versionId: string,
  draft: { id: string; work_item_id: string | null; binding_id: string | null } | null, pinnedSchema?: FormSchema,
): Promise<BatchStatement[]> {
  // Draft promotion keeps the stored binding and task, even if omitted from the request.
  const bindingId = draft ? draft.binding_id : params.bindingId;
  let workItemId = draft ? draft.work_item_id : params.workItemId ?? null;
  if (params.subjectType !== "service_visit" || !params.subjectId || !bindingId) return [];
  // Visit completion also recognizes an exact dispatch snapshot without a task
  // ID. Only an actual task for that requirement gives access to task uploads.
  if (!pinnedSchema) {
    const version = await queryOne<{ schema_json: string; task_id: string | null }>(
      `SELECT v.schema_json, item.id AS task_id FROM ${TABLES.visitExecutionRequirements} r
       JOIN ${TABLES.formDefinitionVersions} v ON v.workspace_id = r.workspace_id
         AND v.form_definition_id = r.form_definition_id AND v.id = r.form_version_id
       LEFT JOIN ${TABLES.workItems} item ON item.workspace_id = r.workspace_id AND item.id = ?
         AND item.instance_id = 'visit_execution:' || r.visit_id AND item.step_id = r.id
         AND item.subject_id = r.visit_id AND item.form_binding_id = r.binding_id
       WHERE r.workspace_id = ? AND r.visit_id = ? AND r.binding_id = ?
         AND r.form_definition_id = ? AND r.form_version_id = ?`,
      [workItemId, workspaceId, params.subjectId, bindingId, params.formDefinitionId, versionId],
    );
    if (!version) return [];
    pinnedSchema = JSON.parse(version.schema_json) as FormSchema;
    workItemId = version.task_id;
  }

  const blocks = pinnedSchema.blocks.filter(block => block.block_type === "evidence");
  const references = new Map<string, string[][]>();
  const invalid = () => new InvalidInputError("Visit evidence must reference available uploads of an accepted type.");
  for (const block of blocks) {
    const answer = params.answers[block.id] as { attachments?: unknown } | null;
    if (answer == null) continue; // Drafts can be incomplete. Required counts are checked on submission.
    if (!Array.isArray(answer.attachments)) throw invalid();
    for (const id of answer.attachments) {
      if (typeof id !== "string" || !id.trim()) throw invalid();
      const restrictions = references.get(id) ?? [];
      if (block.accepted_types?.length) restrictions.push(block.accepted_types);
      references.set(id, restrictions);
    }
  }
  if (!references.size) return [];

  const { sql, args } = visitEvidenceQuery(workspaceId, [...references.keys()], blocks.map(b => b.id),
    draft?.id ?? null, workItemId, params.submittedBy);
  const rows = await queryAll<{ id: string; content_type: string | null }>(sql, args);
  if (rows.length !== references.size) throw invalid();
  for (const row of rows) {
    const mime = row.content_type?.toLowerCase();
    for (const accepted of references.get(row.id)!) {
      if (!mime || !accepted.some(type => type.toLowerCase() === mime
        || (type.endsWith("/*") && mime.startsWith(type.toLowerCase().slice(0, -1))))) throw invalid();
    }
  }
  // Recheck scope and MIME in the atomic command batch in case a file was
  // deleted or reassociated between validation and commit.
  return [{
    sql: `UPDATE ${TABLES.attachments} SET id = id WHERE id IN (
      SELECT active.id FROM (${sql}) active JOIN json_each(?) verified
        ON verified.key = active.id AND verified.value IS active.content_type)`,
    args: [...args, JSON.stringify(Object.fromEntries(rows.map(row => [row.id, row.content_type])))],
    expectedRowsAffected: references.size,
  }];
}
