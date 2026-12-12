import { describe, expect, it } from "vitest";
import type { FormBlock } from "@runory/contracts";
import {
  restoreMobileDraftAnswers, transformMobileFormAnswers, validateMobileFormAnswers,
} from "./mobile-form-answers";

const checklist: FormBlock = {
  id: "checks", block_type: "checklist", items: [
    { id: "safety", label: "Safety", required: true, pass_fail_na: true, note_required_on_fail: true },
  ],
};
const boolean: FormBlock = {
  id: "equipment-safe", field_key: "safe", block_type: "field", field_type: "boolean", required: true,
};
const signature: FormBlock = { id: "signature", block_type: "signature", required: false };
const evidence: FormBlock = { id: "photos", block_type: "evidence", required: false, required_count: 2 };

describe("mobile form requirements", () => {
  it.each(["pass", "na"])("accepts configured %s without requiring a failure note", (result) => {
    expect(validateMobileFormAnswers([checklist], { checks: { safety: { result, notes: "" } } })).toEqual({});
  });

  it("allows a failed result with its configured note and an explicit false field", () => {
    expect(validateMobileFormAnswers([checklist, boolean, signature, evidence], {
      checks: { safety: { result: "fail", notes: "Guard is damaged; isolated the equipment." } },
      safe: false,
    })).toEqual({});
  });

  it.each([undefined, null, ""])("still requires an answer to a required boolean: %s", (safe) => {
    expect(validateMobileFormAnswers([boolean], { safe })).toHaveProperty("safe");
  });

  it.each(["fail", { result: "fail", notes: " \n " }])("requires configured notes for legacy and object failures", (safety) => {
    expect(validateMobileFormAnswers([checklist], { checks: { safety } }).checks).toContain("notes");
  });

  it("keeps legacy scalar results valid under their existing policies", () => {
    const legacy: FormBlock = { ...checklist, items: [{ id: "safety", label: "Safety", required: true }] };
    expect(validateMobileFormAnswers([legacy], { checks: { safety: "fail" } })).toEqual({});
    expect(validateMobileFormAnswers([legacy], { checks: { safety: "na" } })).toHaveProperty("checks");
    expect(validateMobileFormAnswers([legacy], {})).toHaveProperty("checks");
  });

  it("allows an omitted optional checklist item but requires a note when it fails", () => {
    const optional: FormBlock = { ...checklist, items: [{ ...checklist.items![0], required: false }] };
    expect(validateMobileFormAnswers([optional], {})).toEqual({});
    expect(validateMobileFormAnswers([optional], { checks: { safety: { result: null, notes: "Inspect after cooling" } } })).toEqual({});
    expect(validateMobileFormAnswers([optional], { checks: { safety: { result: "fail", notes: "" } } })).toHaveProperty("checks");
  });

  it("respects optional signatures and still requires a complete required acknowledgment", () => {
    expect(validateMobileFormAnswers([signature], {})).toEqual({});
    const partial = { signature: { signerLabel: "", acknowledged: false, timestamp: "" } };
    expect(validateMobileFormAnswers([signature], partial)).toEqual({});
    const required = { ...signature, required: true };
    expect(validateMobileFormAnswers([required], partial)).toHaveProperty("signature");
    expect(validateMobileFormAnswers([required], { signature: { signerLabel: "  ", acknowledged: true } })).toHaveProperty("signature");
    expect(validateMobileFormAnswers([required], { signature: { signerLabel: "Customer", acknowledged: true } })).toEqual({});
  });

  it("ignores an optional evidence count while retaining upload and distinct-file gates", () => {
    expect(validateMobileFormAnswers([evidence], {})).toEqual({});
    expect(validateMobileFormAnswers([evidence], { photos: [{ id: "pending", status: "uploading" }] }).photos).toContain("finish");
    expect(validateMobileFormAnswers([evidence], { photos: [{ id: "failed", status: "error" }] }).photos).toContain("Retry");
    const required = { ...evidence, required: true };
    const one = { id: "attachment-one", status: "uploaded" };
    expect(validateMobileFormAnswers([required], { photos: [one, one] }).photos).toContain("2 distinct");
    expect(validateMobileFormAnswers([required], { photos: [one, { ...one, id: "attachment-two" }] })).toEqual({});
  });
});

describe("mobile server draft and submission answers", () => {
  it("preserves failed-item notes through serialization and server-draft recovery", () => {
    const raw = { checks: { safety: { result: "fail", notes: "Stopped work: damaged guard." } } };
    const stored = transformMobileFormAnswers([checklist], raw);
    expect(stored).toEqual(raw);
    expect(restoreMobileDraftAnswers([checklist], JSON.parse(JSON.stringify(stored)))).toEqual(raw);
  });

  it("retains a note-only draft before a result is selected without satisfying a required item", () => {
    const raw = { checks: { safety: { result: null, notes: "Waiting for the equipment to cool." } } };
    const stored = transformMobileFormAnswers([checklist], raw);
    expect(stored).toEqual(raw);
    expect(restoreMobileDraftAnswers([checklist], stored)).toEqual(raw);
    expect(validateMobileFormAnswers([checklist], raw)).toHaveProperty("checks");
  });

  it("restores mixed legacy scalar and current object answers", () => {
    expect(restoreMobileDraftAnswers([checklist], { checks: {
      safety: "pass", legacy: "na", current: { result: "fail", notes: "Needs repair" },
    } })).toEqual({ checks: {
      safety: { result: "pass", notes: "" }, legacy: { result: "na", notes: "" },
      current: { result: "fail", notes: "Needs repair" },
    } });
  });

  it("retains false, signature metadata and only distinct uploaded attachment IDs", () => {
    const blocks = [boolean, signature, evidence];
    const stored = transformMobileFormAnswers(blocks, {
      safe: false,
      signature: { signerLabel: "Customer", acknowledged: true, timestamp: "2026-12-12T01:00:00Z" },
      photos: [
        { id: "attachment-one", status: "uploaded", previewUrl: "blob:preview" },
        { id: "attachment-one", status: "uploaded" },
        { id: "not-uploaded", status: "error" },
      ],
    });
    expect(stored).toEqual({
      safe: false,
      signature: { signedBy: "Customer", acknowledged: true, timestamp: "2026-12-12T01:00:00Z" },
      photos: { attachments: ["attachment-one"] },
    });
    const restored = restoreMobileDraftAnswers(blocks, stored);
    expect(restored.safe).toBe(false);
    expect(restored.signature).toEqual({ signerLabel: "Customer", acknowledged: true, timestamp: "2026-12-12T01:00:00Z" });
    expect(restored.photos).toEqual([{
      localId: "rec-0-attachment-one", id: "attachment-one", attachmentId: "attachment-one",
      status: "uploaded", progress: 100, previewUrl: "",
    }]);
  });
});
