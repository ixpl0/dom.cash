import { z } from 'zod'
import type { TrashItemOrigin } from '~~/shared/types/trash'
import { TRASH_KEEP_DAYS } from '~~/shared/schemas/trash'
import { getPlainDate } from '~~/shared/utils/shared/dates'

const DELETED_ID_MAX_LENGTH = 100

export const RESTORE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true }

export const createDeletedIdSchema = (listToolName: string) =>
  z.string().trim().min(1).max(DELETED_ID_MAX_LENGTH).describe(`The id from ${listToolName}, or the one the deleted thing had before`)

export const describeTrash = (restoreToolName: string): string =>
  `It goes to the trash, where ${restoreToolName} finds it for ${TRASH_KEEP_DAYS} days; then it is erased`

export const ERASE_ON_SITE_TEXT = 'Nothing here erases a deleted thing at once: the user does it on the trash page of dom.cash.'

export const toDeletionLine = ({ deletedAt, isDeletedByViewer, deletedByUsername, isOwner, ownerUsername }: TrashItemOrigin) => ({
  deletedOn: getPlainDate(deletedAt),
  ...(isDeletedByViewer || deletedByUsername === null ? {} : { deletedBy: deletedByUsername }),
  ...(isOwner ? {} : { owner: ownerUsername }),
})
