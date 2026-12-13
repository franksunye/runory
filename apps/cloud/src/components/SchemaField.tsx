"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { FieldDefinition } from "@runory/platform-core";
import { useI18n } from "@/i18n/locale-provider";
import { apiFetch } from "@/lib/api-fetch";

interface SchemaFieldProps {
  field: FieldDefinition;
  value: any;
  /** Human-readable label already returned with a stored reference value. */
  displayValue?: string | null;
  onChange: (value: any) => void;
  workspaceId?: string;
  /** Current form values let metadata-driven lookups apply cascade filters. */
  formValues?: Record<string, unknown>;
  /** When true, the field renders as read-only static text with a badge. */
  readOnly?: boolean;
  /** Optional reason text shown in the badge when readOnly. */
  readOnlyReason?: string;
}

export default function SchemaField({ field, value, displayValue, onChange, workspaceId, formValues, readOnly, readOnlyReason }: SchemaFieldProps) {
  const { t } = useI18n();
  const baseClass = "app-input";

  const enterPlaceholder = t("workspace.field.enterPlaceholder", { label: field.label });
  const lookupFilters = useMemo(() => Array.isArray(field.validation?.lookupFilters)
    ? field.validation.lookupFilters
        .filter((filter): filter is { field: string; targetField: string } =>
          typeof filter === "object" && filter !== null &&
          typeof (filter as Record<string, unknown>).field === "string" &&
          typeof (filter as Record<string, unknown>).targetField === "string"
        )
        .map((filter) => ({ ...filter, value: formValues?.[filter.field] }))
    : [], [field.validation?.lookupFilters, formValues]);

  // Read-only mode: render as static text with a badge
  if (readOnly) {
    const displayValue =
      field.type === "boolean"
        ? value
          ? t("workspace.yes")
          : t("workspace.no")
        : value === null || value === undefined || value === ""
          ? "—"
          : String(value);
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <span className="font-medium">{displayValue}</span>
        </div>
        {readOnlyReason && (
          <p className="flex items-center gap-1 text-xs text-indigo-600">
            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            {readOnlyReason}
          </p>
        )}
      </div>
    );
  }

  const fieldId = `field-${field.fieldKey}`;
  const fieldName = field.fieldKey;

  const renderInput = () => {
    switch (field.type) {
      case "email":
        return (
          <input
            id={fieldId}
            name={fieldName}
            type="email"
            className={baseClass}
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value)}
            placeholder={enterPlaceholder}
          />
        );
      case "phone":
        return (
          <input
            id={fieldId}
            name={fieldName}
            type="tel"
            className={baseClass}
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value)}
            placeholder={enterPlaceholder}
          />
        );
      case "number":
        return (
          <input
            id={fieldId}
            name={fieldName}
            type="number"
            step="any"
            className={baseClass}
            value={value ?? ""}
            onChange={(e) =>
              onChange(e.target.value === "" ? null : Number(e.target.value))
            }
            placeholder={enterPlaceholder}
          />
        );
      case "date":
        return (
          <input
            id={fieldId}
            name={fieldName}
            type="date"
            className={baseClass}
            value={toDateInputValue(value)}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      case "boolean":
        return (
          <input
            id={fieldId}
            name={fieldName}
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
          />
        );
      case "select": {
        const options =
          (field.validation?.options as string[] | undefined) ?? [];
        return (
          <select
            id={fieldId}
            name={fieldName}
            className={baseClass}
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">{t("workspace.field.selectPlaceholder")}</option>
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        );
      }
      case "lookup": {
        const targetObject =
          (field.validation?.targetObject as string | undefined) ?? "";
        const quoteParty = field.objectKey === "quote" &&
          (field.fieldKey === "contact_id" || field.fieldKey === "service_site_id");
        return (
          <LookupField
            key={quoteParty ? JSON.stringify(lookupFilters) : undefined}
            quoteParty={quoteParty}
            id={fieldId}
            name={fieldName}
            workspaceId={workspaceId}
            targetObject={targetObject}
            value={value}
            initialLabel={displayValue}
            onChange={onChange}
            placeholder={t("workspace.field.lookupPlaceholder", { label: field.label })}
            filters={lookupFilters}
            t={t}
          />
        );
      }
      case "user":
        return (
          <LookupField
            id={fieldId}
            name={fieldName}
            workspaceId={workspaceId}
            targetObject="__people"
            value={value}
            initialLabel={displayValue}
            onChange={onChange}
            placeholder={t("workspace.field.lookupPlaceholder", { label: field.label })}
            filters={EMPTY_LOOKUP_FILTERS}
            t={t}
          />
        );
      case "text":
      default:
        return (
          <input
            id={fieldId}
            name={fieldName}
            type="text"
            className={baseClass}
            value={value ?? ""}
            onChange={(e) => onChange(e.target.value)}
            placeholder={enterPlaceholder}
          />
        );
    }
  };

  return (
    <div className={field.type === "boolean" ? "flex items-center gap-2" : ""}>
      {renderInput()}
    </div>
  );
}

// ── Lookup Field (v0.3.2) ──
// Renders a searchable select that fetches candidate records from the target
// object and stores the selected record's id. Falls back to a plain text input
// when workspaceId or targetObject is unavailable.

type TFunc = (key: import("@/i18n/messages").MessageKey, params?: Record<string, string | number>) => string;
type LookupOption = { id: string; label: string };
const EMPTY_LOOKUP_FILTERS: Array<{ field: string; targetField: string; value: unknown }> = [];

/**
 * Native date inputs only accept an ISO calendar date. Records can contain a
 * full timestamp (for example schedule commands persist an ISO instant), which
 * browsers otherwise render as an empty date field without reporting an error.
 */
function toDateInputValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const text = String(value);
  const calendarDate = text.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return calendarDate ?? "";
}

function toLookupOption(record: Record<string, unknown>): LookupOption {
  return {
    id: String(record.id),
    label: String(record.displayName ?? record.name ?? record.title ?? record.subject ?? record.summary ?? record.number ?? record.code ?? record.email ?? record.label ?? record.id),
  };
}

function LookupField({
  quoteParty,
  id,
  name,
  workspaceId,
  targetObject,
  value,
  initialLabel,
  onChange,
  placeholder,
  t,
  filters,
}: {
  quoteParty?: boolean;
  id?: string;
  name?: string;
  workspaceId?: string;
  targetObject: string;
  value: any;
  initialLabel?: string | null;
  onChange: (value: any) => void;
  placeholder: string;
  t: TFunc;
  filters: Array<{ field: string; targetField: string; value: unknown }>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const resultsId = useId();
  const [options, setOptions] = useState<LookupOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedLabel, setSelectedLabel] = useState("");
  const [resolving, setResolving] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  // Keep the selected record name independent from the transient search list.
  useEffect(() => {
    if (!workspaceId || !targetObject) return;
    if (!value) {
      setSelectedLabel("");
      setResolving(false);
      return;
    }
    // Quote detail supplies the scoped label. A later choice takes precedence
    // over that initial value, even when full CRM detail access is unavailable.
    if (quoteParty && (selectedLabel || initialLabel)) {
      if (!selectedLabel && initialLabel) setSelectedLabel(initialLabel);
      setResolving(false);
      return;
    }
    // If we already have a display label (from initialLabel or a prior
    // resolution), keep it rather than flashing the raw record ID.
    if (initialLabel) {
      setSelectedLabel(initialLabel);
    }
    // Only fetch the display name if we don't already have a non-ID label.
    if (selectedLabel && selectedLabel !== String(value)) {
      setResolving(false);
      return;
    }
    let cancelled = false;
    setResolving(true);
    const isPeopleLookup = targetObject === "__people";
    const selectedUrl = isPeopleLookup
      ? `/api/workspaces/${workspaceId}/people`
      : `/api/workspaces/${workspaceId}/objects/${targetObject}/records/${encodeURIComponent(String(value))}`;
    apiFetch<{ success: boolean; data?: Record<string, unknown> | Array<Record<string, unknown>> }>(selectedUrl).then((json) => {
      if (cancelled || !json.success || !json.data) return;
      const selected = Array.isArray(json.data)
        ? json.data.find((item) => String(item.id) === String(value))
        : json.data;
      if (selected) setSelectedLabel(toLookupOption(selected).label);
    }).catch(() => undefined).finally(() => {
      if (!cancelled) setResolving(false);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, targetObject, value, initialLabel, quoteParty]);

  useEffect(() => {
    if (!open || !workspaceId || !targetObject) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ search, limit: "20" });
      for (const filter of filters) {
        if (filter.value !== null && filter.value !== undefined && filter.value !== "") {
          params.set(`filter.${filter.targetField}`, String(filter.value));
        }
      }
      const optionsUrl = targetObject === "__people"
        ? `/api/workspaces/${workspaceId}/people`
        : `/api/workspaces/${workspaceId}/objects/${targetObject}/records?${params.toString()}`;
      apiFetch<{ success: boolean; data?: Array<Record<string, unknown>> }>(
        optionsUrl
      ).then(async (json) => {
        // Sales Quote alone does not grant general CRM access. The dedicated
        // selector exposes just names and IDs for the company selected above.
        if (!cancelled && quoteParty && json.success && json.data?.length === 0 &&
          filters.some(filter => filter.field === "company_id" && filter.value)) {
          params.set("target", targetObject);
          json = await apiFetch<typeof json>(`/api/workspaces/${workspaceId}/quotes/customer-options?${params.toString()}`);
        }
        if (!cancelled) {
          const normalized = json.success && Array.isArray(json.data) ? json.data.map(toLookupOption) : [];
          const needle = search.trim().toLowerCase();
          setOptions(needle ? normalized.filter((option) => option.label.toLowerCase().includes(needle)) : normalized);
        }
      }).catch(() => {
        if (!cancelled) setOptions([]);
      }).finally(() => {
        if (!cancelled) setLoading(false);
      });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [workspaceId, targetObject, search, open, filters, quoteParty]);

  useEffect(() => {
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, []);

  const choose = (option: LookupOption) => {
    setSelectedLabel(option.label);
    onChange(option.id);
    setSearch("");
    setOpen(false);
    setActiveIndex(-1);
  };

  if (!workspaceId || !targetObject) {
    return (
      <input
        id={id}
        name={name}
        type="text"
        className="app-input"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <div className="relative">
        <input
          id={id}
          name={name}
          type="search"
          className="app-input pr-20"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={resultsId}
          value={open ? search : selectedLabel}
          onFocus={() => { setOpen(true); setSearch(""); }}
          onChange={(event) => { setSearch(event.target.value); setOpen(true); setActiveIndex(-1); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              setActiveIndex((index) => Math.min(index + 1, options.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex((index) => Math.max(index - 1, 0));
            } else if (event.key === "Enter" && open && activeIndex >= 0 && options[activeIndex]) {
              event.preventDefault();
              choose(options[activeIndex]);
            } else if (event.key === "Escape") {
              setOpen(false);
              setSearch("");
              setActiveIndex(-1);
            }
          }}
          placeholder={placeholder}
        />
        {resolving && !open && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2">
            <Loader2 size={14} className="animate-spin text-slate-400" />
          </span>
        )}
        {value && !resolving && (
          <button
            type="button"
            onClick={() => { onChange(null); setSearch(""); setSelectedLabel(""); }}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400 hover:text-red-600"
          >
            {t("workspace.field.clear")}
          </button>
        )}
      </div>
      {open && (
        <div id={resultsId} role="listbox" className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {loading ? (
            <p className="px-3 py-2 text-xs text-slate-400">{t("workspace.loading")}</p>
          ) : options.length > 0 ? (
            options.map((option, index) => (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={option.id === String(value)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                className={`block w-full px-3 py-2 text-left text-sm text-slate-700 ${index === activeIndex ? "bg-indigo-50 text-indigo-900" : "hover:bg-slate-50"}`}
              >
                {option.label}
              </button>
            ))
          ) : (
            <p className="px-3 py-2 text-xs text-slate-400">{t("workspace.field.noMatchFound")}</p>
          )}
        </div>
      )}
    </div>
  );
}
