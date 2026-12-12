import { describe, expect, it } from "vitest";
import { activityPresentation } from "./activity-display";

describe("activity presentation", () => {
  it("shows recorded business titles and truthful human attribution", () => {
    const item = activityPresentation({ action: "record.update", entityType: "work_order", actorType: "user", after: { title: "Restore lobby cooling" } }, "en");
    expect(item).toEqual({ action: "Updated a record", entity: "Work order", record: "Restore lobby cooling", actor: "Member", context: "Work order · Restore lobby cooling" });
  });
  it("distinguishes a report draft from a published customer report", () => {
    const base = { entityType: "field_report", actorType: "user" };
    expect(activityPresentation({ ...base, action: "field_report.save" }, "en").action).toBe("Saved a report draft");
    expect(activityPresentation({ ...base, action: "field_report.publish" }, "en").action).toBe("Published a customer report");
  });
  it("uses the before snapshot for a deleted record without rendering an internal identifier", () => {
    const base = { action: "record.delete", entityType: "company", actorType: "user" };
    expect(activityPresentation({ ...base, before: { name: "Northline Property Services" } }, "en").record).toBe("Northline Property Services");
    expect(activityPresentation({ ...base, after: { title: "rec_abcd_123" } }, "en").record).toBeNull();
  });
  it("keeps API clients distinct from Agents and labels unknown event types neutrally", () => {
    const item = activityPresentation({ action: "service_visit.schedule", entityType: "service_visit", actorType: "api_key" }, "en");
    expect(item.action).toBe("Service visit schedule");
    expect(item.actor).toBe("API client");
  });
  it("names recorded business commands without implying a provider delivery or duplicate creation", () => {
    const base = { entityType: "work_order", actorType: "user" };
    expect(activityPresentation({ ...base, action: "work_order.create_visit" }, "en").action).toBe("Created a service visit");
    expect(activityPresentation({ ...base, action: "work_order.triage" }, "en").action).toBe("Triaged a work order");
    expect(activityPresentation({ ...base, action: "quote.mark_sent" }, "en").action).toBe("Marked a quote as sent");
    expect(activityPresentation({ ...base, action: "quote.convert_to_work_order.idempotent" }, "en").action).toBe("Reused the quote’s existing work order");
    expect(activityPresentation({ ...base, action: "invoice.issue_from_work_order" }, "en").action).toBe("Issued an invoice from a work order");
  });
});
