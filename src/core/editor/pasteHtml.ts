// The formatted (text/html) side of a paste as blocks: chat apps put headings, lists and code only there.
import type { ClipBlock } from './clipboard';
import { codeBlock, mk, pushItem, tableBlock } from './clipBlock';

/** the part of a DOM node this reads, so tests need no DOM */
export interface HtmlNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly textContent: string | null;
  readonly childNodes: ArrayLike<HtmlNode>;
  getAttribute?(name: string): string | null;
}

const TEXT = 3;
const ELEMENT = 1;
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'BUTTON', 'SVG', 'HEAD', 'INPUT']);
const BLOCK = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'PRE', 'TABLE', 'BLOCKQUOTE', 'HR',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'FIGURE', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD',
]);

const kids = (n: HtmlNode) => Array.from(n.childNodes);
const tagOf = (n: HtmlNode) => n.nodeName.toUpperCase();
const attr = (n: HtmlNode, name: string) => n.getAttribute?.(name) ?? '';

/** the first match below a node, not looking inside `stop` tags */
function find(node: HtmlNode, match: (n: HtmlNode) => boolean, stop: string[] = []): HtmlNode | undefined {
  for (const c of kids(node)) {
    if (c.nodeType !== ELEMENT) continue;
    if (match(c)) return c;
    const hit = stop.includes(tagOf(c)) ? undefined : find(c, match, stop);
    if (hit) return hit;
  }
  return undefined;
}

// the marker goes against the words: `** bold**` is not bold
function wrap(text: string, marker: string): string {
  const words = text.trim();
  if (!words || words.includes('\n') || words.includes(marker)) return text;
  const at = text.indexOf(words);
  return text.slice(0, at) + marker + words + marker + text.slice(at + words.length);
}

function inline(n: HtmlNode): string {
  if (n.nodeType === TEXT) return (n.textContent ?? '').replace(/\s+/g, ' ');
  const tag = tagOf(n);
  if (n.nodeType !== ELEMENT || SKIP.has(tag)) return '';
  if (tag === 'BR') return '\n';
  if (tag === 'CODE') return wrap(n.textContent ?? '', '`');
  const text = kids(n).map(inline).join('');
  // Google Docs wraps a whole copy in <b style="font-weight:normal">
  if (tag === 'STRONG' || tag === 'B') return /font-weight:\s*(normal|400)/.test(attr(n, 'style')) ? text : wrap(text, '**');
  if (tag === 'EM' || tag === 'I') return wrap(text, '_');
  if (tag === 'DEL' || tag === 'S') return wrap(text, '~~');
  if (tag === 'A') return link(text, attr(n, 'href'));
  return text;
}

function link(text: string, href: string): string {
  const label = text.trim();
  if (!label || !/^https?:\/\//i.test(href) || /[[\]\n]/.test(label)) return text;
  return label === href ? href : `[${label}](${href})`;
}

function rawText(n: HtmlNode): string {
  if (n.nodeType === TEXT) return n.textContent ?? '';
  if (tagOf(n) === 'BR') return '\n';
  return SKIP.has(tagOf(n)) ? '' : kids(n).map(rawText).join('');
}

function preBlock(pre: HtmlNode): ClipBlock {
  // chat apps put a title bar inside <pre>, so the <code> alone is the source
  const code = find(pre, (n) => tagOf(n) === 'CODE');
  const language = /\blang(?:uage)?-([\w+#.-]+)/.exec(`${code ? attr(code, 'class') : ''} ${attr(pre, 'class')}`)?.[1];
  return codeBlock(rawText(code ?? pre).replace(/\n$/, ''), language);
}

function cellText(cell: HtmlNode): string {
  return toBlocks(kids(cell))
    .map((b) => (b.props.items as string[] | undefined)?.join('\n') ?? (b.props.code as string | undefined) ?? b.text)
    .join('\n');
}

function tableRows(node: HtmlNode, out: string[][] = []): string[][] {
  for (const c of kids(node)) {
    if (tagOf(c) === 'TR') out.push(kids(c).filter((x) => ['TH', 'TD'].includes(tagOf(x))).map(cellText));
    else if (c.nodeType === ELEMENT) tableRows(c, out);
  }
  return out;
}

function listItem(li: HtmlNode, type: 'bulleted' | 'numbered', out: ClipBlock[]): void {
  const inside = toBlocks(kids(li));
  const words = inside[0]?.type === 'paragraph' ? inside.shift()!.text : '';
  const box = find(li, (n) => tagOf(n) === 'INPUT' && attr(n, 'type') === 'checkbox', ['UL', 'OL']);
  if (box) out.push(mk('task', words, {}, box.getAttribute?.('checked') != null ? 1 : 0));
  else if (words) pushItem(out, type, words);
  for (const b of inside) {
    // lists are flat here, so a nested list joins its parent
    if (b.type === 'bulleted' || b.type === 'numbered') (b.props.items as string[]).forEach((i) => pushItem(out, type, i));
    else out.push(b);
  }
}

export function toBlocks(nodes: HtmlNode[]): ClipBlock[] {
  const out: ClipBlock[] = [];
  let line = '';
  const flush = () => {
    for (const l of line.split('\n')) if (l.trim()) out.push(mk('paragraph', l.trim()));
    line = '';
  };

  for (const n of nodes) {
    const tag = tagOf(n);
    if (n.nodeType === ELEMENT && SKIP.has(tag)) continue;
    const isBlock = BLOCK.has(tag);
    if (!isBlock && !(n.nodeType === ELEMENT && find(n, (c) => BLOCK.has(tagOf(c))))) {
      line += inline(n);
      continue;
    }
    flush();
    if (/^H[1-6]$/.test(tag)) {
      const text = kids(n).map(inline).join('').replace(/\s+/g, ' ').trim();
      // two heading sizes exist, as in pasteMarkdown
      if (text) out.push(mk('heading', text, { level: tag === 'H1' ? 1 : 2 }));
    } else if (tag === 'PRE') out.push(preBlock(n));
    else if (tag === 'HR') out.push(mk('divider'));
    else if (tag === 'TABLE') {
      const rows = tableRows(n);
      if (rows[0]?.length) out.push(tableBlock(rows));
    } else if (tag === 'UL' || tag === 'OL') {
      const type = tag === 'OL' ? 'numbered' : 'bulleted';
      for (const c of kids(n)) {
        if (tagOf(c) === 'LI') listItem(c, type, out);
        else out.push(...toBlocks([c]));
      }
    } else if (tag === 'BLOCKQUOTE') {
      out.push(...toBlocks(kids(n)).map((b) => (b.type === 'paragraph' ? mk('quote', b.text) : b)));
    } else out.push(...toBlocks(kids(n)));
  }
  flush();
  return out;
}

/** The blocks in a formatted paste, or none when it carries no structure worth keeping. */
export function blocksFromHtml(html: string): ClipBlock[] {
  if (typeof DOMParser === 'undefined') return [];
  // a parsed document is inert: no script runs and no image loads
  const blocks = toBlocks(kids(new DOMParser().parseFromString(html, 'text/html').body));
  return blocks.some((b) => b.type !== 'paragraph') ? blocks : [];
}
