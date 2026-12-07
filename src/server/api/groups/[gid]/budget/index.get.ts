import { requireUser } from "../../../../utils/auth";
import { requireMember } from "../../../../utils/groups";
import { getBudgetMonths, getBudgetSheet } from "../../../../utils/budget";
import { isMonthKey } from "../../../../../shared/budget";

/**
 * One month's sheet, selected with `?month=YYYY-MM`. Without it, only the list
 * of months that have data, so the client can draw its tabs.
 */
export default defineEventHandler(async (event) => {
  const me = await requireUser(event);
  const gid = requireParam(event, "gid");
  await requireMember(gid, me.id);
  setResponseHeader(event, "cache-control", "private, no-store");
  const month = getQuery(event).month;
  if (month === undefined) return { months: await getBudgetMonths(gid) };
  if (!isMonthKey(month)) throw createError({ statusCode: 400, message: "bad_month" });
  return { sheet: await getBudgetSheet(gid, month) };
});
