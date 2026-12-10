<script setup lang="ts">
import { useAuth } from "~/composables/useAuth";

const { t } = useI18n();
const { pending, fetchMe, login, register } = useAuth();
const route = useRoute();
const mode = computed<"login" | "register">(() =>
  route.query.mode === "register" ? "register" : "login",
);
usePageTitle(() => [mode.value === "login" ? t("auth.login") : t("auth.createAccountButton")]);
const username = ref("");
const displayName = ref("");
const password = ref("");
const error = ref<string | null>(null);
const regClosed = ref(false);
const submitting = ref(false);

onMounted(async () => {
  const me = await fetchMe();
  if (me) {
    await navigateTo("/");
    return;
  }
  try {
    const cfg = await $fetch<{ allowRegistration: boolean }>("/api/config");
    regClosed.value = !cfg.allowRegistration;
  } catch {
    // defaults stand
  }
});

/** The server answers with a code; the text comes from the active locale. */
function authError(error: unknown): string {
  const code = (error as { data?: { message?: string } })?.data?.message;
  const messages: Record<string, string> = {
    auth_invalid_credentials: t("auth.invalidCredentials"),
    auth_too_many_attempts: t("auth.tooManyAttempts"),
    auth_registration_disabled: t("auth.registrationDisabled"),
    auth_too_many_registrations: t("auth.tooManyRegistrations"),
    auth_username_invalid: t("auth.usernameInvalid"),
    auth_password_too_short: t("auth.passwordTooShort"),
    auth_password_too_long: t("auth.passwordTooLong"),
    auth_username_taken: t("auth.usernameTaken"),
  };
  return (code && messages[code]) || t("auth.requestFailed");
}

async function submit() {
  error.value = null;
  submitting.value = true;
  try {
    if (mode.value === "login") {
      await login(username.value.trim(), password.value);
    } else {
      await register(
        username.value.trim(),
        password.value,
        displayName.value.trim(),
      );
    }
  } catch (e: unknown) {
    error.value = authError(e);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="auth-wrap">
    <div class="auth-card">
      <div class="brand"><span class="mark">P</span>{{ t("common.appName") }}</div>
      <p v-if="mode === 'register'" class="tag">{{ t("auth.tagline") }}</p>
      <div v-if="error" class="auth-error">{{ error }}</div>
      <div v-if="mode === 'register' && regClosed" class="auth-error">
        {{ t("auth.registrationDisabled") }}
      </div>
      <form @submit.prevent="submit">
        <div class="field">
          <label>{{ t("auth.username") }}</label>
          <input
            v-model="username"
            type="text"
            autocomplete="username"
            required
          />
        </div>
        <div v-if="mode === 'register'" class="field">
          <label>{{ t("auth.displayName") }}</label>
          <input
            v-model="displayName"
            type="text"
            autocomplete="name"
            :placeholder="t('auth.displayNamePlaceholder')"
          />
        </div>
        <div class="field">
          <label>{{ t("auth.password") }}</label>
          <input
            v-model="password"
            type="password"
            :autocomplete="
              mode === 'login' ? 'current-password' : 'new-password'
            "
            required
          />
        </div>
        <button
          type="submit"
          class="btn btn-block btn-accent"
          :disabled="submitting || pending"
        >
          {{ mode === "login" ? t("auth.login") : t("auth.createAccountButton") }}
        </button>
      </form>
      <div class="auth-switch">
        <template v-if="mode === 'login'">
          {{ t("auth.newHere") }}
          <NuxtLink :to="{ path: '/login', query: { mode: 'register' } }">{{
            t("auth.createAccountLink")
          }}</NuxtLink>
        </template>
        <template v-else>
          {{ t("auth.alreadyHave") }}
          <NuxtLink to="/login">{{ t("auth.loginLink") }}</NuxtLink>
        </template>
      </div>
    </div>
  </div>
</template>
