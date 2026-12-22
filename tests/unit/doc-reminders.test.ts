import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useDatabase } from '../../server/db'
import { docDocument, docFolder, docFolderShare, todo } from '../../server/db/schema'
import { sendDocReminders } from '../../server/services/doc-reminders'
import { savePushDevice } from '../../server/services/push'
import { sendTodoDigests } from '../../server/services/todo-digest'
import { buildDocReminderMessage, DOC_REMINDER_LOOKAHEAD_DAYS, getDocReminderMoment, type ExpiringDocument } from '../../server/utils/doc-reminders'
import { addDaysToPlainDate, addMonthsToPlainDate, getDaysBetweenPlainDates } from '../../shared/utils/shared/dates'
import {
  createDatabaseWithUsers,
  createDevice,
  createFakeSender,
  FRIEND_ENDPOINT,
  FRIEND_ID,
  LAPTOP_ENDPOINT,
  MOSCOW_NINE_AM,
  NINE_AM_SETTINGS,
  OWNER_ID,
  PHONE_ENDPOINT,
  subscribeUser,
  toAuthSession,
} from './helpers/push'
import type { TestDatabase } from './helpers/test-database'

const TODAY = '2026-10-09'
const IN_A_WEEK = '2026-10-16'
const IN_A_MONTH = '2026-11-09'
const IN_TWO_MONTHS = '2026-12-09'
const PASSPORT_ID = '3f0c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const PASSPORT_TAG = '3f0c2d4e5a6b4c7d8e9f0a1b2c3d4e5f'
const CREATED_AT = new Date('2026-10-01T00:00:00Z')

const expiring = (title: string, expiresOn: string, overrides: Partial<ExpiringDocument> = {}): ExpiringDocument => ({
  id: PASSPORT_ID,
  title,
  expiresOn,
  folderId: 'masha',
  folderName: 'Маша',
  ...overrides,
})

const moscowNineAmOn = (date: string): Date => new Date(`${date}T06:00:00Z`)

const listDates = (firstDate: string, lastDate: string): string[] =>
  Array.from({ length: getDaysBetweenPlainDates(firstDate, lastDate) + 1 }, (_, index) => addDaysToPlainDate(firstDate, index))

const addFolder = async (database: TestDatabase, id: string, sharedWithIds: readonly string[] = []): Promise<void> => {
  const db = useDatabase(database.event)
  await db.insert(docFolder).values({ id, userId: OWNER_ID, name: `Folder ${id}`, createdAt: CREATED_AT, updatedAt: CREATED_AT })
  await Promise.all(sharedWithIds.map(sharedWithId => db
    .insert(docFolderShare)
    .values({ id: `${id}-${sharedWithId}`, folderId: id, sharedWithId, createdAt: CREATED_AT })))
}

const addDocument = async (database: TestDatabase, id: string, expiresOn: string | null, folderId = 'family'): Promise<void> => {
  await useDatabase(database.event).insert(docDocument).values({
    id,
    folderId,
    title: `Document ${id}`,
    fields: [{ name: 'Number', value: '45 12 345678' }],
    expiresOn,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  })
}

const createSubscribedOwner = async (settings = NINE_AM_SETTINGS): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  await subscribeUser(database, OWNER_ID, createDevice(PHONE_ENDPOINT), settings)
  await addFolder(database, 'family', [FRIEND_ID])
  return database
}

test('getDocReminderMoment names two months, a month and a week ahead and the last day only', () => {
  assert.equal(getDocReminderMoment('2027-01-22', '2026-11-22'), 'expiresInTwoMonths')
  assert.equal(getDocReminderMoment('2027-01-22', '2026-12-22'), 'expiresInMonth')
  assert.equal(getDocReminderMoment('2027-01-22', '2027-01-15'), 'expiresInWeek')
  assert.equal(getDocReminderMoment('2027-01-22', '2027-01-22'), 'expiresToday')

  const otherDays = ['2026-11-21', '2026-11-23', '2026-12-21', '2026-12-23', '2027-01-14', '2027-01-16', '2027-01-21', '2027-01-23']
  assert.deepEqual(otherDays.map(today => getDocReminderMoment('2027-01-22', today)), otherDays.map(() => null))
})

test('getDocReminderMoment takes the last day of a shorter month', () => {
  assert.equal(getDocReminderMoment('2027-03-31', '2027-01-31'), 'expiresInTwoMonths')
  assert.equal(getDocReminderMoment('2027-03-31', '2027-02-28'), 'expiresInMonth')
  assert.equal(getDocReminderMoment('2027-04-30', '2027-02-28'), 'expiresInTwoMonths')
})

test('the first reminder of every date is within the days the service looks ahead', () => {
  const longestLead = Math.max(...listDates('2027-01-01', '2028-12-31')
    .map(expiresOn => getDaysBetweenPlainDates(addMonthsToPlainDate(expiresOn, -2), expiresOn)))

  assert.equal(longestLead, DOC_REMINDER_LOOKAHEAD_DAYS)
})

test('buildDocReminderMessage names one document with its folder and opens it', () => {
  assert.deepEqual(buildDocReminderMessage([expiring('Загранпаспорт', IN_A_MONTH)], TODAY, 'ru'), {
    title: 'Загранпаспорт, Маша',
    body: 'Срок истекает через месяц, 9 ноября',
    tag: PASSPORT_TAG,
    url: `/docs/masha/${PASSPORT_ID}`,
    isSilent: true,
  })
  assert.deepEqual(buildDocReminderMessage([expiring('Visa', IN_A_WEEK, { folderName: 'Mary' })], TODAY, 'en'), {
    title: 'Visa, Mary',
    body: 'Expires in a week, on October 16',
    tag: PASSPORT_TAG,
    url: `/docs/masha/${PASSPORT_ID}`,
    isSilent: true,
  })
})

test('buildDocReminderMessage words every moment in both languages', () => {
  const readBodies = (locale: 'en' | 'ru') => [IN_TWO_MONTHS, IN_A_MONTH, IN_A_WEEK, TODAY]
    .map(expiresOn => buildDocReminderMessage([expiring('Passport', expiresOn)], TODAY, locale)?.body)

  assert.deepEqual(readBodies('ru'), [
    'Срок истекает через 2 месяца, 9 декабря',
    'Срок истекает через месяц, 9 ноября',
    'Срок истекает через неделю, 16 октября',
    'Срок истекает сегодня, 9 октября',
  ])
  assert.deepEqual(readBodies('en'), [
    'Expires in 2 months, on December 9',
    'Expires in a month, on November 9',
    'Expires in a week, on October 16',
    'Expires today, October 9',
  ])
})

test('buildDocReminderMessage gives a document without a title a name', () => {
  assert.equal(buildDocReminderMessage([expiring('', TODAY)], TODAY, 'ru')?.title, 'Документ без названия, Маша')
  assert.equal(buildDocReminderMessage([expiring('', TODAY)], TODAY, 'en')?.title, 'Untitled document, Маша')
})

test('buildDocReminderMessage puts several documents into one message and opens what they share', () => {
  const visa = expiring('Виза', TODAY, { id: 'visa' })
  const passport = expiring('Загранпаспорт', IN_A_WEEK)
  const insurance = expiring('ОСАГО', IN_A_MONTH, { id: 'insurance', folderId: 'car', folderName: 'Машина' })

  assert.deepEqual(buildDocReminderMessage([visa, passport], TODAY, 'ru'), {
    title: 'Истекает срок 2 документов',
    body: 'Виза, Маша · сегодня, 9 октября\nЗагранпаспорт, Маша · через неделю, 16 октября',
    tag: 'visa',
    url: '/docs/masha',
    isSilent: true,
  })
  assert.equal(buildDocReminderMessage([visa, passport, insurance], TODAY, 'ru')?.url, '/docs')
})

test('buildDocReminderMessage lists four documents and counts the rest', () => {
  const documents = Array.from({ length: 6 }, (_, index) => expiring(`Document ${index + 1}`, TODAY, { id: `document-${index + 1}` }))

  const message = buildDocReminderMessage(documents, TODAY, 'en')

  assert.equal(message?.title, '6 documents expire soon')
  assert.deepEqual(message?.body.split('\n'), [
    'Document 1, Маша · today, October 9',
    'Document 2, Маша · today, October 9',
    'Document 3, Маша · today, October 9',
    'Document 4, Маша · today, October 9',
    'and 2 more',
  ])
})

test('buildDocReminderMessage leaves out documents that are not due and says nothing without due ones', () => {
  const later = expiring('Later', '2026-10-20', { id: 'later' })

  assert.equal(buildDocReminderMessage([later], TODAY, 'en'), null)
  assert.equal(buildDocReminderMessage([], TODAY, 'en'), null)
  assert.equal(buildDocReminderMessage([later, expiring('Passport', IN_A_MONTH)], TODAY, 'en')?.title, 'Passport, Маша')
})

test('sendDocReminders reminds everyone who sees the folder at their own digest time once a day', async () => {
  const database = await createSubscribedOwner()
  const db = useDatabase(database.event)
  await savePushDevice(toAuthSession(OWNER_ID), createDevice(LAPTOP_ENDPOINT), db, MOSCOW_NINE_AM)
  await subscribeUser(database, FRIEND_ID, createDevice(FRIEND_ENDPOINT, { timeZone: 'Asia/Yerevan', locale: 'ru' }))
  await addDocument(database, PASSPORT_ID, IN_A_MONTH)
  const sender = createFakeSender()

  assert.deepEqual(await sendDocReminders(db, new Date('2026-10-09T05:00:00Z'), sender.send), { userCount: 1, deliveredCount: 1, goneCount: 0 })
  assert.deepEqual(sender.getSent(), [{
    endpoint: FRIEND_ENDPOINT,
    message: {
      title: `Document ${PASSPORT_ID}, Folder family`,
      body: 'Срок истекает через месяц, 9 ноября',
      tag: PASSPORT_TAG,
      url: `/docs/family/${PASSPORT_ID}`,
      isSilent: true,
    },
    options: { ttlSeconds: 3 * 24 * 60 * 60, urgency: 'normal', topic: PASSPORT_TAG },
  }])

  assert.deepEqual(await sendDocReminders(db, MOSCOW_NINE_AM, sender.send), { userCount: 1, deliveredCount: 2, goneCount: 0 })
  assert.deepEqual(sender.getSent().slice(1).map(({ endpoint }) => endpoint).sort(), [LAPTOP_ENDPOINT, PHONE_ENDPOINT])

  assert.deepEqual(await sendDocReminders(db, new Date('2026-10-09T06:15:00Z'), sender.send), { userCount: 0, deliveredCount: 0, goneCount: 0 })
})

test('sendDocReminders keeps documents of a private folder to their owner', async () => {
  const database = await createSubscribedOwner()
  await subscribeUser(database, FRIEND_ID, createDevice(FRIEND_ENDPOINT))
  await addFolder(database, 'private')
  await addDocument(database, 'secret', TODAY, 'private')
  const sender = createFakeSender()

  await sendDocReminders(useDatabase(database.event), MOSCOW_NINE_AM, sender.send)

  assert.deepEqual(sender.getSent().map(({ endpoint }) => endpoint), [PHONE_ENDPOINT])
})

test('sendDocReminders says nothing on other days, after the last day and about documents without a date', async () => {
  const database = await createSubscribedOwner()
  await addDocument(database, 'expired', '2026-10-08')
  await addDocument(database, 'tomorrow', '2026-10-10')
  await addDocument(database, 'almost-a-month', '2026-11-08')
  await addDocument(database, 'more-than-two-months', '2026-12-10')
  await addDocument(database, 'endless', null)
  const sender = createFakeSender()

  assert.deepEqual(await sendDocReminders(useDatabase(database.event), MOSCOW_NINE_AM, sender.send), { userCount: 1, deliveredCount: 0, goneCount: 0 })
  assert.deepEqual(sender.getSent(), [])
})

test('sendDocReminders reminds four times over the life of a document and stops when it is renewed or deleted', async () => {
  const database = await createSubscribedOwner()
  const db = useDatabase(database.event)
  await addDocument(database, 'kept', '2027-01-22')
  await addDocument(database, 'renewed', '2027-01-22')
  await addDocument(database, 'deleted', '2027-01-22')
  const sender = createFakeSender()

  const remindedDocuments = await listDates('2026-11-01', '2027-02-10').reduce<Promise<string[]>>(async (previousReminders, date) => {
    const reminders = await previousReminders
    const sentCount = sender.getSent().length
    if (date === '2026-12-01') {
      database.sqlite.prepare('UPDATE doc_document SET expires_on = ? WHERE id = ?').run('2037-01-22', 'renewed')
    }
    if (date === '2027-01-01') {
      database.sqlite.prepare('DELETE FROM doc_document WHERE id = ?').run('deleted')
    }
    await sendDocReminders(db, moscowNineAmOn(date), sender.send)
    return [...reminders, ...sender.getSent().slice(sentCount).map(({ message }) => `${date} ${message.title}`)]
  }, Promise.resolve([]))

  assert.deepEqual(remindedDocuments, [
    '2026-11-22 3 documents expire soon',
    '2026-12-22 2 documents expire soon',
    '2027-01-15 Document kept, Folder family',
    '2027-01-22 Document kept, Folder family',
  ])
})

test('sendDocReminders comes on days without a task digest and next to it on the others', async () => {
  const database = await createSubscribedOwner({ ...NINE_AM_SETTINGS, weekdays: [6] })
  const db = useDatabase(database.event)
  await addDocument(database, 'friday', TODAY)
  await addDocument(database, 'saturday', '2026-10-10')
  await db.insert(todo).values({ id: 'task', userId: OWNER_ID, content: 'Task', isCompleted: false, plannedDate: '2026-10-10T00:00', createdAt: CREATED_AT, updatedAt: CREATED_AT })
  const sender = createFakeSender()
  const runMorning = async (now: Date): Promise<void> => {
    await sendTodoDigests(db, now, sender.send)
    await sendDocReminders(db, now, sender.send)
  }

  await runMorning(MOSCOW_NINE_AM)
  assert.deepEqual(sender.getSent().map(({ message }) => message.title), ['Document friday, Folder family'])

  await runMorning(moscowNineAmOn('2026-10-10'))
  assert.deepEqual(sender.getSent().slice(1).map(({ message }) => message.title), ['1 task for today', 'Document saturday, Folder family'])
})

test('sendDocReminders sends one reminder when two runs overlap', async () => {
  const database = await createSubscribedOwner()
  const db = useDatabase(database.event)
  await addDocument(database, 'passport', TODAY)
  const sender = createFakeSender()

  const results = await Promise.all([
    sendDocReminders(db, MOSCOW_NINE_AM, sender.send),
    sendDocReminders(db, MOSCOW_NINE_AM, sender.send),
  ])

  assert.deepEqual(results.map(result => result.userCount).sort(), [0, 1])
  assert.equal(sender.getSent().length, 1)
})
