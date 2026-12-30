// A page left a shared project after a yes: it follows you if you are in the new project, else it leaves this device.
import { db } from '@/core/db/schema';
import { eventBus } from '@/core/events/eventBus';
import type { Operation } from './types';

export async function applyMoveOut(op: Operation, forget: (noteId: string) => Promise<boolean>): Promise<boolean> {
  const note = await db.notes.get(op.entityId);
  const to = op.payload.workspaceId as string | undefined;
  if (!note || !to || note.workspaceId === to) return false;
  // the server's copy is one version on; an unsent local edit stays on top of it
  const moved = op.version + 1;
  if (note.syncedVersion >= moved) return false; // this device already has a later state
  if (!(await db.workspaces.get(to))) return forget(op.entityId);

  await db.notes.update(op.entityId, {
    workspaceId: to,
    syncedVersion: moved,
    version: note.dirty ? Math.max(note.version, moved) + 1 : moved,
  });
  // "keep mine" writes this payload back, so it must not hold the old project
  await db.conflicts.where('id').equals(`note:${op.entityId}`).modify((c) => {
    c.localPayload = { ...c.localPayload, workspaceId: to };
  });
  eventBus.emit('note.updated', { id: op.entityId });
  return true;
}
