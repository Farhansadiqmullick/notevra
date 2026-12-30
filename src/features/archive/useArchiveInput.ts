// Archive page: a paste or a typed key with no field being edited lands in a new item's text field.
import { nextTick, onMounted, onUnmounted } from 'vue';
import { blockService } from '@/services/block.service';
import { useUiStore } from '@/stores/ui.store';
import { CLIP_FORMAT, CLIP_VERSION, envelopeFromHtml, type ClipBlock } from '@/core/editor/clipboard';
import { isMultiLine, markdownToBlocks, markdownToTasks } from '@/core/editor/pasteMarkdown';

const untitledItem = (children: ClipBlock[]): ClipBlock => ({ type: 'task', text: 'Untitled item', checked: 0, props: {}, children });

// one line is one item; anything longer is one item holding the paste as its Content. Copied Notevra tasks stay tasks
export function pastedItems(text: string, html?: string): ClipBlock[] {
  const envelope = html ? envelopeFromHtml(html) : null;
  if (envelope?.blocks.length) {
    return envelope.blocks.every((b) => b.type === 'task') ? envelope.blocks : [untitledItem(envelope.blocks)];
  }
  if (!isMultiLine(text)) return markdownToTasks(text);
  return [untitledItem(markdownToBlocks(text))];
}

/**
 * @param anchor the selected item; new items go right after it, else at the end
 * @param open selects the new item and puts the caret in it
 * @param locked true on a read-only page, where nothing typed or pasted makes an item
 */
export function useArchiveInput(
  noteId: string,
  anchor: () => string | null,
  open: (id: string) => void,
  locked: () => boolean = () => false,
) {
  const ui = useUiStore();
  let typed: string | null = null; // keys that arrive while the new item is still being made

  function busyElsewhere(target: EventTarget | null): boolean {
    if (locked() || ui.paletteOpen || ui.settingsOpen || document.querySelector('.scrim')) return true;
    // a caret is on its way to a field: the key belongs there, not to a new item
    if (Date.now() - ui.focusAt < 400) return true;
    const t = target as HTMLElement | null;
    return !!t?.isContentEditable || !!t?.closest?.('input, textarea, select, [role="menu"], [role="dialog"], .menu');
  }

  async function onPaste(e: ClipboardEvent) {
    if (e.defaultPrevented || busyElsewhere(e.target)) return;
    const blocks = pastedItems(e.clipboardData?.getData('text/plain') ?? '', e.clipboardData?.getData('text/html'));
    if (!blocks.length) return;
    e.preventDefault();
    const at = anchor();
    const ids = await blockService.pasteBlocks(noteId, { format: CLIP_FORMAT, version: CLIP_VERSION, blocks }, at ? { after: at } : {});
    if (ids[0]) open(ids[0]);
  }

  async function onKeydown(e: KeyboardEvent) {
    if (e.key.length !== 1 || e.key === ' ' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    if (e.defaultPrevented || busyElsewhere(e.target)) return;
    e.preventDefault();
    if (typed !== null) return void (typed += e.key);

    typed = e.key;
    try {
      const at = anchor();
      let written = typed;
      const id = at
        ? await blockService.insertAfter(at, 'task', { text: written })
        : await blockService.createBlock(noteId, 'task', { text: written });
      if (!id) return;
      while (typed !== written) {
        written = typed;
        await blockService.updateBlock(id, { text: written });
      }
      open(id);
      await nextTick();
    } finally {
      typed = null;
    }
  }

  onMounted(() => {
    document.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeydown);
  });
  onUnmounted(() => {
    document.removeEventListener('paste', onPaste);
    window.removeEventListener('keydown', onKeydown);
  });
}
