<script setup lang="ts">
import { INCOME_COLUMN, type BudgetRecapRow } from "../../../shared/budget";
import type { RouteLocationRaw } from "vue-router";
import { fmt, translatedTitle, type Category } from "~/utils/format";
import { balanceClass, monthTabLabel } from "~/utils/budget";

const props = defineProps<{
  rows: BudgetRecapRow[];
  categories: Category[];
  currency: string;
  monthTo: (month: string) => RouteLocationRaw;
}>();

// The month label is a real link. Clicking anywhere else on the row opens the
// month too; clicks on the link itself are left to the link.
function onRowClick(event: MouseEvent, month: string) {
  if ((event.target as HTMLElement).closest("a")) return;
  void navigateTo(props.monthTo(month));
}

const { t, locale } = useI18n();

const headers = computed(() =>
  props.categories.map((category) => ({
    key: String(category.id),
    label: translatedTitle(category, locale.value),
    icon: category.icon,
  })),
);

interface Line {
  month: string;
  label: string;
  income: string;
  categories: string[];
  expenses: string;
  balance: string;
  balanceClass: "pos" | "neg" | undefined;
}

function money(amount: number | undefined): string {
  return !amount ? "-" : fmt(amount, props.currency);
}

const lines = computed<Line[]>(() =>
  props.rows.map((row) => ({
    month: row.month,
    label: monthTabLabel(row.month, locale.value),
    income: money(row.totals[INCOME_COLUMN]),
    categories: headers.value.map((header) => money(row.totals[header.key])),
    expenses: money(row.expenses),
    balance: money(row.balance),
    balanceClass: balanceClass(row.balance),
  })),
);
</script>

<template>
  <table class="sheet-table">
    <thead>
      <tr>
        <th class="sticky-month">{{ t("budget.month") }}</th>
        <th>💰 {{ t("budget.income") }}</th>
        <th v-for="header in headers" :key="header.key">{{ header.icon }} {{ header.label }}</th>
        <th>{{ t("budget.expenses") }}</th>
        <th>{{ t("budget.balance") }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="line in lines" :key="line.month" class="line" @click="onRowClick($event, line.month)">
        <th class="sticky-month">
          <NuxtLink class="row-link" :to="monthTo(line.month)">{{ line.label }}</NuxtLink>
        </th>
        <td>{{ line.income }}</td>
        <td v-for="(value, index) in line.categories" :key="index">{{ value }}</td>
        <td class="strong">{{ line.expenses }}</td>
        <td class="strong" :class="line.balanceClass">{{ line.balance }}</td>
      </tr>
      <tr v-if="!lines.length">
        <td :colspan="headers.length + 4" class="none">{{ t("budget.noData") }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
tbody th {
  background: var(--bg-elevated);
  text-align: left;
}
tbody td {
  text-align: right;
}
.line:nth-child(odd) td,
.line:nth-child(odd) th {
  background: var(--accent-bg);
}
.line {
  cursor: pointer;
}
.row-link {
  color: inherit;
}
.line:hover td,
.line:hover th {
  background: var(--bg-sunken);
}
.sticky-month {
  position: sticky;
  left: 0;
  z-index: 2;
}
thead .sticky-month {
  z-index: 4;
}
.strong {
  font-weight: 700;
}
.none {
  text-align: center;
  color: var(--ink-faint);
  padding: 24px;
}
</style>
