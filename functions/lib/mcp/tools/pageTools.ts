// MCP tools for the connection, projects and pages: whoami, list and read, create.
import { z } from 'zod';
import {
  listProjects, personalSpace, listPages, getPage, createProject, createPage, pageAsText,
  PAGE_TYPE_LABEL, type PageType,
} from '../notevra';
import { setPageText } from '../pageText';
import { text, problem, run, READ_ONLY_REFUSAL, PAGE_TYPES, type ToolContext } from './shared';

export function registerPageTools({ server, session, db, userId, device, canWrite }: ToolContext): void {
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
        description: z.string().max(20000).optional().describe('Text to put on the page. On Blank and Planning pages a ```mermaid block is drawn as a diagram.'),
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

  server.registerTool(
    'set_page_text',
    {
      title: 'Set a page’s text',
      description:
        'Replace the text of a page’s main Text area: its first top-level Text area, or a new one at the top if it has none. ' +
        'Tasks and other lines stay as they are. Sending the same text again changes nothing.',
      inputSchema: {
        page_id: z.string().describe('The page id, from list_pages'),
        text: z.string().min(1).max(50000).describe('The whole text the Text area should hold'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ page_id, text: body }) => run(async () => {
      if (!canWrite) return problem(READ_ONLY_REFUSAL);
      const { title, outcome } = await setPageText(db, device, page_id, body);
      if (outcome === 'unchanged') return text(`“${title}” already has this text; nothing changed.`);
      return text(`${outcome === 'created' ? 'Added the text to' : 'Replaced the text of'} “${title}”.`);
    }),
  );
}
