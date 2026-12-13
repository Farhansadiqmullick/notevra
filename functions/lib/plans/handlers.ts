// GET /s/<slug> (anyone, 7 days) and GET /api/plans/<slug> (signed in, while laravel-mcp keeps it).
import { fetchPlan, guestViewUntil, type PlanSourceEnv } from './source';
import { renderPlanPage, type PlanPage } from './page';

export interface PlanApiEnv extends PlanSourceEnv {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string; // the Pages secret production already has
  ALLOWED_ORIGINS?: string;
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const page = (status: number, p: PlanPage) => new Response(renderPlanPage(p), { status, headers: PAGE_HEADERS });

export async function sharedPlanPage(env: PlanSourceEnv, slug: string, fetcher: typeof fetch = fetch): Promise<Response> {
  const got = await fetchPlan(env, slug, fetcher);
  if (got.kind === 'missing') return page(404, { state: 'missing' });
  if (got.kind === 'unset') return page(503, { state: 'unavailable' });
  if (got.kind === 'failed') return page(502, { state: 'unavailable' });

  const viewUntil = guestViewUntil(got.plan);
  if (Date.now() >= viewUntil) return page(410, { state: 'expired', slug });
  return page(200, { state: 'plan', plan: got.plan, viewUntil });
}

export async function planApi(request: Request, env: PlanApiEnv, slug: string, fetcher: typeof fetch = fetch): Promise<Response> {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'GET') return reply(405, 'Only GET.', cors);

  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return reply(401, 'Sign in to add a plan.', cors);
  const signedIn = await isSignedIn(env, token, fetcher);
  if (signedIn === 'unset') return reply(503, 'Plan links are not set up on this server yet.', cors);
  if (!signedIn) return reply(401, 'Sign in again.', cors);

  const got = await fetchPlan(env, slug, fetcher);
  if (got.kind === 'missing') return reply(404, 'This plan is not ready yet, or it has been removed.', cors);
  if (got.kind === 'unset') return reply(503, 'Plan links are not set up on this server yet.', cors);
  if (got.kind === 'failed') return reply(502, 'Could not reach Brief to Plan. Try again in a few minutes.', cors);
  return json(200, { plan: got.plan }, cors);
}

async function isSignedIn(env: PlanApiEnv, token: string, fetcher: typeof fetch): Promise<boolean | 'unset'> {
  const apikey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  if (!env.SUPABASE_URL || !apikey) return 'unset';
  const res = await fetcher(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey, Authorization: `Bearer ${token}` } });
  return res.ok;
}

// only the app's own other origins (desktop, local dev), as the image API does
function corsHeaders(request: Request, env: PlanApiEnv): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const reply = (status: number, message: string, cors: Record<string, string>) => json(status, { message }, cors);
