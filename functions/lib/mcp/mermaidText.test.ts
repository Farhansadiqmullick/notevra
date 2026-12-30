import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { descriptionBlocks, fenced } from './mermaidText';
import { createPage, type Op, type PageType } from './notevra';

const FLOW = 'Intro\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nAfter';

describe('descriptionBlocks', () => {
  it('turns a mermaid fence into a code block between the text around it', () => {
    expect(descriptionBlocks(FLOW).map((b) => [b.type, b.text || b.props.code, b.props.language])).toEqual([
      ['textarea', 'Intro', undefined],
      ['code', 'flowchart TD\n  A --> B', 'mermaid'],
      ['textarea', 'After', undefined],
    ]);
  });

  it('keeps any other text, other code included, as one Text area', () => {
    const text = '# Rules\n```js\nx\n```\n- a';
    expect(descriptionBlocks(text).map((b) => [b.type, b.text])).toEqual([['textarea', text]]);
  });
});

describe('createPage', () => {
  async function blocksMade(type: PageType) {
    const pushes: Op[][] = [];
    const db = {
      rpc: async (_fn: string, args: { ops: Op[] }) => {
        pushes.push(args.ops);
        return { data: args.ops.map((o) => ({ id: o.id, status: 'ack' })), error: null };
      },
    } as unknown as SupabaseClient;
    await createPage(db, 'agent:t', { projectId: 'p1', title: 'Flow', type, description: FLOW });
    return pushes[0]!.filter((o) => o.entity === 'block').map((o) => [o.payload.type, o.payload.position]);
  }

  it('saves the diagram as its own block, in order', async () => {
    expect(await blocksMade('planning')).toEqual([['textarea', 1], ['code', 2], ['textarea', 3]]);
  });

  it('leaves a list page alone, where every block is an item', async () => {
    expect(await blocksMade('archive')).toEqual([['textarea', 1]]);
  });
});

it('fenced gives the source back with its language', () => {
  expect(fenced({ language: 'mermaid', code: 'flowchart TD' })).toBe('```mermaid\nflowchart TD\n```');
});
