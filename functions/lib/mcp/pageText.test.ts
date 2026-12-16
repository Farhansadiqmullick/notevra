import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { setPageText } from './pageText';
import { ConflictError, NotevraError, type Op } from './notevra';
import type { BlockRow } from './tasks';

const row = (over: Partial<BlockRow>): BlockRow => ({
  id: 'b', note_id: 'n1', parent_block: null, position: 1, type: 'textarea', text: '', checked: false, props: {}, version: 1, deleted_at: null,
  ...over,
});

// just enough of a Supabase client: one page, its top-level blocks, and sync_push answering in order
function fakeDb(opts: { note?: { title: string } | null; blocks?: BlockRow[]; outcomes?: string[] }) {
  const pushes: Op[][] = [];
  const query = (table: string) => {
    const result = { data: table === 'blocks' ? (opts.blocks ?? []) : [], error: null };
    const chain = {
      select: () => chain, eq: () => chain, is: () => chain, order: () => chain,
      maybeSingle: async () => ({ data: 'note' in opts ? opts.note : { title: 'Instructions' }, error: null }),
      then: (resolve: (r: typeof result) => unknown) => resolve(result),
    };
    return chain;
  };
  const db = {
    from: query,
    rpc: async (_fn: string, args: { ops: Op[] }) => {
      const status = opts.outcomes?.[pushes.length] ?? 'ack';
      pushes.push(args.ops);
      return { data: args.ops.map((o) => ({ id: o.id, status })), error: null };
    },
  };
  return { db: db as unknown as SupabaseClient, pushes };
}

describe('setPageText', () => {
  it('replaces the first top-level Text area, keeping its place and props', async () => {
    const { db, pushes } = fakeDb({ blocks: [
      row({ id: 't1', type: 'task', text: 'Ship it', position: 1 }),
      row({ id: 'b2', text: 'old rules', position: 2, version: 3, props: { size: 'm' } }),
      row({ id: 'b3', text: 'second area', position: 3 }),
    ] });
    expect(await setPageText(db, 'agent:t', 'n1', 'new rules')).toEqual({ title: 'Instructions', outcome: 'updated' });
    expect(pushes).toHaveLength(1);
    const [op] = pushes[0]!;
    expect(op).toMatchObject({ entity: 'block', entityId: 'b2', type: 'UpdateBlock', version: 4 });
    expect(op!.payload).toEqual({ note_id: 'n1', parent_block: null, position: 2, type: 'textarea', text: 'new rules', checked: false, props: { size: 'm' } });
  });

  it('adds a Text area above the first line when the page has none', async () => {
    const { db, pushes } = fakeDb({ blocks: [row({ id: 't1', type: 'task', position: 5 })] });
    expect((await setPageText(db, 'agent:t', 'n1', 'rules')).outcome).toBe('created');
    expect(pushes[0]![0]).toMatchObject({ type: 'CreateBlock', version: 1, payload: { note_id: 'n1', position: 4, type: 'textarea', text: 'rules' } });
  });

  it('starts an empty page at position 1', async () => {
    const { db, pushes } = fakeDb({ blocks: [] });
    await setPageText(db, 'agent:t', 'n1', 'rules');
    expect(pushes[0]![0]!.payload.position).toBe(1);
  });

  it('writes nothing when the text is already there', async () => {
    const { db, pushes } = fakeDb({ blocks: [row({ text: 'same' })] });
    expect((await setPageText(db, 'agent:t', 'n1', 'same')).outcome).toBe('unchanged');
    expect(pushes).toHaveLength(0);
  });

  it('reads again and retries once after a clash', async () => {
    const { db, pushes } = fakeDb({ blocks: [row({ text: 'old' })], outcomes: ['conflict', 'ack'] });
    expect((await setPageText(db, 'agent:t', 'n1', 'new')).outcome).toBe('updated');
    expect(pushes).toHaveLength(2);
  });

  it('gives up after a second clash', async () => {
    const { db } = fakeDb({ blocks: [row({ text: 'old' })], outcomes: ['conflict', 'conflict'] });
    await expect(setPageText(db, 'agent:t', 'n1', 'new')).rejects.toBeInstanceOf(ConflictError);
  });

  it('refuses a page that doesn’t exist or can’t be seen', async () => {
    const { db, pushes } = fakeDb({ note: null });
    await expect(setPageText(db, 'agent:t', 'n1', 'x')).rejects.toThrow(NotevraError);
    expect(pushes).toHaveLength(0);
  });
});
