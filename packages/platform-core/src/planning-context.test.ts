import { beforeAll, describe, expect, it } from "vitest";
import { TABLES, businessTable } from "./contracts";
import { execute, genId, now } from "./db";
import { installModule } from "./installer";
import { createRecord, deleteRecord } from "./metadata";
import { runMigrations } from "./migrations";
import { assignPackPermissionGroup, getPackPermissionGroups, syncPackPermissionGroups } from "./permission-groups";
import { readPlanningBusinessContext } from "./planning-context";
import type { ScheduleEntry } from "./schedule";
import type { VisibilityScope } from "./visibility";

const workspaceId = genId("ws"), otherWorkspaceId = genId("ws"), ownerId = genId("usr");
const owner: VisibilityScope = { userId: ownerId, role: "admin", organizationRole: "owner" };
let reviewer: VisibilityScope, visitReader: VisibilityScope, individual: VisibilityScope;
let customerId: string, siteId: string, workOrderId: string, visitId: string;

async function role(key: string, permissions: string[]): Promise<VisibilityScope> {
  const userId = genId("usr"), ts = now();
  await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,status,created_at,updated_at) VALUES (?,?,?,'active',?,?)`, [userId, userId, key, ts, ts]);
  await execute(`INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,status,created_at,updated_at) VALUES (?,?,?,'viewer','active',?,?)`, [genId("member"), workspaceId, userId, ts, ts]);
  await syncPackPermissionGroups(workspaceId, `planning-context-${key}`, [{ key, label: key, permissions }]);
  const [group] = await getPackPermissionGroups(workspaceId, `planning-context-${key}`);
  await assignPackPermissionGroup(workspaceId, group.id, userId, ownerId);
  return { userId, role: "viewer", organizationRole: "member" };
}

function schedule(overrides: Partial<ScheduleEntry> = {}): ScheduleEntry {
  return { id: genId("sch"), workspaceId, subjectType: "service_visit", subjectId: visitId, resourceId: "resource-placeholder",
    startAt: "2026-12-12T01:00:00Z", endAt: "2026-12-12T02:30:00Z", timezone: "Asia/Shanghai", status: "confirmed",
    locationType: "service_site", locationId: siteId, latitude: 37.77, longitude: -122.41,
    conflictState: "none", version: 1, createdAt: now(), updatedAt: now(), ...overrides };
}

beforeAll(async () => {
  await runMigrations();
  const ts = now();
  for (const id of [workspaceId, otherWorkspaceId]) {
    await execute(`INSERT INTO ${TABLES.workspaces} (id,name,slug,created_at,updated_at) VALUES (?,?,?,?,?)`, [id, "Planning context test", id, ts, ts]);
    for (const name of ["company", "contact", "service-site", "asset", "work-order", "service-visit"]) await installModule(id, `runory.${name}`);
  }
  await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,status,created_at,updated_at) VALUES (?,?,'Planning owner','active',?,?)`, [ownerId, ownerId, ts, ts]);
  reviewer = await role("reviewer", ["work_order.triage", "service_visit.read"]);
  visitReader = await role("visit-reader", ["service_operations.read", "service_visit.read"]);
  individual = await role("individual", ["service_visit.read"]);
  customerId = (await createRecord(workspaceId, "company", { name: "Acme Facilities" })).id;
  siteId = (await createRecord(workspaceId, "service_site", { name: "Acme North Hub", address: "100 Sample Street", city: "San Francisco", company_id: customerId })).id;
  workOrderId = (await createRecord(workspaceId, "work_order", { title: "Repair cooling unit", work_order_number: "WO-ACME-101", company_id: customerId, service_site_id: siteId })).id;
  visitId = (await createRecord(workspaceId, "service_visit", { title: "Inspect drain line", work_order_id: workOrderId, scheduled_start: ts })).id;
});

describe("permission-filtered Planning business context", () => {
  it("resolves actual customer, site and work-order names through the visit relation", async () => {
    const entry = schedule();
    const result = await readPlanningBusinessContext(workspaceId, [entry], owner);
    expect(result.get(entry.id)).toMatchObject({ subjectName: "Inspect drain line", customerName: "Acme Facilities",
      locationName: "Acme North Hub", workOrderNumber: "WO-ACME-101", address: "100 Sample Street, San Francisco", locationVisible: true });
  });

  it("keeps a readable appointment while withholding independently denied customer/site details and coordinates", async () => {
    const entry = schedule();
    expect((await readPlanningBusinessContext(workspaceId, [entry], reviewer)).get(entry.id)).toMatchObject({
      subjectName: "Inspect drain line", workOrderNumber: "WO-ACME-101", customerName: null, locationName: null, address: null, locationVisible: false,
    });
    // A readable visit does not grant access to its linked work order either.
    expect((await readPlanningBusinessContext(workspaceId, [entry], visitReader)).get(entry.id)).toMatchObject({
      subjectName: "Inspect drain line", workOrderNumber: null, customerName: null, locationName: null, locationVisible: false,
    });
  });

  it("fails closed for row-hidden and soft-deleted subjects", async () => {
    const visible = schedule();
    expect((await readPlanningBusinessContext(workspaceId, [visible], individual)).get(visible.id)).toBeNull();
    const deleted = await createRecord(workspaceId, "service_visit", { title: "Deleted appointment", work_order_id: workOrderId, scheduled_start: now() });
    await deleteRecord(workspaceId, "service_visit", deleted.id);
    const old = schedule({ subjectId: deleted.id });
    expect((await readPlanningBusinessContext(workspaceId, [old], owner)).get(old.id)).toBeNull();
  });

  it("does not project a subject or related names across workspaces", async () => {
    const entry = schedule();
    expect((await readPlanningBusinessContext(otherWorkspaceId, [entry], owner)).get(entry.id)).toBeNull();
    const foreignSite = await createRecord(otherWorkspaceId, "service_site", { name: "Private foreign site", address: "Private address" });
    const withForeignLocation = schedule({ locationId: foreignSite.id });
    expect((await readPlanningBusinessContext(workspaceId, [withForeignLocation], owner)).get(withForeignLocation.id)).toMatchObject({ locationName: null, address: null, locationVisible: false });
  });

  it("uses the independently readable schedule site when it differs from the work-order site", async () => {
    const otherSite = await createRecord(workspaceId, "service_site", { name: "Acme Annex", address: "200 Sample Street, Fairview", city: "Fairview" });
    const entry = schedule({ locationId: otherSite.id });
    expect((await readPlanningBusinessContext(workspaceId, [entry], owner)).get(entry.id)).toMatchObject({ locationName: "Acme Annex", address: "200 Sample Street, Fairview", locationVisible: true });
    await execute(`UPDATE ${businessTable("service_site")} SET deleted_at=? WHERE workspace_id=? AND id=?`, [now(), workspaceId, otherSite.id]);
    expect((await readPlanningBusinessContext(workspaceId, [entry], owner)).get(entry.id)).toMatchObject({ locationName: null, address: null, locationVisible: false });
  });

  it("requires a supported projection and preserves standalone schedule coordinates", async () => {
    const unsupported = schedule({ subjectType: "unknown_business_type" });
    expect((await readPlanningBusinessContext(workspaceId, [unsupported], owner)).get(unsupported.id)).toBeNull();
    const standalone = schedule({ locationType: null, locationId: null });
    expect((await readPlanningBusinessContext(workspaceId, [standalone], reviewer)).get(standalone.id)?.locationVisible).toBe(true);
  });

  it("keeps the large ID list parameterized without the SQLite variable limit", async () => {
    const valid = schedule({ subjectType: "work_order", subjectId: workOrderId });
    const missing = Array.from({ length: 1_100 }, (_, index) => schedule({ subjectType: "work_order", subjectId: `missing-${index}` }));
    const result = await readPlanningBusinessContext(workspaceId, [...missing, valid], owner);
    expect(result.get(valid.id)?.workOrderNumber).toBe("WO-ACME-101");
    expect(result.get(missing[0].id)).toBeNull();
    expect(result.size).toBe(1_101);
  });
});
