import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { messages } from "@/i18n/messages";
import ObjectListPage from "./ObjectListPage";

const fixture = vi.hoisted(() => ({
  locale: "en" as "en" | "zh", permissions: ["service_visit.read"], accessError: false, installed: true,
  columns: [] as string[], queries: [] as string[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({}), useParams: () => ({ workspaceId: "acme" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/locale-provider", () => ({
  useI18n: () => ({ locale: fixture.locale, t: (key: keyof typeof messages.en) => messages[fixture.locale][key] }),
}));
vi.mock("@/lib/api-hooks", () => ({
  useInstallations: () => ({ data: [{ moduleId: "runory.service-visit", status: fixture.installed ? "installed" : "disabled" }] }),
  useWorkspaceAccess: () => ({ data: { accessSummary: { permissions: fixture.permissions } }, error: fixture.accessError }),
  useViews: () => ({ data: [{ id: "view", viewKey: "list", config: { columns: fixture.columns.map(field => ({ field })) } }] }),
  useViewPreference: () => ({}),
  useFields: () => ({ data: { fields: fixture.columns.map(fieldKey => ({ fieldKey, label: fieldKey, type: "text" })) } }),
  useWorkspaceChangeEvent: () => {},
  useRecords: (_: string, key: string) => {
    fixture.queries.push(key);
    return { data: [
      { id: "wo-1", title: "Fix sink", status: "planned", assigned_to: "Private technician",
        scheduled_start: "Obsolete start", scheduled_end: "Obsolete end", access_notes: "Use side gate" },
      { id: "wo-2", title: "Repair tap", status: "new" },
    ] };
  },
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  fixture.locale = "en";
  fixture.permissions = ["service_visit.read"];
  fixture.installed = true;
  fixture.accessError = false;
  fixture.columns = ["title", "status", "assigned_to", "scheduled_start", "scheduled_end", "access_notes"];
  fixture.queries = [];
});
afterEach(() => vi.unstubAllGlobals());

function render(objectKey = "work_order") {
  return renderToStaticMarkup(createElement(ObjectListPage, {
    objectKey, viewKey: "list", basePath: "/w/acme/work-orders", title: "Orders",
  }));
}

it.each([["en", "View visits", "service_visit.read"], ["zh", "查看上门安排", "visit.execute"]] as const)(
  "links desktop and mobile to each order's visible visits in %s without looking up individual visits",
  (locale, label, permission) => {
    fixture.locale = locale;
    fixture.permissions = [permission];
    const html = render();
    expect(fixture.queries).toEqual(["work_order"]);
    expect(html).not.toMatch(/Private technician|Obsolete|assigned_to|scheduled_start|scheduled_end/);
    const [desktop, mobile] = html.split("</table>");
    for (const section of [desktop, mobile]) {
      expect(section).toContain("Fix sink");
      expect(section).toContain("Use side gate");
      expect(section).toContain('href="/w/acme/work-orders/wo-1"');
      expect(section).toContain('href="/w/acme/service-visits?filter.work_order_id=wo-1"');
      expect(section).toContain('href="/w/acme/service-visits?filter.work_order_id=wo-2"');
      expect(section).toContain(label);
    }
  },
);

it("does not suggest a visit read without the module, a current grant, or a valid access response", () => {
  fixture.permissions = ["work_order.read"];
  expect(render()).not.toContain("/service-visits");
  fixture.permissions = ["*"];
  fixture.installed = false;
  expect(render()).not.toContain("/service-visits");
  fixture.installed = true;
  fixture.accessError = true;
  expect(render()).not.toContain("/service-visits");
});

it("keeps old views usable while preserving actual Visit columns", () => {
  fixture.columns = ["assigned_to", "scheduled_start"];
  fixture.permissions = ["*"];
  expect(render()).toContain("Fix sink");
  expect(render()).toContain("View visits");
  const visits = render("service_visit");
  expect(visits).toContain("scheduled_start");
  expect(visits).not.toContain("View visits");
});
