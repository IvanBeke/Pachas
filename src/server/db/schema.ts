/**
 * Money columns (`amount`, `amount_base`, and the values inside
 * `recurring_expenses.splits`) hold integer cents.
 * `server/utils/groups.ts` converts to and from decimal units at the boundary;
 * nothing else reads them.
 */
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { GroupRole } from "../../shared/group-roles";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    username: text("username").notNull().unique(),
    name: text("name").notNull(),
    locale: text("locale").notNull().default("es"),
    theme: text("theme").notNull().default("auto"),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("user"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("idx_users_username_lower").on(sql`lower(${t.username})`)],
);

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  icon: text("icon").notNull(),
  position: integer("position").notNull().default(0),
  createdBy: text("created_by").references(() => users.id),
});

export const categoryTranslations = sqliteTable(
  "category_translations",
  {
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    title: text("title").notNull(),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.locale] })],
);

/**
 * Admin-managed links from an expense title to a category. Only the normalised
 * title is stored (see `normalizeText` in `shared/text.ts`: lower-case, no
 * accents, single spaces), because that is the only form titles are compared
 * in: "Mercadoná " and "mercadona" are the same link.
 */
export const categoryTitleLinks = sqliteTable(
  "category_title_links",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    normalizedTitle: text("normalized_title").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("idx_category_title_links_title").on(t.normalizedTitle),
    index("idx_category_title_links_category").on(t.categoryId),
  ],
);

export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  emoji: text("emoji"),
  baseCurrency: text("base_currency").notNull(),
  simplifyTransfers: integer("simplify_transfers", { mode: "boolean" }).notNull().default(true),
  createdBy: text("created_by").references(() => users.id),
  createdAt: integer("created_at").notNull(),
  /** Bumped by every write that touches the group; drives the summary ETag. */
  version: integer("version").notNull().default(0),
  /**
   * Ring position (members sorted by id) whose turn it is to get the next
   * leftover cent of an uneven split. Moved only inside write transactions.
   */
  roundingCursor: integer("rounding_cursor").notNull().default(0),
});

export const groupMembers = sqliteTable(
  "group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", {
      enum: [GroupRole.Creator, GroupRole.Admin, GroupRole.Member],
    })
      .notNull()
      .default(GroupRole.Member),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index("idx_group_members_user").on(t.userId),
    uniqueIndex("idx_group_members_creator")
      .on(t.groupId)
      .where(sql.raw(`"role" = 'creator'`)),
  ],
);

export const expenses = sqliteTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    description: text("description").notNull(),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull(),
    exchangeRate: real("exchange_rate")
      .notNull()
      .default(1),
    amountBase: integer("amount_base").notNull(),
    paidBy: text("paid_by")
      .notNull()
      .references(() => users.id),
    category: integer("category")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    date: text("date").notNull(),
    splitType: text("split_type").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at").notNull(),
    /** Set on expenses generated from a recurring template. */
    recurringId: text("recurring_id").references(() => recurringExpenses.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    index("idx_expenses_group_date").on(t.groupId, t.date, t.createdAt),
    index("idx_expenses_category").on(t.category),
    index("idx_expenses_paid_by").on(t.paidBy),
    index("idx_expenses_created_by").on(t.createdBy),
    uniqueIndex("idx_expenses_recurring_date")
      .on(t.recurringId, t.date)
      .where(sql.raw(`"recurring_id" IS NOT NULL`)),
  ],
);

export const expenseSplits = sqliteTable(
  "expense_splits",
  {
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.expenseId, t.userId] }),
    index("idx_expense_splits_user").on(t.userId),
  ],
);

export const settlements = sqliteTable(
  "settlements",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    fromUser: text("from_user")
      .notNull()
      .references(() => users.id),
    toUser: text("to_user")
      .notNull()
      .references(() => users.id),
    amount: integer("amount").notNull(),
    note: text("note"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_settlements_group_created").on(t.groupId, t.createdAt),
    index("idx_settlements_from").on(t.fromUser),
    index("idx_settlements_to").on(t.toUser),
    index("idx_settlements_created_by").on(t.createdBy),
  ],
);

export const settlementAllocations = sqliteTable(
  "settlement_allocations",
  {
    settlementId: text("settlement_id")
      .notNull()
      .references(() => settlements.id, { onDelete: "cascade" }),
    debtorId: text("debtor_id")
      .notNull()
      .references(() => users.id),
    creditorId: text("creditor_id")
      .notNull()
      .references(() => users.id),
    amount: integer("amount").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.settlementId, t.debtorId, t.creditorId] }),
    index("idx_settlement_allocations_pair").on(t.debtorId, t.creditorId),
    index("idx_settlement_allocations_creditor").on(t.creditorId),
  ],
);

export const recurringExpenses = sqliteTable(
  "recurring_expenses",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    description: text("description").notNull(),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull(),
    exchangeRate: real("exchange_rate")
      .notNull()
      .default(1),
    amountBase: integer("amount_base").notNull(),
    paidBy: text("paid_by")
      .notNull()
      .references(() => users.id),
    category: integer("category")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    splitType: text("split_type").notNull(),
    splits: text("splits", { mode: "json" }).$type<Record<string, number>>().notNull(),
    /**
     * The split selection (who takes part and their typed values) that
     * produced `splits`, so each occurrence can be recomputed and rotate the
     * leftover cent. Null on templates saved before this existed: they keep
     * copying `splits`.
     */
    splitInput: text("split_input", { mode: "json" }).$type<{
      participants: string[];
      values: Record<string, number>;
    }>(),
    recurrence: text("recurrence").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    /**
     * Every occurrence on or before this date has been generated (or
     * deliberately skipped). `null` means nothing has been generated yet.
     */
    generatedThrough: text("generated_through"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_recurring_expenses_group_created").on(t.groupId, t.createdAt),
    index("idx_recurring_expenses_paid_by").on(t.paidBy),
    index("idx_recurring_expenses_created_by").on(t.createdBy),
    index("idx_recurring_expenses_category").on(t.category),
  ],
);

/**
 * A manual income or expense that repeats every month. Each month it owes, the
 * generator (`server/utils/budget-rules.ts`) adds an ordinary `budget_entries`
 * row linked by `rule_id`, so editing a rule only changes the entries created
 * after it, and editing one of those entries never changes the rule.
 * `generated_through` is the last month handled; `start_month` is the month of
 * the entry it was made from.
 */
export const budgetRules = sqliteTable(
  "budget_rules",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["income", "expense"] }).notNull(),
    /** Null for income, required for an expense. */
    category: integer("category").references(() => categories.id, { onDelete: "restrict" }),
    title: text("title").notNull().default(""),
    amount: integer("amount").notNull(),
    startMonth: text("start_month").notNull(),
    generatedThrough: text("generated_through").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_budget_rules_group").on(t.groupId),
    index("idx_budget_rules_category").on(t.category),
    index("idx_budget_rules_created_by").on(t.createdBy),
    index("idx_budget_rules_generated_through").on(t.generatedThrough),
  ],
);

/**
 * Manual incomes and extra expenses shown on the group's budget sheets. They
 * are independent from split expenses: they never touch balances. `amount` is
 * integer cents in the group's base currency; `month` is `YYYY-MM`.
 */
export const budgetEntries = sqliteTable(
  "budget_entries",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["income", "expense"] }).notNull(),
    /** Null for income, required for an expense. */
    category: integer("category").references(() => categories.id, { onDelete: "restrict" }),
    month: text("month").notNull(),
    title: text("title").notNull().default(""),
    amount: integer("amount").notNull(),
    /** Set on entries generated from (or turned into) a recurring rule. */
    ruleId: text("rule_id").references(() => budgetRules.id, { onDelete: "set null" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_budget_entries_group_month").on(t.groupId, t.month),
    index("idx_budget_entries_category").on(t.category),
    index("idx_budget_entries_created_by").on(t.createdBy),
    uniqueIndex("idx_budget_entries_rule_month")
      .on(t.ruleId, t.month)
      .where(sql.raw(`"rule_id" IS NOT NULL`)),
  ],
);

export const appSessions = sqliteTable(
  "app_sessions",
  {
    token: text("token").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    index("idx_app_sessions_user").on(t.userId),
    index("idx_app_sessions_expires").on(t.expiresAt),
  ],
);
