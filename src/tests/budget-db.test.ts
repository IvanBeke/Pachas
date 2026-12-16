import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Budget queries and writes against a real SQLite database built by the real
 * migrations, with foreign keys on as at runtime.
 */
const root = resolve(__dirname, "..");
const work = mkdtempSync(join(tmpdir(), "pachas-budget-"));
process.env.DATABASE_PATH = join(work, "test.sqlite");

type Budget = typeof import("../server/utils/budget");
type Input = typeof import("../server/utils/budget-input");
type Cats = typeof import("../server/utils/categories");
type Client = typeof import("../server/utils/client");
let budget: Budget;
let input: Input;
let cats: Cats;
let client: Client;
let catA = 0;
let catB = 0;
let catC = 0;

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as Error & { statusCode?: number };
  }
  throw new Error("expected a rejection");
};

beforeAll(async () => {
  // Nitro auto-imports `createError` at runtime; plain Vitest has no such global.
  (globalThis as { createError?: unknown }).createError = (e: {
    statusCode: number;
    message: string;
  }) => Object.assign(new Error(e.message), { statusCode: e.statusCode });
  execFileSync(process.execPath, [join(root, "scripts/migrate.mjs")], {
    env: { ...process.env },
    stdio: "pipe",
  });
  client = await import("../server/utils/client");
  await client.initializeRuntimeDb();
  budget = await import("../server/utils/budget");
  input = await import("../server/utils/budget-input");
  cats = await import("../server/utils/categories");
  const db = client.runtimeDb.$client;
  const rows = await db.execute("SELECT id FROM categories ORDER BY position, id");
  [catA, catB, catC] = rows.rows.map((r) => Number(r.id)) as [number, number, number];
  await db.batch(
    [
      "INSERT INTO users (id, username, name, password_hash, created_at) VALUES ('u1','u1','U1','x',1)",
      "INSERT INTO users (id, username, name, password_hash, created_at) VALUES ('u2','u2','U2','x',1)",
      "INSERT INTO groups (id, name, base_currency, created_at) VALUES ('g1','G','EUR',1)",
      "INSERT INTO groups (id, name, base_currency, created_at) VALUES ('g2','H','EUR',1)",
      "INSERT INTO group_members (group_id, user_id, role) VALUES ('g1','u1','creator')",
      "INSERT INTO group_members (group_id, user_id, role) VALUES ('g1','u2','member')",
      ...[
        ["e1", "g1", "Rent", 71068, catA, "2026-12-01"],
        ["e2", "g1", "Lunch", 1000, catB, "2026-12-31"],
        ["e3", "g1", "Lunch", 2000, catB, "2026-11-15"],
        ["e4", "g2", "Other group", 999, catB, "2026-12-10"],
      ].map(
        ([id, gid, title, cents, cat, date]) =>
          `INSERT INTO expenses (id, group_id, title, description, amount, currency, exchange_rate, amount_base, paid_by, category, date, split_type, created_by, created_at) VALUES ('${id}','${gid}','${title}','',${cents},'EUR',1,${cents},'u1',${cat},'${date}','equal','u1',1)`,
      ),
    ],
    "write",
  );
});

afterAll(async () => {
  await client.closeRuntimeDb();
  rmSync(work, { recursive: true, force: true });
});

const ctx = () => ({
  validIds: new Set([String(catA), String(catB), String(catC)]),
  defaultId: String(catA),
});

/** A create operation as the server reads it from a request body. */
const entry = (over: Record<string, unknown>) =>
  input.readBudgetBatch(
    { operations: [{ op: "create", kind: "income", month: "2026-12", amount: 100, ...over }] },
    ctx(),
  )[0]!;

/** Adds one entry through the batch path, which is how every write reaches the database. */
const create = async (gid: string, over: Record<string, unknown>, userId: string) =>
  (await budget.applyBudgetBatch(gid, [entry(over)], userId))[0]!;

const change = (gid: string, operation: { op: "update"; id: string; cents: number; title?: string } | { op: "delete"; id: string }, userId: string) =>
  budget.applyBudgetBatch(gid, [operation], userId);

describe("budget input", () => {
  it("validates kind, month, category and amount", () => {
    expect(() => entry({ kind: "x" })).toThrow("bad_kind");
    expect(() => entry({ month: "2026-13" })).toThrow("bad_month");
    expect(() => entry({ kind: "expense" })).toThrow("bad_category");
    expect(() => entry({ kind: "expense", category: 99999 })).toThrow("bad_category");
    expect(() => entry({ amount: "1e400" })).toThrow();
    expect(() => entry({ amount: 0 })).toThrow();
    expect(() => entry({ amount: -5 })).toThrow();
  });

  it("stores income without a category and amounts as cents", () => {
    expect(entry({ category: catA, amount: 133.76 })).toMatchObject({ input: { category: null, cents: 13376 } });
    expect(entry({ kind: "expense", category: catA })).toMatchObject({ input: { category: catA } });
  });

  it("reads the optional title of an update", () => {
    const read = (op: Record<string, unknown>) =>
      input.readBudgetBatch({ operations: [{ op: "update", id: "a", ...op }] }, {
        validIds: new Set(),
        defaultId: "",
      });
    expect(read({ amount: 1.005 })).toEqual([
      { op: "update", id: "a", cents: 101, title: undefined, recurring: false },
    ]);
    expect(read({ amount: 2, title: "  Gift  " })).toMatchObject([{ title: "Gift" }]);
  });
});

describe("budget sheets (database)", () => {
  it("lists months of this group only, newest first", async () => {
    expect(await budget.getBudgetMonths("g1")).toEqual(["2026-12", "2026-11"]);
  });

  it("shows split expenses by category with their full amount", async () => {
    const sheet = await budget.getBudgetSheet("g1", "2026-12");
    const col = (key: string) => sheet.columns.find((c) => c.key === key);
    expect(col(String(catA))?.cells).toMatchObject([{ source: "expense", amount: 710.68 }]);
    expect(col(String(catB))?.total).toBe(10);
    expect(sheet.expenses).toBe(720.68);
    expect(sheet.columns[0]?.key).toBe("income");
  });

  it("labels an expense cell with its title, or its note when it has no title", async () => {
    const db = client.runtimeDb.$client;
    await db.execute(
      `INSERT INTO expenses (id, group_id, title, description, amount, currency, exchange_rate, amount_base, paid_by, category, date, split_type, created_by, created_at) VALUES ('e5','g1','','Imported note',100,'EUR',1,100,'u1',${catC},'2026-10-05','equal','u1',1), ('e6','g1','','{"items":[]}',100,'EUR',1,100,'u1',${catC},'2026-10-06','equal','u1',2)`,
    );
    const october = await budget.getBudgetSheet("g1", "2026-10");
    const cells = october.columns.find((c) => c.key === String(catC))?.cells;
    expect(cells?.map((c) => c.title)).toEqual(["Imported note", ""]);
    const december = await budget.getBudgetSheet("g1", "2026-12");
    expect(december.columns.find((c) => c.key === String(catA))?.cells[0]?.title).toBe("Rent");
    await db.execute("DELETE FROM expenses WHERE id IN ('e5','e6')");
  });

  it("adds manual entries, edits and deletes them, for any member", async () => {
    const inc = await create("g1", { amount: 400 }, "u2");
    const exp = await create("g1", { kind: "expense", category: catB, amount: 5.5, title: "Gift" }, "u1");
    let sheet = await budget.getBudgetSheet("g1", "2026-12");
    expect(sheet.income).toBe(400);
    expect(sheet.expenses).toBe(726.18);
    expect(sheet.balance).toBeCloseTo(400 - 726.18, 2);

    // u1 edits an entry created by u2.
    await change("g1", { op: "update", id: inc, cents: 50000, title: "Salary" }, "u1");
    sheet = await budget.getBudgetSheet("g1", "2026-12");
    expect(sheet.income).toBe(500);
    expect(sheet.columns[0]?.cells[0]).toMatchObject({ title: "Salary", amount: 500 });
    const manual = sheet.columns.find((c) => c.key === String(catB))?.cells.at(-1);
    expect(manual).toMatchObject({ source: "manual", title: "Gift", amount: 5.5 });

    const recap = await budget.getBudgetRecap("g1");
    expect(recap.map((r) => r.month)).toEqual(["2026-11", "2026-12"]);
    expect(recap[1]?.balance).toBeCloseTo(500 - 726.18, 2);
    expect(recap[1]).toMatchObject({ income: 500, expenses: 726.18 });
    expect(recap[0]).toMatchObject({ income: 0, expenses: 20, balance: -20 });

    await change("g1", { op: "delete", id: exp }, "u2");
    expect((await failure(change("g1", { op: "delete", id: exp }, "u2"))).statusCode).toBe(404);
  });

  it("keeps entries inside their group and refuses outsiders", async () => {
    const id = await create("g1", { amount: 1 }, "u1");
    // u1 is not a member of g2, so even a known entry id can't be touched through it.
    expect((await failure(change("g2", { op: "update", id, cents: 2 }, "u1"))).statusCode).toBe(403);
    expect((await failure(change("g2", { op: "delete", id }, "u1"))).statusCode).toBe(403);
    // A member of the group can't reach an entry of another group either.
    await client.runtimeDb.$client.execute("INSERT INTO group_members (group_id, user_id, role) VALUES ('g2','u1','member')");
    expect((await failure(change("g2", { op: "update", id, cents: 2 }, "u1"))).statusCode).toBe(404);
    expect((await failure(change("g2", { op: "delete", id }, "u1"))).statusCode).toBe(404);
    await client.runtimeDb.$client.execute("DELETE FROM group_members WHERE group_id = 'g2'");
    const e = await failure(create("g2", {}, "u2"));
    expect(e.statusCode).toBe(403);
  });

  it("lists a month that has only manual entries", async () => {
    await create("g1", { month: "2027-01" }, "u1");
    expect((await budget.getBudgetMonths("g1"))[0]).toBe("2027-01");
  });

  it("moves entries when their category is deleted", async () => {
    await create("g1", { kind: "expense", category: catC, amount: 7 }, "u1");
    await cats.deleteCategoryMigrating(catC, catA);
    const sheet = await budget.getBudgetSheet("g1", "2026-12");
    expect(sheet.columns.some((c) => c.key === String(catC))).toBe(false);
    const moved = sheet.columns.find((c) => c.key === String(catA))?.cells.at(-1);
    expect(moved).toMatchObject({ source: "manual", amount: 7 });
  });
});

describe("budget batches", () => {
  it("validates every operation and the size of the batch", () => {
    const read = (operations: unknown) => input.readBudgetBatch({ operations }, ctx());
    expect(() => read(undefined)).toThrow("bad_operations");
    expect(() => read([])).toThrow("bad_operations");
    expect(() => read([null])).toThrow("bad_operations");
    expect(() => read([{ op: "nope" }])).toThrow("bad_operations");
    expect(() => read([{ op: "update", amount: 1 }])).toThrow("bad_operations");
    expect(() => read([{ op: "update", id: "x", amount: 0 }])).toThrow();
    expect(() => read([{ op: "create", kind: "expense", month: "2026-12", amount: 1 }])).toThrow("bad_category");
    expect(() => read(Array.from({ length: 101 }, () => ({ op: "delete", id: "x" })))).toThrow("too_many_operations");
    expect(
      read([
        { op: "create", kind: "income", month: "2026-12", amount: 1.005 },
        { op: "update", id: "a", amount: 2 },
        { op: "delete", id: "b" },
      ]),
    ).toMatchObject([{ op: "create", input: { cents: 101 } }, { op: "update", cents: 200 }, { op: "delete" }]);
  });

  it("applies creates, updates and deletes together, in order", async () => {
    const keep = await create("g1", { month: "2026-08", amount: 10 }, "u1");
    const drop = await create("g1", { month: "2026-08", amount: 20 }, "u1");
    await budget.applyBudgetBatch(
      "g1",
      input.readBudgetBatch(
        {
          operations: [
            { op: "delete", id: drop },
            { op: "update", id: keep, amount: 11 },
            { op: "create", kind: "expense", category: catB, month: "2026-08", amount: 1 },
            { op: "create", kind: "expense", category: catB, month: "2026-08", amount: 2 },
            { op: "create", kind: "expense", category: catB, month: "2026-08", amount: 3 },
          ],
        },
        ctx(),
      ),
      "u2",
    );
    const sheet = await budget.getBudgetSheet("g1", "2026-08");
    expect(sheet.columns[0]?.cells.map((c) => c.amount)).toEqual([11]);
    // A pasted block keeps its order.
    expect(sheet.columns.find((c) => c.key === String(catB))?.cells.map((c) => c.amount)).toEqual([1, 2, 3]);
  });

  it("keeps an entry's title unless the update names one", async () => {
    const id = await create("g1", { month: "2026-06", amount: 1, title: "Gift" }, "u1");
    const title = async () => (await budget.getBudgetSheet("g1", "2026-06")).columns[0]!.cells[0]!.title;
    await change("g1", { op: "update", id, cents: 200 }, "u1");
    expect(await title()).toBe("Gift");
    await change("g1", { op: "update", id, cents: 300, title: "Bonus" }, "u1");
    expect(await title()).toBe("Bonus");
    await change("g1", { op: "update", id, cents: 300, title: "" }, "u1");
    expect(await title()).toBe("");
  });

  it("changes nothing when one operation fails, or for a non-member", async () => {
    const id = await create("g1", { month: "2026-07", amount: 5 }, "u1");
    const ops = input.readBudgetBatch(
      {
        operations: [
          { op: "update", id, amount: 99 },
          { op: "create", kind: "income", month: "2026-07", amount: 7 },
          { op: "delete", id: "missing" },
        ],
      },
      ctx(),
    );
    expect((await failure(budget.applyBudgetBatch("g1", ops, "u1"))).statusCode).toBe(404);
    const sheet = await budget.getBudgetSheet("g1", "2026-07");
    expect(sheet.columns[0]?.cells.map((c) => c.amount)).toEqual([5]);

    const outsider = input.readBudgetBatch({ operations: [{ op: "delete", id }] }, ctx());
    expect((await failure(budget.applyBudgetBatch("g2", outsider, "u2"))).statusCode).toBe(403);
  });
});
