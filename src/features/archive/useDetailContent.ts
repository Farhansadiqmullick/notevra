// The Archive detail's Content: paste rules, ↑ / ↓ between its fields and picking lines, as on a Single page.
import { ref, type Ref } from 'vue';
import type { BlockRow } from '@/core/db/schema';
import { splitPaste } from '@/core/editor/pasteMarkdown';
import { useArrowNav } from '@/features/editor/document/arrowNav';
import { pasteIntoEmpty, pasteBelowLine } from './pasteIntoEmpty';
import { useArchiveMarks } from './useArchiveMarks';

/** @param children the item's Content lines */
export function useDetailContent(children: Ref<BlockRow[]>) {
  // ↑ / ↓ walk from the title through every Content line
  const root = ref<HTMLElement | null>(null);
  useArrowNav(root, () => false);

  // ⌘A and a mouse drag pick whole lines: text, code, tables and images alike
  const content = ref<HTMLElement | null>(null);
  const marks = useArchiveMarks(content, children, true);

  // a multi-line paste into a Content line becomes blocks, one per line, never one Text area
  function onContentPaste(e: ClipboardEvent) {
    if (e.defaultPrevented) return;
    const id = (e.target as HTMLElement | null)?.closest<HTMLElement>('.sub-wrap [data-block-id]')?.dataset.blockId;
    const into = children.value.find((c) => c.id === id);
    if (into) pasteIntoEmpty(e, into, splitPaste) || pasteBelowLine(e, into, splitPaste);
  }

  return { root, content, marks, onContentPaste };
}
