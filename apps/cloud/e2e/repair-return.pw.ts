import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import {
  chooseLookup, clickAndAwaitPost, createCustomerParties, expectRecordStatus,
  fillField, getRecord, saveFormAndWaitForCreate, selectField, uniqueDispatchWindow,
} from "./_helpers";

// Opt-in local production build. Start Next on 127.0.0.1:3210 with the
// same isolated file DB and custom mail URL as this test. The release
// suite's dev personas cannot exercise this authentication path.
test.skip(process.env.RUNORY_TEST_REPAIR_EMAIL !== "1", "Requires the isolated production-mode mail fixture");
test.use({ trace: "off", screenshot: "off", video: "off" });

test("a new owner books a repair, signs out and finds the same visit after email sign-in", async ({ page, baseURL }) => {
  test.setTimeout(210_000);
  expect(baseURL).toBe("http://127.0.0.1:3210");
  expect(process.env.PLATFORM_MAIL_PROVIDER_URL).toBe("http://127.0.0.1:3211/mail");
  expect(process.env.LIBSQL_URL).toMatch(/^file:/);
  expect(process.env.LIBSQL_URL).toBe(process.env.RUNORY_VERIFICATION_DATABASE_URL);
  expect(process.env.PLATFORM_DEV_BOOTSTRAP).toBe("false");

  const name = "independentrepairbusinessowner" + Date.now();
  const email = name + "@example.test";
  const title = "First repair " + Date.now();
  let deliveries = 0;
  let code = "";
  const inbox = createServer(async (request, response) => {
    try {
      let body = "";
      for await (const chunk of request) body += chunk;
      const mail = JSON.parse(body);
      if (mail.to !== email || request.url !== "/mail") throw new Error("Unexpected mail");
      code = mail.text.match(/[0-9]{6}/)?.[0] ?? "";
      deliveries++;
      response.writeHead(200).end("{}");
    } catch { response.writeHead(400).end(); }
  });
  await new Promise<void>((resolve, reject) => {
    inbox.once("error", reject);
    inbox.listen(3211, "127.0.0.1", resolve);
  });

  const submit = page.locator("form button[type=submit]");
  const logout = page.getByRole("button", { name: "Log out", exact: true });
  const workspace = page.getByRole("button").filter({ has: page.locator("h3") });
  async function login(first: boolean) {
    await page.locator("#email").fill(email);
    code = "";
    const request = page.waitForResponse(r => r.url().endsWith("/api/auth/request-otp"));
    await submit.click();
    const sent = await (await request).json();
    expect(sent.success).toBe(true);
    expect("devCode" in sent.data).toBe(false);
    expect(code.length).toBe(6);
    if (first) {
      await page.locator("#code").fill(code === "111111" ? "222222" : "111111");
      const wrong = page.waitForResponse(r => r.url().endsWith("/api/auth/verify-otp"));
      await submit.click();
      expect((await (await wrong).json()).success).toBe(false);
    }
    await page.locator("#code").fill(code);
    await submit.click();
    await expect(page).toHaveURL(first ? /dashboard\?starter=repair$/ : /dashboard$/);
    await expect(workspace).toContainText(name);
    await expect(logout).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    const me = (await (await page.request.get("/api/auth/me")).json()).data;
    expect(me.authenticated).toBe(true);
    expect(me.workspaces).toHaveLength(1);
    return me.workspaces[0];
  }

  try {
    await page.goto("/en/templates/repair-work-order");
    await page.getByRole("link", { name: "Set up a repair workspace" }).click();
    await expect(page).toHaveURL(/login\?starter=repair/);
    const initial = await login(true);
    await workspace.click();
    await expect(page).toHaveURL(/dashboard\?starter=repair/);
    await page.getByRole("button", { name: "Apply Field Service starter" }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use me as technician" }).click({ timeout: 30_000 });
    await expect(page.getByText("Ready to plan a visit")).toBeVisible();
    const slug = initial.workspaceSlug;
    const base = "/api/workspaces/" + slug;
    const { data } = await (await page.request.get(base + "/field-starter")).json();
    expect(data.mappings).toHaveLength(1);
    const { companyName, contactName, siteName, companyId, contactId, siteId } =
      await createCustomerParties(page, initial, "Kitchen " + Date.now());
    await page.goto(`/w/${slug}/work-orders/new`);
    await fillField(page, "title", title);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await selectField(page, "status", "new");
    await chooseLookup(page, "company_id", companyName);
    await chooseLookup(page, "contact_id", contactName);
    await chooseLookup(page, "service_site_id", siteName);
    const workOrderId = await saveFormAndWaitForCreate(page, "work_order");
    const order = await getRecord(page, slug, "work_order", workOrderId);
    expect(order).toMatchObject({ company_id: companyId, service_site_id: siteId });
    await page.goto(`/w/${slug}/work-orders/${workOrderId}`);
    await clickAndAwaitPost(page, /^(Accept for planning|受理并进入计划)$/, "/commands/work_order.triage");
    await expectRecordStatus(page, slug, "work_order", workOrderId, "triaged");
    await page.getByRole("button", { name: /^(Plan & dispatch|计划与派工)$/ }).first().click();
    const tech = page.getByLabel(/^Technician/);
    await tech.selectOption({ value: data.mappings[0].id });
    const window = uniqueDispatchWindow();
    await page.getByLabel(/^Scheduled start/).fill(window.start);
    await page.getByLabel(/^Scheduled end/).fill(window.end);
    await clickAndAwaitPost(page, /^(Dispatch visit|派发访问)$/, "/commands/work_order.create_visit");
    await expectRecordStatus(page, slug, "work_order", workOrderId, "planned");
    const visits = await (await page.request.get(base + "/objects/service_visit/records")).json();
    expect(visits.data).toHaveLength(1);
    const visit = visits.data[0];
    expect(visit.work_order_id).toBe(workOrderId);
    expect(visit.schedule_entry_id).toBeTruthy();
    await page.goto("/dashboard");
    await logout.click({ timeout: 10_000 });
    await expect(page.locator("#email")).toBeVisible();
    expect((await (await page.request.get("/api/auth/me")).json()).data.authenticated).toBe(false);
    expect((await page.request.get(base + "/objects/work_order/records/" + workOrderId)).status()).toBe(401);
    await page.goto("/en/login");
    const second = await login(false);
    expect(second.workspaceId).toBe(initial.workspaceId);
    expect(deliveries).toBe(2);
    await page.goto("/w/" + second.workspaceId + "/dashboard?starter=repair&unrelated=discard");
    await expect(page).toHaveURL("/w/" + slug + "/dashboard?starter=repair");
    await expect(page.getByText("Ready to plan a visit")).toBeVisible();
    const reloaded = await getRecord(page, slug, "work_order", workOrderId);
    expect(reloaded).toMatchObject({ company_id: companyId, service_site_id: siteId, contact_id: contactId, status: "planned" });
    const listed = (await (await page.request.get(base + "/objects/service_visit/records")).json()).data;
    expect(listed).toMatchObject([{ id: visit.id, work_order_id: workOrderId,
      technician_id: data.mappings[0].id, schedule_entry_id: visit.schedule_entry_id }]);
    const query = new URLSearchParams({ from: visit.scheduled_start, to: visit.scheduled_end, overlap: "true" });
    const schedule = (await (await page.request.get(base + "/planning/entries?" + query)).json()).data;
    expect(schedule.entries).toMatchObject([{ id: visit.schedule_entry_id, subjectId: visit.id,
      scheduleStatus: "confirmed", conflictState: "none" }]);
    await page.goto("/m/w/" + slug + "/visits/" + visit.id);
    await page.reload();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  } finally {
    inbox.closeAllConnections();
    await new Promise<void>(resolve => inbox.close(() => resolve()));
  }
});
