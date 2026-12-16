import { describe, expect, it } from "vitest";
import {
  createOp,
  ctrlJump,
  gridCells,
  inRect,
  lastUsedCell,
  navigationTarget,
  rectBetween,
  type NavigationRequest,
  type Point,
} from "../app/utils/budget-grid";

describe("rectBetween", () => {
  it("normalises corners dragged in any direction", () => {
    expect(rectBetween({ col: 3, row: 5 }, { col: 1, row: 2 })).toEqual({ c1: 1, c2: 3, r1: 2, r2: 5 });
    const rect = rectBetween({ col: 1, row: 1 }, { col: 2, row: 3 });
    expect(inRect(rect, 2, 3)).toBe(true);
    expect(inRect(rect, 3, 3)).toBe(false);
    expect(inRect(rect, 0, 1)).toBe(false);
  });
});

describe("ctrlJump", () => {
  // One column of 8 rows: filled at rows 1, 2, 3 and 6.
  const filledRows = new Set([1, 2, 3, 6]);
  const filled = (p: Point) => p.col === 0 && filledRows.has(p.row);
  const down = (row: number) => ctrlJump(filled, { col: 0, row }, [0, 1], 1, 8).row;
  const up = (row: number) => ctrlJump(filled, { col: 0, row }, [0, -1], 1, 8).row;

  it("goes to the end of a run of filled cells", () => {
    expect(down(1)).toBe(3);
    expect(up(3)).toBe(1);
  });

  it("goes to the next filled cell from an empty one or the end of a run", () => {
    expect(down(0)).toBe(1);
    expect(down(3)).toBe(6);
    expect(up(6)).toBe(3);
    expect(up(4)).toBe(3);
  });

  it("goes to the edge when nothing is left, and stays there", () => {
    expect(down(6)).toBe(7);
    expect(down(7)).toBe(7);
    expect(up(1)).toBe(0);
    expect(up(0)).toBe(0);
  });

  it("works across columns", () => {
    const row = (p: Point) => p.row === 0 && [1, 2].includes(p.col);
    expect(ctrlJump(row, { col: 1, row: 0 }, [1, 0], 5, 1)).toEqual({ col: 2, row: 0 });
    expect(ctrlJump(row, { col: 2, row: 0 }, [1, 0], 5, 1)).toEqual({ col: 4, row: 0 });
  });
});

describe("lastUsedCell", () => {
  it("crosses the last used column with the longest column", () => {
    expect(lastUsedCell([2, 5, 0, 3, 0])).toEqual({ col: 3, row: 4 });
  });

  it("is the first cell on an empty sheet", () => {
    expect(lastUsedCell([0, 0])).toEqual({ col: 0, row: 0 });
  });
});

describe("createOp", () => {
  it("makes an income or an expense entry for the column", () => {
    expect(createOp("income", "2026-12", 5)).toEqual({ op: "create", kind: "income", month: "2026-12", amount: 5 });
    expect(createOp("7", "2026-12", 5, "Gift")).toEqual({
      op: "create",
      kind: "expense",
      category: "7",
      month: "2026-12",
      amount: 5,
      title: "Gift",
    });
  });
});

describe("createOp with a recurring entry", () => {
  it("asks for a rule only when told to", () => {
    expect(createOp("income", "2026-12", 5, "Salary", true)).toEqual({
      op: "create",
      kind: "income",
      month: "2026-12",
      amount: 5,
      title: "Salary",
      recurring: true,
    });
    expect(createOp("income", "2026-12", 5, "Salary", false)).not.toHaveProperty("recurring");
  });
});

describe("gridCells", () => {
  const manual = (id: string, amount: number, recurring = false) => ({
    id,
    title: id,
    amount,
    source: "manual" as const,
    recurring,
  });
  const columns = [
    { key: "income", cells: [manual("i1", 10), manual("i2", 20)] },
    { key: "7", cells: [{ id: "e1", title: "Rent", amount: 700, source: "expense" as const, recurring: false }] },
    { key: "8", cells: [] },
  ];

  it("has as many rows as the fullest column plus one", () => {
    expect(gridCells(columns)).toHaveLength(3);
    expect(gridCells([{ key: "income", cells: [] }])).toHaveLength(1);
  });

  it("tells which cells belong to a recurring rule", () => {
    const rows = gridCells([{ key: "income", cells: [manual("a", 1), manual("b", 2, true)] }]);
    expect(rows.map((row) => row[0]!.recurring)).toEqual([false, true, false]);
  });

  it("lets an entry be typed only in the cell after the last one of each column", () => {
    const rows = gridCells(columns);
    const editable = rows.map((row) => row.map((cell) => cell.canEdit));
    // income: manual, manual, next free; expenses column: read-only, next free, none; empty column: next free.
    expect(editable).toEqual([
      [true, false, true],
      [true, true, false],
      [true, false, false],
    ]);
    expect(rows[0]![1]).toMatchObject({ readOnly: true, id: "e1", amount: 700, title: "Rent" });
    expect(rows[1]![2]).toMatchObject({ id: null, amount: null, canEdit: false });
  });

  it("shows amounts waiting for the server after the entries, and moves the free cell down", () => {
    const rows = gridCells(columns, { income: [30, 40], "8": [5] });
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row[0]!.amount)).toEqual([10, 20, 30, 40, null]);
    expect(rows[2]![0]).toMatchObject({ id: null, canEdit: false, readOnly: false });
    expect(rows[4]![0]!.canEdit).toBe(true);
    expect(rows.map((row) => row[2]!.amount)).toEqual([5, null, null, null, null]);
    expect(rows[1]![2]!.canEdit).toBe(true);
  });
});

describe("navigationTarget", () => {
  const request = (over: Partial<NavigationRequest>): NavigationRequest => ({
    key: "ArrowDown",
    ctrl: false,
    afterEnd: false,
    from: { col: 1, row: 1 },
    cols: 4,
    rows: 6,
    isFilled: (p) => p.col === 1 && p.row <= 2,
    columnLengths: [0, 3, 0, 1],
    pageRows: () => 3,
    ...over,
  });
  const go = (over: Partial<NavigationRequest>) => navigationTarget(request(over));

  it("moves one cell and stays inside the sheet", () => {
    expect(go({ key: "ArrowDown" })).toEqual({ col: 1, row: 2 });
    expect(go({ key: "ArrowLeft", from: { col: 0, row: 0 } })).toEqual({ col: 0, row: 0 });
    expect(go({ key: "ArrowRight", from: { col: 3, row: 5 } })).toEqual({ col: 3, row: 5 });
  });

  it("starts at the first cell when nothing is selected", () => {
    expect(go({ key: "ArrowDown", from: null })).toEqual({ col: 0, row: 0 });
    expect(go({ key: "PageDown", from: null })).toEqual({ col: 0, row: 3 });
  });

  it("jumps with Ctrl, and with an arrow right after End", () => {
    expect(go({ key: "ArrowDown", ctrl: true, from: { col: 1, row: 0 } })).toEqual({ col: 1, row: 2 });
    expect(go({ key: "ArrowDown", afterEnd: true, from: { col: 1, row: 0 } })).toEqual({ col: 1, row: 2 });
  });

  it("goes to the start of the row with Home, to the first cell with Ctrl+Home", () => {
    expect(go({ key: "Home" })).toEqual({ col: 0, row: 1 });
    expect(go({ key: "Home", ctrl: true })).toEqual({ col: 0, row: 0 });
  });

  it("goes to the last used cell with Ctrl+End, and leaves a bare End to the caller", () => {
    expect(go({ key: "End", ctrl: true })).toEqual({ col: 3, row: 2 });
    expect(go({ key: "End" })).toBeNull();
  });

  it("moves a screen at a time with PageUp and PageDown", () => {
    expect(go({ key: "PageDown" })).toEqual({ col: 1, row: 4 });
    expect(go({ key: "PageDown", from: { col: 1, row: 4 } })).toEqual({ col: 1, row: 5 });
    expect(go({ key: "PageUp" })).toEqual({ col: 1, row: 0 });
  });

  it("ignores every other key, without measuring the page", () => {
    let measured = false;
    expect(go({ key: "a", pageRows: () => ((measured = true), 1) })).toBeNull();
    expect(measured).toBe(false);
  });
});
