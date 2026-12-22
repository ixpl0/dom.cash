import { useDatabase } from '../../../server/db'
import { session, user } from '../../../server/db/schema'
import { savePushDevice, updateTodoDigestSettings } from '../../../server/services/push'
import type { AuthSession } from '../../../server/utils/session'
import type { PushOptions, PushResult, PushSender, PushTarget } from '../../../server/utils/web-push'
import { DEFAULT_TODO_DIGEST_SETTINGS } from '../../../shared/schemas/push'
import type { PushDevice, PushMessage } from '../../../shared/types/push'
import { createTestDatabase, type TestDatabase } from './test-database'

interface SentPush {
  endpoint: string
  message: PushMessage
  options: PushOptions
}

interface FakeSender {
  send: PushSender
  getSent: () => SentPush[]
}

export const OWNER_ID = 'owner'
export const FRIEND_ID = 'friend'
export const MOSCOW_NINE_AM = new Date('2026-10-09T06:00:00Z')
export const PHONE_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/phone'
export const LAPTOP_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/laptop'
export const FRIEND_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/friend'

export const NINE_AM_SETTINGS = { ...DEFAULT_TODO_DIGEST_SETTINGS, digestTime: 9 * 60 }

export const toAuthSession = (userId: string, sessionId = `session-${userId}`): AuthSession => ({
  sessionId,
  user: { id: userId, username: `${userId}@example.com`, mainCurrency: 'USD', isAdmin: false },
})

export const createDevice = (endpoint: string, overrides: Partial<PushDevice> = {}): PushDevice => ({
  endpoint,
  keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
  timeZone: 'Europe/Moscow',
  locale: 'en',
  ...overrides,
})

const createSessionRow = (userId: string, id = `session-${userId}`) => ({
  id,
  userId,
  tokenHash: `hash-${id}`,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  expiresAt: new Date('2026-12-30T00:00:00Z'),
})

export const createDatabaseWithUsers = async (): Promise<TestDatabase> => {
  const database = createTestDatabase()
  const db = useDatabase(database.event)
  await db.insert(user).values([OWNER_ID, FRIEND_ID].map(id => ({
    id,
    username: `${id}@example.com`,
    passwordHash: 'hash',
    mainCurrency: 'USD',
    createdAt: new Date('2026-10-01T00:00:00Z'),
  })))
  await db.insert(session).values([createSessionRow(OWNER_ID), createSessionRow(FRIEND_ID)])
  return database
}

export const createFakeSender = (resultFor: (target: PushTarget) => PushResult = () => ({ status: 201, isDelivered: true, isGone: false })): FakeSender => {
  let sent: SentPush[] = []
  return {
    send: async (target, message, options) => {
      sent = [...sent, { endpoint: target.endpoint, message: message as PushMessage, options }]
      return resultFor(target)
    },
    getSent: () => sent,
  }
}

export const subscribeUser = async (
  database: TestDatabase,
  userId: string,
  device: PushDevice,
  settings = NINE_AM_SETTINGS,
): Promise<void> => {
  const db = useDatabase(database.event)
  await savePushDevice(toAuthSession(userId), device, db, MOSCOW_NINE_AM)
  await updateTodoDigestSettings(userId, settings, db)
}

export const readEndpoints = (database: TestDatabase): string[] =>
  database.sqlite.prepare('SELECT endpoint FROM push_subscription ORDER BY endpoint').all().map(row => String(row.endpoint))
