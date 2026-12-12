// Archive date filter: Archived by the date a page last changed, Trash by the date it was deleted.
export type DateRange = 'any' | '7d' | '30d' | 'year' | 'custom';
export interface DateFilter {
  range: DateRange;
  from?: string; // YYYY-MM-DD, from DatePicker
  to?: string;
}
interface Bounds {
  start: number;
  end: number;
}

const DAY = 86_400_000;

function localDay(iso: string, plusDays = 0): number | null {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d + plusDays).getTime();
}

// [from, to] in the order the user meant, even if picked backwards
function ordered(f: DateFilter): [string | undefined, string | undefined] {
  return f.from && f.to && f.from > f.to ? [f.to, f.from] : [f.from, f.to];
}

export function rangeBounds(f: DateFilter, now = Date.now()): Bounds | null {
  if (f.range === '7d') return { start: now - 7 * DAY, end: Infinity };
  if (f.range === '30d') return { start: now - 30 * DAY, end: Infinity };
  if (f.range === 'year') return { start: new Date(new Date(now).getFullYear(), 0, 1).getTime(), end: Infinity };
  if (f.range !== 'custom') return null;
  const [from, to] = ordered(f);
  const start = from ? localDay(from) : null;
  const nextDay = to ? localDay(to, 1) : null; // the To day counts whole
  if (start == null && nextDay == null) return null;
  return { start: start ?? -Infinity, end: nextDay == null ? Infinity : nextDay - 1 };
}

export function filterByDate<T>(items: readonly T[], f: DateFilter, date: (item: T) => number | null | undefined, now = Date.now()): readonly T[] {
  const b = rangeBounds(f, now);
  if (!b) return items;
  return items.filter((i) => {
    const ts = date(i);
    return ts != null && ts >= b.start && ts <= b.end;
  });
}

function short(iso: string, now: number): string {
  const ts = localDay(iso)!;
  const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

// the range as the end of a sentence: "No archived pages in the last 7 days."
export function describeRange(f: DateFilter, now = Date.now()): string {
  if (f.range === '7d') return 'in the last 7 days';
  if (f.range === '30d') return 'in the last 30 days';
  if (f.range === 'year') return 'this year';
  if (f.range !== 'custom') return '';
  const [from, to] = ordered(f);
  if (from && to) return from === to ? `on ${short(from, now)}` : `between ${short(from, now)} and ${short(to, now)}`;
  if (from) return `since ${short(from, now)}`;
  if (to) return `up to ${short(to, now)}`;
  return '';
}
