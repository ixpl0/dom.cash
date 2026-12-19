import { requireAuth } from '~~/server/utils/session'
import { requireRouterParam } from '~~/server/utils/route-params'
import { deleteLovedItem } from '~~/server/services/loved'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

export default defineEventHandler(async (event) => {
  const currentUser = await requireAuth(event)
  const itemId = requireRouterParam(event, 'id', ERROR_KEYS.LOVED_ITEM_ID_REQUIRED)
  await deleteLovedItem(currentUser, itemId, event)
  return { success: true }
})
