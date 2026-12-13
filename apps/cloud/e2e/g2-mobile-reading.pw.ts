import { expect, test, type Locator, type Page } from "@playwright/test";

// Local Next UI with synthetic API traffic, including new tabs. The server's
// visibility rules, document generation and audit are verified separately.
test.use({
  viewport: { width: 320, height: 720 }, locale: "en-US",
  timezoneId: "America/Los_Angeles", serviceWorkers: "block",
});
test.beforeEach(async ({ baseURL }) => {
  test.skip(!baseURL || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseURL).hostname),
    "Only run against a local development/test server.");
});

const workspaceId = "mobile-reading";
const root = `/m/w/${workspaceId}`;
const api = `/api/workspaces/${workspaceId}`;
const companyId = "company-64";
const companyName = `Cedar & Pine ${"Refrigeration".repeat(5)}`;
const address = `31 Pine Lane, ${"NorthWarehouse".repeat(6)}, Portland`;
const contact = { id: "elena", name: "Elena Park", phone: "+15035550142", email: "elena@example.invalid", primary_company_id: companyId };
const site = { id: "downtown", name: "Downtown store", address, company_id: companyId };
const order = {
  id: "rooftop", work_order_number: "WO-1042", status: "in_progress", title: "Service the rooftop unit",
  entrance: "Use the side gate", description: "Check the condensate line.", company_id: companyId, contact_id: contact.id, service_site_id: site.id,
};
const visit = {
  id: "visit-1", work_order_id: order.id, title: "Roof inspection", status: "scheduled",
  schedule_entry_id: null, scheduled_start: "2026-03-08T16:00:00Z", scheduled_end: "2026-03-08T17:00:00Z", aggregate_version: 7,
};
const conflict = "Resolve or explicitly reschedule this visit before starting travel.";
const search = "Cedar & Pine";
const values = [
  ["USD", "1249.50"], ["CNY", 29.05], ["JPY", 4200], ["USD", null],
  [null, 198], ["bad-code", 923], ["CNY", "invalid"], ["USD", 0],
] as const;
type Row = Record<string, unknown>;

function sampleRecords(): Record<string, Row[]> {
  const companies = Array.from({ length: 64 }, (_, i) => ({
    id: `company-${i + 1}`, name: i === 63 ? companyName : `${search} ${i + 1}`,
    phone: "+15035550120", email: "office@example.invalid", address: "Portland, OR",
  }));
  const quotes = companies.map((company, i) => {
    const [currency, grand_total] = values[i] ?? values[0];
    return {
      id: `quote-${i + 1}`, title: `${company.name} maintenance`, quote_number: `QT-${i + 1}`,
      status: "sent", currency, grand_total, company_id: company.id, valid_until: "2026-12-30", revision_number: 2,
    };
  });
  // Old code read the first 100 records across the workspace and filtered locally.
  const relationships = Array.from({ length: 137 }, (_, i) => ({
    work_order_id: i < 110 ? "unrelated" : order.id, label: i < 110 ? `Unrelated ${i}` : `Rooftop ${i - 109}`,
  }));
  return {
    work_order: [order, { id: "unrelated", title: "Unrelated order" }],
    company: companies, quote: quotes,
    contact: [contact, { id: "other", name: "Unrelated contact", primary_company_id: "company-1" }],
    service_site: [site, { ...site, id: "warehouse", name: "Warehouse", address: "12 Oak Street" },
      { id: "other", name: "Unrelated site", company_id: "company-1" }],
    service_visit: relationships.map(({ work_order_id, label }, i) => ({
      ...visit, work_order_id, title: label, id: i === 110 ? visit.id : `appointment-${i}`,
    })),
    service_report: relationships.map(({ work_order_id, label }, i) => ({
      id: `report-${i}`, work_order_id, summary: `Report ${label}`, completed_at: visit.scheduled_end,
    })),
  };
}

function schedule() {
  return Array.from({ length: 14 }, (_, index) => {
    const isOrder = index === 13;
    const subjectStatus = isOrder ? "blocked" : index === 0 ? "en_route" : index === 1 ? "on_site" : "scheduled";
    const start = Date.parse(visit.scheduled_start) + index * 30 * 60_000;
    return {
      id: `booking-${index}`, subjectType: isOrder ? "work_order" : "service_visit",
      subjectId: isOrder ? order.id : index === 12 ? visit.id : `appointment-${index}`,
      subjectName: isOrder ? order.title : `Inspection ${index}`, customerName: companyName, address,
      startAt: new Date(start).toISOString(), endAt: new Date(start + 30 * 60_000).toISOString(),
      subjectStatus, status: subjectStatus === "scheduled" ? "scheduled" : "in_progress", scheduleStatus: "confirmed",
    };
  });
}

async function fixture(page: Page) {
  // Late Saturday local time. Sunday has only 23 hours in Los Angeles.
  await page.clock.setFixedTime(new Date("2026-03-08T06:45:00Z"));
  const state = {
    rows: sampleRecords(), truncated: false,
    queries: [] as URL[],
    failures: new Map<string, number>(),
    hold: new Map<string, Promise<void>>(),
    unexpected: [] as string[],
    documents: [] as URL[],
    commands: [] as unknown[],
  };
  page.on("pageerror", error => state.unexpected.push(error.message));
  await page.context().route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const key = path.slice(api.length);
    const json = (data: unknown, status = 200, message = "Read temporarily failed", code?: string) =>
      route.fulfill({ status, json: status < 400 ? { success: true, data } : { success: false, error: { message, code } } });
    if (path === "/api/dev/persona") return route.fulfill({ status: 403, json: { error: "Not available" } });
    if (path === "/api/auth/me") return json({ authenticated: true, principal: { userId: "reader" } });
    if (path === api) return json({
      id: workspaceId, workspaceId, name: "Synthetic workspace", workspaceRole: "member",
      currentUser: { userId: "reader", name: "Morgan Taylor" }, accessSummary: { permissions: ["visit.execute", "quote.read"] },
    });
    if (key === "/packs") return json([{ installed: true, packId: "synthetic", mobileNavigation: [
      { key: "today", route: "/", label: "Today", icon: "home" },
      { key: "schedule", route: "/schedule", label: "Schedule", icon: "calendar" },
      { key: "customers", route: "/customers", label: "Customers", icon: "building" },
      { key: "quotes", route: "/quotes", label: "Quotes", icon: "file-text" },
      { key: "work-orders", route: "/work-orders", label: "Work Orders", icon: "clipboard-list" },
    ] }]);
    if (key === "/commands/visit.start_travel" && request.method() === "POST") {
      state.commands.push(request.postDataJSON());
      return json(null, 409, conflict, "SCHEDULE_CONFLICT");
    }
    if (request.method() === "GET" && path.startsWith(api + "/")) {
      state.queries.push(url);
      if (state.hold.has(key)) await state.hold.get(key);
      const failure = state.failures.get(key);
      if (failure) return json(null, failure, failure === 403 ? "Read denied" : "Read temporarily failed");
      if (key === "/planning/entries") {
        const entries = url.searchParams.get("from") === "2026-03-08T08:00:00.000Z" ? schedule() : [];
        return json({ entries, total: entries.length, truncated: state.truncated });
      }
      if (key === "/objects/work_order/views") return json([{workspaceId,objectKey:"work_order",viewKey:"work_order_form",config:{sections:[{fields:[{field:"entrance"}]}]}}]);
      if (key === "/objects/work_order") return json({ object:{key:"work_order"}, fields:[{
        fieldKey:"entrance", label:"Access instructions", workspaceId, objectKey:"work_order", type:"text", ownership:"workspace_extension",
      }], lifecycle:null });
      if (key === "/timeline") return json({ entries: [], nextCursor: null });
      if (key === "/my-work") return json({ items: [], nextCursor: null, total: 0 });
      if (key === `/service-visits/${visit.id}/execution`) return json({ requirements: [] });
      if (key === `/objects/service_visit/records/${visit.id}/commands`) return json({ commands: [{
        key: "visit.start_travel", aggregate: "service_visit", intent: "advance", icon: null,
        requiresReason: false, advancesSpine: true, terminal: false, input: {},
      }] });
      if (key === "/quotes/quote-64/document") {
        state.documents.push(url);
        return route.fulfill({ contentType: "text/html", body: "<h1>Formal quote 64</h1>" });
      }
      const match = key.match(/^\/objects\/(\w+)(?:\/records(?:\/([^/]+))?)?$/);
      if (match && state.rows[match[1]]) {
        const [, object, id] = match;
        if (key === `/objects/${object}`) return json({ object: { key: object }, fields: [], lifecycle: null });
        let rows = state.rows[object];
        if (id) return json(rows.find(row => row.id === id) ?? null);
        const params = url.searchParams;
        for (const [name, value] of params) {
          if (name.startsWith("filter.")) rows = rows.filter(row => row[name.slice(7)] === value);
        }
        const query = params.get("search");
        if (query) rows = rows.filter(row => String(row.name ?? row.title).includes(query));
        const offset = Number(params.get("offset"));
        return json(rows.slice(offset, offset + Number(params.get("limit") ?? 100)));
      }
    }
    state.unexpected.push(`${request.method()} ${path}`);
    return json(null, 501);
  });
  return state;
}

function requests(state: Awaited<ReturnType<typeof fixture>>, path: string) {
  return state.queries.filter(url => url.pathname === api + path).map(url => Object.fromEntries(url.searchParams));
}

const button = (scope: Locator | Page, name: string) => scope.getByRole("button", { name, exact: true });
const section = (page: Page, name: RegExp) => page.locator("section").filter({ has: page.getByRole("heading", { name }) });

async function fitsScreen(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}

async function openAndReturn(page: Page, link: Locator, onDetail: () => Promise<void>) {
  await link.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(300);
  const source = page.url();
  await link.click();
  await onDetail();
  await button(page, "Back").click();
  await expect(page).toHaveURL(source);
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(100);
  await expect(link).toBeInViewport();
}

test("Schedule uses local calendar days and returns from mobile work orders and visits to the same place", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`${root}/schedule`);
  await expect(page.getByText("No appointments for this day")).toBeVisible();
  expect(requests(state, "/planning/entries")).toContainEqual(expect.objectContaining({
    from: "2026-03-07T08:00:00.000Z", to: "2026-03-08T08:00:00.000Z", overlap: "true",
  }));
  await button(page, "Next day").click();
  const work = page.locator(`a[href="${root}/work-orders/${order.id}"]`);
  await expect(work).toContainText("Blocked");
  await expect(work).toContainText(address);
  await expect(work).toContainText(companyName);
  await expect(page.getByText("En route", { exact: true })).toBeVisible();
  await expect(work).not.toContainText("In progress");
  await expect(page.getByText("On site", { exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("date")).toBe("2026-03-08");
  expect(requests(state, "/planning/entries")).toContainEqual(expect.objectContaining({
    from: "2026-03-08T08:00:00.000Z", to: "2026-03-09T07:00:00.000Z", overlap: "true",
  }));
  await fitsScreen(page);
  await openAndReturn(page, work, async () => {
    await expect(page.getByText(order.description)).toBeVisible();
    await expect(page.getByText(order.entrance)).toBeVisible();
    await expect(page.getByText(address)).toBeVisible();
  });
  await openAndReturn(page, page.locator(`a[href="${root}/visits/${visit.id}"]`), async () => {
    await expect(button(page, "Start travel")).toBeVisible();
    await expect(page.getByText(contact.name, { exact: true })).toBeVisible();
    await fitsScreen(page);
  });
  await button(page, "Previous day").click();
  await expect(work).toHaveCount(0);
  await button(page, "Next day").click();
  await expect(work).toBeVisible();
  await button(page, "Today").click();
  await expect(page.getByText("No appointments for this day")).toBeVisible();
  expect(requests(state, "/planning/entries").at(-1)?.from).toBe("2026-03-07T08:00:00.000Z");
  state.truncated = true;
  await button(page, "Refresh").click();
  await expect(page.getByText(/only part of the schedule/i)).toBeVisible();
  await expect(page.getByText("No appointments for this day")).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test("An unconfirmed visit keeps the guard and a technician stays on mobile for scheduling", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`${root}/visits/${visit.id}`);
  await button(page, "Start travel").click();
  await expect(page.getByText(conflict)).toBeVisible();
  const scheduleLink = page.getByRole("link", { name: "View schedule" });
  await expect(page.getByText(/ask dispatch to confirm or reschedule/i)).toBeVisible();
  await expect(page.locator('a[href^="/w/"]')).toHaveCount(0);
  await expect(scheduleLink).toHaveAttribute("href", `${root}/schedule?date=2026-03-08`);
  await expect(button(page, "Start travel")).toBeEnabled();
  await expect(button(page, "Arrive on site")).toHaveCount(0);
  await scheduleLink.click();
  await expect(page).toHaveURL(`${root}/schedule?date=2026-03-08`);
  await expect(page.getByText(order.title)).toBeVisible();
  expect(state.commands).toEqual([{ aggregateId: visit.id, expectedVersion: 7 }]);
  expect(state.unexpected).toEqual([]);
});

test("Work order pages independently scope visits and reports beyond 100 unrelated records", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`${root}/work-orders/${order.id}`);
  await expect(page.getByText(order.description)).toBeVisible();
  await expect(page.getByText(address)).toBeVisible();
  await expect(page.getByText(contact.name, { exact: true })).toBeVisible();
  await expect(page.locator(`a[href="tel:${contact.phone}"]`)).toBeVisible();
  await expect(page.locator(`a[href="mailto:${contact.email}"]`)).toBeVisible();
  const visits = section(page, /^Visits$/i);
  const reports = section(page, /^Service reports$/i);
  await expect(visits.getByRole("link")).toHaveCount(25);
  await expect(visits.locator(`a[href="${root}/visits/${visit.id}"]`)).toBeVisible();
  await expect(reports.getByText(/^Report Rooftop /)).toHaveCount(25);
  await expect(page.getByText(/Unrelated/)).toHaveCount(0);
  await fitsScreen(page);
  await button(visits, "Next page").click();
  await expect(visits.getByRole("link")).toHaveCount(2);
  await expect(reports.getByText(/^Report Rooftop /)).toHaveCount(25);
  await button(reports, "Next page").click();
  await expect(reports.getByText("Report Rooftop 27", { exact: true })).toBeVisible();
  await expect(reports.getByText(/^Report Rooftop /)).toHaveCount(2);
  for (const object of ["service_visit", "service_report"]) {
    const queries = requests(state, `/objects/${object}/records`);
    expect(new Set(queries.map(query => query.offset))).toEqual(new Set(["0", "25"]));
    for (const query of queries) expect(query).toMatchObject({ limit: "26", "filter.work_order_id": order.id });
  }
  await button(visits, "Previous page").click();
  await expect(visits.getByRole("link")).toHaveCount(25);
  await expect(reports.getByText(/^Report Rooftop /)).toHaveCount(2);
  await page.goto(`${root}/work-orders/unrelated`);
  await expect(visits.getByRole("link").first()).toContainText("Unrelated 0");
  await expect(reports.getByText("Report Unrelated 0", { exact: true })).toBeVisible();
  await expect(page.getByText(/Rooftop/)).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test("A pending or failed relationship is distinct from denied and legitimately empty reads", async ({ page }) => {
  const state = await fixture(page);
  const path = "/objects/service_report/records";
  state.rows.service_report = [];
  state.failures.set(path, 503);
  state.failures.set(`/objects/contact/records/${contact.id}`, 403);
  let release!: () => void;
  state.hold.set(path, new Promise<void>(resolve => { release = resolve; }));
  const reports = section(page, /^Service reports$/i);
  try {
    await page.goto(`${root}/work-orders/${order.id}`);
    await expect(reports).toContainText(/loading/i);
    await expect(reports).not.toContainText(/no .*reports/i);
    await expect(page.getByText(/unavailable|access denied|no access/i).first()).toBeVisible();
    await expect(page.locator('a[href^="tel:"],a[href^="mailto:"]')).toHaveCount(0);
    await expect(page.getByText(address)).toBeVisible();
  } finally {
    release();
  }
  await expect(button(reports, "Retry")).toBeVisible();
  await expect(reports).not.toContainText(/no .*reports/i);
  state.failures.delete(path);
  await button(reports, "Retry").click();
  await expect(reports).toContainText(/no .*reports/i);
  await expect(button(reports, "Retry")).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

for (const [route, object] of [["customers", "company"], ["quotes", "quote"]] as const) {
  test(`${route} handle empty and failed searches, then restore search, third page and scroll`, async ({ page }) => {
    const state = await fixture(page);
    const path = `/objects/${object}/records`;
    await page.goto(`${root}/${route}`);
    const records = page.locator(`main a[href^="${root}/${route}/"]`);
    const field = page.getByRole("searchbox", { name: `Search ${route}` });
    await expect(records).toHaveCount(25);
    await field.fill("No such customer");
    await expect(page.getByText(/no matching|no results/i)).toBeVisible();
    await expect(records).toHaveCount(0);
    state.failures.set(path, 503);
    await field.fill(search);
    await expect(button(page, "Retry")).toBeVisible();
    await expect(page.getByText(/no matching|no results/i)).toHaveCount(0);
    state.failures.delete(path);
    await button(page, "Retry").click();
    await expect(records).toHaveCount(25);
    await button(page, "Next page").click();
    await expect(records.first()).toHaveAttribute("href", `${root}/${route}/${object}-26`);
    await button(page, "Next page").click();
    await expect(records).toHaveCount(14);
    const params = new URL(page.url()).searchParams;
    expect(params.get("q")).toBe(search);
    expect(params.get("page")).toBe("3");
    for (const offset of ["0", "25", "50"]) {
      expect(requests(state, path)).toContainEqual(expect.objectContaining({ search, offset, limit: "26" }));
    }
    await fitsScreen(page);
    await openAndReturn(page, records.last(), async () => {
      await expect(page).toHaveURL(`${root}/${route}/${object}-64`);
      await expect(page.getByText(companyName, { exact: true })).toBeVisible();
      await fitsScreen(page);
    });
    await expect(field).toHaveValue(search);
    await expect(records).toHaveCount(14);
    await button(page, "Previous page").click();
    await expect(records.first()).toHaveAttribute("href", `${root}/${route}/${object}-26`);
    expect(state.unexpected).toEqual([]);
  });
}

test("Customer actions use their own company and contact values and only authorized related sites", async ({ page }) => {
  const state = await fixture(page);
  for (let i = 1; i <= 25; i++) {
    state.rows.contact.push({ id: `staff-${i}`, primary_company_id: companyId, name: `Staff ${i}` });
    state.rows.service_site.push({ id: `store-${i}`, company_id: companyId, name: `Store ${i}` });
  }
  await page.goto(`${root}/customers/${companyId}`);
  await expect(page.getByText(companyName, { exact: true })).toBeVisible();
  await expect(page.getByText(contact.name, { exact: true })).toBeVisible();
  await expect(page.getByText(site.name, { exact: true })).toBeVisible();
  await expect(page.getByText(address)).toBeVisible();
  await expect(page.getByText("12 Oak Street")).toBeVisible();
  await expect(page.getByText(/Unrelated/)).toHaveCount(0);
  for (const href of ["tel:+15035550120", "mailto:office@example.invalid", `tel:${contact.phone}`, `mailto:${contact.email}`]) {
    const link = page.locator(`a[href="${href}"]`);
    await expect(link).toBeVisible();
    const size = await link.boundingBox();
    expect(Math.min(size!.width, size!.height)).toBeGreaterThanOrEqual(44);
  }
  expect(requests(state, "/objects/contact/records")).toContainEqual(expect.objectContaining({ "filter.primary_company_id": companyId }));
  expect(requests(state, "/objects/service_site/records")).toContainEqual(expect.objectContaining({ "filter.company_id": companyId }));
  await fitsScreen(page);

  const contacts = section(page, /^Contacts$/i);
  const sites = section(page, /^Service sites$/i);
  await button(sites, "Next page").click();
  await expect(sites.getByText("Store 25", { exact: true })).toBeVisible();
  await button(contacts, "Next page").click();
  await expect(contacts.getByText("Staff 25", { exact: true })).toBeVisible();
  await button(contacts, "Previous page").click();
  await expect(contacts.getByText(contact.name)).toBeVisible();
  state.failures.set("/objects/contact/records", 403);
  await button(page, "Refresh").click();
  await expect(contacts).toContainText(/unavailable|access denied|no access/i);
  await expect(page.locator(`a[href="tel:${contact.phone}"]`)).toHaveCount(0);
  await expect(page.getByText(contact.name)).toHaveCount(0);
  await expect(page.getByText(site.name, { exact: true })).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test("Quote cards preserve major units, currency precision and unavailable amounts", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`${root}/quotes`);
  const card = (id: number) => page.locator(`a[href="${root}/quotes/quote-${id}"]`);
  await expect(card(1)).toContainText("$1,249.50");
  await expect(card(2)).toContainText("CN¥29.05");
  await expect(card(3)).toContainText("¥4,200");
  await expect(card(3)).not.toContainText("4,200.00");
  for (const id of [4, 5, 6, 7]) {
    await expect(card(id)).toContainText(/unavailable|—/i);
    await expect(card(id)).not.toContainText(/[$¥]|NaN|198|923/);
  }
  await expect(card(8)).toContainText("$0.00");
  await fitsScreen(page);
  expect(state.documents).toHaveLength(0);
  expect(state.unexpected).toEqual([]);
});

test("Quote detail opens its current explicit revision only on demand and removes stale output after denial", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`${root}/quotes/quote-64`);
  await expect(page.getByText("QT-64", { exact: true })).toBeVisible();
  await expect(page.getByText("Sent to customer", { exact: true })).toBeVisible();
  await expect(page.getByText(companyName, { exact: true })).toBeVisible();
  const detail = page.locator("main");
  await expect(detail).toContainText("USD");
  await expect(detail).toContainText("$1,249.50");
  await expect(detail).toContainText(/Revision\s+2/i);
  await expect(detail).toContainText(/Dec(?:ember)? 30, 2026/);
  const output = page.getByRole("link", { name: "View quote document" });
  await expect(output).toBeVisible();
  await fitsScreen(page);
  expect(state.documents).toHaveLength(0);
  const opened = page.waitForEvent("popup");
  await output.click();
  const popup = await opened;
  await expect(popup.getByRole("heading")).toHaveText("Formal quote 64");
  await popup.close();
  await expect(output).toBeVisible();
  expect(state.documents).toHaveLength(1);
  expect(state.documents[0].searchParams.get("revision")).toBe("2");
  const quote = state.rows.quote.find(row => row.id === "quote-64")!;
  quote.revision_number = null;
  await button(page, "Refresh").click();
  await expect(detail).toContainText("Revision —");
  await expect(output).toHaveCount(0);
  quote.revision_number = 3;
  await button(page, "Refresh").click();
  await expect(output).toHaveAttribute("href", `${api}/quotes/quote-64/document?revision=3`);
  expect(state.documents).toHaveLength(1);
  state.failures.set("/objects/quote/records/quote-64", 403);
  await button(page, "Refresh").click();
  await expect(detail).toContainText(/unavailable|access denied|no access/i);
  await expect(detail).not.toContainText("$1,249.50");
  await expect(output).toHaveCount(0);
  expect(state.commands).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test("A sign-in change in another tab clears private quote details before a new access check finishes", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(`${root}/quotes/quote-64`);
  const output = page.getByRole("link", { name: "View quote document" });
  await expect(output).toBeVisible();
  await expect(page.getByText(companyName, { exact: true })).toBeVisible();
  const identity = "runory:mobile-draft:v1:identity";
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ userId: "reader", epoch: "first" })), identity);
  // A same-origin page generates a real storage event in the original tab.
  const other = await page.context().newPage();
  await other.route("**/identity-fixture", route => route.fulfill({ contentType: "text/html", body: "Other tab" }));
  await other.goto("/identity-fixture");
  const path = "/objects/quote/records/quote-64";
  state.failures.set(path, 403);
  let release!: () => void;
  state.hold.set(path, new Promise<void>(resolve => { release = resolve; }));
  try {
    await other.evaluate(key => localStorage.setItem(key, JSON.stringify({ userId: "new-reader", epoch: "second" })), identity);
    await expect(output).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("$1,249.50");
    await expect(page.getByText(companyName)).toHaveCount(0);
  } finally {
    release();
    await other.close();
  }
  await expect(page.locator("main")).toContainText(/unavailable|access denied|sign-in changed/i);
  await expect(output).toHaveCount(0);
  expect(state.documents).toHaveLength(0);
  expect(state.unexpected).toEqual([]);
});
