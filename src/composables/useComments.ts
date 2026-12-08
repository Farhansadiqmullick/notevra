// One page's comments: read live from the device, fetched while the page is open, sent after each change.
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { CommentRow } from '@/core/db/schema';
import { isAuthConfigured } from '@/core/auth/supabase';
import { pullNote, pushPending } from '@/core/sync/commentSync';
import { commentService } from '@/services/comment.service';
import { useLiveQuery } from '@/composables/useLiveQuery';
import { useAuthStore } from '@/stores/auth.store';
import { useNotesStore } from '@/stores/notes.store';
import { useProfileStore } from '@/stores/profile.store';

const POLL_MS = 20_000;

// the header panel asks the page's block list to open a line's card
export const threadRequest = ref<{ noteId: string; blockId: string; at: number } | null>(null);

/** `sync: false` reads and writes only; one caller per page (the block list) keeps it fetched. */
export function useComments(noteId: () => string, { sync = true }: { sync?: boolean } = {}) {
  const auth = useAuthStore();
  const notesStore = useNotesStore();
  const profile = useProfileStore();

  const workspace = computed(() => {
    const note = notesStore.notes.find((n) => n.id === noteId());
    return note ? notesStore.workspaces.find((w) => w.id === note.workspaceId) : undefined;
  });
  // Personal pages have nobody to talk to; comments need an account to carry a name
  const enabled = computed(() => isAuthConfigured && !!auth.user && !!workspace.value && workspace.value.kind !== 'personal');
  const me = computed(() => auth.user?.id ?? '');
  const isAdmin = computed(() => notesStore.canAdministerPage(noteId()));

  const byBlock = useLiveQuery<Map<string, CommentRow[]>>(() => commentService.byBlock(noteId()), new Map(), noteId);

  async function refresh() {
    if (!enabled.value) return;
    await pushPending(me.value);
    await pullNote(me.value, noteId());
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  const onFocus = () => void refresh();
  if (sync) {
    onMounted(() => {
      timer = setInterval(() => void refresh(), POLL_MS);
      window.addEventListener('focus', onFocus);
      window.addEventListener('online', onFocus);
    });
    onUnmounted(() => {
      if (timer) clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
    });
    watch([noteId, enabled], () => void refresh(), { immediate: true });
  }

  const send = () => void pushPending(me.value);

  async function add(blockId: string, body: string) {
    const role = workspace.value?.role === 'owner' ? 'admin' : (workspace.value?.role ?? 'member');
    const id = await commentService.add(noteId(), blockId, body, { id: me.value, name: profile.displayName.trim(), role });
    if (id) send();
  }
  async function edit(id: string, body: string) {
    if (await commentService.edit(id, body)) send();
  }
  async function remove(id: string) {
    await commentService.remove(id);
    send();
  }

  const canEdit = (c: CommentRow) => c.authorId === me.value;
  const canDelete = (c: CommentRow) => c.authorId === me.value || isAdmin.value;

  const guest = computed(() => workspace.value?.role === 'guest');

  return { enabled, guest, byBlock, add, edit, remove, canEdit, canDelete };
}
