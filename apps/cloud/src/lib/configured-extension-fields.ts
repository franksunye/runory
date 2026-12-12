import type { FieldDefinition, ViewDefinition } from "@runory/platform-core";

/** Follow the detail form's order. List-only, unconfigured and rolled-back
 * fields must stay out of the mobile detail even if record data remains. */
export function configuredExtensionFields(
  fields: FieldDefinition[] = [],
  form?: ViewDefinition,
) {
  const sections = form?.config.sections;
  if (!form || !Array.isArray(sections)) return [];
  const available = new Map(fields
    .filter(field => field.ownership === "workspace_extension" &&
      field.objectKey === form.objectKey && field.workspaceId === form.workspaceId)
    .map(field => [field.fieldKey, field]));
  const selected: FieldDefinition[] = [];
  for (const section of sections) {
    if (!Array.isArray(section?.fields)) continue;
    for (const ref of section.fields) {
      const field = available.get(ref?.field);
      if (!field) continue;
      selected.push(field);
      available.delete(field.fieldKey);
    }
  }
  return selected;
}
