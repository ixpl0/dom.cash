import { gte, isNull, or, type SQL } from 'drizzle-orm'
import { alias, type SQLiteColumn } from 'drizzle-orm/sqlite-core'
import { createError, type H3Error } from 'h3'
import { user } from '~~/server/db/schema'
import { TRASH_KEEP_DAYS } from '~~/shared/schemas/trash'
import type { TrashItemOrigin } from '~~/shared/types/trash'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

interface DeletedRow {
  id: string
  ownerId: string
  ownerUsername: string
  deletedAt: Date
  deletedById: string | null
  deletedByUsername: string | null
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

export const NOT_DELETED = { deletedAt: null, deletedById: null }

export const PERMANENTLY_DELETED = { deletedAt: new Date(0) }

export const deletingUser = alias(user, 'deleting_user')

export const createDeletion = (actorId: string): { deletedAt: Date, deletedById: string } => ({
  deletedAt: new Date(),
  deletedById: actorId,
})

export const getTrashStart = (now: Date): Date => new Date(now.getTime() - TRASH_KEEP_DAYS * MS_PER_DAY)

export const isInTrash = (deletedAt: SQLiteColumn): SQL => gte(deletedAt, getTrashStart(new Date()))

export const isKept = (deletedAt: SQLiteColumn): SQL | undefined => or(isNull(deletedAt), isInTrash(deletedAt))

export const hasDeletionDate = <T extends { deletedAt: Date | null }>(row: T): row is T & { deletedAt: Date } =>
  row.deletedAt !== null

export const toTrashItemOrigin = (
  { id, ownerId, ownerUsername, deletedAt, deletedById, deletedByUsername }: DeletedRow,
  viewerId: string,
): TrashItemOrigin => ({
  id,
  isOwner: ownerId === viewerId,
  ownerUsername,
  deletedAt: deletedAt.toISOString(),
  isDeletedByViewer: deletedById === viewerId,
  deletedByUsername,
})

export const createNotInTrashError = (): H3Error => createError({
  statusCode: 404,
  message: ERROR_KEYS.TRASH_ITEM_NOT_FOUND,
})

export const assertTrashItemOwner = (ownerId: string, viewerId: string): void => {
  if (ownerId !== viewerId) {
    throw createError({
      statusCode: 403,
      message: ERROR_KEYS.TRASH_OWNER_ONLY,
    })
  }
}
