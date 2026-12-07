import { shallowRef } from "vue";
import { round2 } from "../../shared/money";

export const CURRENCIES = [
  "EUR", "USD", "GBP", "JPY", "CHF", "SEK", "NOK", "DKK", "PLN",
  "CZK", "AUD", "CAD", "INR", "CNY", "MXN", "BRL", "NZD", "SGD", "ZAR",
];

/** Active app locale; kept in sync by `plugins/format-locale.ts`. Reactive so templates re-render on change. */
export const formatLocale = shallowRef<string | undefined>(undefined);

/** Amounts always show two decimals, formatted for the app locale (12,34 € / €12.34). */
export function fmt(amount: number, currency: string, locale = formatLocale.value): string {
  const n = round2(amount);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

/** `YYYY-MM-DD` of a moment in the browser's own calendar (not UTC), so "today" is the user's today. */
export function localDateStr(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function todayStr(): string {
  return localDateStr();
}

type TranslateFn = (key: string, ...args: unknown[]) => string;

export function timeAgo(ts: number, t?: TranslateFn): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return t ? t("time.justNow") : "ahora mismo";
  const m = Math.floor(s / 60);
  if (m < 60) return t ? t("time.minutesAgo", m) : `hace ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return t ? t("time.hoursAgo", h) : `hace ${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return t ? t("time.daysAgo", d) : `hace ${d}d`;
  return new Date(ts).toLocaleDateString();
}

export function dateLabel(iso: string, t?: TranslateFn): string {
  const today = todayStr();
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const y = localDateStr(yesterdayDate);
  if (iso === today) return t ? t("date.today") : "Hoy";
  if (iso === y) return t ? t("date.yesterday") : "Ayer";
  const dt = new Date(iso + "T00:00:00");
  return dt.toLocaleDateString();
}

export interface Expense {
  id: string;
  groupId: string;
  title: string;
  description: string;
  amount: number;
  currency: string;
  exchangeRate: number;
  amountBase: number;
  paidBy: string;
  category: string;
  date: string;
  splitType: string;
  createdBy: string;
  createdAt: number;
  /** Set when the expense was generated from a recurring template. */
  recurringId?: string | null;
  splits: Record<string, number>;
}

export interface ExpenseItem {
  name: string;
  price: number;
  members: string[];
}

export interface ItemsData {
  items: ExpenseItem[];
}

export function parseItems(description: string): ItemsData | null {
  if (!description || description[0] !== "{") return null;
  try {
    const parsed = JSON.parse(description) as {
      items?: { name?: unknown; price?: unknown; members?: unknown }[];
    };
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const items: ExpenseItem[] = parsed.items.map((it) => ({
      name: typeof it.name === "string" ? it.name : "",
      price: typeof it.price === "number" ? it.price : NaN,
      members: Array.isArray(it.members)
        ? it.members.filter((m): m is string => typeof m === "string")
        : [],
    }));
    return { items };
  } catch {
    return null;
  }
}


export interface Settlement {
  id: string;
  groupId: string;
  from: string;
  to: string;
  amount: number;
  note?: string;
  createdBy: string;
  createdAt: number;
}

export interface RecurringExpense {
  id: string;
  groupId: string;
  title: string;
  description: string;
  amount: number;
  currency: string;
  exchangeRate: number;
  amountBase: number;
  paidBy: string;
  category: string;
  splitType: string;
  splits: Record<string, number>;
  recurrence: "week" | "month" | "year";
  startDate: string;
  endDate: string | null;
  createdBy: string;
  createdAt: number;
}

export interface Profile {
  id: string;
  name: string;
  username: string;
  locale: "es" | "en";
  color: string;
  /** Only present on the signed-in user's own profile. */
  theme?: import("../../shared/theme").Theme;
  /** Only present on the signed-in user's own profile. */
  role?: "admin" | "user";
}

/** What other users' profiles carry: enough to show a name and an avatar. */
export type MemberProfile = Pick<Profile, "name" | "username" | "color">;

export interface Category {
  id: number;
  title: string;
  icon: string;
  translations?: Record<string, string>;
}

export function translatedTitle(
  category: { title: string; translations?: Record<string, string> },
  locale: string,
): string {
  return category.translations?.[locale] || category.title;
}

export interface Group {
  id: string;
  name: string;
  emoji: string;
  baseCurrency: string;
  simplifyTransfers: boolean;
  memberIds: string[];
  members: (MemberProfile & {
    userId: string;
    role: import("../../shared/group-roles").GroupRole;
  })[];
  createdBy: string;
  createdAt: number;
  /** Increments on every change to the group's data. */
  version?: number;
  /** Whose turn it is to get the next leftover cent (see `roundingRing`). */
  roundingCursor?: number;
}
