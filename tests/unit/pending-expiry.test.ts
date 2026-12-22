import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { useDatabase } from '../../server/db'
import { docDocument, docFolder } from '../../server/db/schema'
import { fillPendingExpiryDates } from '../../server/services/docs/pending-expiry'
import { errorResponse, messageResponse, readMessageRequest, recognizedReply, setApiKey, useFakeApi } from './helpers/anthropic'
import { createDatabaseWithUsers, OWNER_ID } from './helpers/push'
import type { TestDatabase } from './helpers/test-database'

const SAVED_AT = new Date('2026-10-01T00:00:00Z')

const createPendingDocuments = async (ids: readonly string[]): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  const db = useDatabase(database.event)
  await db.insert(docFolder).values({ id: 'family', userId: OWNER_ID, name: 'Family', createdAt: SAVED_AT, updatedAt: SAVED_AT })
  await db.insert(docDocument).values(ids.map(id => ({
    id,
    folderId: 'family',
    title: 'Driving licence',
    fields: [{ name: 'Number', value: '99 99 123456' }, { name: '4b', value: '22.01.2027' }],
    isExpiryPending: true,
    createdAt: SAVED_AT,
    updatedAt: SAVED_AT,
  })))
  return database
}

const readDocument = (database: TestDatabase, id: string) =>
  ({ ...database.sqlite.prepare('SELECT expires_on AS expiresOn, is_expiry_pending AS isPending FROM doc_document WHERE id = ?').get(id) })

const countPending = (database: TestDatabase): number =>
  Number(database.sqlite.prepare('SELECT count(*) AS total FROM doc_document WHERE is_expiry_pending = 1').get()?.total)

const hideErrorLog = (context: TestContext): void => {
  context.mock.method(console, 'error', () => {})
}

test('fillPendingExpiryDates asks Claude about the saved text and stores the date', async (context) => {
  const database = await createPendingDocuments(['licence'])
  const api = useFakeApi(context, recognizedReply({ expiresOn: '2027-01-22' }))

  assert.deepEqual(await fillPendingExpiryDates(useDatabase(database.event)), { checkedCount: 1, foundCount: 1 })

  assert.deepEqual(readDocument(database, 'licence'), { expiresOn: '2027-01-22', isPending: 0 })
  assert.equal(database.sqlite.prepare('SELECT updated_at AS updatedAt FROM doc_document').get()?.updatedAt, SAVED_AT.getTime())
  assert.deepEqual(api.getRequests().map(({ method, path }) => `${method} ${path}`), ['POST /v1/messages'])

  const body = readMessageRequest(api).json
  assert.equal(body?.model, 'claude-haiku-5-5')
  const outputConfig = body?.output_config as { effort: string, format: { schema: { properties: Record<string, unknown> } } }
  assert.equal(outputConfig.effort, 'low')
  assert.deepEqual(Object.keys(outputConfig.format.schema.properties), ['expiresOn'])
  assert.deepEqual(body?.messages, [{
    role: 'user',
    content: [{ type: 'text', text: 'Document: Driving licence\nFields:\n1. Number: 99 99 123456\n2. 4b: 22.01.2027' }],
  }])
})

test('fillPendingExpiryDates does not ask again about a document without a date', async (context) => {
  const database = await createPendingDocuments(['passport'])
  const api = useFakeApi(context, recognizedReply({ expiresOn: null }))
  const db = useDatabase(database.event)

  assert.deepEqual(await fillPendingExpiryDates(db), { checkedCount: 1, foundCount: 0 })
  assert.deepEqual(await fillPendingExpiryDates(db), { checkedCount: 0, foundCount: 0 })

  assert.deepEqual(readDocument(database, 'passport'), { expiresOn: null, isPending: 0 })
  assert.equal(api.getRequests().length, 1)
})

test('fillPendingExpiryDates checks three documents in one run and goes on in the next', async (context) => {
  const database = await createPendingDocuments(['first', 'second', 'third', 'fourth'])
  useFakeApi(context, recognizedReply({ expiresOn: '2027-01-22' }))
  const db = useDatabase(database.event)

  assert.deepEqual(await fillPendingExpiryDates(db), { checkedCount: 3, foundCount: 3 })
  assert.equal(countPending(database), 1)
  assert.deepEqual(await fillPendingExpiryDates(db), { checkedCount: 1, foundCount: 1 })
  assert.equal(countPending(database), 0)
})

test('fillPendingExpiryDates tries again after an API error', async (context) => {
  hideErrorLog(context)
  const database = await createPendingDocuments(['licence'])
  useFakeApi(context, () => errorResponse('overloaded_error', 529))

  assert.deepEqual(await fillPendingExpiryDates(useDatabase(database.event)), { checkedCount: 0, foundCount: 0 })
  assert.deepEqual(readDocument(database, 'licence'), { expiresOn: null, isPending: 1 })
})

test('fillPendingExpiryDates gives up on a document that Claude refuses to read', async (context) => {
  hideErrorLog(context)
  const database = await createPendingDocuments(['licence'])
  useFakeApi(context, () => messageResponse([], 'refusal'))

  assert.deepEqual(await fillPendingExpiryDates(useDatabase(database.event)), { checkedCount: 1, foundCount: 0 })
  assert.deepEqual(readDocument(database, 'licence'), { expiresOn: null, isPending: 0 })
})

test('fillPendingExpiryDates does not overwrite a date the user has set in the meantime', async (context) => {
  const database = await createPendingDocuments(['licence'])
  const reply = recognizedReply({ expiresOn: '2027-01-22' })
  useFakeApi(context, () => {
    database.sqlite.prepare('UPDATE doc_document SET expires_on = ?, is_expiry_pending = 0').run('2037-01-22')
    return reply()
  })

  await fillPendingExpiryDates(useDatabase(database.event))

  assert.deepEqual(readDocument(database, 'licence'), { expiresOn: '2037-01-22', isPending: 0 })
})

test('fillPendingExpiryDates waits while recognition is not configured', async (context) => {
  const database = await createPendingDocuments(['licence'])
  const api = useFakeApi(context, recognizedReply({ expiresOn: '2027-01-22' }))
  setApiKey(context, '')

  assert.deepEqual(await fillPendingExpiryDates(useDatabase(database.event)), { checkedCount: 0, foundCount: 0 })
  assert.equal(countPending(database), 1)
  assert.deepEqual(api.getRequests(), [])
})
