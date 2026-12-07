import { requireUser } from "../../../../utils/auth";
import { requireMember, getExpense } from "../../../../utils/groups";

export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  const eid = requireParam(event, "eid");
  await requireMember(gid, me.id);
  const expense = await getExpense(gid, eid);
  if (!expense) throw createError({ statusCode: 404, message: "Expense not found." });
  return expense;
});
