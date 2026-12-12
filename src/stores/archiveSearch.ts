// Archive search: a page matches on its title or on any line in it; a trashed project on its name.
import { searchService } from '@/core/search/searchService';

// pages with a matching line, from the same on-device index ⌘K uses
export function pagesWithMatchingLines(q: string): Set<string> {
  if (!q.trim()) return new Set();
  return new Set(searchService.search(q, Infinity).map((h) => h.noteId));
}

export function filterArchive<T extends { id: string }>(
  items: readonly T[],
  q: string,
  name: (item: T) => string,
  lineHits: ReadonlySet<string> = new Set(),
): readonly T[] {
  const needle = q.trim().toLocaleLowerCase();
  if (!needle) return items;
  return items.filter((i) => name(i).toLocaleLowerCase().includes(needle) || lineHits.has(i.id));
}
