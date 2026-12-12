import { describe, it, expect, beforeEach } from 'vitest';
import { db, type BlockRow, type NoteRow, type WorkspaceRow } from '@/core/db/schema';
import { mayAutoArchive, setArchived, staleTasks, startAutoArchive, sweep, sweepableLists } from './autoArchive.service';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 12, 12).getTime();
const OLD = NOW - 31 * DAY;
const RECENT = NOW - 2 * DAY;

const ws = (id: string, over: Partial<WorkspaceRow> = {}): WorkspaceRow => ({
  id, ownerId: 'me', name: id, kind: 'personal', role: 'owner', membership: 'active',
  updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0, ...over,
});
const note = (id: string, workspaceId: string, over: Partial<NoteRow> = {}): NoteRow => ({
  id, workspaceId, title: id, type: 'archive', archived: 0, favorite: 0,
  deletedAt: null, updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0, ...over,
});
const task = (id: string, over: Partial<BlockRow> = {}): BlockRow => ({
  id, noteId: 'list', parentBlock: null, position: 0, type: 'task', text: id, checked: 0, props: {},
  deletedAt: null, updatedAt: OLD, version: 1, syncedVersion: 1, dirty: 0, ...over,
});
const ids = (rows: BlockRow[]) => rows.map((b) => b.id);

describe('staleTasks', () => {
  it('picks open top-level tasks untouched for 30 days', () => {
    expect(ids(staleTasks([task('old'), task('fresh', { updatedAt: RECENT })], NOW))).toEqual(['old']);
  });

  it('never picks done, pinned, snoozed or already archived tasks', () => {
    const rows = [
      task('done', { checked: 1 }),
      task('pinned', { props: { pinned: 1 } }),
      task('snoozed', { props: { snoozedUntil: NOW + DAY } }),
      task('archived', { props: { archived: 1 } }),
      task('snooze-over', { props: { snoozedUntil: NOW - DAY } }),
    ];
    expect(ids(staleTasks(rows, NOW))).toEqual(['snooze-over']);
  });

  it('keeps a task open while its subtasks are being worked on', () => {
    const rows = [task('parent'), task('child', { parentBlock: 'parent' }), task('grandchild', { parentBlock: 'child', updatedAt: RECENT })];
    expect(staleTasks(rows, NOW)).toEqual([]);
  });

  it('leaves subtasks and other block types alone', () => {
    expect(ids(staleTasks([task('p'), task('sub', { parentBlock: 'p' }), task('para', { type: 'paragraph' })], NOW))).toEqual(['p']);
  });
});

describe('where it runs', () => {
  it('in Personal and in projects you own or administer, never as a member or guest', () => {
    expect(mayAutoArchive(ws('p'))).toBe(true);
    expect(mayAutoArchive(ws('s', { kind: 'shared', role: 'admin' }))).toBe(true);
    expect(mayAutoArchive(ws('s', { kind: 'shared', role: 'member' }))).toBe(false);
    expect(mayAutoArchive(ws('s', { kind: 'shared', role: 'guest' }))).toBe(false);
    expect(mayAutoArchive(ws('s', { membership: 'left' }))).toBe(false);
    expect(mayAutoArchive(undefined)).toBe(false);
  });

  it('only in live list pages', () => {
    const lists = sweepableLists(
      [ws('p')],
      [note('list', 'p'), note('page', 'p', { type: 'single' }), note('binned', 'p', { deletedAt: 1 }), note('shelved', 'p', { archived: 1 })],
    );
    expect([...lists]).toEqual(['list']);
  });
});

describe('writing', () => {
  beforeEach(async () => {
    await Promise.all([db.blocks.clear(), db.notes.clear(), db.workspaces.clear(), db.meta.clear(), db.block_versions.clear()]);
  });

  it('archives stale tasks so they sync, and undo brings them back', async () => {
    await db.workspaces.add(ws('p'));
    await db.notes.add(note('list', 'p'));
    await db.blocks.bulkAdd([task('old'), task('fresh', { updatedAt: RECENT })]);

    expect(await sweep(NOW)).toEqual(['old']);
    const archived = (await db.blocks.get('old'))!;
    expect(archived.props?.archived).toBe(1);
    expect(archived.version).toBe(2);
    expect(archived.dirty).toBe(1);

    expect(await sweep(NOW)).toEqual([]); // already archived: no second write

    expect(await setArchived(['old'], false)).toEqual(['old']);
    expect((await db.blocks.get('old'))!.props?.archived).toBeUndefined();
  });

  it('leaves a member’s shared project alone', async () => {
    await db.workspaces.add(ws('team', { kind: 'shared', role: 'member' }));
    await db.notes.add(note('list', 'team'));
    await db.blocks.add(task('old'));
    expect(await sweep(NOW)).toEqual([]);
  });

  it('waits for a pull, then runs once a day', async () => {
    await db.workspaces.add(ws('p'));
    await db.notes.add(note('list', 'p'));
    await db.blocks.add(task('old', { updatedAt: Date.now() - 31 * DAY }));

    let listener = () => {};
    const engine = { lastPulledAt: 0, onChange: (fn: () => void) => ((listener = fn), () => {}) };
    const archivedRuns: string[][] = [];
    startAutoArchive(engine, (got) => archivedRuns.push(got));
    const settle = () => new Promise((r) => setTimeout(r, 50));

    listener();
    await settle();
    expect(archivedRuns).toEqual([]); // no pull yet

    engine.lastPulledAt = Date.now();
    listener();
    await settle();
    expect(archivedRuns).toEqual([['old']]);

    await db.blocks.put(task('old2', { updatedAt: Date.now() - 31 * DAY }));
    listener();
    await settle();
    expect(archivedRuns).toHaveLength(1); // same day: no second sweep
  });
});
