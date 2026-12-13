import type { JSX } from "react";
import type { FieldDisplayProps } from "../registry";
import { formatDateValue } from "../format";

/**
 * Renders local calendar dates and timed Visit fields. Empty values
 * render the shared neutral em dash. Invalid dates retain the raw string.
 */
export default function DateDisplay({ field, value, locale }: FieldDisplayProps): JSX.Element {
  const formatted = formatDateValue(value, locale, field);
  if (formatted === null) {
    return <span className="text-slate-400">—</span>;
  }
  return <span className="text-slate-700">{formatted}</span>;
}
