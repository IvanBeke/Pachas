import type { BudgetBatchOp, BudgetRecapRow, BudgetSheet } from "../../shared/budget";
import { RECAP_TAB } from "~/utils/budget";

/**
 * The budget view's data. There is no polling: each sheet is fetched when its
 * tab is opened and again after the user's own writes, so a sheet that someone
 * else edited is up to date the next time it is opened.
 */
export function useBudget(gid: string) {
  const months = ref<string[]>([]);
  const sheet = ref<BudgetSheet | null>(null);
  const recap = ref<BudgetRecapRow[]>([]);
  let requestId = 0;

  async function loadMonths() {
    months.value = (await $fetch<{ months: string[] }>(`/api/groups/${gid}/budget`)).months;
  }

  /** Loads what a tab shows. A slow answer for a tab the user left is dropped. */
  async function loadTab(tab: string) {
    const id = ++requestId;
    if (tab === RECAP_TAB) {
      const data = await $fetch<{ recap: BudgetRecapRow[] }>(`/api/groups/${gid}/budget/recap`);
      if (id === requestId) recap.value = data.recap;
    } else {
      const data = await $fetch<{ sheet: BudgetSheet }>(`/api/groups/${gid}/budget`, {
        query: { month: tab },
      });
      if (id === requestId) sheet.value = data.sheet;
    }
  }

  async function applyBatch(operations: BudgetBatchOp[]) {
    await $fetch(`/api/groups/${gid}/budget-entries/batch`, {
      method: "POST",
      body: { operations },
    });
  }

  return { months, sheet, recap, loadMonths, loadTab, applyBatch };
}
