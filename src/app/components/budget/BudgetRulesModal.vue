<script setup lang="ts">
import type { BudgetRule } from "../../../shared/budget";
import { translatedTitle } from "~/utils/format";
import { parseAmount } from "~/utils/budget-amount";

const props = defineProps<{ gid: string }>();

const emit = defineEmits<{
  close: [];
  /** A rule was removed, so entries on the open sheet no longer belong to it. */
  removed: [];
  error: [message: string];
}>();

const { t, locale } = useI18n();
const errorMessage = useErrorMessage();
const { categories } = useCategories();

useEscape(() => emit("close"));

/** A rule with what is being typed for it, until it is saved. */
interface Row {
  rule: BudgetRule;
  title: string;
  category: string;
  amount: string;
  busy: boolean;
}

const rows = ref<Row[]>([]);
const loading = ref(true);
const failed = ref(false);

function toRow(rule: BudgetRule): Row {
  return {
    rule,
    title: rule.title,
    category: rule.category ?? "",
    amount: String(rule.amount).replace(".", ","),
    busy: false,
  };
}

const baseUrl = `/api/groups/${props.gid}/budget-rules`;

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    rows.value = (await $fetch<{ rules: BudgetRule[] }>(baseUrl)).rules.map(toRow);
  } catch (error) {
    failed.value = true;
    emit("error", errorMessage(error, t("budget.couldntLoad")));
  } finally {
    loading.value = false;
  }
}

const lines = computed(() =>
  rows.value.map((row) => {
    const amount = parseAmount(row.amount, locale.value);
    return {
      row,
      id: row.rule.id,
      expense: row.rule.kind === "expense",
      dirty:
        row.title.trim() !== row.rule.title ||
        row.category !== (row.rule.category ?? "") ||
        amount !== row.rule.amount,
    };
  }),
);

async function save(row: Row) {
  const amount = parseAmount(row.amount, locale.value);
  if (amount === null) return emit("error", t("budget.invalidAmount"));
  row.busy = true;
  try {
    const { rule } = await $fetch<{ rule: BudgetRule }>(`${baseUrl}/${row.rule.id}`, {
      method: "PATCH",
      body: {
        title: row.title,
        amount,
        ...(row.rule.kind === "expense" && { category: row.category }),
      },
    });
    // Show what the server stored (the title is trimmed, the amount rounded).
    Object.assign(row, toRow(rule));
  } catch (error) {
    emit("error", errorMessage(error, t("budget.couldntSave")));
  } finally {
    row.busy = false;
  }
}

const { armed: confirmId, confirm } = useConfirmTwice();

/** Two clicks: the first arms the button, the second removes the rule. */
async function remove(row: Row) {
  if (!confirm(row.rule.id)) return;
  row.busy = true;
  try {
    await $fetch(`${baseUrl}/${row.rule.id}`, { method: "DELETE" });
    rows.value = rows.value.filter((other) => other !== row);
    emit("removed");
  } catch (error) {
    row.busy = false;
    emit("error", errorMessage(error, t("budget.couldntSave")));
  }
}

onMounted(load);
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="sheet-wrap">
      <div class="sheet">
        <button class="close-x" @click="emit('close')">✕</button>
        <h2>{{ t("budget.recurringTitle") }}</h2>

        <p v-if="loading" class="note">{{ t("budget.loading") }}</p>
        <div v-else-if="failed" class="note">
          <p>{{ t("budget.couldntLoad") }}</p>
          <button class="btn btn-sm" @click="load">{{ t("budget.retry") }}</button>
        </div>
        <p v-else-if="!lines.length" class="note">{{ t("budget.noRules") }}</p>

        <div v-if="lines.length" class="rules">
          <div v-for="line in lines" :key="line.id" class="rule">
            <div class="field cell-title">
              <input
                v-model="line.row.title"
                type="text"
                size="20"
                maxlength="80"
                autocomplete="off"
                :placeholder="t('budget.entryTitle')"
                :aria-label="t('budget.entryTitle')"
              />
            </div>
            <div class="field cell-category">
              <select
                v-if="line.expense"
                v-model="line.row.category"
                :aria-label="t('expenseModal.category')"
              >
                <option v-for="c in categories" :key="c.id" :value="String(c.id)">
                  {{ c.icon }} {{ translatedTitle(c, locale) }}
                </option>
              </select>
              <input
                v-else
                type="text"
                :value="t('budget.income')"
                :aria-label="t('expenseModal.category')"
                disabled
              />
            </div>
            <div class="field cell-amount">
              <input
                v-model="line.row.amount"
                type="text"
                size="8"
                inputmode="decimal"
                autocomplete="off"
                :aria-label="t('budget.amount')"
                @keydown.enter="line.dirty && save(line.row)"
              />
            </div>
            <button class="btn btn-sm btn-danger" :disabled="line.row.busy" @click="remove(line.row)">
              {{ confirmId === line.id ? t("budget.confirmDelete") : t("budget.delete") }}
            </button>
            <button
              class="btn btn-sm btn-accent"
              :disabled="!line.dirty || line.row.busy"
              @click="save(line.row)"
            >
              {{ t("budget.save") }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The dialog is as wide as its rows need, not a fixed width. */
.sheet {
  max-width: 96vw;
}
.note {
  max-width: 28em;
  color: var(--ink-faint);
  font-size: 14px;
}
/* One row per rule; the columns follow their content and line up across rows. */
.rules {
  display: grid;
  grid-template-columns: repeat(5, auto);
  gap: 8px;
  align-items: center;
}
.rule {
  display: contents;
}
.rule .field {
  margin: 0;
}
.rule .btn {
  white-space: nowrap;
}
/* Phones: the dialog is the whole screen, so a rule takes two lines instead:
   title and amount, then category and the buttons. */
@media (max-width: 639px) {
  .rules {
    display: block;
  }
  .rule {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 0;
    border-top: 1px solid var(--line);
  }
  .rule .cell-title {
    flex: 1 1 10em;
  }
  .rule .cell-amount {
    flex: 0 0 7em;
    order: 1;
  }
  .rule .cell-category {
    flex: 1 1 8em;
    order: 2;
  }
  .rule .btn {
    order: 2;
  }
}
</style>
