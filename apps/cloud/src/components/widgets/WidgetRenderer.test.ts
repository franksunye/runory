import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetDeclaration } from "@runory/contracts";
import WidgetRenderer from "./WidgetRenderer";

const { responses, requested } = vi.hoisted(() => ({
  responses: new Map<string, { data?: unknown; error?: Error }>(),
  requested: [] as string[],
}));
vi.mock("swr", async importOriginal => ({
  ...await importOriginal<typeof import("swr")>(),
  default: (key: string | null) => {
    if (key) requested.push(key);
    return key ? responses.get(key) ?? {} : {};
  },
}));
vi.mock("@/i18n/locale-provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
}));

const base = "/api/workspaces/workspace-one/objects";
const orderId = "rec_89ab76cd-1234-4abc-8def-123456789abc";
const technicianId = "rec_78ab65cd-2345-4abc-8def-234567890abc";
const widget: WidgetDeclaration = {
  key: "today_schedule_list", type: "list", label: "Today's Schedule", icon: "clock", tone: "blue",
  data: { kind: "recent", object: "service_visit", columns: ["work_order_id", "technician_id", "scheduled_start", "status"] },
};
const metadata = { fields: [
  { fieldKey: "work_order_id", label: "Related Work Order", type: "lookup", validation: { targetObject: "work_order" } },
  { fieldKey: "technician_id", label: "Assigned Technician", type: "lookup", validation: { targetObject: "technician" } },
  { fieldKey: "scheduled_start", label: "Scheduled Start", type: "date" },
  { fieldKey: "status", label: "Status", type: "select" },
] };
function render() {
  return renderToStaticMarkup(createElement(WidgetRenderer, {
    workspaceId: "workspace-one", moduleId: "runory.service-visit", widgetKey: widget.key,
    instance: "default", zone: "lists", widget, batchLoading: false,
    batchData: { widget, data: { kind: "recent", records: [{
      work_order_id: orderId, technician_id: technicianId, scheduled_start: "2026-12-12", status: "scheduled",
      // Unscoped/batch display properties must never override the detail GET.
      work_order_id_display: "Unverified order label", technician_id_display: "Unverified person",
    }] } },
  }));
}
beforeEach(() => {
  // The Node test transform uses classic JSX; Next supplies this at build time.
  vi.stubGlobal("React", React);
  responses.clear();
  requested.length = 0;
  responses.set(`${base}/service_visit`, { data: metadata });
});
afterEach(() => vi.unstubAllGlobals());

describe("dashboard relation cells", () => {
  it("renders actual work-order title/number and technician name through same-workspace detail reads", () => {
    responses.set(`${base}/work_order/records/${orderId}`, { data: { id: orderId, title: "Restore lobby cooling", work_order_number: "WO-1042" } });
    responses.set(`${base}/technician/records/${technicianId}`, { data: { id: technicianId, name: "Sam Rivera" } });
    const html = render();
    expect(html).toContain("Related Work Order");
    expect(html).toContain("Assigned Technician");
    expect(html).toContain("Restore lobby cooling");
    expect(html).toContain("WO-1042");
    expect(html).toContain("Sam Rivera");
    expect(html).not.toContain(orderId);
    expect(html).not.toContain(technicianId);
    expect(html).not.toContain("Unverified");
    expect(requested).toEqual([
      `${base}/service_visit`, `${base}/work_order/records/${orderId}`, `${base}/technician/records/${technicianId}`,
    ]);
  });

  it("uses an actual friendly number when an accessible work order has no title", () => {
    responses.set(`${base}/work_order/records/${orderId}`, { data: { id: orderId, title: "", work_order_number: "WO-1042" } });
    expect(render()).toContain("WO-1042");
    expect(render()).not.toContain(orderId);
  });

  it.each([403, 404])("hides denied or missing relations (%s), including any stale cached name", status => {
    responses.set(`${base}/work_order/records/${orderId}`, {
      data: { id: orderId, title: "Previously readable private order", work_order_number: "WO-PRIVATE" },
      error: new Error(`Request failed with status ${status}`),
    });
    responses.set(`${base}/technician/records/${technicianId}`, { error: new Error(`Request failed with status ${status}`) });
    const html = render();
    expect(html).toContain("—");
    expect(html).not.toContain("Previously readable");
    expect(html).not.toContain("WO-PRIVATE");
    expect(html).not.toContain("Unverified");
    expect(html).not.toContain(orderId);
    expect(html).not.toContain(technicianId);
    expect(html).not.toContain("Rec 89ab");
  });

  it("shows neutral cells while metadata is loading, without flashing internal IDs", () => {
    responses.delete(`${base}/service_visit`);
    const html = render();
    expect(html).toContain("Work order");
    expect(html).toContain("Technician");
    expect(html).not.toContain("Work order id");
    expect(html).not.toContain(orderId);
    expect(html).not.toContain(technicianId);
    expect(html).not.toContain("Rec 89ab");
    expect(requested).toEqual([`${base}/service_visit`]);
  });

  it("does not use the record ID when an accessible record has no display fields", () => {
    responses.set(`${base}/work_order/records/${orderId}`, { data: { id: orderId } });
    responses.set(`${base}/technician/records/${technicianId}`, { data: { id: technicianId } });
    const html = render();
    expect(html).toContain("—");
    expect(html).not.toContain(orderId);
    expect(html).not.toContain(technicianId);
  });
});

describe("dashboard business values", () => {
  it("formats governed invoice cents with currency, without displaying storage-unit labels", () => {
    const invoiceWidget: WidgetDeclaration = { ...widget, key: "invoices", data: { kind: "recent", object: "invoice", columns: ["invoice_number", "total_minor"] } };
    responses.set(`${base}/invoice`, { data: { fields: [
      { objectKey: "invoice", fieldKey: "invoice_number", label: "Invoice Number", type: "text", ownership: "module_owned" },
      { objectKey: "invoice", fieldKey: "total_minor", label: "Total (Minor Units)", type: "number", ownership: "module_owned" },
    ] } });
    const html = renderToStaticMarkup(createElement(WidgetRenderer, {
      workspaceId: "workspace-one", moduleId: "runory.invoice", widgetKey: "invoices", instance: "default", zone: "lists",
      widget: invoiceWidget, batchLoading: false,
      batchData: { widget: invoiceWidget, data: { kind: "recent", records: [{ invoice_number: "INV-1042", total_minor: 72000, currency: "USD" }] } },
    }));
    expect(html).toContain("$720.00");
    expect(html).not.toContain("72,000");
    expect(html).not.toContain("Minor Units");
  });

  it("names actual recorded business activity and links to the complete activity page", () => {
    const feedWidget: WidgetDeclaration = { ...widget, key: "business_activity_feed", type: "activity_feed", data: { kind: "count", object: "_audit" } };
    const html = renderToStaticMarkup(createElement(WidgetRenderer, {
      workspaceId: "workspace-one", moduleId: "_platform", widgetKey: feedWidget.key, instance: "default", zone: "activity",
      widget: feedWidget, batchLoading: false,
      batchData: { widget: feedWidget, data: { kind: "activity_feed", events: [{
        id: "audit-1", action: "field_report.save", entityType: "field_report", entityId: "report-1",
        createdAt: "2026-12-12T12:30:00Z", actorType: "user", actorId: "usr_unresolved",
        afterJson: JSON.stringify({ title: "Lobby cooling service summary" }),
      }] } },
    }));
    expect(html).toContain("Saved a report draft");
    expect(html).toContain("Lobby cooling service summary");
    expect(html).toContain('href="/w/workspace-one/activity"');
    expect(html).not.toContain("Published");
    expect(html).not.toContain("field_report.save");
    expect(html).not.toContain("usr_unresolved");
  });
});
