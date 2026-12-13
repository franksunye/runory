import { expect, test, type Page, type Route } from "@playwright/test";
import type { RecordCommandOption } from "@runory/platform-core";

// Real local Next pages with explicit synthetic API responses. These checks
// verify UI navigation, command affordances and error recovery; they do not
// certify live authorization, business commands, installed PWA or real devices.
// Intercept every API request: no provider or customer data is read or changed.
test.use({ viewport: { width: 430, height: 932 }, locale: "en-US", serviceWorkers: "block" });

const workspaceId = "mobile-ui-workspace";
const userId = "mobile-ui-technician";
const visitId = "mobile-ui-visit";
const workspacePath = `/m/w/${workspaceId}`;
const visitPath = `${workspacePath}/visits/${visitId}`;
const api = `/api/workspaces/${workspaceId}`;

function command(key: string, overrides: Partial<RecordCommandOption> = {}): RecordCommandOption {
  return {
    key, intent: "advance", icon: null, requiresReason: false,
    advancesSpine: true, terminal: false, aggregate: "service_visit", input: {},
    ...overrides,
  };
}
const cancelCommand = command("visit.cancel", {
  intent: "escape_hatch", terminal: true, requiresReason: true, advancesSpine: false,
});

function workItem(index: number) {
  return {
    id: `mobile-ui-task-${index}`, workspace_id: workspaceId,
    instance_id: "operational", step_id: "field-visit", kind: "human_task", status: "ready",
    subject_type: "service_visit", subject_id: index === 15 ? visitId : `fixture-visit-${index}`,
    assignee_type: "user", assignee_id: userId, assignee_display: "Morgan Taylor",
    assignee_avatar_url: null, candidate_rule_json: null, due_at: "2026-12-12T15:00:00Z",
    claimed_by: null, claimed_at: null, completed_at: null, form_binding_id: null,
    input_snapshot_json: null, input_snapshot_hash: null, version: 1,
    created_at: "2026-12-11T09:00:00Z", updated_at: "2026-12-11T09:00:00Z",
    title: `Service visit ${index + 1}`, company_name: `Fixture customer ${index + 1}`,
    site_name: `Site ${index + 1}`, operational_source: "service_visit",
  };
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function fixture(page: Page) {
  const items = Array.from({ length: 16 }, (_, index) => workItem(index));
  const state = {
    items,
    visitStatus: "scheduled",
    visitVersion: 7,
    commands: [command("visit.start_travel"), cancelCommand],
    calls: [] as Array<{ key: string; body: Record<string, unknown> }>,
    unexpected: [] as string[],
    listRequests: [] as string[],
    listFailure: null as number | null,
    holdMore: null as Promise<void> | null,
    failCancel: false,
    executionError: false,
    requirements: [] as Array<Record<string, unknown>>,
  };

  await page.route("**/api/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (data: unknown, status = 200, message = "Synthetic request failure") => route.fulfill({
      status, contentType: "application/json",
      body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: { message } }),
    });

    // Match the unavailable development-persona endpoint, not a malformed 200.
    if (path === "/api/dev/persona") return route.fulfill({
      status: 403, contentType: "application/json", body: JSON.stringify({ error: "Not available" }),
    });
    if (path === "/api/auth/me") return json({ authenticated: true, principal: { userId } });
    if (path === api) return json({
      id: workspaceId, workspaceId, name: "Mobile UI fixture", slug: workspaceId,
      workspaceRole: "member", currentUser: { userId, name: "Morgan Taylor", displayName: "Morgan Taylor", avatarUrl: null },
      accessSummary: { permissions: ["forms.submission.submit", "visit.execute"] },
    });
    if (path === `${api}/packs`) return json([{
      packId: "fixture-fsm", name: "Field service", category: "fsm", installed: true,
      mobileNavigation: [
        { key: "today", label: "Today", route: "/", icon: "home", order: 10 },
        { key: "customers", label: "Customers", route: "/customers", icon: "building", order: 20 },
        { key: "schedule", label: "Schedule", route: "/schedule", icon: "calendar", order: 30 },
        { key: "work-orders", label: "Work Orders", route: "/work-orders", icon: "clipboard-list", order: 40 },
      ],
    }]);
    if (path === `${api}/my-work`) {
      const cursor = url.searchParams.get("cursor") ?? "";
      state.listRequests.push(cursor);
      if (state.listFailure) return json(null, state.listFailure, "Workspace access changed");
      if (cursor) {
        if (state.holdMore) await state.holdMore;
        // The operational projection can recur across pages. It must appear once.
        return json({ items: [items[0], ...items.slice(12)], nextCursor: null, total: items.length });
      }
      return json({ items: items.slice(0, 12), nextCursor: "fixture-page-two", total: items.length });
    }
    if (path === `${api}/objects/service_visit`) return json({
      object: { key: "service_visit", label: "Visit" }, fields: [],
      lifecycle: { spine: ["scheduled", "en_route", "on_site", "completed"], interrupts: [], terminals: ["cancelled"], aliases: {} },
    });
    if (path === `${api}/objects/service_visit/records/${visitId}/commands`) return json({ commands: state.commands });
    if (path === `${api}/objects/service_visit/records/${visitId}`) return json({
      id: visitId, title: "Pump inspection", status: state.visitStatus, aggregate_version: state.visitVersion,
      work_order_id: "fixture-order", technician_id: "fixture-technician",
      scheduled_start: "2026-12-12T09:00:00Z", scheduled_end: "2026-12-12T10:00:00Z",
    });
    const records: Record<string, Record<string, unknown>> = {
      [`${api}/objects/work_order/records/fixture-order`]: {
        id: "fixture-order", title: "Restore supply pump", company_id: "fixture-customer",
        contact_id: "fixture-contact", service_site_id: "fixture-site", description: "Inspect the supply pump.",
      },
      [`${api}/objects/technician/records/fixture-technician`]: { id: "fixture-technician", name: "Morgan Taylor", user_id: userId },
      [`${api}/objects/company/records/fixture-customer`]: { id: "fixture-customer", name: "Fixture customer 16" },
      [`${api}/objects/contact/records/fixture-contact`]: { id: "fixture-contact", name: "Casey Lin", phone: "+12025550136", email: "casey@example.invalid" },
      [`${api}/objects/service_site/records/fixture-site`]: { id: "fixture-site", name: "North plant", address: "18 Fixture Road" },
    };
    if (records[path]) return json(records[path]);
    if (path === `${api}/objects/service_report/records` || path === `${api}/objects/company/records`) return json([]);
    if (path === `${api}/planning/entries`) return json({ entries: [], total: 0 });
    if (path === `${api}/timeline`) return json({ entries: [], nextCursor: null });
    if (path === `${api}/service-visits/${visitId}/execution`) {
      return state.executionError ? json(null, 503, "Field forms temporarily unavailable") : json({ requirements: state.requirements });
    }
    if (path === `${api}/forms/submissions/fixture-submission`) return json({
      id: "fixture-submission", workspace_id: workspaceId, work_item_id: "fixture-delivery",
      binding_id: "fixture-binding", form_definition_id: "fixture-form", revision_number: 1,
      submitted_at: "2026-12-12T10:30:00Z", subject_type: "service_visit", subject_id: visitId,
      form_version_id: "fixture-form-v1", status: "submitted",
      answers_json: JSON.stringify({ work_performed: "Replaced pump and verified pressure.", evidence: { attachments: ["fixture-photo"] } }),
    });
    if (path === `${api}/forms/definitions/fixture-report`) return json({
      definition: { id: "fixture-form", form_key: "fixture-report", name: "Service record" },
      schema: { blocks: [
        { id: "work", block_type: "field", field_key: "work_performed", field_type: "text", label: "Work performed", required: true },
        { id: "evidence", block_type: "evidence", label: "Evidence", required: true, required_count: 1 },
      ] },
    });
    if (path.startsWith(`${api}/commands/`) && request.method() === "POST") {
      const key = path.slice(`${api}/commands/`.length);
      const body = request.postDataJSON() as Record<string, unknown>;
      state.calls.push({ key, body });
      if (key === "visit.cancel" && state.failCancel) return json(null, 409, "Visit changed. Review and retry.");
      if (key === "visit.start_travel") {
        state.visitStatus = "en_route";
        state.commands = [command("visit.arrive"), cancelCommand];
      } else if (key === "visit.arrive") {
        state.visitStatus = "on_site";
        // submit_work repeats on_site in the real contract; complete advances.
        state.commands = [command("visit.complete"), command("visit.submit_work", { advancesSpine: false }), cancelCommand];
      } else if (key === "visit.cancel") {
        state.visitStatus = "cancelled";
        state.commands = [];
      } else {
        state.unexpected.push(`${request.method()} ${path}`);
        return json(null, 400, "Command not admitted by this fixture");
      }
      state.visitVersion += 1;
      return json({ status: state.visitStatus, version: state.visitVersion });
    }

    state.unexpected.push(`${request.method()} ${path}`);
    return json(null, 501, `Unconfigured synthetic endpoint: ${path}`);
  });
  return state;
}

test.beforeEach(async ({ baseURL }) => {
  test.skip(!baseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname),
    "Synthetic mobile UI checks run only against a local development/test server.");
});

test("My Work paginates without hiding or duplicating work, returns to its place, and selects one tab", async ({ page }) => {
  const state = await fixture(page);
  const more = gate();
  state.holdMore = more.promise;
  await page.goto(workspacePath);
  await expect(page.getByRole("heading", { name: "My Work", exact: true })).toBeVisible();
  const cards = page.locator("[data-work-item-id]");
  await expect(cards).toHaveCount(12);
  await expect(page.locator('nav [aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('nav [aria-current="page"]')).toHaveAttribute("href", workspacePath);

  try {
    await page.getByRole("button", { name: "Load more", exact: true }).click();
    await expect.poll(() => state.listRequests.includes("fixture-page-two")).toBe(true);
    await expect(cards).toHaveCount(12);
    await expect(cards.first()).toBeVisible();
  } finally {
    state.holdMore = null;
    more.release();
  }
  await expect(cards).toHaveCount(16);
  await expect(page.locator('[data-work-item-id="mobile-ui-task-0"]')).toHaveCount(1);
  const target = page.locator('[data-work-item-id="mobile-ui-task-15"]');
  await target.scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(300);
  await target.click();
  await expect(page).toHaveURL(new RegExp(`${visitPath}$`));
  await expect(page.getByText("North plant", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${workspacePath}$`));
  await expect(cards).toHaveCount(16);
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore)).toBeLessThan(120);
  await expect(target).toBeInViewport();

  await page.getByRole("link", { name: "Customers", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${workspacePath}/customers$`));
  await expect(page.locator('nav [aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('nav [aria-current="page"]')).toHaveAttribute("href", `${workspacePath}/customers`);

  await page.goBack();
  await expect(cards).toHaveCount(16);
  state.listFailure = 403;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Workspace access changed");
  await expect(cards).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Morgan Taylor/ })).toHaveCount(0);
  expect(await page.evaluate((key) => sessionStorage.getItem(key),
    `runory:mobile:my-work:${encodeURIComponent(workspaceId)}:${encodeURIComponent(userId)}`)).toBeNull();
  state.listFailure = null;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(cards).toHaveCount(12);
  expect(state.calls).toHaveLength(0);
  expect(state.unexpected).toEqual([]);
});

test("Visit offers the next advertised command and sends the current version", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(visitPath);
  await expect(page.getByRole("button", { name: "Start travel", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Arrive on site", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Complete visit", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Start travel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Arrive on site", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start travel", exact: true })).toHaveCount(0);
  expect(state.calls[0]).toEqual({ key: "visit.start_travel", body: { aggregateId: visitId, expectedVersion: 7 } });

  await page.getByRole("button", { name: "Arrive on site", exact: true }).click();
  await expect(page.getByRole("button", { name: "Complete visit", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit work", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Submit work", exact: true })).toBeVisible();
  expect(state.calls[1]).toEqual({ key: "visit.arrive", body: { aggregateId: visitId, expectedVersion: 8 } });
  expect(state.calls).toHaveLength(2);
  expect(state.unexpected).toEqual([]);
});

test("Cancel requires a reason and keeps the reason and retry after a failed command", async ({ page }) => {
  const state = await fixture(page);
  state.failCancel = true;
  await page.goto(visitPath);
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel visit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const reason = dialog.getByRole("textbox", { name: "Reason for cancelling this visit?", exact: true });
  const submit = dialog.getByRole("button", { name: "Cancel visit", exact: true });
  await expect(submit).toBeDisabled();
  await reason.fill("   ");
  await expect(submit).toBeDisabled();
  expect(state.calls).toHaveLength(0);
  await reason.fill("Customer requested another day");
  await submit.click();
  await expect(dialog.getByText("Visit changed. Review and retry.", { exact: true })).toBeVisible();
  await expect(reason).toHaveValue("Customer requested another day");
  await expect(submit).toBeEnabled();
  await expect(page.getByText("Action completed", { exact: true })).toHaveCount(0);
  expect(state.visitStatus).toBe("scheduled");
  expect(state.calls).toHaveLength(1);

  state.failCancel = false;
  await submit.click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("Action completed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start travel", exact: true })).toHaveCount(0);
  expect(state.calls).toHaveLength(2);
  expect(state.calls[1]).toMatchObject({ key: "visit.cancel", body: {
    aggregateId: visitId, expectedVersion: 7, reason: "Customer requested another day", completionReason: "Customer requested another day",
  } });
  expect(state.unexpected).toEqual([]);
});

test("Field records keep load failure distinct from no forms and show the submitted original after retry", async ({ page }) => {
  const state = await fixture(page);
  state.executionError = true;
  await page.goto(visitPath);
  const fieldRecords = page.locator("#visit-field-records");
  await expect(fieldRecords.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(page.getByText(/No (field )?form.*assigned/i)).toHaveCount(0);

  state.executionError = false;
  state.requirements = [{
    id: "fixture-requirement", binding_id: "fixture-binding", form_definition_id: "fixture-form", label: "Service record", form_key: "fixture-report", form_version_id: "fixture-form-v1",
    work_item_id: "fixture-delivery", work_item_status: "completed", submission_id: "fixture-submission",
    submission_status: "submitted", submission_revision: 1, submitted_at: "2026-12-12T10:30:00Z",
  }];
  await fieldRecords.getByRole("button", { name: "Retry", exact: true }).click();
  await fieldRecords.getByRole("link", { name: "View record", exact: true }).click();
  await expect(page).toHaveURL(`${visitPath}/records/fixture-submission`);
  await expect(page.getByText("Replaced pump and verified pressure.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Attachment 1", exact: true }))
    .toHaveAttribute("href", `${api}/uploads/fixture-photo`);
  await expect(page.getByText(/No (field )?form.*assigned/i)).toHaveCount(0);
  expect(state.calls).toHaveLength(0);
  expect(state.unexpected).toEqual([]);
});
