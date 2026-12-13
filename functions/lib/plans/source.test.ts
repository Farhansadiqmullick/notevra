import { beforeEach, describe, expect, it } from 'vitest';
import { clearPlanCache, fetchPlan, guestViewUntil, isPlanSlug } from './source';
import { ENV, SLUG, daysAgo, fakeFetch, testPlan } from './testPlan';

beforeEach(() => clearPlanCache());

describe('plan source', () => {
  it('knows a laravel-mcp slug by its shape', () => {
    expect(isPlanSlug(SLUG)).toBe(true);
    expect(isPlanSlug('k3Vq9Xb2LmT0aQe7RnYc4w')).toBe(false);
    expect(isPlanSlug(`${SLUG.slice(1)}-`)).toBe(false);
  });

  it('asks laravel-mcp with the shared secret and returns the plan', async () => {
    const f = fakeFetch(testPlan());
    const got = await fetchPlan(ENV, SLUG, f.fn);
    expect(got.kind).toBe('ok');
    expect(f.calls[0]!.url).toBe(`https://plans.test/notevra/plans/${SLUG}`);
    expect(f.calls[0]!.headers.Authorization).toBe('Bearer s3cret');
  });

  it('serves a repeat from the cache', async () => {
    const f = fakeFetch(testPlan());
    await fetchPlan(ENV, SLUG, f.fn);
    await fetchPlan(ENV, SLUG, f.fn);
    expect(f.calls).toHaveLength(1);
  });

  it('never calls out for a bad slug or a missing setting', async () => {
    const f = fakeFetch(testPlan());
    expect((await fetchPlan(ENV, 'nope', f.fn)).kind).toBe('missing');
    expect((await fetchPlan({ ...ENV, PLAN_SOURCE_SECRET: ' ' }, SLUG, f.fn)).kind).toBe('unset');
    expect(f.calls).toHaveLength(0);
  });

  it('maps laravel-mcp answers: 404 missing, 401 failed, wrong shape failed, expired missing', async () => {
    expect((await fetchPlan(ENV, SLUG, fakeFetch({}, { status: 404 }).fn)).kind).toBe('missing');
    expect((await fetchPlan(ENV, SLUG, fakeFetch({}, { status: 401 }).fn)).kind).toBe('failed');
    expect((await fetchPlan(ENV, SLUG, fakeFetch({ title: 'x' }).fn)).kind).toBe('failed');
    expect((await fetchPlan(ENV, SLUG, fakeFetch(testPlan({ slug: 'b'.repeat(32) })).fn)).kind).toBe('failed');
    expect((await fetchPlan(ENV, SLUG, fakeFetch(testPlan({ expires_at: daysAgo(1) })).fn)).kind).toBe('missing');
  });

  it('opens a plan to guests for 7 days from when it was made', () => {
    const made = '2026-12-01T00:00:00.000Z';
    expect(new Date(guestViewUntil(testPlan({ created_at: made }))).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });
});
