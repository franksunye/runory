/**
 * Money presentation helpers for Cloud UI.
 *
 * Domain / API amounts stay in minor units + currency (payment architecture).
 * These helpers only convert for human-facing inputs and Intl display.
 */

export function minorToMajor(amountMinor: number): number {
  if (!Number.isFinite(amountMinor)) return 0;
  return Number((amountMinor / 100).toFixed(2));
}

export function majorToMinor(amountMajor: number): number {
  if (!Number.isFinite(amountMajor)) return 0;
  return Math.round(amountMajor * 100);
}

export function formatMinorAmount(
  amountMinor: number,
  currency: string,
  locale?: string,
): string {
  const code = (currency || "USD").toUpperCase();
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
    }).format(minorToMajor(amountMinor));
  } catch {
    return `${minorToMajor(amountMinor).toFixed(2)} ${code}`;
  }
}

/** Prefer business identity fields over a generic object-type label. */
export function recordDisplayName(
  record: Record<string, unknown>,
  fallback: string,
): string {
  const candidates = [
    record.title,
    record.name,
    record.quote_number,
    record.work_order_number,
    record.invoice_number,
    record.number,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return fallback;
}

// These official financial contracts store integer minor units. Quote totals,
// quantities and custom number fields remain ordinary major-unit numbers.
const MINOR_MONEY_FIELDS: Record<string, readonly string[]> = {
  invoice: ["total_minor", "amount_paid_minor", "balance_due_minor"],
  invoice_line: ["unit_price_minor", "line_total_minor"],
  invoice_payment_allocation: ["amount_minor", "refunded_amount_minor"],
  payment_request: ["amount_due_minor", "amount_paid_minor"],
  payment: ["amount_minor", "refunded_amount_minor"],
  refund: ["amount_minor"],
};

interface MoneyField { objectKey: string; fieldKey: string; ownership: string }

export function isMinorMoneyColumn(objectKey: string, fieldKey: string): boolean {
  return MINOR_MONEY_FIELDS[objectKey]?.includes(fieldKey) ?? false;
}

export function isMinorMoneyField(field: MoneyField): boolean {
  return field.ownership === "module_owned" && isMinorMoneyColumn(field.objectKey, field.fieldKey);
}

/** Undefined means ordinary numeric formatting; null means an empty amount. */
export function formatMoneyField(field: MoneyField, value: unknown, currency: string | undefined, locale: string): string | null | undefined {
  if (!isMinorMoneyField(field)) return undefined;
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) return String(value);
  const language = locale === "zh" ? "zh-CN" : "en-US";
  // A line may inherit currency from its parent invoice. Without that context,
  // still show major units but do not invent a currency.
  if (!currency || !/^[a-z]{3}$/i.test(currency)) {
    return new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minorToMajor(amount));
  }
  return formatMinorAmount(amount, currency, language);
}

export function moneyFieldLabel(field: MoneyField, label: string): string {
  return isMinorMoneyField(field) ? label.replace(/\s*\(Minor Units\)/i, "") : label;
}

// Quote fields are server-calculated major units. Never apply invoice scaling,
// silently substitute a currency or turn an absent total into zero.
export function quoteCurrency(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  if (typeof Intl.supportedValuesOf === "function" && !Intl.supportedValuesOf("currency").includes(code)) return null;
  return code;
}

export function formatQuoteAmount(amount: unknown, currency: unknown, locale = "en-US"): string {
  const code = quoteCurrency(currency);
  if (!code || (typeof amount !== "number" &&
    !(typeof amount === "string" && /^-?\d+(?:\.\d+)?$/.test(amount.trim())))) return "—";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  const money = new Intl.NumberFormat(locale, {style: "currency", currency: code});
  // Preserve a stored fractional amount even for normally zero-decimal currencies.
  if (money.resolvedOptions().maximumFractionDigits === 0 && !Number.isInteger(n)) {
    return new Intl.NumberFormat(locale, {style:"currency", currency:code, maximumFractionDigits:2}).format(n);
  }
  return money.format(n);
}
