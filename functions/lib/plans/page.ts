// The anonymous /s/<slug> page as finished HTML: no script, every piece of text escaped.
import { planBlocks, type BriefPlan } from '../../../src/core/plans/planBlocks';
import type { ClipBlock } from '../../../src/core/editor/clipboard';

export type PlanPage =
  | { state: 'plan'; plan: BriefPlan; viewUntil: number }
  | { state: 'expired'; slug: string }
  | { state: 'missing' }
  | { state: 'unavailable' };

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const keepLink = (slug: string) => `/?plan=${encodeURIComponent(slug)}`;

function blockHtml(b: ClipBlock): string {
  switch (b.type) {
    case 'heading':
      return `<h2>${escapeHtml(b.text)}</h2>`;
    case 'task': {
      const p = typeof b.props.priority === 'string' ? b.props.priority : '';
      const tag = p ? ` <span class="pri pri-${escapeHtml(p)}">${escapeHtml(p)}</span>` : '';
      return `<p class="task"><span class="box" aria-hidden="true"></span><span>${escapeHtml(b.text)}${tag}</span></p>`;
    }
    case 'bulleted':
      return `<ul>${(b.props.items as string[]).map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`;
    case 'code': {
      const pre = `<pre><code>${escapeHtml(String(b.props.code ?? ''))}</code></pre>`;
      if (b.props.language !== 'mermaid') return pre;
      return `<p class="note">Add this plan to your Notevra to see this flowchart as a diagram.</p>\n${pre}`;
    }
    default:
      return `<p>${escapeHtml(b.text)}</p>`;
  }
}

const dateText = (ms: number) =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function body(page: PlanPage): { title: string; main: string } {
  switch (page.state) {
    case 'plan':
      return {
        title: page.plan.title,
        main: `
<p class="eyebrow">Plan from Brief to Plan · view only</p>
<h1>${escapeHtml(page.plan.title)}</h1>
<div class="bar">
  <p>Anyone with this link can read it until ${dateText(page.viewUntil)}. Sign in to Notevra to keep it in Personal or a project.</p>
  <a class="btn" href="${keepLink(page.plan.slug)}">Add to my Notevra</a>
</div>
${planBlocks(page.plan).map(blockHtml).join('\n')}`,
      };
    case 'expired':
      return {
        title: 'This link has expired',
        main: `
<h1>This link has expired</h1>
<p>Plans can be read here for 7 days. If you have a Notevra account, sign in and add it from your Brief to Plan link.</p>
<p><a class="btn" href="${keepLink(page.slug)}">Sign in and add it</a></p>`,
      };
    case 'missing':
      return {
        title: 'Plan not found',
        main: `
<h1>Plan not found</h1>
<p>This plan isn't ready yet, or it has been removed. Check the link from Brief to Plan.</p>`,
      };
    case 'unavailable':
      return {
        title: 'Not available right now',
        main: `
<h1>Not available right now</h1>
<p>Notevra couldn't load this plan. Try again in a few minutes.</p>`,
      };
  }
}

export function renderPlanPage(page: PlanPage): string {
  const { title, main } = body(page);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · Notevra</title>
<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">
<style>
:root { color-scheme: light dark; --page: #eeeff4; --surface: #fff; --ink: #1d2030; --muted: #5d6275; --border: #dcdfe8; --accent: #5b6cf0; }
@media (prefers-color-scheme: dark) { :root { --page: #14151c; --surface: #1d1f29; --ink: #eceef5; --muted: #a3a8ba; --border: #2e3140; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 760px; margin: 32px auto; padding: 28px 32px; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; }
h1 { font-size: 28px; line-height: 1.25; margin: 4px 0 16px; }
h2 { font-size: 18px; margin: 28px 0 8px; }
p { margin: 6px 0; }
.eyebrow { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--accent); }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 12px; color: var(--muted); font-size: 14px; }
.bar p { flex: 1 1 260px; margin: 0; }
.btn { display: inline-block; padding: 9px 16px; border-radius: 10px; background: var(--accent); color: #fff; font-weight: 600; font-size: 14px; text-decoration: none; }
.task { display: flex; gap: 10px; align-items: baseline; }
.box { flex: none; width: 14px; height: 14px; border: 1.5px solid var(--muted); border-radius: 4px; transform: translateY(2px); }
.pri { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--muted); margin-left: 6px; }
.pri-high { color: #d9485f; }
ul { margin: 6px 0; padding-left: 22px; }
.note { padding: 10px 14px; border-radius: 10px; background: color-mix(in srgb, var(--accent) 10%, transparent); color: var(--ink); font-size: 14px; }
pre { overflow-x: auto; padding: 14px; border: 1px solid var(--border); border-radius: 10px; font-size: 13px; line-height: 1.5; }
footer { max-width: 760px; margin: 0 auto 32px; padding: 0 32px; color: var(--muted); font-size: 13px; }
footer a { color: inherit; }
@media (max-width: 640px) { main { margin: 0; border-radius: 0; border-inline: 0; padding: 22px 18px; } footer { padding: 16px 18px; } }
</style>
</head>
<body>
<main>${main}
</main>
<footer><a href="/">Notevra</a></footer>
</body>
</html>`;
}
