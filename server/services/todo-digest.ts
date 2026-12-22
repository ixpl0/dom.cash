import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '~~/server/db'
import { todo, type TodoDigestSettingsRow } from '~~/server/db/schema'
import { runDailyPush, type DailyPushRunResult } from '~~/server/services/daily-push'
import { deliverPushMessage, listPushSubscriptions, type PushDeliveryResult } from '~~/server/services/push'
import { isVisibleTo } from '~~/server/services/todo'
import { buildTodoDigestMessage, isTodoDigestDue, isUndatedReminderDue, type DigestTodo } from '~~/server/utils/todo-digest'
import type { PushOptions, PushSender } from '~~/server/utils/web-push'
import { TODO_DIGEST_TAG } from '~~/shared/schemas/push'
import { getPlainDate, PLAIN_DATE_LENGTH } from '~~/shared/utils/shared/dates'

const MAX_DIGESTS_PER_RUN = 10

const DIGEST_PUSH_OPTIONS: PushOptions = {
  ttlSeconds: 12 * 60 * 60,
  urgency: 'normal',
  topic: TODO_DIGEST_TAG,
}

export const listDigestTodos = async (userId: string, today: string, database: Database): Promise<DigestTodo[]> => {
  const todoRows = await database
    .select({ content: todo.content, plannedDate: todo.plannedDate })
    .from(todo)
    .where(and(
      isVisibleTo(database, userId),
      or(isNull(todo.isCompleted), eq(todo.isCompleted, false)),
      or(isNull(todo.plannedDate), lte(sql`substr(${todo.plannedDate}, 1, ${PLAIN_DATE_LENGTH})`, today)),
    ))
    .orderBy(asc(todo.plannedDate), asc(todo.createdAt))

  return todoRows.map(({ content, plannedDate }) => ({
    content,
    plannedDate: plannedDate === null ? null : getPlainDate(plannedDate),
  }))
}

const isUndatedReminderDueFor = ({ undatedMode, lastUndatedDate }: TodoDigestSettingsRow, today: string): boolean =>
  isUndatedReminderDue(undatedMode, lastUndatedDate, today)

export const deliverTodoDigest = async (
  settings: TodoDigestSettingsRow,
  today: string,
  database: Database,
  send: PushSender,
): Promise<PushDeliveryResult> => {
  const message = buildTodoDigestMessage(await listDigestTodos(settings.userId, today, database), {
    today,
    overdueMode: settings.overdueMode,
    includeUndated: isUndatedReminderDueFor(settings, today),
    locale: settings.locale,
  })

  if (!message) {
    return { deliveredCount: 0, goneIds: [] }
  }

  return deliverPushMessage(await listPushSubscriptions(settings.userId, database), message, DIGEST_PUSH_OPTIONS, send)
}

export const sendTodoDigests = (database: Database, now: Date, send: PushSender): Promise<DailyPushRunResult> =>
  runDailyPush(database, now, {
    claimColumn: 'lastSentDate',
    maxUsersPerRun: MAX_DIGESTS_PER_RUN,
    isDue: isTodoDigestDue,
    getClaimChanges: (settings, today) => isUndatedReminderDueFor(settings, today)
      ? { lastSentDate: today, lastUndatedDate: today }
      : { lastSentDate: today },
    deliver: (settings, today) => deliverTodoDigest(settings, today, database, send),
  })
