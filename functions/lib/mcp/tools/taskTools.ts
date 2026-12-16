// MCP tools for tasks: list, create, edit, tick and assign.
import { z } from 'zod';
import { getPage } from '../notevra';
import { listTasks, createTask, updateTask, findAssignee, taskLine, PRIORITIES, type Priority } from '../tasks';
import { DAY, text, problem, run, READ_ONLY_REFUSAL, type ToolContext } from './shared';

export function registerTaskTools({ server, db, userId, device, canWrite }: ToolContext): void {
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
}
