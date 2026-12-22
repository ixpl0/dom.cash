import { requireAuth } from '~~/server/utils/session'
import { parseBody } from '~~/server/utils/validation'
import { restoreFromTrash } from '~~/server/services/trash/trash'
import { trashItemReferenceSchema } from '~~/shared/schemas/trash'

export default defineEventHandler(async (event) => {
  const currentUser = await requireAuth(event)
  const reference = await parseBody(event, trashItemReferenceSchema)
  await restoreFromTrash(currentUser, reference, event)
  return { success: true }
})
