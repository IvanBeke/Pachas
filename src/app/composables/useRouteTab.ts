import { parseTab, tabQuery } from "~/utils/route-tab";

/**
 * The selected tab of a page, kept in the URL as `?tab=<id>` so it can be shared
 * and navigated with back/forward. `parse` turns the raw query value into a tab
 * id (any other value gives the default tab), and the default tab is left out of
 * the URL. Selecting another tab pushes a history entry.
 */
export function useRouteTabWith<T extends string>(parse: (value: unknown) => T, defaultTab: T) {
  const route = useRoute();
  const router = useRouter();

  const tab = computed<T>({
    get: () => parse(route.query.tab),
    set: (value) => {
      if (value === tab.value) return;
      void router.push({ query: tabQuery(route.query, value, defaultTab) });
    },
  });
  const isDefault = computed(() => tab.value === defaultTab);
  /** The location of a tab, for a link. The default tab links to the bare path. */
  const tabTo = (value: T) => ({ query: tabQuery(route.query, value, defaultTab) });

  return { tab, isDefault, tabTo };
}

/** A page with a fixed list of tabs; the first one is the default. */
export function useRouteTab<T extends string>(tabs: readonly [T, ...T[]]) {
  return useRouteTabWith((value) => parseTab(value, tabs), tabs[0]);
}
