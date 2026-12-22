import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { BASE_URL } from '../constants'
import { createUniqueId } from './users'

export interface RecordedPushMessage {
  title: string
  body: string
  tag: string
  url: string
  isSilent: boolean
}

interface RecordedPush {
  endpoint: string
  message: RecordedPushMessage
}

const USER_AGENT_PUBLIC_KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
const USER_AGENT_AUTH_SECRET = 'BTBZMqHH6r4Tts7J_aSIgg'

export const createPushEndpoint = (): string => `https://fcm.googleapis.com/fcm/send/e2e-${createUniqueId()}`

export const stubPushService = async (context: BrowserContext, endpoint: string, permission: NotificationPermission = 'granted'): Promise<void> => {
  await context.addInitScript(({ endpoint, permission, p256dh, auth }) => {
    const storageKey = 'e2e-push-subscription-key'

    const createSubscription = (applicationServerKey: string) => ({
      endpoint,
      options: {
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(atob(applicationServerKey), character => character.charCodeAt(0)).buffer,
      },
      toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh, auth } }),
      unsubscribe: async () => {
        localStorage.removeItem(storageKey)
        return true
      },
    })

    const toBase64 = (key: BufferSource): string => {
      const bytes = key instanceof ArrayBuffer ? new Uint8Array(key) : new Uint8Array(key.buffer, key.byteOffset, key.byteLength)
      return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    }

    const readPermission = (): NotificationPermission => {
      const changedPermission = document.documentElement.dataset.e2ePushPermission
      return changedPermission === 'granted' || changedPermission === 'denied' ? changedPermission : permission
    }

    Object.defineProperty(Notification, 'permission', { configurable: true, get: readPermission })
    Notification.requestPermission = async () => readPermission()

    PushManager.prototype.getSubscription = async function () {
      const storedKey = localStorage.getItem(storageKey)
      return (storedKey ? createSubscription(storedKey) : null) as PushSubscription | null
    }

    PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) {
      const key = options?.applicationServerKey
      if (!key || typeof key === 'string') {
        throw new Error('The stub expects a binary application server key')
      }
      localStorage.setItem(storageKey, toBase64(key))
      return createSubscription(toBase64(key)) as unknown as PushSubscription
    }
  }, { endpoint, permission, p256dh: USER_AGENT_PUBLIC_KEY, auth: USER_AGENT_AUTH_SECRET })
}

export const allowNotificationsInSettings = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    document.documentElement.dataset.e2ePushPermission = 'granted'
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

export const readRecordedPushes = async (request: APIRequestContext, endpoint: string): Promise<RecordedPushMessage[]> => {
  const response = await request.get(`${BASE_URL}/api/test/push-messages`, { params: { endpoint } })

  if (!response.ok()) {
    throw new Error(`Reading push messages failed with status ${response.status()}: ${await response.text()}`)
  }

  const pushes: RecordedPush[] = await response.json()
  return pushes.map(({ message }) => message)
}

const sendPushNow = async (request: APIRequestContext, route: string, today: string): Promise<number> => {
  const response = await request.post(`${BASE_URL}/api/test/${route}`, { data: { today } })

  if (!response.ok()) {
    throw new Error(`Sending ${route} failed with status ${response.status()}: ${await response.text()}`)
  }

  const { deliveredCount }: { deliveredCount: number } = await response.json()
  return deliveredCount
}

export const sendTodoDigestNow = (request: APIRequestContext, today: string): Promise<number> =>
  sendPushNow(request, 'todo-digest', today)

export const sendDocRemindersNow = (request: APIRequestContext, today: string): Promise<number> =>
  sendPushNow(request, 'doc-reminders', today)

export const recordClosedNotifications = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript(() => {
    ServiceWorkerRegistration.prototype.getNotifications = async function (options?: GetNotificationOptions) {
      const close = (): void => {
        document.documentElement.dataset.e2eClosedNotification = options?.tag
      }
      return [{ close }] as unknown as Notification[]
    }
  })
}

export const openTodoNotifications = async (page: Page): Promise<void> => {
  await page.getByTestId('todo-notifications-button').click()
  await page.getByTestId('todo-notifications-modal').waitFor()
}
