import { formatCountedPushText, getPushText, shortenPushLine } from '~~/server/utils/push-texts'
import type { PushMessage } from '~~/shared/types/push'
import { getDocReminderTag } from '~~/shared/utils/docs'
import { addDaysToPlainDate, addMonthsToPlainDate, formatPlainDate } from '~~/shared/utils/shared/dates'
import type { SupportedLocale } from '~~/shared/utils/shared/locale'

export interface ExpiringDocument {
  id: string
  title: string
  expiresOn: string
  folderId: string
  folderName: string
}

type DocReminderMoment = 'expiresToday' | 'expiresInWeek' | 'expiresInMonth' | 'expiresInTwoMonths'

interface DocReminder {
  document: ExpiringDocument
  moment: DocReminderMoment
}

export const DOC_REMINDER_LOOKAHEAD_DAYS = 62

const DOCS_URL = '/docs'
const DAYS_PER_WEEK = 7
const MAX_LISTED_DOCUMENTS = 4

export const getDocReminderMoment = (expiresOn: string, today: string): DocReminderMoment | null => {
  switch (today) {
    case expiresOn: {
      return 'expiresToday'
    }
    case addDaysToPlainDate(expiresOn, -DAYS_PER_WEEK): {
      return 'expiresInWeek'
    }
    case addMonthsToPlainDate(expiresOn, -1): {
      return 'expiresInMonth'
    }
    case addMonthsToPlainDate(expiresOn, -2): {
      return 'expiresInTwoMonths'
    }
    default: {
      return null
    }
  }
}

const describeDocument = ({ title, folderName }: ExpiringDocument, locale: SupportedLocale): string =>
  shortenPushLine(`${title || getPushText(locale, 'untitledDocument')}, ${folderName}`)

const describeMoment = ({ document, moment }: DocReminder, locale: SupportedLocale): string =>
  getPushText(locale, moment).replace('{date}', formatPlainDate(document.expiresOn, locale, { day: 'numeric', month: 'long' }))

const getReminderUrl = (firstDocument: ExpiringDocument, otherDocuments: readonly ExpiringDocument[]): string => {
  const folderUrl = `${DOCS_URL}/${firstDocument.folderId}`

  if (otherDocuments.length === 0) {
    return `${folderUrl}/${firstDocument.id}`
  }

  return otherDocuments.every(({ folderId }) => folderId === firstDocument.folderId) ? folderUrl : DOCS_URL
}

const listReminders = (reminders: readonly DocReminder[], locale: SupportedLocale): string => {
  const hiddenCount = Math.max(0, reminders.length - MAX_LISTED_DOCUMENTS)

  return [
    ...reminders.slice(0, MAX_LISTED_DOCUMENTS).map(reminder => `${describeDocument(reminder.document, locale)} · ${describeMoment(reminder, locale)}`),
    ...(hiddenCount > 0 ? [formatCountedPushText(locale, 'moreDocuments', hiddenCount)] : []),
  ].join('\n')
}

export const buildDocReminderMessage = (
  documents: readonly ExpiringDocument[],
  today: string,
  locale: SupportedLocale,
): PushMessage | null => {
  const reminders = documents.flatMap((document) => {
    const moment = getDocReminderMoment(document.expiresOn, today)
    return moment ? [{ document, moment }] : []
  })
  const [firstReminder, ...otherReminders] = reminders

  if (!firstReminder) {
    return null
  }

  const text = otherReminders.length === 0
    ? {
        title: describeDocument(firstReminder.document, locale),
        body: getPushText(locale, 'documentExpires').replace('{when}', describeMoment(firstReminder, locale)),
      }
    : {
        title: formatCountedPushText(locale, 'documentsTitle', reminders.length),
        body: listReminders(reminders, locale),
      }

  return {
    ...text,
    tag: getDocReminderTag(firstReminder.document.id),
    url: getReminderUrl(firstReminder.document, otherReminders.map(({ document }) => document)),
    isSilent: true,
  }
}
