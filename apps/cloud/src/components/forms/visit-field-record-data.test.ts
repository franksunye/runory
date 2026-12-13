import { afterEach, describe, expect, it, vi } from "vitest";
import { projectFieldRecordOriginal } from "./field-record-original";
import {
  FieldRecordReadError, loadVisitFieldContext, loadVisitFieldReceipt, readFieldRecordOriginal,
  requireReceiptContext, type FieldRecordForm, type FieldRecordSubmission, type VisitFieldRequirement,
} from "./visit-field-record-data";

const scope = { workspaceId: "canonical", visitId: "visit", submissionId: "first" };
const source: FieldRecordSubmission = {
  id: "first", workspace_id: "canonical", subject_type: "service_visit", subject_id: "visit",
  work_item_id: "task", form_definition_id: "definition", form_version_id: "v1", binding_id: "binding",
  revision_number: 1, status: "returned", submitted_at: "2026-11-01T00:00:00Z", submitted_by: "author",
  answers_json: JSON.stringify({ done: false, hours: 0 }), return_reason: "Check reading",
};
const requirement: VisitFieldRequirement = {
  id: "step", label: "Record", form_key: "repair", binding_id: "binding", form_definition_id: "definition",
  form_version_id: "v1", work_item_id: "task", work_item_status: "completed", submission_id: "newer-draft",
  submission_revision: 2, submission_status: "draft", submitted_at: null,
};
const form: FieldRecordForm = {
  definition: { id: "definition", name: "Repair", form_key: "repair", active_version_id: "v2" },
  schema: { blocks: [
    { id: "check", field_key: "done", block_type: "field", field_type: "boolean", required: true },
    { id: "hours", block_type: "field", field_type: "number" },
  ] },
};

function reads(data: Record<string, unknown>) {
  const get = vi.fn(async (path: string, init: RequestInit) => {
    const key = path.replace(/^\/api\/workspaces\/alias/, "");
    if (!Object.hasOwn(data, key)) return Response.json({ success: false }, { status: 403 });
    return Response.json({ success: true, data: data[key] });
  });
  vi.stubGlobal("fetch", get);
  return get;
}
afterEach(() => vi.unstubAllGlobals());

describe("Visit field receipt reads", () => {
  it("uses the route alias and the canonical workspace, retaining a completed task's older version", async () => {
    const get = reads({
      "": { id: "canonical" },
      "/objects/service_visit/records/visit": { id: "visit", work_order_id: "order" },
      "/objects/work_order/records/order": { id: "order", company_id: "customer", service_site_id: "site" },
      "/objects/company/records/customer": { id: "customer", name: "Company" },
      "/objects/service_site/records/site": { id: "site", name: "Roof" },
      "/forms/submissions/first": source,
      "/service-visits/visit/execution": { requirements: [requirement] },
      "/forms/definitions/repair?versionId=v1": form,
    });
    const signal = new AbortController().signal;
    const result = await loadVisitFieldReceipt("alias", "visit", "first", { signal });
    expect(result.context.site?.name).toBe("Roof");
    expect(result.context.customer?.name).toBe("Company");
    expect(result.original).toMatchObject([{ value: false }, { value: 0 }]);
    expect(result.requirement.work_item_status).toBe("completed");
    expect(result.submission.return_reason).toBe("Check reading");
    expect(get).toHaveBeenCalledTimes(8);
    for (const [url, init] of get.mock.calls) {
      expect(url).toMatch(/^\/api\/workspaces\/alias/);
      expect(init).toEqual({ cache: "no-store", signal });
    }
  });
  it("separates absent relations from denied and mismatched reads", async () => {
    const data = { "": { id: "canonical" }, "/objects/service_visit/records/visit": { id: "visit" } };
    reads(data);
    expect(await loadVisitFieldContext("alias", "visit")).toMatchObject({ workOrder: null, site: null, customer: null });
    reads({ ...data, "/objects/service_visit/records/visit": { id: "visit", work_order_id: "missing" } });
    await expect(loadVisitFieldContext("alias", "visit")).rejects.toMatchObject({ status: 403 });
    reads({ ...data, "/objects/service_visit/records/visit": { id: "visit", workspace_id: "elsewhere" } });
    await expect(loadVisitFieldContext("alias", "visit")).rejects.toThrow(FieldRecordReadError);
  });
  it.each(["submitted", "accepted", "returned", "void"])("retains the actual %s original", status => {
    expect(requireReceiptContext(scope, { ...source, status }, [requirement])).toBe(requirement);
  });
  it.each([
    { id: "second" }, { workspace_id: "other" }, { subject_type: "company" }, { subject_id: "other" },
    { work_item_id: "other" }, { binding_id: "other" }, { form_definition_id: "other" }, { form_version_id: "v2" },
    { status: "draft" }, { status: "unknown" }, { submitted_at: null }, { submitted_at: "invalid" }, { revision_number: 0 },
  ])("rejects a different or invalid source %j", mismatch => {
    expect(() => requireReceiptContext(scope, { ...source, ...mismatch }, [requirement])).toThrow(FieldRecordReadError);
  });
  it.each(["invalid", "[]", "null", "{}", '{"done":{}}'])("fails closed on %s", answers_json => {
    expect(() => readFieldRecordOriginal({ ...source, answers_json }, form)).toThrow();
  });
  it("rejects a malformed pinned schema", () => {
    expect(() => readFieldRecordOriginal(source, { ...form, schema: { blocks: [] } })).toThrow(FieldRecordReadError);
    expect(() => readFieldRecordOriginal(source, { ...form, schema: { blocks: [{ id: "a", block_type: "unknown" }] } } as unknown as FieldRecordForm)).toThrow(FieldRecordReadError);
  });
});

describe("original projection", () => {
  it("keeps legacy and annotated checks, distinct evidence and exact signature semantics", () => {
    const original = projectFieldRecordOriginal([
      { id: "h", block_type: "header", label: "Result" },
      { id: "checks", block_type: "checklist", items: [
        { id: "a", required: true, label: "A" }, { id: "b", required: true, label: "B", pass_fail_na: true },
      ] },
      { id: "photos", block_type: "evidence", accepted_types: ["image/png"] },
      { id: "unsigned", block_type: "signature" }, { id: "signed", block_type: "signature" },
    ], {
      checks: { a: { result: "fail", notes: "Below threshold" }, b: "na" },
      photos: { attachments: ["one", "one", "two"] },
      unsigned: { signedBy: "Entered", acknowledged: false },
      signed: { signerLabel: "Confirmed", acknowledged: true, timestamp: "2026-11-01T00:00:00Z" },
    });
    expect(original).toMatchObject([
      { kind: "header", label: "Result" },
      { items: [{ result: "fail", notes: "Below threshold" }, { result: "na", notes: "" }] },
      { attachments: ["one", "two"], imagesOnly: true },
      { acknowledged: false, enteredName: "Entered" },
      { acknowledged: true, enteredName: "Confirmed", timestamp: "2026-11-01T00:00:00Z" },
    ]);
  });
  it.each([{ checks: { a: ["pass"] } }, { checks: { a: { result: "fail", notes: 42 } } },
    { sign: { acknowledged: "true" } }, { proof: { attachments: [""] } }, { proof: { attachments: [1] } }])("rejects %j", answers => {
    expect(() => projectFieldRecordOriginal([
      { id: "checks", block_type: "checklist", items: [{ id: "a", label: "A", required: false }] },
      { id: "sign", block_type: "signature" }, { id: "proof", block_type: "evidence" },
    ], answers)).toThrow();
  });
});
