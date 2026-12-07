import { MAX_BATCH_OPS, type BudgetBatchOp } from "../../shared/budget";
import { parseAmount } from "./budget-amount";
import { createOp, type Rect } from "./budget-grid";

/** Clipboard text from a grid of cells, in the tab/newline form spreadsheets exchange. */
export function toClipboardText(values: readonly (readonly string[])[]): string {
  return values.map((line) => line.join("\t")).join("\r\n") + "\r\n";
}

/** Rows and columns of clipboard text; a cell Excel quoted is unquoted. */
export function parseClipboard(text: string): string[][] {
  const normalised = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (normalised === "") return [];
  return normalised.split("\n").map((line) =>
    line.split("\t").map((cell) => {
      const quoted = /^"([\s\S]*)"$/.exec(cell);
      return quoted ? quoted[1]!.replace(/""/g, '"') : cell;
    }),
  );
}

type PasteError = "invalid" | "outside" | "expense" | "overCut" | "tooMany";

export interface PasteContext {
  columns: readonly {
    key: string;
    cells: readonly { id: string; source: "expense" | "manual" }[];
  }[];
  /** The selection; the block lands on its top-left cell and the ones below and to the right. */
  start: Rect;
  month: string;
  locale: string | undefined;
  /** The entries last cut and the text that cut put on the clipboard. */
  cut: { ids: readonly string[]; text: string } | null;
}

type PasteResult = { ops: BudgetBatchOp[]; rect: Rect } | { error: PasteError };

const sameText = (a: string, b: string) => a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");

/**
 * Turns clipboard text into changes. Anything that can't be pasted whole (a
 * cell that isn't a positive amount, a group expense in the way, data past the
 * last column or below a column's next free cell, a cut block pasted over
 * itself, more changes than one batch holds) cancels the whole paste. Existing entries are updated, rows past the
 * end of a column become new entries, and a paste of the text a cut put on the
 * clipboard also deletes the cut entries. Cut entries are tracked by id, so a
 * sheet that changed since the cut still moves the right ones; ids that no
 * longer exist are ignored.
 */
export function planPaste(text: string, ctx: PasteContext): PasteResult {
  const clip = parseClipboard(text);
  const width = clip[0]?.length ?? 0;
  const amounts: number[][] = [];
  for (const line of clip) {
    if (line.length !== width) return { error: "invalid" };
    const parsed = line.map((cell) => parseAmount(cell, ctx.locale));
    if (parsed.some((value) => value === null)) return { error: "invalid" };
    amounts.push(parsed as number[]);
  }
  if (!clip.length) return { error: "invalid" };

  const { start } = ctx;
  const selRows = start.r2 - start.r1 + 1;
  const selCols = start.c2 - start.c1 + 1;
  // A selection that is a whole multiple of the pasted block repeats it.
  const repeat = selRows % clip.length === 0 && selCols % width === 0;
  const rowsOut = repeat ? selRows : clip.length;
  const colsOut = repeat ? selCols : width;

  const present = new Set(ctx.columns.flatMap((column) => column.cells.map((cell) => cell.id)));
  const gone =
    ctx.cut && sameText(ctx.cut.text, text) ? new Set(ctx.cut.ids.filter((id) => present.has(id))) : new Set<string>();

  const updates: BudgetBatchOp[] = [];
  const creates: BudgetBatchOp[] = [];
  for (let i = 0; i < rowsOut; i++) {
    for (let j = 0; j < colsOut; j++) {
      const column = ctx.columns[start.c1 + j];
      if (!column || start.r1 > column.cells.length) return { error: "outside" };
      const amount = amounts[i % clip.length]![j % width]!;
      const existing = column.cells[start.r1 + i];
      if (!existing) creates.push(createOp(column.key, ctx.month, amount));
      else if (existing.source === "expense") return { error: "expense" };
      else if (gone.has(existing.id)) return { error: "overCut" };
      else updates.push({ op: "update", id: existing.id, amount });
    }
  }
  const ops = [...[...gone].map((id): BudgetBatchOp => ({ op: "delete", id })), ...updates, ...creates];
  if (ops.length > MAX_BATCH_OPS) return { error: "tooMany" };
  return {
    ops,
    rect: { c1: start.c1, c2: start.c1 + colsOut - 1, r1: start.r1, r2: start.r1 + rowsOut - 1 },
  };
}
