import { randomUUID } from "node:crypto";
import { and, asc, eq, lt } from "drizzle-orm";
import { runtimeDb as db } from "./client";
import { budgetEntries, budgetRules } from "../db/schema";
import { authorizeWrite } from "./groups";
import { lockGroup, writeTransaction, type DbTransaction } from "./sqlite-writes";
import { dueOccurrences } from "./recurring-schedule";
import type { BudgetRulePatch } from "./budget-input";
import type { BudgetKind, BudgetRule } from "../../shared/budget";
import { nowMs, todayLocal } from "../../shared/dates";
import { fromCents } from "../../shared/money";

/**
 * Recurring manual entries. A rule owes one entry per month, from the month it
 * was made in until the current one. Generated entries are ordinary rows, so a
 * rule only ever affects the months after it was last generated, and editing a
 * generated entry never reaches the rule. Months are calendar months in the server's time zone,
 * like the group's recurring expenses.
 */

type RuleRow = typeof budgetRules.$inferSelect;

/** The current calendar month in the server's time zone (`TZ`), like the group's recurring expenses. */
const currentMonth = (now?: Temporal.Instant) => todayLocal(now).slice(0, 7);

/** Rows inserted per statement, to stay clear of SQLite's variable limit. */
const INSERT_BATCH = 200;

/** The months a rule owes: after `generatedThrough`, up to and including `current`. */
function dueMonths(rule: Pick<RuleRow, "startMonth" | "generatedThrough">, current: string): string[] {
  return dueOccurrences(
    {
      startDate: `${rule.startMonth}-01`,
      endDate: null,
      recurrence: "month",
      generatedThrough: `${rule.generatedThrough}-01`,
    },
    `${current}-01`,
    Number.POSITIVE_INFINITY,
  ).map((date) => date.slice(0, 7));
}

/** Adds the entries a rule owes up to `current`, and moves its `generated_through`. Returns how many it added. */
async function generateDue(tx: DbTransaction, rule: RuleRow, current: string): Promise<number> {
  const months = dueMonths(rule, current);
  if (!months.length) return 0;
  const createdAt = nowMs();
  let created = 0;
  for (let i = 0; i < months.length; i += INSERT_BATCH) {
    const inserted = await tx
      .insert(budgetEntries)
      .values(
        months.slice(i, i + INSERT_BATCH).map((month) => ({
          id: randomUUID(),
          groupId: rule.groupId,
          kind: rule.kind,
          category: rule.category,
          month,
          title: rule.title,
          amount: rule.amount,
          ruleId: rule.id,
          createdBy: rule.createdBy,
          createdAt,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: budgetEntries.id });
    created += inserted.length;
  }
  await tx
    .update(budgetRules)
    .set({ generatedThrough: months[months.length - 1]! })
    .where(eq(budgetRules.id, rule.id));
  return created;
}

/**
 * Starts a rule from an entry's values and adds the months it owes after the
 * entry's own. Returns the rule's id, for the caller to link the entry to.
 */
export async function startRule(
  tx: DbTransaction,
  gid: string,
  values: {
    kind: BudgetKind;
    category: number | null;
    title: string;
    amount: number;
    month: string;
  },
  userId: string,
  createdAt: number,
  now?: Temporal.Instant,
): Promise<string> {
  const rule: RuleRow = {
    id: randomUUID(),
    groupId: gid,
    kind: values.kind,
    category: values.category,
    title: values.title,
    amount: values.amount,
    startMonth: values.month,
    generatedThrough: values.month,
    createdBy: userId,
    createdAt,
  };
  await tx.insert(budgetRules).values(rule);
  await generateDue(tx, rule, currentMonth(now));
  return rule.id;
}

/** Adds the due entries of every rule, across all groups. Returns how many were created. */
export async function generateBudgetRules(now?: Temporal.Instant): Promise<number> {
  const current = currentMonth(now);
  const candidates = await db
    .select({ id: budgetRules.id })
    .from(budgetRules)
    .where(lt(budgetRules.generatedThrough, current));
  let total = 0;
  for (const { id } of candidates) {
    try {
      total += await writeTransaction(async (tx) => {
        const [rule] = await tx.select().from(budgetRules).where(eq(budgetRules.id, id)).limit(1);
        if (!rule) return 0;
        await lockGroup(tx, rule.groupId);
        return generateDue(tx, rule, current);
      });
    } catch (error) {
      console.error(`[pachas] budget rule ${id} failed to generate`, error);
    }
  }
  return total;
}

function toApi(row: RuleRow): BudgetRule {
  return {
    id: row.id,
    kind: row.kind,
    category: row.category === null ? null : String(row.category),
    title: row.title,
    amount: fromCents(row.amount),
    startMonth: row.startMonth,
  };
}

export async function listBudgetRules(gid: string): Promise<BudgetRule[]> {
  const rows = await db
    .select()
    .from(budgetRules)
    .where(eq(budgetRules.groupId, gid))
    .orderBy(asc(budgetRules.createdAt), asc(budgetRules.id));
  return rows.map(toApi);
}

/**
 * Changes a rule, and nothing else: the entries it already made stay as they
 * are. Returns the rule as saved, or null when it isn't in the group.
 */
export async function updateBudgetRule(
  gid: string,
  rid: string,
  patch: BudgetRulePatch,
  userId: string,
): Promise<BudgetRule | null> {
  return writeTransaction(async (tx) => {
    await authorizeWrite(tx, gid, userId, "budget.write");
    const [rule] = await tx
      .select({ kind: budgetRules.kind })
      .from(budgetRules)
      .where(and(eq(budgetRules.id, rid), eq(budgetRules.groupId, gid)))
      .limit(1);
    if (!rule) return null;
    if (rule.kind === "income" && patch.category !== undefined) {
      throw createError({ statusCode: 400, message: "bad_category" });
    }
    const [updated] = await tx
      .update(budgetRules)
      .set({
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.cents !== undefined && { amount: patch.cents }),
        ...(patch.category !== undefined && { category: patch.category }),
      })
      .where(eq(budgetRules.id, rid))
      .returning();
    return toApi(updated!);
  });
}

/** Stops a rule. Its entries stay, no longer linked to it. Returns false when it isn't in the group. */
export async function deleteBudgetRule(gid: string, rid: string, userId: string): Promise<boolean> {
  return writeTransaction(async (tx) => {
    await authorizeWrite(tx, gid, userId, "budget.write");
    const deleted = await tx
      .delete(budgetRules)
      .where(and(eq(budgetRules.id, rid), eq(budgetRules.groupId, gid)))
      .returning({ id: budgetRules.id });
    return deleted.length > 0;
  });
}
