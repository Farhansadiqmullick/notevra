// Server-side notifications (invites, their answers, restore requests), polled while signed in. Shared across callers.
import { computed, ref, watch } from 'vue';
import { isAuthConfigured, supabase } from '@/core/auth/supabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNoticeStore } from '@/stores/notice.store';
import { copyDeclinedPage } from '@/services/pageMove.service';
import { logger } from '@/core/logging/logger';
import { useNotificationPrefs } from './useNotificationPrefs';

const log = logger.scoped('notifications');

export type NotificationKind =
  | 'invite_received' | 'invite_accepted' | 'invite_declined' | 'restore_requested'
  | 'move_requested' | 'move_approved' | 'move_declined';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  workspaceId: string | null;
  actorName: string;
  workspaceName: string;
  noteId: string | null;
  noteTitle: string;
  moveId: string | null;
  toWorkspaceName: string;
  copyClaimed: boolean;
  at: number;
  read: boolean;
}

const POLL_MS = 60_000;
const LIMIT = 30;

const items = ref<AppNotification[]>([]);
const unread = computed(() => items.value.filter((n) => !n.read).length);
let started = false;
let timer: ReturnType<typeof setInterval> | undefined;

export function describe(n: AppNotification): string {
  const project = n.workspaceName || 'a project';
  if (n.kind === 'invite_received') return `${n.actorName} invited you to ${project}`;
  if (n.kind === 'invite_accepted') return `${n.actorName} accepted your invitation to ${project}`;
  if (n.kind === 'restore_requested') return `${n.actorName} asks you to restore “${n.noteTitle || 'Untitled'}” in ${project}`;
  const page = `“${n.noteTitle || 'Untitled'}”`;
  const target = n.toWorkspaceName || 'another project';
  if (n.kind === 'move_requested') return `${n.actorName} asks to move ${page} from ${project} to ${target}`;
  if (n.kind === 'move_approved') return `${n.actorName} approved moving ${page} to ${target}`;
  if (n.kind === 'move_declined') return `${n.actorName} declined moving ${page} to ${target}. You get a private copy in Personal`;
  return `${n.actorName} declined your invitation to ${project}`;
}

async function refresh(): Promise<void> {
  if (!isAuthConfigured || !supabase || !useNotificationPrefs().socialOn.value) return;
  const { data, error } = await supabase
    .from('notifications')
    // `*`, so a server without the restore-request columns (migration 0022) still answers
    .select('*')
    .order('created_at', { ascending: false })
    .limit(LIMIT);
  if (error) return log.warn('could not read notifications', { detail: error.message });
  items.value = (data ?? []).map((r) => ({
    id: r.id as string,
    kind: r.kind as NotificationKind,
    workspaceId: (r.workspace_id as string | null) ?? null,
    actorName: (r.actor_name as string) || 'Someone',
    workspaceName: (r.workspace_name as string) ?? '',
    noteId: (r.note_id as string | null) ?? null,
    noteTitle: (r.note_title as string) ?? '',
    moveId: (r.move_id as string | null) ?? null,
    toWorkspaceName: (r.to_workspace_name as string) ?? '',
    copyClaimed: r.copy_claimed_at != null,
    at: Date.parse(r.created_at as string),
    read: r.read_at != null,
  }));
  void copyDeclined();
}

// a page whose move was declined stays where it is, and the asker gets a private copy
async function copyDeclined(): Promise<void> {
  for (const n of items.value) {
    if (n.kind !== 'move_declined' || n.copyClaimed || !n.noteId) continue;
    n.copyClaimed = true;
    if (await copyDeclinedPage(n.id, n.noteId)) {
      useNoticeStore().info(`Saved a private copy of “${n.noteTitle || 'Untitled'}” in Personal`);
    }
  }
}

async function markAllRead(): Promise<void> {
  if (!supabase || !unread.value) return;
  items.value = items.value.map((n) => ({ ...n, read: true }));
  const { error } = await supabase.rpc('mark_notifications_read', { ids: null });
  if (error) log.warn('could not mark notifications read', { detail: error.message });
}

async function markRead(id: string): Promise<void> {
  const n = items.value.find((x) => x.id === id);
  if (!supabase || !n || n.read) return;
  items.value = items.value.map((x) => (x.id === id ? { ...x, read: true } : x));
  const { error } = await supabase.rpc('mark_notifications_read', { ids: [id] });
  if (error) log.warn('could not mark a notification read', { detail: error.message });
}

function onVisible() {
  if (document.visibilityState === 'visible' && useNotificationPrefs().socialOn.value) void refresh();
}

function start(signedIn: () => boolean) {
  if (started || !isAuthConfigured) return;
  started = true;
  const auth = useAuthStore();
  const { socialOn } = useNotificationPrefs();
  watch(
    () => [auth.user?.id, socialOn.value] as const,
    async ([id, on], before) => {
      clearInterval(timer);
      items.value = [];
      if (!id || !signedIn() || !on) return;
      // switched back on: what arrived while off is history, not news
      if (before && before[0] === id && !before[1]) {
        const { error } = await supabase!.rpc('mark_notifications_read', { ids: null });
        if (error) log.warn('could not mark notifications read', { detail: error.message });
      }
      void refresh();
      timer = setInterval(() => void refresh(), POLL_MS);
    },
    { immediate: true },
  );
  document.addEventListener('visibilitychange', onVisible);
}

export function useNotifications() {
  const auth = useAuthStore();
  start(() => auth.signedIn);
  return { items, unread, refresh, markRead, markAllRead, socialOn: useNotificationPrefs().socialOn };
}
