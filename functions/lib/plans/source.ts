// Reads a ready plan from Brief to Plan (laravel-mcp) by its slug — BRIEF_TO_PLAN_LINK.md §2-3.
import { isBriefPlan, type BriefPlan } from '../../../src/core/plans/planBlocks';

export interface PlanSourceEnv {
  PLAN_SOURCE_URL?: string;
  PLAN_SOURCE_SECRET?: string;
}

export type PlanFetch =
  | { kind: 'ok'; plan: BriefPlan }
  | { kind: 'missing' }
  | { kind: 'unset' }
  | { kind: 'failed' };

// laravel-mcp makes slugs with Str::random(32)
const PLAN_SLUG = /^[A-Za-z0-9]{32}$/;
export const GUEST_DAYS = 7;
const DAY_MS = 86_400_000;
const CACHE_MS = 60_000;
const CACHE_MAX = 200;
const TIMEOUT_MS = 8_000;

// per isolate, so many visitors on one link don't each call laravel-mcp
const cache = new Map<string, { at: number; plan: BriefPlan }>();

export const isPlanSlug = (slug: string): boolean => PLAN_SLUG.test(slug);

export const isSourceConfigured = (env: PlanSourceEnv): boolean =>
  !!env.PLAN_SOURCE_URL?.trim() && !!env.PLAN_SOURCE_SECRET?.trim();

// anonymous visitors may read a plan for 7 days from when it was made
export function guestViewUntil(plan: BriefPlan): number {
  return Date.parse(plan.created_at) + GUEST_DAYS * DAY_MS;
}

export async function fetchPlan(env: PlanSourceEnv, slug: string, fetcher: typeof fetch = fetch): Promise<PlanFetch> {
  if (!isPlanSlug(slug)) return { kind: 'missing' };
  if (!isSourceConfigured(env)) return { kind: 'unset' };

  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_MS) return { kind: 'ok', plan: hit.plan };

  const base = env.PLAN_SOURCE_URL!.trim().replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetcher(`${base}/notevra/plans/${slug}`, {
      headers: { Authorization: `Bearer ${env.PLAN_SOURCE_SECRET!.trim()}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    console.error('plan source unreachable', e instanceof Error ? e.message : String(e));
    return { kind: 'failed' };
  }

  if (res.status === 404) return { kind: 'missing' };
  if (!res.ok) {
    console.error('plan source refused', res.status);
    return { kind: 'failed' };
  }

  const body = await res.json().catch(() => null);
  if (!isBriefPlan(body) || body.slug !== slug) {
    console.error('plan source sent an unexpected shape');
    return { kind: 'failed' };
  }
  if (Date.parse(body.expires_at) <= Date.now()) return { kind: 'missing' };

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(slug, { at: Date.now(), plan: body });
  return { kind: 'ok', plan: body };
}

export function clearPlanCache(): void {
  cache.clear();
}
