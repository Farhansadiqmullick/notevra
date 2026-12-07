// The Archive detail's Content: paste rules and ↑ / ↓ between its fields, as on a Single page.
import { ref, type Ref } from 'vue';
import type { BlockRow } from '@/core/db/schema';
import { pastedBlocks } from '@/core/editor/pasteMarkdown';
import { useArrowNav } from '@/features/editor/document/arrowNav';
import { pasteIntoEmpty, pasteBelowLine } from './pasteIntoEmpty';

/** @param children the item's Content lines */
export function useDetailContent(children: Ref<BlockRow[]>) {
  // ↑ / ↓ walk from the title through every Content line
  const root = ref<HTMLElement | null>(null);
  useArrowNav(root, () => false);

  // a multi-line paste into a Content line becomes a Text area (or blocks, for markdown)
  function onContentPaste(e: ClipboardEvent) {
    if (e.defaultPrevented) return;
    const id = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId;
    const into = children.value.find((c) => c.id === id);
    if (into) pasteIntoEmpty(e, into, pastedBlocks) || pasteBelowLine(e, into, pastedBlocks);
  }

  return { root, onContentPaste };
}
