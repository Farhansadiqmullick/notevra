<script setup lang="ts">
// An Archive item's empty Content: a text line ready to write in, saved as a block on the first key or paste.
import EditableText from '@/components/primitives/EditableText.vue';
import { slashAt } from '@/components/primitives/useSlashMenu';
import { blockService } from '@/services/block.service';
import { useUiStore } from '@/stores/ui.store';
import { CLIP_FORMAT, CLIP_VERSION, type ClipBlock } from '@/core/editor/clipboard';
import { isMarkdownLine, isMultiLine, splitPaste } from '@/core/editor/pasteMarkdown';
import type { BlockRow } from '@/core/db/schema';

const props = defineProps<{ item: BlockRow }>();
const ui = useUiStore();
let pending: string | null = null; // what's typed while the block is still being made

async function start(text: string) {
  if (pending !== null) return void (pending = text);
  pending = text;
  try {
    let written = text;
    const id = await blockService.createBlock(props.item.noteId, 'paragraph', { parentBlock: props.item.id, text: written });
    // handed over at once, so the new row claims the caret as it mounts; a `/` opens the menu there
    ui.setFocus(id, { withSlash: slashAt(written)?.start === 0 });
    while (pending !== written) {
      written = pending;
      await blockService.updateBlock(id, { text: written });
    }
  } finally {
    pending = null;
  }
}

function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!isMultiLine(text) && !isMarkdownLine(text)) return; // one plain line types in, as a key would
  e.preventDefault();
  void land(splitPaste(text, e.clipboardData?.getData('text/html')));
}

async function land(blocks: ClipBlock[]) {
  const envelope = { format: CLIP_FORMAT, version: CLIP_VERSION, blocks };
  const ids = await blockService.pasteBlocks(props.item.noteId, envelope, { parentBlock: props.item.id });
  if (ids[0]) ui.setFocus(ids[0]);
}
</script>

<template>
  <div class="starter" @paste="onPaste">
    <EditableText class="body" multiline model-value="" placeholder="Write or paste — Enter starts a new line, / for blocks" @input="start" />
  </div>
</template>

<style scoped>
/* the Text area block's own type, so nothing shifts when the real block takes over */
.starter { margin: 2px 0 6px; }
.body { font: 400 14px/1.75 var(--font-ui); color: var(--ink-muted); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
