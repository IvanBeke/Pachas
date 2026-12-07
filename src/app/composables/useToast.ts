/** A short message shown at the bottom of a page, replaced by the next one and gone after a moment. */
export function useToast(duration = 2400) {
  const toast = ref<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  function showToast(message: string) {
    toast.value = message;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      toast.value = null;
    }, duration);
  }

  onUnmounted(() => {
    if (timer) clearTimeout(timer);
  });

  return { toast, showToast };
}
