import { describe, it, expect } from 'vitest';
import { isEditKey } from './useReadOnly';

const key = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; code: string }> = {}) => ({
  key, code: mods.code ?? '', metaKey: !!mods.metaKey, ctrlKey: !!mods.ctrlKey, altKey: !!mods.altKey,
});

describe('keys on a read-only page', () => {
  it('stops typing, deleting and line keys', () => {
    expect(isEditKey(key('a'), false)).toBe(true);
    expect(isEditKey(key('Backspace'), false)).toBe(true);
    expect(isEditKey(key('Delete'), false)).toBe(true);
    expect(isEditKey(key('Enter'), true)).toBe(true);
    expect(isEditKey(key('Tab'), true)).toBe(true);
  });

  it('stops paste, cut, undo, redo and duplicate', () => {
    for (const k of ['v', 'x', 'z', 'y', 'd', 'V']) expect(isEditKey(key(k, { metaKey: true }), false)).toBe(true);
    expect(isEditKey(key('z', { ctrlKey: true }), true)).toBe(true);
  });

  it('stops ⌥S, which snoozes', () => {
    expect(isEditKey(key('ß', { altKey: true, code: 'KeyS' }), false)).toBe(true);
  });

  it('leaves reading keys alone: arrows, copy, select all, search, Space', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'Home', 'PageDown', 'Escape']) expect(isEditKey(key(k), true)).toBe(false);
    for (const k of ['c', 'a', 'k', 'f']) expect(isEditKey(key(k, { metaKey: true }), false)).toBe(false);
    expect(isEditKey(key(' '), false)).toBe(false);
    expect(isEditKey(key('Enter'), false)).toBe(false); // opens the item an Archive row stands for
  });
});
