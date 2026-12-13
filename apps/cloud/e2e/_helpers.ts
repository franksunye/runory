import { expect, type Page, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface WorkspaceContext {
  workspaceId: string;
  workspaceSlug: string;
}

export async function switchPersona(page: Page, personaId: string) {
  // This test-only endpoint sets the same cookie on repeated requests; it
  // does not execute a business Command. Avoid a stale keep-alive socket and
  // retry ECONNRESET once. All HTTP/identity/business assertions remain hard.
  const response = await page.request.post("/api/dev/persona", {
    data: { personaId },
    headers: { "X-Requested-With": "XMLHttpRequest", Connection: "close" },
    maxRetries: 1,
  });
  if (!response.ok()) {
    throw new Error(
      `Switch to ${personaId} failed with HTTP ${response.status()}: ${await response.text()}`,
    );
  }
  const result = await response.json();
  expect(result, "test persona selection returns the requested identity").toMatchObject({ success: true, personaId });
}

export async function resolveWorkspace(page: Page): Promise<WorkspaceContext> {
  const response = await page.request.get("/api/auth/me");
  expect(response.ok(), "auth/me succeeds").toBeTruthy();
  const body = await response.json();
  const workspaces = (body.data?.workspaces ?? []) as Array<Record<string, string>>;
  expect(workspaces.length, "at least one workspace is available").toBeGreaterThan(0);
  const demo = workspaces.find((workspace) => workspace.workspaceName === "Demo Workspace")
    ?? workspaces[0];
  const workspaceId = demo.workspaceId ?? demo.id;
  const workspaceSlug = demo.workspaceSlug ?? demo.slug;
  expect(workspaceId, "workspaceId").toBeTruthy();
  expect(workspaceSlug, "workspaceSlug").toBeTruthy();
  return { workspaceId, workspaceSlug };
}

export async function fillField(page: Page, fieldKey: string, value: string) {
  await page.locator(`#field-${fieldKey}`).fill(value);
}

export async function selectField(page: Page, fieldKey: string, value: string) {
  await page.locator(`#field-${fieldKey}`).selectOption(value);
}

export async function chooseLookup(page: Page, fieldKey: string, searchText: string) {
  const field = page.locator(`#field-${fieldKey}`);
  await field.click();
  await field.fill(searchText);
  const option = page.getByRole("option", { name: searchText });
  await expect(option.first()).toBeVisible();
  await option.first().click();
  await expect(field).toHaveValue(searchText);
}

export async function saveFormAndWaitForCreate(page: Page, objectKey: string) {
  const responsePromise = page.waitForResponse((response) => {
    if (response.request().method() !== "POST") return false;
    if (!response.url().includes(`/objects/${objectKey}/records`)) return false;
    return !/\/records\/[^/?]+$/.test(new URL(response.url()).pathname);
  }, { timeout: 30_000 });
  await page.getByRole("button", { name: /^(Save|保存)$/ }).click();
  const response = await responsePromise;
  const body = await response.json().catch(() => ({} as {
    success?: boolean;
    error?: { message?: string };
    data?: { id?: string };
    id?: string;
  }));
  expect(
    response.ok() && body.success !== false,
    `${objectKey} create succeeds: ${body.error?.message ?? response.status()}`,
  ).toBeTruthy();
  const id = body.data?.id ?? body.id;
  expect(id, `${objectKey} create returns id`).toBeTruthy();
  if (objectKey === "quote" || objectKey === "work_order") {
    const url = new URL(response.url());
    url.pathname += "/" + encodeURIComponent(id);
    const saved = await page.request.get(url.toString());
    expect(saved.ok()).toBe(true);
    const record = (await saved.json()).data;
    expect(record.status).toBe(objectKey === "quote" ? "draft" : "new");
    if (objectKey === "quote") expect(Number(record.version)).toBe(1);
  }
  return String(id);
}

export async function assertListUrl(page: Page, workspaceSlug: string, segment: string) {
  await expect(page).toHaveURL(
    new RegExp(`/w/${workspaceSlug}/${segment}/?(?:\\?.*)?$`),
  );
}

export async function createCustomerParties(
  page: Page,
  workspace: WorkspaceContext,
  runToken: string,
) {
  const companyName = `${runToken} Customer Co`;
  const contactName = `${runToken} Contact`;
  const siteName = `${runToken} Site`;
  const { workspaceId, workspaceSlug } = workspace;

  await page.goto(`/w/${workspaceSlug}/companies/new`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#field-name")).toBeVisible();
  await fillField(page, "name", companyName);
  await selectField(page, "lifecycle_stage", "customer");
  const companyId = await saveFormAndWaitForCreate(page, "company");
  await assertListUrl(page, workspaceSlug, "companies");

  await page.goto(`/w/${workspaceSlug}/contacts/new`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#field-name")).toBeVisible();
  await fillField(page, "name", contactName);
  await fillField(page, "email", `${runToken.toLowerCase().replace(/[^a-z0-9]/g, "")}@example.test`);
  await chooseLookup(page, "primary_company_id", companyName);
  await selectField(page, "lifecycle_stage", "customer");
  const contactId = await saveFormAndWaitForCreate(page, "contact");
  await assertListUrl(page, workspaceSlug, "contacts");

  await page.goto(`/w/${workspaceSlug}/service-sites/new`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#field-name")).toBeVisible();
  await fillField(page, "name", siteName);
  await fillField(page, "address", `${runToken} Warehouse Road`);
  await chooseLookup(page, "company_id", companyName);
  await chooseLookup(page, "primary_contact_id", contactName);
  await selectField(page, "status", "active");
  const siteId = await saveFormAndWaitForCreate(page, "service_site");
  await assertListUrl(page, workspaceSlug, "service-sites");

  const company = await page.request.get(
    `/api/workspaces/${workspaceId}/objects/company/records/${companyId}`,
  );
  expect((await company.json()).data.lifecycle_stage).toBe("customer");

  return { companyId, contactId, siteId, companyName, contactName, siteName };
}

export async function getRecord(
  page: Page,
  workspaceId: string,
  objectKey: string,
  recordId: string,
) {
  const response = await page.request.get(
    `/api/workspaces/${workspaceId}/objects/${objectKey}/records/${recordId}`,
    // Retry a reset idle connection once for this read. HTTP errors still fail.
    { maxRetries: 1 },
  );
  expect(response.ok(), `read ${objectKey} ${recordId}`).toBeTruthy();
  return (await response.json()).data as Record<string, unknown>;
}

export async function expectRecordStatus(
  page: Page,
  workspaceId: string,
  objectKey: string,
  recordId: string,
  status: string,
) {
  await expect.poll(async () => {
    const record = await getRecord(page, workspaceId, objectKey, recordId);
    return String(record.status ?? "");
  }, { timeout: 30_000, message: `${objectKey} reaches status ${status}` }).toBe(status);
}

export async function clickAndAwaitPost(
  page: Page,
  buttonName: RegExp,
  urlIncludes: string | RegExp,
) {
  const matchesUrl = (url: string) =>
    typeof urlIncludes === "string" ? url.includes(urlIncludes) : urlIncludes.test(url);
  const [response] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "POST" && matchesUrl(response.url()),
    { timeout: 30_000 }),
    page.getByRole("button", { name: buttonName }).first().click({ timeout: 30_000 }),
  ]);
  const body = await response.json().catch(() => ({} as {
    success?: boolean;
    error?: { message?: string };
  }));
  expect(
    response.ok(),
    `${String(urlIncludes)} HTTP ok: ${body.error?.message ?? response.status()}`,
  ).toBeTruthy();
  if ("success" in body) {
    expect(
      body.success,
      `${String(urlIncludes)} succeeds: ${body.error?.message ?? "unknown"}`,
    ).toBeTruthy();
  }
  return body;
}

/** Prove the action exists for an eligible actor, then verify UI/API denial. */
export async function expectCommandDeniedFromUi(
  page: Page,
  buttonName: RegExp,
  urlIncludes: string | RegExp,
  options: {
    workspaceId: string;
    objectKey: string;
    recordId: string;
    recordPath: string;
    commandType: string;
    allowedPersonaId: string;
    deniedPersonaId: string;
    recordVisibility: "visible" | "hidden";
    /** Default is strict permission denial; opt in only when the command conceals an invisible target. */
    commandDenial?: "permission" | "hidden_record";
    input?: Record<string, unknown>;
    submitUi?: () => Promise<void>;
  },
) {
  const recordSuffix = `/objects/${options.objectKey}/records/${options.recordId}`;
  const waitForGet = (suffix: string) => page.waitForResponse((response) =>
    response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(suffix),
  );
  // Unload the previous record before changing identity. Its SWR requests
  // can still be in flight, even when the next persona visits the same URL.
  await page.goto("about:blank");
  await switchPersona(page, options.allowedPersonaId);
  await page.goto(options.recordPath, { waitUntil: "domcontentloaded" });
  const allowedButton = page.getByRole("button", { name: buttonName }).first();
  await expect(allowedButton, `${options.commandType} is visible to the eligible actor`).toBeVisible();
  await expect(allowedButton).toBeEnabled();
  const before = await getRecord(page, options.workspaceId, options.objectKey, options.recordId);
  expect(before.id).toBe(options.recordId);

  await page.goto("about:blank");
  await switchPersona(page, options.deniedPersonaId);
  const [recordResponse, commandsResponse] = await Promise.all([
    waitForGet(recordSuffix),
    waitForGet(`${recordSuffix}/commands`),
    page.goto(options.recordPath, { waitUntil: "domcontentloaded" }),
  ]);
  const recordHeading = page.getByRole("heading", { name: String(before.title ?? before.name), exact: true });
  const hidden = options.recordVisibility === "hidden";
  const notFoundMessage = `Record ${options.recordId} not found`;
  if (hidden) {
    for (const response of [recordResponse, commandsResponse]) {
      expect(response.status()).toBe(404);
      expect(await response.json()).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
    }
    await expect(page.getByRole("alert").filter({ hasText: notFoundMessage })).toBeVisible();
    await expect(recordHeading).toHaveCount(0);
    await expect(page.getByRole("button", { name: buttonName })).toHaveCount(0);
  } else {
    expect(recordResponse.status()).toBe(200);
    expect((await recordResponse.json()).data.id).toBe(options.recordId);
    expect(commandsResponse.status()).toBe(200);
    const commandsBody = await commandsResponse.json() as { data: { commands: Array<{ key: string }> } };
    expect(commandsBody.data.commands.map((command) => command.key)).not.toContain(options.commandType);
    await expect(recordHeading).toBeVisible();
  }
  if (options.commandType === "quote.approve") {
    // Workflow decisions load independently of the record command toolbar.
    // Wait for the rendered panel before deciding whether Approve is omitted.
    await expect(page.getByRole("heading", { name: /^(Work Items|工作项)$/ })).toBeVisible();
  }

  const matchesUrl = (url: string) =>
    typeof urlIncludes === "string" ? url.includes(urlIncludes) : urlIncludes.test(url);
  const button = page.getByRole("button", { name: buttonName }).first();
  if (await button.isVisible()) {
    const responsePromise = page.waitForResponse((response) =>
      response.request().method() === "POST" && matchesUrl(response.url()),
    { timeout: 30_000 });
    await button.click();
    // Some actions open an input form before submitting a command.
    await options.submitUi?.();
    const response = await responsePromise;
    const body = await response.json() as { success?: boolean; error?: { code?: string; message?: string } };
    expect(response.status(), `${options.commandType} UI permission denial: ${body.error?.message}`).toBe(403);
    expect(body.success).toBe(false);
    expect(["PERMISSION_DENIED", "AUTH_FORBIDDEN", "ASSIGNEE_NOT_ELIGIBLE"]).toContain(body.error?.code);
  }

  // An absent button alone is not denial evidence: send an otherwise valid
  // command as the denied actor and require the exact authorization boundary.
  const response = await page.request.post(
    `/api/workspaces/${options.workspaceId}/commands/${options.commandType}`,
    {
      data: {
        aggregateId: options.recordId,
        expectedVersion: Number(before.aggregate_version),
        ...options.input,
      },
      headers: { "X-Requested-With": "XMLHttpRequest" },
    },
  );
  const body = await response.json() as { success?: boolean; error?: { code?: string; message?: string } };
  expect(body.success).toBe(false);
  if (options.commandDenial === "hidden_record") {
    // The eligible actor saw the record/action above, while both denied-actor
    // GETs proved the record is hidden. Do not accept another 4xx failure.
    expect(options.recordVisibility).toBe("hidden");
    expect(response.status(), `${options.commandType} API visibility denial: ${body.error?.message}`).toBe(404);
    expect(body.error?.code).toBe("NOT_FOUND");
  } else {
    expect(response.status(), `${options.commandType} API permission denial: ${body.error?.message}`).toBe(403);
    expect(["PERMISSION_DENIED", "AUTH_FORBIDDEN"]).toContain(body.error?.code);
  }
  if (options.objectKey === "work_order") {
    // The field app has its own record detail page, independent of the office toolbar.
    await page.goto("about:blank");
    const [mobileRecord] = await Promise.all([
      waitForGet(recordSuffix),
      page.goto(`/m${options.recordPath}`, { waitUntil: "domcontentloaded" }),
    ]);
    expect(mobileRecord.status()).toBe(hidden ? 404 : 200);
    if (hidden) {
      // Mobile combines hidden and missing records without exposing a raw ID.
      expect(await mobileRecord.json()).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
      await expect(page.getByRole("status").filter({ hasText: /Record unavailable or access denied\.|记录不可用或无权查看。/ })).toBeVisible();
      await expect(page.getByText(notFoundMessage, { exact: true })).toHaveCount(0);
      await expect(recordHeading).toHaveCount(0);
    } else {
      await expect(recordHeading).toBeVisible();
    }
    await expect(page.getByRole("button", { name: buttonName })).toHaveCount(0);
  }
  // A technician cannot read unassigned work even to verify the postcondition.
  await switchPersona(page, options.allowedPersonaId);
  const after = await getRecord(page, options.workspaceId, options.objectKey, options.recordId);
  expect(after.status, "denied command preserves status").toBe(before.status);
  expect(after.aggregate_version, "denied command preserves aggregate version").toBe(before.aggregate_version);
}


export async function approveInReviewQuote(
  page: Page,
  workspaceSlug: string,
  workspaceId: string,
  quoteId: string,
) {
  await page.goto(`/w/${workspaceSlug}/quotes/${quoteId}`, { waitUntil: "domcontentloaded" });
  const claim = page.getByRole("button", { name: /^(Claim to own|Claim|认领以负责|认领)$/ }).first();
  if (await claim.isVisible().catch(() => false)) {
    await clickAndAwaitPost(page, /^(Claim to own|Claim|认领以负责|认领)$/, /\/work-items\/[^/]+\/claim/);
    await page.goto(`/w/${workspaceSlug}/quotes/${quoteId}`, { waitUntil: "domcontentloaded" });
  }

  const approve = page.getByRole("button", { name: /^(Approve|批准)$/ }).first();
  await expect(approve, "Approve action is available for Sales Manager").toBeVisible();
  const responsePromise = page.waitForResponse((response) => {
    if (response.request().method() !== "POST" || response.status() >= 500) return false;
    const url = response.url();
    return url.includes("/decisions") || url.includes("/commands/quote.approve");
  }, { timeout: 30_000 });
  await approve.click();
  const response = await responsePromise;
  const body = await response.json().catch(() => ({} as { success?: boolean }));
  expect(response.ok(), "approve HTTP ok").toBeTruthy();
  if ("success" in body) expect(body.success).toBeTruthy();
  await expectRecordStatus(page, workspaceId, "quote", quoteId, "approved");
}

export async function ensureSalesQuoteRoleAssignments(
  page: Page,
  workspaceId: string,
) {
  await switchPersona(page, "dev-local-owner");
  const [groupsRes, peopleRes] = await Promise.all([
    page.request.get(`/api/workspaces/${workspaceId}/permission-groups`),
    page.request.get(`/api/workspaces/${workspaceId}/people`),
  ]);
  expect(groupsRes.ok()).toBeTruthy();
  expect(peopleRes.ok()).toBeTruthy();
  const groups = (await groupsRes.json()).data as Array<Record<string, string>>;
  const people = (await peopleRes.json()).data as Array<Record<string, string>>;
  const byName = new Map(people.map((person) => [person.displayName, person.id]));
  const salesQuoteGroups = groups.filter((group) => group.packId === "sales-quote-pack");
  const repGroup = salesQuoteGroups.find((group) => group.groupKey === "sales_representative");
  const managerGroup = salesQuoteGroups.find((group) => group.groupKey === "sales_manager");
  expect(repGroup?.id, "sales-quote sales_representative group").toBeTruthy();
  expect(managerGroup?.id, "sales-quote sales_manager group").toBeTruthy();
  const sarahId = byName.get("Sarah Chen");
  const michaelId = byName.get("Michael Torres");
  expect(sarahId, "Sarah Chen user id").toBeTruthy();
  expect(michaelId, "Michael Torres user id").toBeTruthy();
  for (const [groupId, userId] of [
    [repGroup!.id, sarahId!],
    [managerGroup!.id, michaelId!],
  ] as const) {
    const response = await page.request.post(
      `/api/workspaces/${workspaceId}/permission-groups/${groupId}/assignments`,
      {
        data: { userId },
        headers: { "X-Requested-With": "XMLHttpRequest" },
      },
    );
    expect(response.ok(), `assign ${userId} to ${groupId}`).toBeTruthy();
  }
}

export function loadCloudEnv(envPath = resolve(__dirname, "../.env.local")): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // The release runner supplies a sealed, fresh local environment. Do not
  // allow a developer's dotenv file to redirect a write-capable test helper.
  if (env.RUNORY_ISOLATED_VERIFICATION === "true") return env;
  if (!existsSync(envPath)) return env;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx);
    let value = trimmed.slice(idx + 1);
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (env[key] === undefined) env[key] = value;
  }
  return env;
}

export function syncPackPermissionGroups() {
  const env = loadCloudEnv();
  if (env.RUNORY_ISOLATED_VERIFICATION === "true" && (
    !env.RUNORY_VERIFICATION_DATABASE_URL?.startsWith("file:")
    || env.LIBSQL_URL !== env.RUNORY_VERIFICATION_DATABASE_URL
    || Boolean(env.LIBSQL_AUTH_TOKEN)
  )) throw new Error("Isolated verification may only write its fresh local database");
  // The release runner already synchronized this specific fixture before browser startup.
  // Standalone suites continue to perform their normal permission setup.
  if (env.RUNORY_ISOLATED_VERIFICATION === "true" && env.RUNORY_E2E_SYNCED_PERMISSIONS_DB === env.LIBSQL_URL) return;
  execFileSync(process.execPath, ["--import", "tsx", "scripts/sync-pack-permission-groups.mjs"], {
    cwd: resolve(__dirname, ".."),
    env,
    stdio: "pipe",
  });
}

export async function ensureFsmRoleAssignments(page: Page, workspaceId: string) {
  await switchPersona(page, "dev-local-owner");
  const [groupsRes, peopleRes] = await Promise.all([
    page.request.get(`/api/workspaces/${workspaceId}/permission-groups`),
    page.request.get(`/api/workspaces/${workspaceId}/people`),
  ]);
  expect(groupsRes.ok()).toBeTruthy();
  expect(peopleRes.ok()).toBeTruthy();
  const groups = (await groupsRes.json()).data as Array<Record<string, string>>;
  const people = (await peopleRes.json()).data as Array<Record<string, string>>;
  const byName = new Map(people.map((person) => [person.displayName, person.id]));
  const fsmGroups = groups.filter((group) => group.packId === "fsm-pack");
  const wanted = [
    ["dispatcher", "Lisa Wang"],
    ["field_technician", "David Park"],
    ["service_supervisor", "Robert Kim"],
  ] as const;
  for (const [groupKey, displayName] of wanted) {
    const group = fsmGroups.find((item) => item.groupKey === groupKey);
    const userId = byName.get(displayName);
    expect(group?.id, `fsm ${groupKey} group`).toBeTruthy();
    expect(userId, `${displayName} user id`).toBeTruthy();
    const response = await page.request.post(
      `/api/workspaces/${workspaceId}/permission-groups/${group!.id}/assignments`,
      {
        data: { userId },
        headers: { "X-Requested-With": "XMLHttpRequest" },
      },
    );
    expect(response.ok(), `assign ${displayName} to ${groupKey}`).toBeTruthy();
  }
}

export function localDateTimeOffset(hoursFromNow: number): string {
  const date = new Date(Date.now() + hoursFromNow * 3_600_000);
  return formatLocalDateTime(date);
}

export function formatLocalDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Far-future, call-unique window so repeated G2-S2 runs do not stack David Park conflicts. */
export function uniqueDispatchWindow(durationHours = 2): { start: string; end: string } {
  const nonce = process.hrtime.bigint();
  // Spread by unique minutes across a wide far-future band (avoids 2h overlaps from back-to-back runs).
  const startMs = Date.now() + 180 * 86_400_000 + Number(nonce % 8_000_000n) * 60_000;
  const start = new Date(startMs);
  start.setSeconds(0, 0);
  const end = new Date(start.getTime() + durationHours * 3_600_000);
  return { start: formatLocalDateTime(start), end: formatLocalDateTime(end) };
}

export async function createConvertedWorkOrder(
  page: Page,
  workspace: WorkspaceContext,
  runToken: string,
) {
  const quoteNumber = `Q-${runToken}`;
  const quoteTitle = `${runToken} Commercial repair proposal`;
  const { companyId, contactId, siteId, companyName, contactName, siteName } =
    await createCustomerParties(page, workspace, runToken);

  await switchPersona(page, "persona:sales-rep");
  await page.goto(`/w/${workspace.workspaceSlug}/quotes/new`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#field-title")).toBeVisible();
  await fillField(page, "quote_number", quoteNumber);
  await fillField(page, "title", quoteTitle);
  await expect(page.locator("#field-status, #field-work_order_id, #field-grand_total")).toHaveCount(0);
  await expect(page.locator("#field-version")).toHaveCount(0);
  await fillField(page, "currency", "USD");
  await chooseLookup(page, "company_id", companyName);
  await chooseLookup(page, "contact_id", contactName);
  await chooseLookup(page, "service_site_id", siteName);
  const quoteId = await saveFormAndWaitForCreate(page, "quote");

  await page.goto(
    `/w/${workspace.workspaceSlug}/quote-lines/new?parentField=quote_id&parentId=${encodeURIComponent(quoteId)}&returnTo=${encodeURIComponent(`/w/${workspace.workspaceSlug}/quotes/${quoteId}`)}`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(page.locator("#field-description")).toBeVisible();
  await fillField(page, "description", `${runToken} Labor`);
  await fillField(page, "quantity", "2");
  await fillField(page, "unit_price", "150");
  await fillField(page, "discount_amount", "0");
  await fillField(page, "tax_amount", "0");
  await fillField(page, "sort_order", "1");
  await saveFormAndWaitForCreate(page, "quote_line");

  await page.goto(`/w/${workspace.workspaceSlug}/quotes/${quoteId}`, { waitUntil: "domcontentloaded" });
  await clickAndAwaitPost(
    page,
    /^(Submit for approval|提交审批|提交批准)$/,
    "/commands/quote.submit_for_approval",
  );
  await expectRecordStatus(page, workspace.workspaceId, "quote", quoteId, "in_review");

  await switchPersona(page, "persona:sales-manager");
  await approveInReviewQuote(page, workspace.workspaceSlug, workspace.workspaceId, quoteId);

  await switchPersona(page, "dev-local-owner");
  await page.goto(`/w/${workspace.workspaceSlug}/quotes/${quoteId}`, { waitUntil: "domcontentloaded" });
  await clickAndAwaitPost(page, /^(Mark as sent to customer|标记为已发给客户)$/, "/commands/quote.mark_sent");
  await expectRecordStatus(page, workspace.workspaceId, "quote", quoteId, "sent");
  // Same actor, same record: exercise the live Command projection instead
  // of restarting the entire client and every metadata query after each POST.
  await expect(page.getByRole("button", { name: /^(Record customer acceptance|记录客户接受)$/ }).first()).toBeEnabled();
  await clickAndAwaitPost(page, /^(Record customer acceptance|记录客户接受)$/, "/commands/quote.accept");
  await expectRecordStatus(page, workspace.workspaceId, "quote", quoteId, "accepted");
  await expect(page.getByRole("button", { name: /^(Convert to work order|转为工单)$/ }).first()).toBeEnabled();
  await clickAndAwaitPost(
    page,
    /^(Convert to work order|转为工单)$/,
    "/commands/quote.convert_to_work_order",
  );
  await expectRecordStatus(page, workspace.workspaceId, "quote", quoteId, "converted");

  const quote = await getRecord(page, workspace.workspaceId, "quote", quoteId);
  const workOrderId = String(quote.work_order_id ?? "");
  expect(workOrderId).toBeTruthy();

  return {
    quoteId,
    workOrderId,
    companyId,
    contactId,
    siteId,
    companyName,
    contactName,
    siteName,
    quoteTitle,
  };
}

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export async function findVisitForWorkOrder(
  page: Page,
  workspaceId: string,
  workOrderId: string,
) {
  let visitId = "";
  await expect.poll(async () => {
    const response = await page.request.get(
      `/api/workspaces/${workspaceId}/objects/service_visit/records?filter.work_order_id=${encodeURIComponent(workOrderId)}&limit=100`,
    );
    if (!response.ok()) return false;
    const body = await response.json();
    const records = (body.data ?? []) as Array<Record<string, unknown>>;
    const visit = records.find((record) => String(record.work_order_id ?? "") === workOrderId);
    if (!visit?.id) return false;
    visitId = String(visit.id);
    return true;
  }, { timeout: 30_000, message: "service visit appears for work order" }).toBeTruthy();
  return visitId;
}

export async function getVisitWorkItemId(page: Page, workspaceId: string, visitId: string) {
  const response = await page.request.get(
    `/api/workspaces/${workspaceId}/service-visits/${visitId}/execution`,
  );
  expect(response.ok(), "visit execution requirements").toBeTruthy();
  const body = await response.json();
  const requirements = (body.data?.requirements ?? []) as Array<Record<string, unknown>>;
  const workItemId = requirements.map((item) => item.work_item_id).find(Boolean);
  expect(workItemId, "required form work_item_id").toBeTruthy();
  return String(workItemId);
}

export async function fillServiceVisitCompletionForm(
  page: Page,
  workItemId: string,
  workPerformed: string,
) {
  await expect(page.getByRole("button", { name: /^(Submit record|提交记录)$/ })).toBeVisible({
    timeout: 30_000,
  });

  const passButtons = page.getByRole("button", { name: /^Pass$/ });
  await expect(passButtons).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) {
    await passButtons.nth(index).click();
  }

  await page.getByLabel(/^Work Performed/).fill(workPerformed);
  await page.getByLabel(/^System Status After Service/).selectOption("operational");

  // Match the real user path: the visible picker stays disabled while the
  // deployment's upload policy loads. Setting the hidden input directly can
  // otherwise bypass that gate and create failed entries without an upload.
  await expect(page.getByRole("button", { name: "Choose photo", exact: true }).first()).toBeEnabled({ timeout: 30_000 });
  const galleryInput = page.locator('input[type="file"][multiple]').first();
  // The maintained FSM 1.1.0 default requires one condition/result photo.
  await galleryInput.setInputFiles([
    { name: "before.png", mimeType: "image/png", buffer: TINY_PNG },
  ]);
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/\(1\/1\)/)).toBeVisible({ timeout: 30_000 });

  await page.getByPlaceholder(/Signer name/).fill("G2 Field Customer");
  await page.getByRole("button", { name: /^I acknowledge$/ }).click();
  await expect(page.getByText(/Signed at/)).toBeVisible();

  await page.locator('[title="Demo identity"]').evaluate((el) => {
    (el as HTMLElement).style.display = "none";
  }).catch(() => undefined);

  const submitButton = page.getByRole("button", { name: /^(Submit record|提交记录)$/ });
  // The mobile flow saves the form and then completes its work item. Register
  // both listeners before clicking so navigation cannot race the second POST.
  await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/forms/submissions"),
    { timeout: 30_000 }).then(async (response) => {
      const body = await response.json().catch(() => ({} as { success?: boolean; error?: { message?: string } }));
      expect(
        response.ok(),
        `form submit HTTP ok: ${body.error?.message ?? response.status()}`,
      ).toBeTruthy();
      expect(body.success, "form submission succeeds").toBe(true);
    }),
    page.waitForResponse((response) =>
      response.request().method() === "POST"
        && new URL(response.url()).pathname.endsWith(`/work-items/${workItemId}/complete`),
    { timeout: 30_000 }).then(async (response) => {
      const body = await response.json().catch(() => ({} as {
        success?: boolean;
        error?: { message?: string };
        data?: { aggregate?: { id?: string; status?: string } };
      }));
      expect(
        response.ok(),
        `form work item complete HTTP ok: ${body.error?.message ?? response.status()}`,
      ).toBeTruthy();
      expect(body.success, "form work item completion succeeds").toBe(true);
      expect(body.data?.aggregate?.id, "completed form work item id").toBe(workItemId);
      expect(body.data?.aggregate?.status, "form work item reaches completed").toBe("completed");
    }),
    submitButton.click(),
  ]);
  await expect(page.getByRole("heading", { name: /^(Submitted original|提交原文)$/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(workPerformed, { exact: true })).toBeVisible();
  await expect(page.getByText("G2 Field Customer", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^(Attachment|附件) 1$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^(Back to Visit|返回上门详情)$/ })).toBeVisible();
}

/** Triage → dispatch → field form → supervisor complete for a quote-sourced WO. */
export async function dispatchAndCompleteWorkOrder(
  page: Page,
  workspace: WorkspaceContext,
  workOrderId: string,
  runToken: string,
  companyName?: string,
) {
  await switchPersona(page, "persona:dispatcher");
  await page.goto(`/w/${workspace.workspaceSlug}/work-orders/${workOrderId}`, {
    waitUntil: "domcontentloaded",
  });
  if (companyName) {
    // Match the API assertion budget for the separately fetched customer label.
    await expect(page.getByText(companyName, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
  }
  const workOrder = await getRecord(page, workspace.workspaceId, "work_order", workOrderId);
  if (workOrder.status === "new") {
    await clickAndAwaitPost(page, /^(Accept for planning|受理并进入计划)$/, "/commands/work_order.triage");
  }
  await expectRecordStatus(page, workspace.workspaceId, "work_order", workOrderId, "triaged");

  // Require the next business action to become enabled on the existing page.
  const planDispatch = page.getByRole("button", { name: /^(Plan & dispatch|计划与派工)$/ }).first();
  await expect(planDispatch).toBeEnabled();
  await planDispatch.click();
  await expect(page.getByRole("button", { name: /^(Dispatch visit|派发访问)$/ })).toBeVisible();
  const technicianSelect = page.getByLabel(/^Technician/);
  await expect(technicianSelect).toBeEnabled({ timeout: 30_000 });
  await expect(technicianSelect.getByRole("option", { name: "David Park", exact: true })).toHaveCount(1, { timeout: 30_000 });
  await technicianSelect.selectOption({ label: "David Park" });
  const window = uniqueDispatchWindow();
  await page.getByLabel(/^Scheduled start/).fill(window.start);
  await page.getByLabel(/^Scheduled end/).fill(window.end);
  await page.getByLabel(/^Dispatch notes/).fill(`${runToken} dispatch`);
  const dispatchBody = await clickAndAwaitPost(
    page,
    /^(Dispatch visit|派发访问)$/,
    "/commands/work_order.create_visit",
  );
  const conflictHint = JSON.stringify(dispatchBody);
  expect(
    conflictHint.includes('"conflictState":"conflict"')
      || conflictHint.includes('"conflict_state":"conflict"'),
    `dispatch must not create a conflicted schedule (window ${window.start}–${window.end})`,
  ).toBeFalsy();
  await expectRecordStatus(page, workspace.workspaceId, "work_order", workOrderId, "planned");

  const visitId = await findVisitForWorkOrder(page, workspace.workspaceId, workOrderId);
  const workItemId = await getVisitWorkItemId(page, workspace.workspaceId, visitId);

  await switchPersona(page, "persona:technician");
  await page.goto(`/w/${workspace.workspaceSlug}/service-visits/${visitId}`, {
    waitUntil: "domcontentloaded",
  });
  await clickAndAwaitPost(page, /^(Start travel|出发)$/, "/commands/visit.start_travel");
  await expectRecordStatus(page, workspace.workspaceId, "service_visit", visitId, "en_route");

  await expect(page.getByRole("button", { name: /^(Arrive on site|到达现场)$/ }).first()).toBeEnabled();
  await clickAndAwaitPost(page, /^(Arrive on site|到达现场)$/, "/commands/visit.arrive");
  await expectRecordStatus(page, workspace.workspaceId, "service_visit", visitId, "on_site");

  // Hold the real deployment-policy request until the form is visible. Its
  // response must enable evidence controls without an answer edit forcing a
  // re-render; no policy response or upload is mocked.
  let releaseUploadPolicy!: () => void;
  const uploadPolicyGate = new Promise<void>((resolve) => { releaseUploadPolicy = resolve; });
  const matchesUploadPolicy = (url: URL) =>
    url.pathname === `/api/workspaces/${workspace.workspaceSlug}/uploads`;
  const delayUploadPolicy = async (route: Route) => {
    if (route.request().method() === "GET") await uploadPolicyGate;
    // React's development effect cleanup may abort its first request.
    if (!route.request().failure()) await route.continue();
  };
  await page.route(matchesUploadPolicy, delayUploadPolicy);
  try {
    await page.goto(`/m/w/${workspace.workspaceSlug}/work/${workItemId}/form`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByRole("button", { name: /^(Submit record|提交记录)$/ })).toBeVisible({ timeout: 30_000 });
    const attachFile = page.getByRole("button", { name: "Choose photo", exact: true }).first();
    await expect(attachFile).toBeDisabled();
    releaseUploadPolicy();
    await expect(attachFile).toBeEnabled({ timeout: 30_000 });
  } finally {
    releaseUploadPolicy();
    await page.unroute(matchesUploadPolicy, delayUploadPolicy);
  }
  await fillServiceVisitCompletionForm(page, workItemId, `${runToken} replaced filters and verified airflow.`);

  await page.goto(`/w/${workspace.workspaceSlug}/service-visits/${visitId}`, {
    waitUntil: "domcontentloaded",
  });
  await clickAndAwaitPost(page, /^(Complete visit|完成访问)$/, "/commands/visit.complete");
  await expectRecordStatus(page, workspace.workspaceId, "service_visit", visitId, "completed");

  await switchPersona(page, "persona:supervisor");
  await page.goto(`/w/${workspace.workspaceSlug}/work-orders/${workOrderId}`, {
    waitUntil: "domcontentloaded",
  });
  await clickAndAwaitPost(page, /^(Start work|开始作业)$/, "/commands/work_order.start");
  await expectRecordStatus(page, workspace.workspaceId, "work_order", workOrderId, "in_progress");

  await expect(page.getByRole("button", { name: /^(Complete|完成)$/ }).first()).toBeEnabled();
  page.once("dialog", async (dialog) => {
    await dialog.accept(`${runToken} closed`);
  });
  await clickAndAwaitPost(page, /^(Complete|完成)$/, "/commands/work_order.complete");
  await expectRecordStatus(page, workspace.workspaceId, "work_order", workOrderId, "completed");

  return { visitId, workItemId };
}

/** Quote commercial loop + field completion → completed quote-sourced Work Order. */
export async function createCompletedQuoteWorkOrder(
  page: Page,
  workspace: WorkspaceContext,
  runToken: string,
) {
  const created = await createConvertedWorkOrder(page, workspace, runToken);
  const { visitId } = await dispatchAndCompleteWorkOrder(
    page,
    workspace,
    created.workOrderId,
    runToken,
    created.companyName,
  );
  return { ...created, visitId };
}

