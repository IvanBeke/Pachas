import { requireUser } from "../../../../utils/auth";
import { requireMember } from "../../../../utils/groups";
import { deleteBudgetRule } from "../../../../utils/budget-rules";

export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  const rid = requireParam(event, "rid");
  await requireMember(gid, me.id);
  if (!(await deleteBudgetRule(gid, rid, me.id))) {
    throw createError({ statusCode: 404, message: "Recurring entry not found." });
  }
  return { ok: true };
});
