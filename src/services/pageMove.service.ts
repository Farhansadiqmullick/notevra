// Moving a page out of a shared project: ask, answer, and the asker's private copy after a no.
import { supabase, isAuthConfigured } from '@/core/auth/supabase';
import { logger } from '@/core/logging/logger';
import { keepPrivateCopy } from './memberTrash.service';

const log = logger.scoped('pageMove');

export type MoveAsk = 'sent' | 'moved' | 'waiting' | 'already_asked' | 'not_allowed' | 'not_found' | 'offline';
export type MoveAnswer = 'approved' | 'declined' | 'cancelled' | 'already_answered' | 'not_allowed' | 'not_found' | 'offline';

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T | 'offline'> {
  if (!isAuthConfigured || !supabase) return 'offline';
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    log.warn(`${fn} failed`, { detail: error.message });
    return 'offline';
  }
  return data as T;
}

export function requestMove(noteId: string, toWorkspaceId: string): Promise<MoveAsk> {
  return call<MoveAsk>('request_page_move', { n: noteId, to_ws: toWorkspaceId });
}

/** Take my open request back. False when it was already answered. */
export function cancelMove(noteId: string): Promise<boolean | 'offline'> {
  return call<boolean>('cancel_page_move', { n: noteId });
}

export function answerMove(moveId: string, approve: boolean): Promise<MoveAnswer> {
  return call<MoveAnswer>('answer_page_move', { move: moveId, approve });
}

/** After a no: one device makes the copy. Returns its id, or null when another device has it or it failed. */
export async function copyDeclinedPage(notificationId: string, noteId: string): Promise<string | null> {
  if ((await call<boolean>('claim_move_copy', { notification: notificationId })) !== true) return null;
  try {
    return (await keepPrivateCopy(noteId)).id;
  } catch (e) {
    log.warn('copy after a declined move failed', { noteId, detail: String(e) });
    await call<boolean>('claim_move_copy', { notification: notificationId, take: false });
    return null;
  }
}
