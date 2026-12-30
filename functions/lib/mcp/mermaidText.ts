// An agent's page text with ```mermaid in it: the diagrams become code blocks, which the app draws.
import type { ClipBlock } from '../../../src/core/editor/clipboard';
import { codeBlock, mk } from '../../../src/core/editor/clipBlock';

const MERMAID = /^[ \t]*```[ \t]*mermaid[^\n]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gim;

/** Text without a diagram stays one Text area, as before. */
export function descriptionBlocks(description: string): ClipBlock[] {
  const out: ClipBlock[] = [];
  const addText = (part: string) => { if (part.trim()) out.push(mk('textarea', part.trim())); };
  const text = description.replace(/\r\n?/g, '\n');
  let from = 0;
  for (const m of text.matchAll(MERMAID)) {
    addText(text.slice(from, m.index));
    out.push(codeBlock(m[1]!, 'mermaid'));
    from = m.index! + m[0].length;
  }
  addText(text.slice(from));
  return out;
}

/** A code block's source as an agent reads it back. */
export function fenced(props: { code?: string; language?: string } | null): string {
  return `\`\`\`${props?.language ?? ''}\n${props?.code ?? ''}\n\`\`\``;
}
