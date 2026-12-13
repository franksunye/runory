import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  TABLES, SESSION_COOKIE_NAME, _clearAccessCache, assignPackPermissionGroup, createRecord, createWorkspace,
  db, execute, genId, getPackPermissionGroups, getRecords, installPack, now, planSchedule, queryOne,
  removePackPermissionAssignment, syncPackPermissionGroups, writeAuditEvent,
} from "@runory/platform-core";
import { POST as batch } from "./batch/route";
import { GET as single } from "./[module]/[key]/route";
import { GET as audit } from "../audit/route";
import { GET as search } from "../audit-events/route";

vi.mock("server-only", () => ({}));

const dir = mkdtempSync(join(tmpdir(), "runory-widget-"));
let id: string;
let owner: string;
let member: string;
let ownerCookie: string;
let memberCookie: string;
let group: string;
let visible: string;
let hidden: string;

async function session(user: string) {
  const token = randomBytes(32).toString("hex");
  await execute(`INSERT INTO ${TABLES.sessions} (id,user_id,token_hash,status,created_at,last_used_at,expires_at)
    VALUES (?,?,?,'active',?,?,?)`, [genId("session"), user, createHash("sha256").update(token).digest("hex"),
    now(), now(), new Date(Date.now() + 3_600_000).toISOString()]);
  return SESSION_COOKIE_NAME + "=" + token;
}

beforeAll(async () => {
  vi.stubEnv("LIBSQL_URL", "file:" + join(dir, "widgets.db"));
  vi.stubEnv("LIBSQL_AUTH_TOKEN", "");
  vi.stubEnv("PLATFORM_DEV_BOOTSTRAP", "false");
  const externalId = genId("user");
  id = (await createWorkspace("Synthetic repairs", undefined, { externalId, displayName: "Owner" })).id;
  owner = (await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [externalId]))!.id;
  member = genId("member");
  await execute(`INSERT INTO ${TABLES.users} (id,external_id,display_name,status,created_at,updated_at)
    VALUES (?,?,'New hire','active',?,?)`, [member, member, now(), now()]);
  await execute(`INSERT INTO ${TABLES.workspaceMemberships} (id,workspace_id,user_id,role,status,created_at,updated_at)
    VALUES (?,?,?,'member','active',?,?)`, [genId("membership"), id, member, now(), now()]);
  ownerCookie = await session(owner);
  memberCookie = await session(member);
  await installPack(id, "fsm-pack");
  await syncPackPermissionGroups(id, "synthetic", [{ key: "field", label: "Field", permissions: ["work_order.read"] }]);
  group = (await getPackPermissionGroups(id, "synthetic"))[0].id;
  visible = (await createRecord(id, "work_order", { title: "Assigned repair", status: "new" })).id;
  hidden = (await createRecord(id, "work_order", { title: "Private repair", status: "new" })).id;
  await createRecord(id, "work_order", { title: "Blocked repair", status: "blocked" });
  await createRecord(id, "contact", { name: "Synthetic customer" });
  for (const [user, subject, name] of [[owner, hidden, "Office"], [member, visible, "Field"]]) {
    const resourceId = genId("resource");
    await execute(`INSERT INTO ${TABLES.resources} (id,workspace_id,user_id,display_name,created_at,updated_at)
       VALUES (?,?,?,?,?,?)`, [resourceId, id, user, name, now(), now()]);
    await planSchedule(id, { subjectType: "work_order", subjectId: subject, resourceId,
      startAt: "2098-05-10T08:00:00Z", endAt: "2098-05-10T09:00:00Z" });
  }
  // There are more hidden events than a widget page. The one visible event
  // must remain discoverable without exposing the historical payload.
  for (const entityId of [visible, ...Array(12).fill(hidden)]) {
    await writeAuditEvent({ workspaceId: id, actorType: "user", actorId: owner, action: "record.update",
      entityType: "work_order", entityId, after: { notes: "Historical details" } });
  }
  await writeAuditEvent({ workspaceId: id, actorType: "user", actorId: owner, action: "record.update",
    entityType: "unknown_entity", entityId: visible });
});

afterAll(() => {
  db.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  _clearAccessCache();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const items = ["open_work_orders_metric", "work_order_status_breakdown", "work_orders_needing_dispatch_list",
  "new_work_orders_trend", "schedule_upcoming_list", "business_activity_feed", "contact_total_metric"]
  .map(widgetKey => ({ widgetKey, instance: "default", zone: "metrics",
    moduleId: widgetKey === "business_activity_feed" ? "_platform"
      : widgetKey === "contact_total_metric" ? "runory.contact" : "runory.work-order" }));

function request(path: string, cookie: string, body?: unknown) {
  return new NextRequest("http://localhost/api/workspaces/" + id + "/" + path, {
    headers: { cookie, "x-requested-with": "XMLHttpRequest" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
}

async function read(cookie: string) {
  const context = { params: Promise.resolve({ id }) };
  const response = await batch(request("widgets/batch", cookie, { items, role: "admin", userId: owner }), context);
  expect(response.status).toBe(200);
  const { data: { results } } = await response.json();
  for (const [index, { moduleId: module, widgetKey: key }] of items.entries()) {
    const result = results[index];
    expect(result.ok, result.error).toBe(true);
    const one = await single(request("widgets/" + module + "/" + key, cookie),
      { params: Promise.resolve({ id, module, key }) });
    expect(one.status).toBe(200);
    expect((await one.json()).data).toEqual(result.events
      ? { widget: result.widget, data: { kind: "activity_feed", events: result.events } }
      : { widget: result.widget, data: result.data, sub: result.sub });
  }
  return results;
}

it("restricts both widget routes and both activity routes before and after a membership grant", async () => {
  const context = { params: Promise.resolve({ id }) };
  expect((await batch(request("widgets/batch", "", { items }), context)).status).toBe(401);
  const empty = async () => {
    const results = await read(memberCookie);
    expect(results).toMatchObject([
      { data: { count: 0 }, sub: { count: 0 } }, { data: { groups: [] } }, { data: { records: [] } },
      { data: { series: [] } }, { data: { records: [] } }, { events: [] }, { data: { count: 0 } },
    ]);
    expect((await (await audit(request("audit", memberCookie), context)).json()).data).toEqual([]);
    expect((await (await search(request("audit-events", memberCookie), context)).json()).data).toEqual([]);
  };
  await empty();
  const all = await read(ownerCookie);
  expect(all[0]).toMatchObject({ data: { count: 3 }, sub: { count: 1 } });
  expect(all[2].data.records).toHaveLength(2);
  expect(all[4].data.records).toHaveLength(2);
  expect(all[5].events).toHaveLength(10);
  expect(all[6].data.count).toBe(1);
  const original = await search(request("audit-events?entityType=work_order", ownerCookie), context);
  expect((await original.json()).data[0].after).toMatchObject({ notes: "Historical details" });

  await assignPackPermissionGroup(id, group, member, owner);
  const some = await read(memberCookie);
  const records = await getRecords(id, "work_order", { visibilityScope: { userId: member, role: "member" } });
  expect(records.map(row => row.id)).toEqual([visible]);
  expect(some[0]).toMatchObject({ data: { count: records.length }, sub: { count: 0 } });
  expect(some[1].data.groups).toEqual([{ key: "new", count: 1 }]);
  expect(some[2].data.records).toMatchObject([{ title: "Assigned repair" }]);
  expect(some[3].data.series.map((point: { count: number }) => point.count).reduce((a: number, b: number) => a+b)).toBe(1);
  expect(some[4].data.records).toMatchObject([{ resource_name: "Field", subject_name: "Assigned repair" }]);
  expect(some[5].events).toMatchObject([{ entityId: visible, afterJson: null }]);
  expect(JSON.stringify(some)).not.toContain(hidden);
  for (const handler of [audit, search]) {
    const response = await handler(request("audit-events?limit=1", memberCookie), context);
    expect((await response.json()).data).toMatchObject([{ entityId: visible, before: null, after: null }]);
  }
  const unknown = await search(request("audit-events?entityType=unknown_entity", memberCookie), context);
  expect((await unknown.json()).data).toEqual([]);
  await removePackPermissionAssignment(id, group, member);
  await empty();
});
