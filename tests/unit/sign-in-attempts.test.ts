import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isError } from 'h3'
import en from '../../i18n/locales/en'
import ru from '../../i18n/locales/ru'
import { claimSignInAttempt, clearFailedSignIns, SIGN_IN_PAUSE_MINUTES } from '../../server/services/auth/sign-in-attempts'
import { replaceUserPassword } from '../../server/services/auth/users'
import { createUserInDb } from '../../server/utils/auth'
import { ERROR_KEYS } from '../../shared/utils/shared/error-keys'
import { createTestDatabase, type TestDatabase } from './helpers/test-database'

const START = new Date('2026-12-22T12:00:00Z')

interface Account {
  id: string
  database: TestDatabase
  attemptAt: (minute: number) => Promise<void>
  failAt: (...minutes: number[]) => Promise<void>
}

const createAccount = async (username: string, database: TestDatabase = createTestDatabase()): Promise<Account> => {
  const { id } = await createUserInDb(database.event, { username, passwordHash: 'hash' })
  const attemptAt = (minute: number): Promise<void> =>
    claimSignInAttempt(id, new Date(START.getTime() + minute * 60 * 1000), database.event)

  return {
    id,
    database,
    attemptAt,
    failAt: (...minutes) => minutes.reduce((previous, minute) => previous.then(() => attemptAt(minute)), Promise.resolve()),
  }
}

const assertPaused = async (attempt: Promise<void>): Promise<void> => {
  await assert.rejects(attempt, (error: unknown) => {
    assert.ok(isError(error))
    assert.equal(error.statusCode, 429)
    assert.equal(error.message, ERROR_KEYS.SIGN_IN_PAUSED)
    return true
  })
}

test('sign-in pauses for 15 minutes after five failures in a row', async () => {
  const { attemptAt, failAt } = await createAccount('anna@example.com')
  await failAt(0, 1, 2, 3, 4)

  await assertPaused(attemptAt(5))
  await assertPaused(attemptAt(18))
  await attemptAt(19)
})

test('a new series of five attempts starts after the pause', async () => {
  const { attemptAt, failAt } = await createAccount('anna@example.com')
  await failAt(0, 0, 0, 0, 0)
  await failAt(15, 16, 17, 18, 19)

  await assertPaused(attemptAt(20))
})

test('failures older than 15 minutes do not count', async () => {
  const { attemptAt, failAt } = await createAccount('anna@example.com')
  await failAt(0, 0, 0, 0)
  await failAt(15, 15, 15, 15, 15)

  await assertPaused(attemptAt(15))
})

test('a successful sign-in clears the failures', async () => {
  const { id, database, attemptAt, failAt } = await createAccount('anna@example.com')
  await failAt(0, 0, 0, 0, 0)
  await clearFailedSignIns(id, database.event)
  await failAt(1, 1, 1, 1, 1)

  await assertPaused(attemptAt(1))
})

test('a password reset ends the pause', async () => {
  const { id, database, attemptAt, failAt } = await createAccount('anna@example.com')
  await failAt(0, 0, 0, 0, 0)
  await assertPaused(attemptAt(1))

  await replaceUserPassword(id, 'new-hash', database.event)

  await attemptAt(1)
})

test('parallel attempts do not get past the limit', async () => {
  const { attemptAt } = await createAccount('anna@example.com')

  const results = await Promise.allSettled(Array.from({ length: 20 }, () => attemptAt(0)))

  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 5)
})

test('the pause of one account does not touch another one', async () => {
  const anna = await createAccount('anna@example.com')
  const boris = await createAccount('boris@example.com', anna.database)
  await anna.failAt(0, 0, 0, 0, 0)

  await assertPaused(anna.attemptAt(1))
  await boris.attemptAt(1)
})

test('the message about the pause names its length', () => {
  const messages = [en, ru].map(({ serverErrors }) => serverErrors.sign_in_paused)

  assert.deepEqual(messages.map(message => message.includes(`${SIGN_IN_PAUSE_MINUTES} `)), [true, true])
})
