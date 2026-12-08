<script setup lang="ts">
// One block's comments as a card beside it (a sheet on phones); teleported so a read-only page can't swallow the typing.
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import type { CommentRow } from '@/core/db/schema';
import AppIcon from '@/components/primitives/AppIcon.vue';
import CommentList from './CommentList.vue';
import CommentComposer from './CommentComposer.vue';

const props = defineProps<{
  comments: CommentRow[];
  anchor: HTMLElement;
  canEdit: (c: CommentRow) => boolean;
  canDelete: (c: CommentRow) => boolean;
}>();
const emit = defineEmits<{ add: [body: string]; edit: [id: string, body: string]; remove: [id: string]; close: [] }>();

const WIDTH = 312;
const GAP = 44;
const card = ref<HTMLElement | null>(null);
const composer = ref<{ focus: () => void } | null>(null);
const sheet = ref(false);
const pos = ref({ top: 0, left: 0 });

// beside the block when the margin has room, otherwise just under it
function place() {
  sheet.value = window.matchMedia('(max-width: 720px)').matches;
  if (sheet.value) return;
  const r = props.anchor.getBoundingClientRect();
  const h = card.value?.offsetHeight ?? 220;
  const roomRight = window.innerWidth - (r.right + GAP) >= WIDTH + 12;
  const left = roomRight ? r.right + GAP : Math.min(Math.max(12, r.right - WIDTH), window.innerWidth - WIDTH - 12);
  const top = roomRight ? r.top - 6 : r.bottom + 6;
  pos.value = { left, top: Math.min(Math.max(12, top), window.innerHeight - h - 12) };
}

let frame = 0;
const onMove = () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(place);
};
function onDocDown(e: MouseEvent) {
  const t = e.target as Node;
  if (card.value?.contains(t) || props.anchor.contains(t)) return;
  emit('close');
}

onMounted(async () => {
  place();
  await nextTick();
  place();
  composer.value?.focus();
  window.addEventListener('scroll', onMove, true);
  window.addEventListener('resize', onMove);
  document.addEventListener('mousedown', onDocDown, true);
});
onUnmounted(() => {
  cancelAnimationFrame(frame);
  window.removeEventListener('scroll', onMove, true);
  window.removeEventListener('resize', onMove);
  document.removeEventListener('mousedown', onDocDown, true);
});

function send(body: string) {
  emit('add', body);
  nextTick(onMove);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="sheet" class="scrim" @mousedown="emit('close')" />
    <section
      ref="card"
      class="thread"
      :class="{ sheet }"
      :style="sheet ? undefined : { top: `${pos.top}px`, left: `${pos.left}px` }"
      role="dialog"
      aria-label="Comments"
      @keydown.esc.stop="emit('close')"
    >
      <header class="head">
        <AppIcon name="comment" :size="14" />
        <span class="title">{{ comments.length ? `${comments.length} comment${comments.length > 1 ? 's' : ''}` : 'New comment' }}</span>
        <button type="button" class="icon" title="Close" aria-label="Close" @click="emit('close')"><AppIcon name="close" :size="14" /></button>
      </header>
      <CommentList
        v-if="comments.length"
        class="scroll"
        :comments="comments"
        :can-edit="canEdit"
        :can-delete="canDelete"
        @edit="(id, body) => emit('edit', id, body)"
        @remove="(id) => emit('remove', id)"
      />
      <CommentComposer ref="composer" :placeholder="comments.length ? 'Reply…' : 'Add a comment…'" @send="send" />
    </section>
  </Teleport>
</template>

<style scoped>
.thread {
  position: fixed; z-index: 80; inline-size: 312px; max-block-size: min(70vh, 520px);
  display: flex; flex-direction: column;
  background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
  box-shadow: 0 18px 40px -18px rgba(20, 20, 50, 0.35), 0 2px 6px -2px rgba(20, 20, 50, 0.12);
  font: 13px/1.45 var(--font-ui); color: var(--ink-body);
  animation: pop 150ms cubic-bezier(0.2, 0.7, 0.2, 1);
}
@keyframes pop { from { opacity: 0; transform: translateY(4px) scale(0.98); } }
.thread.sheet {
  inset-inline: 0; inset-block-end: 0; inline-size: auto; max-block-size: 75vh;
  border-radius: 16px 16px 0 0; padding-block-end: env(safe-area-inset-bottom);
}
.scrim { position: fixed; inset: 0; z-index: 79; background: rgba(15, 15, 35, 0.25); }
.head { display: flex; align-items: center; gap: 6px; padding: 10px 10px 8px 14px; color: var(--accent-deep); border-block-end: 1px solid var(--divider-faint); }
.title { flex: 1; font: 700 11.5px var(--font-ui); color: var(--ink-secondary); }
.scroll { overflow-y: auto; }
.icon {
  inline-size: 24px; block-size: 24px; display: grid; place-items: center; flex: none;
  border: none; background: none; border-radius: 6px; cursor: pointer; color: var(--ink-faint);
}
.icon:hover { background: var(--divider-faint); color: var(--ink-secondary); }
@media (prefers-reduced-motion: reduce) { .thread { animation: none; } }
</style>
