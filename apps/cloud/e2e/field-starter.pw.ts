import { expect, test } from "@playwright/test";
import {
  chooseLookup, clickAndAwaitPost, expectRecordStatus, fillField, saveFormAndWaitForCreate,
  selectField, switchPersona, uniqueDispatchWindow,
} from "./_helpers";

test("repair entry to a clean owner-dispatched visit", async ({ page }) => {
  test.setTimeout(240_000);
  const title = "Leak " + Date.now();
  page.on("pageerror", error => console.error(error.message));
  await switchPersona(page, "dev-local-owner");
  await page.goto("/en/solutions/repair-job-management");
  await page.getByRole("link", { name: "Set up a repair workspace" }).click();
  await expect(page).toHaveURL(/dashboard\?starter=repair/, { timeout: 45000 });
  const form = page.locator("form").filter({ hasText: "Field Service" });
  await expect(form.getByRole("checkbox")).toBeChecked();
  await form.getByRole("textbox").fill("Plumbing " + Date.now());
  await form.getByRole("button").click();
  await page.getByRole("button", { name: "Apply Field Service starter" }).click({ timeout: 60000 });
  await page.getByRole("button", { name: "Use me as technician" }).click({ timeout: 60000 });
  await expect(page.getByText("Ready to plan a visit")).toBeVisible();
  const slug = new URL(page.url()).pathname.split("/")[2];
  const base = "/api/workspaces/" + slug;
  const { data } = await (await page.request.get(base + "/field-starter")).json();
  expect(data.mappings).toHaveLength(1);
  const starter = `/w/${slug}/dashboard?starter=repair`;
  const company = "Customer " + title;
  const site = "Site " + title;
  await page.getByRole("link", { name: "1 · Add customer" }).click();
  await fillField(page, "name", company);
  await selectField(page, "lifecycle_stage", "customer");
  await saveFormAndWaitForCreate(page, "company");
  await expect(page).toHaveURL(starter);

  await page.getByRole("link", { name: "2 · Add site" }).click();
  await fillField(page, "name", site);
  await fillField(page, "address", "1 Main St");
  await chooseLookup(page, "company_id", company);
  await selectField(page, "status", "active");
  await saveFormAndWaitForCreate(page, "service_site");
  await expect(page).toHaveURL(starter);

  const createOrder = page.getByRole("link", { name: "3 · Create work order" });
  for (const name of ["Cancel", "← Back"]) {
    await createOrder.click();
    await fillField(page, "title", "Discard this order");
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page).toHaveURL(starter);
  }
  await createOrder.click();
  await fillField(page, "title", title);
  await expect(page.locator("#field-status, #field-scheduled_start, #field-assigned_to")).toHaveCount(0);
  await chooseLookup(page, "company_id", company);
  await chooseLookup(page, "service_site_id", site);
  const orderId = await saveFormAndWaitForCreate(page, "work_order");
  await expect(page).toHaveURL(`/w/${slug}/work-orders/${orderId}`);
  const orders = await (await page.request.get(base + "/objects/work_order/records")).json();
  expect(orders.data).toMatchObject([{ id: orderId, title, status: "new" }]);

  await clickAndAwaitPost(page, /^Accept for planning$/, "/commands/work_order.triage");
  await expectRecordStatus(page, slug, "work_order", orderId, "triaged");
  await page.getByRole("button", { name: "Plan & dispatch", exact: true }).first().click();
  await page.getByLabel(/^Technician/).selectOption({ value: data.mappings[0].id });
  const appointment = uniqueDispatchWindow();
  await page.getByLabel(/^Scheduled start/).fill(appointment.start);
  await page.getByLabel(/^Scheduled end/).fill(appointment.end);
  await clickAndAwaitPost(page, /^Dispatch visit$/, "/commands/work_order.create_visit");
  await expectRecordStatus(page, slug, "work_order", orderId, "planned");
  await expect(page.getByText("Visit created and schedule confirmed.")).toBeVisible({ timeout: 30_000 });
  const visits = await (await page.request.get(base + "/objects/service_visit/records")).json();
  expect(visits.data).toHaveLength(1);
  const visit = visits.data[0];
  expect(visit.work_order_id).toBe(orderId);
  expect(visit.schedule_entry_id).toBeTruthy();
  expect(visit.technician_id).toBe(data.mappings[0].id);
  await page.getByRole("link", { name: /^Open visit/ }).click();
  await expect(page).toHaveURL(`/w/${slug}/service-visits/${visit.id}`);
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 45_000 });
  await page.goto(`/m/w/${slug}/visits/${visit.id}`);
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 45_000 });
});

test("a workspace form extension is readable on desktop and mobile Work Orders", async ({ page }) => {
  test.setTimeout(120_000);
  await switchPersona(page, "dev-local-owner");
  async function post(path: string, data: object) {
    const response = await page.request.post(path, { data, headers: { "X-Requested-With": "XMLHttpRequest" } });
    const result = await response.json();
    expect(result.success, JSON.stringify(result.error)).toBe(true);
    return result.data;
  }
  const workspace = await post("/api/workspaces", { name: "Team repairs " + Date.now() });
  const base = "/api/workspaces/" + workspace.id;
  const preview = await (await page.request.get(base + "/field-starter/plan")).json();
  expect(preview.data.canApply).toBe(true);
  const { id, version } = preview.data.template;
  await post(base + "/field-starter", { id, version });
  const plan = {
    name: "Dispatcher access notes", targetModules: ["runory.work-order"], riskLevel: "low",
    customFields: [{ targetObject: "work_order", fieldKey: "access_notes", label: "Access notes",
      type: "text", ownership: "workspace_extension", ui: { slot: "work_order.form.basic_fields.after" } }],
  };
  expect((await post(base + "/agent/plan", plan)).valid).toBe(true);
  expect((await post(base + "/agent/preview", plan)).affectedViews).toContain("work_order_form");
  await post(base + "/agent/apply", { plan, createdBy: "test-owner" });
  const note = "Use side entrance " + Date.now();
  const order = await post(base + "/objects/work_order/records", { title: "Sink leak", access_notes: note });
  for (const prefix of ["/w/", "/m/w/"]) {
    await page.goto(prefix + workspace.slug + "/work-orders/" + order.id);
    await expect(page.getByText(note, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  }
});
