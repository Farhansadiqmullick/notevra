import { describe, it, expect } from 'vitest';
import { effectScope, ref } from 'vue';
import { usePagedList } from './usePagedList';

const numbers = (n: number) => Array.from({ length: n }, (_, i) => i);

function paged(items: { value: number[] }, size = 50) {
  const scope = effectScope();
  return scope.run(() => usePagedList(() => items.value, size))!;
}

describe('usePagedList', () => {
  it('shows the first page, then one more page at a time', () => {
    const list = paged(ref(numbers(120)));
    expect(list.visible.value).toHaveLength(50);
    expect(list.hasMore.value).toBe(true);
    list.more();
    expect(list.visible.value).toHaveLength(100);
    list.more();
    expect(list.visible.value).toHaveLength(120);
    expect(list.hasMore.value).toBe(false);
    list.more();
    expect(list.visible.value).toHaveLength(120);
  });

  it('keeps the shown count when a row in the middle goes, so the next row moves up', () => {
    const items = ref(numbers(120));
    const list = paged(items);
    items.value = items.value.filter((n) => n !== 10);
    expect(list.visible.value).toHaveLength(50);
    expect(list.visible.value[49]).toBe(50);
  });

  it('starts again from the first page on reset', () => {
    const list = paged(ref(numbers(120)));
    list.more();
    list.reset();
    expect(list.visible.value).toHaveLength(50);
  });

  it('shows a short list whole, with nothing more to load', () => {
    const list = paged(ref(numbers(7)));
    expect(list.visible.value).toEqual(numbers(7));
    expect(list.hasMore.value).toBe(false);
  });
});
