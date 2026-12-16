import { describe, expect, it } from "vitest";
import {
  INCOME_COLUMN,
  buildRecap,
  buildSheet,
  mapRecapAmounts,
  mapSheetAmounts,
  columnOf,
  entryTargetOf,
  isMonthKey,
  monthKeyOf,
  type BudgetItem,
} from "../shared/budget";

describe("month keys", () => {
  it("accepts only real YYYY-MM months", () => {
    for (const ok of ["2026-01", "2026-12", "1999-06"]) expect(isMonthKey(ok)).toBe(true);
    for (const bad of ["2026-00", "2026-13", "26-01", "2026-1", "2026-01-01", "", null, 202601]) {
      expect(isMonthKey(bad)).toBe(false);
    }
  });

  it("derives the key from a date", () => {
    expect(monthKeyOf(Temporal.PlainDate.from("2026-01-05"))).toBe("2026-01");
  });
});

const item = (
  column: string,
  cents: number,
  source: BudgetItem["source"] = "expense",
  id = `${column}-${cents}`,
): BudgetItem => ({ source, id, title: id, column, cents, recurring: false });

describe("buildSheet", () => {
  it("puts income first, then every category in order, even when empty", () => {
    const sheet = buildSheet("2026-12", ["3", "1", "2"], []);
    expect(sheet.columns.map((c) => c.key)).toEqual([INCOME_COLUMN, "3", "1", "2"]);
    expect(sheet.balance).toBe(0);
  });

  it("totals columns exactly and balances income against expenses", () => {
    const sheet = buildSheet("2026-12", ["1", "2"], [
      item(INCOME_COLUMN, 40_000, "manual"),
      item(INCOME_COLUMN, 13_376, "manual"),
      item("1", 71_068),
      item("2", 10),
      item("2", 20, "manual"),
    ]);
    const totals = Object.fromEntries(sheet.columns.map((c) => [c.key, c.total]));
    expect(totals).toEqual({ income: 53_376, "1": 71_068, "2": 30 });
    expect(sheet.income).toBe(53_376);
    expect(sheet.expenses).toBe(71_098);
    expect(sheet.balance).toBe(53_376 - 71_098);
  });

  it("keeps the order and source of cells", () => {
    const sheet = buildSheet("2026-12", ["1"], [item("1", 5, "expense", "a"), item("1", 6, "manual", "b")]);
    expect(sheet.columns[1]?.cells.map((c) => [c.id, c.source])).toEqual([
      ["a", "expense"],
      ["b", "manual"],
    ]);
  });

  it("does not lose an amount whose category is not listed", () => {
    const sheet = buildSheet("2026-12", ["1"], [item("9", 700)]);
    expect(sheet.expenses).toBe(700);
  });
});

describe("buildRecap", () => {
  it("makes one row per month, oldest first, with computed totals", () => {
    const rows = buildRecap([
      { month: "2026-11", column: INCOME_COLUMN, cents: 1000 },
      { month: "2026-12", column: "1", cents: 300 },
      { month: "2026-12", column: "1", cents: 200 },
      { month: "2026-12", column: "2", cents: 50 },
      { month: "2026-12", column: INCOME_COLUMN, cents: 900 },
    ]);
    expect(rows.map((r) => r.month)).toEqual(["2026-11", "2026-12"]);
    expect(rows[1]).toMatchObject({
      totals: { "1": 500, "2": 50, income: 900 },
      income: 900,
      expenses: 550,
      balance: 350,
    });
    expect(rows[0]).toMatchObject({ income: 1000, expenses: 0, balance: 1000 });
  });

  it("matches the sheet of the same month", () => {
    const items = [item(INCOME_COLUMN, 12_345, "manual"), item("1", 999), item("2", 1, "manual")];
    const sheet = buildSheet("2026-12", ["1", "2"], items);
    const [row] = buildRecap(items.map((i) => ({ month: "2026-12", column: i.column, cents: i.cents })));
    expect(row).toMatchObject({
      income: sheet.income,
      expenses: sheet.expenses,
      balance: sheet.balance,
    });
  });
});

describe("columns and entries", () => {
  it("maps an entry to its column and back", () => {
    expect(columnOf("income", null)).toBe(INCOME_COLUMN);
    expect(columnOf("expense", 12)).toBe("12");
    expect(columnOf("expense", "12")).toBe("12");
    expect(entryTargetOf(INCOME_COLUMN)).toEqual({ kind: "income" });
    expect(entryTargetOf("12")).toEqual({ kind: "expense", category: "12" });
  });
});

describe("converting amounts", () => {
  const cents = (n: number) => n / 100;

  it("passes every amount of a sheet through the converter and keeps the rest", () => {
    const sheet = buildSheet("2026-12", ["1"], [item(INCOME_COLUMN, 1050, "manual", "a"), item("1", 250, "expense", "b")]);
    const converted = mapSheetAmounts(sheet, cents);
    expect(converted).toMatchObject({ month: "2026-12", income: 10.5, expenses: 2.5, balance: 8 });
    expect(converted.columns.map((c) => [c.key, c.total])).toEqual([[INCOME_COLUMN, 10.5], ["1", 2.5]]);
    expect(converted.columns[1]?.cells).toEqual([{ source: "expense", id: "b", title: "b", amount: 2.5, recurring: false }]);
    // The original is untouched.
    expect(sheet.income).toBe(1050);
  });

  it("does the same for a recap row", () => {
    const [row] = buildRecap([{ month: "2026-12", column: "1", cents: 125 }, { month: "2026-12", column: INCOME_COLUMN, cents: 1000 }]);
    expect(mapRecapAmounts(row!, cents)).toEqual({
      month: "2026-12",
      totals: { "1": 1.25, income: 10 },
      income: 10,
      expenses: 1.25,
      balance: 8.75,
    });
  });
});
