/** The HTTP status of a failed request, from either shape `$fetch` and the server can give. */
export function errorStatus(error: unknown): number | undefined {
  const e = error as { statusCode?: number; status?: number; response?: { status?: number } } | null;
  return e?.statusCode ?? e?.status ?? e?.response?.status;
}

/**
 * The translation key for what a failed request means whatever was being done,
 * or null when only the caller knows what to say. `$fetch` puts the request
 * line (`[POST] "/api/…": 404 Server Error`) in the error's message, which is
 * not something to show a person, so this stands in for it.
 */
export function commonErrorKey(error: unknown): string | null {
  const status = errorStatus(error);
  if (status === undefined) {
    // A request that never got an answer.
    return (error as { name?: string } | null)?.name === "FetchError" ? "errors.offline" : null;
  }
  if (status === 401) return "errors.signedOut";
  if (status === 403) return "errors.forbidden";
  if (status === 404) return "errors.notFound";
  if (status === 429) return "errors.tooManyRequests";
  return status >= 500 ? "errors.server" : null;
}
