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
}

const MAX_TITLE = 80;

function bad(message: string): never {
  throw createError({ statusCode: 400, message });
}

function readTitle(value: unknown): string {
  return String(value ?? "").trim().slice(0, MAX_TITLE);
}

/**
 * Validates a new entry. Unlike an expense, an entry has no default category:
 * the cell it was typed in decides its column, so an expense must name one.
 */
function readBudgetEntryInput(
  body: Record<string, unknown>,
  categories: CategoryContext,
): BudgetEntryInput {
  const kind = body.kind;
  if (kind !== "income" && kind !== "expense") bad("bad_kind");
  if (!isMonthKey(body.month)) bad("bad_month");
  let category: number | null = null;
  if (kind === "expense") {
    const raw = body.category === undefined || body.category === null ? "" : String(body.category);
    if (!categories.validIds.has(raw)) bad("bad_category");
    category = Number(raw);
  }
  return {
    kind,
    category,
    month: body.month,
    title: readTitle(body.title),
    cents: toCents(readAmount(body.amount)),
  };
}

export type BudgetBatchInput =
  | { op: "create"; input: BudgetEntryInput }
  | { op: "update"; id: string; cents: number; title?: string }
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
      };
    }
    if (op.op === "delete") return { op: "delete", id: op.id };
    return bad("bad_operations");
  });
}
