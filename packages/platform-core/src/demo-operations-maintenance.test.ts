import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { DEMO_PROJECT_ID, getDemoSessionMetadata } from "./demo-session";
import { provisionDemoDatabase } from "./demo-provision";
import { DEMO_OPERATIONS_VERSION, provisionDemoShowcase } from "./demo-showcase-provision";
import { DEMO_IMPORT_TABLE, demoBusinessDate, refreshDemoOperatingWindow, type DemoOperatingIdentity } from "./demo-operations-maintenance";

const directory = mkdtempSync(join(tmpdir(), "runory-demo-operating-"));
afterAll(() => {
  globalThis.__platformDb?.close(); globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined; globalThis.__platformMigrationsRun = undefined;
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); rmSync(directory, { recursive: true, force: true });
});

it("does not open ordinary Cloud or a v1-only Demo for ongoing sample activity", async () => {
  const path = join(directory, "not-opened.db");
  for (const env of [{ RUNORY_DEMO_ENABLED: "false", RUNORY_DEMO_SHOWCASE_VERSION: DEMO_OPERATIONS_VERSION },
    { RUNORY_DEMO_ENABLED: "true", RUNORY_DEMO_SHOWCASE_VERSION: "acme-service-v1" }])
    await expect(refreshDemoOperatingWindow({ ...env, LIBSQL_URL: `file:${path}` })).resolves.toEqual({ status: "SKIPPED" });
  expect(existsSync(path)).toBe(false);
});

it("imports connected 90-day history without rewriting v1, and refreshes one bounded day safely", async () => {
  for (const name of ["LIBSQL_AUTH_TOKEN", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "RETELL_API_KEY", "TWILIO_AUTH_TOKEN",
    "RETELL_WEBHOOK_SECRET", "RETELL_TOOL_SECRET", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP",
    "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "RESEND_API_KEY",
    "PLATFORM_MAIL_PROVIDER_URL", "RUNORY_MAIL_PROVIDER_URL", "PLATFORM_ADMIN_EMAILS", "PLATFORM_DEV_BOOTSTRAP",
    "PLATFORM_OTP_RETURN_DEV_CODE", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS",
    "RUNORY_SELF_HOST_MAIL_MODE", "RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED"]) vi.stubEnv(name, undefined);
  for (const [key, value] of Object.entries({ RUNORY_DEMO_ENABLED: "true", NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID, RUNORY_DEMO_INSTANCE_ID: "integration_operating_demo",
    RUNORY_DEMO_SHOWCASE_VERSION: "acme-service-v1", LIBSQL_URL: `file:${join(directory, "operating.db")}` })) vi.stubEnv(key, value);
  const { seedDemoFixture } = await import("./demo-fixture");
  const { seedDemoShowcase } = await import("./demo-showcase-fixture");
  const operations = await import("./demo-showcase-operations");
  const { execute, queryAll, queryOne } = await import("./db");
  const { TABLES, businessTable } = await import("./contracts");
  const { getRecords, updateRecord, deleteRecord } = await import("./metadata");
  await provisionDemoDatabase(seedDemoFixture); await provisionDemoShowcase(seedDemoShowcase);
  const metadata = await getDemoSessionMetadata(), ws = metadata.workspaceId;
  const edited = (await getRecords(ws, "company", { filters: { domain: "cedar.runory.invalid" } }))[0];
  await updateRecord(ws, "company", String(edited.id), { name: "Cedar Works — owner reviewed", domain: "changed-by-owner.runory.invalid" });
  const v1Receipt = await queryAll("SELECT * FROM runory_demo_showcase");
  const allSnapshot = async () => Object.fromEntries(await Promise.all([
    "company", "contact", "service_site", "asset", "technician", "work_order", "service_visit", "quote", "quote_line", "invoice", "voice_call", "voice_follow_up", "task", "deal", "product_service", "price_book", "price_book_item",
  ].map(async object => [object, await queryAll(`SELECT * FROM ${businessTable(object)} WHERE workspace_id=? ORDER BY id`, [ws])] as const)));
  const before = await allSnapshot();
  const originalUsers = await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`);
  const originalMembers = await queryAll(`SELECT * FROM ${TABLES.workspaceMemberships} ORDER BY id`);
  const originalPermissionAssignments = await queryAll<{ id: string }>(`SELECT * FROM ${TABLES.packPermissionAssignments} ORDER BY id`);
  vi.stubEnv("RUNORY_DEMO_SHOWCASE_VERSION", DEMO_OPERATIONS_VERSION);
  expect(await refreshDemoOperatingWindow()).toEqual({ status: "SKIPPED" });
  expect(await queryAll("SELECT name FROM sqlite_master WHERE name='runory_demo_operating_window'")).toHaveLength(0);
  expect(await allSnapshot()).toEqual(before);
  let fixtureError: unknown;
  const populate = async (identity: Parameters<typeof seedDemoShowcase>[0]) => {
    try { return await seedDemoShowcase(identity); } catch (error) { fixtureError = error; throw error; }
  };
  const importStarted = new Date().toISOString();
  let upgraded: Awaited<ReturnType<typeof provisionDemoShowcase>>;
  try { upgraded = await provisionDemoShowcase(populate); } catch (error) { throw fixtureError ?? error; }
  expect(upgraded.status).toBe("READY");
  expect(upgraded.counts).toMatchObject({ customers: 32, contacts: 32, technicians: 5,
    products: 12, priceBooks: 2, priceBookItems: 24, calls: 15 });
  expect(upgraded.counts!.visits).toBeGreaterThanOrEqual(180); expect(upgraded.counts!.visits).toBeLessThanOrEqual(220);
  expect(upgraded.counts!.tasks).toBeGreaterThanOrEqual(85); expect(upgraded.counts!.tasks).toBeLessThanOrEqual(100);
  expect(upgraded.counts!.deals).toBeGreaterThanOrEqual(28); expect(upgraded.counts!.deals).toBeLessThanOrEqual(32);
  expect(upgraded.counts!.quotes).toBeGreaterThanOrEqual(27); expect(upgraded.counts!.quotes).toBeLessThanOrEqual(32);
  const afterUpgrade = await allSnapshot();
  for (const [object, rows] of Object.entries(before)) expect(afterUpgrade[object]).toEqual(expect.arrayContaining(rows));
  expect(await queryAll("SELECT * FROM runory_demo_showcase WHERE version='acme-service-v1'")).toEqual(v1Receipt);
  expect(await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`)).toEqual(originalUsers);
  expect(await queryAll(`SELECT * FROM ${TABLES.workspaceMemberships} ORDER BY id`)).toEqual(originalMembers);
  const permissions = await queryAll<{ id: string; user_id: string; group_id: string }>(`SELECT * FROM ${TABLES.packPermissionAssignments} ORDER BY id`);
  expect(permissions).toEqual(expect.arrayContaining(originalPermissionAssignments));
  const extraPermissions = permissions.filter(item => !originalPermissionAssignments.some(old => old.id === item.id));
  expect(extraPermissions).toHaveLength(1);
  const ownerGroup = await queryOne<{ group_key: string; user_id: string }>(`SELECT g.group_key,a.user_id FROM ${TABLES.packPermissionAssignments} a
    JOIN ${TABLES.packPermissionGroups} g ON a.group_id=g.id JOIN ${TABLES.organizationMemberships} m ON m.user_id=a.user_id
    WHERE a.id=? AND m.role='owner'`, [extraPermissions[0].id]);
  expect(ownerGroup?.group_key).toBe("sales_manager");
  const state = await queryOne<{ initial_date: string; last_completed_date: string }>("SELECT * FROM runory_demo_operating_window");
  expect(state?.last_completed_date).toBe(state?.initial_date);
  const initialDate = state!.initial_date;
  const distributed = await queryAll<{ day: string; count: number }>(`SELECT substr(datetime(start_at,'+8 hours'),1,10) AS day,COUNT(*) AS count
    FROM ${TABLES.scheduleEntries} WHERE workspace_id=? GROUP BY day`, [ws]);
  expect(distributed.length).toBeGreaterThanOrEqual(75);
  expect(distributed.filter(day => day.count >= 3).length).toBeGreaterThanOrEqual(18);
  const overlap = await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.scheduleEntries} a JOIN ${TABLES.scheduleEntries} b
    ON a.workspace_id=b.workspace_id AND a.resource_id=b.resource_id AND a.id<b.id AND a.start_at<b.end_at AND a.end_at>b.start_at
    WHERE a.workspace_id=? AND a.status!='cancelled' AND b.status!='cancelled'`, [ws]);
  expect(Number(overlap?.count)).toBe(0);
  const newQuotes = (await getRecords(ws, "quote", { limit: 1000 })).filter(row => row.title && String(row.title).includes("equipment care"));
  expect(newQuotes).toHaveLength(3); expect(newQuotes.every(row => row.valid_until && row.price_book_id && row.deal_id)).toBe(true);
  expect((await getRecords(ws, "invoice")).every(row => row.status === "issued" && row.amount_paid_minor === 0)).toBe(true);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.outboxMessages} WHERE message_type='message_delivery.email'`))?.count)).toBe(0);

  // The dashboard's real source rows cover history, including multiple recent
  // buckets in every visible trend. There are no fake frontend chart series.
  for (const object of ["company", "work_order", "deal", "quote"]) {
    const history = await queryOne<{ days: number; oldest: string; newest: string; recent_days: number }>(`SELECT COUNT(DISTINCT DATE(r.created_at)) AS days,
      MIN(r.created_at) AS oldest,MAX(r.created_at) AS newest,
      COUNT(DISTINCT CASE WHEN r.created_at>=? THEN DATE(r.created_at) END) AS recent_days
      FROM ${businessTable(object)} r JOIN ${DEMO_IMPORT_TABLE} p ON p.record_id=r.id AND p.workspace_id=r.workspace_id AND p.object_key=?
      WHERE r.workspace_id=?`, [new Date(Date.now() - 14 * 86_400_000).toISOString(), object, ws]);
    expect(history!.days).toBeGreaterThanOrEqual(object === "work_order" ? 50 : 18);
    expect(Date.parse(history!.oldest)).toBeLessThan(Date.now() - 79 * 86_400_000);
    expect(history!.recent_days).toBeGreaterThanOrEqual(3);
    expect(Date.parse(history!.newest)).toBeLessThanOrEqual(Date.now());
  }
  const badVisitDates = await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${businessTable("work_order")} w
    JOIN ${DEMO_IMPORT_TABLE} p ON p.workspace_id=w.workspace_id AND p.object_key='work_order' AND p.record_id=w.id
    JOIN ${businessTable("company")} c ON c.workspace_id=w.workspace_id AND c.id=w.company_id
    JOIN ${businessTable("service_visit")} v ON v.workspace_id=w.workspace_id AND v.work_order_id=w.id
    WHERE w.workspace_id=? AND (c.created_at>w.created_at OR w.created_at>v.created_at OR v.created_at>v.scheduled_start
      OR (w.status='completed' AND (v.status!='completed' OR v.actual_start<v.scheduled_start OR v.actual_end<v.actual_start
        OR v.actual_end>v.scheduled_end OR w.completed_at!=v.actual_end OR w.updated_at!=w.completed_at)))`, [ws]);
  expect(Number(badVisitDates?.count)).toBe(0);
  const badSalesDates = await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${businessTable("quote")} q
    JOIN ${DEMO_IMPORT_TABLE} p ON p.workspace_id=q.workspace_id AND p.object_key='quote' AND p.record_id=q.id
    JOIN ${businessTable("deal")} d ON d.workspace_id=q.workspace_id AND d.id=q.deal_id
    JOIN ${businessTable("company")} c ON c.workspace_id=q.workspace_id AND c.id=q.company_id
    LEFT JOIN ${businessTable("work_order")} w ON w.workspace_id=q.workspace_id AND w.id=q.work_order_id
    WHERE q.workspace_id=? AND (c.created_at>d.created_at OR d.created_at>q.created_at OR (q.status='converted' AND
      (q.created_at>q.approved_at OR q.approved_at>q.accepted_at OR q.accepted_at>w.created_at OR d.stage!='won' OR w.status!='completed')))`, [ws]);
  expect(Number(badSalesDates?.count)).toBe(0);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${businessTable("invoice")} i
    JOIN ${DEMO_IMPORT_TABLE} p ON p.workspace_id=i.workspace_id AND p.object_key='invoice' AND p.record_id=i.id
    JOIN ${businessTable("work_order")} w ON w.workspace_id=i.workspace_id AND w.id=i.work_order_id
    WHERE i.workspace_id=? AND (i.issued_at<w.completed_at OR i.due_at<i.issued_at OR i.created_at!=i.issued_at OR i.amount_paid_minor!=0)`, [ws]))?.count)).toBe(0);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.workItems} i
    JOIN ${businessTable("quote")} q ON q.id=i.subject_id AND q.workspace_id=i.workspace_id
    JOIN ${DEMO_IMPORT_TABLE} p ON p.workspace_id=q.workspace_id AND p.object_key='quote' AND p.record_id=q.id
    WHERE i.workspace_id=? AND i.subject_type='quote' AND q.status='converted' AND i.status IN ('ready','active')`, [ws]))?.count)).toBe(0);
  const dayLoads = await queryAll<{ weekend: number; average: number }>(`SELECT weekend,AVG(n) AS average FROM (
    SELECT strftime('%w',datetime(v.scheduled_start,'+8 hours')) IN ('0','6') AS weekend,substr(v.scheduled_start,1,10) AS day,COUNT(*) AS n
    FROM ${businessTable("service_visit")} v JOIN ${DEMO_IMPORT_TABLE} p ON p.record_id=v.id AND p.workspace_id=v.workspace_id AND p.object_key='service_visit'
    WHERE v.workspace_id=? AND v.scheduled_start<? GROUP BY day) GROUP BY weekend`, [ws, importStarted]);
  expect(dayLoads.find(item => item.weekend === 1)!.average).toBeLessThan(dayLoads.find(item => item.weekend === 0)!.average);
  const importLedger = await queryAll<{ imported_at: string }>(`SELECT * FROM ${DEMO_IMPORT_TABLE} ORDER BY object_key,record_id`);
  expect(importLedger.every(item => item.imported_at >= importStarted)).toBe(true);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.auditLogs} a
    JOIN ${DEMO_IMPORT_TABLE} p ON p.record_id=a.entity_id AND p.workspace_id=a.workspace_id
    WHERE a.workspace_id=? AND a.created_at<?`, [ws, importStarted]))?.count)).toBe(0);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.formSubmissions} f
    JOIN ${DEMO_IMPORT_TABLE} p ON p.record_id=f.subject_id AND p.workspace_id=f.workspace_id AND p.object_key='service_visit'
    WHERE f.workspace_id=? AND (f.created_at<? OR f.submitted_at<?)`, [ws, importStarted, importStarted]))?.count)).toBe(0);

  // Repeat after a simulated interrupted build. Owner-edited fields and a
  // deliberately deleted sample are retained, not refreshed from defaults.
  const boundOrders = await queryAll<{ record_id: string }>("SELECT record_id FROM runory_demo_showcase_records WHERE version=? AND object_key='work_order' ORDER BY fixture_key", [DEMO_OPERATIONS_VERSION]);
  await updateRecord(ws, "work_order", boundOrders[0].record_id, { title: "Owner customised this scheduled job" });
  await deleteRecord(ws, "work_order", boundOrders[1].record_id);
  await execute("UPDATE runory_demo_showcase SET status='pending',lease=NULL WHERE version=?", [DEMO_OPERATIONS_VERSION]);
  const beforeRetry = await allSnapshot(); fixtureError = undefined;
  try { await provisionDemoShowcase(populate); } catch (error) { throw fixtureError ?? error; }
  expect(await allSnapshot()).toEqual(beforeRetry);
  expect(await queryAll(`SELECT * FROM ${DEMO_IMPORT_TABLE} ORDER BY object_key,record_id`)).toEqual(importLedger);
  expect(await queryAll(`SELECT * FROM ${TABLES.packPermissionAssignments} ORDER BY id`)).toEqual(permissions);
  expect(await refreshDemoOperatingWindow()).toEqual({ status: "CURRENT", operatingDate: initialDate });
  expect(await allSnapshot()).toEqual(beforeRetry);

  // Pause after lease acquisition to prove a concurrent first entry is busy.
  const nextDate = new Date(Date.parse(`${initialDate}T12:00:00+08:00`) + 86_400_000);
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(nextDate);
  const refreshDay = demoBusinessDate();
  let started!: () => void, resume!: () => void;
  const acquired = new Promise<void>(resolve => { started = resolve; });
  const released = new Promise<void>(resolve => { resume = resolve; });
  const realAppend = operations.appendDemoOperatingDay;
  let oldIdentity!: DemoOperatingIdentity;
  const appendSpy = vi.spyOn(operations, "appendDemoOperatingDay").mockImplementationOnce(async identity => {
    oldIdentity = identity; started(); await released; return realAppend(identity);
  });
  const first = refreshDemoOperatingWindow(); await acquired;
  expect((await refreshDemoOperatingWindow()).status).toBe("BUSY");
  resume(); const refreshed = await first;
  expect(refreshed).toMatchObject({ status: "REFRESHED", operatingDate: refreshDay });
  expect(refreshed.addedVisits).toBeLessThanOrEqual(5);
  expect(refreshed.addedVisits).toBeGreaterThanOrEqual(2);
  // Preloaded appointments can move a morning slot past noon. Check
  // both linked records against the operating clock, including that an
  // upcoming Visit has not been marked complete in advance.
  async function readRefreshPair(day: string) {
    const rows = await queryAll<{ key: string; status: string; visit_status: string; scheduled_end: string }>(
      `SELECT b.fixture_key AS key, w.status, v.status AS visit_status, v.scheduled_end
       FROM ${businessTable("work_order")} w
       JOIN runory_demo_showcase_records b ON b.workspace_id=w.workspace_id AND b.record_id=w.id
       JOIN ${businessTable("service_visit")} v ON v.workspace_id=w.workspace_id AND v.work_order_id=w.id
       WHERE b.version=? AND b.fixture_key IN (?,?) ORDER BY b.fixture_key`,
      [DEMO_OPERATIONS_VERSION, `service:${day}:0`, `service:${day}:1`]);
    expect(rows.map(row => row.key)).toEqual([`service:${day}:0`, `service:${day}:1`]);
    for (const row of rows) {
      const end = Date.parse(row.scheduled_end);
      expect(Number.isFinite(end)).toBe(true);
      expect([row.status, row.visit_status]).toEqual(end <= Date.now()
        ? ["completed", "completed"] : ["planned", "scheduled"]);
    }
    return rows.map(row => row.status);
  }
  await readRefreshPair(refreshDay);
  appendSpy.mockRestore();
  const afterDay = await allSnapshot();
  expect(await refreshDemoOperatingWindow()).toEqual({ status: "CURRENT", operatingDate: refreshDay });
  expect(await allSnapshot()).toEqual(afterDay);

  // A long gap gets this bounded operating day and +7/+14-day bookings,
  // without replaying every day that nobody opened the Demo.
  vi.setSystemTime(new Date(nextDate.getTime() + 90 * 86_400_000));
  const gapDay = demoBusinessDate();
  const beforeGap = await allSnapshot();
  const priorVisits = (await getRecords(ws, "service_visit", { limit: 1000 })).length;
  expect(await refreshDemoOperatingWindow()).toEqual({ status: "REFRESHED", operatingDate: gapDay, addedVisits: 5 });
  expect((await getRecords(ws, "service_visit", { limit: 1000 })).length).toBe(priorVisits + 5);
  // No preloaded bookings occupy the two morning slots this far out.
  expect(await readRefreshPair(gapDay)).toEqual(["completed", "completed"]);
  const afterGap = await allSnapshot();
  const rowGrowth = Object.keys(beforeGap).reduce((sum, object) => sum + afterGap[object].length - beforeGap[object].length, 0);
  expect(rowGrowth).toBeLessThanOrEqual(22);
  for (const object of ["company", "deal", "quote"]) expect(afterGap[object].length - beforeGap[object].length).toBeLessThanOrEqual(1);
  const futureDate = (offset: number) => new Date(Date.parse(`${gapDay}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const gapDates = await queryAll<{ date: string }>(`SELECT DISTINCT substr(datetime(v.scheduled_start,'+8 hours'),1,10) AS date
    FROM ${businessTable("service_visit")} v JOIN runory_demo_showcase_records b ON b.record_id=v.work_order_id AND b.workspace_id=v.workspace_id
    WHERE b.version=? AND b.fixture_key IN (?,?,?,?,?) ORDER BY date`, [DEMO_OPERATIONS_VERSION,
    `service:${gapDay}:0`, `service:${gapDay}:1`, `service:${gapDay}:2`, `service:${futureDate(7)}:3`, `service:${futureDate(14)}:4`]);
  expect(gapDates.map(row => row.date)).toEqual([gapDay, futureDate(7), futureDate(14)]);
  const beforeStale = await allSnapshot();
  await expect(realAppend({ ...oldIdentity, operatingDate: gapDay })).rejects.toMatchObject({ code: "BUSY" });
  expect(await allSnapshot()).toEqual(beforeStale);

  // An interrupted receipt after records commit resumes from their bindings.
  vi.setSystemTime(new Date(nextDate.getTime() + 91 * 86_400_000));
  const failureSpy = vi.spyOn(operations, "appendDemoOperatingDay").mockImplementationOnce(async identity => { await realAppend(identity); throw new Error("private provider detail"); });
  await expect(refreshDemoOperatingWindow()).rejects.toThrow("Demo showcase refused (FAILED).");
  failureSpy.mockRestore();
  const failureRows = await allSnapshot();
  expect(await refreshDemoOperatingWindow()).toEqual({ status: "REFRESHED", operatingDate: demoBusinessDate(), addedVisits: 0 });
  expect(await allSnapshot()).toEqual(failureRows);
  expect(await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`)).toEqual(originalUsers);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.outboxMessages} WHERE message_type='message_delivery.email'`))?.count)).toBe(0);
  const wrongEnvironment = { ...process.env, VERCEL_PROJECT_ID: "another-project" };
  await expect(refreshDemoOperatingWindow(wrongEnvironment)).rejects.toMatchObject({ code: "CONFIGURATION" });
  expect(await allSnapshot()).toEqual(failureRows);

  vi.setSystemTime(new Date(nextDate.getTime() + 92 * 86_400_000));
  const recoveryDay = demoBusinessDate();
  await execute("UPDATE runory_demo_operating_window SET lease='expired-worker',lease_expires_at=?,target_date=?", [Date.now() - 1, recoveryDay]);
  expect((await refreshDemoOperatingWindow()).status).toBe("REFRESHED");
  const afterRecovery = await allSnapshot();
  await expect(realAppend({ ...oldIdentity, operatingDate: recoveryDay, operatingLease: "expired-worker" })).rejects.toMatchObject({ code: "BUSY" });
  expect(await allSnapshot()).toEqual(afterRecovery);
  const beforeWrongRole = await queryAll("SELECT * FROM runory_demo_operating_window");
  await execute(`UPDATE ${TABLES.workspaceMemberships} SET role='admin' WHERE workspace_id=? AND user_id=?`, [ws, oldIdentity.roleUsers.viewer]);
  await expect(refreshDemoOperatingWindow()).rejects.toMatchObject({ code: "INSTANCE_MISMATCH" });
  expect(await queryAll("SELECT * FROM runory_demo_operating_window")).toEqual(beforeWrongRole);
  expect(await allSnapshot()).toEqual(afterRecovery);
  await execute(`UPDATE ${TABLES.workspaceMemberships} SET role='viewer' WHERE workspace_id=? AND user_id=?`, [ws, oldIdentity.roleUsers.viewer]);

  // Ordinary reviewers may remove original v1 samples as well as v2 rows.
  // Maintenance must use remaining valid customers/resources, never depend
  // permanently on WO-ACME-101 or silently resurrect a deleted technician.
  const removed = await queryAll<{ object_key: string; record_id: string }>(`SELECT object_key,record_id FROM runory_demo_showcase_records
    WHERE workspace_id=? AND version='acme-service-v1' AND fixture_key IN (?,?,?)`, [ws,
    "work_order:work_order_number:WO-ACME-101", "asset:serial_number:ACME-CEDAR-001", "technician:email:mia-torres@runory.invalid"]);
  expect(removed).toHaveLength(3);
  const fixedTech = (await getRecords(ws, "technician", { filters: { user_id: oldIdentity.roleUsers.technician } }))[0];
  removed.push({ object_key: "technician", record_id: String(fixedTech.id) });
  for (const item of removed) await deleteRecord(ws, item.object_key, item.record_id);
  const deletedRows = await Promise.all(removed.map(item => queryOne(`SELECT * FROM ${businessTable(item.object_key)} WHERE workspace_id=? AND id=?`, [ws, item.record_id])));
  vi.setSystemTime(new Date(nextDate.getTime() + 93 * 86_400_000));
  expect((await refreshDemoOperatingWindow()).status).toBe("REFRESHED");
  expect(await Promise.all(removed.map(item => queryOne(`SELECT * FROM ${businessTable(item.object_key)} WHERE workspace_id=? AND id=?`, [ws, item.record_id])))).toEqual(deletedRows);
  expect(await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`)).toEqual(originalUsers);
  expect(await queryAll(`SELECT * FROM ${TABLES.workspaceMemberships} ORDER BY id`)).toEqual(originalMembers);
  expect(await queryAll(`SELECT * FROM ${TABLES.packPermissionAssignments} ORDER BY id`)).toEqual(permissions);

  // No available sample resource is a clear, recoverable defer. It does not
  // create replacement profiles, append unrelated rows, or weaken identity.
  for (const technician of await getRecords(ws, "technician", { limit: 100 })) await deleteRecord(ws, "technician", String(technician.id));
  const noResourceSnapshot = await allSnapshot();
  vi.setSystemTime(new Date(nextDate.getTime() + 94 * 86_400_000));
  await expect(refreshDemoOperatingWindow()).rejects.toMatchObject({ code: "NO_SAMPLE_RESOURCES" });
  expect(await allSnapshot()).toEqual(noResourceSnapshot);
  expect(await queryOne("SELECT lease,last_error_code FROM runory_demo_operating_window")).toEqual({ lease: null, last_error_code: "NO_SAMPLE_RESOURCES" });
}, 120_000);
