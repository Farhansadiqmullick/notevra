<script setup lang="ts">
// Header "Comments": the page's general thread, and every line that has comments (click to jump there).
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { db, type BlockRow } from '@/core/db/schema';
import { useLiveQuery } from '@/composables/useLiveQuery';
import { useComments, threadRequest } from '@/composables/useComments';
import { PAGE_THREAD } from '@/services/comment.service';
import { blockLabel } from '@/core/editor/blockLabel';
import AppIcon from '@/components/primitives/AppIcon.vue';
import CommentList from './CommentList.vue';
import CommentComposer from './CommentComposer.vue';

const props = defineProps<{ noteId: string }>();
const comments = useComments(() => props.noteId, { sync: false });

const topLevel = useLiveQuery<BlockRow[]>(
  () => db.blocks.where('noteId').equals(props.noteId).filter((b) => !b.deletedAt && b.parentBlock == null).sortBy('position'),
  [],
  () => props.noteId,
);

const general = computed(() => comments.byBlock.value.get(PAGE_THREAD) ?? []);
// in document order; a deleted line's thread goes with it
const lines = computed(() =>
  topLevel.value.flatMap((b) => {
    const list = comments.byBlock.value.get(b.id);
    return list?.length ? [{ block: b, list, last: list[list.length - 1]! }] : [];
  }),
);
const total = computed(() => general.value.length + lines.value.reduce((n, l) => n + l.list.length, 0));

const open = ref(false);

function toggle() {
  open.value = !open.value;
}
function jump(blockId: string) {
  open.value = false;
  document.querySelector(`.blk[data-block-id="${blockId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  threadRequest.value = { noteId: props.noteId, blockId, at: Date.now() };
}

function onDocDown(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest('.comments-panel')) open.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false;
}
watch(open, (v) => {
  if (v) {
    nextTick(() => document.addEventListener('mousedown', onDocDown));
    document.addEventListener('keydown', onKey);
  } else {
    document.removeEventListener('mousedown', onDocDown);
    document.removeEventListener('keydown', onKey);
  }
});
onUnmounted(() => {
  document.removeEventListener('mousedown', onDocDown);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div v-if="comments.enabled.value" class="comments-panel">
    <button
      type="button"
      class="cp-btn"
      :class="{ on: open, has: total > 0 }"
      :aria-expanded="open"
      :title="total ? `${total} comment${total > 1 ? 's' : ''} on this page` : 'Comments'"
      @click="toggle"
    >
      <AppIcon name="comment" :size="13" />
      <span class="lbl">Comments</span>
      <span v-if="total" class="count">{{ total }}</span>
    </button>

    <div v-if="open" class="menu" role="dialog" aria-label="Comments on this page">
      <section>
        <div class="menu-head">GENERAL</div>
        <CommentList
          v-if="general.length"
          :comments="general"
          :can-edit="comments.canEdit"
          :can-delete="comments.canDelete"
          @edit="comments.edit"
          @remove="comments.remove"
        />
        <p v-else class="empty">Anything about the page as a whole.</p>
        <CommentComposer placeholder="Write about this page…" @send="(body) => comments.add(PAGE_THREAD, body)" />
      </section>

      <section class="on-lines">
        <div class="menu-head">ON LINES</div>
        <ul v-if="lines.length" class="lines">
          <li v-for="l in lines" :key="l.block.id">
            <button type="button" class="line" @click="jump(l.block.id)">
              <span class="quote">“{{ blockLabel(l.block) }}”</span>
              <span class="n"><AppIcon name="comment" :size="11" /> {{ l.list.length }}</span>
              <span class="last"><strong>{{ l.last.authorName }}:</strong> {{ l.last.body }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="empty">
          No comments on lines yet. Hover a line and click <strong>Comment</strong> in the margin, or press and hold a line on a phone.
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.comments-panel { position: relative; flex: none; }
.cp-btn {
  display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
  border: 1px solid var(--border-strong); background: var(--surface); border-radius: var(--r-control);
  padding: 5px 10px; font: 600 11.5px var(--font-ui); color: var(--ink-muted);
}
.cp-btn:hover, .cp-btn.on { color: var(--ink-body); border-color: var(--border-hover); background: var(--surface-subtle); }
.cp-btn.has { color: var(--accent-deep); }
.count { font: 700 10px/1 var(--font-ui); color: #fff; background: var(--accent); border-radius: 999px; padding: 2px 6px; }

.menu {
  position: absolute; inset-block-start: calc(100% + 6px); inset-inline-end: 0; z-index: 80;
  inline-size: 340px; max-block-size: 70vh; overflow-y: auto;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-item);
  box-shadow: var(--sh-pop, var(--sh-hairline)); padding: 8px 0;
  font: 13px/1.45 var(--font-ui); color: var(--ink-body);
}
.menu-head { font: 700 9.5px var(--font-ui); letter-spacing: 0.5px; color: var(--ink-faint); padding: 4px 14px 6px; }
.on-lines { border-block-start: 1px solid var(--divider-faint); margin-block-start: 6px; padding-block-start: 8px; }
.empty { margin: 0; padding: 2px 14px 8px; font: 500 12px/1.6 var(--font-ui); color: var(--ink-faint); }
.lines { list-style: none; margin: 0; padding: 0 6px; }
.line {
  display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; inline-size: 100%; text-align: start;
  border: none; background: none; border-radius: var(--r-row); padding: 7px 8px; cursor: pointer; font: inherit; color: inherit;
}
.line:hover { background: var(--accent-tint); }
.quote { font-weight: 600; color: var(--ink-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.n { display: inline-flex; align-items: center; gap: 3px; font: 700 10.5px var(--font-ui); color: var(--accent-deep); }
.last { grid-column: 1 / -1; font-size: 12px; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.last strong { color: var(--ink-secondary); font-weight: 600; }

@media (max-width: 900px) { .lbl { display: none; } }
@media (max-width: 720px) {
  .menu { position: fixed; inset-inline: 8px; inset-block-start: calc(56px + env(safe-area-inset-top)); inline-size: auto; }
}
</style>
