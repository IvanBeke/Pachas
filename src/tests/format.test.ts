import { afterEach, describe, expect, it, vi } from "vitest";
import { dateLabel, fmt, localDateStr, todayStr, type ExpenseItem } from "../app/utils/format";
import { itemsTotals } from "../app/utils/splits";

describe("fmt", () => {
  it("renders a currency amount with two decimals", () => {
    expect(fmt(10.5, "EUR")).toMatch(/10[.,]50/);
  });

  it("marks negatives", () => {
    expect(fmt(-20.26, "EUR")).toContain("-");
  });

  it("puts the euro symbol after the amount in Spanish", () => {
    expect(fmt(0, "EUR", "es")).toMatch(/^0,00\s€$/);
  });

  it("puts the euro symbol before the amount in English", () => {
    expect(fmt(12.34, "EUR", "en")).toBe("€12.34");
  });

  it("falls back to the code for an unknown currency", () => {
    expect(fmt(5, "ZZZ")).toContain("ZZZ");
  });
});

describe("itemsTotals", () => {
  const items: ExpenseItem[] = [
    { name: "Ramen", price: 20, members: ["a", "b"] },
    { name: "Gyoza", price: 6, members: ["b"] },
  ];

  it("splits a shared item evenly between its members", () => {
    const t = itemsTotals(items, ["a", "b"]);
    expect(t.a).toBe(10);
    expect(t.b).toBe(16);
  });

  it("charges an item only to the members assigned to it", () => {
    const t = itemsTotals([{ name: "Sake", price: 10, members: ["a"] }], ["a", "b"]);
    expect(t.a).toBe(10);
    expect(t.b).toBe(0);
  });

  it("ignores members who are not in the group", () => {
    const t = itemsTotals([{ name: "X", price: 10, members: ["a", "ghost"] }], ["a"]);
    expect(t.a).toBe(10);
  });

  it("keeps an item's shares summing to its price despite rounding", () => {
    const t = itemsTotals([{ name: "Odd", price: 10, members: ["a", "b", "c"] }], ["a", "b", "c"]);
    const sum = Object.values(t).reduce((x, y) => x + y, 0);
    expect(sum).toBe(10);
  });

  it("returns zeros for an empty basket", () => {
    expect(itemsTotals([], ["a", "b"])).toEqual({ a: 0, b: 0 });
  });
});

describe("dates in the user's own calendar", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("formats a date as YYYY-MM-DD with zero padding", () => {
    expect(localDateStr(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("is the local day, not the UTC day, around midnight", () => {
    process.env.TZ = "Pacific/Auckland"; // UTC+13 in January
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T20:00:00Z")); // already 1 January there
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(todayStr()).toBe("2027-01-01");

    process.env.TZ = "America/Los_Angeles"; // UTC-8 in January
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z")); // still 31 December there
    expect(todayStr()).toBe("2026-12-31");
  });

  it("labels today and yesterday by the local day", () => {
    process.env.TZ = "Pacific/Auckland";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T20:00:00Z"));
    const label = (key: string) => key;
    expect(dateLabel("2027-01-01", label)).toBe("date.today");
    expect(dateLabel("2026-12-31", label)).toBe("date.yesterday");
  });
});
