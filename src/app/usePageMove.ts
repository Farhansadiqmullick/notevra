// "Move to another project…" in the page menu: which projects it can go to, and asking for the move.
import { computed, ref, type ComputedRef, type Ref } from 'vue';
import type { NoteRow, WorkspaceRow } from '@/core/db/schema';
import { useAuthStore } from '@/stores/auth.store';
import { useNotesStore } from '@/stores/notes.store';
import { useNoticeStore } from '@/stores/notice.store';
import { useSyncStore } from '@/stores/sync.store';
import { cancelMove, requestMove, type MoveAsk } from '@/services/pageMove.service';

const ASKED: Record<MoveAsk, string> = {
  sent: 'Asked the project’s admins and members. The page moves when one of them approves',
  moved: 'Moved to the other project',
  waiting: 'Your request to move this page is still waiting for an answer',
  already_asked: 'Someone else has already asked to move this page',
  not_allowed: 'You can’t move this page there',
  not_found: 'This page isn’t on the server yet. Try again after it has synced',
  offline: 'Couldn’t reach the server. Try again when you’re online',
};

export function usePageMove(menu: Ref<unknown>, menuNote: ComputedRef<NoteRow | undefined>) {
  const notesStore = useNotesStore();
  const notices = useNoticeStore();
  const sync = useSyncStore();
  const auth = useAuthStore();
  const moving = ref<{ id: string; title: string; workspaceId: string } | null>(null);

  const isProject = (ws?: WorkspaceRow) => !!ws && ws.kind !== 'personal' && ws.kind !== 'unsorted';
  const projectsFor = (workspaceId: string) =>
    notesStore.visibleWorkspaces.filter((ws) => isProject(ws) && ws.role !== 'guest' && ws.id !== workspaceId);

  // a Personal page moves with Share, which needs nobody's approval
  const canMove = computed(() => {
    const note = menuNote.value;
    if (!note || note.archived || !auth.signedIn || notesStore.isGuestIn(note.workspaceId)) return false;
    const here = notesStore.visibleWorkspaces.find((ws) => ws.id === note.workspaceId);
    return isProject(here) && projectsFor(note.workspaceId).length > 0;
  });
  const moveTargets = computed(() => (moving.value ? projectsFor(moving.value.workspaceId) : []));

  function openMove() {
    const note = menuNote.value;
    if (note) moving.value = { id: note.id, title: note.title, workspaceId: note.workspaceId };
    menu.value = null;
  }

  async function askMove(target: { id: string } | { name: string }) {
    const page = moving.value;
    if (!page || !('id' in target)) return;
    await sync.syncNow(); // the server moves its own copy, so send the last edits first
    const result = await requestMove(page.id, target.id);
    moving.value = null;
    const open = result === 'sent' || result === 'waiting';
    const action = open ? { label: 'Cancel request', run: () => takeBack(page.id) } : undefined;
    notices.notify(ASKED[result], open || result === 'moved' ? 'info' : 'warning', open ? 10_000 : 6000, action);
    if (result === 'moved') void sync.syncNow();
  }

  async function takeBack(noteId: string) {
    const result = await cancelMove(noteId);
    if (result === 'offline') notices.warning(ASKED.offline);
    else notices.info(result ? 'Request cancelled. The page stays here' : 'This request has already been answered');
  }

  return { moving, moveTargets, canMove, openMove, askMove };
}
