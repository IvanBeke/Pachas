import { describe, expect, it } from "vitest";
import { parseAmount } from "../app/utils/budget-amount";

describe("parseAmount", () => {
  it("reads what is typed, spaces included", () => {
    expect(parseAmount("133,76", "es")).toBe(133.76);
    expect(parseAmount(" 5.49 ", "en")).toBe(5.49);
    expect(parseAmount("1.234,56", "es")).toBe(1234.56);
  });

  it("reads plain numbers and the app locale's decimal separator", () => {
    expect(parseAmount("30,5", "es")).toBe(30.5);
    expect(parseAmount("30.5", "en")).toBe(30.5);
    expect(parseAmount("42", "es")).toBe(42);
  });

  it("reads formatted currency from Excel in either locale", () => {
    expect(parseAmount("1.234,56 €", "es")).toBe(1234.56);
    expect(parseAmount("€1,234.56", "en")).toBe(1234.56);
    expect(parseAmount("710,68\u00a0€", "es")).toBe(710.68);
    expect(parseAmount("EUR 12.50", "en")).toBe(12.5);
    expect(parseAmount("1.234.567,89", "es")).toBe(1234567.89);
  });

  it("uses the locale to tell thousands from decimals", () => {
    expect(parseAmount("1.234", "es")).toBe(1234);
    expect(parseAmount("1,234", "en")).toBe(1234);
    expect(parseAmount("1.5", "es")).toBe(1.5);
    expect(parseAmount("1,5", "en")).toBe(1.5);
    expect(parseAmount("0.123", "es")).toBe(0.123);
  });

  it("rejects what is not a positive amount", () => {
    for (const text of ["", "  ", "-", "-5", "0", "0,00", "abc", "12abc", "1,2,3", "(5)", "5%", "1e3", "1.2.3,4,5"]) {
      expect(parseAmount(text, "es")).toBeNull();
    }
  });
});

