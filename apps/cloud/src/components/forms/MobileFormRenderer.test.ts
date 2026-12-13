import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormBlock } from "@runory/contracts";

vi.mock("@/i18n/locale-provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
}));
import { evidenceUploadBody, MobileFormRenderer } from "./MobileFormRenderer";

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

function render(blocks: FormBlock[], initialAnswers?: Record<string, unknown>) {
  return renderToStaticMarkup(createElement(MobileFormRenderer, {
    schema: { blocks }, initialAnswers, onSubmit() {},
  }));
}

describe("mobile form configured controls", () => {
  const checklist: FormBlock = {
    id: "checks", block_type: "checklist", label: "Checks", items: [
      { id: "safety", label: "Safety", required: true, pass_fail_na: true, note_required_on_fail: true },
    ],
  };

  it("binds Visit uploads to the current task without changing other forms", () => {
    const file = new File(["evidence"], "photo.jpg", { type: "image/jpeg" });
    const draft = { formDefinitionId: "form", subjectType: "service_visit", subjectId: "visit", workItemId: "task" };
    const body = evidenceUploadBody(file, draft);
    expect(body.get("file")).toBe(file);
    expect(body.get("workItemId")).toBe("task");
    expect(evidenceUploadBody(file, { ...draft, subjectType: "work_order" }).has("workItemId")).toBe(false);
    expect(evidenceUploadBody(file).has("workItemId")).toBe(false);
  });

  it("shows the failure-note requirement and restores the failed result with its notes", () => {
    const html = render([checklist], { checks: { safety: { result: "fail", notes: "Damaged guard" } } });
    expect(html).toContain('aria-required="true"');
    expect(html).toContain("Notes (required for Fail)");
    expect(html).toContain("Damaged guard</textarea>");
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>[\s\S]*?Fail<\/button>/);
    expect(html).toContain("N/A</button>");
  });

  it("keeps non-failure notes optional and hides N/A when the schema disallows it", () => {
    const withoutNa = { ...checklist, items: [{ ...checklist.items![0], pass_fail_na: false }] };
    const html = render([withoutNa], { checks: { safety: "pass" } });
    expect(html).toContain('aria-required="false"');
    expect(html).toContain("Notes (optional)");
    expect(html).not.toContain("N/A</button>");
  });

  it("distinguishes unanswered booleans from an explicit No", () => {
    const boolean: FormBlock = { id: "safe", block_type: "field", field_type: "boolean", required: true, label: "Safe" };
    expect(render([boolean])).toContain('<option value="" selected="">Select…</option>');
    expect(render([boolean], { safe: false })).toContain('<option value="false" selected="">No</option>');
  });

  it("labels an optional signature without changing the required signature marker", () => {
    const signature: FormBlock = { id: "signature", block_type: "signature", label: "Acknowledgment", required: false };
    expect(render([signature])).toContain("(optional)");
    expect(render([{ ...signature, required: true }])).not.toContain("(optional)");
  });
});
