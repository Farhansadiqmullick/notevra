import { describe, it, expect } from 'vitest';
import { toBlocks, type HtmlNode } from './pasteHtml';

type Kid = HtmlNode | string;

// a stand-in for a parsed element: the tests run without a DOM
function el(tag: string, attrs: Record<string, string> = {}, ...children: Kid[]): HtmlNode {
  const childNodes = children.map((c) =>
    typeof c === 'string' ? { nodeType: 3, nodeName: '#text', textContent: c, childNodes: [] } : c,
  );
  return {
    nodeType: 1, nodeName: tag.toUpperCase(), childNodes,
    textContent: childNodes.map((c) => c.textContent ?? '').join(''),
    getAttribute: (name) => attrs[name] ?? null,
  };
}
const shape = (...nodes: HtmlNode[]) => toBlocks(nodes).map((b) => [b.type, b.text || (b.props.items ?? b.props.code ?? '')]);

describe('toBlocks', () => {
  it('reads an AI answer: heading, text with marks, list and code', () => {
    const blocks = toBlocks([
      el('h2', {}, 'Install'),
      el('p', {}, 'Run ', el('strong', {}, 'this'), ' with ', el('code', {}, 'npm'), ', see ', el('a', { href: 'https://x.dev' }, 'docs')),
      el('ul', {}, el('li', {}, el('p', {}, 'fast')), el('li', {}, 'small')),
      el('pre', {}, el('div', {}, 'bash'), el('button', {}, 'Copy'), el('code', { class: 'language-bash' }, '# setup\nnpm ci\n')),
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'bulleted', 'code']);
    expect(blocks[1]!.text).toBe('Run **this** with `npm`, see [docs](https://x.dev)');
    expect(blocks[2]!.props.items).toEqual(['fast', 'small']);
    expect(blocks[3]!.props).toMatchObject({ language: 'bash', code: '# setup\nnpm ci' });
  });

  it('makes checkbox items tasks, ticked when checked', () => {
    const blocks = toBlocks([el('ul', {},
      el('li', {}, el('input', { type: 'checkbox', checked: '' }), ' done'),
      el('li', {}, el('input', { type: 'checkbox' }), ' open'),
    )]);
    expect(blocks.map((b) => [b.type, b.text, b.checked])).toEqual([['task', 'done', 1], ['task', 'open', 0]]);
  });

  it('joins a nested list to its parent and keeps code inside an item', () => {
    expect(shape(el('ol', {},
      el('li', {}, 'one', el('ul', {}, el('li', {}, 'one a'))),
      el('li', {}, 'two', el('pre', {}, 'x = 1')),
    ))).toEqual([['numbered', ['one', 'one a', 'two']], ['code', 'x = 1']]);
  });

  it('reads tables and quotes', () => {
    const blocks = toBlocks([
      el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'A'), el('th', {}, 'B'))), el('tbody', {}, el('tr', {}, el('td', {}, '1')))),
      el('blockquote', {}, el('p', {}, 'note')),
    ]);
    expect(blocks[0]!.props).toEqual({ headers: ['A', 'B'], rows: [['1', '']] });
    expect([blocks[1]!.type, blocks[1]!.text]).toEqual(['quote', 'note']);
  });

  it('sees through the <b> Google Docs puts around a copy', () => {
    const doc = el('b', { style: 'font-weight:normal;' }, el('h1', {}, 'Plan'), el('p', {}, 'text'));
    expect(shape(doc)).toEqual([['heading', 'Plan'], ['paragraph', 'text']]);
  });
});
