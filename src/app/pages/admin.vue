<script setup lang="ts">
import { useAuth } from "~/composables/useAuth";
import OverviewTab from "~/components/admin/OverviewTab.vue";
import CategoriesTab from "~/components/admin/CategoriesTab.vue";
import TitleLinksTab from "~/components/admin/TitleLinksTab.vue";

const { t } = useI18n();

const { fetchMe } = useAuth();
const { tab, isDefault, tabTo } = useRouteTab(["overview", "categories", "links"]);
const tabLabels = computed(() => ({
  overview: t("admin.overview"),
  categories: t("admin.categories"),
  links: t("admin.titleLinks"),
}));
usePageTitle(() => [isDefault.value ? undefined : tabLabels.value[tab.value], t("common.admin")]);
const ready = ref(false);
const { toast, showToast } = useToast();

onMounted(async () => {
  const me = await fetchMe();
  if (!me) {
    await navigateTo("/login");
    return;
  }
  if (me.role !== "admin") {
    await navigateTo("/");
    return;
  }
  // Tabs load their own data, so they only mount once the user is known to be an admin.
  ready.value = true;
});
</script>

<template>
  <div>
    <div class="topbar">
      <NuxtLink class="back-btn" to="/">‹ {{ t("common.groups") }}</NuxtLink>
      <div class="brand"><span class="mark">P</span>{{ t("common.admin") }}</div>
      <div class="spacer"></div>
    </div>
    <main>
      <div class="tabs">
        <NuxtLink
          v-for="id in ['overview', 'categories', 'links'] as const"
          :key="id"
          class="tab"
          :class="{ active: tab === id }"
          :to="tabTo(id)"
        >
          {{ tabLabels[id] }}
        </NuxtLink>
      </div>

      <template v-if="ready">
        <OverviewTab v-if="tab === 'overview'" @error="showToast" />
        <CategoriesTab v-else-if="tab === 'categories'" @error="showToast" />
        <TitleLinksTab v-else-if="tab === 'links'" @error="showToast" />
      </template>
    </main>
    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>
