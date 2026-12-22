import { and, asc, between, eq, isNull } from 'drizzle-orm'
import type { Database } from '~~/server/db'
import { docDocument, docFolder, type TodoDigestSettingsRow } from '~~/server/db/schema'
import { runDailyPush, type DailyPushRunResult } from '~~/server/services/daily-push'
import { isFolderVisibleTo } from '~~/server/services/docs/access'
import { deliverPushMessage, listPushSubscriptions, type PushDeliveryResult } from '~~/server/services/push'
import { buildDocReminderMessage, DOC_REMINDER_LOOKAHEAD_DAYS, type ExpiringDocument } from '~~/server/utils/doc-reminders'
import { isDigestTime } from '~~/server/utils/todo-digest'
import type { PushSender } from '~~/server/utils/web-push'
import { addDaysToPlainDate } from '~~/shared/utils/shared/dates'

const MAX_REMINDED_USERS_PER_RUN = 5

const REMINDER_TTL_SECONDS = 3 * 24 * 60 * 60

const listExpiringDocuments = async (userId: string, today: string, database: Database): Promise<ExpiringDocument[]> => {
  const documentRows = await database
    .select({
      id: docDocument.id,
      title: docDocument.title,
      expiresOn: docDocument.expiresOn,
      folderId: docFolder.id,
      folderName: docFolder.name,
    })
    .from(docDocument)
    .innerJoin(docFolder, eq(docDocument.folderId, docFolder.id))
    .where(and(
      isFolderVisibleTo(database, userId),
      isNull(docDocument.deletedAt),
      between(docDocument.expiresOn, today, addDaysToPlainDate(today, DOC_REMINDER_LOOKAHEAD_DAYS)),
    ))
    .orderBy(asc(docDocument.expiresOn), asc(docDocument.title))

  return documentRows.flatMap(({ expiresOn, ...document }) => expiresOn === null ? [] : [{ ...document, expiresOn }])
}

export const deliverDocReminder = async (
  { userId, locale }: Pick<TodoDigestSettingsRow, 'userId' | 'locale'>,
  today: string,
  database: Database,
  send: PushSender,
): Promise<PushDeliveryResult> => {
  const message = buildDocReminderMessage(await listExpiringDocuments(userId, today, database), today, locale)

  if (!message) {
    return { deliveredCount: 0, goneIds: [] }
  }

  return deliverPushMessage(await listPushSubscriptions(userId, database), message, {
    ttlSeconds: REMINDER_TTL_SECONDS,
    urgency: 'normal',
    topic: message.tag,
  }, send)
}

export const sendDocReminders = (database: Database, now: Date, send: PushSender): Promise<DailyPushRunResult> =>
  runDailyPush(database, now, {
    claimColumn: 'lastDocsDate',
    maxUsersPerRun: MAX_REMINDED_USERS_PER_RUN,
    isDue: ({ digestTime, lastDocsDate }, { date, minutes }) => isDigestTime(digestTime, minutes) && lastDocsDate !== date,
    getClaimChanges: (_settings, today) => ({ lastDocsDate: today }),
    deliver: (settings, today) => deliverDocReminder(settings, today, database, send),
  })
