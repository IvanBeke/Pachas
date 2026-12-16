import { entryTargetOf, type BudgetBatchOp } from "../../shared/budget";

export interface Point {
  col: number;
  row: number;
}

/** The data of one cell of the grid, apart from how it is displayed. */
export interface GridCell {
  key: string;
  col: number;
  /** Position in the column; the cell after the last one is where a new entry is typed. */
  row: number;
  id: string | null;
  amount: number | null;
  title: string;
  /** Belongs to a recurring rule. */
  recurring: boolean;
  /** A group expense, which can't be changed from the sheet. */
  readOnly: boolean;
  canEdit: boolean;
}

/** How each arrow key moves the selection, as column and row steps. */
export const ARROW_MOVES: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

export interface Rect {
  c1: number;
  c2: number;
  r1: number;
  r2: number;
}

/** The rectangle between two corners, whichever way it was dragged. */
export function rectBetween(a: Point, b: Point): Rect {
  return {
    c1: Math.min(a.col, b.col),
    c2: Math.max(a.col, b.col),
    r1: Math.min(a.row, b.row),
    r2: Math.max(a.row, b.row),
  };
}

export function inRect(rect: Rect, col: number, row: number): boolean {
  return col >= rect.c1 && col <= rect.c2 && row >= rect.r1 && row <= rect.r2;
}

/**
 * Where Ctrl+arrow goes, as in Excel. From inside a run of filled cells, to
 * the end of the run; otherwise to the next filled cell in that direction, or
 * to the edge of the sheet when there is none. Already at the edge, it stays.
 */
export function ctrlJump(
  filled: (point: Point) => boolean,
  from: Point,
  [dc, dr]: [number, number],
  cols: number,
  rows: number,
): Point {
  const inBounds = (p: Point) => p.col >= 0 && p.col < cols && p.row >= 0 && p.row < rows;
  const next = (p: Point): Point => ({ col: p.col + dc, row: p.row + dr });
  const first = next(from);
  if (!inBounds(first)) return from;
  let point = first;
  if (filled(from) && filled(first)) {
    while (inBounds(next(point)) && filled(next(point))) point = next(point);
    return point;
  }
  while (!filled(point)) {
    const following = next(point);
    if (!inBounds(following)) return point;
    point = following;
  }
  return point;
}

/** Excel's Ctrl+End: the last used row crossed with the last used column. */
export function lastUsedCell(columnLengths: readonly number[]): Point {
  let col = 0;
  let row = 0;
  columnLengths.forEach((length, index) => {
    if (length > 0) {
      col = index;
      row = Math.max(row, length - 1);
    }
  });
  return { col, row };
}

/** A new entry in a column of the sheet for `month`. */
export function createOp(
  key: string,
  month: string,
  amount: number,
  title?: string,
  recurring?: boolean,
): BudgetBatchOp {
  return {
    op: "create",
    ...entryTargetOf(key),
    month,
    amount,
    ...(title !== undefined && { title }),
    ...(recurring && { recurring }),
  };
}

/**
 * The cells of a sheet, row by row: as many rows as the fullest column has
 * entries plus one, where a new entry is typed. `pending` holds the amounts
 * just added to a column that the server has not sent back yet; they are shown
 * after the entries, so typing can go on without waiting for the reload.
 */
export function gridCells(
  columns: readonly {
    key: string;
    cells: readonly {
      id: string;
      title: string;
      amount: number;
      source: "expense" | "manual";
      recurring: boolean;
    }[];
  }[],
  pending: Readonly<Record<string, readonly number[]>> = {},
): GridCell[][] {
  const filled = columns.map((column) => column.cells.length + (pending[column.key]?.length ?? 0));
  const rows = Math.max(...filled) + 1;
  return Array.from({ length: rows }, (_, row) =>
    columns.map((column, col) => {
      const entry = column.cells[row];
      const queued = entry ? undefined : pending[column.key]?.[row - column.cells.length];
      return {
        key: column.key,
        col,
        row,
        id: entry?.id ?? null,
        amount: entry?.amount ?? queued ?? null,
        title: entry?.title ?? "",
        recurring: entry?.recurring ?? false,
        readOnly: entry?.source === "expense",
        canEdit: entry ? entry.source === "manual" : row === filled[col],
      };
    }),
  );
}

export interface NavigationRequest {
  key: string;
  ctrl: boolean;
  /** The End key was pressed just before: an arrow then jumps like Ctrl+arrow. */
  afterEnd: boolean;
  /** The active cell, if any. */
  from: Point | null;
  cols: number;
  rows: number;
  isFilled: (point: Point) => boolean;
  /** How many entries each column has, for Ctrl+End. */
  columnLengths: readonly number[];
  /** Rows that fit on screen, asked only for PageUp and PageDown. */
  pageRows: () => number;
}

function clampPoint(point: Point, cols: number, rows: number): Point {
  return {
    col: Math.min(Math.max(point.col, 0), cols - 1),
    row: Math.min(Math.max(point.row, 0), rows - 1),
  };
}

/**
 * Where a navigation key leads from the active cell, as in Excel, or null for
 * any other key. With no active cell the arrows go to the first cell.
 */
export function navigationTarget(request: NavigationRequest): Point | null {
  const { key, ctrl, from, cols, rows } = request;
  const move = ARROW_MOVES[key];
  if (move) {
    if (!from) return { col: 0, row: 0 };
    if (ctrl || request.afterEnd) return ctrlJump(request.isFilled, from, move, cols, rows);
    return clampPoint({ col: from.col + move[0], row: from.row + move[1] }, cols, rows);
  }
  const at = from ?? { col: 0, row: 0 };
  switch (key) {
    case "Home":
      return ctrl ? { col: 0, row: 0 } : { col: 0, row: at.row };
    case "End":
      return ctrl ? lastUsedCell(request.columnLengths) : null;
    case "PageDown":
      return clampPoint({ col: at.col, row: at.row + request.pageRows() }, cols, rows);
    case "PageUp":
      return clampPoint({ col: at.col, row: at.row - request.pageRows() }, cols, rows);
    default:
      return null;
  }
}
