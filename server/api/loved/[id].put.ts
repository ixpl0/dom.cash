import { requireAuth } from '~~/server/utils/session'
import { requireRouterParam } from '~~/server/utils/route-params'
import { parseBody } from '~~/server/utils/validation'
import { updateLovedItem } from '~~/server/services/loved'
import { updateLovedItemSchema } from '~~/shared/schemas/loved'
import type { LovedItem } from '~~/shared/types/loved'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

export default defineEventHandler(async (event): Promise<LovedItem> => {
  const currentUser = await requireAuth(event)
  const itemId = requireRouterParam(event, 'id', ERROR_KEYS.LOVED_ITEM_ID_REQUIRED)
  const payload = await parseBody(event, updateLovedItemSchema)
  return updateLovedItem(currentUser, itemId, payload, event)
})
