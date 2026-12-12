import {describe,it,expect} from "vitest";
import {checkPage, checkRow, dayKey, dayWindow, scheduleLink, scheduleState} from "./reading-data";

describe("mobile reading", () => {
  it("only navigates supported subjects and retains the source lifecycle", () => {
    const row = {id:"a",subjectType:"service_visit",subjectId:"v 1",subjectStatus:"en_route",status:"in_progress"};
    expect(scheduleLink("ws",row)).toBe("/m/w/ws/visits/v%201");
    expect(scheduleState(row)).toBe("en_route");
    expect(scheduleState({...row,status:"cancelled"})).toBe("cancelled");
    expect(scheduleState({id:"u",status:"unrecognized"})).toBe("unrecognized");
    expect(scheduleLink("ws",{...row,subjectType:"unsupported"})).toBeNull();
    expect(scheduleLink("ws",{...row,subjectId:".."})).toBeNull();
  });
  it("preserves local calendar days and falls back for invalid input", () => {
    expect(dayWindow("2028-02-28").next).toBe("2028-02-29");
    expect(dayWindow("2027-01-01").previous).toBe("2026-12-31");
    expect(dayKey(dayWindow("2026-02-29",new Date(2026,3,3)).start)).toBe("2026-04-03");
  });
  it("rejects mismatched results even if the server ignored a filter", () => {
    expect(() => checkPage([{id:"v",work_order_id:"wrong"}],["work_order_id","w"])).toThrow();
    expect(() => checkRow({id:"other"},"w")).toThrow();
  });
});
