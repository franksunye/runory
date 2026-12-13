import { describe, expect, it } from "vitest";
import { voiceWindows } from "./voice-windows";

const hours = {
  timeZone: "America/New_York", weekdays: [0], opensAt: "00:00", closesAt: "04:00", durationMinutes: 60,
};

describe("local voice appointment windows", () => {
  it("omits nonexistent spring boundaries and never shortens a visit across a gap", () => {
    const from = new Date("2026-03-08T05:00:00Z");
    expect(voiceWindows(hours, from).map(w => w.startsAt)).toEqual([
      "2026-03-08T05:00:00.000Z", "2026-03-08T07:00:00.000Z",
    ]);
    expect(voiceWindows({ ...hours, durationMinutes: 240 }, from)).toEqual([]);
  });

  it("omits both occurrences of ambiguous minutes and never lengthens a visit across a fold", () => {
    const from = new Date("2026-11-01T04:00:00Z");
    expect(voiceWindows(hours, from).map(w => w.startsAt)).toEqual([
      "2026-11-01T07:00:00.000Z", "2026-11-01T08:00:00.000Z",
    ]);
    expect(voiceWindows({ ...hours, durationMinutes: 240 }, from)).toEqual([]);
  });

  it("keeps the same local opening across the clock change and stops after seven local days", () => {
    const windows = voiceWindows({ ...hours, weekdays: [6, 0, 1], opensAt: "09:00", closesAt: "10:00" },
      new Date("2026-03-07T14:00:00Z"));
    expect(windows.map(w => w.startsAt)).toEqual([
      "2026-03-07T14:00:00.000Z", "2026-03-08T13:00:00.000Z", "2026-03-09T13:00:00.000Z",
    ]);
    expect(windows[1].spokenLabel).toMatch(/Sunday, March 8, 9:00(?: AM)? to 10:00 AM EDT/);
  });

  it("respects local weekdays, fractional offsets, precise cutoffs and closing time", () => {
    const policy = { ...hours, timeZone: "Asia/Kathmandu", weekdays: [1], opensAt: "00:15", closesAt: "02:00", durationMinutes: 45 };
    const from = new Date("2026-12-13T18:30:00.001Z");
    expect(voiceWindows(policy, from)).toEqual([{
      startsAt: "2026-12-13T19:15:00.000Z", endsAt: "2026-12-13T20:00:00.000Z",
      spokenLabel: expect.stringMatching(/Monday, December 14, 1:00(?: AM)? to 1:45 AM GMT\+5:45/),
    }]);
    expect(voiceWindows({ ...policy, closesAt: "01:45" }, from)).toHaveLength(1);
    expect(voiceWindows({ ...policy, closesAt: "01:44" }, from)).toHaveLength(0);
  });

  it("handles a half-hour clock change without assuming a 60-minute gap", () => {
    const policy = { ...hours, timeZone: "Australia/Lord_Howe", opensAt: "01:30", closesAt: "03:00", durationMinutes: 30 };
    const windows = voiceWindows(policy, new Date("2026-10-03T13:30:00Z"));
    expect(windows.map(w => w.startsAt)).toEqual(["2026-10-03T15:30:00.000Z"]);
  });

  it("rejects invalid dates, zones, closed days, invalid clock readings and durations", () => {
    expect(voiceWindows(hours, new Date(NaN))).toEqual([]);
    expect(voiceWindows(hours, new Date(8_640_000_000_000_000))).toEqual([]);
    for (const change of [
      { timeZone: "Nowhere/Invalid" }, { timeZone: "+04:00" }, { timeZone: "" }, { weekdays: [] }, { weekdays: [0, 7] },
      { opensAt: "0:00" }, { opensAt: "00:60" }, { closesAt: "24:00" }, { opensAt: "04:00" }, { opensAt: "23:00" },
      { durationMinutes: 14 }, { durationMinutes: 481 }, { durationMinutes: 15.5 },
    ]) {
      expect(voiceWindows({ ...hours, ...change }, new Date("2026-12-13T05:00:00Z")), JSON.stringify(change)).toEqual([]);
    }
  });
});
