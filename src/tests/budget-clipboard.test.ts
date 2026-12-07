import { describe, expect, it } from "vitest";
import { MAX_BATCH_OPS } from "../shared/budget";
import {
  parseClipboard,
  planPaste,
  toClipboardText,
  type PasteContext,
} from "../app/utils/budget-clipboard";

describe("clipboard text", () => {
  it("round-trips rows and columns", () => {
    const text = toClipboardText([
      ["1", "2"],
      ["3", ""],
    ]);
    expect(text).toBe("1\t2\r\n3\t\r\n");
    expect(parseClipboard(text)).toEqual([
      ["1", "2"],
      ["3", ""],
    ]);
  });

  it("reads Excel text: LF or CRLF, a trailing newline, quoted cells", () => {
    expect(parseClipboard("a\tb\nc\td\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(parseClipboard('"1,5"\t"say ""hi"""')).toEqual([["1,5", 'say "hi"']]);
    expect(parseClipboard("")).toEqual([]);
  });

  it("keeps an empty cell on a line of its own", () => {
    expect(parseClipboard("1\n\n3\n")).toEqual([["1"], [""], ["3"]]);
  });
});

describe("planPaste", () => {
  const manual = (id: string) => ({ id, source: "manual" as const });
  const columns = [
    { key: "income", cells: [manual("i1"), manual("i2")] },
    { key: "7", cells: [{ id: "e1", source: "expense" as const }] },
    { key: "8", cells: [] },
  ];
  const ctx = (over: Partial<PasteContext> = {}): PasteContext => ({
    columns,
    start: { c1: 0, c2: 0, r1: 0, r2: 0 },
    month: "2026-12",
    locale: "es",
    cut: null,
    ...over,
  });
  const at = (col: number, row: number, extra: Partial<PasteContext> = {}) =>
    ctx({ start: { c1: col, c2: col, r1: row, r2: row }, ...extra });

  it("updates the cell and the ones below, then adds entries past the end", () => {
    expect(planPaste("1\r\n2\r\n3\r\n", at(0, 1))).toEqual({
      ops: [
        { op: "update", id: "i2", amount: 1 },
        { op: "create", kind: "income", month: "2026-12", amount: 2 },
        { op: "create", kind: "income", month: "2026-12", amount: 3 },
      ],
      rect: { c1: 0, c2: 0, r1: 1, r2: 3 },
    });
  });

  it("creates expense entries in the category of the column", () => {
    expect(planPaste("4,5", at(2, 0))).toMatchObject({
      ops: [{ op: "create", kind: "expense", category: "8", amount: 4.5 }],
    });
  });

  it("pastes blocks of several columns", () => {
    const plan = planPaste("1\t2\r\n3\t4", at(0, 0, { columns: [columns[0]!, columns[2]!] }));
    expect(plan).toMatchObject({ rect: { c1: 0, c2: 1, r1: 0, r2: 1 } });
    expect("ops" in plan && plan.ops.map((op) => op.op)).toEqual(["update", "update", "create", "create"]);
  });

  it("repeats a block over a selection that is a multiple of it", () => {
    const plan = planPaste("5", ctx({ start: { c1: 0, c2: 0, r1: 0, r2: 1 } }));
    expect("ops" in plan && plan.ops).toEqual([
      { op: "update", id: "i1", amount: 5 },
      { op: "update", id: "i2", amount: 5 },
    ]);
  });

  it("cancels the whole paste for anything that is not a block of amounts", () => {
    for (const text of ["abc", "1\r\n\r\n3", "0", "-4", "1\t2\r\n3"]) {
      expect(planPaste(text, at(0, 0)), text).toEqual({ error: "invalid" });
    }
  });

  it("cancels over a group expense, past the last column and below the next free cell", () => {
    expect(planPaste("1", at(1, 0))).toEqual({ error: "expense" });
    expect(planPaste("1\t2", at(2, 0))).toEqual({ error: "outside" });
    expect(planPaste("1", at(2, 1))).toEqual({ error: "outside" });
  });

  describe("after a cut", () => {
    const text = "10\r\n";
    const cut = { ids: ["i1"], text };

    it("moves the cut entries when its text is pasted", () => {
      expect(planPaste(text, at(2, 0, { cut }))).toMatchObject({
        ops: [
          { op: "delete", id: "i1" },
          { op: "create", kind: "expense", category: "8", amount: 10 },
        ],
      });
    });

    it("does not delete anything for different clipboard text", () => {
      const plan = planPaste("99", at(2, 0, { cut }));
      expect("ops" in plan && plan.ops.map((op) => op.op)).toEqual(["create"]);
    });

    it("cancels a paste over the cut entries, wherever they are now", () => {
      expect(planPaste(text, at(0, 0, { cut }))).toEqual({ error: "overCut" });
      // The sheet changed since the cut: i1 is now the second entry.
      const shifted = [{ key: "income", cells: [manual("i0"), manual("i1")] }];
      expect(planPaste(text, at(0, 0, { columns: shifted, cut }))).toMatchObject({
        ops: [{ op: "delete", id: "i1" }, { op: "update", id: "i0", amount: 10 }],
      });
      expect(planPaste(text, at(0, 1, { columns: shifted, cut }))).toEqual({ error: "overCut" });
    });

    it("ignores cut entries that no longer exist", () => {
      const stale = { ids: ["gone"], text };
      const plan = planPaste(text, at(2, 0, { cut: stale }));
      expect("ops" in plan && plan.ops.map((op) => op.op)).toEqual(["create"]);
    });
  });

  it("cancels a paste that needs more changes than one batch holds", () => {
    const many = { key: "income", cells: [] as { id: string; source: "manual" }[] };
    const text = Array.from({ length: MAX_BATCH_OPS + 1 }, () => "1").join("\r\n");
    expect(planPaste(text, { ...ctx(), columns: [many], start: { c1: 0, c2: 0, r1: 0, r2: 0 } })).toEqual({ error: "tooMany" });
    const fits = Array.from({ length: MAX_BATCH_OPS }, () => "1").join("\r\n");
    expect(planPaste(fits, { ...ctx(), columns: [many], start: { c1: 0, c2: 0, r1: 0, r2: 0 } })).toMatchObject({ ops: expect.any(Array) });
  });
});
