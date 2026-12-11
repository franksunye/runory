import { describe, expect, it } from "vitest";
import { dispatchScheduleState, dispatchSuggestion, dispatchSuggestionHref, selectedCallVisit, technicianForResource } from "./dispatch-continuity";

describe("call to dispatch continuity", () => {
  const suggestion = { resourceId: "resource-tech-1", startsAt: "2026-12-14T02:00:00.000Z", endsAt: "2026-12-14T03:00:00.000Z" };

  it("preserves the source call, resource and absolute window through navigation", () => {
    const url = new URL(dispatchSuggestionHref("workspace", "order/1", suggestion, "call/1"), "https://runory.test");
    expect(url.pathname).toBe("/w/workspace/work-orders/order%2F1");
    expect(url.searchParams.get("fromCall")).toBe("call/1");
    expect(dispatchSuggestion(url.searchParams)).toEqual(suggestion);
  });

  it("does not guess malformed, timezone-free or reversed windows", () => {
    for (const changes of [{ startsAt: "2026-12-14T02:00" }, { endsAt: suggestion.startsAt }, { endsAt: "2026-02-31T03:00:00.000Z" }, { resourceId: "" }]) {
      expect(dispatchSuggestion(new URLSearchParams({ dispatch: "1", ...suggestion, ...changes }))).toBeNull();
    }
  });

  it("maps a resource only to its unambiguous technician record", () => {
    const technicians = [{ id: "tech-1", resource_id: "resource-tech-1" }, { id: "tech-2", resource_id: "resource-tech-2" }];
    expect(technicianForResource(technicians, "resource-tech-1")).toBe("tech-1");
    expect(technicianForResource(technicians, "tech-1")).toBe("");
    expect(technicianForResource([...technicians, { id: "tech-3", resource_id: "resource-tech-1" }], "resource-tech-1")).toBe("");
  });

  it("never chooses an arbitrary visit when a call has multiple work-order visits", () => {
    const visits = [{ id: "visit-1" }, { id: "visit-2" }];
    expect(selectedCallVisit("", "", visits)).toBe("");
    expect(selectedCallVisit("", "visit-2", visits)).toBe("visit-2");
    expect(selectedCallVisit("", "unrelated-visit", visits)).toBe("");
    expect(selectedCallVisit("visit-1", "", visits)).toBe("visit-1");
    expect(selectedCallVisit("", "", [visits[0]])).toBe("visit-1");
  });

  it("does not confuse a scheduled visit with a confirmed, conflict-free appointment", () => {
    const entry = { id: "entry", subjectId: "visit", subjectType: "service_visit", status: "scheduled" };
    expect(dispatchScheduleState(entry)).toBe("unverified");
    expect(dispatchScheduleState({ ...entry, scheduleStatus: "confirmed", conflictState: "none" })).toBe("confirmed");
    expect(dispatchScheduleState({ ...entry, scheduleStatus: "confirmed", conflictState: "conflict" })).toBe("conflict");
    expect(dispatchScheduleState({ ...entry, scheduleStatus: "tentative" })).toBe("unverified");
  });
});
