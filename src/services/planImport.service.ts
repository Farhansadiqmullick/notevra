// Keep a Brief to Plan plan as a Notevra page — BRIEF_TO_PLAN_LINK.md §5.
import { db, type NoteRow } from '@/core/db/schema';
import { isDesktopApp } from '@/core/auth/desktopAuthLink';
import { accessToken, LIVE_SITE } from '@/core/media/remoteImages';
import { CLIP_FORMAT, CLIP_VERSION } from '@/core/editor/clipboard';
import { isBriefPlan, planBlocks, type BriefPlan } from '@/core/plans/planBlocks';
import type { PageType } from '@/types/models';
import { noteService } from './note.service';
import { blockService } from './block.service';

export const PLAN_SOURCE = 'brief-to-plan';
const SLUG = /^[A-Za-z0-9]{32}$/;

export type PlanFetchResult =
  | { kind: 'ok'; plan: BriefPlan }
  | { kind: 'signin' }
  | { kind: 'missing' }
  | { kind: 'failed' };

export interface KeptPlan {
  noteId: string;
  title: string;
  place: string;
}

// a bare slug, a laravel-mcp /plan/<slug> link, a Notevra /s/<slug> link or a ?plan=<slug> link
export function slugFrom(input: string): string | null {
  const text = input.trim();
  if (SLUG.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const fromQuery = url.searchParams.get('plan');
  if (fromQuery && SLUG.test(fromQuery)) return fromQuery;
  const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
  return SLUG.test(last) ? last : null;
}

const slugOf = (n: NoteRow) => (n.properties?.importedFrom as { slug?: unknown } | undefined)?.slug;

// a live page with this plan, in Personal or any project still open to me
export async function findKept(slug: string): Promise<KeptPlan | null> {
  const notes = await db.notes.filter((n) => !n.deletedAt && slugOf(n) === slug).toArray();
  if (!notes.length) return null;
  const spaces = new Map((await db.workspaces.toArray()).map((w) => [w.id, w]));
  for (const n of notes) {
    const ws = spaces.get(n.workspaceId);
    if (!ws || (ws.membership ?? 'active') !== 'active') continue;
    return { noteId: n.id, title: n.title, place: ws.kind === 'personal' ? 'Personal' : ws.name };
  }
  return null;
}

function planApiBase(): string {
  // the desktop app isn't served from the site, so it needs the full address
  return isDesktopApp() ? `${LIVE_SITE}/api/plans` : '/api/plans';
}

export async function fetchPlan(slug: string, fetcher: typeof fetch = fetch): Promise<PlanFetchResult> {
  const token = await accessToken();
  if (!token) return { kind: 'signin' };
  let res: Response;
  try {
    res = await fetcher(`${planApiBase()}/${slug}`, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    return { kind: 'failed' };
  }
  if (res.status === 401) return { kind: 'signin' };
  if (res.status === 404) return { kind: 'missing' };
  if (!res.ok) return { kind: 'failed' };
  const body = (await res.json().catch(() => null)) as { plan?: unknown } | null;
  return isBriefPlan(body?.plan) && body.plan.slug === slug ? { kind: 'ok', plan: body.plan } : { kind: 'failed' };
}

// a normal page you can edit, marked with the plan's slug so it's never added twice
export async function keepPlan(plan: BriefPlan, page: { title: string; type: PageType; workspaceId: string }): Promise<string> {
  const id = await noteService.createNote({
    workspaceId: page.workspaceId,
    type: page.type,
    title: page.title,
    properties: { importedFrom: { source: PLAN_SOURCE, slug: plan.slug, at: Date.now() } },
  });
  const all = planBlocks(plan);
  // an Archive list holds tasks only
  const blocks = page.type === 'archive' ? all.filter((b) => b.type === 'task') : all;
  await blockService.pasteBlocks(id, { format: CLIP_FORMAT, version: CLIP_VERSION, blocks });
  return id;
}
