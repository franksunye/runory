import { createServer } from "node:http";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chooseLookup, clickAndAwaitPost, createCustomerParties, expectRecordStatus,
  fillField, getRecord, saveFormAndWaitForCreate, uniqueDispatchWindow, type WorkspaceContext,
} from "./_helpers";

// Opt-in local production build. Start Next on 127.0.0.1:3210 with the
// same isolated file DB and custom mail URL as this test. The release
// suite's dev personas cannot exercise this authentication path.
test.skip(process.env.RUNORY_TEST_REPAIR_EMAIL !== "1", "Requires the isolated production-mode mail fixture");
test.use({ trace: "off", screenshot: "off", video: "off" });

async function withEmailOwner(
  page: Page, baseURL: string | undefined,
  run: (initial: WorkspaceContext, logout: Locator, signInAgain: () => Promise<WorkspaceContext>) => Promise<void>,
) {
  test.setTimeout(210_000);
  expect(baseURL).toBe("http://127.0.0.1:3210");
  expect(process.env.PLATFORM_MAIL_PROVIDER_URL).toBe("http://127.0.0.1:3211/mail");
  expect(process.env.LIBSQL_URL).toMatch(/^file:/);
  expect(process.env.LIBSQL_URL).toBe(process.env.RUNORY_VERIFICATION_DATABASE_URL);
  expect(process.env.PLATFORM_DEV_BOOTSTRAP).toBe("false");

  const name = "independentrepairbusinessowner" + Date.now();
  const email = name + "@example.test";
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
    await run(initial, logout, async () => {
      const second = await login(false);
      expect(deliveries).toBe(2);
      return second;
    });
  } finally {
    inbox.closeAllConnections();
    await new Promise<void>(resolve => inbox.close(() => resolve()));
  }
}

test("a new owner books a repair, signs out and finds the same visit after email sign-in", async ({ page, baseURL }) => {
  const title = "First repair " + Date.now();
  await withEmailOwner(page, baseURL, async (initial, logout, signInAgain) => {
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
    await expect(page.locator("#field-status, #field-scheduled_start, #field-assigned_to")).toHaveCount(0);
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
    const second = await signInAgain();
    expect(second.workspaceId).toBe(initial.workspaceId);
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
    // Return through the list as an owner would. A work order can have multiple
    // visits, so a blank legacy assignment must not stand in for the schedule.
    await page.goto(`/w/${slug}/work-orders`);
    const visitsLink = page.getByRole("link", { name: "View visits", exact: true });
    await expect(visitsLink).toHaveAttribute("href", `/w/${slug}/service-visits?filter.work_order_id=${workOrderId}`);
    await visitsLink.click();
    await expect(page).toHaveURL(`/w/${slug}/service-visits?filter.work_order_id=${workOrderId}`);
    const [startClock, endClock] = await page.evaluate(([start, end]) =>
      [start, end].map(iso => new Date(iso).toLocaleTimeString("en-US", {
        hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short",
      })), [visit.scheduled_start, visit.scheduled_end]);
    const visitLink = page.getByRole("link", { name: title, exact: true }).and(
      page.locator(`a[href$="/service-visits/${visit.id}"]`));
    await expect(visitLink).toBeVisible();
    await visitLink.click();
    await expect(page).toHaveURL(`/w/${slug}/service-visits/${visit.id}`);
    await expect(page.getByText(startClock).first()).toBeVisible();
    await expect(page.getByText(endClock).first()).toBeVisible();
    await page.goto("/m/w/" + slug + "/visits/" + visit.id);
    await page.reload();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(endClock).first()).toBeVisible();
  });
});

test("an owner chooses key access, rotates it and revokes it without staff setup", async ({ page, baseURL }) => {
  await withEmailOwner(page, baseURL, async ({ workspaceId, workspaceSlug }) => {
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    if (page.viewportSize()!.width < 768) await button("Open navigation").click();
    await button("Account and workspace menu").click();
    await page.getByRole("link", { name: "Administration", exact: true }).click();
    await page.locator("main").getByRole("link", { name: /Developer access/ }).click();
    await expect(page).toHaveURL(`/w/${workspaceSlug}/api-keys`);

    const configure = page.getByRole("checkbox", { name: "Configure workspace", exact: true });
    const write = page.getByRole("checkbox", { name: "Write records", exact: true });
    const endpoint = `/api/workspaces/${workspaceSlug}/api-keys`;
    // Keep tokens in memory. Verify them without the owner's authenticated cookie.
    const probe = async (token: string) => {
      const response = await fetch(`${baseURL}/api/workspaces/${workspaceId}/field-starter/plan`, {
        headers: { Authorization: "Bearer " + token },
      });
      return response.status;
    };
    const issue = async (action: "Create key" | "Confirm rotate", scopes: string[]) => {
      const pending = page.waitForResponse(r => r.request().method() === "POST" &&
        r.url().endsWith(action === "Create key" ? endpoint : "/rotate"));
      await button(action).click();
      const response = await pending;
      expect(response.ok()).toBe(true);
      const { data } = await response.json();
      expect(data.scopes.sort()).toEqual(scopes.slice().sort());
      expect(data.workspaceId).toBe(workspaceId);
      await expect(page.getByText(`RUNORY_WORKSPACE_ID=${workspaceId}`, { exact: true })).toBeVisible();
      await expect(configure).not.toBeChecked();
      await expect(write).not.toBeChecked();
      expect(await probe(data.token)).toBe(200);
      await button("I have saved it").click();
      return data.token as string;
    };

    for (const [setup, records] of [[false, false], [true, false], [false, true], [true, true]]) {
      await expect(configure).not.toBeChecked();
      await expect(write).not.toBeChecked();
      const scopes = ["workspace:read"];
      await page.getByLabel("Key name", { exact: true }).fill("Agent trial");
      if (setup) { await configure.check(); scopes.push("extensions:manage"); }
      if (records) { await write.check(); scopes.push("records:write"); }
      const first = await issue("Create key", scopes);
      const list = await page.request.get(endpoint);
      expect(list.ok()).toBe(true);
      expect((await list.text()).includes(first)).toBe(false);
      await button("Rotate").click();
      const replacement = await issue("Confirm rotate", scopes);
      expect(await probe(first)).toBe(401);
      await button("Revoke").click();
      await button("Confirm revoke").click();
      await expect(button("Revoke")).toHaveCount(0);
      expect(await probe(replacement)).toBe(401);
    }
    await page.reload();
    await expect(configure).not.toBeChecked();
    await expect(write).not.toBeChecked();
  });
});
