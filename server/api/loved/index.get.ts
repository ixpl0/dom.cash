import { requireAuth } from '~~/server/utils/session'
import { listLovedItems, listLovedShares } from '~~/server/services/loved'
import type { LovedData } from '~~/shared/types/loved'

export default defineEventHandler(async (event): Promise<LovedData> => {
  const currentUser = await requireAuth(event)
  const [items, sharedWith] = await Promise.all([
    listLovedItems(currentUser.id, event),
    listLovedShares(currentUser.id, event),
  ])
  return { items, sharedWith }
})
