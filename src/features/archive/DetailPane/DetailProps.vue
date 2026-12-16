<script setup lang="ts">
// The detail pane's DETAILS: a read-only summary, or the properties editor after Edit.
import { computed, ref, watch } from 'vue';
import type { BlockRow } from '@/core/db/schema';
import { useReadOnly } from '@/composables/useReadOnly';
import BlockPropertiesPanel from '@/features/editor/BlockPropertiesPanel.vue';
import BaseChip from '@/components/primitives/BaseChip.vue';
import TagChip from '@/components/primitives/TagChip.vue';
import { useTagColors } from '@/composables/useTagColors';
import AppIcon from '@/components/primitives/AppIcon.vue';

const props = defineProps<{ block: BlockRow }>();
const readOnly = useReadOnly();

const due = computed(() => props.block?.props?.due as string | undefined);
const priority = computed(() => props.block?.props?.priority as string | undefined);
const tags = computed(() => (props.block?.props?.tags as string[] | undefined) ?? []);
const { roleForNote } = useTagColors();
const assigneeName = computed(() => {
  const a = props.block?.props?.assignee;
  return typeof a === 'string' ? a : (a as { name?: string } | undefined)?.name ?? '';
});

/** details editor is collapsed by default; opening it reveals the real inputs (autosaving) */
const editing = ref(false);
watch(() => props.block?.id, () => (editing.value = false)); // don't carry edit state to another item

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
</script>

<template>
      <!-- Details: read-only summary until you click Edit, then the real editor.
           Autosaves (like everywhere else) — Done just collapses the form. -->
      <div class="dethead">
        <span class="detlabel">DETAILS</span>
        <button v-if="!readOnly" class="edit-toggle" @click="editing = !editing">
          <template v-if="editing"><span class="tick"><AppIcon name="check" /></span> Done</template>
          <template v-else>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            Edit
          </template>
        </button>
      </div>

      <BlockPropertiesPanel v-if="editing" :key="block.id" :block="block" />

      <dl v-else class="props">
        <dt>Due</dt>
        <dd>{{ due || 'No date' }}</dd>
        <dt>Priority</dt>
        <dd><BaseChip v-if="priority" :label="cap(priority)" :tone="priority === 'high' ? 'danger' : 'warn'" dot /><span v-else class="none">—</span></dd>
        <dt>Assignee</dt>
        <dd>{{ assigneeName || '—' }}</dd>
        <dt>Tags</dt>
        <dd class="tagrow">
          <TagChip v-for="t in tags" :key="t" :label="t" :role="roleForNote(t, block?.noteId)" />
          <span v-if="!tags.length" class="none">—</span>
        </dd>
      </dl>
</template>

<style scoped>
.props { display: grid; grid-template-columns: 76px 1fr; row-gap: 10px; column-gap: 14px; margin: 0; align-items: center; }
.props dt { font: 500 12.5px var(--font-ui); color: var(--ink-muted); margin: 0; }
.props dd { margin: 0; font: 500 13px var(--font-ui); color: var(--ink-body); }
.tagrow { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dethead { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.detlabel { font: 700 10px var(--font-ui); letter-spacing: 0.6px; color: var(--ink-faint); }
.edit-toggle { border: 1px solid var(--border-strong); background: var(--surface); cursor: pointer; border-radius: var(--r-control); padding: 4px 10px; font: 600 11px var(--font-ui); color: var(--ink-secondary); }
.edit-toggle:hover { border-color: var(--accent); color: var(--accent-deep); }
.none { color: var(--ink-ghost); }
</style>
