// GET /api/plans/<slug> — a Brief to Plan plan for a signed-in person to keep. See BRIEF_TO_PLAN_LINK.md §5.
import { planApi, type PlanApiEnv } from '../../lib/plans/handlers';

interface Context {
  request: Request;
  env: PlanApiEnv;
  params: { slug?: string | string[] };
}

export async function onRequest({ request, env, params }: Context): Promise<Response> {
  const slug = typeof params.slug === 'string' ? params.slug : '';
  return planApi(request, env, slug);
}
