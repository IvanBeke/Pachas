import { INCOME_COLUMN, isMonthKey } from "../../shared/budget";

/** Id of the read-only summary tab; every other budget tab is a `YYYY-MM` month. */
export const RECAP_TAB = "recap";

/**
 * The tab named by a `?tab=` value: the recap or a real month. Anything else
 * (missing, malformed, repeated) is the current month, the default tab.
 */
export function parseBudgetTab(value: unknown, current: string): string {
  if (value === RECAP_TAB) return RECAP_TAB;
  return isMonthKey(value) ? value : current;
}

/** Recap first, then the months with data and the current one, newest first. */
export function budgetTabs(months: readonly string[], current: string): string[] {
  const all = [...new Set([...months, current])].sort((a, b) => b.localeCompare(a));
  return [RECAP_TAB, ...all];
}

function monthParts(month: string) {
  const [year = 0, mon = 1] = month.split("-").map(Number);
  return new Date(Date.UTC(year, mon - 1, 1));
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

function monthName(month: string, locale: string | undefined): string {
  return capitalize(
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(monthParts(month)),
  );
}

/** "Diciembre 2026", as on the sheet tabs. */
export function monthTabLabel(month: string, locale: string | undefined): string {
  return `${monthName(month, locale)} ${month.slice(0, 4)}`;
}

/** The class that colours a balance (the app's `pos` and `neg`), none for zero. */
export function balanceClass(balance: number): "pos" | "neg" | undefined {
  if (balance > 0) return "pos";
  return balance < 0 ? "neg" : undefined;
}

/** The translation key for a failed write, from the status the server answered with. */
export function writeErrorKey(error: unknown): string {
  const e = error as { statusCode?: number; status?: number; response?: { status?: number } } | null;
  const status = e?.statusCode ?? e?.status ?? e?.response?.status;
  if (status === 404) return "budget.entryGone";
  if (status === 403) return "budget.notAllowed";
  return "budget.couldntSave";
}

/** The category columns of a sheet or recap that the loaded category list doesn't know. */
export function unknownCategoryKeys(keys: Iterable<string>, categories: readonly { id: number }[]): string[] {
  const known = new Set(categories.map((category) => String(category.id)));
  return [...new Set(keys)].filter((key) => key !== INCOME_COLUMN && !known.has(key));
}
