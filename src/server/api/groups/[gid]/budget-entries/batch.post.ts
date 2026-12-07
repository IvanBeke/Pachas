import { requireUser } from "../../../../utils/auth";
import { requireMember } from "../../../../utils/groups";
import { applyBudgetBatch } from "../../../../utils/budget";
import { readBudgetBatch } from "../../../../utils/budget-input";
import { loadCategoryContext } from "../../../../utils/categories";

export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  await requireMember(gid, me.id);
  const operations = readBudgetBatch(await readJsonObject(event), await loadCategoryContext());
  return { ids: await applyBudgetBatch(gid, operations, me.id) };
});
