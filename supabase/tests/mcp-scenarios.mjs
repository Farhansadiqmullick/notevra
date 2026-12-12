// The MCP server end to end: real accounts, real agent tokens, a real MCP client.
//   npm run mcp:verify      (requires: npm run db:start, then npm run build && npm run mcp:dev)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const API = process.env.SUPABASE_API_URL ?? 'http://127.0.0.1:54321';
const MCP = process.env.MCP_URL ?? 'http://127.0.0.1:8788/mcp';
// the Supabase CLI's fixed local anon key, the same on every machine
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { fail++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n     ${detail}`); }
};
const H = (t) => ({ apikey: ANON, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const rpc = async (jwt, fn, body) => (await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H(jwt), body: JSON.stringify(body) })).json();
const RUN = Date.now();
const clients = [];

async function account(name) {
  const cred = { email: `${name}${RUN}@example.com`, password: 'password123' };
  await fetch(`${API}/auth/v1/signup`, { method: 'POST', headers: H(ANON), body: JSON.stringify(cred) });
  const s = await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: H(ANON), body: JSON.stringify(cred) })).json();
  const [p] = await (await fetch(`${API}/rest/v1/profiles?select=display_name&user_id=eq.${s.user.id}`, { headers: H(s.access_token) })).json();
  return { jwt: s.access_token, id: s.user.id, name: p.display_name };
}
async function token(who, scope = 'write') {
  return rpc(who.jwt, 'create_agent_token', { token_name: `${scope} test`, token_scope: scope });
}
async function agent(who, scope = 'write') {
  const t = await token(who, scope);
  const c = new Client({ name: 'mcp-scenarios', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { Authorization: `Bearer ${t.token}` } } }));
  clients.push(c);
  return c;
}
const call = async (c, name, args = {}) => {
  const r = await c.callTool({ name, arguments: args });
  return { err: !!r.isError, t: r.content[0].text };
};
const idOf = (t) => t.match(/id (\S+)$/)[1];
const status = async (auth) => (await fetch(MCP, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(auth ? { Authorization: auth } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
})).status;

const owner = await account('owner');
const member = await account('member');
const guest = await account('guest');
const stranger = await account('stranger');

console.log('Signing in');
ok('no token is refused', (await status(null)) === 401);
ok('a made-up token is refused', (await status(`Bearer nvt_${'0'.repeat(64)}`)) === 401);
ok('a normal sign-in is not an agent token', (await status(`Bearer ${owner.jwt}`)) === 401);
const A = await agent(owner);
ok('whoami names the token and access', /read and change/.test((await call(A, 'whoami')).t));
const [named] = await (await fetch(`${API}/rest/v1/agent_tokens?select=client_name,last_used_at&order=created_at.desc&limit=1`, { headers: H(owner.jwt) })).json();
ok('the token records which agent connected, for Active now', named?.client_name === 'mcp-scenarios' && !!named.last_used_at, JSON.stringify(named));

console.log('Projects and pages');
const pid = idOf((await call(A, 'create_project', { name: 'Launch' })).t);
const plan = idOf((await call(A, 'create_page', { project_id: pid, title: 'Week plan', type: 'planning', description: 'What ships this week.' })).t);
const backlog = idOf((await call(A, 'create_page', { project_id: pid, title: 'Backlog', type: 'archive' })).t);
let r = await call(A, 'list_projects');
ok('list_projects shows the project, you as admin, 2 pages', /Launch \(project, you are admin, 2 pages\)/.test(r.t), r.t);
ok('get_page shows the description', /What ships this week\./.test((await call(A, 'get_page', { page_id: plan })).t));
for (const [who, role] of [[member, 'member'], [guest, 'guest']]) {
  await rpc(owner.jwt, 'share_workspace', { ws: pid, member_name: who.name, member_role: role });
  await rpc(who.jwt, 'respond_to_invitation', { ws: pid, accept: true });
}
r = await call(A, 'list_members', { project_id: pid });
ok('list_members shows admin, member and guest', new RegExp(`${owner.name} \\(you\\) · admin[\\s\\S]*${member.name} · member[\\s\\S]*${guest.name} · guest`).test(r.t), r.t);

console.log('Tasks');
r = await call(A, 'create_task', { page_id: plan, text: 'Buy the domain', due: '2026-12-15', priority: 'high', assignee: 'me' });
ok('create_task with due, priority and assignee', /due 2026-12-15, high priority, for /.test(r.t), r.t);
const t1 = r.t.match(/task id (\S+)$/)[1];
await call(A, 'create_task', { page_id: plan, text: 'Pick a registrar', parent_task_id: t1 });
const t3 = (await call(A, 'create_task', { page_id: plan, text: 'Write the launch post', due: '2026-12-30' })).t.match(/task id (\S+)$/)[1];
ok('the subtask is nested', /\n {2}- \[ \] Pick a registrar/.test((await call(A, 'get_page', { page_id: plan })).t));
ok('due_by filter', !/launch post/.test((await call(A, 'list_tasks', { due_by: '2026-12-20' })).t));
ok('assigned_to_me filter', /Buy the domain/.test((await call(A, 'list_tasks', { assigned_to_me: true })).t));
r = await call(A, 'update_task', { task_id: t1, due: 'none', priority: 'medium' });
ok('update_task clears the due date and changes priority', /medium priority/.test(r.t) && !/due/.test(r.t), r.t);
ok('complete_task', /^Done: - \[x\]/.test((await call(A, 'complete_task', { task_id: t1 })).t));
ok('assign_task by part of a name', /^Assigned to /.test((await call(A, 'assign_task', { task_id: t3, assignee: member.name.slice(0, 6) })).t));
ok('assign_task to someone unknown lists the members', /Members:/.test((await call(A, 'assign_task', { task_id: t3, assignee: 'Zed' })).t));

console.log('Archive, Trash and restore');
const item = (await call(A, 'create_task', { page_id: backlog, text: 'Old idea' })).t.match(/task id (\S+)$/)[1];
ok('archive_task only on Archive pages', /Only items on an Archive page/.test((await call(A, 'archive_task', { task_id: t3 })).t));
ok('archive_task on an Archive page', /^Archived/.test((await call(A, 'archive_task', { task_id: item })).t));
ok('delete_task takes its subtask', /and 1 subtask/.test((await call(A, 'delete_task', { task_id: t1 })).t));
ok('restore_task brings both back', /and 1 subtask/.test((await call(A, 'restore_task', { task_id: t1 })).t));
ok('archive_page then bring it back', /Brought back/.test((await call(A, 'archive_page', { page_id: backlog, archived: false })).t));

console.log('Roles');
const M = await agent(member);
const G = await agent(guest);
const X = await agent(stranger);
ok('a member can tick a task', !(await call(M, 'complete_task', { task_id: t3 })).err);
ok('a member can’t move a shared page to Trash', /admin/.test((await call(M, 'delete_page', { page_id: backlog })).t));
ok('a guest can read', /Buy the domain/.test((await call(G, 'list_tasks', { project_id: pid, status: 'all' })).t));
ok('a guest can’t change', (await call(G, 'complete_task', { task_id: t1 })).err);
ok('a guest can comment', !(await call(G, 'add_comment', { page_id: plan, line_id: t1, text: 'Is this still on?' })).err);
ok('a stranger can’t see the task', /No such task/.test((await call(X, 'complete_task', { task_id: t1 })).t));
ok('a stranger can’t comment', (await call(X, 'add_comment', { page_id: plan, text: 'Hi' })).err);
const RO = await agent(owner, 'read');
ok('a read-only token can’t create', /read only/.test((await call(RO, 'create_project', { name: 'X' })).t));

console.log('Comments and moving pages');
ok('comment on the page as a whole', !(await call(A, 'add_comment', { page_id: plan, text: 'Looks good.' })).err);
const comments = await (await fetch(`${API}/rest/v1/comments?select=block_id,author_role,body&note_id=eq.${plan}&order=created_at`, { headers: H(owner.jwt) })).json();
ok('comments are stamped with author and role', comments.length === 2 && comments[0].author_role === 'guest' && comments[1].block_id === 'page', JSON.stringify(comments));
const solo = idOf((await call(A, 'create_project', { name: 'Solo' })).t);
const draft = idOf((await call(A, 'create_page', { project_id: solo, title: 'Draft' })).t);
ok('move a page out of a space nobody else is in', /^Moved/.test((await call(A, 'move_page', { page_id: draft, project_id: pid })).t));
ok('a shared page can’t move out, as in the app', /nobody else is in/.test((await call(A, 'move_page', { page_id: draft, project_id: solo })).t));
ok('delete_page by the admin, then restore_page', !(await call(A, 'delete_page', { page_id: backlog })).err && !(await call(A, 'restore_page', { page_id: backlog })).err);

console.log('What devices receive');
const pulled = JSON.stringify(await rpc(member.jwt, 'sync_pull', { device: 'member-phone', cursor_seq: 0 }));
ok('the member’s app pulls the project as a project', /"kind":"shared"/.test(pulled));
ok('…and the tasks with their details', /"priority":"medium"/.test(pulled) && /"due":"2026-12-30"/.test(pulled));
ok('…and the restores', /"type":"RestoreBlock"/.test(pulled) && /"type":"RestoreNote"/.test(pulled));

console.log('Limits and tokens');
const busy = await token(owner);
const busyStatus = async () => (await fetch(MCP, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${busy.token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
}));
const seen = [];
for (let i = 0; i < 60; i++) seen.push((await busyStatus()).status);
ok('60 requests a minute are answered', seen.every((s) => s === 200), seen.join(','));
const over = await busyStatus();
ok('the 61st is refused with 429 and Retry-After', over.status === 429 && over.headers.get('retry-after') === '60');
await rpc(owner.jwt, 'revoke_agent_token', { token_id: busy.id });
ok('a revoked token is refused', (await status(`Bearer ${busy.token}`)) === 401);

console.log(`\n${pass} passed, ${fail} failed`);
for (const c of clients) await c.close();
process.exit(fail ? 1 : 0);
