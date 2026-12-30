// Multi-line markdown pasted into an empty Text block, split into blocks by the M2 rules — markdown-v3.md §M5.
import { envelopeFromHtml, type ClipBlock } from './clipboard';
import { codeBlock, mk, pushItem, tableBlock } from './clipBlock';
import { blocksFromHtml } from './pasteHtml';

// a longer fence can hold a ``` inside it; words after the language are ignored
const FENCE_OPEN = /^(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/;
const TASK = /^(?:(?:[-*+•]|\d+[.)])\s+)?\[([ xX]?)\]\s+(.*)$/;
const BULLET = /^[-*+•]\s+(.*)$/;
const NUMBERED = /^\d+[.)]\s+(.*)$/;
const QUOTE = /^(?:>\s?)+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const DIVIDER = /^(?:-{3,}|\*{3,}|_{3,})$/;
const TABLE_RULE = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;

// `\|` is parked on a NUL, not matched with a lookbehind: older Safari can't parse one
const tableCells = (line: string) =>
  line.trim().replace(/\\\|/g, '\0').replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/\0/g, '|'));

const isTableRow = (line = '') => line.includes('|');

function opensTable(line: string, next = ''): boolean {
  return isTableRow(line) && isTableRow(next) && TABLE_RULE.test(next.trim()) && tableCells(line).length === tableCells(next).length;
}

function closesFence(line: string, fence: string): boolean {
  const l = line.trim();
  return l.length >= fence.length && l === fence[0]!.repeat(l.length);
}

/** true when the paste has two or more non-blank lines, or opens a code fence */
export function isMultiLine(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines.length > 1 || (lines.length === 1 && FENCE_OPEN.test(lines[0]!.trim()));
}

// one line that is itself a block (`---`, `# Title`, `- item`, `[x] done`, `> note`); a plain sentence isn't
export function isMarkdownLine(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines.length === 1 && markdownToBlocks(lines[0]!)[0]?.type !== 'paragraph';
}

export function markdownToBlocks(text: string): ClipBlock[] {
  const out: ClipBlock[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;

    let m: RegExpMatchArray | null;
    if ((m = line.match(FENCE_OPEN))) {
      const body: string[] = [];
      // a fence inside a list is indented; its lines lose that much, no more
      const indent = new RegExp(`^\\s{0,${lines[i]!.search(/\S/)}}`);
      // an unclosed fence runs to the end of the paste
      while (++i < lines.length && !closesFence(lines[i]!, m[1]!)) body.push(lines[i]!.replace(indent, ''));
      out.push(codeBlock(body.join('\n'), m[2]));
    } else if (opensTable(line, lines[i + 1])) {
      const rows = [tableCells(line)];
      i++; // the |---| line
      while (lines[i + 1]?.trim() && isTableRow(lines[i + 1])) rows.push(tableCells(lines[++i]!));
      out.push(tableBlock(rows));
    } else if ((m = line.match(TASK))) out.push(mk('task', m[2], {}, m[1]!.toLowerCase() === 'x' ? 1 : 0));
    else if ((m = line.match(BULLET))) pushItem(out, 'bulleted', m[1]!);
    else if ((m = line.match(NUMBERED))) pushItem(out, 'numbered', m[1]!);
    else if ((m = line.match(QUOTE))) out.push(mk('quote', m[1]));
    // two heading sizes exist: # is the large one, the rest the section size
    else if ((m = line.match(HEADING))) out.push(mk('heading', m[2], { level: m[1]!.length === 1 ? 1 : 2 }));
    else if (DIVIDER.test(line)) out.push(mk('divider'));
    else out.push(mk('paragraph', line));
  }
  return out;
}

/**
 * A paste as blocks, one per line. The formatted copy wins, since rendered code has lines that look
 * like markdown (`# comment`); a ``` in the plain text means that side is the markdown source.
 */
export function splitPaste(text: string, html?: string): ClipBlock[] {
  const copied = html ? envelopeFromHtml(html) : null; // Notevra's own copy, lossless
  if (copied) return copied.blocks;
  const isSource = text.split(/\r?\n/).some((l) => FENCE_OPEN.test(l.trim()));
  const formatted = html && !isSource ? blocksFromHtml(html) : [];
  return formatted.length ? formatted : markdownToBlocks(text);
}

// plain lines keep their shape in one Text area; markdown still splits into blocks
export function pastedBlocks(text: string, html?: string): ClipBlock[] {
  const blocks = splitPaste(text, html);
  if (blocks.length < 2 || blocks.some((b) => b.type !== 'paragraph')) return blocks;
  return [mk('textarea', text.replace(/\r\n?/g, '\n').trim())];
}

// for an Archive list: every line a task, markers dropped, [x] ticked; a code fence stays one task
export function markdownToTasks(text: string): ClipBlock[] {
  return markdownToBlocks(text)
    .flatMap((b): ClipBlock[] => {
      if (b.type === 'task') return [b];
      if (b.type === 'bulleted' || b.type === 'numbered') return (b.props.items as string[]).map((t) => mk('task', t));
      if (b.type === 'divider') return [];
      if (b.type === 'code') return [mk('task', String(b.props.code ?? ''))];
      return [mk('task', b.text)];
    })
    .filter((b) => b.text.trim());
}
