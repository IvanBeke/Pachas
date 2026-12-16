import { describe, expect, it } from "vitest";
import { dateLabel, fmt, type ExpenseItem } from "../app/utils/format";
import { parseIsoDate, plainDateIn, todayLocal } from "../shared/dates";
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
  const instant = (iso: string) => Temporal.Instant.from(iso);

  it("formats a date as YYYY-MM-DD with zero padding", () => {
    expect(todayLocal(instant("2026-01-05T22:59:00Z"), "Europe/Madrid")).toBe("2026-01-05");
  });

  it("is the local day, not the UTC day, around midnight", () => {
    const now = instant("2026-12-31T20:00:00Z");
    expect(plainDateIn("UTC", now).toString()).toBe("2026-12-31");
    expect(todayLocal(now, "Pacific/Auckland")).toBe("2027-01-01"); // UTC+13
    expect(todayLocal(instant("2027-01-01T03:00:00Z"), "America/Los_Angeles")).toBe("2026-12-31"); // UTC-8
  });

  it("labels today and yesterday by the local day", () => {
    const now = instant("2026-12-31T20:00:00Z");
    const label = (key: string) => key;
    expect(dateLabel("2027-01-01", label, now, "Pacific/Auckland")).toBe("date.today");
    expect(dateLabel("2026-12-31", label, now, "Pacific/Auckland")).toBe("date.yesterday");
  });

  it("rolls yesterday back across a year and a leap day", () => {
    const label = (key: string) => key;
    expect(dateLabel("2026-12-31", label, instant("2027-01-01T12:00:00Z"), "UTC")).toBe("date.yesterday");
    expect(dateLabel("2028-02-29", label, instant("2028-03-01T12:00:00Z"), "UTC")).toBe("date.yesterday");
  });

  it("accepts only real calendar dates in canonical form", () => {
    expect(parseIsoDate("2028-02-29")?.toString()).toBe("2028-02-29");
    for (const bad of ["2026-02-30", "2026-13-01", "2026-1-01", "2026-01-05T10:00", "", "nope"]) {
      expect(parseIsoDate(bad)).toBeNull();
    }
  });
});
