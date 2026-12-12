import { describe, it, expect, beforeEach } from 'vitest';
import type { BlockRow } from '@/core/db/schema';
import { searchIndex } from '@/core/search/searchIndex';
import { filterArchive, pagesWithMatchingLines } from './archiveSearch';

const pages = [
  { id: 'a', title: 'Weekly plan' },
  { id: 'b', title: 'Shopping list' },
  { id: 'c', title: 'বাজারের তালিকা' },
];
const title = (p: { title: string }) => p.title;
const line = (id: string, noteId: string, text: string) => ({ id, noteId, type: 'text', text }) as unknown as BlockRow;

describe('filterArchive', () => {
  it('returns the whole list for an empty search', () => {
    expect(filterArchive(pages, '  ', title)).toBe(pages);
  });

  it('matches part of a title, ignoring case', () => {
    expect(filterArchive(pages, 'PLAN', title).map((p) => p.id)).toEqual(['a']);
  });

  it('matches a Bangla title', () => {
    expect(filterArchive(pages, 'বাজার', title).map((p) => p.id)).toEqual(['c']);
  });

  it('matches a page through a line inside it, keeping list order', () => {
    expect(filterArchive(pages, 'milk', title, new Set(['b', 'a'])).map((p) => p.id)).toEqual(['a', 'b']);
  });
});

describe('pagesWithMatchingLines', () => {
  beforeEach(() => searchIndex.build([line('1', 'b', 'buy oat milk'), line('2', 'b', 'milk again'), line('3', 'a', 'monday review')]));

  it('gives each page with a matching line once', () => {
    expect([...pagesWithMatchingLines('milk')]).toEqual(['b']);
  });

  it('gives nothing for an empty search', () => {
    expect(pagesWithMatchingLines(' ').size).toBe(0);
  });
});
