import { describe, expect, it } from "vitest";
import {
  formatMinorAmount,
  formatMoneyField,
  moneyFieldLabel,
  majorToMinor,
  minorToMajor,
  recordDisplayName,
} from "./money";

describe("money helpers", () => {
  it("converts major and minor units without float drift on cents", () => {
    expect(majorToMinor(300)).toBe(30_000);
    expect(majorToMinor(12.5)).toBe(1_250);
    expect(minorToMajor(30_000)).toBe(300);
    expect(minorToMajor(1_250)).toBe(12.5);
  });

  it("formats minor amounts with Intl currency", () => {
    expect(formatMinorAmount(30_000, "USD", "en-US")).toContain("300");
  });

  it("prefers business identity fields over fallback", () => {
    expect(recordDisplayName({ title: "HVAC repair" }, "Work Order")).toBe("HVAC repair");
    expect(recordDisplayName({ quote_number: "Q-1" }, "Quote")).toBe("Q-1");
    expect(recordDisplayName({}, "Invoice")).toBe("Invoice");
  });
});

describe("governed money fields", () => {
  const invoiceTotal = { objectKey: "invoice", fieldKey: "total_minor", ownership: "module_owned" };

  it("shows stored cents as human currency on invoice and payment fields", () => {
    expect(formatMoneyField(invoiceTotal, 72_000, "USD", "en")).toBe("$720.00");
    expect(formatMoneyField({ ...invoiceTotal, fieldKey: "balance_due_minor" }, 48_500, "USD", "en")).toBe("$485.00");
    expect(formatMoneyField({ ...invoiceTotal, fieldKey: "amount_paid_minor" }, 0, "USD", "en")).toBe("$0.00");
    expect(formatMoneyField({ ...invoiceTotal, objectKey: "invoice_line", fieldKey: "unit_price_minor" }, 12_500, "USD", "en")).toBe("$125.00");
    expect(formatMoneyField({ ...invoiceTotal, objectKey: "payment", fieldKey: "amount_minor" }, 12_500, "GBP", "en")).toBe("£125.00");
    expect(moneyFieldLabel(invoiceTotal, "Total (Minor Units)")).toBe("Total");
  });

  it("does not invent currency or rescale quotes, quantities and custom numbers", () => {
    expect(formatMoneyField(invoiceTotal, 72_000, undefined, "en")).toBe("720.00");
    expect(formatMoneyField({ ...invoiceTotal, objectKey: "quote", fieldKey: "grand_total" }, 430, "USD", "en")).toBeUndefined();
    expect(formatMoneyField({ ...invoiceTotal, objectKey: "invoice_line", fieldKey: "quantity" }, 2, "USD", "en")).toBeUndefined();
    expect(formatMoneyField({ ...invoiceTotal, ownership: "workspace_extension" }, 72_000, "USD", "en")).toBeUndefined();
    expect(formatMoneyField(invoiceTotal, null, "USD", "en")).toBeNull();
    expect(formatMoneyField(invoiceTotal, "invalid", "USD", "en")).toBe("invalid");
  });
});
