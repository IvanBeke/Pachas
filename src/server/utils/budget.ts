import { randomUUID } from "node:crypto";
import { and, asc, between, eq, sql } from "drizzle-orm";
import { runtimeDb as db } from "./client";
import { budgetEntries, expenses } from "../db/schema";
import { listCategoryIds } from "./categories";
import { authorizeWrite } from "./groups";
import { writeTransaction, type DbTransaction } from "./sqlite-writes";
import { startRule } from "./budget-rules";
import type { BudgetBatchInput } from "./budget-input";
import {
  buildRecap,
  buildSheet,
  columnOf,
  mapRecapAmounts,
  mapSheetAmounts,
  type BudgetItem,
  type BudgetRecapRow,
  type BudgetSheet,
  type BudgetTotal,
} from "../../shared/budget";
import { fromCents } from "../../shared/money";
import { nowMs } from "../../shared/dates";

/*
 * Totals are computed in integer cents by `shared/budget.ts` and converted to
 * decimal units here, the only place budget amounts cross the API boundary.
 */

/** Per month and column, what the group's expenses and manual entries add up to. */
async function monthlyTotals(gid: string): Promise<BudgetTotal[]> {
  const expenseMonth = sql<string>`substr(${expenses.date}, 1, 7)`;
  const [fromExpenses, fromEntries] = await Promise.all([
    db
      .select({
        month: expenseMonth,
        category: expenses.category,
        cents: sql<number>`sum(${expenses.amountBase})`,
      })
      .from(expenses)
      .where(eq(expenses.groupId, gid))
      .groupBy(expenseMonth, expenses.category),
    db
      .select({
        month: budgetEntries.month,
        kind: budgetEntries.kind,
        category: budgetEntries.category,
        cents: sql<number>`sum(${budgetEntries.amount})`,
      })
      .from(budgetEntries)
      .where(eq(budgetEntries.groupId, gid))
      .groupBy(budgetEntries.month, budgetEntries.kind, budgetEntries.category),
  ]);
  return [
    ...fromExpenses.map((row) => ({
      month: row.month,
      column: columnOf("expense", row.category),
      cents: Number(row.cents),
    })),
    ...fromEntries.map((row) => ({
      month: row.month,
      column: columnOf(row.kind, row.category),
      cents: Number(row.cents),
    })),
  ];
}

/** Months with at least one expense or manual entry, newest first. */
export async function getBudgetMonths(gid: string): Promise<string[]> {
  const months = new Set((await monthlyTotals(gid)).map((total) => total.month));
  return [...months].sort((a, b) => b.localeCompare(a));
}

/** The cell tooltip: the expense title, or its note when an import left no title. */
function expenseLabel(title: string, description: string): string {
  if (title) return title;
  return description.startsWith("{") ? "" : description.split("\n")[0]!.slice(0, 80);
}

export async function getBudgetSheet(gid: string, month: string): Promise<BudgetSheet> {
  const [ids, expenseRows, entryRows] = await Promise.all([
    listCategoryIds(),
    db
      .select({
        id: expenses.id,
        title: expenses.title,
        description: expenses.description,
        category: expenses.category,
        amountBase: expenses.amountBase,
      })
      .from(expenses)
      .where(and(eq(expenses.groupId, gid), between(expenses.date, `${month}-01`, `${month}-31`)))
      .orderBy(asc(expenses.date), asc(expenses.createdAt), asc(expenses.id)),
    db
      .select({
        id: budgetEntries.id,
        kind: budgetEntries.kind,
        category: budgetEntries.category,
        title: budgetEntries.title,
        amount: budgetEntries.amount,
        ruleId: budgetEntries.ruleId,
      })
      .from(budgetEntries)
      .where(and(eq(budgetEntries.groupId, gid), eq(budgetEntries.month, month)))
      .orderBy(asc(budgetEntries.createdAt), asc(budgetEntries.id)),
  ]);
  const items: BudgetItem[] = [
    ...expenseRows.map((row) => ({
      source: "expense" as const,
      id: row.id,
      title: expenseLabel(row.title, row.description),
      column: columnOf("expense", row.category),
      cents: row.amountBase,
      recurring: false,
    })),
    ...entryRows.map((row) => ({
      source: "manual" as const,
      id: row.id,
      title: row.title,
      column: columnOf(row.kind, row.category),
      cents: row.amount,
      recurring: row.ruleId !== null,
    })),
  ];
  return mapSheetAmounts(buildSheet(month, ids, items), fromCents);
}

export async function getBudgetRecap(gid: string): Promise<BudgetRecapRow[]> {
  return buildRecap(await monthlyTotals(gid)).map((row) => mapRecapAmounts(row, fromCents));
}

/**
 * Updates an entry's amount and title (a title left out stays as it is) with one
 * statement, and when asked makes it a recurring rule from now on. An entry that
 * already belongs to a rule keeps it: editing the entry never touches the rule,
 * and asking to make it recurring again changes nothing more.
 */
async function updateEntry(
  tx: DbTransaction,
  gid: string,
  operation: Extract<BudgetBatchInput, { op: "update" }>,
  userId: string,
  createdAt: number,
  at?: Temporal.Instant,
): Promise<void> {
  const [entry] = await tx
    .update(budgetEntries)
    .set({
      amount: operation.cents,
      ...(operation.title !== undefined && { title: operation.title }),
    })
    .where(and(eq(budgetEntries.id, operation.id), eq(budgetEntries.groupId, gid)))
    .returning();
  if (!entry) throw createError({ statusCode: 404, message: "Budget entry not found." });
  if (!operation.recurring || entry.ruleId) return;
  const ruleId = await startRule(
    tx,
    gid,
    { kind: entry.kind, category: entry.category, title: entry.title, amount: entry.amount, month: entry.month },
    userId,
    createdAt,
    at,
  );
  await tx.update(budgetEntries).set({ ruleId }).where(eq(budgetEntries.id, entry.id));
}

/**
 * Applies several changes in one transaction: if any entry is missing from the
 * group, nothing is changed. Returns the ids of the created entries, in order.
 * `at` is the moment the recurring rules it starts are generated up to.
 */
export async function applyBudgetBatch(
  gid: string,
  operations: BudgetBatchInput[],
  userId: string,
  at?: Temporal.Instant,
): Promise<string[]> {
  const created: string[] = [];
  await writeTransaction(async (tx) => {
    await authorizeWrite(tx, gid, userId, "budget.write");
    const now = nowMs();
    for (const [index, operation] of operations.entries()) {
      if (operation.op === "create") {
        const { input } = operation;
        const id = randomUUID();
        const ruleId = input.recurring
          ? await startRule(
              tx,
              gid,
              {
                kind: input.kind,
                category: input.category,
                title: input.title,
                amount: input.cents,
                month: input.month,
              },
              userId,
              now + index,
              at,
            )
          : null;
        await tx.insert(budgetEntries).values({
          id,
          groupId: gid,
          kind: input.kind,
          category: input.category,
          month: input.month,
          title: input.title,
          amount: input.cents,
          ruleId,
          createdBy: userId,
          // Keeps the order of a pasted block when it is listed by creation time.
          createdAt: now + index,
        });
        created.push(id);
      } else if (operation.op === "update") {
        await updateEntry(tx, gid, operation, userId, now + index, at);
      } else {
        const deleted = await tx
          .delete(budgetEntries)
          .where(and(eq(budgetEntries.id, operation.id), eq(budgetEntries.groupId, gid)))
          .returning({ id: budgetEntries.id });
        if (!deleted.length) throw createError({ statusCode: 404, message: "Budget entry not found." });
      }
    }
  });
  return created;
}
