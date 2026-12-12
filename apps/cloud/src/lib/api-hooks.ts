"use client";

import { useEffect, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import type {
  AuditLog,
  ExtensionDefinition,
  FieldDefinition,
  NavigationItem,
  ObjectDefinition,
  RecordCommandOption,
  RelationDefinition,
  ViewDefinition,
  WorkflowInstanceRow,
} from "@runory/platform-core";
import type {
  AggregateLifecycle,
  WorkflowInstance,
  WorkItem,
  WorkflowEvent,
  WorkflowRunProjection,
  WorkflowDefinition,
} from "@runory/contracts";
import type { WorkspaceSurfaceKey } from "@runory/contracts";
import {
  WORKSPACE_NAVIGATION_CHANGED,
  WORKSPACE_DATA_CHANGED,
} from "./workspace-events";

// ── Types ──

export interface Installation {
  id: string;
  workspaceId: string;
  moduleId: string;
  moduleVersion: string;
  packId: string | null;
  status: string;
  installedAt: string;
}

export interface ObjectDetailResponse {
  object: ObjectDefinition;
  fields: FieldDefinition[];
  /** Declared state machine, or null for objects without one. */
  lifecycle: AggregateLifecycle | null;
}

export type WorkspaceRecord = Record<string, string | number | boolean | null>;

// ── Key builders ──

function workspaceKey(workspaceId: string, path: string): string {
  return `/api/workspaces/${workspaceId}/${path}`;
}

// ── Generic hook ──

export function useWorkspaceData<T = unknown>(
  workspaceId: string,
  path: string
) {
  const { data, error, isLoading, mutate } = useSWR<T>(
    workspaceKey(workspaceId, path)
  );
  return { data, error, isLoading, mutate };
}

// ── Specific hooks ──

export function useInstallations(workspaceId: string) {
  const { data, error, isLoading, mutate } = useSWR<Installation[]>(
    workspaceKey(workspaceId, "installations")
  );
  return { data, error, isLoading, mutate };
}

export interface WorkspaceAccessData {
  canWriteWorkspaceRecords?: boolean;
  currentUser?: { userId: string } | null;
  workspaceRole?: string | null;
  accessSummary?: { permissions: string[]; paymentSourceReads?: { quote: boolean; invoice: boolean } } | null;
}

export function useWorkspaceAccess(workspaceId: string) {
  const { data, error, isLoading, isValidating } = useSWR<WorkspaceAccessData>(
    `/api/workspaces/${workspaceId}`, { revalidateOnFocus: true, focusThrottleInterval: 0, dedupingInterval: 0 }
  );
  return { data, error, isLoading, isValidating };
}

export function useObjects(workspaceId: string) {
  const { data, error, isLoading, mutate } = useSWR<ObjectDefinition[]>(
    workspaceKey(workspaceId, "objects")
  );
  return { data, error, isLoading, mutate };
}

export interface RecordsQueryParams {
  search?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  limit?: number;
  offset?: number;
  filters?: Record<string, string>;
}

function buildRecordsQuery(params?: RecordsQueryParams): string {
  if (!params) return "";
  const parts: string[] = [];
  if (params.search) parts.push(`search=${encodeURIComponent(params.search)}`);
  if (params.sortBy) parts.push(`sortBy=${encodeURIComponent(params.sortBy)}`);
  if (params.sortOrder) parts.push(`sortOrder=${encodeURIComponent(params.sortOrder)}`);
  if (params.limit !== undefined) parts.push(`limit=${encodeURIComponent(String(params.limit))}`);
  if (params.offset !== undefined) parts.push(`offset=${encodeURIComponent(String(params.offset))}`);
  for (const [field, value] of Object.entries(params.filters ?? {})) {
    parts.push(`filter.${encodeURIComponent(field)}=${encodeURIComponent(value)}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

export function useRecords(
  workspaceId: string,
  objectKey: string,
  params?: RecordsQueryParams,
  enabled = true
) {
  const query = buildRecordsQuery(params);
  const { data, error, isLoading, mutate } = useSWR<WorkspaceRecord[]>(
    enabled ? workspaceKey(workspaceId, `objects/${objectKey}/records${query}`) : null
  );
  return { data, error, isLoading, mutate };
}

export function useFields(workspaceId: string, objectKey: string) {
  const { data, error, isLoading, mutate } = useSWR<ObjectDetailResponse>(
    workspaceKey(workspaceId, `objects/${objectKey}`)
  );
  return { data, error, isLoading, mutate };
}

/**
 * The Commands this record admits, resolved server-side from the Workspace's
 * Command Contracts. Surfaces render what they are given instead of restating
 * the state machine.
 */
export function useRecordCommands(workspaceId: string, objectKey: string, recordId: string) {
  const { data, error, isLoading, mutate } = useSWR<{ commands: RecordCommandOption[] }>(
    recordId
      ? workspaceKey(workspaceId, `objects/${objectKey}/records/${recordId}/commands`)
      : null
  );
  return { data: data?.commands ?? [], error, isLoading, mutate };
}

export function useViews(workspaceId: string, objectKey: string) {
  const { data, error, isLoading, mutate } = useSWR<ViewDefinition[]>(
    workspaceKey(workspaceId, `objects/${objectKey}/views`)
  );
  return { data, error, isLoading, mutate };
}

// ── View Preferences ──

export interface ViewPreferenceData {
  id: string;
  workspaceId: string;
  userId: string;
  viewDefinitionId: string;
  visibleFields: string[];
  filters: Array<{ field: string; operator: "eq"; value: string | number | boolean }>;
  sort: { field: string; direction: "asc" | "desc" } | null;
  pageSize: number | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Fetch the current user's saved preference for a list view.
 * Returns null when no preference exists.
 * `viewId` is the view definition's `id` field (not viewKey).
 */
export function useViewPreference(workspaceId: string, viewId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<ViewPreferenceData | null>(
    viewId ? workspaceKey(workspaceId, `views/${viewId}/preference`) : null
  );
  return { data, error, isLoading, mutate };
}

export interface RelationsResponse {
  relations: RelationDefinition[];
  backlinks: RelationDefinition[];
}

export function useRelations(workspaceId: string, objectKey: string) {
  const { data, error, isLoading, mutate } = useSWR<RelationsResponse>(
    workspaceKey(workspaceId, `objects/${objectKey}/relations`)
  );
  return { data, error, isLoading, mutate };
}

export function useExtensions(workspaceId: string) {
  const { data, error, isLoading, mutate } = useSWR<ExtensionDefinition[]>(
    workspaceKey(workspaceId, "extensions")
  );
  return { data, error, isLoading, mutate };
}

export function useAuditLogs(workspaceId: string, limit?: number) {
  const { data, error, isLoading, mutate } = useSWR<AuditLog[]>(
    workspaceKey(workspaceId, "audit")
  );
  const sliced = limit && data ? data.slice(0, limit) : data;
  return { data: sliced, error, isLoading, mutate };
}

export interface InstalledPackGroup {
  packId: string;
  packName: string;
  category: string;
  installedAt: string;
}

export interface NavigationApiResponse {
  items: NavigationItem[];
  packs: InstalledPackGroup[];
  modulePackMap: Record<string, string>;
  modulePresentation?: Record<string, { visibility: string; surface?: string; audience?: string[] }>;
  platformSurfaces: WorkspaceSurfaceKey[];
  canManage: boolean;
}

export function useNavigation(workspaceId: string) {
  const { data, error, isLoading, mutate } = useSWR<NavigationApiResponse>(
    workspaceKey(workspaceId, "navigation")
  );
  return { data, error, isLoading, mutate };
}

export function useRecord(
  workspaceId: string,
  objectKey: string,
  recordId: string,
  enabled = true
) {
  const { data, error, isLoading, mutate } = useSWR<WorkspaceRecord>(
    enabled ? workspaceKey(workspaceId, `objects/${objectKey}/records/${recordId}`) : null
  );
  return { data, error, isLoading, mutate };
}

// ── Workspace change event revalidation ──

export function useWorkspaceChangeEvent(workspaceId: string): void {
  const { mutate } = useSWRConfig();

  useEffect(() => {
    const revalidate = () => {
      // Mutate all SWR keys that belong to this workspace
      void mutate(
        (key) =>
          typeof key === "string" &&
          (key === `/api/workspaces/${workspaceId}` || key.startsWith(`/api/workspaces/${workspaceId}/`))
      );
    };

    // A pre-demotion request may still be in flight. A forced revalidation
    // supersedes it even when focus returns before that response arrives.
    const refreshAccess = () => {
      if (document.visibilityState === "visible") void mutate(`/api/workspaces/${workspaceId}`);
    };
    window.addEventListener("focus", refreshAccess);
    document.addEventListener("visibilitychange", refreshAccess);
    window.addEventListener(WORKSPACE_NAVIGATION_CHANGED, revalidate);
    window.addEventListener(WORKSPACE_DATA_CHANGED, revalidate);

    return () => {
      window.removeEventListener("focus", refreshAccess);
      document.removeEventListener("visibilitychange", refreshAccess);
      window.removeEventListener(WORKSPACE_NAVIGATION_CHANGED, revalidate);
      window.removeEventListener(WORKSPACE_DATA_CHANGED, revalidate);
    };
  }, [workspaceId, mutate]);
}

// ── V2 Record Workflow Hook ──

interface RecordWorkflowRaw extends WorkflowInstanceRow {
  work_items: MyWorkItem[];
  events: WorkflowEventRow[];
  definition: WorkflowDefinition | null;
  runProjection: WorkflowRunProjection | null;
}

export interface RecordWorkflowData {
  instance: WorkflowInstance;
  workItems: WorkItem[];
  events: WorkflowEvent[];
  definition: WorkflowDefinition | null;
  runProjection: WorkflowRunProjection | null;
}

function mapInstanceRow(row: WorkflowInstanceRow): WorkflowInstance {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workflowDefinitionId: row.workflow_definition_id,
    definitionVersionId: row.definition_version_id,
    objectType: row.object_type,
    recordId: row.record_id,
    status: row.status,
    currentStepId: row.current_step_id,
    version: row.version,
    startedBy: row.started_by,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkItemRow(row: MyWorkItem): WorkItem {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    instanceId: row.instance_id,
    stepId: row.step_id,
    kind: row.kind,
    status: row.status,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    assigneeType: row.assignee_type,
    assigneeId: row.assignee_id,
    candidateRuleJson: row.candidate_rule_json,
    dueAt: row.due_at,
    claimedBy: row.claimed_by,
    claimedAt: row.claimed_at,
    completedAt: row.completed_at,
    formBindingId: row.form_binding_id,
    inputSnapshotJson: row.input_snapshot_json,
    inputSnapshotHash: row.input_snapshot_hash,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    title: row.title ?? null,
    companyName: row.company_name ?? null,
    siteName: row.site_name ?? null,
    quoteNumber: row.quote_number ?? null,
    amountMinor: row.amount_minor ?? null,
    currency: row.currency ?? null,
    assigneeDisplay: row.assignee_display ?? null,
  };
}

function mapEventRow(row: WorkflowEventRow): WorkflowEvent {
  return {
    id: row.id,
    instanceId: row.instance_id,
    sequence: row.sequence,
    eventType: row.event_type,
    stepId: row.step_id,
    actorType: row.actor_type,
    actorId: row.actor_id,
    actorDisplay: row.actor_display ?? null,
    payloadJson: row.payload_json,
    occurredAt: row.occurred_at,
  };
}

/**
 * Fetches the V2 workflow instance bound to a specific record, together with
 * its work items and event history. Returns null when no V2 workflow is bound
 * to the record. Maps snake_case DB rows to camelCase contract types.
 */
export function useRecordWorkflow(
  workspaceId: string,
  objectKey: string,
  recordId: string | undefined
) {
  const { data: raw, error, isLoading, mutate } = useSWR<RecordWorkflowRaw | null>(
    recordId
      ? workspaceKey(workspaceId, `objects/${objectKey}/records/${recordId}/workflow`)
      : null
  );
  const data = useMemo<RecordWorkflowData | null>(() => {
    if (!raw) return null;
    return {
      instance: mapInstanceRow(raw),
      workItems: raw.work_items.map(mapWorkItemRow),
      events: raw.events.map(mapEventRow),
      definition: raw.definition,
      runProjection: raw.runProjection,
    };
  }, [raw]);
  return { data, error, isLoading, mutate };
}

// ── v0.5 My Work Hooks ──

export interface MyWorkItem {
  id: string;
  workspace_id: string;
  instance_id: string;
  step_id: string;
  kind: string;
  status: string;
  subject_type: string | null;
  subject_id: string | null;
  assignee_type: string | null;
  assignee_id: string | null;
  assignee_display?: string | null;
  assignee_avatar_url?: string | null;
  candidate_rule_json: string | null;
  due_at: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  completed_at: string | null;
  form_binding_id: string | null;
  form_name?: string | null;
  input_snapshot_json: string | null;
  input_snapshot_hash: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  title?: string | null;
  description?: string;
  resource_name?: string | null;
  company_name?: string | null;
  site_name?: string | null;
  quote_number?: string | null;
  amount_minor?: number | null;
  currency?: string | null;
  operational_source?: string;
}

export interface MyWorkResponse {
  items: MyWorkItem[];
  total: number;
}

export interface MyWorkFilters {
  kind?: string;
  status?: string;
  subjectType?: string;
  dueBefore?: string;
  limit?: number;
  offset?: number;
}

export function useMyWork(workspaceId: string, filters?: MyWorkFilters) {
  const params = new URLSearchParams();
  if (filters?.kind) params.set("kind", filters.kind);
  if (filters?.status) params.set("status", filters.status);
  if (filters?.subjectType) params.set("subjectType", filters.subjectType);
  if (filters?.dueBefore) params.set("dueBefore", filters.dueBefore);
  if (filters?.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters?.offset !== undefined) params.set("offset", String(filters.offset));
  const query = params.toString() ? `?${params.toString()}` : "";
  const { data, error, isLoading, mutate } = useSWR<MyWorkResponse>(
    workspaceKey(workspaceId, `my-work${query}`)
  );
  return { data, error, isLoading, mutate };
}

// ── v0.5 Forms Hooks ──

export interface FormDefinition {
  id: string;
  workspace_id: string;
  form_key: string;
  name: string;
  status: string;
  active_version_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface FormDefinitionDetail {
  definition: {
    id: string;
    form_key: string;
    name: string;
    status: string;
    active_version_id: string | null;
    version_number?: number;
    published_by?: string;
    published_at?: string;
    layout?: unknown;
  };
  schema: {
    blocks?: unknown[];
  };
}

export interface FormBinding {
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

export interface FormSubmission {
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

export function useFormDefinitions(workspaceId: string) {
  const { data, error, isLoading, mutate } = useSWR<FormDefinition[]>(
    workspaceKey(workspaceId, "forms/definitions")
  );
  return { data, error, isLoading, mutate };
}

export function useFormDefinition(workspaceId: string, formKey: string | undefined) {
  const { data, error, isLoading, mutate } = useSWR<FormDefinitionDetail | null>(
    formKey ? workspaceKey(workspaceId, `forms/definitions/${formKey}`) : null
  );
  return { data, error, isLoading, mutate };
}

export function useFormBindings(workspaceId: string) {
  const { data, error, isLoading, mutate } = useSWR<FormBinding[]>(
    workspaceKey(workspaceId, "forms/bindings")
  );
  return { data, error, isLoading, mutate };
}

export interface FormSubmissionFilters {
  subjectType?: string;
  subjectId?: string;
  workItemId?: string;
  bindingId?: string;
  status?: string;
}

export function useFormSubmissions(workspaceId: string, filters?: FormSubmissionFilters) {
  const params = new URLSearchParams();
  if (filters?.subjectType) params.set("subjectType", filters.subjectType);
  if (filters?.subjectId) params.set("subjectId", filters.subjectId);
  if (filters?.workItemId) params.set("workItemId", filters.workItemId);
  if (filters?.bindingId) params.set("bindingId", filters.bindingId);
  if (filters?.status) params.set("status", filters.status);
  const query = params.toString() ? `?${params.toString()}` : "";
  const { data, error, isLoading, mutate } = useSWR<FormSubmission[]>(
    workspaceKey(workspaceId, `forms/submissions${query}`)
  );
  return { data, error, isLoading, mutate };
}

export function useFormSubmission(workspaceId: string, submissionId: string | undefined) {
  const { data, error, isLoading, mutate } = useSWR<FormSubmission | null>(
    submissionId ? workspaceKey(workspaceId, `forms/submissions/${submissionId}`) : null
  );
  return { data, error, isLoading, mutate };
}

// ── v0.5 Planning Hooks ──

export interface PlanningEntry {
  id: string;
  workspace_id: string;
  resource_id: string;
  subject_type: string;
  subject_id: string;
  start_at: string;
  end_at: string;
  /** Effective business status used for presentation and filtering. */
  status: string;
  /** Underlying schedule lifecycle (for example confirmed or tentative). */
  schedule_status?: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  resource_name?: string;
  resource_type?: string;
  subject_name?: string;
  customer_name?: string | null;
  location_name?: string | null;
  work_order_number?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationType?: string | null;
  locationId?: string | null;
  conflictState?: string;
}

export interface PlanningFilters {
  from?: string;
  to?: string;
  resourceIds?: string[];
  subjectType?: string;
  status?: string;
}

export function usePlanningEntries(workspaceId: string, filters?: PlanningFilters) {
  const params = new URLSearchParams();
  if (filters?.from) params.set("from", filters.from);
  if (filters?.to) params.set("to", filters.to);
  if (filters?.resourceIds?.length) params.set("resourceIds", filters.resourceIds.join(","));
  if (filters?.subjectType) params.set("subjectType", filters.subjectType);
  if (filters?.status) params.set("status", filters.status);
  const query = params.toString() ? `?${params.toString()}` : "";
  const { data, error, isLoading, mutate } = useSWR<PlanningEntry[]>(
    workspaceKey(workspaceId, `planning/entries${query}`)
  );
  return { data, error, isLoading, mutate };
}

// ── v0.5 Outbox Diagnostics Hooks ──

export interface OutboxMessage {
  id: string;
  workspaceId: string;
  messageType: string;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export function useOutboxMessages(workspaceId: string, status?: string) {
  const query = status ? `?status=${status}` : "";
  const { data, error, isLoading, mutate } = useSWR<OutboxMessage[]>(
    workspaceKey(workspaceId, `outbox${query}`)
  );
  return { data, error, isLoading, mutate };
}

// ── v0.5 Workflow Instance V2 Hooks ──

export interface WorkflowInstanceDetail extends WorkflowInstanceRow {
  work_items: MyWorkItem[];
  events: WorkflowEventRow[];
  definition: {
    workflowKey: string;
    name: string;
    targetObject: string;
    initialState: string;
    steps: Array<{
      id: string;
      kind: string;
      next?: string;
      command?: string;
      assigneeRule?: { permissionGroup?: string; userId?: string };
      formBindingId?: string;
      onApprove?: string;
      onReject?: string;
    }>;
  } | null;
  runProjection: WorkflowRunProjection | null;
}

export interface WorkflowEventRow {
  id: string;
  instance_id: string;
  sequence: number;
  event_type: string;
  step_id: string | null;
  actor_type: string | null;
  actor_id: string | null;
  actor_display?: string | null;
  payload_json: string;
  occurred_at: string;
}

export function useWorkflowInstance(
  workspaceId: string,
  instanceId: string | undefined
) {
  const { data, error, isLoading, mutate } = useSWR<WorkflowInstanceDetail | null>(
    instanceId ? workspaceKey(workspaceId, `workflows/instances/${instanceId}`) : null
  );
  return { data, error, isLoading, mutate };
}
