import { requireUser } from "../../../../utils/auth";
import { requireMember } from "../../../../utils/groups";
import { getBudgetRecap } from "../../../../utils/budget";

export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  await requireMember(gid, me.id);
  setResponseHeader(event, "cache-control", "private, no-store");
  return { recap: await getBudgetRecap(gid) };
});
