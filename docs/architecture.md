# Architecture

Pachas is a Nuxt 4 / Vue 3 single-page app (`ssr: false`) with Nitro API routes
and a local SQLite database. Spanish is the default UI language; English is
also available.

## Source layout

- `src/app/` — pages, components, composables, assets, and client utilities.
- `src/server/api/` — API routes.
- `src/server/middleware/` — request guard (body size, same-origin writes).
- `src/server/plugins/` — startup checks, database init, recurring-expense
  schedule, response headers.
- `src/server/utils/` — database access, validation, permissions, and domain logic.
- `src/shared/` — logic shared by browser and server: money helpers and split
  calculations.
- `src/i18n/` — locale messages.
- `src/scripts/` — migration/seed entrypoint, `make-admin`, and test-data cleanup.
- `src/tests/` — unit, property, migration, and API contract tests.
- `src/` also contains the package manifests and Nuxt/TypeScript/Vitest config.

## Server-owned money

The browser sends the user's selections (split type, participants, typed
values, the amount and rate); the server computes and validates every persisted
amount, including the base-currency amount. `src/shared/splits.ts` is used for
previews and server-side calculation, so the two cannot drift. Settlement
allocations and Splitwise imports are likewise derived or re-parsed on the server;
a payment's amount is a selection that the server validates against the balances.

Money is stored as **integer cents** (`src/shared/money.ts`). The API speaks
decimal units; `src/server/utils/groups.ts` converts at the database boundary.
Everything has two decimals: what people type (amounts, item prices, exact
splits) and what the server derives (the base-currency amount, shares, balances,
settlements). A converted total is rounded to the cent (10 USD × 0.9213 = 9.21 €).
A group's base currency is fixed once it has expenses, budget entries or recurring
entries, because each expense stores a base-currency amount and a budget entry or
rule is bare cents in it.

Shares are whole cents: 10 ÷ 3 = 3.34 / 3.33 / 3.33 and 10.01 ÷ 2 = 5.01 / 5.00.
Leftover cents go to the largest remainders (so 8.867 rounds up and 8.893 down),
and remainders that tie (all of an equal split) are awarded **round-robin**. The
group keeps a cursor (`groups.rounding_cursor`) into its members sorted by id
(`roundingRing`); the person at the cursor, then the next ones, get the extra
cent, and the cursor moves past the last tie-break winner, so over time everyone
gets the same number of extra cents. Shares always sum to the total exactly.

The cursor only moves inside the group write transaction: when an expense is
created or a recurring occurrence is generated. Editing an expense recomputes
its shares with the current cursor but does not move it, so re-saving an expense
recomputes it with the current rule. The client receives `roundingCursor` with the
group so previews show what the server will store.

History: amounts were stored in mills (thousandths) for a while (migration
`0008`). Migration `0010` went back to cents: every stored amount was divided by 10
(rounded half up), and the shares of each expense, the allocations of each
settlement and the splits of each recurring template were reallocated, with the same
largest-remainder rule, so they still sum exactly to their rounded total. Exact
half-cent ties alternate between the lower and higher user id from one expense to
the next. Groups with recorded settlements were rounded too, so their balances
can have moved by a few cents and a settled debt can leave a cent-sized residual.

## Title → category links

A site admin can link an expense title to a category (admin screen, "Title
links" tab). A link is global: one normalised title maps to one category, and a
category can have many titles. Only the normalised title is stored and shown
(`normalizeText` in `src/shared/text.ts`: lower-case, no accents, single
spaces) and incoming titles are compared in that form; a link matches when its
title appears in the expense title as whole words (the longest matching link
wins); the matcher in `src/shared/category-links.ts` is used by both
the browser and the server. Deleting a category re-points its links to the
category its expenses move to, instead of letting `ON DELETE CASCADE` drop them.

Links are applied in two places. In the expense and recurring-template forms the
category follows the title as the user types (a linked title selects its
category, a title with no link returns to General), until they pick a category
themselves; editing never changes a stored category on open, and the server does
not override the category it is sent. The Splitwise import resolves each row on
the server: a linked title wins over the CSV category mapping.

## Default category

An expense's (and a recurring template's) `category` is a foreign key to
`categories.id`, `ON DELETE RESTRICT`: a category in use cannot be deleted, so the
admin delete route first moves its expenses, templates and title links to another
category. The API still speaks string ids; `groups.ts` converts at the database
boundary.

New forms start in the default category: the one titled "General", or the first
if an admin has renamed it (`defaultCategory` in `src/shared/categories.ts`, used
by the browser and by `loadCategoryContext` on the server). On every expense and
recurring route a missing or empty category becomes the default and an unknown id
is a 400 `bad_category`. Splitwise imports use the default when a row has neither
a title link nor a mapped CSV category.

## Recurring expenses

A recurring expense is a template (weekly, monthly or yearly, with a start date
and optional inclusive end date). `src/server/plugins/recurring.ts` runs
`generateRecurringExpenses` at startup and hourly; creating a template also
generates anything already due. Each template records `generated_through`, and
generated expenses carry `recurring_id` with a unique `(recurring_id, date)`
index, so occurrences are created exactly once. Dates are calendar dates in the
server's time zone (`TZ`, UTC when unset); monthly/yearly schedules clamp to the
end of short months. Editing a template affects future occurrences only. A
template keeps the split selection (`split_input`: participants and typed
values), and every occurrence recomputes its shares from it with the group's
round-robin cursor, so the extra cent rotates between occurrences. Templates
saved before `split_input` existed keep copying their stored split until they
are edited. An occurrence whose payer or participants are no longer group
members is skipped and logged.

## Group page data flow

The group page polls `GET /api/groups/:gid/summary` (group, expenses,
settlements, and the settlement plan). Every write to a group runs through
`lockGroup`, which bumps `groups.version`; the summary's ETag is that version,
so unchanged polls get an empty `304`. Polling backs off while nothing changes
and pauses while the tab is hidden. The settlement plan is cached per group
version on the server.

From 768px wide the Expenses tab shows the net balances in a column inside the
usual page width (`NetBalances`, shared with the Balances tab), using the free
space in the list rows. The column is only as wide as its content (capped at
200px) and the list takes the rest. It reuses the balances already polled from
`/summary`, so it needs no extra request.

## Budget

`/g/:id/budget` is a full-screen, spreadsheet-style page (a body class lifts the
640px column limit). Each month is a sheet: a first "Income" column, then one
column per category, a cell per entry and a totals row. The "Recap" tab has one
row per month (income, every category, expenses, balance) and is read-only;
clicking a row opens that month's sheet.

A sheet combines two sources. **Split expenses** are the group's expenses in
that month (`substr(date, 1, 7)`), by category, at their full `amount_base`
(not a member's share); settlements are not counted. They are read-only here.
**Manual entries** (`budget_entries`) are incomes and extra expenses that never
touch balances. They are in the group's base currency, in cents, and keyed by a
`YYYY-MM` month; an expense entry has a category (`ON DELETE RESTRICT`, moved by
`deleteCategoryMigrating` like expenses), an income has none. Any member can
add, edit or delete any entry.

A manual entry can **repeat every month**. Ticking "Repeat every month" in an
entry's popup (or sending `recurring: true` with its batch operation) creates a
rule (`budget_rules`: kind, category, title, amount, start month,
`generated_through`) and links the entry to it. The rule then owes one ordinary
`budget_entries` row for every later month, up to the current one: ticking an
entry in a past month fills in every month since, with no limit on how far back.
`server/utils/budget-rules.ts` creates the entries that came due at startup and
hourly (inside `plugins/recurring.ts`, months counted in the server's time zone
like the group's recurring expenses), with a unique index on `(rule_id, month)`
so a repeated run adds nothing. Entries and rule stay apart: editing or deleting
a generated entry never reaches the rule, and a deleted one is not brought back;
editing a rule only changes the entries created after it; removing a rule keeps
every entry (`rule_id` is cleared). The "Recurring" button next to the balance
opens `BudgetRulesModal.vue`, where members change a rule's title, category and
amount or remove it (two clicks), and entries that belong to a rule show a ↻.

The grid (`BudgetGrid.vue`, with `useGridSelection` for selection and navigation and
`useGridRangeActions` for delete, copy, cut and paste; their logic that needs no DOM
lives in `app/utils/budget-grid.ts`, `budget-clipboard.ts` and `budget-amount.ts`)
follows Excel's keyboard and mouse model: left click and arrows select,
Shift and dragging select a range, Ctrl+arrow, Home, End, Ctrl+Home/End and
PageUp/PageDown navigate, typing edits the amount in place, Enter or right click
opens the edit popup, Delete clears manual entries, and Ctrl+C/X/V use the system
clipboard as tab-separated text (amounts only), so blocks can be exchanged with
Excel. A paste, cut or delete that would touch a group expense, or a paste that
has a cell that isn't a positive amount or doesn't fit, is cancelled whole. A cut
removes its entries only when it is pasted.

The page sends the writes one after another, so entries keep the order they were
typed in, and reloads the sheet once the last one has finished. Until then an amount
just added to a column is shown by the grid itself, so typing can go on without
waiting for the server. A failed write shows a message by status (an entry that no
longer exists, no permission, or a general one) and still reloads the sheet. A batch
holds at most 100 changes, so a paste, cut or range delete that needs more is
refused up front with a message.

The server computes every total (`shared/budget.ts` in cents, converted to
decimals in `server/utils/budget.ts`); the browser only displays them. The view
does not poll and has no ETag: `GET /budget` returns only the months with data,
`GET /budget?month=` one sheet, `GET /budget/recap` the recap, each fetched when
its tab opens and again after the user's own writes. The current month is always
a tab and the default one.

## Database and startup

`src/server/db/schema.ts` is the schema source of truth. Generate migrations
with `pnpm db:generate` (see [verification](./verification.md)). Production
startup and the dev entrypoint run `scripts/migrate.mjs`, which applies pending
migrations (with foreign-key enforcement disabled around each migration and a
`foreign_key_check` before commit, as SQLite's table-rebuild procedure
requires) and idempotent category seeds before serving.

The runtime uses `drizzle-orm/libsql` with `DATABASE_PATH` (default
`/data/pachas.sqlite`) in WAL mode with a busy timeout; the connection is
checkpointed and closed on shutdown. The server refuses to start if
`SESSION_SECRET` is missing, shorter than 32 bytes, or the `.env.example`
placeholder.

## Route map

All routes are under `/api`. Everything except `health`, `config`, `login`,
`register`, and `logout` requires a session.

- Session: `POST /login`, `POST /logout`, `POST /register`, `GET /me`,
  `PATCH /me` (name, language, theme, password).
- Public: `GET /health`, `GET /config` (whether registration is open).
- Users: `GET /users/search?q=` (3+ characters). Group responses carry each
  member's name, username and color, sorted by name, so the client needs no
  separate profile lookup.
- Categories: `GET /categories`; site admin: `POST /categories`,
  `PATCH /categories/:id`, `DELETE /categories/:id` (moves expenses and
  recurring templates to another category).
- Category links: `GET /category-links` (any signed-in user); site admin:
  `POST /category-links`, `PATCH /category-links/:id`, `DELETE /category-links/:id`.
- Site admin: `GET /admin/overview` (counts, users, groups).
- Groups: `GET|POST /groups`; `GET|PATCH|DELETE /groups/:gid`;
  `GET /groups/:gid/summary`.
- Members: `POST /groups/:gid/members`; `PATCH|DELETE /groups/:gid/members/:uid`
  (role change, removal or leaving).
- Expenses: `GET|POST /groups/:gid/expenses`;
  `GET|PATCH|DELETE /groups/:gid/expenses/:eid`.
- Settlements: `GET|POST /groups/:gid/settlements`;
  `GET /groups/:gid/settlements/plan`; `DELETE /groups/:gid/settlements/:sid`.
- Recurring: `GET|POST /groups/:gid/recurring`;
  `PATCH|DELETE /groups/:gid/recurring/:rid`.
- Import: `POST /groups/:gid/import/analyze` (dry run),
  `POST /groups/:gid/import` (multipart CSV upload).
- Budget: `GET /groups/:gid/budget` (the list of months with data, or one sheet
  with `?month=YYYY-MM`), `GET /groups/:gid/budget/recap`;
  `POST /groups/:gid/budget-entries/batch` (up to 100 creates, updates and
  deletes, applied together or not at all, answering with the ids it created; it
  is the only write route for entries, so every edit, paste, cut and delete in
  the grid goes through it, and its `recurring` option starts a rule);
  `GET /groups/:gid/budget-rules`, `PATCH|DELETE /groups/:gid/budget-rules/:rid`
  (the recurring rules: listing, editing and removing them).

## Settlement and import details

Settlement plans can use group-net transfers allocated through the debt graph
or direct pairwise debts. A member involved in the selected plan cannot leave or
be removed until clear.

### Payments

A payment is any positive amount (rounded to the cent) between two members, not
only a suggested transfer, under two rules that depend only on the payer and the
receiver, never on who records it (`src/shared/payment-rules.ts`, applied by the
server and by the form):

- The payer owes money: a negative balance, or a suggested payment to make
  (`owesMoney`).
- The receiver is owed, and the amount is at most what they are owed: their net
  balance, or the suggested payment between the two if larger (`maxPaymentCents`).

A payment can't be made to someone who is not owed anything. To
hand over money that creates a debt, the modal has a second mode, **Lend**: a loan
(`kind: "loan"` in `POST /settlements`, default `"payment"`) needs an explicit
amount, skips both rules above and goes through the same allocation, so it becomes
a debt from the borrower to the lender. It is stored as an ordinary settlement and
shows in history as "X paid Y"; the same permission applies (the lender, the
borrower, or a group creator/admin records it). In the
modal, picking a suggested payment settles its whole debt (no amount is sent);
"Another payment" opens the pair pickers and an amount field, and previews the
real balances of payer and receiver (a payment moves exactly its amount from the
receiver's balance to the payer's). A request with no amount settles the whole
suggested debt for that pair.

The server allocates the payment (`allocateAnyPayment`). In simplified mode it
first clears debt along the existing paths from payer to receiver, so partial
payments leave no stale cycles, and only the excess (an over-payment, or a pair
with no path) is recorded as one direct `payer → receiver` allocation, which turns
into a debt the other way. In pairwise mode it is always that single direct
allocation and third parties' debts are untouched. Deleting the payment reverts it.

### Imports

Splitwise member columns contain **net balances** (the
payer's portion is already deducted), not raw shares. Imported rows must be in
the group's base currency, have real calendar dates, and their shares must sum
to the cost exactly; an import is capped at 20,000 rows.
