import { requireAuth } from '~~/server/utils/session'
import { listTrash } from '~~/server/services/trash/trash'
import type { TrashData } from '~~/shared/types/trash'

export default defineEventHandler(async (event): Promise<TrashData> => {
  const currentUser = await requireAuth(event)
  return { items: await listTrash(currentUser.id, event) }
})
