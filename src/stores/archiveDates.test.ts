import { describe, it, expect } from 'vitest';
import { describeRange, filterByDate, rangeBounds } from './archiveDates';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const now = at(2026, 12, 12);
const items = [
  { id: 'today', ts: at(2026, 12, 12, 9) },
  { id: 'dec5', ts: at(2026, 12, 5, 23) },
  { id: 'nov20', ts: at(2026, 11, 20) },
  { id: 'jan2', ts: at(2026, 1, 2) },
  { id: 'lastyear', ts: at(2025, 12, 31) },
  { id: 'nodate', ts: null },
];
const ids = (f: Parameters<typeof filterByDate>[1]) => filterByDate(items, f, (i) => i.ts, now).map((i) => i.id);

describe('filterByDate', () => {
  it('keeps everything for Any time', () => {
    expect(filterByDate(items, { range: 'any' }, (i) => i.ts, now)).toBe(items);
  });

  it('keeps the last 7 and 30 days', () => {
    expect(ids({ range: '7d' })).toEqual(['today', 'dec5']);
    expect(ids({ range: '30d' })).toEqual(['today', 'dec5', 'nov20']);
  });

  it('keeps this year from 1 January', () => {
    expect(ids({ range: 'year' })).toEqual(['today', 'dec5', 'nov20', 'jan2']);
  });

  it('counts the whole To day in a custom range', () => {
    expect(ids({ range: 'custom', from: '2026-12-03', to: '2026-12-05' })).toEqual(['dec5']);
  });

  it('swaps a range picked backwards', () => {
    expect(ids({ range: 'custom', from: '2026-12-05', to: '2026-12-03' })).toEqual(['dec5']);
  });

  it('leaves a custom range open on the side not set', () => {
    expect(ids({ range: 'custom', from: '2026-12-01' })).toEqual(['today', 'dec5']);
    expect(ids({ range: 'custom', to: '2025-12-31' })).toEqual(['lastyear']);
  });

  it('keeps everything for a custom range with no dates yet', () => {
    expect(rangeBounds({ range: 'custom' }, now)).toBeNull();
  });
});

describe('describeRange', () => {
  it('reads as the end of a sentence', () => {
    expect(describeRange({ range: 'any' }, now)).toBe('');
    expect(describeRange({ range: '7d' }, now)).toBe('in the last 7 days');
    expect(describeRange({ range: 'year' }, now)).toBe('this year');
    expect(describeRange({ range: 'custom', from: '2026-12-05', to: '2026-12-03' }, now)).toMatch(/^between .*3.* and .*5/);
    expect(describeRange({ range: 'custom', from: '2026-12-03', to: '2026-12-03' }, now)).toMatch(/^on /);
    expect(describeRange({ range: 'custom', to: '2025-12-31' }, now)).toMatch(/^up to .*2025/);
  });
});
