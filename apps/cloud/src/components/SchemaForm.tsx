"use client";

import { useState } from "react";
import type { FieldDefinition } from "@runory/platform-core";
import type { ViewAction } from "@runory/contracts";
import SchemaField from "./SchemaField";
import { useI18n } from "@/i18n/locale-provider";
import { resolveActionLabel, actionToneClass } from "@/lib/view-actions";

type RecordData = Record<string, string | number | boolean | null>;
type ViewConfig = {
  columns?: Array<{ field: string; label?: string }>;
  actions?: ViewAction[];
  sections?: Array<{ title: string; fields: Array<{ field: string; required?: boolean }> }>;
};

interface SchemaFormProps {
  fields: FieldDefinition[];
  viewConfig: ViewConfig;
  initialValues?: RecordData;
  onSubmit: (data: RecordData) => void;
  onCancel?: () => void;
  submitLabel?: string;
  cancelLabel?: string;
  workspaceId?: string;
  /** Map of fieldKey → reason string. Fields in this map are rendered as
   *  read-only with the reason shown as a hint badge. */
  readOnlyFields?: Record<string, string>;
  /** Fields supplied by the surrounding record context. They remain part of
   *  submitted data but are not rendered as redundant selectors. */
  hiddenFields?: string[];
  /** Server-managed fields excluded from rendering, validation and submission. */
  excludedFields?: string[];
  /** Additional command actions to render alongside submit/cancel.
   *  These are typically business commands (e.g., submit_for_approval) that
   *  are not part of the view config but are available for this record. */
  commandActions?: Array<{
    action: ViewAction;
    onExecute: () => void;
  }>;
}

interface FormSection {
  title: string;
  fields: { field: string; required?: boolean }[];
}

export default function SchemaForm({
  fields,
  viewConfig,
  initialValues = {},
  onSubmit,
  onCancel,
  submitLabel,
  cancelLabel,
  workspaceId,
  readOnlyFields = {},
  hiddenFields = [],
  excludedFields = [],
  commandActions = [],
}: SchemaFormProps) {
  const { t } = useI18n();
  const fieldMap = new Map(fields.map((f) => [f.fieldKey, f]));
  const excluded = new Set(excludedFields);
  const sections: FormSection[] = (viewConfig?.sections ?? []).map(section => ({
    ...section, fields: section.fields.filter(item => !excluded.has(item.field)),
  })).filter(section => section.fields.length > 0);
  const hiddenFieldSet = new Set(hiddenFields);

  const [values, setValues] = useState<RecordData>(() => {
    const init: RecordData = {};
    for (const f of fields) {
      init[f.fieldKey] =
        initialValues[f.fieldKey] ??
        (f.type === "boolean" ? false : f.defaultValue ?? "");
    }
    return init;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleChange = (fieldKey: string, value: string | number | boolean | null) => {
    setValues((prev) => {
      const next = { ...prev, [fieldKey]: value };
      // A changed parent invalidates any selected child lookup. The lookup
      // metadata is derived from relations, so this stays correct for every
      // schema-driven form rather than just the work-order screen.
      for (const candidate of fields) {
        if (candidate.type !== "lookup" || !Array.isArray(candidate.validation?.lookupFilters)) continue;
        const dependsOnChangedField = candidate.validation.lookupFilters.some(
          (filter) =>
            typeof filter === "object" && filter !== null &&
            (filter as Record<string, unknown>).field === fieldKey
        );
        if (dependsOnChangedField && candidate.fieldKey !== fieldKey) next[candidate.fieldKey] = null;
      }
      return next;
    });
    setErrors((prev) => {
      if (!prev[fieldKey]) return prev;
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};
    for (const section of sections) {
      for (const sf of section.fields) {
        const fieldDef = fieldMap.get(sf.field);
        const required = sf.required ?? fieldDef?.required ?? false;
        if (required) {
          const v = values[sf.field];
          if (v === "" || v === null || v === undefined) {
            newErrors[sf.field] = t("workspace.form.required", { field: fieldDef?.label ?? sf.field });
          }
        }
      }
    }
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }
    // Submit only fields actually presented by this view and editable through
    // generic CRUD. This prevents hidden implementation fields and lifecycle
    // fields (rendered read-only) from being resent with an unrelated edit.
    const editableFieldKeys = new Set(sections.flatMap((section) =>
      section.fields.map((field) => field.field)
    ));
    const submittedValues = Object.fromEntries(
      Object.entries(values).filter(
        ([fieldKey]) => editableFieldKeys.has(fieldKey) && !(fieldKey in readOnlyFields)
      )
    ) as RecordData;
    onSubmit(submittedValues);
  };

  if (sections.length === 0) {
    return <p className="text-sm text-slate-500">{t("workspace.form.noFields")}</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {sections.map((section, si) => (
        <div
          key={si}
          className="app-card p-5 sm:p-6"
        >
          <h3 className="mb-4 text-sm font-bold text-slate-900">
            {section.title}
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {section.fields.map((sf) => {
              if (hiddenFieldSet.has(sf.field)) return null;
              const fieldDef = fieldMap.get(sf.field);
              if (!fieldDef) return null;
              const required = sf.required ?? fieldDef.required ?? false;
              const isExtension =
                fieldDef.ownership === "workspace_extension";
              return (
                <div
                  key={sf.field}
                  className={
                    fieldDef.type === "boolean" ? "sm:col-span-1" : "sm:col-span-1"
                  }
                >
                  <label
                    htmlFor={`field-${sf.field}`}
                    className="mb-1 flex items-center gap-1 text-sm font-medium text-slate-700"
                  >
                    {fieldDef.label}
                    {required && <span className="text-red-500">*</span>}
                    {isExtension && (
                      <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
                        {t("workspace.extension")}
                      </span>
                    )}
                  </label>
                  <SchemaField
                    field={fieldDef}
                    value={values[sf.field]}
                    displayValue={
                      typeof initialValues[`${sf.field}_display`] === "string"
                        ? String(initialValues[`${sf.field}_display`])
                        : null
                    }
                    formValues={values}
                    onChange={(v) => handleChange(sf.field, v)}
                    workspaceId={workspaceId}
                    readOnly={sf.field in readOnlyFields}
                    readOnlyReason={readOnlyFields[sf.field]}
                  />
                  {errors[sf.field] && (
                    <p className="mt-1 text-xs text-red-500">
                      {errors[sf.field]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap justify-end gap-3">
        {commandActions.map(({ action, onExecute }) => (
          <button
            key={action.key}
            type="button"
            onClick={onExecute}
            className={actionToneClass(action.tone)}
          >
            {resolveActionLabel(action)}
          </button>
        ))}
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="app-button-secondary"
          >
            {cancelLabel ?? t("workspace.cancel")}
          </button>
        )}
        <button
          type="submit"
          className="app-button-primary"
        >
          {submitLabel ?? t("workspace.save")}
        </button>
      </div>
    </form>
  );
}
