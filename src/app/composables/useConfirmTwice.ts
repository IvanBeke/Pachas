/**
 * Two-click confirmation: the first `confirm(key)` arms that key and returns
 * false, the second one within `delay` ms returns true. The armed key (to label
 * the button "confirm") is in `armed`; it disarms itself after the delay.
 */
export function useConfirmTwice<K = string>(delay = 5000) {
  const armed = shallowRef<K | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clear() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function confirm(key: K): boolean {
    clear();
    if (armed.value === key) {
      armed.value = null;
      return true;
    }
    armed.value = key;
    timer = setTimeout(() => {
      armed.value = null;
    }, delay);
    return false;
  }

  onUnmounted(clear);

  return { armed, confirm };
}
