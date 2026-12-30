<script setup lang="ts">
/**
 * DetailPane — the mail-like detail on the right of the Archive page.
 * Spec: design_skiil.md §Archive "Detail pane". Action bar + title + property grid + body
 * (paragraph + subtasks) + activity. Child blocks are read LIVE for the selected item.
 * Subtasks write through blockService, same path as the list.
 */
import { db, type BlockRow } from '@/core/db/schema';
import { useLiveQuery } from '@/composables/useLiveQuery';
import { blockService } from '@/services/block.service';
import { useDetailContent } from './useDetailContent';
import ContentStarter from './ContentStarter.vue';
import DetailActionBar from './DetailPane/DetailActionBar.vue';
import DetailProps from './DetailPane/DetailProps.vue';
import { useUiStore } from '@/stores/ui.store';
import { useReadOnly } from '@/composables/useReadOnly';
import SubtaskRow from '@/features/editor/blocks/SubtaskRow.vue';
import SelectionToolbar from '@/features/editor/document/SelectionToolbar.vue';
import EditableText from '@/components/primitives/EditableText.vue';
import { debounce } from '@/utils/debounce';

/**
 * `showBack` turns the pane into a pushed VIEW rather than a column: below 900px there is no room
 * for two panes, so ArchivePage swaps the list out for this and the ← is the only way back. Without
 * it the pane was simply `display: none` under that width and tapping a task led nowhere at all.
 */
const props = withDefaults(defineProps<{ block: BlockRow | null; showBack?: boolean }>(), { showBack: false });
/**
 * `moved` fires once the item has left this pane's remit. The pane cannot act on that itself —
 * selection and which column is on screen both belong to ArchivePage — and without it the phone
 * sat on the detail of a task it had just archived (see `moveToArchive`).
 */
const emit = defineEmits<{ back: []; moved: ['archive' | 'trash'] }>();
const ui = useUiStore();

// live children of the selected block
// deps: re-subscribe when the SELECTION changes — picking an item is not a database write, and the
// first run (nothing selected yet) touches no table for Dexie to watch
const children = useLiveQuery<BlockRow[]>(
  () =>
    props.block
      ? db.blocks.where('parentBlock').equals(props.block.id).filter((b) => !b.deletedAt).sortBy('position')
      : Promise.resolve([]),
  [],
  () => props.block?.id,
);

/*
 * ONE content area, in position order — not NOTES above SUBTASKS.
 *
 * The split was by TYPE: paragraphs were notes, everything else was a subtask. That held only while
 * a subtask could only ever be a checkbox. Now that Enter gives a plain line and `/` can turn it
 * into anything, a type split means the row you are typing into JUMPS to another section of the
 * pane the moment its type changes — press Enter under a subtask and the caret leaves for the NOTES
 * heading above. It also asked the user a question they cannot answer before writing: is this
 * sentence a note or a subtask? The order they wrote things in is the answer they actually have.
 *
 * Rendering every child through SubtaskRow keeps the promise the split was there to keep — every
 * child is drawn by exactly one thing — without a filter that can silently drop a type nobody
 * thought of. SubtaskRow already branches on `task` vs anything else, and recurses.
 */

/** children of this item — a note is a paragraph child, a subtask is a task child */
async function addChild(type: 'paragraph' | 'task') {
  if (!props.block) return;
  const id = await blockService.createBlock(props.block.noteId, type, { parentBlock: props.block.id });
  ui.setFocus(id);
}
const addNote = () => addChild('paragraph');
const addSubtask = () => addChild('task');

/**
 * The title is editable here, and it has to be.
 *
 * On a phone the list row no longer opens an editor — tapping it opens THIS view — so if the title
 * were still a static <h2> there would be no way to rename a task on a phone at all. In the detail
 * there is also nothing else a click on the title could mean, so unlike the list row it needs no
 * select-first step.
 *
 * Reads `props.block` at call time rather than closing over an id: this component is reused across
 * selections, so a captured id would write the previous item's text into the current one.
 */
const saveTitle = debounce((text: string) => {
  if (props.block) blockService.updateBlock(props.block.id, { text });
}, 300);

const readOnly = useReadOnly();

const { root, content, marks, onContentPaste } = useDetailContent(children);
</script>

<template>
  <section ref="root" class="detail" v-if="block">
    <DetailActionBar :block="block" :show-back="showBack" @back="emit('back')" @moved="(to) => emit('moved', to)" />

    <div class="body">
      <!-- keyed on the block: the field is reused across selections, and a stale one would keep
           showing (and saving) the previous item's text -->
      <EditableText
        :key="block.id"
        class="title"
        tag="h2"
        marks
        :model-value="block.text ?? ''"
        placeholder="Untitled task"
        @input="saveTitle"
      />

      <DetailProps :block="block" />

      <hr class="rule" />

      <!-- The writing space: real editable content for this item, not a read-only echo.
           Every line is a child block, so it saves and syncs like any other block. Plain text is
           the default and a checkbox is a choice — hence two buttons, with the free line first. -->
      <div ref="content" class="content" @paste="onContentPaste">
        <div class="detlabel">CONTENT</div>
        <div
          v-for="c in children"
          :key="c.id"
          class="blk line"
          :class="{ marked: ui.selectedBlockIds.includes(c.id) }"
          :data-block-id="c.id"
          @click="marks.onRowClick(c, $event)"
          @contextmenu="marks.onRowContextMenu(c, $event)"
        >
          <SubtaskRow :block="c" />
        </div>
        <ContentStarter v-if="!children.length && !readOnly" :key="block.id" :item="block" />
        <div v-if="!readOnly" class="addrow">
          <button class="addnote" @click="addNote">+ Write a line</button>
          <button class="addnote" @click="addSubtask">+ Add a subtask</button>
        </div>
      </div>
    </div>

    <SelectionToolbar
      v-if="marks.hasSelection.value"
      :count="ui.selectedBlockIds.length"
      :copied="marks.copied.value"
      :can-mark="marks.canMark.value"
      :bold-on="marks.boldOn.value"
      :strike-on="marks.strikeOn.value"
      @copy="marks.copySelection"
      @duplicate="marks.duplicateSelection"
      @mark="marks.markSelection"
      @remove="marks.deleteSelection"
      @done="ui.clearSelection()"
    />
  </section>

  <!--
    Nothing selected. On a phone this is a DEAD END without the ← : the list has been swapped out
    for this pane, and if the selection empties while you are standing here — trashing the item you
    were reading did exactly that — there is no control left on screen that goes anywhere.
  -->
  <section class="detail empty" v-else>
    <div v-if="showBack" class="emptybar">
      <button class="back" aria-label="Back to list" @click="emit('back')">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
             stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M15 18 9 12l6-6" />
        </svg>
      </button>
    </div>
    <p>Select an item to see its details.</p>
  </section>
</template>

<style scoped>
.detail { flex: 1; min-inline-size: 0; block-size: 100%; display: flex; flex-direction: column; background: var(--surface); }
.detail.empty { align-items: center; justify-content: center; color: var(--ink-faint); font: 400 13.5px var(--font-ui); position: relative; }
/* the ← pins to the corner rather than joining the centred column — it is chrome, not content */
.emptybar { position: absolute; inset-block-start: 4px; inset-inline-start: 8px; }

.saved { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 6px; font: 500 11.5px var(--font-ui); color: var(--ink-faint); }

/* the padding centres a 760px column so the scrollbar stays at the pane's edge */
.body { flex: 1; overflow-y: auto; padding: 26px max(32px, calc((100% - 760px) / 2)) 40px; }
@media (min-width: 1600px) { .body { padding-inline: max(40px, calc((100% - 860px) / 2)); } }
.title { font: 800 23px/1.2 var(--font-ui); letter-spacing: -0.4px; color: var(--ink); margin: 0 0 18px; }

.detlabel { font: 700 10px var(--font-ui); letter-spacing: 0.6px; color: var(--ink-faint); }

.rule { border: none; border-top: 1px solid var(--border); margin: 18px 0; }
.para { font: 400 14px/1.7 var(--font-ui); color: var(--ink-muted); margin: 0 0 16px; }

.subs { list-style: none; margin: 0 0 20px; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.sub { display: flex; align-items: center; gap: 10px; font: 500 13px var(--font-ui); color: var(--ink-body); }
/* a plain span, so no placeholder to double-fade — but it is the same 'done' in the same panel,
   and the token keeps it legible in light mode too (opacity 0.45 left it at 2.65:1) */
.sub.done span { text-decoration: line-through; color: var(--ink-faint); }

/* the writing space */
.content { margin-bottom: 12px; }
.content.drag-selecting { user-select: none; }
.line { border-radius: var(--r-row); }
/* the same wash and edge as a marked block on a Single page */
.line.marked { background: color-mix(in srgb, var(--accent) 20%, transparent); box-shadow: inset 0 0 0 1.5px var(--accent); }
.addrow { display: flex; flex-wrap: wrap; gap: 8px; }
.addnote { border: 1px dashed var(--border-strong); background: none; cursor: pointer; border-radius: var(--r-control); padding: 7px 12px; font: 500 12px var(--font-ui); color: var(--ink-ghost); margin-top: 6px; }
.addnote:hover { border-color: var(--accent); color: var(--accent-deep); }

/* a square target, not a text button — 44px on every side without an invisible overlay */
.back {
  display: grid; place-items: center; flex: none;
  inline-size: 44px; block-size: 44px; margin-inline-start: -10px;
  border: none; background: none; cursor: pointer; border-radius: 50%;
  color: var(--ink-body);
}
.back:hover { background: var(--surface-muted); }
.back:active { background: var(--divider-faint); }

/*
 * Below 900px this is not a column beside the list — ArchivePage renders it INSTEAD of the list,
 * full width, with the ← above. It used to be `display: none` here, which is why tapping a task on
 * a phone appeared to do nothing: the row highlighted and the thing it selected was unreachable.
 */
@media (max-width: 720px) {
  .body { padding: 18px 18px calc(96px + env(safe-area-inset-bottom)); }
  .title { font-size: 20px; }
}
</style>
