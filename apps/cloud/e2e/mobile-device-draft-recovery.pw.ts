import { expect, test, type Page, type Route } from "@playwright/test";

// Browser integration of the real page/renderer with synthetic responses. This
// does not validate live command authorization or installed-PWA device support.
// Every API request is intercepted; no provider, customer, or business data is used.
test.use({ serviceWorkers: "block", locale: "en-US" });

const path = "/m/w/draft-workspace/work/draft-task/form";
const storagePrefix = "runory:mobile-draft:v1:";
const schema = {blocks: [{id: "notes", block_type: "field", field_key: "notes", field_type: "text", label: "Job notes", required: true}]};

// Release Gate enables development personas, but these ordinary-user fixtures
// do not use them. Match that endpoint's unavailable response; its successful
// response is not the enveloped workspace API shape used below.
function unavailableDevPersona(route: Route) {
  return route.fulfill({status: 403, contentType: "application/json", body: JSON.stringify({error: "Not available"})});
}

async function deviceCopies(page: Page) {
  return page.evaluate((prefix) => Object.keys(localStorage)
    .filter(key => key.startsWith(prefix) && key !== `${prefix}identity`)
    .map(key => JSON.parse(localStorage.getItem(key)!)), storagePrefix);
}

async function openDeviceRecovery(page: Page) {
  const disclosure = page.locator("details[data-device-recovery]");
  await expect(disclosure).toBeVisible();
  if (await disclosure.getAttribute("open") === null) {
    await disclosure.locator("summary").click();
  }
}

async function fixture(page: Page) {
  const state = {
    userId: "tech-a", access: true, failDraft: true, holdDraft: false,
    releaseDraft: null as (() => void) | null,
    holdSubmission: false, releaseSubmission: null as (() => void) | null,
    holdCompletion: false, releaseCompletion: null as (() => void) | null,
    draftCalls: [] as Array<Record<string, unknown>>,
    submissions: [] as Array<Record<string, unknown>>,
    completions: 0, submitted: false,
  };
  await page.route("**/api/**", async (route: Route) => {
    const request = route.request(); const url = new URL(request.url());
    if (url.pathname === "/api/dev/persona") return unavailableDevPersona(route);
    const json = async (data: unknown, status = 200) => route.fulfill({status, contentType: "application/json", body: JSON.stringify({success: status < 400, data, ...(status >= 400 ? {error: {message: "Synthetic request failure"}} : {})})});
    if (url.pathname === "/api/workspaces/draft-workspace") return json({
      id: "draft-workspace", workspaceRole: "member", currentUser: {userId: state.userId},
      accessSummary: {permissions: ["forms.submission.submit", "visit.execute"]},
    }, state.access ? 200 : 403);
    if (url.pathname === "/api/workspaces/draft-workspace/my-work/draft-task") return json({
      id: "draft-task", workspace_id: "draft-workspace", instance_id: "visit_execution:visit-a", step_id: "requirement-a",
      kind: "human_task", status: state.completions ? "completed" : "ready", subject_type: "service_visit", subject_id: "visit-a",
      assignee_type: "user", assignee_id: state.userId, claimed_by: null, form_binding_id: "binding-a", version: 1,
    });
    if (url.pathname === "/api/workspaces/draft-workspace/service-visits/visit-a/execution") return json({requirements: [{
      id: "requirement-a", label: "Job record", binding_id: "binding-a", form_definition_id: "form-a",
      form_version_id: "form-version-a", form_key: "job-record", work_item_id: "draft-task",
      work_item_status: state.completions ? "completed" : "ready",
      ...(state.submitted ? {submission_id: "submitted-a", submission_status: "submitted", submission_revision: 1, submitted_at: "2026-01-01T01:00:00Z"} : {}),
    }]});
    if (url.pathname === "/api/workspaces/draft-workspace/forms/definitions/job-record") return json({definition: {id: "form-a", form_key: "job-record", name: "Job record", status: "active"}, schema});
    if (url.pathname === "/api/workspaces/draft-workspace/objects/service_visit/records/visit-a") return json({
      id: "visit-a", title: "Synthetic maintenance visit", status: "on_site", work_order_id: "order-a",
    });
    if (url.pathname === "/api/workspaces/draft-workspace/objects/work_order/records/order-a") return json({
      id: "order-a", company_id: "customer-a", service_site_id: "site-a",
    });
    if (url.pathname === "/api/workspaces/draft-workspace/objects/company/records/customer-a") return json({id: "customer-a", name: "Synthetic customer"});
    if (url.pathname === "/api/workspaces/draft-workspace/objects/service_site/records/site-a") return json({id: "site-a", name: "Synthetic site"});
    if (url.pathname === "/api/workspaces/draft-workspace/forms/submissions/submitted-a") return json({
      id: "submitted-a", workspace_id: "draft-workspace", form_definition_id: "form-a", form_version_id: "form-version-a",
      binding_id: "binding-a", work_item_id: "draft-task", subject_type: "service_visit", subject_id: "visit-a",
      status: "submitted", revision_number: 1, submitted_at: "2026-01-01T01:00:00Z", submitted_by: state.userId,
      answers_json: JSON.stringify(state.submissions.at(-1)?.answers ?? {}), return_reason: null,
    });
    if (url.pathname.endsWith("/commands/form_submission.save_draft") && request.method() === "POST") {
      state.draftCalls.push(request.postDataJSON());
      if (state.holdDraft) await new Promise<void>(resolve => { state.releaseDraft = resolve; });
      return json({submissionId: "server-draft-a"}, state.failDraft ? 503 : 200);
    }
    if (url.pathname.endsWith("/forms/submissions") && request.method() === "POST") {
      state.submissions.push(request.postDataJSON()); state.submitted = true;
      if (state.holdSubmission) await new Promise<void>(resolve => { state.releaseSubmission = resolve; });
      return json({submissionId: "submitted-a"}, 201);
    }
    if (url.pathname.endsWith("/work-items/draft-task/complete") && request.method() === "POST") {
      state.completions += 1;
      if (state.holdCompletion) await new Promise<void>(resolve => { state.releaseCompletion = resolve; });
      return json({aggregate: {id: "draft-task", status: "completed"}});
    }
    if (url.pathname === "/api/auth/verify-otp") return json({principal: {userId: state.userId}, isNewUser: false});
    if (url.pathname === "/api/auth/me") return json({authenticated: false});
    if (url.pathname === "/api/auth/request-otp") return json({delivery: "operator"});
    if (url.pathname === "/api/workspaces/draft-workspace/packs" && request.method() === "GET") return json([]);
    return route.abort("blockedbyclient");
  });
  await page.clock.install({time: new Date("2026-01-01T00:00:00Z")});
  await page.goto(path);
  await expect(page.getByLabel(/^Job notes/)).toBeVisible();
  await openDeviceRecovery(page);
  // install() keeps time running. Pause after hydration and before edits so a
  // slow second-tab login cannot fire autosave before identity invalidation.
  // Only each test's explicit runFor() calls advance the application timers.
  await page.clock.pauseAt(new Date("2026-01-01T01:00:00Z"));
  return state;
}

test.beforeEach(async ({baseURL}) => {
  test.skip(!baseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname), "Synthetic mobile draft checks run only against a local development/test server.");
});

test("explicit recovery does not replay commands; server draft and final submission clear the corresponding local inputs", async ({page}) => {
  const state = await fixture(page);
  const optIn = page.getByRole("checkbox", {name: /Keep unsent entries/});
  await expect(optIn).not.toBeChecked();
  await page.getByLabel(/^Job notes/).fill("Not opted in");
  expect(await deviceCopies(page)).toHaveLength(0);
  await optIn.check();
  await page.getByLabel(/^Job notes/).fill("Recovered job notes");
  await expect(page.getByText("Device copy kept. Submission is not confirmed.")).toBeVisible();
  await page.clock.runFor(4100);
  await expect.poll(() => state.draftCalls.length).toBe(1);
  await expect(page.getByRole("button", {name: "Retry saving draft", exact: true})).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", {name: "Recover entries from this device?"})).toBeVisible();
  await page.getByRole("button", {name: "Recover device entries", exact: true}).click();
  await expect(page.getByLabel(/^Job notes/)).toHaveValue("Recovered job notes");
  await openDeviceRecovery(page);
  await page.clock.runFor(31_000);
  expect(state.draftCalls).toHaveLength(1);
  expect(state.submissions).toHaveLength(0);

  state.failDraft = false;
  await page.getByRole("button", {name: "Save recovered entries as a draft", exact: true}).click();
  await expect.poll(() => state.draftCalls.length).toBe(2);
  await expect(page.getByText("Draft saved to the server; device copy cleared.")).toBeVisible();
  expect((await deviceCopies(page)).every(copy => !copy.snapshot)).toBe(true);
  await page.getByLabel(/^Job notes/).fill("Final reviewed notes");
  await page.getByRole("button", {name: "Submit record", exact: true}).click();
  await expect.poll(() => state.submissions.length).toBe(1);
  await expect.poll(() => state.completions).toBe(1);
  expect(state.submissions[0]).toMatchObject({draftSubmissionId: "server-draft-a", formVersionId: "form-version-a", answers: {notes: "Final reviewed notes"}});
  expect((await deviceCopies(page)).every(copy => copy.closed && !copy.snapshot)).toBe(true);

  // The successful field task now opens its focused read-only receipt. Enter
  // the original form URL again to retain the submitted-recovery closure check.
  await page.goto(path);
  await expect(page.getByText("Final reviewed notes", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", {name: "Recover entries from this device?"})).toHaveCount(0);
  await page.clock.runFor(31_000);
  expect(state.submissions).toHaveLength(1);
  expect(state.completions).toBe(1);
});

test("a slower server acknowledgement cannot erase edits made while saving", async ({page}) => {
  const state = await fixture(page);
  state.failDraft = false; state.holdDraft = true;
  await page.getByRole("checkbox", {name: /Keep unsent entries/}).check();
  await page.getByLabel(/^Job notes/).fill("Before server request");
  await page.clock.runFor(4100);
  await expect.poll(() => state.draftCalls.length).toBe(1);
  await page.getByLabel(/^Job notes/).fill("Newer unsent edit");
  await page.clock.runFor(4100);
  expect(state.draftCalls).toHaveLength(1);
  state.releaseDraft!();
  await expect(page.getByText("Unsaved changes", {exact: true})).toBeVisible();
  expect((await deviceCopies(page))[0].snapshot.answers.notes).toBe("Newer unsent edit");
  await page.reload();
  await page.getByRole("button", {name: "Recover device entries", exact: true}).click();
  await expect(page.getByLabel(/^Job notes/)).toHaveValue("Newer unsent edit");
  expect(state.submissions).toHaveLength(0);
});

test("account and workspace invalidation remove visible inputs and stop stale writers", async ({page, context}) => {
  const state = await fixture(page);
  await page.getByRole("checkbox", {name: /Keep unsent entries/}).check();
  await page.getByLabel(/^Job notes/).fill("Account A private notes");

  // Real login UI with synthetic API responses changes the identity in a
  // second tab. The old form must immediately stop showing/saving its inputs.
  const login = await context.newPage();
  await login.route("**/api/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/dev/persona") return unavailableDevPersona(route);
    const data = pathname === "/api/auth/me" ? {authenticated: false}
      : pathname === "/api/auth/verify-otp" ? {principal: {userId: "tech-b"}, isNewUser: false}
      : pathname === "/api/auth/request-otp" ? {delivery: "operator"} : [];
    await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({success: true, data})});
  });
  await login.goto("/en/login");
  await expect(page.getByLabel(/^Job notes/)).toHaveCount(0);
  await expect(page.getByText("Your sign-in changed. Reload before continuing.")).toBeVisible();
  await login.locator('input[type="email"]').fill("synthetic-b@example.invalid");
  await login.locator('button[type="submit"]').click();
  await login.locator('input[inputmode="numeric"]').fill("123456");
  await login.locator('button[type="submit"]').click();
  await expect.poll(async () => (await deviceCopies(page)).length).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.clock.runFor(31_000);
  expect(state.draftCalls).toHaveLength(0);
  expect(state.submissions).toHaveLength(0);
  expect(await deviceCopies(page)).toHaveLength(0);
  await login.close();

  state.userId = "tech-b";
  await page.reload();
  await expect(page.getByLabel(/^Job notes/)).toBeVisible();
  await openDeviceRecovery(page);
  await page.getByRole("checkbox", {name: /Keep unsent entries/}).check();
  await page.getByLabel(/^Job notes/).fill("Workspace copy");
  state.access = false;
  await page.reload();
  await expect(page.getByLabel(/^Job notes/)).toHaveCount(0);
  await expect.poll(async () => (await deviceCopies(page)).length).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.clock.runFor(31_000);
  expect(state.draftCalls).toHaveLength(0);
  expect(state.submissions).toHaveLength(0);
});

for (const stage of ["submission", "completion"] as const) {
  test(`a late ${stage} response cannot continue work or restore success after session invalidation`, async ({page, context}) => {
    const state = await fixture(page);
    state.holdSubmission = stage === "submission";
    state.holdCompletion = stage === "completion";
    await page.getByRole("checkbox", {name: /Keep unsent entries/}).check();
    await page.getByLabel(/^Job notes/).fill("Review before sending");
    await page.getByRole("button", {name: "Submit record", exact: true}).click();
    await expect.poll(() => stage === "submission" ? state.submissions.length : state.completions).toBe(1);

    const login = await context.newPage();
    await login.route("**/api/**", route => {
      if (new URL(route.request().url()).pathname === "/api/dev/persona") return unavailableDevPersona(route);
      return route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({success: true, data: {authenticated: false}})});
    });
    await login.goto("/en/login");
    await expect(page.getByText("Your sign-in changed. Reload before continuing.")).toBeVisible();
    const response = page.waitForResponse(request => request.request().method() === "POST" && request.url().endsWith(stage === "submission" ? "/forms/submissions" : "/work-items/draft-task/complete"));
    if (stage === "submission") state.releaseSubmission!(); else state.releaseCompletion!();
    await response;
    await page.clock.runFor(1000);
    expect(state.completions).toBe(stage === "submission" ? 0 : 1);
    await expect(page.getByText("Your sign-in changed. Reload before continuing.")).toBeVisible();
    await expect(page.getByLabel(/^Job notes/)).toHaveCount(0);
    await login.close();
  });
}
