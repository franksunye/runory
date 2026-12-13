import { TABLES } from "../contracts";
import { execute, genId, now } from "../db";

/** Persist the metadata normally created by a successful evidence upload. */
export async function visitAttachment(workspaceId: string, uploadedBy: string, options: {
  workItemId?: string;
  submissionId?: string;
  contentType?: string;
  deleted?: boolean;
} = {}) {
  const id = genId("att");
  await execute(
    `INSERT INTO ${TABLES.attachments}
      (id, workspace_id, owner_type, owner_id, storage_key, storage_path, file_name, content_type,
       uploaded_by, work_item_id, form_submission_id, created_at, deleted_at)
     VALUES (?, ?, 'evidence_block', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, workspaceId, options.submissionId ?? options.workItemId ?? id, id, id, id + ".jpg",
      options.contentType ?? "image/jpeg", uploadedBy, options.workItemId ?? null,
      options.submissionId ?? null, now(), options.deleted ? now() : null],
  );
  return id;
}

export async function visitPhotoPair(workspaceId: string, uploadedBy: string, workItemId?: string) {
  return [
    await visitAttachment(workspaceId, uploadedBy, { workItemId }),
    await visitAttachment(workspaceId, uploadedBy, { workItemId }),
  ];
}
