// The MCP server: the tools an agent can call. One server is built per request, for one session.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgentSession } from './session';
import {
  listProjects, personalSpace, listPages, getPage, createProject, createPage, pageAsText,
  NotevraError, PAGE_TYPE_LABEL, type PageType,
} from './notevra';
import { listTasks, createTask, updateTask, findAssignee, taskLine, PRIORITIES, type Priority } from './tasks';
import { setTaskArchived, deleteTask, restoreTask, setPageArchived, deletePage, restorePage } from './remove';
import { movePage, listMembers, addComment } from './projects';

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

export const SERVER_INFO = { name: 'notevra', version: '0.2.0' };

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] });
const problem = (t: string): Result => ({ content: [{ type: 'text', text: t }], isError: true });

const READ_ONLY_REFUSAL =
  'This token is read only, so it can’t change anything. Make a “Read and change” token in Notevra → Settings → Connected agents.';

/** Runs a tool body, turning Notevra's refusals into a message the agent can show. */
async function run(body: () => Promise<Result>): Promise<Result> {
  try {
    return await body();
  } catch (e) {
    if (e instanceof NotevraError) return problem(e.message);
    throw e;
  }
}

const PAGE_TYPES = ['single', 'planning', 'archive'] as const;

export function buildServer(session: AgentSession): McpServer {
  const { db, userId } = session;
  const device = `agent:${session.tokenId}`;
  const canWrite = session.scope === 'write';

  const server = new McpServer(SERVER_INFO, {
    instructions:
      'Notevra is a notes, tasks and planning app. You act as the person who made this token, with their ' +
      'permissions only. Start with list_projects to find ids. Deleting moves things to Trash; nothing can be ' +
      'deleted forever from here. Changes reach the person’s devices on their next sync.',
  });

  server.registerTool(
    'whoami',
    {
      title: 'Who am I',
      description: 'Check the connection: which Notevra account this agent works as, and what the token allows.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { data } = await db.from('profiles').select('display_name').eq('user_id', userId).maybeSingle();
      const who = (data as { display_name?: string } | null)?.display_name || 'your account';
      const access = canWrite ? 'read and change' : 'read only';
      return text(`Connected to Notevra as ${who}, with the token “${session.tokenName}” (${access}).`);
    },
  );

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description: 'Your Personal space and every project you are in, with your role and the number of pages. Use the ids with the other tools.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => {
      const projects = await listProjects(db, userId);
      if (!projects.length) return text('No projects yet. Open Notevra once so your Personal space is created, or create a project.');
      return text(projects.map((p) =>
        `- ${p.kind === 'personal' ? 'Personal' : p.name} (${p.kind}, you are ${p.role}, ${p.pages} page${p.pages === 1 ? '' : 's'}) · id ${p.id}`,
      ).join('\n'));
    }),
  );

  server.registerTool(
    'list_pages',
    {
      title: 'List pages',
      description: 'The pages in a project, most recently changed first. Archived and deleted pages are left out.',
      inputSchema: { project_id: z.string().describe('The project id, from list_projects') },
      annotations: { readOnlyHint: true },
    },
    async ({ project_id }) => run(async () => {
      const pages = await listPages(db, project_id);
      if (!pages.length) return text('No pages in this project (or you can’t see it).');
      return text(pages.map((p) => `- ${p.title} (${PAGE_TYPE_LABEL[p.type]}) · id ${p.id}`).join('\n'));
    }),
  );

  server.registerTool(
    'get_page',
    {
      title: 'Read a page',
      description: 'A page’s content as text: its lines, and its tasks with ticks and task ids.',
      inputSchema: { page_id: z.string().describe('The page id, from list_pages') },
      annotations: { readOnlyHint: true },
    },
    async ({ page_id }) => run(async () => {
      const page = await getPage(db, page_id);
      return page ? text(pageAsText(page)) : problem('No such page, or you can’t see it.');
    }),
  );

  server.registerTool(
    'create_project',
    {
      title: 'Create a project',
      description: 'Create a new project. You become its admin. Returns the new project id.',
      inputSchema: { name: z.string().trim().min(1).max(80).describe('The project name') },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ name }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const id = await createProject(db, device, name);
      return text(`Created the project “${name}” · id ${id}`);
    }),
  );

  server.registerTool(
    'create_page',
    {
      title: 'Create a page',
      description:
        'Create a page in a project, with an optional description as its first text. ' +
        'Types: single (Blank: one focused page), planning (a long plan with tasks), archive (a list of items). ' +
        'Without a project_id the page goes to Personal.',
      inputSchema: {
        title: z.string().trim().min(1).max(200).describe('The page title'),
        project_id: z.string().optional().describe('The project id, from list_projects. Leave out for Personal.'),
        type: z.enum(PAGE_TYPES).default('single').describe('single, planning or archive'),
        description: z.string().max(20000).optional().describe('Text to put on the page'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ title, project_id, type, description }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      let projectId = project_id;
      if (!projectId) {
        const personal = await personalSpace(db, userId);
        if (!personal) return problem('No Personal space yet. Open Notevra once, or give a project_id.');
        projectId = personal.id;
      }
      const id = await createPage(db, device, { projectId, title, type: type as PageType, description });
      return text(`Created the ${PAGE_TYPE_LABEL[type as PageType]} page “${title}” · id ${id}`);
    }),
  );

  /* --- tasks --- */

  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description:
        'Tasks on the pages you can see. Filter by project, page, open or done, a due date, or tasks assigned to you. ' +
        'Archived tasks are left out unless include_archived is true. At most 200.',
      inputSchema: {
        project_id: z.string().optional().describe('Only this project'),
        page_id: z.string().optional().describe('Only this page'),
        status: z.enum(['open', 'done', 'all']).default('open'),
        due_by: DAY.optional().describe('Only tasks due on or before this day, YYYY-MM-DD'),
        assigned_to_me: z.boolean().default(false),
        include_archived: z.boolean().default(false),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ project_id, page_id, status, due_by, assigned_to_me, include_archived }) => run(async () => {
      const tasks = await listTasks(db, {
        projectId: project_id, pageId: page_id, status, dueBy: due_by,
        assignedTo: assigned_to_me ? userId : undefined, includeArchived: include_archived,
      });
      return text(tasks.length ? tasks.map(taskLine).join('\n') : 'No tasks match.');
    }),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Create a task',
      description: 'Add a task at the end of a page, or under another task as a subtask. Optional due date, priority and assignee (a member’s name, or "me").',
      inputSchema: {
        page_id: z.string().describe('The page id, from list_pages'),
        text: z.string().trim().min(1).max(2000).describe('What the task says'),
        parent_task_id: z.string().optional().describe('Make it a subtask of this task'),
        due: DAY.optional().describe('Due date, YYYY-MM-DD'),
        priority: z.enum(PRIORITIES).optional(),
        assignee: z.string().optional().describe('A project member’s name, or "me"'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ page_id, text: body, parent_task_id, due, priority, assignee }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      let who;
      if (assignee) {
        const page = await getPage(db, page_id);
        if (!page) return problem('No such page, or you can’t see it.');
        who = await findAssignee(db, page.projectId, assignee, userId);
      }
      const task = await createTask(db, device, { pageId: page_id, text: body, parentId: parent_task_id, due, priority: priority as Priority | undefined, assignee: who });
      return text(`Created: ${taskLine(task)}`);
    }),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Edit a task',
      description: 'Change a task’s text, due date or priority. Pass "none" to clear the due date or priority.',
      inputSchema: {
        task_id: z.string().describe('The task id, from list_tasks or get_page'),
        text: z.string().trim().min(1).max(2000).optional(),
        due: z.union([DAY, z.literal('none')]).optional().describe('YYYY-MM-DD, or "none" to clear'),
        priority: z.enum([...PRIORITIES, 'none']).optional().describe('high, medium, low, or "none" to clear'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id, text: body, due, priority }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      if (body === undefined && due === undefined && priority === undefined) return problem('Nothing to change: give text, due or priority.');
      const task = await updateTask(db, device, task_id, {
        text: body,
        due: due === 'none' ? null : due,
        priority: priority === 'none' ? null : (priority as Priority | undefined),
      });
      return text(`Updated: ${taskLine(task)}`);
    }),
  );

  server.registerTool(
    'complete_task',
    {
      title: 'Tick a task',
      description: 'Mark a task done, or open again with done: false.',
      inputSchema: {
        task_id: z.string().describe('The task id'),
        done: z.boolean().default(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id, done }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const task = await updateTask(db, device, task_id, { done });
      return text(`${done ? 'Done' : 'Opened again'}: ${taskLine(task)}`);
    }),
  );

  server.registerTool(
    'assign_task',
    {
      title: 'Assign a task',
      description: 'Assign a task to a member of its project, by name or "me". Pass "nobody" to unassign.',
      inputSchema: {
        task_id: z.string().describe('The task id'),
        assignee: z.string().trim().min(1).describe('A member’s name, "me", or "nobody"'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id, assignee }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      let who = null;
      if (assignee.toLowerCase() !== 'nobody') {
        const [current] = await listTasks(db, { status: 'all', includeArchived: true, taskId: task_id });
        if (!current) return problem('No such task, or you can’t see it.');
        who = await findAssignee(db, current.projectId, assignee, userId);
      }
      const task = await updateTask(db, device, task_id, { assignee: who });
      return text(`${who ? `Assigned to ${who.name}` : 'Unassigned'}: ${taskLine(task)}`);
    }),
  );

  /* --- archive and Trash: nothing is ever deleted forever from here --- */

  server.registerTool(
    'archive_task',
    {
      title: 'Archive a task',
      description: 'Move an item on an Archive page to its archived list, or bring it back with archived: false. Only Archive pages have this.',
      inputSchema: { task_id: z.string().describe('The task id'), archived: z.boolean().default(true) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id, archived }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const what = await setTaskArchived(db, device, task_id, archived);
      return text(`${archived ? 'Archived' : 'Brought back'}: “${what}”`);
    }),
  );

  server.registerTool(
    'delete_task',
    {
      title: 'Delete a task',
      description: 'Delete a task and its subtasks. Nothing is deleted forever: restore_task brings it back.',
      inputSchema: { task_id: z.string().describe('The task id') },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ task_id }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const { text: what, count } = await deleteTask(db, device, task_id);
      const subs = count > 1 ? ` and ${count - 1} subtask${count > 2 ? 's' : ''}` : '';
      return text(`Deleted “${what}”${subs}. To bring it back, use restore_task with task id ${task_id}.`);
    }),
  );

  server.registerTool(
    'restore_task',
    {
      title: 'Restore a task',
      description: 'Bring back a deleted task, with the subtasks deleted along with it.',
      inputSchema: { task_id: z.string().describe('The id of the deleted task') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ task_id }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const { text: what, count } = await restoreTask(db, device, task_id);
      return text(`Restored “${what}”${count > 1 ? ` and ${count - 1} subtask${count > 2 ? 's' : ''}` : ''}.`);
    }),
  );

  server.registerTool(
    'archive_page',
    {
      title: 'Archive a page',
      description: 'Move a page out of the way to Archived pages, or bring it back with archived: false. Archived pages are never removed.',
      inputSchema: { page_id: z.string().describe('The page id'), archived: z.boolean().default(true) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ page_id, archived }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const title = await setPageArchived(db, device, page_id, archived);
      return text(`${archived ? 'Archived' : 'Brought back'} the page “${title}”.`);
    }),
  );

  server.registerTool(
    'delete_page',
    {
      title: 'Move a page to Trash',
      description: 'Move a page to the Trash, where it can be restored. In a shared project only an admin can do this. Nothing is deleted forever.',
      inputSchema: { page_id: z.string().describe('The page id') },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ page_id }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const title = await deletePage(db, device, page_id);
      return text(`Moved the page “${title}” to the Trash. Restore it from the Trash in Notevra, or with restore_page and page id ${page_id}.`);
    }),
  );

  server.registerTool(
    'restore_page',
    {
      title: 'Restore a page from Trash',
      description: 'Bring a page back from the Trash. In a shared project only an admin can do this.',
      inputSchema: { page_id: z.string().describe('The id of the page in the Trash') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ page_id }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const title = await restorePage(db, device, page_id);
      return text(`Restored the page “${title}” from the Trash.`);
    }),
  );

  /* --- projects: move, members, comments --- */

  server.registerTool(
    'move_page',
    {
      title: 'Move a page',
      description: 'Move a page to another project. As in the app, a page can only leave a space nobody else is in.',
      inputSchema: {
        page_id: z.string().describe('The page id'),
        project_id: z.string().describe('The destination project id, from list_projects'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ page_id, project_id }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const { title } = await movePage(db, device, page_id, project_id);
      return text(`Moved the page “${title}”.`);
    }),
  );

  server.registerTool(
    'list_members',
    {
      title: 'List members',
      description: 'Who is in a project and their role (admin, member or guest). Use the names with assign_task.',
      inputSchema: { project_id: z.string().describe('The project id, from list_projects') },
      annotations: { readOnlyHint: true },
    },
    async ({ project_id }) => run(async () => {
      const people = await listMembers(db, project_id, userId);
      if (!people.length) return text('No members found, or you can’t see this project.');
      return text(people.map((p) => `- ${p.name}${p.isMe ? ' (you)' : ''} · ${p.role}`).join('\n'));
    }),
  );

  server.registerTool(
    'add_comment',
    {
      title: 'Add a comment',
      description: 'Comment on a line of a project page (line_id from get_page), or on the page as a whole. Guests can comment too.',
      inputSchema: {
        page_id: z.string().describe('The page id'),
        line_id: z.string().optional().describe('A task or line id on that page; leave out to comment on the page'),
        text: z.string().trim().min(1).max(4000).describe('The comment'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ page_id, line_id, text: body }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const { title } = await addComment(db, userId, { pageId: page_id, lineId: line_id, text: body });
      return text(`Commented on ${line_id ? 'a line of ' : ''}“${title}”.`);
    }),
  );

  return server;
}
