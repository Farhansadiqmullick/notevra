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

  it('several lines become one "Untitled item" with the paste as its Content', () => {
    const items = pastedItems('# Setup\nInstall **first**\n```sh\nnpm ci\n```\n- [x] Pick image');
    expect(items.map((b) => [b.type, b.text, b.checked])).toEqual([['task', 'Untitled item', 0]]);
    expect(items[0]!.children.map((b) => b.type)).toEqual(['heading', 'paragraph', 'code', 'task']);
  });

  it('one list line drops its marker', () => {
    expect(pastedItems('- [x] Pick image').map((b) => [b.text, b.checked])).toEqual([['Pick image', 1]]);
  });

  it('Notevra tasks keep their subtasks and done state', () => {
    const copied = [block('task', 'Launch', { children: [block('task', 'Write copy', { checked: 1 })] })];
    const items = pastedItems('Launch\n  Write copy', html(copied));
    expect(items).toEqual(copied);
  });

  it('other Notevra blocks land unchanged inside one item', () => {
    const copied = [block('heading', 'Plan'), block('paragraph', 'First the draft')];
    const items = pastedItems('Plan\nFirst the draft', html(copied));
    expect(items.map((b) => b.text)).toEqual(['Untitled item']);
    expect(items[0]!.children).toEqual(copied);
  });

  it('nothing to place (an image, or blank text) makes no item', () => {
    expect(pastedItems('')).toEqual([]);
    expect(pastedItems('   \n  ')).toEqual([]);
  });
});
