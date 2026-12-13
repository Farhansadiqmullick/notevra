// Shared fixtures for the plan link tests.
import type { BriefPlan } from '../../../src/core/plans/planBlocks';

export const SLUG = 'aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ';
export const ENV = { PLAN_SOURCE_URL: 'https://plans.test/', PLAN_SOURCE_SECRET: 's3cret' };
const DAY = 86_400_000;

export function testPlan(over: Partial<BriefPlan> = {}): BriefPlan {
  return {
    slug: SLUG,
    title: 'Cosmetics <shop>',
    summary: 'An online shop.',
    questions: [],
    phases: [{ no: 1, name: 'Design', goal: 'Agree on the look', days: 5 }],
    tasks: [{ title: 'Brand colours', phase_no: 1, priority: 'high' }],
    mermaid: 'flowchart TD\n  N1 --> N2',
    created_at: new Date(Date.now() - DAY).toISOString(),
    expires_at: new Date(Date.now() + 89 * DAY).toISOString(),
    ...over,
  };
}

export const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

// a fetch that answers laravel-mcp's plan route and Supabase's user check
export function fakeFetch(plan: unknown, opts: { status?: number; user?: boolean } = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.includes('/auth/v1/user')) return new Response('{}', { status: opts.user === false ? 401 : 200 });
    return new Response(JSON.stringify(plan), { status: opts.status ?? 200 });
  }) as typeof fetch;
  return { fn, calls };
}
