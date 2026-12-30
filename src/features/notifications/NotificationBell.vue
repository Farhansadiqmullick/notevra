<script setup lang="ts">
// Page-header bell: unread count, and a dropdown of recent notifications (same shape as Contents).
import { nextTick, onUnmounted, ref, watch } from 'vue';
import { useNotifications, describe, type AppNotification } from '@/composables/useNotifications';
import { useAuthStore } from '@/stores/auth.store';
import { useNotesStore } from '@/stores/notes.store';
import { useNoticeStore } from '@/stores/notice.store';
import { noteService } from '@/services/note.service';
import { answerMove, type MoveAnswer } from '@/services/pageMove.service';
import { useSyncStore } from '@/stores/sync.store';
import { ago } from '@/utils/relativeTime';

const syncStore = useSyncStore();
const auth = useAuthStore();
const notesStore = useNotesStore();
const notices = useNoticeStore();
const { items, unread, refresh, markRead, markAllRead, socialOn } = useNotifications();

// a restore request is answerable while the page is still in this admin's Trash
function restorable(n: AppNotification): boolean {
  if (n.kind !== 'restore_requested' || !n.noteId) return false;
  const note = notesStore.notes.find((x) => x.id === n.noteId);
  return !!note?.deletedAt && notesStore.canAdministerPage(note.id);
}

async function restore(n: AppNotification) {
  if (!n.noteId) return;
  await noteService.restoreNote(n.noteId);
  notices.info(`Restored “${n.noteTitle || 'Untitled'}”`);
}

const ANSWERED: Record<MoveAnswer, string> = {
  approved: 'The page is moving to the other project',
  declined: 'Declined. The page stays here',
  cancelled: 'The page can no longer be moved there, so the request was closed',
  already_answered: 'Someone has already answered this request',
  not_allowed: 'You can’t answer this request',
  not_found: 'This request is no longer open',
  offline: 'Couldn’t reach the server. Try again when you’re online',
};
const answering = ref(false);

async function answer(n: AppNotification, approve: boolean) {
  if (!n.moveId || answering.value) return;
  answering.value = true;
  try {
    const result = await answerMove(n.moveId, approve);
    notices.notify(ANSWERED[result], result === 'offline' ? 'warning' : 'info', 5000);
    await refresh();
    if (result === 'approved') void syncStore.syncNow();
  } finally {
    answering.value = false;
  }
}

const open = ref(false);

// opening only shows them; each one turns read when it is clicked
function toggle() {
  if (open.value) return void (open.value = false);
  open.value = true;
  void refresh();
}

function onDocMouseDown(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest('.notif-bell')) open.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false;
}
watch(open, (v) => {
  if (v) {
    nextTick(() => document.addEventListener('mousedown', onDocMouseDown));
    document.addEventListener('keydown', onKey);
  } else {
    document.removeEventListener('mousedown', onDocMouseDown);
    document.removeEventListener('keydown', onKey);
  }
});
onUnmounted(() => {
  document.removeEventListener('mousedown', onDocMouseDown);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div v-if="auth.signedIn" class="notif-bell">
    <button
      class="bell-btn"
      :class="{ on: open }"
      :aria-expanded="open"
      :title="!socialOn ? 'Notifications are off' : unread ? `Notifications (${unread} unread)` : 'Notifications'"
      :aria-label="unread ? `Notifications, ${unread} unread` : 'Notifications'"
      @click="toggle"
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1.2 1.5H2.8L4 11.5Z" /><path d="M6.5 14.5a1.6 1.6 0 0 0 3 0" />
      </svg>
      <span v-if="unread" class="count">{{ unread > 9 ? '9+' : unread }}</span>
    </button>

    <div v-if="open" class="menu" role="dialog" aria-label="Notifications">
      <div class="menu-head">
        <span>NOTIFICATIONS</span>
        <button v-if="unread" type="button" class="all-read" @click="markAllRead">Mark all read</button>
      </div>
      <p v-if="!socialOn" class="empty">Notifications are off. Turn them on in Settings → Notifications.</p>
      <p v-else-if="!items.length" class="empty">Nothing yet. Invitations, restore requests and page moves show up here.</p>
      <ul v-else class="list">
        <li
          v-for="n in items"
          :key="n.id"
          class="item"
          :class="{ fresh: !n.read }"
          role="button"
          tabindex="0"
          :aria-label="`${describe(n)}${n.read ? '' : ' (unread)'}`"
          @click="markRead(n.id)"
          @keydown.enter.self="markRead(n.id)"
          @keydown.space.self.prevent="markRead(n.id)"
        >
          <span class="dot" aria-hidden="true" />
          <div class="body">
            <p class="line">{{ describe(n) }}</p>
            <p class="when">{{ ago(n.at) }}</p>
            <button v-if="restorable(n)" class="answer" @click="restore(n)">Restore</button>
            <div v-if="n.kind === 'move_requested'" class="answers">
              <button class="answer" :disabled="answering" @click.stop="answer(n, true)">Approve</button>
              <button class="answer" :disabled="answering" @click.stop="answer(n, false)">Decline</button>
            </div>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.notif-bell { position: relative; flex: none; }
.bell-btn {
  display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
  border: 1px solid var(--border-strong); background: var(--surface); border-radius: var(--r-control);
  padding: 5px 8px; font: 600 11.5px var(--font-ui); color: var(--ink-muted);
}
.bell-btn:hover, .bell-btn.on { color: var(--ink-body); border-color: var(--border-hover); background: var(--surface-subtle); }
.count { font: 700 10px/1 var(--font-ui); color: #fff; background: var(--accent); border-radius: 999px; padding: 2px 5px; }

.menu {
  position: absolute; inset-block-start: calc(100% + 6px); inset-inline-start: 0; z-index: 80;
  inline-size: min(300px, calc(100vw - 24px)); max-block-size: 60vh; overflow-y: auto;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-item);
  box-shadow: var(--sh-pop, var(--sh-hairline)); padding: 8px;
}
.menu-head { display: flex; align-items: center; justify-content: space-between; font: 700 9.5px var(--font-ui); letter-spacing: 0.5px; color: var(--ink-faint); padding: 4px 8px 8px; }
.all-read { border: none; background: none; cursor: pointer; padding: 2px 4px; border-radius: 6px; font: 600 11px var(--font-ui); letter-spacing: 0; color: var(--accent-deep); }
.all-read:hover { background: var(--accent-tint); }
.empty { margin: 0; padding: 8px; font: 500 12px/1.6 var(--font-ui); color: var(--ink-faint); }
.list { list-style: none; margin: 0; padding: 0; }
.item { display: flex; gap: 9px; padding: 8px; border-radius: var(--r-row); cursor: pointer; user-select: none; transition: background-color 140ms ease-out; }
.item:hover { background: var(--surface-subtle); }
.item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.item.fresh { background: var(--accent-tint); }
.item.fresh:hover { background: color-mix(in srgb, var(--accent) 14%, transparent); }
.item.fresh .line { color: var(--ink-body); font-weight: 600; }
.dot { flex: none; inline-size: 7px; block-size: 7px; margin-block-start: 6px; border-radius: 50%; background: transparent; }
.item.fresh .dot { background: var(--accent); }
.body { min-inline-size: 0; }
.line { margin: 0; font: 500 12.5px/1.5 var(--font-ui); color: var(--ink-secondary); }
.when { margin: 2px 0 0; font: 500 11px var(--font-ui); color: var(--ink-faint); }
.answers { display: flex; gap: 6px; }
.answer {
  margin-block-start: 6px; cursor: pointer; border: 1px solid var(--border-strong); background: var(--surface);
  border-radius: var(--r-control); padding: 4px 10px; font: 600 11px var(--font-ui); color: var(--ink-secondary);
}
.answer:hover { border-color: var(--accent); color: var(--accent-deep); }
</style>
