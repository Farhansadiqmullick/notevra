<script setup lang="ts">
// A thread's comments: initials, name, role, time; the author edits, the author or an admin deletes.
import { ref } from 'vue';
import type { CommentRow } from '@/core/db/schema';
import AppIcon from '@/components/primitives/AppIcon.vue';
import { initialsOf } from '@/stores/profile.store';
import { ago } from '@/utils/relativeTime';
import { COMMENT_MAX } from '@/services/comment.service';

defineProps<{
  comments: CommentRow[];
  canEdit: (c: CommentRow) => boolean;
  canDelete: (c: CommentRow) => boolean;
}>();
const emit = defineEmits<{ edit: [id: string, body: string]; remove: [id: string] }>();

const editingId = ref<string | null>(null);
const editDraft = ref('');
const confirmingId = ref<string | null>(null);

function startEdit(c: CommentRow) {
  confirmingId.value = null;
  editingId.value = c.id;
  editDraft.value = c.body;
}
function saveEdit() {
  if (editingId.value && editDraft.value.trim()) emit('edit', editingId.value, editDraft.value);
  editingId.value = null;
}
function onEditKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    saveEdit();
  } else if (e.key === 'Escape') {
    e.stopPropagation();
    editingId.value = null;
  }
}
function remove(id: string) {
  confirmingId.value = null;
  emit('remove', id);
}
const status = (c: CommentRow) => (c.pending === 2 ? 'Not sent' : c.pending === 1 ? 'Sending…' : '');
</script>

<template>
  <ol class="list">
    <li v-for="c in comments" :key="c.id" class="item" :class="{ faded: c.pending === 1 }">
      <span class="avatar" aria-hidden="true">{{ initialsOf(c.authorName) || '?' }}</span>
      <div class="main">
        <div class="meta">
          <span class="name">{{ c.authorName }}</span>
          <span class="role" :class="c.authorRole">{{ c.authorRole }}</span>
          <span class="when">{{ status(c) || ago(c.updatedAt || c.createdAt) }}</span>
          <span class="acts">
            <button v-if="canEdit(c)" type="button" class="icon" title="Edit" aria-label="Edit comment" @click="startEdit(c)"><AppIcon name="pencil" :size="12" /></button>
            <button v-if="canDelete(c)" type="button" class="icon del" title="Delete" aria-label="Delete comment" @click="confirmingId = c.id"><AppIcon name="trash" :size="12" /></button>
          </span>
        </div>
        <div v-if="editingId === c.id" class="edit">
          <textarea v-model="editDraft" class="field" rows="2" :maxlength="COMMENT_MAX" @keydown="onEditKey" />
          <div class="row-end">
            <button type="button" class="ghost" @click="editingId = null">Cancel</button>
            <button type="button" class="primary" :disabled="!editDraft.trim()" @click="saveEdit">Save</button>
          </div>
        </div>
        <p v-else class="body">{{ c.body }}</p>
        <div v-if="confirmingId === c.id" class="confirm">
          <span>Delete this comment?</span>
          <button type="button" class="ghost" @click="confirmingId = null">Cancel</button>
          <button type="button" class="danger" @click="remove(c.id)">Delete</button>
        </div>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.list { list-style: none; margin: 0; padding: 4px 0; }
.item { display: flex; gap: 9px; padding: 9px 14px; }
.item + .item { border-block-start: 1px solid var(--divider-faint); }
.item.faded { opacity: 0.7; }
.avatar {
  flex: none; inline-size: 26px; block-size: 26px; border-radius: 50%; display: grid; place-items: center;
  background: var(--accent-tint); color: var(--accent-deep); font: 700 10px var(--font-ui);
}
.main { flex: 1; min-inline-size: 0; }
.meta { display: flex; align-items: center; gap: 6px; min-block-size: 22px; }
.name { font-weight: 700; color: var(--ink-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.role {
  flex: none; padding: 1px 6px; border-radius: 999px; font: 700 9px var(--font-ui); text-transform: uppercase; letter-spacing: 0.04em;
  background: var(--surface-muted); color: var(--ink-muted);
}
.role.admin { background: var(--accent-tint); color: var(--accent-deep); }
.when { color: var(--ink-faint); font-size: 11px; white-space: nowrap; }
.acts { margin-inline-start: auto; display: flex; gap: 1px; opacity: 0; transition: opacity 120ms; }
.item:hover .acts, .acts:focus-within { opacity: 1; }
@media (hover: none) { .acts { opacity: 1; } }
.body { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }

.icon {
  inline-size: 24px; block-size: 24px; display: grid; place-items: center; flex: none;
  border: none; background: none; border-radius: 6px; cursor: pointer; color: var(--ink-faint);
}
.icon:hover { background: var(--divider-faint); color: var(--ink-secondary); }
.icon.del:hover { background: var(--danger-tint); color: var(--danger-deep); }

.field {
  inline-size: 100%; box-sizing: border-box; resize: none; field-sizing: content; max-block-size: 140px;
  padding: 7px 10px; border: 1px solid var(--border-strong); border-radius: 10px;
  background: var(--surface); color: var(--ink-body); font: inherit; outline: none;
}
.field:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-tint); }
.edit { margin-block-start: 4px; }
.row-end, .confirm { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-block-start: 6px; }
.confirm span { margin-inline-end: auto; font-size: 12px; color: var(--ink-secondary); }
.ghost, .primary, .danger { border: none; border-radius: 8px; padding: 5px 10px; font: 700 11.5px var(--font-ui); cursor: pointer; }
.ghost { background: none; color: var(--ink-muted); }
.ghost:hover { background: var(--divider-faint); }
.primary { background: var(--accent); color: #fff; }
.primary:disabled { opacity: 0.45; cursor: default; }
.danger { background: var(--danger-tint); color: var(--danger-deep); }
</style>
