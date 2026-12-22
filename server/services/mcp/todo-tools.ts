import { z } from 'zod'
import { listConnections } from '~~/server/services/connections'
import { createDeletedIdSchema, describeTrash, ERASE_ON_SITE_TEXT, RESTORE_ANNOTATIONS, toDeletionLine } from '~~/server/services/mcp/deletion'
import { createShareWithSchema, findUserIds, listContactNames, refuseUnknownPeople, toUsernames } from '~~/server/services/mcp/sharing'
import { ADD_ANNOTATIONS, CHANGE_ANNOTATIONS, defineMcpTool, toolError, toolResult } from '~~/server/services/mcp/tool-definition'
import { createTodo, deleteTodo, getTodo, listTodos, setTodoCompletion, updateTodo } from '~~/server/services/todo'
import { listDeletedTodos, restoreTodo } from '~~/server/services/trash/todos'
import { dayOfMonthRecurrenceSchema, intervalRecurrenceSchema } from '~~/shared/schemas/recurrence'
import { TODO_MAX_SHARED_USERS, todoContentSchema } from '~~/shared/schemas/todo'
import type { RecurrencePattern } from '~~/shared/types/recurrence'
import type { TodoListItem } from '~~/shared/types/todo'
import { matchesAllWords, toSearchWords } from '~~/shared/utils/shared/text-search'
import { getSeenPlannedDate, toPlannedDate } from '~~/shared/utils/todo'

const MAX_TASKS = 200

const TASK_ID_MAX_LENGTH = 100

const CONTACTS_TOOL_NAME = 'list_task_contacts'

const DELETED_TOOL_NAME = 'list_deleted_tasks'

const RESTORE_TOOL_NAME = 'restore_task'

const START_DAY_NEEDED_TEXT = 'A repeating task needs plannedDate, the day it starts from'

const TASK_STATUSES = ['open', 'completed', 'all'] as const

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

type TaskStatus = typeof TASK_STATUSES[number]

const taskIdSchema = z.string().trim().min(1).max(TASK_ID_MAX_LENGTH).describe('The id of the task from list_tasks')

const daySchema = z.string().meta({ format: 'date' }).pipe(z.iso.date())

const repeatSchema = z.discriminatedUnion('type', [
  intervalRecurrenceSchema,
  z.object({
    type: z.literal('weekdays'),
    days: z.array(z.enum(WEEKDAY_NAMES)).min(1).max(WEEKDAY_NAMES.length)
      .transform(names => WEEKDAY_NAMES.flatMap((name, day) => names.includes(name) ? [day] : [])),
  }),
  dayOfMonthRecurrenceSchema,
])

const shareWithSchema = createShareWithSchema(TODO_MAX_SHARED_USERS)

const toMondayFirstIndex = (day: number): number => (day + 6) % 7

export const describeRecurrence = (pattern: RecurrencePattern): string => {
  switch (pattern.type) {
    case 'interval': {
      return pattern.value === 1 ? `every ${pattern.unit}` : `every ${pattern.value} ${pattern.unit}s`
    }
    case 'weekdays': {
      const days = [...pattern.days]
        .sort((first, second) => toMondayFirstIndex(first) - toMondayFirstIndex(second))
        .map(day => WEEKDAY_NAMES[day] ?? String(day))
      return `every week on ${days.join(', ')}`
    }
    case 'dayOfMonth': {
      return `every month on day ${pattern.day}`
    }
  }
}

const matchesStatus = ({ isCompleted }: TodoListItem, status: TaskStatus): boolean =>
  status === 'all' || (status === 'completed') === isCompleted

const compareOpenTasks = (first: TodoListItem, second: TodoListItem): number => {
  if (first.plannedDate === second.plannedDate) {
    return 0
  }
  if (first.plannedDate === null) {
    return 1
  }
  if (second.plannedDate === null) {
    return -1
  }
  return first.plannedDate < second.plannedDate ? -1 : 1
}

const compareCompletedTasks = (first: TodoListItem, second: TodoListItem): number =>
  second.updatedAt.localeCompare(first.updatedAt)

const sortTasks = (tasks: readonly TodoListItem[]): TodoListItem[] => [
  ...tasks.filter(task => !task.isCompleted).sort(compareOpenTasks),
  ...tasks.filter(task => task.isCompleted).sort(compareCompletedTasks),
]

const toTaskLine = (task: TodoListItem, withId: boolean) => {
  const { id, content, recurrence, isCompleted, isOwner, ownerUsername, sharedWith } = task
  const plannedDate = getSeenPlannedDate(task)

  return {
    ...(withId ? { id } : {}),
    text: content,
    ...(plannedDate ? { plannedDate } : {}),
    ...(recurrence ? { repeats: describeRecurrence(recurrence) } : {}),
    ...(isCompleted ? { completed: true } : {}),
    ...(isOwner ? {} : { owner: ownerUsername }),
    ...(sharedWith.length > 0 ? { sharedWith: toUsernames(sharedWith) } : {}),
  }
}

export const listTasksTool = defineMcpTool({
  name: 'list_tasks',
  title: 'Tasks',
  description: 'Tasks of the dom.cash user, including the tasks shared with them. Open tasks come first, ordered by plannedDate '
    + '(YYYY-MM-DD); a recurring task moves to its next date when it is completed. '
    + 'When the user allowed changes to tasks, every task has the `id` that the tools changing it take.',
  scope: 'todo',
  input: z.object({
    status: z.enum(TASK_STATUSES).default('open'),
    query: z.string().trim().min(1).max(200).optional().describe('Words that must all occur in the task text'),
  }),
  run: async ({ status, query }, { event, user, scopes }) => {
    const words = query ? toSearchWords(query) : []
    const tasks = sortTasks((await listTodos(user.id, event))
      .filter(task => matchesStatus(task, status))
      .filter(task => matchesAllWords([task.content], words)))
    const withIds = scopes.includes('todo_write')

    return toolResult({
      count: tasks.length,
      tasks: tasks.slice(0, MAX_TASKS).map(task => toTaskLine(task, withIds)),
      ...(tasks.length > MAX_TASKS ? { truncated: true } : {}),
    })
  },
})

export const listTaskContactsTool = defineMcpTool({
  name: CONTACTS_TOOL_NAME,
  title: 'People to share tasks with',
  description: 'The people the dom.cash user can share tasks with: their connections, who shared a budget with them. '
    + 'The tools that share tasks take these usernames.',
  scope: 'todo_write',
  input: z.object({}),
  run: async (_input, { event, user }) => toolResult({ contacts: await listContactNames(user.id, event) }),
})

export const addTaskTool = defineMcpTool({
  name: 'add_task',
  title: 'Add a task',
  description: 'Adds a task to the user\'s TODO list. A task has a day but no time, so a time belongs in the text.',
  scope: 'todo_write',
  annotations: ADD_ANNOTATIONS,
  input: z.object({
    text: todoContentSchema.describe('What to do'),
    plannedDate: daySchema.optional().describe('The day the task is planned for, YYYY-MM-DD'),
    repeat: repeatSchema.optional().describe('How the task repeats. It needs plannedDate, the day to start from: '
      + 'the task gets the first day that fits the repetition, that day or later'),
    shareWith: shareWithSchema.optional().describe(`Usernames from ${CONTACTS_TOOL_NAME} who will see the task and may change it`),
  }),
  run: async ({ text, plannedDate, repeat, shareWith }, { event, user }) => {
    if (repeat && !plannedDate) {
      return toolError(START_DAY_NEEDED_TEXT)
    }

    const { userIds, unknownUsernames } = findUserIds(shareWith ?? [], shareWith ? await listConnections(user.id, event) : [])

    if (unknownUsernames.length > 0) {
      return refuseUnknownPeople(unknownUsernames, CONTACTS_TOOL_NAME)
    }

    return toolResult(toTaskLine(await createTodo(user, {
      content: text,
      plannedDate: toPlannedDate(plannedDate ?? null, repeat ?? null) ?? undefined,
      recurrence: repeat,
      sharedWithUserIds: userIds,
    }, event), true))
  },
})

export const updateTaskTool = defineMcpTool({
  name: 'update_task',
  title: 'Change a task',
  description: 'Changes the text, the day, the repetition or the participants of a task: only the given fields change, while `shareWith` '
    + 'replaces the whole list. Everyone the task is shared with may change it, but only its owner changes who it is shared with. '
    + 'complete_task marks a task as done.',
  scope: 'todo_write',
  annotations: CHANGE_ANNOTATIONS,
  input: z.object({
    id: taskIdSchema,
    text: todoContentSchema.optional(),
    plannedDate: daySchema.nullable().optional().describe('The new day, YYYY-MM-DD; null removes it. '
      + 'A repeating task gets the first day that fits the repetition, that day or later'),
    repeat: repeatSchema.nullable().optional().describe('The new repetition; null stops it. A repeating task needs a plannedDate'),
    shareWith: shareWithSchema.optional().describe('Usernames who should see the task besides its owner. An empty list stops sharing it'),
  }),
  run: async ({ id, text, plannedDate, repeat, shareWith }, { event, user }) => {
    if ([text, plannedDate, repeat, shareWith].every(value => value === undefined)) {
      return toolError('Nothing to change: give a field to change besides the id')
    }

    const task = await getTodo(user.id, id, event)
    const recurrence = repeat === undefined ? task.recurrence : repeat
    const day = plannedDate === undefined ? getSeenPlannedDate(task) : plannedDate
    const hasNewDay = plannedDate !== undefined || Boolean(repeat)

    if (hasNewDay && recurrence && day === null) {
      return toolError(`${START_DAY_NEEDED_TEXT}. To remove the day, stop the repetition too with repeat: null`)
    }

    const sharing = shareWith === undefined
      ? null
      : findUserIds(shareWith, [...await listConnections(user.id, event), ...task.sharedWith])

    if (task.isOwner && sharing && sharing.unknownUsernames.length > 0) {
      return refuseUnknownPeople(sharing.unknownUsernames, CONTACTS_TOOL_NAME)
    }

    return toolResult(toTaskLine(await updateTodo(user, id, {
      content: text,
      recurrence: repeat,
      ...(hasNewDay ? { plannedDate: toPlannedDate(day, recurrence) } : {}),
      ...(sharing ? { sharedWithUserIds: sharing.userIds } : {}),
    }, event), true))
  },
})

export const completeTaskTool = defineMcpTool({
  name: 'complete_task',
  title: 'Complete or reopen a task',
  description: 'Marks a task as done, or opens it again with `completed: false`. '
    + 'A repeating task does not close: it moves to its next day, which the answer shows.',
  scope: 'todo_write',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  input: z.object({
    id: taskIdSchema,
    plannedDate: daySchema.nullable().default(null).describe('The plannedDate list_tasks shows for the task; leave it out when it shows none. '
      + 'A task with another day is not completed, so a repeated call does not skip a repetition'),
    completed: z.boolean().default(true),
  }),
  run: async ({ id, plannedDate, completed }, { event, user }) => {
    const task = await getTodo(user.id, id, event)
    const currentDay = getSeenPlannedDate(task)

    if (completed && !task.isCompleted && currentDay !== plannedDate) {
      return toolError(`The task was not completed: its plannedDate is ${currentDay ?? 'empty'} now, not ${plannedDate ?? 'empty'}. `
        + 'A repeating task that was completed already has moved to its next day.')
    }

    return toolResult(toTaskLine(await setTodoCompletion(user, id, { isCompleted: completed, plannedDate }, event), true))
  },
})

export const deleteTaskTool = defineMcpTool({
  name: 'delete_task',
  title: 'Delete a task',
  description: `Deletes a task for its owner and everyone it is shared with. ${describeTrash(RESTORE_TOOL_NAME)}. `
    + 'complete_task marks a task as done instead.',
  scope: 'todo_write',
  annotations: CHANGE_ANNOTATIONS,
  input: z.object({
    id: taskIdSchema,
  }),
  run: async ({ id }, { event, user }) => {
    await deleteTodo(user, id, event)

    return toolResult({ deleted: true })
  },
})

export const listDeletedTasksTool = defineMcpTool({
  name: DELETED_TOOL_NAME,
  title: 'Deleted tasks',
  description: `The deleted tasks of the dom.cash user that ${RESTORE_TOOL_NAME} can bring back, including the ones shared with them. `
    + `The latest deletion comes first. ${ERASE_ON_SITE_TEXT}`,
  scope: 'todo_write',
  input: z.object({}),
  run: async (_input, { event, user }) => {
    const tasks = await listDeletedTodos(user.id, event)

    return toolResult({
      count: tasks.length,
      tasks: tasks.slice(0, MAX_TASKS).map(task => ({ id: task.id, text: task.content, ...toDeletionLine(task) })),
      ...(tasks.length > MAX_TASKS ? { truncated: true } : {}),
    })
  },
})

export const restoreTaskTool = defineMcpTool({
  name: RESTORE_TOOL_NAME,
  title: 'Restore a deleted task',
  description: 'Brings a deleted task back as it was, for everyone who had it.',
  scope: 'todo_write',
  annotations: RESTORE_ANNOTATIONS,
  input: z.object({
    id: createDeletedIdSchema(DELETED_TOOL_NAME),
  }),
  run: async ({ id }, { event, user }) => {
    await restoreTodo(user, id, event)

    return toolResult({ restored: true })
  },
})
