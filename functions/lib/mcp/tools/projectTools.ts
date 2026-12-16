// MCP tools for projects: move a page, list members, comment.
import { z } from 'zod';
import { movePage, listMembers, addComment } from '../projects';
import { text, problem, run, READ_ONLY_REFUSAL, type ToolContext } from './shared';

export function registerProjectTools({ server, db, userId, device, canWrite }: ToolContext): void {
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
}
