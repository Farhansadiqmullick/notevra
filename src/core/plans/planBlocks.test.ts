import { describe, expect, it } from 'vitest';
import { isBriefPlan, planBlocks, type BriefPlan } from './planBlocks';

const plan = (over: Partial<BriefPlan> = {}): BriefPlan => ({
  slug: 'aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ',
  title: 'Cosmetics online shop',
  summary: 'An online shop for skincare.',
  questions: ['Which delivery areas?'],
  phases: [
    { no: 2, name: 'Build', goal: 'Shop and payments', days: 10 },
    { no: 1, name: 'Design', goal: 'Agree on the look', days: 1 },
  ],
  tasks: [
    { title: 'Product pages', phase_no: 2, priority: 'high' },
    { title: 'Brand colours', phase_no: 1, priority: 'medium' },
  ],
  mermaid: 'flowchart TD\n  N1 --> N2',
  created_at: '2026-12-13T10:00:00+00:00',
  expires_at: '2027-03-13T10:00:00+00:00',
  ...over,
});

const shape = (p: BriefPlan) => planBlocks(p).map((b) => `${b.type}:${b.text}`);

describe('planBlocks', () => {
  it('lays out summary, phases in order with their tasks, questions and the flow', () => {
    expect(shape(plan())).toEqual([
      'heading:Summary',
      'paragraph:An online shop for skincare.',
      'heading:Phase 1 · Design (1 day)',
      'paragraph:Agree on the look',
      'task:Brand colours',
      'heading:Phase 2 · Build (10 days)',
      'paragraph:Shop and payments',
      'task:Product pages',
      'heading:Open questions',
      'bulleted:',
      'heading:Flow',
      'code:',
    ]);
  });

  it('keeps each task priority and the mermaid source', () => {
    const blocks = planBlocks(plan());
    expect(blocks.find((b) => b.text === 'Product pages')?.props).toEqual({ priority: 'high' });
    expect(blocks.find((b) => b.type === 'bulleted')?.props.items).toEqual(['Which delivery areas?']);
    expect(blocks.at(-1)?.props).toMatchObject({ language: 'mermaid', code: 'flowchart TD\n  N1 --> N2' });
  });

  it('leaves out empty sections and collects tasks whose phase is missing', () => {
    const out = shape(plan({ questions: [], mermaid: null, tasks: [{ title: 'Stray', phase_no: 9, priority: 'low' }] }));
    expect(out).not.toContain('heading:Open questions');
    expect(out).not.toContain('heading:Flow');
    expect(out.slice(-2)).toEqual(['heading:Other tasks', 'task:Stray']);
  });

  it('keeps AI text that looks like markdown as plain text', () => {
    const out = shape(plan({ summary: '# Not a heading\n1. not a list' }));
    expect(out.slice(1, 3)).toEqual(['paragraph:# Not a heading', 'paragraph:1. not a list']);
  });
});

describe('isBriefPlan', () => {
  it('accepts a plan and refuses a malformed one', () => {
    expect(isBriefPlan(plan())).toBe(true);
    expect(isBriefPlan({ ...plan(), tasks: [{ title: 1 }] })).toBe(false);
    expect(isBriefPlan({ ...plan(), mermaid: undefined })).toBe(false);
    expect(isBriefPlan(null)).toBe(false);
  });
});
