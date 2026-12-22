import { eq } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { z } from 'zod'
import { useDatabase, type Database } from '~~/server/db'
import { todoDigestSettings, type TodoDigestSettingsRow } from '~~/server/db/schema'
import { getPushSender, type PushDeliveryResult } from '~~/server/services/push'
import { requireAuth } from '~~/server/utils/session'
import { isTestMode } from '~~/server/utils/test-mode'
import { parseBody } from '~~/server/utils/validation'
import type { PushSender } from '~~/server/utils/web-push'

type DeliverPush = (
  settings: TodoDigestSettingsRow,
  today: string,
  database: Database,
  send: PushSender,
) => Promise<PushDeliveryResult>

const bodySchema = z.object({
  today: z.iso.date(),
})

export const deliverTestPush = async (event: H3Event, deliver: DeliverPush): Promise<Pick<PushDeliveryResult, 'deliveredCount'>> => {
  const send = isTestMode() ? getPushSender(new Date()) : null

  if (!send) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Not found',
    })
  }

  const currentUser = await requireAuth(event)
  const { today } = await parseBody(event, bodySchema)
  const database = useDatabase(event)
  const [settings] = await database
    .select()
    .from(todoDigestSettings)
    .where(eq(todoDigestSettings.userId, currentUser.id))
    .limit(1)

  if (!settings) {
    throw createError({
      statusCode: 404,
      statusMessage: 'No digest settings',
    })
  }

  const { deliveredCount } = await deliver(settings, today, database, send)

  return { deliveredCount }
}
