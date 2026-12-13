import { beforeEach, describe, expect, it } from 'vitest';
import { planApi, sharedPlanPage } from './handlers';
import { escapeHtml } from './page';
import { clearPlanCache } from './source';
import { ENV, SLUG, daysAgo, fakeFetch, testPlan } from './testPlan';

beforeEach(() => clearPlanCache());

describe('/s/<slug>', () => {
  it('shows the plan to anyone, escaped, with a way to keep it', async () => {
    const res = await sharedPlanPage(ENV, SLUG, fakeFetch(testPlan()).fn);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(html).toContain('Cosmetics &lt;shop&gt;');
    expect(html).not.toContain('<shop>');
    expect(html).toContain(`href="/?plan=${SLUG}"`);
    expect(html).toContain('N1 --&gt; N2');
    expect(html).not.toContain('<script');
  });

  it('answers 410 after 7 days, 404 for unknown, 503 when not set up, 502 when laravel-mcp fails', async () => {
    expect((await sharedPlanPage(ENV, SLUG, fakeFetch(testPlan({ created_at: daysAgo(8) })).fn)).status).toBe(410);
    clearPlanCache();
    expect((await sharedPlanPage(ENV, SLUG, fakeFetch({}, { status: 404 }).fn)).status).toBe(404);
    expect((await sharedPlanPage(ENV, 'k3Vq9Xb2LmT0aQe7RnYc4w', fakeFetch(testPlan()).fn)).status).toBe(404);
    expect((await sharedPlanPage({}, SLUG, fakeFetch(testPlan()).fn)).status).toBe(503);
    expect((await sharedPlanPage(ENV, SLUG, fakeFetch({}, { status: 500 }).fn)).status).toBe(502);
  });

  it('still offers sign-in on an expired link', async () => {
    const html = await (await sharedPlanPage(ENV, SLUG, fakeFetch(testPlan({ created_at: daysAgo(8) })).fn)).text();
    expect(html).toContain('This link has expired');
    expect(html).toContain(`/?plan=${SLUG}`);
    expect(html).not.toContain('Brand colours');
  });
});

describe('/api/plans/<slug>', () => {
  const api = { ...ENV, SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'sb_publishable_x' };
  const get = (token?: string) =>
    new Request(`https://x/api/plans/${SLUG}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  it('needs a sign-in Supabase accepts', async () => {
    expect((await planApi(get(), api, SLUG, fakeFetch(testPlan()).fn)).status).toBe(401);
    expect((await planApi(get('t'), api, SLUG, fakeFetch(testPlan(), { user: false }).fn)).status).toBe(401);
  });

  it('returns the plan after 7 days too, while laravel-mcp still has it', async () => {
    const res = await planApi(get('t'), api, SLUG, fakeFetch(testPlan({ created_at: daysAgo(30) })).fn);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { plan: { slug: string } }).plan.slug).toBe(SLUG);
  });

  it('answers 404 for a removed plan, 503 when not set up, 405 for a write', async () => {
    expect((await planApi(get('t'), api, SLUG, fakeFetch({}, { status: 404 }).fn)).status).toBe(404);
    expect((await planApi(get('t'), { ...api, PLAN_SOURCE_URL: '' }, SLUG, fakeFetch(testPlan()).fn)).status).toBe(503);
    expect((await planApi(get('t'), { ...api, SUPABASE_URL: '' }, SLUG, fakeFetch(testPlan()).fn)).status).toBe(503);
    const post = new Request(`https://x/api/plans/${SLUG}`, { method: 'POST' });
    expect((await planApi(post, api, SLUG, fakeFetch(testPlan()).fn)).status).toBe(405);
  });

  it('allows CORS only for the app’s own other origins', async () => {
    const env = { ...api, ALLOWED_ORIGINS: 'tauri://localhost' };
    const pre = (origin: string) => new Request(`https://x/api/plans/${SLUG}`, { method: 'OPTIONS', headers: { Origin: origin } });
    expect((await planApi(pre('tauri://localhost'), env, SLUG)).headers.get('Access-Control-Allow-Origin')).toBe('tauri://localhost');
    expect((await planApi(pre('https://evil.test'), env, SLUG)).headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});
