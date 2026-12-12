import { describe, it, expect } from 'vitest';
import { pageAsText, type Page } from './notevra';

describe('pageAsText', () => {
  it('shows text, ticked and open tasks, and nesting', () => {
    const page: Page = {
      id: 'n1', projectId: 'w1', title: 'Launch', type: 'planning', updatedAt: '2026-12-12T00:00:00Z',
      blocks: [
        { id: 'b1', parent: null, type: 'textarea', text: 'What we ship this week.', checked: false },
        { id: 'b2', parent: null, type: 'task', text: 'Buy the domain', checked: true },
        { id: 'b3', parent: 'b2', type: 'task', text: 'Pick a registrar', checked: false },
        { id: 'b4', parent: null, type: 'divider', text: '', checked: false },
        { id: 'b5', parent: null, type: 'image', text: '', checked: false },
      ],
    };
    expect(pageAsText(page)).toBe([
      '# Launch',
      'Planning page · id n1',
      '',
      'What we ship this week.',
      '- [x] Buy the domain  (task id b2)',
      '  - [ ] Pick a registrar  (task id b3)',
      '---',
    ].join('\n'));
  });
});
