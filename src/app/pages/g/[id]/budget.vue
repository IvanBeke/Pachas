<script setup lang="ts">
import { monthKeyOf, type BudgetBatchOp } from "../../../../shared/budget";
import { useAuth } from "~/composables/useAuth";
import { useBudget } from "~/composables/useBudget";
import { useRouteTabWith } from "~/composables/useRouteTab";
import { fmt, type Expense, type Group } from "~/utils/format";
import { useProfiles } from "~/composables/useGroups";
import {
  RECAP_TAB,
  balanceClass,
  budgetTabs,
  monthTabLabel,
  parseBudgetTab,
  unknownCategoryKeys,
} from "~/utils/budget";
import AccountMenu from "~/components/AccountMenu.vue";
import ExpenseModal from "~/components/ExpenseModal.vue";
import BudgetGrid from "~/components/budget/BudgetGrid.vue";
import BudgetRecap from "~/components/budget/BudgetRecap.vue";
import BudgetRulesModal from "~/components/budget/BudgetRulesModal.vue";

const { t, locale } = useI18n();
const errorMessage = useErrorMessage();
const route = useRoute();
const gid = String(route.params.id);
const { user, fetchMe } = useAuth();
const { categories, load: loadCategories, refresh: refreshCategories } = useCategories();
const { months, sheet, recap, loadMonths, loadTab, applyBatch } = useBudget(gid);

const { seed } = useProfiles();
const group = ref<Group | null>(null);
const editingExpense = ref<Expense | null>(null);
const showRules = ref(false);
const ready = ref(false);
const failed = ref(false);
const { toast, showToast } = useToast();

// The current month is the default tab, so it is left out of the URL.
const current = monthKeyOf(Temporal.Now.plainDateISO());
const { tab, tabTo } = useRouteTabWith((value) => parseBudgetTab(value, current), current);
const tabs = computed(() =>
  budgetTabs(months.value, current).map((id) => ({
    id,
    label: id === RECAP_TAB ? t("budget.recap") : monthTabLabel(id, locale.value),
  })),
);

// One title for the whole view, whichever sheet is open.
usePageTitle(() => [t("budget.title"), group.value?.name]);
useHead({ bodyAttrs: { class: "budget-view" } });

const shownSheet = computed(() => (sheet.value?.month === tab.value ? sheet.value : null));
const summary = computed(() => {
  const s = shownSheet.value;
  const currency = group.value?.baseCurrency;
  if (!s || !currency) return null;
  return {
    income: fmt(s.income, currency),
    expenses: fmt(s.expenses, currency),
    balance: fmt(s.balance, currency),
    balanceClass: balanceClass(s.balance),
  };
});

/**
 * Loads what a tab shows. A failure leaves a retry button. A category the list
 * doesn't know (added since it was loaded) reloads the list once.
 */
async function load(id: string) {
  failed.value = false;
  try {
    await loadTab(id);
  } catch (error) {
    failed.value = true;
    showToast(errorMessage(error, t("budget.couldntLoad")));
    return;
  }
  const keys =
    id === RECAP_TAB
      ? recap.value.flatMap((row) => Object.keys(row.totals))
      : (sheet.value?.columns.map((column) => column.key) ?? []);
  if (unknownCategoryKeys(keys, categories.value).length) await refreshCategories();
}

/** The open sheet and the tab list, after a write (there is no polling). */
async function refresh() {
  await Promise.all([load(tab.value), loadMonths().catch(() => {})]);
}

/**
 * Writes go one after another, so entries keep the order they were typed in, and
 * the sheet is reloaded once the last one is done, whether or not they succeeded.
 */
let writes: Promise<void> = Promise.resolve();
let inFlight = 0;
function onBatch(operations: BudgetBatchOp[]) {
  inFlight++;
  writes = writes
    .then(() => applyBatch(operations))
    .catch((error: unknown) => showToast(errorMessage(error, t("budget.couldntSave"))))
    .finally(async () => {
      if (--inFlight === 0) await refresh();
    });
}

async function onEditExpense(id: string) {
  try {
    editingExpense.value = await $fetch<Expense>(`/api/groups/${gid}/expenses/${id}`);
  } catch (error) {
    showToast(errorMessage(error, t("budget.couldntLoad")));
  }
}

function onExpenseSaved() {
  editingExpense.value = null;
  void refresh();
}

watch(tab, (value) => {
  if (ready.value) void load(value);
});

onMounted(async () => {
  if (!(await fetchMe())) {
    await navigateTo("/login");
    return;
  }
  try {
    group.value = await $fetch<Group>(`/api/groups/${gid}`);
  } catch {
    await navigateTo("/");
    return;
  }
  seed(group.value);
  await Promise.all([loadCategories(), loadMonths()]).catch(() => {});
  ready.value = true;
  await load(tab.value);
});
</script>

<template>
  <div class="budget">
    <div class="budget-bar">
      <NuxtLink class="back-btn" :to="`/g/${gid}`">
        ‹ {{ group ? `${group.emoji || "🧾"} ${group.name}` : t("common.groups") }}
      </NuxtLink>
      <span class="budget-title">{{ t("budget.title") }}</span>
      <div class="totals">
        <dl v-if="summary" class="summary">
          <div>
            <dt>{{ t("budget.income") }}</dt>
            <dd>{{ summary.income }}</dd>
          </div>
          <div>
            <dt>{{ t("budget.expenses") }}</dt>
            <dd>{{ summary.expenses }}</dd>
          </div>
          <div>
            <dt>{{ t("budget.balance") }}</dt>
            <dd :class="summary.balanceClass">{{ summary.balance }}</dd>
          </div>
        </dl>
        <button v-if="ready" class="btn btn-sm" @click="showRules = true">
          {{ t("budget.recurring") }}
        </button>
      </div>
      <div class="spacer"></div>
      <div class="account">
        <AccountMenu v-if="user" :user="user" hide-admin />
      </div>
    </div>

    <div class="budget-body">
      <template v-if="group && ready">
        <div v-if="failed" class="empty">
          <span class="icon">⚠️</span>
          <h3>{{ t("budget.couldntLoad") }}</h3>
          <button class="btn btn-sm" @click="load(tab)">{{ t("budget.retry") }}</button>
        </div>
        <BudgetRecap
          v-else-if="tab === RECAP_TAB"
          :rows="recap"
          :categories="categories"
          :currency="group.baseCurrency"
          :month-to="tabTo"
        />
        <BudgetGrid
          v-else-if="shownSheet"
          :sheet="shownSheet"
          :categories="categories"
          :currency="group.baseCurrency"
          @batch="onBatch"
          @edit-expense="onEditExpense"
          @error="showToast"
        />
      </template>
      <div v-else class="empty">
        <span class="icon">🧾</span>
        <h3>{{ t("budget.loading") }}</h3>
      </div>
    </div>

    <nav class="budget-tabs" :aria-label="t('budget.sheets')">
      <NuxtLink
        v-for="item in tabs"
        :key="item.id"
        class="sheet-tab"
        :class="{ active: item.id === tab }"
        :to="tabTo(item.id)"
      >
        {{ item.label }}
      </NuxtLink>
    </nav>
    <ExpenseModal
      v-if="editingExpense && group && user"
      :key="editingExpense.id"
      :group="group"
      :me="user"
      :initial="editingExpense"
      @close="editingExpense = null"
      @saved="onExpenseSaved"
      @error="showToast($event)"
    />
    <BudgetRulesModal
      v-if="showRules"
      :gid="gid"
      @close="showRules = false"
      @removed="refresh"
      @error="showToast"
    />
    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>

<style scoped>
.budget {
  height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.budget-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: calc(env(safe-area-inset-top, 0px) + 10px) 14px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
}
.budget-title {
  font-family: var(--serif);
  font-weight: 600;
  font-size: 18px;
}
.spacer {
  flex: 1;
}
.totals {
  display: flex;
  align-items: center;
  gap: 16px;
}
.summary {
  display: flex;
  gap: 18px;
  margin: 0;
  font-size: 12.5px;
}
.summary dt {
  color: var(--ink-faint);
}
.summary dd {
  margin: 0;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.budget-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--bg-elevated);
}
.budget-tabs {
  display: flex;
  overflow-x: auto;
  border-top: 1px solid var(--line-strong);
  background: var(--bg-sunken);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.sheet-tab {
  flex: none;
  border: 0;
  border-right: 1px solid var(--line);
  background: none;
  color: var(--ink-soft);
  padding: 9px 16px;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.sheet-tab.active {
  background: var(--bg-elevated);
  color: var(--ink);
  font-weight: 700;
  box-shadow: inset 0 -3px 0 var(--accent);
}
@media (max-width: 639px) {
  .budget-bar {
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .budget-title {
    display: none;
  }
  /* First row: back button and account menu. Second row: the month summary. */
  .back-btn {
    order: 1;
  }
  .spacer {
    order: 2;
  }
  .account {
    order: 3;
  }
  .totals {
    order: 4;
    flex-basis: 100%;
  }
}
</style>
