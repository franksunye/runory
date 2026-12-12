import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { DEMO_PROJECT_ID, getDemoSessionMetadata } from "./demo-session";
import { provisionDemoDatabase } from "./demo-provision";
import { provisionDemoShowcase, type DemoShowcaseIdentity } from "./demo-showcase-provision";

const directory = mkdtempSync(join(tmpdir(), "runory-demo-showcase-"));
afterAll(() => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

it("enriches a real Demo coherently, resumes safely, and preserves edited records without adding identities or sending messages", async () => {
  for (const name of ["LIBSQL_AUTH_TOKEN", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "RETELL_API_KEY", "TWILIO_AUTH_TOKEN",
    "RETELL_WEBHOOK_SECRET", "RETELL_TOOL_SECRET", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP",
    "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "RESEND_API_KEY",
    "PLATFORM_MAIL_PROVIDER_URL", "RUNORY_MAIL_PROVIDER_URL", "PLATFORM_ADMIN_EMAILS", "PLATFORM_DEV_BOOTSTRAP",
    "PLATFORM_OTP_RETURN_DEV_CODE", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS",
    "RUNORY_SELF_HOST_MAIL_MODE", "RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED"]) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries({ RUNORY_DEMO_ENABLED: "true", NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID, RUNORY_DEMO_INSTANCE_ID: "integration_demo_showcase",
    RUNORY_DEMO_SHOWCASE_VERSION: "acme-service-v1", LIBSQL_URL: `file:${join(directory, "demo.db")}` })) vi.stubEnv(name, value);
  const { seedDemoFixture } = await import("./demo-fixture");
  const { seedDemoShowcase } = await import("./demo-showcase-fixture");
  const { queryAll, queryOne } = await import("./db");
  const { TABLES, businessTable } = await import("./contracts");
  const { getRecords, updateRecord } = await import("./metadata");
  await expect(provisionDemoDatabase(seedDemoFixture)).resolves.toEqual({ status: "READY" });
  const metadata = await getDemoSessionMetadata();
  const ws = metadata.workspaceId;
  // Model the already-hosted legacy copy, not only a fresh renamed fixture.
  const baseCompany = (await getRecords(ws, "company"))[0];
  const baseSite = (await getRecords(ws, "service_site"))[0];
  await updateRecord(ws, "company", String(baseCompany.id), { name: "Acme Facilities · Demo" });
  await updateRecord(ws, "service_site", String(baseSite.id), { name: "Acme Demo Service Site" });
  const baseVisits = await queryAll(`SELECT id,scheduled_start,scheduled_end FROM ${businessTable("service_visit")} WHERE workspace_id=? ORDER BY id`, [ws]);
  const originalIdentities = await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`);
  const originalMemberships = await queryAll(`SELECT * FROM ${TABLES.workspaceMemberships} ORDER BY id`);
  let identity!: DemoShowcaseIdentity;
  let firstCounts: Record<string, number> = {};
  let fixtureFailure: unknown;
  await expect(provisionDemoShowcase(async current => {
    identity = current;
    const before = await queryAll(`SELECT * FROM ${businessTable("company")} ORDER BY id`);
    await expect(seedDemoShowcase({ ...current, showcaseLease: "wrong-lease" })).rejects.toThrow("Demo showcase validation failed");
    await expect(seedDemoShowcase({ ...current, workspaceId: "ws_wrong" })).rejects.toThrow("Demo showcase validation failed");
    expect(await queryAll(`SELECT * FROM ${businessTable("company")} ORDER BY id`)).toEqual(before);
    try { firstCounts = await seedDemoShowcase(current); }
    catch (error) { fixtureFailure = error; throw error; }
    throw new Error("Interrupt after completed data but before ready receipt");
  })).rejects.toMatchObject({ code: "FAILED" });
  if (fixtureFailure) throw fixtureFailure;
  expect(firstCounts).toEqual({ customers: 10, technicians: 5, workOrders: 25, visits: 20, quotes: 5, invoices: 2, calls: 5, fieldRecords: 4, reportDrafts: 4 });
  expect((await getRecords(ws, "quote")).every(row => !String(row.title).includes("Demo"))).toBe(true);
  expect((await getRecords(ws, "company", { filters: { domain: "northline.runory.invalid" } }))[0].name).toBe("Northline Property Services");

  const customCompany = (await getRecords(ws, "company", { filters: { domain: "cedar.runory.invalid" } }))[0];
  const customOrder = (await getRecords(ws, "work_order", { filters: { work_order_number: "WO-ACME-113" } }))[0];
  await updateRecord(ws, "company", String(customCompany.id), { name: "Cedar Works — customer-edited name", domain: "cedar-updated.runory.invalid" });
  await updateRecord(ws, "work_order", String(customOrder.id), { title: "Owner reviewed: extraction motor repair" });
  const editedSite = (await getRecords(ws, "service_site", { filters: { company_id: String(customCompany.id) } }))[0];
  const editedContact = (await getRecords(ws, "contact", { filters: { primary_company_id: String(customCompany.id) } }))[0];
  await updateRecord(ws, "service_site", String(editedSite.id), { address: "20 Foundry Street — updated entrance" });
  await updateRecord(ws, "contact", String(editedContact.id), { phone: "+12025550199" });
  const { createRequestContext } = await import("./context");
  const { getFieldHandoff, actOnFieldHandoff } = await import("./field-handoff");
  const owner = createRequestContext({ workspaceId: ws, organizationId: identity.organizationId, organizationRole: "owner", workspaceRole: "admin",
    principal: { userId: identity.roleUsers.owner, email: null, displayName: "Alex Morgan", authMethod: "session" } });
  const handoff = await getFieldHandoff(owner, String(customOrder.id));
  const source = handoff.sources.find(item => item.draft)!;
  await actOnFieldHandoff(owner, String(customOrder.id), { action: "save", submissionId: source.submissionId,
    expectedVersion: source.draft!.version, summary: "Owner-reviewed repair summary; keep this text.", resolution: "Approved field findings for internal review." });
  const snapshot = async () => ({
    companies: await queryAll(`SELECT * FROM ${businessTable("company")} ORDER BY id`),
    contacts: await queryAll(`SELECT * FROM ${businessTable("contact")} ORDER BY id`),
    sites: await queryAll(`SELECT * FROM ${businessTable("service_site")} ORDER BY id`),
    orders: await queryAll(`SELECT * FROM ${businessTable("work_order")} ORDER BY id`),
    visits: await queryAll(`SELECT * FROM ${businessTable("service_visit")} ORDER BY id`),
    quotes: await queryAll(`SELECT * FROM ${businessTable("quote")} ORDER BY id`),
    invoices: await queryAll(`SELECT * FROM ${businessTable("invoice")} ORDER BY id`),
    drafts: await queryAll(`SELECT * FROM ${TABLES.fieldReportDrafts} ORDER BY submission_id`),
    executions: await queryAll(`SELECT * FROM ${TABLES.commandExecutions} ORDER BY id`),
    submissions: await queryAll(`SELECT * FROM ${TABLES.formSubmissions} ORDER BY id`),
  });
  const beforeRetry = await snapshot();
  let retried: Awaited<ReturnType<typeof provisionDemoShowcase>> | undefined;
  fixtureFailure = undefined;
  try { retried = await provisionDemoShowcase(async current => {
    try { return await seedDemoShowcase(current); }
    catch (error) { fixtureFailure = error; throw error; }
  }); } catch (error) { throw fixtureFailure ?? error; }
  expect(retried).toEqual({ status: "READY", counts: firstCounts });
  expect(await snapshot()).toEqual(beforeRetry);
  expect(await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`)).toEqual(originalIdentities);
  expect(await queryAll(`SELECT * FROM ${TABLES.workspaceMemberships} ORDER BY id`)).toEqual(originalMemberships);
  const afterBase = await queryAll(`SELECT id,scheduled_start,scheduled_end FROM ${businessTable("service_visit")} WHERE workspace_id=? AND id IN (?,?) ORDER BY id`, [ws, ...baseVisits.map(row => String(row.id))]);
  expect(afterBase).toEqual(baseVisits);

  const technicianRows = await queryAll<{ user_id: string | null; resource_user_id: string | null }>(
    `SELECT t.user_id,r.user_id AS resource_user_id FROM ${businessTable("technician")} t JOIN ${TABLES.resources} r ON r.workspace_id=t.workspace_id AND r.id=t.resource_id WHERE t.workspace_id=?`, [ws]);
  expect(technicianRows.filter(row => row.user_id === null && row.resource_user_id === null)).toHaveLength(4);
  expect(technicianRows.filter(row => row.user_id === identity.roleUsers.technician && row.resource_user_id === identity.roleUsers.technician)).toHaveLength(1);
  const scheduleOnly = await queryAll<{ status: string }>(`SELECT v.status FROM ${businessTable("service_visit")} v JOIN ${businessTable("technician")} t ON t.workspace_id=v.workspace_id AND t.id=v.technician_id WHERE v.workspace_id=? AND t.user_id IS NULL`, [ws]);
  expect(scheduleOnly).toHaveLength(14);
  expect(scheduleOnly.every(row => row.status === "scheduled")).toBe(true);
  const showcaseVisits = await queryAll<{ scheduled_start: string; company_id: string; asset_company: string; site_company: string; status: string }>(
    `SELECT v.scheduled_start,w.company_id,a.company_id AS asset_company,s.company_id AS site_company,w.status FROM ${businessTable("service_visit")} v
      JOIN ${businessTable("work_order")} w ON w.workspace_id=v.workspace_id AND w.id=v.work_order_id
      JOIN ${businessTable("asset")} a ON a.workspace_id=w.workspace_id AND a.id=w.asset_id
      JOIN ${businessTable("service_site")} s ON s.workspace_id=w.workspace_id AND s.id=w.service_site_id
      WHERE w.workspace_id=? AND w.work_order_number LIKE 'WO-ACME-%'`, [ws]);
  expect(showcaseVisits).toHaveLength(18);
  expect(showcaseVisits.every(row => row.company_id === row.asset_company && row.company_id === row.site_company)).toBe(true);
  expect(showcaseVisits.filter(row => new Date(Date.parse(row.scheduled_start) + 8 * 3_600_000).toISOString().slice(0, 10) === identity.showcaseDate)).toHaveLength(12);
  expect(showcaseVisits.filter(row => row.status === "completed")).toHaveLength(3);
  expect(showcaseVisits.filter(row => row.status === "in_progress")).toHaveLength(1);
  const invoices = await queryAll<{ status: string; amount_paid_minor: number; balance_due_minor: number; total_minor: number; order_status: string; currency: string }>(
    `SELECT i.status,i.amount_paid_minor,i.balance_due_minor,i.total_minor,i.currency,w.status AS order_status FROM ${businessTable("invoice")} i JOIN ${businessTable("work_order")} w ON w.workspace_id=i.workspace_id AND w.id=i.work_order_id WHERE i.workspace_id=?`, [ws]);
  expect(invoices).toHaveLength(2);
  expect(invoices.every(row => row.status === "issued" && row.amount_paid_minor === 0 && row.balance_due_minor === row.total_minor && row.order_status === "completed" && row.currency === "USD")).toBe(true);
  expect(invoices.map(row => row.total_minor).sort((a,b) => a-b)).toEqual([48500, 72000]);
  const quotes = await queryAll<{ status: string; grand_total: number; line_total: number }>(`SELECT q.status,q.grand_total,SUM(l.line_total) AS line_total FROM ${businessTable("quote")} q JOIN ${businessTable("quote_line")} l ON l.workspace_id=q.workspace_id AND l.quote_id=q.id WHERE q.workspace_id=? GROUP BY q.id`, [ws]);
  expect(quotes.map(row => row.status).sort()).toEqual(["draft", "draft", "draft", "in_review", "in_review"]);
  expect(quotes.every(row => row.grand_total === row.line_total && row.grand_total > 0)).toBe(true);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.outboxMessages} WHERE message_type='message_delivery.email'`))?.count)).toBe(0);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.authIdentities}`))?.count)).toBe(0);
  expect((await getRecords(ws, "contact")).every(row => !row.email)).toBe(true);
  expect((await getRecords(ws, "company")).every(row => String(row.domain).endsWith(".runory.invalid"))).toBe(true);
  expect((await getDemoSessionMetadata()).showcaseDate).toBe(identity.showcaseDate);
  const rerun = vi.fn(seedDemoShowcase);
  await expect(provisionDemoShowcase(rerun)).resolves.toEqual({ status: "ALREADY_READY", counts: firstCounts });
  expect(rerun).not.toHaveBeenCalled();
}, 120_000);
