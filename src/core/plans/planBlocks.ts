// A Brief to Plan plan as Notevra blocks; relative imports only, the Pages Functions bundle this too.
import type { ClipBlock } from '../editor/clipboard';

export type PlanPriority = 'high' | 'medium' | 'low';

export interface BriefPlan {
  slug: string;
  title: string;
  summary: string;
  questions: string[];
  phases: { no: number; name: string; goal: string; days: number }[];
  tasks: { title: string; phase_no: number; priority: PlanPriority }[];
  mermaid: string | null;
  created_at: string;
  expires_at: string;
}

const PRIORITIES: readonly string[] = ['high', 'medium', 'low'];

const mk = (type: string, text = '', props: Record<string, unknown> = {}): ClipBlock => ({
  type, text, checked: 0, props, children: [],
});

const heading = (text: string) => mk('heading', text, { level: 2 });

const task = (t: BriefPlan['tasks'][number]) =>
  mk('task', t.title, PRIORITIES.includes(t.priority) ? { priority: t.priority } : {});

const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// built directly, not through markdown, so AI text that starts with "#" or "1." stays plain text
export function planBlocks(plan: BriefPlan): ClipBlock[] {
  const out: ClipBlock[] = [];

  if (plan.summary.trim()) out.push(heading('Summary'), ...lines(plan.summary).map((l) => mk('paragraph', l)));

  const phases = [...plan.phases].sort((a, b) => a.no - b.no);
  for (const p of phases) {
    out.push(heading(`Phase ${p.no} · ${p.name} (${p.days} ${p.days === 1 ? 'day' : 'days'})`));
    if (p.goal.trim()) out.push(mk('paragraph', p.goal.trim()));
    out.push(...plan.tasks.filter((t) => t.phase_no === p.no).map(task));
  }

  const known = new Set(phases.map((p) => p.no));
  const loose = plan.tasks.filter((t) => !known.has(t.phase_no));
  if (loose.length) out.push(heading('Other tasks'), ...loose.map(task));

  const questions = plan.questions.map((q) => q.trim()).filter(Boolean);
  if (questions.length) out.push(heading('Open questions'), mk('bulleted', '', { items: questions }));

  if (plan.mermaid?.trim()) {
    out.push(heading('Flow'), mk('code', '', { language: 'mermaid', filename: 'flowchart', code: plan.mermaid.trim() }));
  }
  return out;
}

// the one shape check both the Pages Functions and the app trust before rendering or saving
export function isBriefPlan(v: unknown): v is BriefPlan {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  const str = (x: unknown) => typeof x === 'string';
  return (
    str(p.slug) && str(p.title) && str(p.summary) && str(p.created_at) && str(p.expires_at) &&
    (p.mermaid === null || str(p.mermaid)) &&
    Array.isArray(p.questions) && p.questions.every(str) &&
    Array.isArray(p.phases) &&
    p.phases.every((x) => !!x && str(x.name) && str(x.goal) && Number.isInteger(x.no) && Number.isInteger(x.days)) &&
    Array.isArray(p.tasks) && p.tasks.every((x) => !!x && str(x.title) && Number.isInteger(x.phase_no))
  );
}
