import { commonErrorKey } from "~/utils/request-error";

/**
 * A message for a failed request: a common one for the cases that mean the same
 * everywhere (offline, signed out, not allowed, gone, too many requests, server
 * trouble), otherwise the `fallback` that says what was being done.
 */
export function useErrorMessage() {
  const { t } = useI18n();
  return (error: unknown, fallback: string): string => {
    const key = commonErrorKey(error);
    return key ? t(key) : fallback;
  };
}
