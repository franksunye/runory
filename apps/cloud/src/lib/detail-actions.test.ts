import {describe,expect,it} from "vitest";
import {canMutateDetail} from "./detail-actions";

describe("detail actions", () => {
  it("fails closed before a confirmed write grant or after downgrading", () => {
    expect(canMutateDetail("company")).toBe(false);
    expect(canMutateDetail("company",true)).toBe(true);
    expect(canMutateDetail("company",false)).toBe(false);
  });
  it.each(["invoice","payment","refund","voice_call","voice_follow_up","voice_intake_session"])(
    "preserves command-only restrictions for %s", key => expect(canMutateDetail(key,true)).toBe(false));
});
