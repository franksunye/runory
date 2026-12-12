import { describe, expect, it } from "vitest";
import { formatOperationalDate, isOpenWork, readableOperationalLabel } from "./operational-display";

describe("operational display", () => {
  it("uses the selected UI language instead of the browser locale", () => {
    expect(formatOperationalDate("2026-12-12T12:30:00", "en")).toMatch(/Dec\s+12/);
    expect(formatOperationalDate("2026-12-12T12:30:00", "zh")).toMatch(/12月12日/);
  });
  it("does not print Invalid Date for missing or invalid dates", () => {
    expect(formatOperationalDate(null, "en")).toBe("—");
    expect(formatOperationalDate("invalid", "en")).toBe("—");
  });
  it("excludes cancelled and completed work from pending actions", () => {
    expect(isOpenWork("ready")).toBe(true);
    expect(isOpenWork("active")).toBe(true);
    expect(isOpenWork("completed")).toBe(false);
    expect(isOpenWork("cancelled")).toBe(false);
  });
  it("retains human names and business numbers without formatting internal IDs as people", () => {
    expect(readableOperationalLabel("Alex Morgan")).toBe("Alex Morgan");
    expect(readableOperationalLabel("WO-ACME-115")).toBe("WO-ACME-115");
    expect(readableOperationalLabel("usr_demo_abc123")).toBeNull();
    expect(readableOperationalLabel("rec_12345678-abcd-1234-abcd-123456789abc")).toBeNull();
    expect(readableOperationalLabel("  ")).toBeNull();
  });
});
