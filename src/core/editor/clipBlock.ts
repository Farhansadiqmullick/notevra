// Small builders shared by the paste parsers (markdown and HTML).
import type { ClipBlock } from './clipboard';

export const mk = (type: string, text = '', props: Record<string, unknown> = {}, checked: 0 | 1 = 0): ClipBlock => ({
  type, text, checked, props, children: [],
});

export const codeBlock = (code: string, language?: string) =>
  mk('code', '', { language: language || 'text', filename: 'snippet', code });

// consecutive list lines share one list block, whose items are flat strings
export function pushItem(out: ClipBlock[], type: 'bulleted' | 'numbered', item: string): void {
  const last = out[out.length - 1];
  if (last?.type === type) (last.props.items as string[]).push(item);
  else out.push(mk(type, '', { items: [item] }));
}

/** @param cells the first row holds the headers; the rest are cut or padded to its width */
export function tableBlock(cells: string[][]): ClipBlock {
  const [headers = [], ...rows] = cells;
  return mk('table', '', { headers, rows: rows.map((r) => headers.map((_h, i) => r[i] ?? '')) });
}
