/**
 * Budget sheets: one sheet per month, one column per category plus an
 * "income" column, and a recap with one row per month. The builders work in
 * integer cents so totals are exact; the server converts them to decimal units at
 * the API boundary (`server/utils/budget.ts`). The browser only displays what
 * the server computed.
 */

/** Key of the income column; every other column key is a category id. */
export const INCOME_COLUMN = "income";

type BudgetSource = "expense" | "manual";

/** One line of a sheet before grouping: a split expense or a manual entry. */
export interface BudgetItem {
  source: BudgetSource;
  id: string;
  title: string;
  /** `INCOME_COLUMN` or a category id. */
  column: string;
  cents: number;
  /** Belongs to a recurring rule. */
  recurring: boolean;
}

/*
 * The sheet and recap types are the same whatever the unit of their amounts:
 * the builders return integer cents, and `mapSheetAmounts`/`mapRecapAmounts`
 * convert them to the decimal units the API speaks.
 */

interface BudgetCell {
  source: BudgetSource;
  id: string;
  title: string;
  amount: number;
  recurring: boolean;
}

interface BudgetColumn {
  key: string;
  cells: BudgetCell[];
  total: number;
}

export interface BudgetSheet {
  month: string;
  columns: BudgetColumn[];
  income: number;
  expenses: number;
  balance: number;
}

export interface BudgetRecapRow {
  month: string;
  /** Total per column key; missing keys are zero. */
  totals: Record<string, number>;
  income: number;
  expenses: number;
  balance: number;
}

export type BudgetKind = "income" | "expense";

/** A manual income or expense that repeats every month, as the API returns it. */
export interface BudgetRule {
  id: string;
  kind: BudgetKind;
  /** Category id; null for an income. */
  category: string | null;
  title: string;
  amount: number;
  /** The month of the entry it was made from (`YYYY-MM`). */
  startMonth: string;
}

/** The column an entry belongs to: the income column, or its category id. */
export function columnOf(kind: BudgetKind, category: number | string | null): string {
  return kind === "income" ? INCOME_COLUMN : String(category);
}

/** The inverse of `columnOf`: what a new entry in a column is. */
export function entryTargetOf(column: string): { kind: BudgetKind; category?: string } {
  return column === INCOME_COLUMN ? { kind: "income" } : { kind: "expense", category: column };
}

/** One change to manual entries; a batch is applied all together or not at all. */
export type BudgetBatchOp =
  | {
      op: "create";
      kind: BudgetKind;
      /** Category id; omitted for income. */
      category?: string;
      month: string;
      amount: number;
      title?: string;
      /** Also make it repeat every month, from this month on. */
      recurring?: boolean;
    }
  /**
   * A title left out keeps the entry's title. `recurring` makes the entry repeat
   * every month from its month on (one that already does is left as it is).
   */
  | { op: "update"; id: string; amount: number; title?: string; recurring?: boolean }
  | { op: "delete"; id: string };

/** The most changes one batch may carry. */
export const MAX_BATCH_OPS = 100;

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** `YYYY-MM` of a calendar date or month. */
export function monthKeyOf(date: Temporal.PlainDate | Temporal.PlainYearMonth): string {
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}`;
}

function columnFor(columns: Map<string, BudgetColumn>, key: string): BudgetColumn {
  let column = columns.get(key);
  if (!column) {
    column = { key, cells: [], total: 0 };
    columns.set(key, column);
  }
  return column;
}

/**
 * Groups items into columns: income first, then the categories in the given
 * order. Cells keep the order of `items`. Balance is income minus expenses.
 * Amounts are in cents.
 */
export function buildSheet(
  month: string,
  categoryIds: readonly string[],
  items: readonly BudgetItem[],
): BudgetSheet {
  const columns = new Map<string, BudgetColumn>();
  for (const key of [INCOME_COLUMN, ...categoryIds]) columnFor(columns, key);
  for (const item of items) {
    const column = columnFor(columns, item.column);
    column.cells.push({
      source: item.source,
      id: item.id,
      title: item.title,
      amount: item.cents,
      recurring: item.recurring,
    });
    column.total += item.cents;
  }
  const list = [...columns.values()];
  const income = columns.get(INCOME_COLUMN)?.total ?? 0;
  const expenses = list
    .filter((column) => column.key !== INCOME_COLUMN)
    .reduce((sum, column) => sum + column.total, 0);
  return { month, columns: list, income, expenses, balance: income - expenses };
}

/** Per-month, per-column totals, as aggregated by the database. */
export interface BudgetTotal {
  month: string;
  column: string;
  cents: number;
}

/** One row per month, oldest first. Amounts are in cents. */
export function buildRecap(totals: readonly BudgetTotal[]): BudgetRecapRow[] {
  const rows = new Map<string, BudgetRecapRow>();
  for (const { month, column, cents } of totals) {
    let row = rows.get(month);
    if (!row) {
      row = { month, totals: {}, income: 0, expenses: 0, balance: 0 };
      rows.set(month, row);
    }
    row.totals[column] = (row.totals[column] ?? 0) + cents;
    if (column === INCOME_COLUMN) row.income += cents;
    else row.expenses += cents;
  }
  for (const row of rows.values()) row.balance = row.income - row.expenses;
  return [...rows.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** The sheet with every amount passed through `convert` (cents to decimal units). */
export function mapSheetAmounts(sheet: BudgetSheet, convert: (amount: number) => number): BudgetSheet {
  return {
    month: sheet.month,
    columns: sheet.columns.map((column) => ({
      key: column.key,
      total: convert(column.total),
      cells: column.cells.map((cell) => ({ ...cell, amount: convert(cell.amount) })),
    })),
    income: convert(sheet.income),
    expenses: convert(sheet.expenses),
    balance: convert(sheet.balance),
  };
}

export function mapRecapAmounts(row: BudgetRecapRow, convert: (amount: number) => number): BudgetRecapRow {
  return {
    month: row.month,
    totals: Object.fromEntries(Object.entries(row.totals).map(([key, amount]) => [key, convert(amount)])),
    income: convert(row.income),
    expenses: convert(row.expenses),
    balance: convert(row.balance),
  };
}
