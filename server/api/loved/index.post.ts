import { requireAuth } from '~~/server/utils/session'
import { parseBody } from '~~/server/utils/validation'
import { createLovedItem } from '~~/server/services/loved'
import { createLovedItemSchema } from '~~/shared/schemas/loved'
import type { LovedItem } from '~~/shared/types/loved'

export default defineEventHandler(async (event): Promise<LovedItem> => {
  const currentUser = await requireAuth(event)
  const payload = await parseBody(event, createLovedItemSchema)
  return createLovedItem(currentUser, payload, event)
})
