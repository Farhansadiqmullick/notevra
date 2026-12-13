<script setup lang="ts">
/** Code block. Chrome bar (filename + language) + editable monospace body (props.code).
 *  `multiline` so Enter inserts a real newline instead of adding a new block. */
import { computed } from 'vue';
import EditableText from '@/components/primitives/EditableText.vue';
import MermaidDiagram from './MermaidDiagram.vue';
import { blockService } from '@/services/block.service';
import { debounce } from '@/utils/debounce';
import { useUiStore } from '@/stores/ui.store';
import type { BlockRow } from '@/core/db/schema';

const props = defineProps<{ block: BlockRow }>();
const ui = useUiStore();
// just made from ``` : put the caret in the code
const fresh = ui.focusBlockId === props.block.id && Date.now() - ui.focusAt < 4000;
const filename = computed(() => props.block.props?.filename as string | undefined);
const language = computed(() => props.block.props?.language as string | undefined);
const code = computed(() => (props.block.props?.code as string | undefined) ?? props.block.text ?? '');

const isMermaid = computed(() => language.value?.trim().toLowerCase() === 'mermaid');
const showDiagram = computed(() => isMermaid.value && props.block.props?.view !== 'code' && !!code.value.trim());

const save = debounce((text: string) => {
  blockService.updateBlock(props.block.id, { props: { ...props.block.props, code: text } });
}, 300);

// folds in un-saved typing, so switching views never writes the old code back
function setView(view: 'code' | 'diagram') {
  const typed = save.pending()?.[0];
  save.cancel();
  blockService.updateBlock(props.block.id, { props: { ...props.block.props, code: typed ?? code.value, view } });
}
</script>

<template>
  <div class="code">
    <div class="chrome">
      <span class="file">{{ filename }}</span>
      <span class="meta">
        <span class="lang">{{ language }}</span>
        <button
          v-if="isMermaid && code.trim()"
          type="button"
          class="view"
          @click="setView(showDiagram ? 'code' : 'diagram')"
        >{{ showDiagram ? 'Code' : 'Diagram' }}</button>
      </span>
    </div>
    <MermaidDiagram v-if="showDiagram" :id="block.id" :code="code" />
    <EditableText
      v-else
      tag="pre"
      class="body"
      multiline
      :model-value="code"
      :autofocus="fresh"
      placeholder="Code"
      @input="save"
    />
  </div>
</template>

<style scoped>
.code { border-radius: var(--r-item); overflow: hidden; border: 1px solid var(--code-chrome); margin: 6px 0 16px; }
.chrome { display: flex; justify-content: space-between; background: var(--code-chrome); padding: 8px 13px; }
.file, .lang { font: 500 10.5px 'JetBrains Mono'; color: var(--code-meta); }
.meta { display: flex; align-items: center; gap: 10px; }
.view { font: 600 10.5px 'JetBrains Mono'; color: var(--code-ink); background: none; border: 1px solid var(--code-meta); border-radius: 6px; padding: 1px 8px; cursor: pointer; }
.view:hover { border-color: var(--code-ink); }
.body { background: var(--code-bg); padding: 14px 16px; margin: 0; overflow-x: auto; font: 400 12px/1.8 'JetBrains Mono'; color: var(--code-ink); white-space: pre; }
</style>
