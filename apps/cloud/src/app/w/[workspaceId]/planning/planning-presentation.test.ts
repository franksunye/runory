import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarDayGrid } from "./CalendarDayGrid";
import { PlanningAgenda } from "./PlanningAgenda";
import { PlanningAppointment } from "./PlanningAppointment";
import { ResourceSchedule } from "./ResourceSchedule";
import { PlanningTimeZoneProvider } from "./PlanningTimeZone";
import { bookedMinutes, calendarHours, calendarDateForInstant, durationLabel, entriesForDay, entryContext, entryTone, monthGridDays, moveMonth, planningLinkDate, timeRangeLabel, zonedBoundary, type PlanningDisplayEntry } from "./planning-presentation";

vi.mock("@/i18n/locale-provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
}));
vi.mock("@/components/UserAvatar", () => ({ default: ({ name }: { name: string }) => createElement("span", null, name) }));

const stamp = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
function entry(overrides: Partial<PlanningDisplayEntry> = {}): PlanningDisplayEntry {
  return { id: "appointment-one", workspace_id: "workspace-one", resource_id: "resource-one", subject_type: "service_visit",
    subject_id: "rec_private-visit-id", start_at: stamp(12, 9), end_at: stamp(12, 10, 30), status: "scheduled", schedule_status: "confirmed",
    notes: null, created_at: stamp(1, 8), updated_at: stamp(1, 8), subject_name: "Restore lobby cooling", resource_name: "David Park",
    customer_name: "Greenfield Studios", location_name: "Greenfield Creative Hub", work_order_number: "WO-ACME-115", ...overrides };
}
beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

describe("Planning date and workload presentation", () => {
  it("moves Jan 31 to the last day of February without skipping the month", () => {
    const next = moveMonth(new Date(2027, 0, 31, 12), 1);
    expect([next.getMonth(), next.getDate(), next.getHours()]).toEqual([1, 28, 12]);
    expect(moveMonth(new Date(2028, 0, 31), 1).getDate()).toBe(29);
  });

  it("counts an overnight appointment on each intersecting day, with an exclusive midnight end", () => {
    const overnight = entry({ start_at: stamp(11, 23), end_at: stamp(12, 1) });
    expect(entriesForDay([overnight], new Date(2026, 11, 11))).toHaveLength(1);
    expect(entriesForDay([overnight], new Date(2026, 11, 12))).toHaveLength(1);
    expect(entriesForDay([overnight], new Date(2026, 11, 13))).toHaveLength(0);
    expect(timeRangeLabel(overnight, "en")).toBe("23:00–Dec 12 01:00");
    expect(entriesForDay([entry({ end_at: stamp(13, 0) })], new Date(2026, 11, 13))).toHaveLength(0);
  });

  it("reports booked minutes inside the selected period and excludes cancelled records", () => {
    const records = [entry(), entry({ id: "cancelled", status: "cancelled" }), entry({ id: "overnight", start_at: stamp(11, 23), end_at: stamp(12, 1) })];
    expect(bookedMinutes(records, new Date(2026, 11, 12), new Date(2026, 11, 13))).toBe(150);
    expect(durationLabel(150, "en")).toBe("2h 30m");
  });

  it("expands the calendar window for real early and overnight work", () => {
    expect(calendarHours([entry()], [new Date(2026, 11, 12)])).toEqual({ first: 7, last: 18 });
    expect(calendarHours([entry({ start_at: stamp(12, 22), end_at: stamp(13, 2) })], [new Date(2026, 11, 12), new Date(2026, 11, 13)])).toEqual({ first: 0, last: 24 });
  });

  it("uses the business timezone for API boundaries, day grouping, clocks and calendar hours", () => {
    const day = new Date(2026, 11, 12);
    const record = entry({ start_at: "2026-12-12T00:00:00.000Z", end_at: "2026-12-12T01:30:00.000Z" });
    expect(zonedBoundary(day, "Asia/Shanghai").toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(entriesForDay([record], day, "Asia/Shanghai")).toEqual([record]);
    expect(entriesForDay([record], day, "America/Los_Angeles")).toEqual([]);
    expect(timeRangeLabel(record, "en", "Asia/Shanghai")).toBe("08:00–09:30");
    expect(calendarHours([record], [day], "Asia/Shanghai")).toEqual({ first: 7, last: 18 });
    const businessToday = calendarDateForInstant(new Date("2026-12-11T23:00:00.000Z"), "Asia/Shanghai");
    expect([businessToday.getFullYear(), businessToday.getMonth(), businessToday.getDate()]).toEqual([2026, 11, 12]);
    expect(bookedMinutes([record], zonedBoundary(day, "Asia/Shanghai"), zonedBoundary(new Date(2026, 11, 13), "Asia/Shanghai"))).toBe(90);
  });

  it("resolves each local midnight independently on 23-hour and 25-hour DST days", () => {
    const zone = "America/Los_Angeles";
    const springStart = zonedBoundary(new Date(2026, 2, 8), zone);
    const springEnd = zonedBoundary(new Date(2026, 2, 9), zone);
    expect(springStart.toISOString()).toBe("2026-03-08T08:00:00.000Z");
    expect(springEnd.toISOString()).toBe("2026-03-09T07:00:00.000Z");
    expect((springEnd.getTime() - springStart.getTime()) / 3_600_000).toBe(23);
    const autumnStart = zonedBoundary(new Date(2026, 10, 1), zone);
    const autumnEnd = zonedBoundary(new Date(2026, 10, 2), zone);
    expect((autumnEnd.getTime() - autumnStart.getTime()) / 3_600_000).toBe(25);
  });

  it("keeps November's month grid in whole weeks across the Los Angeles autumn DST change", () => {
    const days = monthGridDays(new Date(2026, 10, 1));
    expect(days).toHaveLength(42);
    expect(days.length % 7).toBe(0);
    expect([days[0].getMonth(), days[0].getDate(), days.at(-1)!.getMonth(), days.at(-1)!.getDate()]).toEqual([9, 26, 11, 6]);
  });

  it("resolves linked instants in business time while preserving an explicit date", () => {
    const link = new URLSearchParams({ at: "2026-12-12T00:00:00.000Z" });
    expect(planningLinkDate(link, "Asia/Shanghai")?.getDate()).toBe(12);
    expect(planningLinkDate(link, "America/Los_Angeles")?.getDate()).toBe(11);
    const local = new Date("2026-12-12T00:00:00.000Z");
    expect(planningLinkDate(link)?.getDate()).toBe(local.getDate());
    link.set("date", "2026-12-15");
    expect(planningLinkDate(link, "Asia/Shanghai")?.getDate()).toBe(15);
    expect(planningLinkDate(new URLSearchParams({ at: "not-an-instant" }), "Asia/Shanghai")).toBeNull();
  });

  it("does not relabel completed work as tentative or show identifiers as context", () => {
    expect(entryTone(entry({ status: "completed", schedule_status: "tentative" }))).not.toContain("amber");
    expect(entryContext(entry({ customer_name: null, location_name: null, locationId: "rec_private-site-id" }))).toBe("");
  });
});

describe("Planning readable views", () => {
  it("summarizes crowded week groups using the actual count and span, with a day drilldown", () => {
    const records = [entry(), entry({ id: "second", start_at: stamp(12, 9), end_at: stamp(12, 10) }), entry({ id: "third", start_at: stamp(12, 9, 30), end_at: stamp(12, 11) })];
    const html = renderToStaticMarkup(createElement(CalendarDayGrid, {
      days: [new Date(2026, 11, 12)], dayEntries: [records], resources: [], mode: "week", firstHour: 7, lastHour: 18,
      selectedId: null, onSelect() {}, onDay() {},
    }));
    expect(html).toContain("3 appointments");
    expect(html).toContain("09:00–11:00");
    expect(html).toContain("Open team day");
    expect((html.match(/data-calendar-overlap-summary/g) ?? [])).toHaveLength(1);
    expect(html).not.toContain("rec_private");
  });

  it("renders actual customer, site and work-order context on the appointment card", () => {
    const html = renderToStaticMarkup(createElement(PlanningAppointment, { entry: entry(), onSelect() {} }));
    expect(html).toContain("Greenfield Studios");
    expect(html).toContain("Greenfield Creative Hub");
    expect(html).toContain("WO-ACME-115");
    expect(html).not.toContain("rec_private-visit-id");
  });

  it("uses the same business clock in the rendered appointment card", () => {
    const record = entry({ start_at: "2026-12-12T00:00:00.000Z", end_at: "2026-12-12T01:30:00.000Z" });
    const html = renderToStaticMarkup(createElement(PlanningTimeZoneProvider, {
      timeZone: "Asia/Shanghai", children: createElement(PlanningAppointment, { entry: record, showDate: true, onSelect() {} }),
    }));
    expect(html).toContain("08:00–09:30");
    expect(html).toContain("Sat, Dec 12");
    expect(html).not.toContain("16:00–17:30");
  });

  it("places populated days first and collapses empty dates into a single agenda summary", () => {
    const html = renderToStaticMarkup(createElement(PlanningAgenda, {
      days: [new Date(2026, 11, 10), new Date(2026, 11, 11), new Date(2026, 11, 12)], dayEntries: [[], [], [entry()]],
      selectedId: null, onSelect() {}, onDay() {},
    }));
    expect((html.match(/<section/g) ?? [])).toHaveLength(1);
    expect(html).toContain("2 days without bookings");
    expect(html.indexOf("Restore lobby cooling")).toBeLessThan(html.indexOf("2 days without bookings"));
  });

  it("shows a full monthly count matrix with day drilldown and no clipped appointment-title chips", () => {
    const html = renderToStaticMarkup(createElement(ResourceSchedule, {
      resources: [{ id: "resource-one", name: "David Park", avatarUrl: null, entries: [entry()] }],
      days: Array.from({ length: 31 }, (_, index) => new Date(2026, 11, index + 1)), mode: "month",
      selectedId: null, onSelect() {}, onDay() {},
    }));
    expect(html).toContain("Monthly team workload");
    expect(html).toContain("David Park, Sat, Dec 12, 1 visit");
    expect(html).toContain("Visits per day. Select a day to inspect the schedule.");
    expect(html).not.toContain("Restore lobby cooling");
    expect(html).not.toContain("rec_private");
  });
});
