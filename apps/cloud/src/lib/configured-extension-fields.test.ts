import { expect, it } from "vitest";
import type { FieldDefinition, ViewDefinition } from "@runory/platform-core";
import { configuredExtensionFields } from "./configured-extension-fields";

const form: ViewDefinition = {
  id: "view", workspaceId: "ws", objectKey: "work_order", viewKey: "work_order_form", viewType: "form",
  label: "Job", moduleId: "runory.work-order", extensionId: null,
  config: { sections: [
    { fields: [{ field: "title" }, { field: "access" }, { field: "rolled_back" }] },
    { fields: [{ field: "access" }, { field: "floor" }, { field: "foreign" }] },
  ] },
};
function field(fieldKey: string): FieldDefinition {
  return {
    id: fieldKey, fieldKey, label: fieldKey, workspaceId: "ws", objectKey: "work_order",
    type: "text", ownership: "workspace_extension", required: false, moduleId: null,
    defaultValue: null, validation: null, extensionId: "extension",
  };
}
it("renders only current workspace extensions once in configured form order", () => {
  const fields = [field("floor"), field("list_only"), field("access"),
    { ...field("title"), ownership: "module_owned" }, { ...field("foreign"), workspaceId: "other" }];
  expect(configuredExtensionFields(fields, form).map(f => f.fieldKey)).toEqual(["access", "floor"]);
  expect(configuredExtensionFields(fields)).toEqual([]);
  expect(configuredExtensionFields(fields, { ...form, config: { sections: [null, {}] } })).toEqual([]);
});
