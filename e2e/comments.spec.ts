import { test, expect, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { openNote } from './helpers';

// Comments and guest view-only, with accounts and a project made for this run alone and deleted afterwards.
// Never the seeded Ada/Gus: a browser signed in as them would pick the project up, then keep it once it's deleted here.
const API = 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const PSQL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PASSWORD = 'devpass123';
const RUN = Date.now();
const PROJECT = `E2E Comments ${RUN}`;
const PAGE = `Comment page ${RUN}`;
const LINES = ['First line to talk about', 'Second line stays quiet', 'Third line to drag'];
const WS = crypto.randomUUID();
const NOTE = crypto.randomUUID();
const BLOCKS = LINES.map(() => crypto.randomUUID());
const ADMIN = `e2e-comments-admin-${RUN}@example.com`;
const GUEST = `e2e-comments-guest-${RUN}@example.com`;
let guestName = '';

function sql(query: string): string {
  return execFileSync('psql', [PSQL, '-tAq', '-c', query], { env: { ...process.env, PGPASSWORD: 'postgres' } })
    .toString()
    .trim();
}

async function signUp(email: string): Promise<void> {
  await fetch(`${API}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
}
async function displayName(tok: string): Promise<string> {
  const me = await (await fetch(`${API}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${tok}` } })).json();
  const r = await fetch(`${API}/rest/v1/profiles?select=display_name&user_id=eq.${me.id}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${tok}` },
  });
  return (await r.json())[0].display_name;
}
async function token(email: string): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return (await r.json()).access_token;
}
async function rpc(tok: string, fn: string, body: unknown): Promise<unknown> {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function signIn(browser: Browser, email: string, opts: BrowserContextOptions = {}): Promise<Page> {
  const page = await (await browser.newContext(opts)).newPage();
  await page.goto('/');
  await page.locator('.sidebar .foot-btn', { hasText: 'Settings' }).click();
  await page.locator('.content .body button', { hasText: /^Sign in$/ }).click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill(PASSWORD);
  await page.locator('.dialog .foot button', { hasText: /^Sign in$/ }).click();
  await expect(page.locator('.content .body')).toContainText(email, { timeout: 20_000 });
  await page.locator('.nav .nav-row', { hasText: 'Sync & Storage' }).click();
  await page.locator('.syncnow').click();
  await expect(page.locator('.syncnow')).toHaveText('Sync now', { timeout: 30_000 });
  await page.locator('.bar button', { hasText: 'Done' }).click();
  await openNote(page, PAGE);
  return page;
}

const row = (page: Page, i: number) => page.locator(`.blk[data-block-id="${BLOCKS[i]}"]`);
const opacity = (page: Page, i: number) => row(page, i).locator('.ctrls').evaluate((e) => getComputedStyle(e).opacity);

// a press-and-hold, then optionally a finger move, as real touch events
async function hold(page: Page, i: number, moveTo?: { x: number; y: number }) {
  await page.evaluate(
    async ({ id, moveTo }) => {
      const el = document.querySelector(`.blk[data-block-id="${id}"] .blk-body`) as HTMLElement;
      const r = el.getBoundingClientRect();
      const at = (x: number, y: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      const fire = (type: string, t: Touch, target: EventTarget = el) =>
        target.dispatchEvent(
          new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }),
        );
      const start = at(r.left + 20, r.top + 8);
      fire('touchstart', start);
      await new Promise((ok) => setTimeout(ok, 700));
      if (moveTo) {
        fire('touchmove', at(r.left + 40, r.top + 30));
        fire('touchmove', at(moveTo.x, moveTo.y));
        return;
      }
      fire('touchend', start);
    },
    { id: BLOCKS[i], moveTo },
  );
}

test.describe.configure({ mode: 'serial' });

test.describe('comments and guest view-only', () => {
  test.beforeAll(async () => {
    await signUp(ADMIN);
    await signUp(GUEST);
    const ada = await token(ADMIN);
    const gus = await token(GUEST);
    await rpc(ada, 'sync_push', {
      device: `e2e-${RUN}`,
      ops: [
        { id: `w${RUN}`, entity: 'workspace', entityId: WS, type: 'CreateWorkspace', version: 1, payload: { name: PROJECT } },
        { id: `n${RUN}`, entity: 'note', entityId: NOTE, type: 'CreateNote', version: 1, payload: { workspace_id: WS, title: PAGE, type: 'single' } },
        ...LINES.map((text, i) => ({
          id: `b${i}${RUN}`, entity: 'block', entityId: BLOCKS[i], type: 'CreateBlock', version: 1,
          payload: { note_id: NOTE, type: 'paragraph', text, position: i + 1 },
        })),
      ],
    });
    guestName = await displayName(gus);
    await rpc(ada, 'share_workspace', { ws: WS, member_name: guestName, member_role: 'guest' });
    await rpc(gus, 'respond_to_invitation', { ws: WS, accept: true });
  });

  // nobody else is in this project, so deleting it straight from the database leaves no device behind
  test.afterAll(() => {
    sql(`delete from public.notifications where workspace_id = '${WS}'`);
    sql(`delete from public.workspaces where id = '${WS}'`);
    sql(`delete from auth.users where email in ('${ADMIN}', '${GUEST}')`);
  });

  test.beforeEach(({}, testInfo) => {
    test.setTimeout(120_000);
    test.skip(testInfo.project.name !== 'desktop', 'contexts set their own size and touch');
  });

  test('a guest reads the page, sees the button only on hover, and comments', async ({ browser }) => {
    const page = await signIn(browser, GUEST);
    await expect(page.locator('.ro-chip')).toContainText('View only · you can comment');

    // nothing at rest, the button on the hovered line only
    await expect.poll(() => opacity(page, 0)).toBe('0');
    await row(page, 0).hover();
    await expect.poll(() => opacity(page, 0)).toBe('1');
    await expect.poll(() => opacity(page, 1)).toBe('0');
    // a guest's bar holds the comment button and nothing else
    await expect(row(page, 0).locator('.ctrls .ctrl')).toHaveCount(1);

    // the page itself stays read-only
    await row(page, 0).locator('.blk-body').click();
    await page.keyboard.type('xyz');
    await expect(row(page, 0)).toContainText(LINES[0]);
    await expect(row(page, 0)).not.toContainText('xyz');

    await row(page, 0).locator('.ctrls .cmt').click();
    await expect(page.locator('.thread')).toBeVisible();
    await expect(row(page, 0)).toHaveClass(/commenting/);
    await page.locator('.thread textarea').fill('Is this the final wording?');
    await page.keyboard.press('Enter');
    await expect(page.locator('.thread .body')).toHaveText('Is this the final wording?');

    await expect
      .poll(() => sql(`select author_role || '|' || author_name from public.comments where note_id = '${NOTE}' and block_id = '${BLOCKS[0]}'`), { timeout: 15_000 })
      .toBe(`guest|${guestName}`);

    await page.keyboard.press('Escape');
    await expect(page.locator('.thread')).toHaveCount(0);
    await expect(row(page, 0).locator('.cm')).toHaveClass(/has/);
    await page.context().close();
  });

  test('the admin sees the count, the panel lists the line, and a click opens it', async ({ browser }) => {
    const page = await signIn(browser, ADMIN);
    await expect(row(page, 0).locator('.cm .n')).toHaveText('1', { timeout: 15_000 });
    await expect.poll(() => opacity(page, 0)).toBe('1');
    await expect(page.locator('.cp-btn .count')).toHaveText('1');

    await page.locator('.cp-btn').click();
    await expect(page.locator('.comments-panel .line')).toHaveCount(1);
    await expect(page.locator('.comments-panel .line .quote')).toContainText(LINES[0]);
    await expect(page.locator('.comments-panel .line .last')).toContainText(`${guestName}: Is this the final wording?`);

    // a general comment for the whole page
    await page.locator('.comments-panel textarea').fill('Looks good overall');
    await page.keyboard.press('Enter');
    await expect(page.locator('.comments-panel .body')).toHaveText('Looks good overall');
    await expect
      .poll(() => sql(`select count(*) from public.comments where note_id = '${NOTE}' and block_id = 'page'`), { timeout: 15_000 })
      .toBe('1');

    await page.locator('.comments-panel .line').click();
    await expect(page.locator('.thread')).toBeVisible();
    await expect(page.locator('.thread .role')).toHaveText('guest');
    await expect(row(page, 0)).toHaveClass(/commenting/);
    await page.keyboard.press('Escape');
    await page.context().close();
  });

  test('selecting a line keeps the page on screen and offers Comment', async ({ browser }) => {
    const page = await signIn(browser, ADMIN);
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await row(page, 1).locator('.blk-body').click({ modifiers: [mod] });
    await expect(page.locator('.seltoolbar')).toBeVisible();
    // the old `.has-selection { display: none }` hid the whole list here
    await expect(page.locator('.doc-blocks')).toBeVisible();
    expect(await page.locator('.doc-blocks').evaluate((e) => getComputedStyle(e).display)).not.toBe('none');

    await page.locator('.seltoolbar .cmt').click();
    await expect(page.locator('.thread')).toBeVisible();
    await expect(page.locator('.thread .title')).toHaveText('New comment');
    await expect(row(page, 1)).toHaveClass(/commenting/);
    await page.context().close();
  });

  test('a guest on a touch screen comments with a long press', async ({ browser }) => {
    const page = await signIn(browser, GUEST, { hasTouch: true });
    await hold(page, 2);
    await expect(page.locator('.thread')).toBeVisible();
    await expect(row(page, 2)).toHaveClass(/commenting/);
    await page.context().close();
  });

  test('an editor on a touch screen lifts a line with a long press and drags it', async ({ browser }) => {
    const page = await signIn(browser, ADMIN, { hasTouch: true });
    const before = await page.locator('.doc-blocks > .blk').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.blockId));

    // hold and lift: picked, not dragged
    await hold(page, 2);
    await expect(row(page, 2)).toHaveClass(/selected/);
    await expect(page.locator('.seltoolbar .cmt')).toBeVisible();
    await page.locator('.seltoolbar button', { hasText: 'Done' }).click();

    // hold and move: the drag starts (drop outside the list, so nothing moves)
    await hold(page, 2, { x: 5, y: 5 });
    await expect(page.locator('.ghost')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [], bubbles: true })));
    await expect(page.locator('.ghost')).toHaveCount(0);

    const after = await page.locator('.doc-blocks > .blk').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.blockId));
    expect(after).toEqual(before);
    await page.context().close();
  });
});
