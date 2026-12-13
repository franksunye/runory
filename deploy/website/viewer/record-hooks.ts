// Read models for the Cloud object pages. Every relationship comes from the
// same generated appointments as Planning. No workspace API or session exists.
import { visits } from "./planning-data";
import { locale } from "./adapters";
import type { RecordsQueryParams, WorkspaceRecord } from "@/lib/api-hooks";

const text = (en: string, zh: string) => locale === "zh" ? zh : en;
const company = new Map<string, WorkspaceRecord>();
const workOrders: WorkspaceRecord[] = [];
const serviceVisits: WorkspaceRecord[] = [];
for (const v of visits) {
  const previous = company.get(v.customerId);
  const updated = String(previous?.updated_at ?? "");
  company.set(v.customerId, {
    id: v.customerId, name: v.customer_name, address: v.address, notes: v.location_name,
    lifecycle_stage: "customer", created_at: previous?.created_at ?? v.created_at,
    updated_at: updated > v.updated_at ? updated : v.updated_at,
  });
  const common = {
    title: v.subject_name, scheduled_start: v.start_at, scheduled_end: v.end_at,
    created_at: v.created_at, updated_at: v.updated_at, notes: v.result,
    service_site_id_display: v.location_name, asset_id_display: v.equipment,
    work_order_number: v.work_order_number, company_id_display: v.customer_name,
  };
  workOrders.push({
    ...common, id: v.subject_id, company_id: v.customerId, assigned_to: v.resource_name,
    status: v.status === "scheduled" ? "planned" : v.status,
    description: v.notes, priority: "medium", completed_at: v.status === "completed" ? v.end_at : null,
  });
  serviceVisits.push({
    ...common, id: v.id, work_order_id: v.subject_id, work_order_id_display: v.work_order_number,
    technician_id: v.resource_id, technician_id_display: v.resource_name,
    status: v.status === "in_progress" ? "on_site" : v.status,
    actual_end: v.status === "completed" ? v.end_at : null,
  });
}

const rows = new Map<string, WorkspaceRecord[]>([
  ["company", [...company.values()]], ["work_order", workOrders], ["service_visit", serviceVisits],
]);
const titles = {
  company: text("Companies", "公司"),
  work_order: text("Work orders", "工单"),
  service_visit: text("Service visits", "上门服务"),
};
const objects = Object.entries(titles).map(([objectKey, label]) => ({ objectKey, label }));
const packs = [{ packId: "fsm-pack", packName: "Field Service Management Pack", category: "field_service" }];
const items = objects.map(({ objectKey, label }) => ({
  route: objectKey === "company" ? "/companies" : "/" + objectKey.replace("_", "-") + "s",
  label, moduleId: "runory." + objectKey.replace("_", "-"),
}));
const navigation = {
  visitor: true, canManage: false, packs, items, platformSurfaces: ["planning"],
  modulePackMap: Object.fromEntries(items.map(item => [item.moduleId, packs[0].packId])),
};
const access = {
  workspaceRole: "viewer", currentUser: null, canWriteWorkspaceRecords: false,
  accessSummary: { permissions: ["company.read", "work_order.read", "service_visit.read"] },
};

function field(fieldKey: string, label: string, type = "text", validation: { targetObject?: string; options?: { value: string; label: string }[] } = {}) {
  return { id: fieldKey, fieldKey, label, type, validation, ownership: "module_owned" };
}
function select(key: string, label: string, options: Record<string, string>) {
  return field(key, label, "select", { options: Object.entries(options).map(([value, label]) => ({ value, label })) });
}
const title = field("title", text("Title", "标题"));
const status = text("Status", "状态");
const closed = { completed: text("Completed", "已完成"), cancelled: text("Cancelled", "已取消") };
const schedule = [
  field("scheduled_start", text("Scheduled start", "计划开始"), "date"),
  field("scheduled_end", text("Scheduled end", "计划结束"), "date"),
];
const context = [
  field("service_site_id_display", text("Service site", "服务地点")),
  field("asset_id_display", text("Equipment", "设备")),
  field("notes", text("Notes", "备注")),
];
const fields = new Map([
  ["company", [
    field("name", text("Name", "名称")), field("address", text("Address", "地址")),
    select("lifecycle_stage", text("Lifecycle stage", "客户阶段"), { customer: text("Customer", "客户") }),
    field("notes", text("Service site", "服务地点")),
  ]],
  ["work_order", [
    title, field("work_order_number", text("Work order number", "工单编号")),
    select("status", status, { planned: text("Planned", "已计划"), in_progress: text("In progress", "进行中"), ...closed }),
    select("priority", text("Priority", "优先级"), { medium: text("Medium", "中") }),
    field("company_id", text("Company", "公司"), "lookup", { targetObject: "company" }),
    field("assigned_to", text("Assigned technician", "负责技师")),
    ...schedule, field("description", text("Description", "描述")), ...context,
    field("completed_at", text("Completed at", "完成时间"), "date"),
  ]],
  ["service_visit", [
    title, field("work_order_id", text("Work order", "工单"), "lookup", { targetObject: "work_order" }),
    field("technician_id", text("Assigned technician", "负责技师"), "lookup"),
    select("status", status, { scheduled: text("Scheduled", "已安排"), on_site: text("On site", "已到场"), ...closed }),
    ...schedule, ...context, field("actual_end", text("Actual end", "实际结束"), "date"),
  ]],
]);
// Cloud's select renderer consumes the resolved display value. Keep search
// and rendering localized while filters continue to use the raw field values.
for (const [key, definitions] of fields) {
  for (const { fieldKey, validation } of definitions) {
    if (!validation.options) continue;
    for (const row of rows.get(key)!) {
      const option = validation.options.find(item => item.value === row[fieldKey]);
      if (option) row[fieldKey + "_display"] = option.label;
    }
  }
}

// Module lifecycle metadata. The sample carries completion timestamps only,
// so no historical transitions or governed event evidence are invented.
const lifecycle = new Map([
  ["work_order", {
    spine: ["new", "triaged", "planned", "in_progress", "completed"],
    terminals: ["cancelled"], aliases: { reopened: "planned" }, interrupts: ["blocked"],
    evidence: { completed: { events: ["work_order.completed"], timestampField: "completed_at" } },
  }],
  ["service_visit", {
    spine: ["unplanned", "scheduled", "en_route", "on_site", "completed"],
    terminals: ["cancelled"], aliases: {}, interrupts: [],
    evidence: { completed: { events: ["visit.completed"], timestampField: "actual_end" } },
  }],
]);
const columns = new Map([
  ["company", ["name", "address", "lifecycle_stage", "notes"]],
  ["work_order", ["title", "work_order_number", "status", "assigned_to", "scheduled_start"]],
  ["service_visit", ["title", "work_order_id", "technician_id", "scheduled_start", "status"]],
]);
// These system views have no persisted id. The Cloud view bar still supports
// local sorting and filters but cannot offer to save a visitor preference.
const views = new Map(objects.map(({ objectKey, label }) => {
  const moduleId = "runory." + objectKey.replace("_", "-");
  return [objectKey, [
    { moduleId, label, viewKey: objectKey + "_list", viewType: "list",
      config: { columns: columns.get(objectKey)!.map(field => ({ field })) } },
    { moduleId, label, viewKey: objectKey + "_form", viewType: "form",
      config: { sections: [{ title: label, fields: fields.get(objectKey)!.map(f => ({ field: f.fieldKey })) }] } },
  ]];
}));
const relations = [
  { objectKey: "work_order", targetObjectKey: "company", foreignKey: "company_id", label: text("Company", "公司") },
  { objectKey: "service_visit", targetObjectKey: "work_order", foreignKey: "work_order_id",
    label: text("Work order", "工单"), backlinkPresentation: {
      mode: "compact", limit: 5, columns: columns.get("service_visit")!.filter(key => key !== "work_order_id").map(field => ({ field })),
    } },
].map(link => ({ ...link, relationType: "many_to_one" }));

const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
function queryRows(key: string, params: RecordsQueryParams = {}) {
  const { sortBy = "created_at", sortOrder = "desc", offset = 0, limit } = params;
  const search = params.search?.trim().toLowerCase();
  const filters = Object.entries(params.filters ?? {});
  const value = (row: WorkspaceRecord) => String(row[sortBy + "_display"] ?? row[sortBy] ?? "");
  const results = (rows.get(key) ?? []).filter(row =>
    filters.every(([field, expected]) => Object.hasOwn(row, field) && (String(row[field]) === expected ||
      String(row[field + "_display"] ?? "").toLowerCase().includes(expected.toLowerCase()))) &&
    (!search || Object.values(row).some(v => typeof v === "string" && v.toLowerCase().includes(search)))
  );
  results.sort((a, b) => collator.compare(value(a), value(b)) * (sortOrder === "asc" ? 1 : -1));
  return results.slice(offset, limit === undefined ? undefined : offset + limit);
}

function result<T>(data: T) {
  return { data, error: undefined, isLoading: false, isValidating: false, mutate: async () => data };
}
export const useWorkspaceChangeEvent = () => {};
export const useNavigation = () => result(navigation);
export const useWorkspaceAccess = () => result(access);
export const useInstallations = () => result(packs);
export const useObjects = () => result(objects);
export const useViews = (_workspace: string, key: string) => result(views.get(key) ?? []);
export const useViewPreference = () => result(null);
export const useRecordCommands = () => result([]);
export const useRecordWorkflow = () => result(null);
export const useFields = (_workspace: string, key: string) => result({
  object: objects.find(o => o.objectKey === key), fields: fields.get(key) ?? [], lifecycle: lifecycle.get(key) ?? null,
});
export const useRelations = (_workspace: string, key: string) => result({
  relations: relations.filter(r => r.objectKey === key), backlinks: relations.filter(r => r.targetObjectKey === key),
});
export const useRecord = (workspace: string, key: string, id: string, enabled = true) =>
  result(enabled && workspace === "acme" ? rows.get(key)?.find(row => row.id === id) : undefined);
export const useRecords = (workspace: string, key: string, params?: RecordsQueryParams, enabled = true) =>
  result(enabled && workspace === "acme" ? queryRows(key, params) : undefined);

// The shared components also use SWR for parent labels and apiFetch for the timeline.
export function recordFetch(url: string, options?: RequestInit) {
  if ((options?.method ?? "GET").toUpperCase() !== "GET" || options?.body != null) throw new Error("Read-only demo");
  const [path, query] = url.split("?", 2);
  const params = new URLSearchParams(query);
  const match = path.match(/^\/api\/workspaces\/acme\/objects\/(work_order|company|service_visit)\/records(?:\/([\w-]+))?$/);
  if (match) {
    const [, key, id] = match;
    const data = id ? rows.get(key)?.find(row => row.id === id) : queryRows(key, {
      search: params.get("search") ?? "", sortBy: params.get("sortBy") ?? "created_at",
      sortOrder: params.get("sortOrder") === "asc" ? "asc" : "desc",
      limit: params.has("limit") ? Number(params.get("limit")) : undefined,
      offset: Number(params.get("offset") ?? 0),
      filters: Object.fromEntries([...params].filter(([k]) => k.startsWith("filter.")).map(([k, v]) => [k.slice(7), v])),
    });
    return { success: true, data };
  }
  if (path === "/api/workspaces/acme/timeline") {
    const subject_type = params.get("subjectType");
    const subject_id = params.get("subjectId");
    const entries = visits.filter(v => subject_type === "company" ? v.customerId === subject_id
      : subject_type === "work_order" ? v.subject_id === subject_id
      : ["visit", "service_visit"].includes(subject_type ?? "") && v.id === subject_id)
      .map(v => ({
        id: v.id, subject_type, subject_id, actor_id: null, metadata: {},
        event_type: "schedule." + v.status, occurred_at: v.updated_at, summary: v.subject_name + " · " + v.result,
      })).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    return { success: true, data: { entries, nextCursor: null } };
  }
  if (/^\/api\/workspaces\/acme\/work-orders\/order-\d+\/deliverables$/.test(path)) {
    return { success: true, data: { visits: [], summary: { total: 0, completed: 0 } } };
  }
  if (/^\/api\/workspaces\/acme\/service-visits\/visit-\d+\/execution$/.test(path)) {
    return { success: true, data: { requirements: [] } };
  }
}
