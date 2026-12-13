import { businessTable } from "./contracts";
import { queryAll } from "./db";
import { checkSoftDeleteColumns, getFields, getObject } from "./metadata";
import { getPlanningSubjectProjection } from "./operational-projections";
import type { ScheduleEntry } from "./schedule";
import { resolveRecordVisibility, type VisibilityScope } from "./visibility";

type Row = Record<string, unknown> & { id: string };
export interface PlanningBusinessContext {
  subjectName: string | null;
  businessStatus: string | null;
  /** Source status for authorized subjects, independent of the planning bucket. */
  subjectStatus: string | null;
  customerName: string | null;
  locationName: string | null;
  workOrderNumber: string | null;
  address: string | null;
  /** Whether the schedule's linked service site can be shown to this reader. */
  locationVisible: boolean;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Bounded bulk reads through the same object/row/soft-delete policy as record
 * detail. Request-local results are never cached across users or role changes. */
export async function readPlanningBusinessContext(
  workspaceId: string, entries: ScheduleEntry[], scope: VisibilityScope,
): Promise<Map<string, PlanningBusinessContext | null>> {
  const result = new Map<string, PlanningBusinessContext | null>();
  async function read(objectKey: string, ids: string[], wanted: string[]) {
    if (!ids.length || !await getObject(workspaceId, objectKey)) return new Map<string, Row>();
    const visibility = await resolveRecordVisibility(workspaceId, objectKey, scope);
    if (!visibility.canRead) return new Map<string, Row>();
    const fields = new Set((await getFields(workspaceId, objectKey))
      .filter(field => field.ownership === "module_owned").map(field => field.fieldKey));
    const columns = [...new Set(wanted)].filter(key => fields.has(key) && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key));
    const table = businessTable(objectKey);
    const deleted = await checkSoftDeleteColumns(table);
    const rows = await queryAll<Row>(
      `SELECT t.id${columns.map(key => `, t.${key}`).join("")} FROM ${table} t
       WHERE t.workspace_id=? AND t.id IN (SELECT value FROM json_each(?))
         ${deleted.deletedAt ? "AND t.deleted_at IS NULL" : ""}
         ${visibility.rowFilterSql ? `AND (${visibility.rowFilterSql})` : ""}`,
      [workspaceId, JSON.stringify([...new Set(ids)]), ...visibility.rowFilterArgs],
    );
    return new Map(rows.map(row => [row.id, row]));
  }
  const groups = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    // A projection is the supported subject-read boundary. An unregistered
    // type must not bypass object permissions through its schedule row.
    if (!getPlanningSubjectProjection(entry.subjectType)) { result.set(entry.id, null); continue; }
    const group = groups.get(entry.subjectType) ?? [];
    group.push(entry);
    groups.set(entry.subjectType, group);
  }
  for (const [type, group] of groups) {
    const projection = getPlanningSubjectProjection(type)!;
    const context = projection.context;
    const subjects = await read(type, group.map(entry => entry.subjectId), [
      projection.titleColumn, projection.statusColumn ?? "", ...Object.values(context ?? {}),
    ]);
    const works = context?.workOrderField
      ? await read("work_order", [...subjects.values()].map(row => text(row[context.workOrderField!])).filter((id): id is string => Boolean(id)),
        ["company_id", "service_site_id", "work_order_number"])
      : subjects;
    const customerField = context?.workOrderField ? "company_id" : context?.customerField;
    const siteField = context?.workOrderField ? "service_site_id" : context?.siteField;
    const numberField = context?.workOrderField ? "work_order_number" : context?.numberField;
    const [customers, sites] = await Promise.all([
      read("company", customerField ? [...works.values()].map(row => text(row[customerField])).filter((id): id is string => Boolean(id)) : [], ["name"]),
      read("service_site", [
        ...(siteField ? [...works.values()].map(row => text(row[siteField])).filter((id): id is string => Boolean(id)) : []),
        ...group.filter(entry => entry.locationType === "service_site" && entry.locationId).map(entry => entry.locationId!),
      ], ["name", "address", "city"]),
    ]);
    for (const entry of group) {
      const subject = subjects.get(entry.subjectId);
      // A hidden/deleted subject must not leak its schedule notes or location.
      if (!subject) { result.set(entry.id, null); continue; }
      const work = context?.workOrderField ? works.get(String(subject[context.workOrderField])) : subject;
      const customer = customerField && work ? customers.get(String(work[customerField])) : undefined;
      // When a booking points at a site, its label and coordinates must refer
      // to that same independently readable site, even if its work order moved.
      const linkedSite = entry.locationType === "service_site";
      const site = linkedSite ? sites.get(entry.locationId ?? "") : siteField && work ? sites.get(String(work[siteField])) : undefined;
      const status = projection.statusColumn ? text(subject[projection.statusColumn]) : null;
      const street = text(site?.address), city = text(site?.city);
      const cityAlreadyIncluded = street?.split(",").at(-1)?.trim().toLowerCase() === city?.toLowerCase();
      result.set(entry.id, {
        subjectName: text(subject[projection.titleColumn]),
        subjectStatus: status,
        businessStatus: status ? projection.statusMap?.[status] ?? null : null,
        customerName: text(customer?.name), locationName: text(site?.name),
        workOrderNumber: numberField ? text(work?.[numberField]) : null,
        address: site ? [street, cityAlreadyIncluded ? null : city].filter(Boolean).join(", ") || null : null,
        locationVisible: !linkedSite || Boolean(site),
      });
    }
  }
  return result;
}
