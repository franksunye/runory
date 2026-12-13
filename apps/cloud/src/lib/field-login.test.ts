import { describe, expect, it } from "vitest";
import { fieldLoginSuffix, resumeFieldLogin } from "./field-login";

describe("field sign-in destination", () => {
  it.each(["/m/w/repair/visits/sv_123", "/m/w/first_team/work/job-1", "/m/w/slug/schedule"])(
    "resumes %s from a client-only fragment", path => {
      const suffix = fieldLoginSuffix(path);
      expect(suffix.split("#")[0]).toBe("?surface=field");
      expect(resumeFieldLogin(suffix.slice(suffix.indexOf("#")))).toBe(path);
    });
  it.each(["//example.invalid", "https://example.invalid", "/m/w/a/work/..", "/m/w/a/work/%2f",
    "/m/w/a/work/task?next=foo", "/dashboard", "/m/w/a/work/id/form", "/m/w/a/visits/id#other"])(
    "falls back to the mobile entry for %s", target => {
      expect(resumeFieldLogin("#resume=" + target)).toBe("/m");
      expect(fieldLoginSuffix(target)).toBe("?surface=field");
    });
});
