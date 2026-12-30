import { describe, expect, it } from 'vitest';
import { applyOrder, moveNextTo } from './projectOrder';

const items = (...ids: string[]) => ids.map((id) => ({ id }));

describe('project order', () => {
  it('follows the saved order, with new projects after it in their own order', () => {
    expect(applyOrder(items('a', 'b', 'c', 'd'), ['c', 'a']).map((x) => x.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('ignores saved ids that are not here', () => {
    expect(applyOrder(items('a', 'b'), ['gone', 'b']).map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('leaves everything alone with nothing saved', () => {
    expect(applyOrder(items('b', 'a'), []).map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('moves before and after a project, up and down', () => {
    expect(moveNextTo(['a', 'b', 'c'], 'c', 'a', false)).toEqual(['c', 'a', 'b']);
    expect(moveNextTo(['a', 'b', 'c'], 'a', 'c', true)).toEqual(['b', 'c', 'a']);
    expect(moveNextTo(['a', 'b', 'c'], 'a', 'a', true)).toEqual(['a', 'b', 'c']);
    expect(moveNextTo(['a', 'b'], 'a', 'gone', true)).toEqual(['a', 'b']);
  });
});
