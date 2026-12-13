import { formSchemaSchema, type FormSchema } from "@runory/contracts";
import { apiFetch, type ApiResult } from "@/lib/api-fetch";
import { projectFieldRecordOriginal, type FieldRecordOriginalBlock } from "./field-record-original";

export interface VisitFieldRecord extends Record<string, unknown> {
  id: string;
}

export interface VisitFieldContext {
  visit: VisitFieldRecord;
  workOrder: VisitFieldRecord | null;
  customer: VisitFieldRecord | null;
  site: VisitFieldRecord | null;
}

interface FieldRecordReadOptions {
  signal?: AbortSignal;
  /** Use only a canonical id from an already-authorized workspace response. */
  canonicalWorkspaceId?: string;
}

export interface VisitFieldRequirement {
  id: string;
  label: string;
  binding_id: string;
  form_definition_id: string;
  form_version_id: string;
  form_key: string;
  work_item_id: string | null;
  work_item_status: string | null;
  submission_id: string | null;
  submission_status: string | null;
  submission_revision: number | null;
  returned_submission_id?: string | null;
  return_reason?: string | null;
  assigned_to_me?: boolean;
  submitted_at: string | null;
}

export interface FieldRecordSubmission {
  id: string;
  workspace_id: string;
  subject_type: string | null;
  subject_id: string | null;
  binding_id: string | null;
  work_item_id: string | null;
  form_definition_id: string;
  form_version_id: string;
  answers_json: string;
  status: string;
  revision_number: number;
  submitted_at: string | null;
  submitted_by: string | null;
  return_reason: string | null;
}

export interface FieldRecordForm {
  definition: { id: string; form_key: string; name: string; active_version_id?: string | null; version_number?: number };
  schema: FormSchema;
}

export interface VisitFieldReceipt {
  context: VisitFieldContext;
  requirement: VisitFieldRequirement;
  submission: FieldRecordSubmission;
  form: FieldRecordForm;
  original: FieldRecordOriginalBlock[];
}

export class FieldRecordReadError extends Error {
  constructor(message = "The field record could not be read.") {
    super(message);
    this.name = "FieldRecordReadError";
  }
}

function recordId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await apiFetch<ApiResult<T>>(url, { cache: "no-store", signal });
  if (!response.success || response.data == null) throw new FieldRecordReadError();
  return response.data;
}

async function readRecord(api: string, object: string, id: string, workspaceId: string, signal?: AbortSignal) {
  const record = await read<VisitFieldRecord>(`${api}/objects/${object}/records/${encodeURIComponent(id)}`, signal);
  if (record.id !== id || (record.workspace_id != null && record.workspace_id !== workspaceId)) {
    throw new FieldRecordReadError("The record does not match this Visit.");
  }
  return record;
}

async function canonicalWorkspace(api: string, options: FieldRecordReadOptions): Promise<string> {
  const id = options.canonicalWorkspaceId ?? (await read<{ id: string }>(api, options.signal)).id;
  if (!recordId(id)) throw new FieldRecordReadError("The workspace could not be read.");
  return id;
}

/** Read real linked context; a failed referenced read is never an empty relation. */
export async function loadVisitFieldContext(
  workspaceId: string,
  visitId: string,
  options: FieldRecordReadOptions = {},
): Promise<VisitFieldContext> {
  const api = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
  const canonicalWorkspaceId = await canonicalWorkspace(api, options);
  const visit = await readRecord(api, "service_visit", visitId, canonicalWorkspaceId, options.signal);
  const orderId = recordId(visit.work_order_id);
  const workOrder = orderId ? await readRecord(api, "work_order", orderId, canonicalWorkspaceId, options.signal) : null;
  const customerId = recordId(workOrder?.company_id);
  const siteId = recordId(workOrder?.service_site_id);
  const [customer, site] = await Promise.all([
    customerId ? readRecord(api, "company", customerId, canonicalWorkspaceId, options.signal) : null,
    siteId ? readRecord(api, "service_site", siteId, canonicalWorkspaceId, options.signal) : null,
  ]);
  return { visit, workOrder, customer, site };
}

export function hasSubmittedOriginal(status: string | null): boolean {
  return status === "submitted" || status === "accepted" || status === "returned" || status === "void";
}

/**
 * The selected ID remains readable after a newer revision/draft is created.
 * Match immutable Visit/form/task relationships, never the latest submission ID.
 */
export function requireReceiptContext(
  scope: { workspaceId: string; visitId: string; submissionId: string },
  source: FieldRecordSubmission,
  requirements: VisitFieldRequirement[],
): VisitFieldRequirement {
  if (!recordId(scope.submissionId) || !recordId(scope.workspaceId) || !recordId(scope.visitId)
    || !recordId(source.form_definition_id) || !recordId(source.form_version_id) || !recordId(source.binding_id)
    || (source.return_reason != null && typeof source.return_reason !== "string")
    || source.id !== scope.submissionId || source.workspace_id !== scope.workspaceId
    || source.subject_type !== "service_visit" || source.subject_id !== scope.visitId
    || !hasSubmittedOriginal(source.status) || !recordId(source.work_item_id)
    || !Number.isInteger(source.revision_number) || source.revision_number < 1
    || typeof source.submitted_at !== "string" || !Number.isFinite(Date.parse(source.submitted_at))) {
    throw new FieldRecordReadError("The selected submission does not match this Visit.");
  }
  const requirement = requirements.find((item) => item.work_item_id === source.work_item_id
    && item.binding_id === source.binding_id
    && item.form_definition_id === source.form_definition_id
    && item.form_version_id === source.form_version_id);
  if (!requirement || !recordId(requirement.form_key) || (requirement.work_item_status != null && !recordId(requirement.work_item_status))) throw new FieldRecordReadError("The dispatched form snapshot is unavailable.");
  return requirement;
}

export function readFieldRecordOriginal(source: FieldRecordSubmission, form: FieldRecordForm): FieldRecordOriginalBlock[] {
  if (!recordId(form.definition?.name) || form.definition?.id !== source.form_definition_id) throw new FieldRecordReadError("The form does not match this submission.");
  const schema = formSchemaSchema.safeParse(form.schema);
  if (!schema.success || !schema.data.blocks.length || schema.data.blocks.some(block => !recordId(block.id))
    || new Set(schema.data.blocks.map(block => block.id)).size !== schema.data.blocks.length) throw new FieldRecordReadError("The dispatched form snapshot could not be read.");
  let answers: unknown;
  try { answers = JSON.parse(source.answers_json); } catch { throw new FieldRecordReadError(); }
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) throw new FieldRecordReadError();
  return projectFieldRecordOriginal(schema.data.blocks, answers as Record<string, unknown>);
}

/** Read-only receipt loader. No active-schema fallback and no completion APIs. */
export async function loadVisitFieldReceipt(
  workspaceId: string,
  visitId: string,
  submissionId: string,
  options: { signal?: AbortSignal } = {},
): Promise<VisitFieldReceipt> {
  const api = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
  const canonicalWorkspaceId = await canonicalWorkspace(api, options);
  const [context, submission, execution] = await Promise.all([
    loadVisitFieldContext(workspaceId, visitId, { ...options, canonicalWorkspaceId }),
    read<FieldRecordSubmission>(`${api}/forms/submissions/${encodeURIComponent(submissionId)}`, options.signal),
    read<{ requirements: VisitFieldRequirement[] }>(`${api}/service-visits/${encodeURIComponent(visitId)}/execution`, options.signal),
  ]);
  if (!Array.isArray(execution.requirements)) throw new FieldRecordReadError();
  const requirement = requireReceiptContext({ workspaceId: canonicalWorkspaceId, visitId, submissionId }, submission, execution.requirements);
  const form = await read<FieldRecordForm>(
    `${api}/forms/definitions/${encodeURIComponent(requirement.form_key)}?versionId=${encodeURIComponent(submission.form_version_id)}`,
    options.signal,
  );
  if (form.definition?.form_key !== requirement.form_key) throw new FieldRecordReadError();
  return { context, submission, requirement, form, original: readFieldRecordOriginal(submission, form) };
}
