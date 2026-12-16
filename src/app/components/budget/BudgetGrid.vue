<script setup lang="ts">
import {
  INCOME_COLUMN,
  type BudgetBatchOp,
  type BudgetSheet,
} from "../../../shared/budget";
import { fmt, translatedTitle, type Category } from "~/utils/format";
import { useGridRangeActions } from "~/composables/useGridRangeActions";
import { useGridSelection } from "~/composables/useGridSelection";
import { parseAmount } from "~/utils/budget-amount";
import {
  ARROW_MOVES,
  createOp,
  gridCells,
  inRect,
  type GridCell,
} from "~/utils/budget-grid";

const props = defineProps<{
  sheet: BudgetSheet;
  categories: Category[];
  currency: string;
}>();

const emit = defineEmits<{
  batch: [operations: BudgetBatchOp[]];
  editExpense: [id: string];
  error: [message: string];
}>();

const { t, locale } = useI18n();

interface Header {
  key: string;
  label: string;
  icon: string;
}

/** A cell as displayed: its data plus where it stands in the selection. */
interface Cell extends GridCell {
  active: boolean;
  inRange: boolean;
  cutMark: boolean;
}

const headers = computed<Header[]>(() =>
  props.sheet.columns.map((column) => {
    if (column.key === INCOME_COLUMN) return { key: column.key, label: t("budget.income"), icon: "💰" };
    const category = props.categories.find((c) => String(c.id) === column.key);
    return {
      key: column.key,
      label: category ? translatedTitle(category, locale.value) : "?",
      icon: category?.icon ?? "",
    };
  }),
);

/**
 * Amounts added to a column that the server has not sent back yet. They are
 * shown right away, so typing can go on while the sheet reloads, and dropped
 * when the new sheet arrives.
 */
const pending = ref<Record<string, number[]>>({});

const cells = computed(() => gridCells(props.sheet.columns, pending.value));
const rowCount = computed(() => cells.value.length);
const colCount = computed(() => props.sheet.columns.length);

/** Whether a column's editor opens to the left, so it stays on screen in the last columns. */
const endAligned = computed(() =>
  props.sheet.columns.map((_, col) => col >= colCount.value - 2 && col > 1),
);

function cellAt(col: number, row: number): GridCell | undefined {
  return cells.value[row]?.[col];
}

const table = ref<HTMLTableElement | null>(null);

/** What is being edited: the popup (Enter, right click) or an input in the cell (typing). */
const edit = ref<{ mode: "popup" | "inline"; cell: GridCell } | null>(null);

const selection = useGridSelection({
  table,
  rowCount,
  colCount,
  columnLengths: computed(() =>
    props.sheet.columns.map((column) => column.cells.length + (pending.value[column.key]?.length ?? 0)),
  ),
  isFilled: (point) => cellAt(point.col, point.row)?.amount != null,
});
const { active, range, hasRange, clamp, select } = selection;

const rangeActions = useGridRangeActions({
  table,
  sheet: () => props.sheet,
  currency: () => props.currency,
  range,
  rowCount,
  cellAt,
  busy: () => !!edit.value,
  selectRange: selection.setRange,
  emitBatch: (operations) => emit("batch", operations),
  emitError: (message) => emit("error", message),
});

const rows = computed<Cell[][]>(() =>
  cells.value.map((line) =>
    line.map((cell) => ({
      ...cell,
      active: active.value?.col === cell.col && active.value.row === cell.row,
      inRange: hasRange.value && !!range.value && inRect(range.value, cell.col, cell.row),
      cutMark: !!cell.id && rangeActions.cutIds.value.has(cell.id),
    })),
  ),
);

const totals = computed(() =>
  props.sheet.columns.map((column) => ({
    key: column.key,
    text: column.total === 0 ? "-" : fmt(column.total, props.currency),
  })),
);

/** Keeps the keyboard on the grid, so the arrows keep moving the selection. */
function focusTable() {
  void nextTick(() => table.value?.focus({ preventScroll: true }));
}

/**
 * Saves an amount into a cell: updates its entry, or adds one in its column.
 * `recurring` makes the entry repeat every month.
 */
function saveCell(target: GridCell, amount: number, title?: string, recurring = false) {
  if (target.id) {
    emit("batch", [
      {
        op: "update",
        id: target.id,
        amount,
        ...(title !== undefined && { title }),
        ...(recurring && { recurring }),
      },
    ]);
    return;
  }
  pending.value = { ...pending.value, [target.key]: [...(pending.value[target.key] ?? []), amount] };
  emit("batch", [createOp(target.key, props.sheet.month, amount, title, recurring)]);
}

function isPopup(cell: GridCell): boolean {
  return edit.value?.mode === "popup" && edit.value.cell.col === cell.col && edit.value.cell.row === cell.row;
}

function isInline(cell: GridCell): boolean {
  return edit.value?.mode === "inline" && edit.value.cell.col === cell.col && edit.value.cell.row === cell.row;
}

// ---------------------------------------------------------------------------
// The edit popup (Enter, right click)
// ---------------------------------------------------------------------------

const draftAmount = ref("");
const draftTitle = ref("");
const draftRecurring = ref(false);
const amountInput = ref<HTMLInputElement[] | HTMLInputElement | null>(null);

async function startPopup(cell: GridCell) {
  edit.value = { mode: "popup", cell };
  draftAmount.value = cell.amount === null ? "" : String(cell.amount).replace(".", ",");
  draftTitle.value = cell.title;
  draftRecurring.value = false;
  await nextTick();
  const el = Array.isArray(amountInput.value) ? amountInput.value[0] : amountInput.value;
  el?.focus({ preventScroll: true });
  el?.select();
}

/** The edit menu of a cell: the editor for manual entries, the expense form for expenses. */
function openMenu(cell: GridCell, keepRange = false) {
  const inSelection =
    keepRange && hasRange.value && !!range.value && inRect(range.value, cell.col, cell.row);
  if (!inSelection) select(cell.col, cell.row);
  if (cell.readOnly && cell.id) emit("editExpense", cell.id);
  else if (cell.canEdit) void startPopup(cell);
}

function onContextMenu(event: MouseEvent, cell: Cell) {
  if (!cell.readOnly && !cell.canEdit) return;
  event.preventDefault();
  openMenu(cell, true);
}

function onCellMouseDown(event: MouseEvent, cell: Cell) {
  if (!isPopup(cell)) selection.pressCell(event, cell);
}

function cancel() {
  edit.value = null;
  focusTable();
}

function save() {
  const current = edit.value;
  if (current?.mode !== "popup") return;
  const amount = parseAmount(draftAmount.value, locale.value);
  if (amount === null) {
    emit("error", t("budget.invalidAmount"));
    return;
  }
  edit.value = null;
  saveCell(current.cell, amount, draftTitle.value.trim(), draftRecurring.value);
  focusTable();
}

function remove() {
  const current = edit.value;
  edit.value = null;
  if (current?.cell.id) emit("batch", [{ op: "delete", id: current.cell.id }]);
  focusTable();
}

function onEditorKeydown(event: KeyboardEvent) {
  // The popup is inside the grid: left to bubble, the key would reach the grid's
  // own handler once the popup is closed (Enter would open it again).
  event.stopPropagation();
  if (event.key === "Enter" && (event.target as Element).tagName === "INPUT") {
    event.preventDefault();
    save();
  } else if (event.key === "Escape") {
    event.preventDefault();
    cancel();
  }
}

/** Whether a click landed on a scrollbar of `area`, which is not a click on the page. */
function onScrollbar(event: PointerEvent, area: Element): boolean {
  const box = area.getBoundingClientRect();
  return event.clientX - box.left >= area.clientWidth || event.clientY - box.top >= area.clientHeight;
}

/**
 * Clicking anywhere outside the open editor closes it without saving, and
 * clicking outside the table (and any form opened over it) clears the selection.
 */
function onPointerDown(event: PointerEvent) {
  const target = event.target instanceof Element ? event.target : null;
  if (edit.value?.mode === "popup" && !target?.closest(".editing")) edit.value = null;
  const area = table.value?.parentElement;
  if (!target || !table.value || table.value.contains(target)) return;
  // A form opened from a cell (the expense form) keeps the selection it was opened from.
  if (target.closest(".overlay")) return;
  if (target === area && onScrollbar(event, area)) return;
  selection.reset();
}

onMounted(() => document.addEventListener("pointerdown", onPointerDown));
onUnmounted(() => document.removeEventListener("pointerdown", onPointerDown));

// ---------------------------------------------------------------------------
// Typing in a selected cell edits its amount in place; the title is kept.
// ---------------------------------------------------------------------------

const inlineDraft = ref("");
const inlineInput = ref<HTMLInputElement[] | HTMLInputElement | null>(null);

async function startInline(cell: GridCell, typed: string) {
  select(cell.col, cell.row);
  edit.value = { mode: "inline", cell };
  inlineDraft.value = typed;
  await nextTick();
  const el = Array.isArray(inlineInput.value) ? inlineInput.value[0] : inlineInput.value;
  el?.focus({ preventScroll: true });
}

function cancelInline() {
  if (edit.value?.mode !== "inline") return;
  edit.value = null;
  focusTable();
}

/**
 * Saves the in-place edit. `keepOpen` leaves an invalid amount in the input
 * for the user to fix (Enter, arrows); otherwise it is dropped (the click
 * that left the cell has already taken the focus). Returns whether the edit
 * ended, and so whether the selection may move on.
 */
function commitInline(keepOpen: boolean): boolean {
  const current = edit.value;
  if (current?.mode !== "inline") return false;
  const blank = inlineDraft.value.trim() === "";
  const amount = blank ? null : parseAmount(inlineDraft.value, locale.value);
  if (!blank && amount === null) {
    emit("error", t("budget.invalidAmount"));
    if (keepOpen) return false;
  }
  edit.value = null;
  // The title of an existing entry is left as it is.
  if (amount !== null) saveCell(current.cell, amount);
  return true;
}

function onInlineKeydown(event: KeyboardEvent) {
  event.stopPropagation();
  const move = ARROW_MOVES[event.key];
  if (event.key === "Escape") {
    event.preventDefault();
    cancelInline();
  } else if (event.key === "Enter" || move) {
    event.preventDefault();
    const at = edit.value?.cell;
    if (!commitInline(true) || !at) return;
    if (!move) {
      // The cell below a new entry is the next free one, shown right away.
      select(at.col, at.row + 1);
    } else {
      const to = clamp({ col: at.col + move[0], row: at.row + move[1] });
      select(to.col, to.row);
    }
    focusTable();
  }
}

function onInlineBlur() {
  if (commitInline(false)) focusTable();
}

// ---------------------------------------------------------------------------
// Keys of the grid itself
// ---------------------------------------------------------------------------

function onTableKeydown(event: KeyboardEvent) {
  if (edit.value) return;
  if (selection.handleKey(event)) return;
  if (event.key === "Escape") {
    rangeActions.clearCut();
    return;
  }

  const cell = active.value ? cellAt(active.value.col, active.value.row) : undefined;
  const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
  if (/^[\d.,]$/.test(event.key) && plain) {
    if (cell?.canEdit) {
      event.preventDefault();
      void startInline(cell, event.key);
    }
  } else if (event.key === "Delete") {
    event.preventDefault();
    rangeActions.deleteRange();
  } else if (event.key === "Enter" && cell) {
    event.preventDefault();
    openMenu(cell);
  }
}

watch(
  () => props.sheet.month,
  () => {
    edit.value = null;
    selection.reset();
    rangeActions.clearCut();
  },
);

// A new sheet has what was waiting for the server.
watch(
  () => props.sheet,
  () => {
    pending.value = {};
  },
);
</script>

<template>
  <table
    ref="table"
    class="sheet-table budget-grid"
    tabindex="0"
    @keydown="onTableKeydown"
  >
    <thead>
      <tr>
        <th class="rownum"></th>
        <th
          v-for="(header, col) in headers"
          :key="header.key"
          @mousedown="selection.pressColumn($event, col)"
          @mouseenter="selection.enterColumn(col)"
        >
          <span v-if="header.icon" class="head-icon">{{ header.icon }}</span>
          {{ header.label }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(row, index) in rows" :key="index">
        <th class="rownum">{{ index + 1 }}</th>
        <td
          v-for="cell in row"
          :key="cell.key"
          class="cell"
          :class="{
            'read-only': cell.readOnly,
            selected: cell.active,
            'in-range': cell.inRange,
            'cut-mark': cell.cutMark,
            editing: isPopup(cell),
          }"
          :data-cell="`${cell.row}-${cell.col}`"
          :title="cell.title || undefined"
          @mousedown="onCellMouseDown($event, cell)"
          @mouseenter="selection.enterCell(cell)"
          @contextmenu="onContextMenu($event, cell)"
        >
          <span
            v-if="cell.recurring"
            class="repeat-mark"
            role="img"
            :aria-label="t('budget.recurring')"
            >↻</span
          >
          <span v-if="cell.amount !== null" :class="{ hidden: isInline(cell) }">{{
            fmt(cell.amount, currency)
          }}</span>
          <input
            v-if="isInline(cell)"
            ref="inlineInput"
            v-model="inlineDraft"
            class="inline-input"
            inputmode="decimal"
            autocomplete="off"
            :aria-label="t('budget.amount')"
            @keydown="onInlineKeydown"
            @blur="onInlineBlur"
            @mousedown.stop
          />
          <div
            v-if="isPopup(cell)"
            class="editor"
            :class="{ 'align-end': endAligned[cell.col] }"
            @mousedown.stop
            @contextmenu.stop
            @keydown="onEditorKeydown"
          >
            <label>
              {{ t("budget.amount") }}
              <input
                ref="amountInput"
                v-model="draftAmount"
                inputmode="decimal"
                autocomplete="off"
              />
            </label>
            <label>
              {{ t("budget.entryTitle") }}
              <input
                v-model="draftTitle"
                maxlength="80"
                autocomplete="off"
              />
            </label>
            <label v-if="!cell.recurring" class="check">
              <input v-model="draftRecurring" type="checkbox" />
              {{ t("budget.repeatMonthly") }}
            </label>
            <p v-else class="hint">{{ t("budget.repeatNote") }}</p>
            <div class="editor-actions">
              <button v-if="cell.id" class="btn btn-sm btn-danger" @click="remove">
                {{ t("budget.delete") }}
              </button>
              <button class="btn btn-sm" @click="cancel">{{ t("budget.cancel") }}</button>
              <button class="btn btn-sm btn-accent" @click="save">{{ t("budget.save") }}</button>
            </div>
          </div>
        </td>
      </tr>
    </tbody>
    <tfoot>
      <tr>
        <th class="rownum"></th>
        <td v-for="column in totals" :key="column.key">{{ column.text }}</td>
      </tr>
    </tfoot>
  </table>
</template>

<style scoped>
.budget-grid {
  outline: none;
}
.head-icon {
  margin-right: 4px;
}
.rownum {
  position: sticky;
  left: 0;
  z-index: 2;
  background: var(--bg-sunken);
  color: var(--ink-faint);
  font-weight: 500;
  font-size: 11.5px;
  text-align: center;
}
thead .rownum {
  z-index: 4;
}
.cell {
  position: relative;
  text-align: right;
  user-select: none;
  /* Keeps a selected cell clear of the sticky header, row numbers and totals. */
  scroll-margin: 2.5em 3em 3em 3em;
}
.cell:nth-child(odd) {
  background: var(--accent-bg);
}
.cell.in-range {
  background: color-mix(in srgb, var(--accent) 28%, var(--bg-elevated));
}
.cell.read-only {
  color: var(--ink-soft);
  font-style: italic;
}
.cell.cut-mark {
  outline: 2px dashed var(--ink-soft);
  outline-offset: -2px;
}
.cell.selected {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.cell.selected.in-range {
  background: var(--bg-elevated);
}
/* Fills the cell without taking part in its layout, so the column keeps its width. */
.inline-input {
  position: absolute;
  inset: 0;
  width: 100%;
  border: 0;
  outline: 0;
  padding: 0 8px;
  background: var(--bg-elevated);
  color: var(--ink);
  font: inherit;
  text-align: right;
}
.hidden {
  visibility: hidden;
}
/* Absolutely positioned, so the editor never changes the width of its column. */
.editor {
  position: absolute;
  top: 100%;
  left: 0;
  z-index: 6;
  /* As wide as its content, up to a limit; longer text wraps inside instead of spilling out. */
  width: max-content;
  max-width: min(24em, 92vw);
  /* The table cell it sits in does not wrap, and that is inherited. */
  white-space: normal;
  display: flex;
  flex-direction: column;
  gap: 0.6em;
  padding: 0.75em;
  text-align: left;
  font-style: normal;
  background: var(--bg-elevated);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  color: var(--ink);
  user-select: auto;
  cursor: default;
}
.editor.align-end {
  left: auto;
  right: 0;
}
.editor label {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
  font-size: 0.9em;
  color: var(--ink-soft);
}
.editor input:not([type="checkbox"]) {
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  padding: 0.35em 0.6em;
}
.editor .check {
  flex-direction: row;
  align-items: center;
  gap: 0.5em;
}
.editor .hint {
  margin: 0;
  font-size: 0.85em;
  color: var(--ink-faint);
}
.repeat-mark {
  position: absolute;
  left: 6px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  font-style: normal;
  color: var(--ink-faint);
}
.editor-actions {
  display: flex;
  gap: 0.5em;
  justify-content: flex-end;
}
.editor-actions .btn {
  white-space: nowrap;
}
.editor-actions .btn-danger {
  margin-right: auto;
}
tfoot td,
tfoot th {
  position: sticky;
  bottom: 0;
  z-index: 3;
  background: var(--bg-elevated);
  border-top: 2px solid var(--accent);
  font-weight: 700;
  text-align: right;
}
tfoot .rownum {
  z-index: 4;
  background: var(--bg-sunken);
}
</style>
