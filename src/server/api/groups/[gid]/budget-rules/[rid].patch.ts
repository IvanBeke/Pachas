import { requireUser } from "../../../../utils/auth";
import { requireMember } from "../../../../utils/groups";
import { updateBudgetRule } from "../../../../utils/budget-rules";
import { readBudgetRulePatch } from "../../../../utils/budget-input";
import { loadCategoryContext } from "../../../../utils/categories";

export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  const rid = requireParam(event, "rid");
  await requireMember(gid, me.id);
  const patch = readBudgetRulePatch(await readJsonObject(event), await loadCategoryContext());
  const rule = await updateBudgetRule(gid, rid, patch, me.id);
  if (!rule) throw createError({ statusCode: 404, message: "Recurring entry not found." });
  return { rule };
});
