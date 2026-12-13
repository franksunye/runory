import { expect, test, type Page } from "@playwright/test";

// Synthetic error and race conditions. G2-S2 also exercises the real API.
test.use({ serviceWorkers: "block", locale: "en-US", viewport: { width: 360, height: 780 } });
test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname), "Local fixtures only");
});
const api = "/api/workspaces/repair";
const entry = "/m/w/repair/work/task/form";
const receipt = "/m/w/repair/visits/visit/records/first";
const failureNote = "Pressure below operating range";
const schema = { blocks: [
  { id: "work", block_type: "field", field_key: "work_performed", field_type: "text", label: "Work performed", required: true },
  { id: "photos", block_type: "evidence", label: "Service photos", accepted_types: ["image/png", "image/jpeg"] },
  { id: "checks", block_type: "checklist", label: "Checks", items: [{ id: "a", label: "Pressure", required: false }] },
  { id: "sign", block_type: "signature", label: "Signature" },
] };

async function fixture(page: Page) {
  const state = {
    calls: [] as string[], unexpected: [] as string[], submitted: false, completed: false,
    draft: Promise.resolve(), badRead: 0, wrongVisit: false, historical: false, uploads: 0, failTask: false,
    key: "", body: {} as Record<string, unknown>, work: "Original ".repeat(60).trim(),
  };
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: status < 400
      ? { success: true, data } : { success: false, error: { message: "Synthetic failure" } } });
    if (request.method() === "POST") {
      state.calls.push(path.slice(api.length));
      if (path === api + "/commands/form_submission.save_draft") {
        await state.draft;
        return json({ submissionId: "draft" });
      }
      if (path === api + "/forms/submissions") {
        state.submitted = true;
        state.key = request.headers()["idempotency-key"];
        state.body = request.postDataJSON();
        return json({ submissionId: "first" }, 201);
      }
      if (path === api + "/work-items/task/complete") {
        if (state.failTask) return json(null, 409);
        state.completed = true;
        return json({ aggregate: { id: "task", status: "completed" } });
      }
      if (path === api + "/uploads") return ++state.uploads === 1 ? json(null, 503) : json({ attachmentId: "photo" }, 201);
    } else if (request.method() === "GET") {
      if (path === "/api/dev/persona") return route.fulfill({ status: 403, json: { error: "Not available" } });
      if (path === "/api/auth/me") return json({ authenticated: true, principal: { userId: "tech" } });
      if (path === api + "/packs") return json([]);
      if (path === api) return json({ id: "workspace", currentUser: { userId: "tech" }, workspaceRole: "member",
        accessSummary: { permissions: ["forms.submission.submit", "visit.execute"] } });
      if (path === api + "/my-work/task") return json({
        id: "task", version: 2, workspace_id: "workspace", instance_id: "visit_execution:visit", step_id: "step",
        subject_type: "service_visit", subject_id: "visit", assignee_type: "user", assignee_id: "tech",
        form_binding_id: "binding", status: state.completed ? "completed" : "ready",
      });
      if (path === api + "/objects/service_visit/records/visit") return json({
        id: "visit", title: "Annual inspection", status: "on_site", customer_name: "Repair customer", site_name: "West branch",
      });
      if (path === api + "/service-visits/visit/execution") return json({ requirements: [{
        id: "step", binding_id: "binding", work_item_id: "task", form_definition_id: "definition",
        form_version_id: "pinned", form_key: "record", work_item_status: state.completed ? "completed" : "ready",
        assigned_to_me: true, returned_submission_id: state.historical ? "first" : null,
        return_reason: state.historical ? "Repeat test" : null,
        submission_id: state.historical ? "next" : state.submitted ? "first" : null,
        submission_status: state.historical ? "draft" : state.submitted ? "submitted" : null,
      }] });
      if (path === api + "/forms/definitions/record" && url.search === "?versionId=pinned") {
        return json({ definition: { id: "definition", name: "Completion record", form_key: "record", active_version_id: "new" }, schema });
      }
      if (path === api + "/forms/submissions/next") {
        if (state.badRead) return json(null, state.badRead);
        return json({
          id: "next", workspace_id: "workspace", subject_type: "service_visit", subject_id: state.wrongVisit ? "other" : "visit",
          binding_id: "binding", work_item_id: "task", form_definition_id: "definition", form_version_id: "pinned",
          status: "draft", supersedes_submission_id: "first", answers_json: JSON.stringify({ work_performed: "Original findings" }),
        });
      }
      if (path === api + "/forms/submissions/first") {
        if (state.badRead) return json(null, state.badRead);
        return json({
          id: "first", workspace_id: "workspace", subject_type: "service_visit", subject_id: state.wrongVisit ? "other" : "visit",
          binding_id: "binding", work_item_id: "task", form_definition_id: "definition", form_version_id: "pinned",
          revision_number: 1, submitted_at: "2026-11-01T00:00:00Z", submitted_by: state.submitted ? "tech" : "original-author",
          status: state.historical ? "returned" : "submitted", return_reason: state.historical ? "Repeat test" : null,
          answers_json: JSON.stringify(state.body.answers ?? {
            work_performed: state.work, checks: { a: { result: "fail", notes: failureNote } },
            sign: { signedBy: "Unconfirmed name", acknowledged: false }, photos: { attachments: ["photo"] },
          }),
        });
      }
      if (path === api + "/uploads") return json({ maxFileSizeBytes: 10485760, allowedContentTypes: ["image/png"] });
    }
    state.unexpected.push(request.method() + " " + url.pathname + url.search);
    return json(null, 501);
  });
  return state;
}

test("submission waits for draft promotion and only retries a failed task completion", async ({ page }) => {
  const state = await fixture(page);
  let release!: () => void;
  state.draft = new Promise(resolve => { release = resolve; });
  state.failTask = true;
  await page.goto(entry);
  const work = page.getByLabel(/^Work performed/);
  await expect(page.getByText("West branch")).toBeVisible();
  await work.fill("Checked supply");
  await expect.poll(() => state.calls.length).toBe(1);
  await expect(page.getByText("Draft saved", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Submit record" }).click();
  await expect(page.getByText("Submitting form…")).toBeVisible();
  expect(state.calls).toEqual(["/commands/form_submission.save_draft"]);
  release();
  const finish = page.getByRole("button", { name: "Finish delivery task" });
  await expect(finish).toBeEnabled();
  await expect(page.getByRole("link", { name: "View submitted record" })).toHaveAttribute("href", receipt);
  await expect(work).toHaveCount(0);
  expect(state.key).toBe("visit-form:task:draft");
  expect(state.body).toMatchObject({ draftSubmissionId: "draft", formVersionId: "pinned", answers: { work_performed: "Checked supply" } });
  state.failTask = false;
  await finish.click();
  await expect(page).toHaveURL(receipt);
  await expect(page.getByText("Checked supply")).toBeVisible();
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  await expect(page.getByText("On site")).toBeVisible();
  expect(state.calls).toEqual(["/commands/form_submission.save_draft", "/forms/submissions", "/work-items/task/complete", "/work-items/task/complete"]);
  expect(state.unexpected).toEqual([]);
});

test("historical original survives a newer draft, read failures retry, denied access clears the record", async ({ page }) => {
  const state = await fixture(page);
  state.historical = true;
  state.completed = true;
  state.badRead = 503;
  await page.goto(receipt);
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  state.badRead = 0;
  state.wrongVisit = true;
  await retry.click();
  await expect(page.getByText("The submitted record could not be read.")).toBeVisible();
  await expect(page.getByText(failureNote)).toHaveCount(0);
  state.wrongVisit = false;
  await retry.click();
  for (const text of ["Revision 1", "Returned", "Repeat test", "Fail", failureNote, "Not acknowledged", "Unconfirmed name"]) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Attachment 1" })).toHaveAttribute("href", api + "/uploads/photo");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.getByText("Return to the visit to see available actions.").evaluate(last =>
    document.documentElement.scrollWidth <= innerWidth
    && last.getBoundingClientRect().bottom <= document.querySelector("main footer")!.getBoundingClientRect().top)).toBeTruthy();
  state.badRead = 403;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(/no longer have access/)).toBeVisible();
  await expect(page.getByText(failureNote)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to Visit" })).toHaveAttribute("href", "/m/w/repair/visits/visit");
  expect(state.calls).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test("failed optional photo stays visible, blocks submission, allows retry and removal", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(entry);
  const submit = page.getByRole("button", { name: "Submit record" });
  await submit.click();
  const work = page.getByLabel(/^Work performed/);
  await expect(work).toBeFocused();
  await expect(page.getByText("This field is required")).toBeVisible();
  await work.fill("Reviewed");
  await page.locator("[data-evidence-summary]").click();
  await expect(page.getByRole("button", { name: "Choose photo" })).toBeEnabled();
  await page.locator('input[type=file][multiple]').setInputFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from("synthetic") });
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  const remove = page.getByRole("button", { name: "Remove attachment" });
  await expect(retry).toBeVisible();
  for (const control of [retry, remove]) {
    const rect = await control.boundingBox();
    expect(rect?.width).toBeGreaterThanOrEqual(44);
    expect(rect?.height).toBeGreaterThanOrEqual(44);
  }
  await submit.click();
  await expect(page.getByText("Retry or remove the attachments that failed to upload.")).toBeVisible();
  expect(state.submitted).toBe(false);
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(remove).toBeVisible();
  expect(state.uploads).toBe(2);
  await remove.click();
  await expect(page.getByText("Optional · No photos added")).toBeVisible();
  await submit.click();
  await expect(page).toHaveURL(receipt);
  await expect(page.getByText("No photos attached")).toBeVisible();
  expect(state.body.answers).toEqual({ work_performed: "Reviewed" });
  expect(state.unexpected).toEqual([]);
});

for (const retryRead of [false, true]) {
  test(`lost submit response reconciles the saved record ${retryRead ? "after a failed read" : "on the first read"} without another write`, async ({ page }) => {
    const state = await fixture(page);
    let checks = 0;
    await page.route("**/api/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (!state.submitted && request.method() === "POST" && path === api + "/forms/submissions") {
        // Commit the original, then lose the acknowledgement on the way back.
        state.calls.push("/forms/submissions");
        state.submitted = true;
        state.key = request.headers()["idempotency-key"];
        state.body = request.postDataJSON();
        return route.abort("connectionreset");
      }
      if (state.submitted && request.method() === "GET" && path === api + "/service-visits/visit/execution") {
        checks++;
        if (retryRead && checks === 1) {
          return route.fulfill({ status: 503, json: { success: false, error: { message: "Read interrupted" } } });
        }
      }
      return route.fallback();
    });
    await page.clock.install({ time: new Date("2026-11-01T00:00:00Z") });
    await page.goto(entry);
    const work = page.getByLabel(/^Work performed/);
    await expect(work).toBeVisible();
    await page.clock.pauseAt(new Date("2026-11-01T01:00:00Z"));
    await work.fill("Verified before signal loss");
    const submit = page.getByRole("button", { name: "Submit record", exact: true });
    await submit.click();
    await expect.poll(() => checks).toBe(1);
    const finish = page.getByRole("button", { name: "Finish delivery task" });
    if (retryRead) {
      const retry = page.getByRole("button", { name: "Check submission status", exact: true });
      await expect(retry).toBeEnabled();
      await expect(submit.and(page.locator(":enabled"))).toHaveCount(0);
      await expect(finish).toHaveCount(0);
      // Cross both the edit debounce and periodic save while the outcome is unknown.
      await page.clock.runFor(31_000);
      expect(state.calls).toEqual(["/forms/submissions"]);
      await retry.click();
    }
    await expect(finish).toBeEnabled();
    await expect(page.getByRole("link", { name: "View submitted record" })).toHaveAttribute("href", receipt);
    await expect(submit).toHaveCount(0);
    await page.clock.runFor(31_000);
    expect(checks).toBe(retryRead ? 2 : 1);
    expect(state.key).toBe("visit-form:task:initial");
    expect(state.calls).toEqual(["/forms/submissions"]);
    await page.clock.resume();
    await finish.click();
    await expect(page).toHaveURL(receipt);
    await expect(page.getByText("Verified before signal loss", { exact: true })).toBeVisible();
    expect(state.calls).toEqual(["/forms/submissions", "/work-items/task/complete"]);
    expect(state.unexpected).toEqual([]);
  });
}

test("a lost request retries unchanged only after checking the pinned execution", async ({ page }) => {
  const state = await fixture(page);
  const requests: { key: string; body: string | null }[] = [];
  await page.route("**/forms/submissions", async route => {
    const req = route.request();
    requests.push({ key: req.headers()["idempotency-key"], body: req.postData() });
    if (requests.length === 1) return route.abort("connectionreset");
    return route.fallback();
  });
  await page.goto(entry);
  await page.getByLabel(/^Work performed/).fill("No changes between attempts");
  await page.getByRole("button", { name: "Submit record", exact: true }).click();
  await expect(page.getByText(/No submission found/)).toBeVisible();
  expect(requests).toHaveLength(1);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page).toHaveURL(receipt);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(state.calls).toEqual(["/forms/submissions", "/work-items/task/complete"]);
});

test("a different submission from another tab cannot acknowledge local answers", async ({page}) => {
  const state = await fixture(page);
  await page.route("**/forms/submissions", route => {
    state.submitted = true;
    return route.abort("connectionreset");
  });
  await page.goto(entry);
  await page.getByLabel(/^Work performed/).fill("Local work");
  await page.getByRole("button", {name:"Submit record", exact:true}).click();
  await expect(page.locator("section[role=alert]")).toContainText("A different submission exists");
  await expect(page.getByText("Field record saved")).toHaveCount(0);
  await expect(page.getByLabel(/^Work performed/)).toHaveValue("Local work");
  expect(state.calls).toEqual([]);
});


test("returned work recovers the correct revision and never starts blank after a failed read", async ({ page }) => {
  const state = await fixture(page);
  state.historical = state.completed = true;
  for (const failure of ["network", "scope"]) {
    state.badRead = failure === "network" ? 503 : 0;
    state.wrongVisit = failure === "scope";
    await page.goto(entry);
    await expect(page.getByText(/Unable to load the saved Visit draft/)).toBeVisible();
    await expect(page.getByLabel(/^Work performed/)).toHaveCount(0);
  }
  state.wrongVisit = false;
  await page.goto(entry);
  await expect(page.getByText("Repeat test", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "View original" })).toHaveAttribute("href", receipt);
  await expect(page.getByRole("button", { name: "Start fresh" })).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByLabel(/^Work performed/)).toHaveValue("Original findings");
  expect(state.calls).toEqual([]);
  expect(state.unexpected).toEqual([]);
});
