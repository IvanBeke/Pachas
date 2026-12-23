import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

/**
 * Recurring budget entries against a real SQLite database built by the real
 * migrations, with foreign keys on as at runtime. The clock is passed in as an
 * instant, so no test depends on today's date.
 */
const root = resolve(__dirname, "..");
const work = mkdtempSync(join(tmpdir(), "pachas-budget-rules-"));
process.env.DATABASE_PATH = join(work, "test.sqlite");

type Budget = typeof import("../server/utils/budget");
type Rules = typeof import("../server/utils/budget-rules");
type Input = typeof import("../server/utils/budget-input");
type Cats = typeof import("../server/utils/categories");
type Groups = typeof import("../server/utils/groups");
type Client = typeof import("../server/utils/client");
let budget: Budget;
let rules: Rules;
let input: Input;
let cats: Cats;
let groups: Groups;
let client: Client;
let catA = 0;
let catB = 0;
let catC = 0;

const at = (iso: string) => Temporal.Instant.from(iso);
const DECEMBER = at("2026-12-15T10:00:00Z");

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as Error & { statusCode?: number };
  }
  throw new Error("expected a rejection");
};

const ctx = () => ({
  validIds: new Set([String(catA), String(catB), String(catC)]),
  defaultId: String(catA),
});

/** Runs operations the way a request does: read and validated, then applied. */
const run = (
  gid: string,
  operations: unknown[],
  userId = "u1",
  when: Temporal.Instant = DECEMBER,
) => budget.applyBudgetBatch(gid, input.readBudgetBatch({ operations }, ctx()), userId, when);

const query = async (sql: string, args: (string | number)[] = []) =>
  (await client.runtimeDb.$client.execute({ sql, args })).rows;

const entriesOf = async (gid: string) =>
  (await query(
    "SELECT month, kind, category, title, amount, rule_id FROM budget_entries WHERE group_id = ? ORDER BY month, created_at",
    [gid],
  )).map((r) => ({
    month: String(r.month),
    kind: String(r.kind),
    category: r.category === null ? null : Number(r.category),
    title: String(r.title),
    amount: Number(r.amount),
    ruleId: r.rule_id === null ? null : String(r.rule_id),
  }));

const ruleOf = async (gid: string) =>
  (await query("SELECT * FROM budget_rules WHERE group_id = ?", [gid]))[0];

let nextGroup = 0;
/** A fresh group with u1 as creator and u2 as member, so tests don't see each other's entries. */
async function newGroup(): Promise<string> {
  const gid = `r${++nextGroup}`;
  await client.runtimeDb.$client.batch(
    [
      `INSERT INTO groups (id, name, base_currency, created_at) VALUES ('${gid}','G','EUR',1)`,
      `INSERT INTO group_members (group_id, user_id, role) VALUES ('${gid}','u1','creator')`,
      `INSERT INTO group_members (group_id, user_id, role) VALUES ('${gid}','u2','member')`,
    ],
    "write",
  );
  return gid;
}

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
  rules = await import("../server/utils/budget-rules");
  input = await import("../server/utils/budget-input");
  cats = await import("../server/utils/categories");
  groups = await import("../server/utils/groups");
  const rows = await client.runtimeDb.$client.execute("SELECT id FROM categories ORDER BY position, id");
  [catA, catB, catC] = rows.rows.map((r) => Number(r.id)) as [number, number, number];
  await client.runtimeDb.$client.batch(
    [
      "INSERT INTO users (id, username, name, password_hash, created_at) VALUES ('u1','u1','U1','x',1)",
      "INSERT INTO users (id, username, name, password_hash, created_at) VALUES ('u2','u2','U2','x',1)",
      "INSERT INTO users (id, username, name, password_hash, created_at) VALUES ('u3','u3','U3','x',1)",
    ],
    "write",
  );
});

afterAll(async () => {
  await client.closeRuntimeDb();
  rmSync(work, { recursive: true, force: true });
});

describe("input", () => {
  it("makes an entry recurring only when asked with a real true", () => {
    const read = (extra: Record<string, unknown>) =>
      input.readBudgetBatch(
        { operations: [{ op: "create", kind: "income", month: "2026-12", amount: 1, ...extra }] },
        ctx(),
      )[0];
    expect(read({ recurring: true })).toMatchObject({ input: { recurring: true } });
    for (const value of [false, "true", 1, undefined, null]) {
      expect(read({ recurring: value })).toMatchObject({ input: { recurring: false } });
    }
  });

  it("validates a change to a rule", () => {
    const read = (body: Record<string, unknown>) => input.readBudgetRulePatch(body, ctx());
    expect(read({ title: "  Rent ", amount: 5.5, category: catB })).toEqual({
      title: "Rent",
      cents: 550,
      category: catB,
    });
    expect(() => read({})).toThrow("nothing_to_update");
    expect(() => read({ amount: 0 })).toThrow();
    expect(() => read({ amount: "1e400" })).toThrow();
    expect(() => read({ category: 99999 })).toThrow("bad_category");
  });
});

describe("making an entry recurring", () => {
  it("fills in every month from the entry's up to the current one", async () => {
    const gid = await newGroup();
    await run(gid, [
      { op: "create", kind: "expense", category: catA, month: "2026-09", amount: 700, title: "Rent", recurring: true },
    ]);
    const entries = await entriesOf(gid);
    expect(entries.map((e) => e.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(new Set(entries.map((e) => e.ruleId)).size).toBe(1);
    expect(entries.every((e) => e.ruleId !== null && e.amount === 70000 && e.title === "Rent" && e.category === catA)).toBe(true);
    expect(await ruleOf(gid)).toMatchObject({ start_month: "2026-09", generated_through: "2026-12", amount: 70000 });
  });

  it("makes just the entry for the current month, and nothing ahead of a future one", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 10, recurring: true }]);
    expect(await entriesOf(gid)).toHaveLength(1);
    const later = await newGroup();
    await run(later, [{ op: "create", kind: "income", month: "2027-05", amount: 10, recurring: true }]);
    expect(await entriesOf(later)).toHaveLength(1);
    expect(await ruleOf(later)).toMatchObject({ generated_through: "2027-05" });
  });

  it("has no limit on how far back it goes", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2000-01", amount: 1, recurring: true }]);
    // January 2000 to December 2026 is 27 years: more than one insert batch.
    expect(await entriesOf(gid)).toHaveLength(27 * 12);
  });

  it("turns an existing entry into a recurring one, keeping its title unless a new one is given", async () => {
    const gid = await newGroup();
    const [id] = await run(gid, [{ op: "create", kind: "expense", category: catB, month: "2026-11", amount: 5, title: "Gym" }]);
    await run(gid, [{ op: "update", id, amount: 6, recurring: true }]);
    const entries = await entriesOf(gid);
    expect(entries.map((e) => [e.month, e.amount, e.title])).toEqual([
      ["2026-11", 600, "Gym"],
      ["2026-12", 600, "Gym"],
    ]);
    expect(entries[0]!.ruleId).toBe(entries[1]!.ruleId);
  });

  it("does nothing more when an entry that already repeats is asked to, and refuses a missing entry", async () => {
    const gid = await newGroup();
    const [id] = await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }]);
    await run(gid, [{ op: "update", id, amount: 2, title: "Edited", recurring: true }]);
    expect(await query("SELECT id FROM budget_rules WHERE group_id = ?", [gid])).toHaveLength(1);
    // The entry took the edit; the rule it belongs to didn't.
    expect(await entriesOf(gid)).toMatchObject([{ amount: 200, title: "Edited" }]);
    expect(await ruleOf(gid)).toMatchObject({ amount: 100, title: "" });
    expect((await failure(run(gid, [{ op: "update", id: "nope", amount: 1, recurring: true }]))).statusCode).toBe(404);
  });

  it("creates nothing when another operation of the batch fails", async () => {
    const gid = await newGroup();
    await failure(
      run(gid, [
        { op: "create", kind: "income", month: "2026-10", amount: 1, recurring: true },
        { op: "delete", id: "missing" },
      ]),
    );
    expect(await entriesOf(gid)).toEqual([]);
    expect(await query("SELECT id FROM budget_rules WHERE group_id = ?", [gid])).toEqual([]);
  });

  it("lets any member do it, and refuses a stranger", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }], "u2");
    expect((await failure(run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }], "u3"))).statusCode).toBe(403);
  });
});

describe("generating", () => {
  it("adds the months that came due since, once, for every rule", async () => {
    const gid = await newGroup();
    await run(gid, [
      { op: "create", kind: "income", month: "2026-12", amount: 10, recurring: true },
      { op: "create", kind: "expense", category: catC, month: "2026-12", amount: 3, recurring: true },
    ]);
    expect(await rules.generateBudgetRules(DECEMBER)).toBe(0);
    const created = await rules.generateBudgetRules(at("2027-02-03T00:00:00Z"));
    expect(created).toBeGreaterThanOrEqual(4);
    const months = (await entriesOf(gid)).map((e) => e.month);
    expect(months.filter((m) => m === "2027-01")).toHaveLength(2);
    expect(months.filter((m) => m === "2027-02")).toHaveLength(2);
    // Running it again adds nothing.
    expect(await rules.generateBudgetRules(at("2027-02-03T00:00:00Z"))).toBe(0);
    expect(await entriesOf(gid)).toHaveLength(6);
  });

  it("does not bring back an entry that was deleted", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-11", amount: 10, recurring: true }]);
    const [november] = await query("SELECT id FROM budget_entries WHERE group_id = ? AND month = '2026-11'", [gid]);
    await run(gid, [{ op: "delete", id: String(november!.id) }]);
    await rules.generateBudgetRules(at("2027-01-02T00:00:00Z"));
    expect((await entriesOf(gid)).map((e) => e.month)).toEqual(["2026-12", "2027-01"]);
  });

  it("marks generated entries as recurring on the sheet, and manual ones and expenses not", async () => {
    const gid = await newGroup();
    await run(gid, [
      { op: "create", kind: "income", month: "2026-12", amount: 10, recurring: true },
      { op: "create", kind: "income", month: "2026-12", amount: 20 },
    ]);
    const sheet = await budget.getBudgetSheet(gid, "2026-12");
    expect(sheet.columns[0]!.cells.map((c) => [c.amount, c.recurring])).toEqual([[10, true], [20, false]]);
  });
});

describe("a rule and its entries stay apart", () => {
  it("leaves the rule alone when a generated entry is edited", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "expense", category: catA, month: "2026-11", amount: 50, title: "Gym", recurring: true }]);
    const [december] = await query("SELECT id FROM budget_entries WHERE group_id = ? AND month = '2026-12'", [gid]);
    await run(gid, [{ op: "update", id: String(december!.id), amount: 99, title: "Gym, one-off" }]);
    expect(await ruleOf(gid)).toMatchObject({ title: "Gym", amount: 5000 });
    const entries = await entriesOf(gid);
    expect(entries[1]).toMatchObject({ month: "2026-12", amount: 9900, title: "Gym, one-off" });
    // It is still linked, so the sheet still shows it as recurring.
    expect(entries[1]!.ruleId).toBe(entries[0]!.ruleId);
    // And the next month is generated from the rule, not from the edited entry.
    await rules.generateBudgetRules(at("2027-01-05T00:00:00Z"));
    expect((await entriesOf(gid)).at(-1)).toMatchObject({ month: "2027-01", amount: 5000, title: "Gym" });
  });

  it("changes only future entries when the rule is edited", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "expense", category: catA, month: "2026-11", amount: 50, title: "Gym", recurring: true }]);
    const [{ id }] = (await rules.listBudgetRules(gid)) as [{ id: string }];
    expect(await rules.updateBudgetRule(gid, id, { title: "Pool", cents: 7000, category: catB }, "u2")).toMatchObject({
      id,
      title: "Pool",
      amount: 70,
      category: String(catB),
    });
    // The two entries made so far are as they were.
    const before = await entriesOf(gid);
    expect(before.map((e) => [e.title, e.amount, e.category])).toEqual([
      ["Gym", 5000, catA],
      ["Gym", 5000, catA],
    ]);
    await rules.generateBudgetRules(at("2027-01-05T00:00:00Z"));
    expect((await entriesOf(gid)).at(-1)).toMatchObject({ month: "2027-01", title: "Pool", amount: 7000, category: catB });
  });

  it("keeps the entries when the rule is removed, and stops making more", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-11", amount: 10, recurring: true }]);
    const [{ id }] = (await rules.listBudgetRules(gid)) as [{ id: string }];
    expect(await rules.deleteBudgetRule(gid, id, "u1")).toBe(true);
    // The foreign key clears the link instead of refusing to delete.
    expect((await entriesOf(gid)).map((e) => e.ruleId)).toEqual([null, null]);
    // The generator runs for every group, so look at this group's entries, not the count.
    await rules.generateBudgetRules(at("2027-03-01T00:00:00Z"));
    expect(await entriesOf(gid)).toHaveLength(2);
    expect(await rules.deleteBudgetRule(gid, id, "u1")).toBe(false);
  });
});

describe("managing rules", () => {
  it("lists a group's rules in the API's shape", async () => {
    const gid = await newGroup();
    await run(gid, [
      { op: "create", kind: "expense", category: catB, month: "2026-10", amount: 12.5, title: "Gym", recurring: true },
      { op: "create", kind: "income", month: "2026-12", amount: 1000, title: "Salary", recurring: true },
    ]);
    expect((await rules.listBudgetRules(gid)).map(({ id: _id, ...rule }) => rule)).toEqual([
      { kind: "expense", category: String(catB), title: "Gym", amount: 12.5, startMonth: "2026-10" },
      { kind: "income", category: null, title: "Salary", amount: 1000, startMonth: "2026-12" },
    ]);
    expect(await rules.listBudgetRules(await newGroup())).toEqual([]);
  });

  it("lists rules made in one batch in the batch's order", async () => {
    const gid = await newGroup();
    const titles = Array.from({ length: 10 }, (_, i) => `Rule ${i}`);
    const [id] = await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, title: titles[9] }]);
    await run(gid, [
      ...titles.slice(0, 9).map((title) => ({ op: "create", kind: "income", month: "2026-12", amount: 1, title, recurring: true })),
      { op: "update", id, amount: 1, recurring: true },
    ]);
    expect((await rules.listBudgetRules(gid)).map((r) => r.title)).toEqual(titles);
  });

  it("only reaches rules of its own group, for members", async () => {
    const gid = await newGroup();
    const other = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }]);
    const [{ id }] = (await rules.listBudgetRules(gid)) as [{ id: string }];
    expect(await rules.updateBudgetRule(other, id, { title: "x" }, "u1")).toBeNull();
    expect(await rules.deleteBudgetRule(other, id, "u1")).toBe(false);
    expect((await failure(rules.updateBudgetRule(gid, id, { title: "x" }, "u3"))).statusCode).toBe(403);
    expect((await failure(rules.deleteBudgetRule(gid, id, "u3"))).statusCode).toBe(403);
    expect(await rules.updateBudgetRule(gid, "missing", { title: "x" }, "u1")).toBeNull();
  });

  it("doesn't give an income a category", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }]);
    const [{ id }] = (await rules.listBudgetRules(gid)) as [{ id: string }];
    expect((await failure(rules.updateBudgetRule(gid, id, { category: catA }, "u1"))).statusCode).toBe(400);
    expect(await rules.updateBudgetRule(gid, id, { cents: 200 }, "u1")).toMatchObject({ amount: 2 });
  });
});

describe("what else a rule touches", () => {
  it("moves a rule to the other category when its category is deleted", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "expense", category: catC, month: "2026-12", amount: 4, recurring: true }]);
    await cats.deleteCategoryMigrating(catC, catA);
    expect((await ruleOf(gid))!.category).toBe(catA);
    expect((await entriesOf(gid))[0]!.category).toBe(catA);
  });

  it("freezes the base currency of a group that has only a rule", async () => {
    const gid = await newGroup();
    expect(await groups.holdsMoney(gid)).toBe(false);
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }]);
    await client.runtimeDb.$client.execute({ sql: "DELETE FROM budget_entries WHERE group_id = ?", args: [gid] });
    expect(await groups.holdsMoney(gid)).toBe(true);
  });

  it("removes a group's rules with the group", async () => {
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-11", amount: 1, recurring: true }]);
    await client.runtimeDb.$client.execute({ sql: "DELETE FROM groups WHERE id = ?", args: [gid] });
    expect(await query("SELECT id FROM budget_rules WHERE group_id = ?", [gid])).toEqual([]);
    expect(await query("SELECT id FROM budget_entries WHERE group_id = ?", [gid])).toEqual([]);
  });
});

describe("which month it is is the server's time zone's", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  // 23:30 on 31 December in UTC: already 1 January in Madrid.
  const newYear = at("2026-12-31T23:30:00Z");
  const months = async (gid: string) => (await entriesOf(gid)).map((e) => e.month);

  it("counts the month in UTC when TZ is UTC", async () => {
    process.env.TZ = "UTC";
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }], "u1", newYear);
    expect(await months(gid)).toEqual(["2026-12"]);
    await rules.generateBudgetRules(newYear);
    expect(await months(gid)).toEqual(["2026-12"]);
  });

  it("counts the month in Madrid when TZ is Europe/Madrid, so January is due", async () => {
    process.env.TZ = "Europe/Madrid";
    const gid = await newGroup();
    await run(gid, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }], "u1", newYear);
    // Making the rule already fills in the month that has begun there.
    expect(await months(gid)).toEqual(["2026-12", "2027-01"]);
    // And the hourly job does the same for a rule made earlier.
    process.env.TZ = "UTC";
    const earlier = await newGroup();
    await run(earlier, [{ op: "create", kind: "income", month: "2026-12", amount: 1, recurring: true }], "u1", newYear);
    expect(await months(earlier)).toEqual(["2026-12"]);
    process.env.TZ = "Europe/Madrid";
    await rules.generateBudgetRules(newYear);
    expect(await months(earlier)).toEqual(["2026-12", "2027-01"]);
  });
});
