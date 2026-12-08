// The block list's comment card: which line's thread is open, and the ways one gets opened.
import { computed, ref, watch, type Ref } from 'vue';
import { useComments, threadRequest } from '@/composables/useComments';
import { useGuestCommentTip } from './useGuestCommentTip';

export function useBlockComments(noteId: () => string, docRoot: Ref<HTMLElement | null>, order: Ref<string[]>) {
  const comments = useComments(noteId);
  const threadId = ref<string | null>(null);
  const threadAnchor = ref<HTMLElement | null>(null);
  const threadComments = computed(() => (threadId.value ? (comments.byBlock.value.get(threadId.value) ?? []) : []));
  const countOf = (id: string) => comments.byBlock.value.get(id)?.length ?? 0;

  function openThread(id: string) {
    threadAnchor.value = docRoot.value?.querySelector<HTMLElement>(`.blk[data-block-id="${id}"]`) ?? null;
    threadId.value = threadAnchor.value ? id : null;
  }
  function toggleThread(id: string) {
    if (threadId.value === id) return closeThread();
    openThread(id);
  }
  function closeThread() {
    threadId.value = null;
    threadAnchor.value = null;
  }
  function addComment(body: string) {
    if (threadId.value) void comments.add(threadId.value, body);
  }

  // the block went away (deleted, or another page opened): its thread goes with it
  watch([noteId, order], () => {
    if (threadId.value && !order.value.includes(threadId.value)) closeThread();
  });
  // a line picked in the header's Comments panel
  watch(threadRequest, (req) => {
    if (req && req.noteId === noteId()) openThread(req.blockId);
  });
  useGuestCommentTip(() => comments.enabled.value && comments.guest.value);

  return { comments, threadId, threadAnchor, threadComments, countOf, openThread, toggleThread, closeThread, addComment };
}
