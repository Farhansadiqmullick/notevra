import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '@/core/db/schema';
import type { BriefPlan } from '@/core/plans/planBlocks';
import { fetchPlan, findKept, keepPlan, slugFrom } from './planImport.service';
import { noteService } from './note.service';

const accessToken = vi.hoisted(() => vi.fn(async (): Promise<string | null> => 'token-1'));
vi.mock('@/core/media/remoteImages', () => ({ accessToken, LIVE_SITE: 'https://live.test' }));

const SLUG = 'aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ3aZ';
const PERSONAL = 'personal-ws';

const plan = (): BriefPlan => ({
  slug: SLUG,
  title: 'Cosmetics online shop',
  summary: 'An online shop.',
  questions: [],
  phases: [{ no: 1, name: 'Design', goal: 'Agree on the look', days: 5 }],
  tasks: [{ title: 'Brand colours', phase_no: 1, priority: 'high' }],
  mermaid: null,
  created_at: '2026-12-13T10:00:00+00:00',
  expires_at: '2027-03-13T10:00:00+00:00',
});

beforeEach(async () => {
  await Promise.all([db.workspaces.clear(), db.notes.clear(), db.blocks.clear()]);
  accessToken.mockResolvedValue('token-1');
  await db.workspaces.bulkAdd([
    { id: PERSONAL, ownerId: 'me', name: 'Personal', kind: 'personal', role: 'admin', membership: 'active', updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0 },
    { id: 'team', ownerId: 'me', name: 'Team', kind: 'shared', role: 'admin', membership: 'active', updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0 },
    { id: 'left', ownerId: 'x', name: 'Old team', kind: 'shared', role: 'member', membership: 'left', updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0 },
  ]);
});

describe('slugFrom', () => {
  it('reads a bare slug and every kind of link', () => {
    expect(slugFrom(` ${SLUG} `)).toBe(SLUG);
    expect(slugFrom(`https://mcp.farhanmullick.com/plan/${SLUG}`)).toBe(SLUG);
    expect(slugFrom(`https://blocnote.farhanmullick.trade/s/${SLUG}`)).toBe(SLUG);
    expect(slugFrom(`https://blocnote.farhanmullick.trade/?plan=${SLUG}`)).toBe(SLUG);
    expect(slugFrom('https://example.com/plan/short')).toBeNull();
    expect(slugFrom('not a link')).toBeNull();
  });
});

describe('keepPlan and findKept', () => {
  it('writes a normal page marked with the slug, with the plan as blocks', async () => {
    const id = await keepPlan(plan(), { title: 'Shop plan', type: 'planning', workspaceId: 'team' });
    const note = await db.notes.get(id);
    expect(note?.workspaceId).toBe('team');
    expect(note?.title).toBe('Shop plan');
    expect(note?.properties?.importedFrom).toMatchObject({ source: 'brief-to-plan', slug: SLUG });
    expect(note?.properties?.privateCopy).toBeUndefined();

    const blocks = (await db.blocks.where('noteId').equals(id).toArray()).sort((a, b) => a.position - b.position);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'heading', 'paragraph', 'task']);
    expect(blocks.at(-1)?.props).toEqual({ priority: 'high' });

    expect(await findKept(SLUG)).toEqual({ noteId: id, title: 'Shop plan', place: 'Team' });
  });

  it('keeps only the tasks on an Archive list', async () => {
    const id = await keepPlan(plan(), { title: 'Shop tasks', type: 'archive', workspaceId: PERSONAL });
    const blocks = await db.blocks.where('noteId').equals(id).toArray();
    expect(blocks.map((b) => b.type)).toEqual(['task']);
    expect(await findKept(SLUG)).toMatchObject({ place: 'Personal' });
  });

  it('ignores a kept page that is in Trash or in a project I left', async () => {
    const trashed = await keepPlan(plan(), { title: 'Gone', type: 'planning', workspaceId: PERSONAL });
    await noteService.deleteNote(trashed);
    await noteService.createNote({
      workspaceId: 'left', type: 'planning', title: 'Theirs',
      properties: { importedFrom: { source: 'brief-to-plan', slug: SLUG, at: 1 } },
    });
    expect(await findKept(SLUG)).toBeNull();
  });
});

describe('fetchPlan', () => {
  const answer = (status: number, body: unknown = {}) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('asks the Pages Function with the sign-in token and returns the plan', async () => {
    const f = answer(200, { plan: plan() });
    expect(await fetchPlan(SLUG, f)).toEqual({ kind: 'ok', plan: plan() });
    expect(f).toHaveBeenCalledWith(`/api/plans/${SLUG}`, { headers: { Authorization: 'Bearer token-1' } });
  });

  it('asks for a sign-in without a token or on a 401', async () => {
    accessToken.mockResolvedValueOnce(null);
    expect(await fetchPlan(SLUG, answer(200))).toEqual({ kind: 'signin' });
    expect(await fetchPlan(SLUG, answer(401))).toEqual({ kind: 'signin' });
  });

  it('reports a removed plan, a server failure and a wrong shape', async () => {
    expect(await fetchPlan(SLUG, answer(404))).toEqual({ kind: 'missing' });
    expect(await fetchPlan(SLUG, answer(502))).toEqual({ kind: 'failed' });
    expect(await fetchPlan(SLUG, answer(200, { plan: { title: 'x' } }))).toEqual({ kind: 'failed' });
  });
});
