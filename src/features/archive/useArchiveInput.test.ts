import { describe, it, expect } from 'vitest';
import { CLIP_FORMAT, CLIP_VERSION, toHtml, type ClipBlock } from '@/core/editor/clipboard';
import { pastedItems } from './useArchiveInput';

const block = (type: string, text: string, over: Partial<ClipBlock> = {}): ClipBlock => ({
  type, text, checked: 0, props: {}, children: [], ...over,
});
const html = (blocks: ClipBlock[]) => toHtml({ format: CLIP_FORMAT, version: CLIP_VERSION, blocks });

describe('pastedItems', () => {
  it('a single line becomes one item', () => {
    expect(pastedItems('Call the printer').map((b) => [b.type, b.text])).toEqual([['task', 'Call the printer']]);
  });

  it('several lines or a list become one item each', () => {
    const items = pastedItems('- Draft post\n- [x] Pick image\n\nSchedule it');
    expect(items.map((b) => [b.type, b.text, b.checked])).toEqual([
      ['task', 'Draft post', 0],
      ['task', 'Pick image', 1],
      ['task', 'Schedule it', 0],
    ]);
  });

  it('Notevra tasks keep their subtasks and done state', () => {
    const copied = [block('task', 'Launch', { children: [block('task', 'Write copy', { checked: 1 })] })];
    const items = pastedItems('Launch\n  Write copy', html(copied));
    expect(items).toEqual(copied);
  });

  it('other Notevra blocks become plain items, since every row on this page is an item', () => {
    const copied = [block('heading', 'Plan'), block('paragraph', 'First the draft')];
    expect(pastedItems('Plan\nFirst the draft', html(copied)).map((b) => [b.type, b.text])).toEqual([
      ['task', 'Plan'],
      ['task', 'First the draft'],
    ]);
  });

  it('nothing to place (an image, or blank text) makes no item', () => {
    expect(pastedItems('')).toEqual([]);
    expect(pastedItems('   \n  ')).toEqual([]);
  });
});
