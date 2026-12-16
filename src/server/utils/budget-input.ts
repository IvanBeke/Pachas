import { createError } from "h3";
import { MAX_BATCH_OPS, isMonthKey, type BudgetKind } from "../../shared/budget";
import { toCents } from "../../shared/money";
import { readAmount } from "./expense-input";
import type { CategoryContext } from "./categories";

interface BudgetEntryInput {
  kind: BudgetKind;
  /** Category id for an expense, null for income. */
  category: number | null;
  month: string;
  title: string;
  cents: number;
  /** Also make it repeat every month. */
  recurring: boolean;
}

const MAX_TITLE = 80;

function bad(message: string): never {
  throw createError({ statusCode: 400, message });
}

function readTitle(value: unknown): string {
  return String(value ?? "").trim().slice(0, MAX_TITLE);
}

/**
 * The category id of an expense entry or rule. Unlike an expense, these have no
 * default category: the cell they were typed in decides it, so one must be named.
 */
function readCategoryId(value: unknown, categories: CategoryContext): number {
  const raw = value === undefined || value === null ? "" : String(value);
  if (!categories.validIds.has(raw)) bad("bad_category");
  return Number(raw);
}

/** Validates a new entry. */
function readBudgetEntryInput(
  body: Record<string, unknown>,
  categories: CategoryContext,
): BudgetEntryInput {
  const kind = body.kind;
  if (kind !== "income" && kind !== "expense") bad("bad_kind");
  if (!isMonthKey(body.month)) bad("bad_month");
  return {
    kind,
    category: kind === "expense" ? readCategoryId(body.category, categories) : null,
    month: body.month,
    title: readTitle(body.title),
    cents: toCents(readAmount(body.amount)),
    recurring: body.recurring === true,
  };
}

export type BudgetBatchInput =
  | { op: "create"; input: BudgetEntryInput }
  | { op: "update"; id: string; cents: number; title?: string; recurring: boolean }
  | { op: "delete"; id: string };

/** Validates a batch of changes; every operation is checked before any is applied. */
export function readBudgetBatch(
  body: Record<string, unknown>,
  categories: CategoryContext,
): BudgetBatchInput[] {
  const raw = body.operations;
  if (!Array.isArray(raw) || !raw.length) bad("bad_operations");
  if (raw.length > MAX_BATCH_OPS) bad("too_many_operations");
  return raw.map((item: unknown): BudgetBatchInput => {
    if (!item || typeof item !== "object" || Array.isArray(item)) bad("bad_operations");
    const op = item as Record<string, unknown>;
    if (op.op === "create") return { op: "create", input: readBudgetEntryInput(op, categories) };
    if (typeof op.id !== "string" || !op.id) bad("bad_operations");
    if (op.op === "update") {
      return {
        op: "update",
        id: op.id,
        cents: toCents(readAmount(op.amount)),
        title: op.title === undefined ? undefined : readTitle(op.title),
        recurring: op.recurring === true,
      };
    }
    if (op.op === "delete") return { op: "delete", id: op.id };
    return bad("bad_operations");
  });
}

export interface BudgetRulePatch {
  title?: string;
  cents?: number;
  category?: number;
}

/**
 * Validates a change to a recurring rule: any of title, amount and category.
 * Whether a category fits the rule (an income has none) is decided where the
 * rule is known.
 */
export function readBudgetRulePatch(
  body: Record<string, unknown>,
  categories: CategoryContext,
): BudgetRulePatch {
  const patch: BudgetRulePatch = {};
  if (body.title !== undefined) patch.title = readTitle(body.title);
  if (body.amount !== undefined) patch.cents = toCents(readAmount(body.amount));
  if (body.category !== undefined) patch.category = readCategoryId(body.category, categories);
  if (Object.keys(patch).length === 0) bad("nothing_to_update");
  return patch;
}
