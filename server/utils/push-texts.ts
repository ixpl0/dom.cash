import { getRussianPluralForm } from '~~/i18n/plural-rules'
import type { SupportedLocale } from '~~/shared/utils/shared/locale'

type PluralForms = readonly [string, ...string[]]

type CountedTextKey
  = | 'todayTitle'
    | 'overdueTitle'
    | 'undatedTitle'
    | 'daysAgo'
    | 'moreToday'
    | 'moreOverdue'
    | 'moreUndated'
    | 'documentsTitle'
    | 'moreDocuments'

type PlainTextKey
  = | 'noDate'
    | 'testTitle'
    | 'testBody'
    | 'untitledDocument'
    | 'documentExpires'
    | 'expiresToday'
    | 'expiresInWeek'
    | 'expiresInMonth'
    | 'expiresInTwoMonths'

interface PushTexts {
  counted: Record<CountedTextKey, PluralForms>
  plain: Record<PlainTextKey, string>
}

const PUSH_TEXTS: Record<SupportedLocale, PushTexts> = {
  en: {
    counted: {
      todayTitle: ['{count} task for today', '{count} tasks for today'],
      overdueTitle: ['{count} overdue task', '{count} overdue tasks'],
      undatedTitle: ['{count} task without a date', '{count} tasks without a date'],
      daysAgo: ['{count} day ago', '{count} days ago'],
      moreToday: ['and {count} more for today'],
      moreOverdue: ['and {count} more overdue'],
      moreUndated: ['and {count} more without a date'],
      documentsTitle: ['{count} document expires soon', '{count} documents expire soon'],
      moreDocuments: ['and {count} more'],
    },
    plain: {
      noDate: 'no date',
      testTitle: 'Notifications work',
      testBody: 'This is how the daily task digest will arrive',
      untitledDocument: 'Untitled document',
      documentExpires: 'Expires {when}',
      expiresToday: 'today, {date}',
      expiresInWeek: 'in a week, on {date}',
      expiresInMonth: 'in a month, on {date}',
      expiresInTwoMonths: 'in 2 months, on {date}',
    },
  },
  ru: {
    counted: {
      todayTitle: ['{count} задача на сегодня', '{count} задачи на сегодня', '{count} задач на сегодня'],
      overdueTitle: ['{count} просроченная задача', '{count} просроченные задачи', '{count} просроченных задач'],
      undatedTitle: ['{count} задача без даты', '{count} задачи без даты', '{count} задач без даты'],
      daysAgo: ['{count} день назад', '{count} дня назад', '{count} дней назад'],
      moreToday: ['и ещё {count} на сегодня'],
      moreOverdue: ['и ещё {count} просроченная', 'и ещё {count} просроченные', 'и ещё {count} просроченных'],
      moreUndated: ['и ещё {count} без даты'],
      documentsTitle: ['Истекает срок {count} документа', 'Истекает срок {count} документов'],
      moreDocuments: ['и ещё {count}'],
    },
    plain: {
      noDate: 'без даты',
      testTitle: 'Уведомления работают',
      testBody: 'Так будет приходить сводка задач',
      untitledDocument: 'Документ без названия',
      documentExpires: 'Срок истекает {when}',
      expiresToday: 'сегодня, {date}',
      expiresInWeek: 'через неделю, {date}',
      expiresInMonth: 'через месяц, {date}',
      expiresInTwoMonths: 'через 2 месяца, {date}',
    },
  },
}

const ENGLISH_ONE = 1
const MAX_LINE_LENGTH = 60
const ELLIPSIS = '…'

const getPluralFormIndex = (locale: SupportedLocale, count: number, formCount: number): number => {
  if (locale === 'ru') {
    return getRussianPluralForm(count, formCount)
  }
  return Math.min(count === ENGLISH_ONE ? 0 : 1, formCount - 1)
}

export const formatCountedPushText = (locale: SupportedLocale, key: CountedTextKey, count: number): string => {
  const forms = PUSH_TEXTS[locale].counted[key]
  const form = forms[getPluralFormIndex(locale, count, forms.length)] ?? forms[0]
  return form.replace('{count}', String(count))
}

export const getPushText = (locale: SupportedLocale, key: PlainTextKey): string => PUSH_TEXTS[locale].plain[key]

export const shortenPushLine = (text: string): string => {
  const characters = Array.from(text.trim().split('\n')[0]?.trim() ?? '')

  if (characters.length <= MAX_LINE_LENGTH) {
    return characters.join('')
  }

  return `${characters.slice(0, MAX_LINE_LENGTH - ELLIPSIS.length).join('').trimEnd()}${ELLIPSIS}`
}
