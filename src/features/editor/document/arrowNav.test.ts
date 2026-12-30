import { describe, it, expect } from 'vitest';
import { onEdgeLine } from './arrowNav';

describe('onEdgeLine', () => {
  // a three-line code block: 14px padding, 21.6px lines, a 14px-tall caret centred in its line
  const line = 21.6;
  const text = { top: 14, bottom: 14 + line * 3 };
  const caretOn = (n: number) => ({ top: text.top + line * n + 3.8, bottom: text.top + line * n + 17.8 });

  it('the first line hands ↑ over, the others do not', () => {
    expect([0, 1, 2].map((n) => onEdgeLine('up', caretOn(n), text, line))).toEqual([true, false, false]);
  });

  it('the last line hands ↓ over, the others do not', () => {
    expect([0, 1, 2].map((n) => onEdgeLine('down', caretOn(n), text, line))).toEqual([false, false, true]);
  });
});
