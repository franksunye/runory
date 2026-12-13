import { expect, test, type Page } from "@playwright/test";

// Run against a local Runory server only. No provider, mail, or push calls.
test.use({ locale: "en-US", viewport: { width: 360, height: 780 }, serviceWorkers: "block" });
test.beforeEach(async ({ page, baseURL }) => {
  test.skip(!baseURL || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseURL).hostname), "Local only");
  await page.context().route("**/*", r => new URL(r.request().url()).origin === new URL(baseURL!).origin
    ? r.continue() : r.abort());
});

async function sessions(page: Page, user = false, customer = false) {
  const state = { user, customer, failure: "", writes: [] as string[], unexpected: [] as string[] };
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } });
    const fail = (status: number, code = "ERROR") => route.fulfill({ status, json: { success: false, error: { code } } });
    if (path === "/api/dev/persona") return fail(403);
    if (path === "/api/auth/me") {
      if (state.failure === "auth") return fail(503);
      if (state.failure === "malformed") return ok({ authenticated: "false" });
      return ok({ authenticated: state.user, principal: state.user ? { userId: "tech" } : null });
    }
    if (path === "/api/customer-access/context") {
      if (state.failure === "customer") return fail(503);
      if (state.failure === "denied") return fail(403, "FORBIDDEN");
      if (state.failure === "network") return route.abort();
      return state.customer ? ok({
        grant: { id: "mock", capabilities: [] }, customer: { displayName: "Fixture Client" },
        workspace: { name: "Fixture workshop" }, serviceReports: [], availableActions: [],
      }) : fail(403, "UNAVAILABLE");
    }
    if (path === "/api/workspaces") return ok({ workspaces: [{ workspaceId: "w", workspaceSlug: "repair",
      workspaceName: "Field Crew", organizationName: "Service Ltd", effectiveRole: "member" }] });
    if (req.method() === "POST") {
      state.writes.push(path);
      if (path === "/api/auth/request-otp") return ok({ delivery: "email" });
      if (path === "/api/auth/verify-otp") {
        state.user = true;
        return ok({ principal: { userId: "tech" } });
      }
    }
    state.unexpected.push(path);
    return fail(501);
  });
  return state;
}

test("signed-out launch uses field sign-in and returns to mobile after verification", async ({ page }) => {
  const state = await sessions(page);
  await page.goto("/app");
  const signIn = page.getByRole("link", { name: "Sign in to your workspace" });
  await expect(signIn).toHaveAttribute("href", "/en/login?surface=field");
  await expect(page.getByText(/open the private link/)).toBeVisible();
  const mounted = page.waitForResponse(r => new URL(r.url()).pathname === "/api/auth/me" && page.url().includes("/login?surface=field"));
  await signIn.click();
  await mounted;
  await page.locator("#email").fill("field@example.invalid");
  await page.locator("form button[type=submit]").click();
  await page.locator("#code").fill("123456");
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL("/m");
  await expect(page.getByRole("button", { name: /Field Crew.*member/ })).toBeVisible();
  expect(state.writes).toEqual(["/api/auth/request-otp", "/api/auth/verify-otp"]);
  expect(state.unexpected).toEqual([]);
});

test("switching login language preserves field sign-in through code verification", async ({ page }) => {
  const state = await sessions(page);
  const mounted = page.waitForResponse(r => new URL(r.url()).pathname === "/api/auth/me");
  await page.goto("/en/login?surface=field");
  await mounted;
  await page.locator('[aria-controls="mobile-marketing-navigation"]').click();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page).toHaveURL("/zh/login?surface=field");
  await page.locator("#email").fill("field@example.invalid");
  await page.locator("form button[type=submit]").click();
  await page.locator("#code").fill("123456");
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL("/m");
  await expect(page.getByText("Field Crew")).toBeVisible();
  expect(state.writes).toEqual(["/api/auth/request-otp", "/api/auth/verify-otp"]);
  expect(state.unexpected).toEqual([]);
});

test("an expired staff notification resumes only its authorized destination after sign-in", async ({ page }) => {
  const state = await sessions(page);
  const target = "/m/w/repair/work/job-123";
  let rechecked = 0;
  await page.route("**/api/workspaces/repair/**", route => {
    if (!state.user) return route.fulfill({ status: 401, json: { success: false, error: { message: "Sign in" } } });
    if (route.request().url().includes("/my-work/job-123")) rechecked++;
    return route.fulfill({ status: 403, json: { success: false, error: { message: "Task no longer assigned" } } });
  });
  await page.goto(target + "?from=notification");
  const signIn = page.getByRole("link", { name: "Sign in", exact: true });
  await expect(signIn).toHaveAttribute("href", "/en/login?surface=field#resume=" + target);
  const mounted = page.waitForResponse(r => new URL(r.url()).pathname === "/api/auth/me" && page.url().includes("/login?surface=field"));
  await signIn.click();
  await mounted;
  await page.locator('[aria-controls="mobile-marketing-navigation"]').click();
  await page.getByRole("button", { name: "中文" }).click();
  await expect(page).toHaveURL("/zh/login?surface=field#resume=" + target);
  await page.locator("#email").fill("field@example.invalid");
  await page.locator("form button[type=submit]").click();
  await page.locator("#code").fill("123456");
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL(target);
  await expect.poll(() => rechecked).toBeGreaterThan(0);
  await expect(page.getByText("Task no longer assigned")).toBeVisible();
  await expect(page.getByRole("link", { name: "重新登录" })).toHaveCount(0);
  expect(state.writes).toEqual(["/api/auth/request-otp", "/api/auth/verify-otp"]);
});

test("workspace-only and pre-signed-in field login preserve the mobile destination", async ({ page }) => {
  const state = await sessions(page, true);
  for (const path of ["/app", "/en/login?surface=field"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/m");
    await expect(page.getByText("Field Crew")).toBeVisible();
  }
  expect(state.unexpected).toEqual([]);
});

test("customer-only launch uses the portal and both sessions offer a choice", async ({ page }) => {
  const state = await sessions(page, false, true);
  await page.goto("/app");
  await expect(page).toHaveURL("/en/access");
  await expect(page.getByText("Fixture workshop")).toBeVisible();
  state.user = true;
  await page.goto("/app");
  await expect(page.getByRole("link", { name: "Field work" })).toHaveAttribute("href", "/m");
  const customer = page.getByRole("link", { name: "Customer portal" });
  await expect(customer).toHaveAttribute("href", "/en/access");
  await customer.click();
  await expect(page.getByText("Fixture workshop")).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test("session verification fails closed and retries without launching the wrong surface", async ({ page }) => {
  const state = await sessions(page, true);
  for (const failure of ["auth", "customer", "denied", "network", "malformed"]) {
    state.failure = failure;
    await page.goto("/app");
    await expect(page.getByRole("alert").filter({ hasText: /verify your session/ })).toBeVisible();
    await expect(page).toHaveURL("/app");
    await expect(page.locator("main a")).toHaveCount(0);
  }
  state.failure = "";
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Field Crew")).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test("a retained device can be disabled when the server stops offering push", async ({ page }) => {
  const state = await sessions(page, true);
  await page.addInitScript(() => {
    Object.defineProperty(window, "Notification", { value: { permission: "granted" } });
    Object.defineProperty(window, "PushManager", { value: class {} });
    Object.defineProperty(navigator.serviceWorker, "getRegistration", { value: async () => ({
      pushManager: { getSubscription: async () => ({ endpoint: "https://push.example.invalid/device" }) },
    }) });
  });
  let config: { configured: boolean; publicKey: string | null } = { configured: true, publicKey: "fixture" };
  let registered = true;
  await page.route("**/api/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } });
    if (url.pathname === "/api/workspaces/repair") return ok({ id: "w", slug: "repair", name: "Field Crew" });
    if (url.pathname === "/api/workspaces/repair/packs") return ok([]);
    if (url.pathname === "/api/push/config") return ok(config);
    if (url.pathname === "/api/push/status") {
      expect(req.method()).toBe("POST");
      expect(url.searchParams.get("w")).toBe("repair");
      expect(req.postDataJSON()).toEqual({ endpoint: "https://push.example.invalid/device" });
      return ok({
        subscriptions: registered ? [{ id: "device", status: "active" }] : [],
        currentSubscriptionId: registered ? "device" : null,
        preferences: { globalEnabled: true, approvalReadyEnabled: true },
      });
    }
    if (url.pathname === "/api/push/unsubscribe") {
      expect(req.method()).toBe("DELETE");
      expect(url.searchParams.get("w")).toBe("repair");
      expect(req.postDataJSON()).toEqual({ subscriptionId: "device" });
      registered = false;
      return ok({ disabled: true });
    }
    return route.fallback();
  });

  const send = page.getByRole("button", { name: "Send Test Notification" });
  const disable = page.getByRole("button", { name: "Disable Push" });
  await page.goto("/m/w/repair/account");
  await expect(page.getByText("Push notifications are enabled")).toBeVisible();
  await expect(send).toBeEnabled();
  for (const unavailable of [
    { configured: true, publicKey: null },
    { configured: false, publicKey: "fixture" },
    { configured: false, publicKey: null },
  ]) {
    config = unavailable;
    await page.reload();
    await expect(page.getByText("Push notifications are not available on this server")).toBeVisible();
    await expect(page.getByText("Push notifications are not enabled")).toBeVisible();
    await expect(send).toHaveCount(0);
    await expect(disable).toBeEnabled();
  }
  await disable.click();
  await expect(page.getByRole("button", { name: "Enable Push" })).toBeDisabled();
  expect(registered).toBe(false);
  expect(state.writes).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test.describe("installed shell resources", () => {
  test.use({ serviceWorkers: "allow" });
  test("the served root manifest, icons and actual worker use the launch contract", async ({ page, baseURL }) => {
    await sessions(page, true);
    await page.goto("/app");
    await expect(page.getByText("Field Crew")).toBeVisible();
    const manifest = page.locator("link[rel=manifest]");
    await expect(manifest).toHaveAttribute("href", "/manifest.json");
    const response = await page.request.get("/manifest.json");
    expect(response.ok()).toBe(true);
    const metadata = await response.json();
    expect(metadata).toMatchObject({ id: "/runory", name: "Runory", scope: "/", start_url: "/app", display: "standalone" });
    expect(metadata.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192" }), expect.objectContaining({ sizes: "512x512" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
    ]));
    for (const icon of metadata.icons) {
      expect(new URL(icon.src, baseURL).origin).toBe(new URL(baseURL!).origin);
      const image = await page.request.get(icon.src);
      expect(image.ok()).toBe(true);
      expect(image.headers()["content-type"]).toContain("image/png");
      const data = await image.body();
      expect(data.subarray(1, 4).toString()).toBe("PNG");
      expect(data.readUInt32BE(16) + "x" + data.readUInt32BE(20)).toBe(icon.sizes);
    }
    await expect.poll(() => page.evaluate(async () => {
      const sw = await navigator.serviceWorker.getRegistration("/");
      return { scope: sw?.scope, script: sw?.active?.scriptURL, state: sw?.active?.state };
    })).toMatchObject({ scope: new URL("/", baseURL).href, script: new URL("/sw.js", baseURL).href, state: "activated" });
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await expect(page.getByRole("button", { name: /New version available/ })).toHaveCount(0);
    const keys = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async name =>
      (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname)))).flat());
    expect(keys).toContain("/m/offline.html");
    expect(keys.filter(k => k.startsWith("/api/"))).toEqual([]);
  });
});

const workPath = "/m/w/repair/work/task";
const formPath = workPath + "/form";
const api = "/api/workspaces/repair";
async function forms(page: Page) {
  // Form tests replace the controller in a local, SW-blocked context.
  await page.addInitScript(() => {
    Object.defineProperty(navigator.serviceWorker, "controller", { value: {}, configurable: true });
  });
  const state = { saved: 0, blockSave: false, uploads: 0, writes: [] as string[], unexpected: [] as string[],
    release: () => {}, draft: null as unknown };
  const hold = new Promise<void>(resolve => { state.release = resolve; });
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } });
    if (req.method() === "POST") {
      state.writes.push(path);
      if (path === api + "/commands/form_submission.save_draft") {
        if (state.blockSave) await hold;
        state.saved++;
        state.draft = req.postDataJSON();
        return ok({ submissionId: "draft" });
      }
      if (path === api + "/uploads") {
        ++state.uploads;
        if (state.uploads === 1) {
          await hold;
          return;
        }
        return ok({ attachmentId: "uploaded-photo" });
      }
    } else if (req.method() === "GET") {
      if (path === "/api/dev/persona") return route.fulfill({ status: 403, json: { error: "Not available" } });
      if (path === "/api/auth/me") return ok({ authenticated: true, principal: { userId: "tech" } });
      if (path === api + "/packs") return ok([]);
      if (path === api) return ok({ id: "workspace", currentUser: { userId: "tech" }, workspaceRole: "member",
        accessSummary: { permissions: ["forms.submission.submit", "visit.execute"] } });
      if (path === api + "/my-work/task") return ok({ id: "task", version: 2, workspace_id: "workspace",
        instance_id: "visit_execution:visit", step_id: "step", subject_type: "service_visit", subject_id: "visit",
        assignee_type: "user", assignee_id: "tech", form_binding_id: "binding", status: "ready", kind: "form",
        title: "Field service task", created_at: "2026-11-01T18:00:00Z", due_at: null });
      if (path === api + "/objects/service_visit/records/visit") return ok({
        id: "visit", title: "Annual inspection", status: "on_site", customer_name: "Fixture", site_name: "West branch",
      });
      if (path === api + "/service-visits/visit/execution") return ok({ requirements: [{
        id: "step", binding_id: "binding", work_item_id: "task", form_definition_id: "definition",
        form_version_id: "pinned", form_key: "record", work_item_status: "ready",
        submission_id: null, submission_status: null,
      }] });
      if (path === api + "/forms/definitions/record") return ok({
        definition: { id: "definition", name: "Service record", form_key: "record" },
        schema: { blocks: [
          { id: "work", block_type: "field", field_key: "work_performed", field_type: "text", label: "Work performed", required: true },
          { id: "photos", block_type: "evidence", label: "Service photos", accepted_types: ["image/png"] },
        ] },
      });
      if (path === api + "/uploads") return ok({ maxFileSizeBytes: 10485760, allowedContentTypes: ["image/png"] });
    }
    state.unexpected.push(req.method() + " " + path);
    return route.fulfill({ status: 501, json: { success: false } });
  });
  return state;
}

async function announceUpgrade(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator.serviceWorker, "controller", { value: {}, configurable: true });
    navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
  });
  const banner = page.getByRole("button", { name: /New version available/ });
  await expect(banner).toBeVisible();
  return banner;
}

test("dirty Visit form preserves input on canceled link and browser back, including a pending draft", async ({ page }) => {
  const state = await forms(page);
  state.blockSave = true;
  await page.goto(workPath);
  await page.locator('a[href="' + formPath + '"]').click();
  const work = page.getByLabel(/^Work performed/);
  await work.fill("Measured pressure");
  try {
    const prompts: string[] = [];
    page.on("dialog", async dialog => { prompts.push(dialog.type()); await dialog.dismiss(); });
    await page.getByRole("link", { name: "Visit", exact: true }).click();
    await expect.poll(() => prompts.length, { timeout: 2500 }).toBe(1);
    await expect(work).toHaveValue("Measured pressure");
    await expect.poll(() => state.writes.length).toBe(1);
    await page.evaluate(() => history.back());
    await expect.poll(() => prompts.length, { timeout: 3000 }).toBe(2);
    await expect(page).toHaveURL(formPath);
    await expect(work).toHaveValue("Measured pressure");
    expect(prompts).toEqual(["confirm", "confirm"]);
    expect(await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
    expect(state.unexpected).toEqual([]);
  } finally {
    state.release();
  }
});

test("upgrade is disabled offline, deferred with unsaved work, and enabled after server acknowledgment", async ({ page, context }) => {
  const state = await forms(page);
  state.blockSave = true;
  await page.goto(formPath);
  const work = page.getByLabel(/^Work performed/);
  await work.fill("Hold pending save");
  try {
    const prompt = await announceUpgrade(page);
    await prompt.click();
    const deferred = page.getByRole("button", { name: /Save your work first/ });
    await expect(deferred).toBeVisible();
    await expect(work).toHaveValue("Hold pending save");
    await expect.poll(() => state.writes.length).toBe(1);
    await context.setOffline(true);
    await expect(page.getByRole("button", { name: /Reconnect to update/ })).toBeDisabled();
    await expect(work).toHaveValue("Hold pending save");
    await context.setOffline(false);
    state.release();
    await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
    await Promise.all([page.waitForEvent("framenavigated", { predicate: frame => frame === page.mainFrame(), timeout: 10000 }), deferred.click()]);
    expect(state.saved).toBe(1);
    expect(state.unexpected).toEqual([]);
  } finally {
    await context.setOffline(false);
    state.release();
  }
});

test("a native XHR timeout blocks submission and upgrade until the retained photo is retried", async ({ page }) => {
  const state = await forms(page);
  // Keep the browser's XHR timeout event. Shorten only the first stalled test request.
  await page.addInitScript(() => {
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function(body) {
      if (body instanceof FormData && body.has("file")) {
        const list = ((window as Window & { uploadTimers?: number[] }).uploadTimers ??= []);
        list.push(this.timeout);
        if (list.length === 1) this.timeout = 600;
      }
      return send.call(this, body);
    };
  });
  await page.goto(formPath);
  await page.getByLabel(/^Work performed/).fill("New fuse");
  await page.locator("[data-evidence-summary]").click();
  await expect(page.getByRole("button", { name: "Choose photo" })).toBeEnabled();
  await page.locator("input[type=file][multiple]").setInputFiles({
    name: "test.png", mimeType: "image/png", buffer: Buffer.from("synthetic"),
  });
  try {
    await expect(page.getByText("Upload timed out. Please retry.")).toBeVisible();
    await page.getByRole("button", { name: "Submit record" }).click();
    await expect(page.getByText("Retry or remove the attachments that failed to upload.")).toBeVisible();
    expect(state.writes).not.toContain(api + "/forms/submissions");
    await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
    const prompt = await announceUpgrade(page);
    await prompt.click();
    await expect(page.getByRole("button", { name: /Save your work first/ })).toBeVisible();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove attachment" })).toBeVisible();
    expect(state.uploads).toBe(2);
    await expect.poll(() => JSON.stringify(state.draft)).toContain("uploaded-photo");
    expect(await page.evaluate(() => (window as Window & { uploadTimers?: number[] }).uploadTimers)).toEqual([90000, 90000]);
    expect(state.unexpected).toEqual([]);
  } finally { state.release(); }
});

test("without Navigation API, canceled back preserves the form and confirmed back aborts the upload", async ({ page }) => {
  const state = await forms(page);
  state.blockSave = true;
  await page.addInitScript(() => {
    Object.defineProperty(window, "navigation", { value: undefined, configurable: true });
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function(body) {
      if (body instanceof FormData && body.has("file")) {
        this.addEventListener("abort", () => sessionStorage.setItem("fixture-aborted", "yes"));
      }
      return send.call(this, body);
    };
  });
  await page.goto(workPath);
  await page.locator('a[href="' + formPath + '"]').click();
  const work = page.getByLabel(/^Work performed/);
  await work.fill("Unsaved entries");
  await page.locator("[data-evidence-summary]").click();
  await expect(page.getByRole("button", { name: "Choose photo" })).toBeEnabled();
  await page.locator("input[type=file][multiple]").setInputFiles({
    name: "file.png", mimeType: "image/png", buffer: Buffer.from("fixture"),
  });
  const prompts: string[] = [];
  page.on("dialog", async dialog => {
    prompts.push(dialog.type());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  try {
    await expect.poll(() => state.uploads).toBe(1);
    await page.evaluate(() => history.back());
    await expect.poll(() => prompts.length, { timeout: 4000 }).toBe(1);
    await expect(page).toHaveURL(formPath);
    await expect(work).toHaveValue("Unsaved entries");
    await expect(page.getByText("Uploading…")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("fixture-aborted"))).toBeNull();
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL(workPath);
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("fixture-aborted"))).toBe("yes");
    expect(prompts).toEqual(["confirm", "confirm"]);
    expect(state.unexpected).toEqual([]);
  } finally {
    state.release();
  }
});
