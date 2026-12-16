import { requireUser } from "../../../../utils/auth";
import { requireMember } from "../../../../utils/groups";
import { listBudgetRules } from "../../../../utils/budget-rules";

export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  await requireMember(gid, me.id);
  setResponseHeader(event, "cache-control", "private, no-store");
  return { rules: await listBudgetRules(gid) };
});
