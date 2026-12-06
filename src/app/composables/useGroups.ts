import type { Group, MemberProfile, Profile } from "~/utils/format";

// Profile cache shared across pages, filled from the members of every group
// the server returns.
export function useProfiles() {
  const profiles = useState<Record<string, MemberProfile>>("profiles", () => ({}));

  function nameOf(id: string, me: Profile | null): string {
    if (me && id === me.id) return me.name || me.username || "Someone";
    return profiles.value[id]?.name || "Someone";
  }

  function seed(group: Pick<Group, "members">) {
    for (const { userId, name, username, color } of group.members) {
      profiles.value[userId] = { name, username, color };
    }
  }

  return { profiles, nameOf, seed };
}

export function useGroups() {
  const { seed } = useProfiles();
  const {
    data: groups,
    pending,
    refresh,
  } = useAsyncData<Group[]>("groups", async () => {
    const list = await $fetch<Group[]>("/api/groups");
    list.forEach(seed);
    return list;
  });
  return { groups, pending, refresh };
}
