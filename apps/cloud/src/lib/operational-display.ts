/** Presentation for operational dates follows the selected product language. */
export function formatOperationalDate(
  value: string | null | undefined,
  locale: string,
  includeYear = false,
): string {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    ...(includeYear ? { year: "numeric" as const } : {}),
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date);
}

/** Terminal work must not appear overdue or offer another completion action. */
export function isOpenWork(status: string): boolean {
  return status !== "completed" && status !== "cancelled";
}

/** An unresolved internal identity is not a useful person or record label. */
export function readableOperationalLabel(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  if (/^(?:usr|rec|res|wi|wo|qte|sv|visit|aud|ws)_[a-z0-9_-]+$/i.test(text)
      || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(text)) return null;
  return text;
}
