import { describe, it, expect } from 'vitest';
import { applyPatch, initialsOf, taskLine, type Task } from './tasks';

const block = (props: Record<string, unknown> = {}) => ({
  id: 'b1', note_id: 'n1', parent_block: null, position: 1, type: 'task', text: 'Buy the domain',
  checked: false, props, version: 3, deleted_at: null,
});

describe('applyPatch', () => {
  it('sets and clears due, priority and assignee, keeping other props', () => {
    const after = applyPatch(block({ due: '2026-12-20', priority: 'low', tags: ['web'] }), {
      due: null, priority: 'high', assignee: { id: 'u2', name: 'Rahim Uddin', initials: 'RU' },
    });
    expect(after.props).toEqual({ priority: 'high', tags: ['web'], assignee: { id: 'u2', name: 'Rahim Uddin', initials: 'RU' } });
  });

  it('ticks and renames without touching what wasn’t asked', () => {
    const after = applyPatch(block({ priority: 'medium' }), { done: true });
    expect(after).toMatchObject({ checked: true, text: 'Buy the domain', props: { priority: 'medium' } });
    expect(applyPatch(block(), { text: 'Buy two domains' }).text).toBe('Buy two domains');
  });

  it('brings an archived task back when it is edited, as the app does', () => {
    expect(applyPatch(block({ archived: 1 }), { done: true }).props).toEqual({});
  });
});

describe('helpers', () => {
  it('makes initials like the app', () => {
    expect(initialsOf('Rahim Uddin')).toBe('RU');
    expect(initialsOf('Anik')).toBe('AN');
    expect(initialsOf('Md. Anik Rahman')).toBe('MR');
  });

  it('writes a task as one readable line', () => {
    const t: Task = {
      id: 't1', pageId: 'n1', pageTitle: 'Launch', projectId: 'w1', parentId: null, text: 'Buy the domain',
      done: false, due: '2026-12-20', priority: 'high', assignee: 'Rahim', archived: false,
    };
    expect(taskLine(t)).toBe('- [ ] Buy the domain (due 2026-12-20, high priority, for Rahim) · on “Launch” · task id t1');
    expect(taskLine({ ...t, done: true, due: undefined, priority: undefined, assignee: undefined })).toBe('- [x] Buy the domain · on “Launch” · task id t1');
  });
});
