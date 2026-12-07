import { describe, expect, it } from "vitest";
import {
  RECAP_TAB,
  balanceClass,
  budgetTabs,
  monthTabLabel,
  parseBudgetTab,
  unknownCategoryKeys,
  writeErrorKey,
} from "../app/utils/budget";

describe("parseBudgetTab", () => {
  it("accepts the recap and real months", () => {
    expect(parseBudgetTab("recap", "2026-12")).toBe(RECAP_TAB);
    expect(parseBudgetTab("2026-03", "2026-12")).toBe("2026-03");
  });

  it("falls back to the current month", () => {
    for (const value of [undefined, null, "", "2026-13", "Recap", ["2026-03"], 5]) {
      expect(parseBudgetTab(value, "2026-12")).toBe("2026-12");
    }
  });
});

describe("budgetTabs", () => {
  it("lists the recap first, then months newest first, including the current one", () => {
    expect(budgetTabs(["2026-11", "2026-09"], "2026-12")).toEqual([
      "recap",
      "2026-12",
      "2026-11",
      "2026-09",
    ]);
  });

  it("does not repeat the current month", () => {
    expect(budgetTabs(["2026-12", "2026-11"], "2026-12")).toEqual(["recap", "2026-12", "2026-11"]);
  });
});

describe("month labels", () => {
  it("names months in the given locale", () => {
    expect(monthTabLabel("2026-12", "es")).toBe("Diciembre 2026");
    expect(monthTabLabel("2026-01", "en")).toBe("January 2026");
  });
});

describe("balanceClass", () => {
  it("colours positive and negative balances, and leaves zero alone", () => {
    expect(balanceClass(0.01)).toBe("pos");
    expect(balanceClass(-0.01)).toBe("neg");
    expect(balanceClass(0)).toBeUndefined();
  });
});

describe("writeErrorKey", () => {
  it("names the problem from the status the server answered with", () => {
    expect(writeErrorKey({ statusCode: 404 })).toBe("budget.entryGone");
    expect(writeErrorKey({ status: 403 })).toBe("budget.notAllowed");
    expect(writeErrorKey({ response: { status: 404 } })).toBe("budget.entryGone");
  });

  it("falls back to a general message", () => {
    for (const error of [{ statusCode: 400 }, { statusCode: 500 }, new Error("x"), null, undefined, "boom"]) {
      expect(writeErrorKey(error)).toBe("budget.couldntSave");
    }
  });
});

describe("unknownCategoryKeys", () => {
  const known = [{ id: 1 }, { id: 2 }];

  it("lists the category columns the list doesn't know, once each", () => {
    expect(unknownCategoryKeys(["income", "1", "9", "9", "2", "7"], known)).toEqual(["9", "7"]);
  });

  it("is empty when every column is known", () => {
    expect(unknownCategoryKeys(["income", "1", "2"], known)).toEqual([]);
    expect(unknownCategoryKeys([], [])).toEqual([]);
  });
});
