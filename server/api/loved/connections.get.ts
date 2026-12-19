import { requireAuth } from '~~/server/utils/session'
import { listConnections } from '~~/server/services/connections'
import type { LovedParticipant } from '~~/shared/types/loved'

export default defineEventHandler(async (event): Promise<LovedParticipant[]> => {
  const currentUser = await requireAuth(event)
  return listConnections(currentUser.id, event)
})
