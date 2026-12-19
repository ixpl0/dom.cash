import { requireAuth } from '~~/server/utils/session'
import { parseBody } from '~~/server/utils/validation'
import { updateLovedShares } from '~~/server/services/loved'
import { updateLovedSharesSchema } from '~~/shared/schemas/loved'
import type { LovedSharesData } from '~~/shared/types/loved'

export default defineEventHandler(async (event): Promise<LovedSharesData> => {
  const currentUser = await requireAuth(event)
  const { sharedWithUserIds } = await parseBody(event, updateLovedSharesSchema)
  return { sharedWith: await updateLovedShares(currentUser, sharedWithUserIds, event) }
})
