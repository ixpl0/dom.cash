import { requireAuth } from '~~/server/utils/session'
import { validateInput } from '~~/server/utils/validation'
import { eraseFromTrash } from '~~/server/services/trash/trash'
import { trashItemReferenceSchema } from '~~/shared/schemas/trash'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

export default defineEventHandler(async (event) => {
  const currentUser = await requireAuth(event)
  const reference = validateInput(getRouterParams(event), trashItemReferenceSchema, ERROR_KEYS.TRASH_ITEM_NOT_FOUND)
  await eraseFromTrash(currentUser, reference, event)
  return { success: true }
})
