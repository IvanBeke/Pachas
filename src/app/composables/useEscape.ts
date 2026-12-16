/**
 * Calls `close` when Escape is pressed, unless something already handled the key
 * (an open picker, say) or `enabled` says another layer on top should take it.
 */
export function useEscape(close: () => void, enabled: () => boolean = () => true) {
  function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && !event.defaultPrevented && enabled()) close();
  }
  onMounted(() => document.addEventListener("keydown", onKeydown));
  onUnmounted(() => document.removeEventListener("keydown", onKeydown));
}
