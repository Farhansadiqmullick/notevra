// MCP tools for archive and Trash: nothing is ever deleted forever from here.
import { z } from 'zod';
import { setTaskArchived, deleteTask, restoreTask, setPageArchived, deletePage, restorePage } from '../remove';
import { text, problem, run, READ_ONLY_REFUSAL, type ToolContext } from './shared';

export function registerRemoveTools({ server, db, device, canWrite }: ToolContext): void {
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
}
