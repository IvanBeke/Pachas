import type { Ref } from "vue";
import { navigationTarget, rectBetween, type Point, type Rect } from "~/utils/budget-grid";

interface GridShape {
  table: Ref<HTMLTableElement | null>;
  rowCount: Ref<number>;
  colCount: Ref<number>;
  /** How many entries each column has, for Ctrl+End. */
  columnLengths: Ref<number[]>;
  isFilled: (point: Point) => boolean;
}

/**
 * Selection and navigation of the budget grid, following Excel: an anchor and
 * an active cell (the range is the rectangle between them), mouse and column
 * title selection, dragging, and the navigation keys (arrows, Ctrl+arrow,
 * Home, End, Ctrl+Home/End, PageUp/PageDown).
 */
export function useGridSelection(grid: GridShape) {
  const anchor = ref<Point | null>(null);
  const active = ref<Point | null>(null);
  const range = computed<Rect | null>(() =>
    anchor.value && active.value ? rectBetween(anchor.value, active.value) : null,
  );
  const hasRange = computed(() => {
    const r = range.value;
    return !!r && (r.c1 !== r.c2 || r.r1 !== r.r2);
  });

  const endMode = ref(false);
  const dragging = ref(false);
  /** What a drag selects: cells, or whole columns when it started on a column title. */
  const dragMode = ref<"cells" | "columns">("cells");

  function reveal(point: Point) {
    void nextTick(() =>
      grid.table.value
        ?.querySelector(`[data-cell="${point.row}-${point.col}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  }

  function clamp(point: Point): Point {
    return {
      col: Math.min(Math.max(point.col, 0), grid.colCount.value - 1),
      row: Math.min(Math.max(point.row, 0), grid.rowCount.value - 1),
    };
  }

  /** Selects one cell. */
  function select(col: number, row: number) {
    anchor.value = { col, row };
    active.value = { col, row };
    reveal({ col, row });
  }

  /** Moves the active cell; with `extend` the anchor stays and the range grows. */
  function setActive(point: Point, extend: boolean) {
    if (!extend || !anchor.value) anchor.value = { ...point };
    active.value = point;
    reveal(point);
  }

  /** Selects a rectangle, with its bottom-right cell active. */
  function setRange(rect: Rect) {
    anchor.value = { col: rect.c1, row: rect.r1 };
    active.value = { col: rect.c2, row: rect.r2 };
  }

  function reset() {
    anchor.value = null;
    active.value = null;
  }

  /** Selects the columns from `from` to `to`, top to bottom, with the first cell active. */
  function selectColumns(from: number, to: number) {
    anchor.value = { col: from, row: grid.rowCount.value - 1 };
    active.value = { col: to, row: 0 };
    reveal(active.value);
  }

  function pressColumn(event: MouseEvent, col: number) {
    if (event.button !== 0) return;
    selectColumns(event.shiftKey && anchor.value ? anchor.value.col : col, col);
    dragMode.value = "columns";
    dragging.value = true;
  }

  function enterColumn(col: number) {
    if (dragging.value && dragMode.value === "columns" && anchor.value) {
      selectColumns(anchor.value.col, col);
    }
  }

  function pressCell(event: MouseEvent, point: Point) {
    if (event.button !== 0) return;
    dragMode.value = "cells";
    if (event.shiftKey && active.value) setActive(point, true);
    else select(point.col, point.row);
    dragging.value = true;
  }

  function enterCell(point: Point) {
    if (dragging.value && dragMode.value === "cells") setActive(point, true);
  }

  function stopDragging() {
    dragging.value = false;
  }

  /** Rows that fit in the scroll area, for PageUp and PageDown. */
  function pageRows(): number {
    const table = grid.table.value;
    const area = table?.parentElement;
    const row = table?.tBodies[0]?.rows[0];
    if (!table || !area || !row) return 1;
    const chrome = (table.tHead?.offsetHeight ?? 0) + (table.tFoot?.offsetHeight ?? 0);
    return Math.max(1, Math.floor((area.clientHeight - chrome) / row.offsetHeight));
  }

  /** Handles a navigation key; returns whether it was one. */
  function handleKey(event: KeyboardEvent): boolean {
    const ctrl = event.ctrlKey || event.metaKey;
    const wasEnd = endMode.value;
    endMode.value = false;
    // End alone starts End mode: the next arrow key jumps like Ctrl+arrow.
    if (event.key === "End" && !ctrl) {
      event.preventDefault();
      endMode.value = true;
      return true;
    }
    const target = navigationTarget({
      key: event.key,
      ctrl,
      afterEnd: wasEnd,
      from: active.value,
      cols: grid.colCount.value,
      rows: grid.rowCount.value,
      isFilled: grid.isFilled,
      columnLengths: grid.columnLengths.value,
      pageRows,
    });
    if (!target) return false;
    event.preventDefault();
    setActive(target, event.shiftKey);
    return true;
  }

  onMounted(() => document.addEventListener("mouseup", stopDragging));
  onUnmounted(() => document.removeEventListener("mouseup", stopDragging));

  return {
    active,
    range,
    hasRange,
    clamp,
    select,
    setRange,
    reset,
    pressCell,
    pressColumn,
    enterCell,
    enterColumn,
    handleKey,
  };
}
