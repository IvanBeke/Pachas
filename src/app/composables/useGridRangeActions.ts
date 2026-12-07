import type { Ref } from "vue";
import { MAX_BATCH_OPS, type BudgetBatchOp, type BudgetSheet } from "../../shared/budget";
import { fmt } from "~/utils/format";
import { parseClipboard, planPaste, toClipboardText } from "~/utils/budget-clipboard";
import type { GridCell, Rect } from "~/utils/budget-grid";

interface RangeActionsOptions {
  table: Ref<HTMLTableElement | null>;
  sheet: () => BudgetSheet;
  currency: () => string;
  range: Ref<Rect | null>;
  rowCount: Ref<number>;
  cellAt: (col: number, row: number) => GridCell | undefined;
  /** Whether an edit is open, in which case the clipboard belongs to its input. */
  busy: () => boolean;
  selectRange: (rect: Rect) => void;
  emitBatch: (operations: BudgetBatchOp[]) => void;
  emitError: (message: string) => void;
}

const PASTE_ERRORS = {
  invalid: "budget.pasteInvalid",
  outside: "budget.pasteOutside",
  expense: "budget.cannotChangeExpenses",
  overCut: "budget.pasteOverCut",
  tooMany: "budget.tooManyChanges",
} as const;

/**
 * What can be done to the selected range of the grid: delete it, and copy, cut
 * and paste it through the system clipboard as tab-separated text, so blocks
 * can be exchanged with Excel. Nothing that touches a group expense is applied.
 */
export function useGridRangeActions(options: RangeActionsOptions) {
  const { t, locale } = useI18n();

  /** The range last cut; its entries are removed when it is pasted, as in Excel. */
  const cut = ref<{ ids: string[]; text: string } | null>(null);
  const cutIds = computed(() => new Set(cut.value?.ids));

  /** The ids of the manual entries in a rectangle, or null if it holds group expenses. */
  function manualIds(rect: Rect): string[] | null {
    const ids: string[] = [];
    for (let row = rect.r1; row <= rect.r2; row++) {
      for (let col = rect.c1; col <= rect.c2; col++) {
        const cell = options.cellAt(col, row);
        if (cell?.readOnly) return null;
        if (cell?.id) ids.push(cell.id);
      }
    }
    return ids;
  }

  function deleteRange() {
    if (!options.range.value) return;
    const ids = manualIds(options.range.value);
    if (!ids) return void options.emitError(t("budget.cannotChangeExpenses"));
    if (ids.length > MAX_BATCH_OPS) return void options.emitError(t("budget.tooManyChanges", { max: MAX_BATCH_OPS }));
    if (ids.length) options.emitBatch(ids.map((id) => ({ op: "delete", id })));
  }

  /**
   * What a rectangle looks like on the clipboard: the displayed amounts. A whole
   * column, as in Excel, stops at its last used row instead of the spare one.
   */
  function rectText(rect: Rect): string {
    let lastRow = rect.r2;
    if (rect.r1 === 0 && rect.r2 === options.rowCount.value - 1) {
      lastRow = 0;
      for (let col = rect.c1; col <= rect.c2; col++) {
        lastRow = Math.max(lastRow, (options.sheet().columns[col]?.cells.length ?? 1) - 1);
      }
    }
    const lines: string[][] = [];
    for (let row = rect.r1; row <= lastRow; row++) {
      const line: string[] = [];
      for (let col = rect.c1; col <= rect.c2; col++) {
        const amount = options.cellAt(col, row)?.amount;
        line.push(amount == null ? "" : fmt(amount, options.currency()));
      }
      lines.push(line);
    }
    return toClipboardText(lines);
  }

  /**
   * Browsers disagree on where the clipboard events of a focused, non-editable
   * element go (Chromium: the element; Firefox: the body), so they are listened
   * for on the document. The grid owns one when it holds the focus and the event
   * does not come from an input, which keeps the browser's own behaviour.
   */
  function ownsClipboard(event: ClipboardEvent): boolean {
    const grid = options.table.value;
    if (!grid || !options.range.value || options.busy()) return false;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), .editor")) {
      return false;
    }
    return !!document.activeElement && grid.contains(document.activeElement);
  }

  function onCopy(event: ClipboardEvent) {
    if (!ownsClipboard(event) || !options.range.value) return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", rectText(options.range.value));
    cut.value = null;
  }

  function onCut(event: ClipboardEvent) {
    if (!ownsClipboard(event) || !options.range.value) return;
    event.preventDefault();
    const ids = manualIds(options.range.value);
    if (!ids) return void options.emitError(t("budget.cannotChangeExpenses"));
    const text = rectText(options.range.value);
    event.clipboardData?.setData("text/plain", text);
    cut.value = ids.length ? { ids, text } : null;
  }

  function onPaste(event: ClipboardEvent) {
    if (!ownsClipboard(event) || !options.range.value) return;
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (parseClipboard(text).length === 0) return;
    const sheet = options.sheet();
    const plan = planPaste(text, {
      columns: sheet.columns,
      start: options.range.value,
      month: sheet.month,
      locale: locale.value,
      cut: cut.value,
    });
    if ("error" in plan) return void options.emitError(t(PASTE_ERRORS[plan.error], { max: MAX_BATCH_OPS }));
    cut.value = null;
    options.emitBatch(plan.ops);
    options.selectRange(plan.rect);
  }

  function clearCut() {
    cut.value = null;
  }

  onMounted(() => {
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
  });
  onUnmounted(() => {
    document.removeEventListener("copy", onCopy);
    document.removeEventListener("cut", onCut);
    document.removeEventListener("paste", onPaste);
  });

  return { cutIds, clearCut, deleteRange };
}
