// A long list shown 50 rows at a time; an element after the last row loads the next 50 when it scrolls into view.
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue';

export const PAGE_SIZE = 50;

export function usePagedList<T>(items: () => readonly T[], size = PAGE_SIZE) {
  const shown = ref(size);
  // a row removed mid-list keeps `shown`, so the next row moves up and the scroll doesn't jump
  const visible = computed(() => items().slice(0, shown.value));
  const hasMore = computed(() => items().length > shown.value);

  function more() {
    if (hasMore.value) shown.value += size;
  }
  function reset() {
    shown.value = size;
  }

  const sentinel = ref<HTMLElement | null>(null);
  let observer: IntersectionObserver | null = null;

  watch(sentinel, (el) => {
    observer?.disconnect();
    observer = null;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      more();
      // still in view after the new rows (a tall window): observing again reports it once more
      void nextTick(() => {
        if (!observer || !sentinel.value || !hasMore.value) return;
        observer.unobserve(sentinel.value);
        observer.observe(sentinel.value);
      });
    });
    observer.observe(el);
  });
  onScopeDispose(() => observer?.disconnect());

  return { visible, hasMore, more, reset, sentinel };
}
