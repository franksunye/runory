import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TABLES } from "./contracts";
import { execute, genId } from "./db";
import { getScheduleEntries, getScheduleEntryPage, planSchedule } from "./schedule";

const workspace = genId("schedule_test");
const from = "2026-12-04T08:00:00.000Z";
const to = "2026-12-05T08:00:00.000Z";
const window = { from, to, overlap: true };

describe("planning calendar window", () => {
  beforeAll(async () => {
    for (const [name, startAt, endAt] of [
      ["long", "2026-11-27T12:00:00Z", "2026-12-10T12:00:00Z"],
      ["overnight", "2026-12-03T23:30:00-08:00", "2026-12-04T02:00:00-08:00"],
      ["inside", "2026-12-04T20:00:00.000Z", "2026-12-04T21:00:00.000Z"],
      ["before", "2026-12-03T16:00:00-08:00", "2026-12-04T00:00:00-08:00"],
      ["after", "2026-12-05T08:00:00.000Z", "2026-12-05T13:00:00.000Z"],
    ]) await planSchedule(workspace, { subjectType: "service_visit", subjectId: name, resourceId: "tech", startAt, endAt });
  });
  afterAll(async () => {
    await execute(`DELETE FROM ${TABLES.scheduleEntries} WHERE workspace_id = ?`, [workspace]);
  });

  it("includes multi-day and overnight visits and excludes both touching edges", async () => {
    const rows = await getScheduleEntries(workspace, window);
    expect(rows.map(row => row.subjectId).sort()).toEqual(["inside", "long", "overnight"]);
  });
  it("retains the existing contained range semantics without overlap mode", async () => {
    const rows = await getScheduleEntries(workspace, { from, to });
    expect(rows.map(row => row.subjectId)).toEqual(["inside"]);
  });
  it("distinguishes an exact page from a truncated page", async () => {
    const exact = await getScheduleEntryPage(workspace, { ...window, resourceId: "tech", limit: 3 });
    const partial = await getScheduleEntryPage(workspace, { ...window, resourceId: "tech", limit: 2 });
    expect(exact.hasMore).toBe(false);
    expect(partial.hasMore).toBe(true);
    expect(partial.entries).toHaveLength(2);
  });
});
