// GET /s/<slug> — a Brief to Plan plan, readable by anyone for 7 days. See BRIEF_TO_PLAN_LINK.md §3.
import { sharedPlanPage } from '../lib/plans/handlers';
import type { PlanSourceEnv } from '../lib/plans/source';

interface Context {
  env: PlanSourceEnv;
  params: { slug?: string | string[] };
}

export async function onRequestGet({ env, params }: Context): Promise<Response> {
  const slug = typeof params.slug === 'string' ? params.slug : '';
  return sharedPlanPage(env, slug);
}
