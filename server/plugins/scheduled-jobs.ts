import { createDatabase } from '~~/server/db'
import { sendDocReminders } from '~~/server/services/doc-reminders'
import { fillPendingExpiryDates } from '~~/server/services/docs/pending-expiry'
import { getPushSender } from '~~/server/services/push'
import { sendTodoDigests } from '~~/server/services/todo-digest'
import { eraseExpiredTrash } from '~~/server/services/trash/erasure'
import type { CloudflareEnv } from '~~/server/types/cloudflare'
import { secureLog } from '~~/server/utils/secure-logger'

const hasDatabaseBinding = (env: unknown): env is CloudflareEnv =>
  typeof env === 'object' && env !== null && 'DB' in env

const runJob = async (name: string, run: () => Promise<object>): Promise<void> => {
  try {
    const result = await run()

    if (Object.values(result).some(Boolean)) {
      secureLog.info(`Scheduled job finished: ${name}`, result)
    }
  }
  catch (error) {
    secureLog.error(`Scheduled job failed: ${name}`, error)
  }
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', async ({ env }) => {
    if (!hasDatabaseBinding(env)) {
      return
    }

    const now = new Date()
    const database = createDatabase(env.DB)
    const send = getPushSender(now)

    if (send) {
      await runJob('todo digests', () => sendTodoDigests(database, now, send))
      await runJob('document reminders', () => sendDocReminders(database, now, send))
    }

    await runJob('expiry dates of saved documents', () => fillPendingExpiryDates(database))
    await runJob('old trash', () => eraseExpiredTrash(database, env.DOCS_BUCKET, now))
  })
})
