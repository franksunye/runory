import { expect, test } from "@playwright/test";
import {
  assertListUrl, chooseLookup, fillField, saveFormAndWaitForCreate, selectField, switchPersona,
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
  async function post(path: string, data: object) {
    const r = await page.request.post(base + path, { data, headers: {
      "X-Requested-With": "XMLHttpRequest", "Idempotency-Key": crypto.randomUUID(),
    } });
    const json = await r.json();
    expect(json.success, JSON.stringify(json.error)).toBe(true);
    return json.data;
  }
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

  await page.getByRole("link", { name: "3 · Create work order" }).click();
  await fillField(page, "title", title);
  await expect(page.locator("#field-status, #field-scheduled_start, #field-assigned_to")).toHaveCount(0);
  await chooseLookup(page, "company_id", company);
  await chooseLookup(page, "service_site_id", site);
  const orderId = await saveFormAndWaitForCreate(page, "work_order");
  await assertListUrl(page, slug, "work-orders");

  await post("/commands/work_order.triage", { aggregateId: orderId, expectedVersion: 1 });
  await post("/commands/work_order.create_visit", { aggregateId: orderId, expectedVersion: 2,
    technicianId: data.mappings[0].id, title, scheduledStart: "2030-07-20T10:00:00Z", scheduledEnd: "2030-07-20T11:00:00Z" });
  const visits = await (await page.request.get(base + "/objects/service_visit/records")).json();
  expect(visits.data).toHaveLength(1);
  const visit = visits.data[0];
  expect(visit.work_order_id).toBe(orderId);
  expect(visit.schedule_entry_id).toBeTruthy();
  for (const path of [`/w/${slug}/service-visits/${visit.id}`, `/m/w/${slug}/visits/${visit.id}`]) {
    const detail = await page.context().newPage();
    await detail.goto(path);
    await expect(detail.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 45000 });
    await detail.close();
  }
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
