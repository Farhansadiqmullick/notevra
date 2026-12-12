// Auto-archive: open tasks nobody has changed in 30 days move to their list's Archive, once a day.
import { db, type BlockRow, type NoteRow, type WorkspaceRow } from '@/core/db/schema';
import { toPlain } from '@/core/db/plain';
import { eventBus } from '@/core/events/eventBus';
import { markLocalWrite } from '@/core/sync/dirty';
import { historyService } from '@/services/history.service';
import { logger } from '@/core/logging/logger';

export const STALE_DAYS = 30;
const DAY = 86_400_000;
const BATCH = 200;
const LAST_RUN_KEY = 'autoArchive.lastRunDay';
const log = logger.scoped('auto-archive');

// Personal spaces and projects you own or administer; a member's or guest's device leaves shared work alone
export function mayAutoArchive(ws: WorkspaceRow | undefined): boolean {
  if (!ws || ws.deletedAt || ws.purgedAt || (ws.membership ?? 'active') !== 'active') return false;
  return ws.kind !== 'shared' || ws.role === 'owner' || ws.role === 'admin';
}

// live list pages the sweep may touch
export function sweepableLists(workspaces: WorkspaceRow[], notes: NoteRow[]): Set<string> {
  const byId = new Map(workspaces.map((ws) => [ws.id, ws]));
  return new Set(notes.filter((n) => n.type === 'archive' && !n.deletedAt && !n.archived && mayAutoArchive(byId.get(n.workspaceId))).map((n) => n.id));
}

export function staleTasks(blocks: BlockRow[], now = Date.now()): BlockRow[] {
  const live = blocks.filter((b) => !b.deletedAt);
  const parentOf = new Map(live.map((b) => [b.id, b.parentBlock]));
  // newest change anywhere under a task: working on a subtask keeps its task open
  const latest = new Map<string, number>();
  for (const b of live) {
    let top = b.id;
    for (let i = 0; parentOf.get(top) && i < 10; i++) top = parentOf.get(top)!;
    latest.set(top, Math.max(latest.get(top) ?? 0, b.updatedAt));
  }
  const cutoff = now - STALE_DAYS * DAY;
  return live.filter(
    (b) =>
      b.parentBlock == null &&
      b.type === 'task' &&
      !b.checked &&
      b.props?.archived !== 1 &&
      b.props?.pinned !== 1 &&
      ((b.props?.snoozedUntil as number | undefined) ?? 0) <= now &&
      (latest.get(b.id) ?? b.updatedAt) < cutoff,
  );
}

// archive or bring back in batches, skipping rows already that way; not on the page's undo list
export async function setArchived(ids: string[], archived: boolean): Promise<string[]> {
  const changed: { id: string; props: Record<string, unknown> }[] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    await db.transaction('rw', db.blocks, db.block_versions, async () => {
      for (const row of await db.blocks.bulkGet(ids.slice(i, i + BATCH))) {
        if (!row || row.deletedAt || (row.props?.archived === 1) === archived) continue;
        const props = toPlain({ ...(row.props ?? {}) });
        if (archived) props.archived = 1;
        else delete props.archived;
        await historyService.capture(row, 'edit');
        await db.blocks.update(row.id, { props, updatedAt: Date.now(), ...markLocalWrite(row.version + 1) });
        changed.push({ id: row.id, props });
      }
    });
  }
  for (const c of changed) eventBus.emit('block.updated', { id: c.id, patch: { props: c.props } });
  return changed.map((c) => c.id);
}

export async function sweep(now = Date.now()): Promise<string[]> {
  const [workspaces, notes] = await Promise.all([db.workspaces.toArray(), db.notes.toArray()]);
  const lists = sweepableLists(workspaces, notes);
  if (!lists.size) return [];
  const blocks = await db.blocks.where('noteId').anyOf([...lists]).toArray();
  const ids = await setArchived(staleTasks(blocks, now).map((b) => b.id), true);
  log.info('swept', { archived: ids.length });
  return ids;
}

const dayOf = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

// after a successful pull, at most once a calendar day; offline means no pull, so no sweep
export function startAutoArchive(
  engine: { lastPulledAt: number; onChange(fn: () => void): () => void },
  onArchived: (ids: string[]) => void,
): () => void {
  let doneDay = '';
  let running = false;
  const check = async () => {
    const today = dayOf(Date.now());
    if (running || !engine.lastPulledAt || doneDay === today) return;
    running = true;
    try {
      if ((await db.meta.get(LAST_RUN_KEY))?.value !== today) {
        const ids = await sweep();
        await db.meta.put({ key: LAST_RUN_KEY, value: today });
        if (ids.length) onArchived(ids);
      }
    } catch (e) {
      log.warn('sweep failed', e); // tried again next session, not on every sync round
    } finally {
      doneDay = today;
      running = false;
    }
  };
  return engine.onChange(() => void check());
}
