import { eq, inArray, sql } from "drizzle-orm";
import { runtimeDb } from "./client";
import { groupMembers, groups, users } from "../db/schema";
import { publicUser } from "./auth";
import type { GroupRole } from "../../shared/group-roles";

export type DbTransaction = Parameters<Parameters<typeof runtimeDb.transaction>[0]>[0];

type GroupRow = typeof groups.$inferSelect;

export function writeTransaction<T>(
  callback: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return runtimeDb.transaction(callback, { behavior: "immediate" });
}

/**
 * Loads the group row for a write and bumps its `version`.
 *
 * Every mutation of a group's data goes through here, so the version is a
 * reliable change marker for the summary ETag: if the write commits, clients
 * see a new version; if it throws, the bump rolls back with it.
 */
export async function lockGroup(
  tx: DbTransaction,
  gid: string,
): Promise<GroupRow> {
  const rows = await tx
    .update(groups)
    .set({ version: sql`${groups.version} + 1` })
    .where(eq(groups.id, gid))
    .returning();
  if (!rows[0]) throw createError({ statusCode: 404, message: "not_found" });
  return rows[0];
}

export interface GroupMember {
  userId: string;
  role: GroupRole;
  name: string;
  username: string;
  color: string;
}

/**
 * Members of the given groups with their display profile, in display order
 * (name, then username, then id), so every member list in the UI is sorted
 * the same way.
 */
export async function selectGroupMembers(
  query: typeof runtimeDb | DbTransaction,
  gids: string[],
): Promise<Record<string, GroupMember[]>> {
  const map: Record<string, GroupMember[]> = {};
  gids.forEach((id) => {
    map[id] = [];
  });
  if (!gids.length) return map;
  const rows = await query
    .select({ groupId: groupMembers.groupId, role: groupMembers.role, user: users })
    .from(groupMembers)
    .innerJoin(users, eq(users.id, groupMembers.userId))
    .where(inArray(groupMembers.groupId, gids))
    .orderBy(sql`lower(${users.name})`, users.username, users.id);
  rows.forEach(({ groupId, role, user }) => {
    const { name, username, color } = publicUser(user);
    (map[groupId] ||= []).push({ userId: user.id, role, name, username, color });
  });
  return map;
}

/** Locks the group and loads its members, for permission checks in a write. */
export async function lockGroupWithMembers(
  tx: DbTransaction,
  gid: string,
): Promise<{ row: GroupRow; members: GroupMember[] }> {
  const row = await lockGroup(tx, gid);
  const members = (await selectGroupMembers(tx, [gid]))[gid] ?? [];
  return { row, members };
}
