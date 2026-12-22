import { and, desc, eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { useDatabase } from '~~/server/db'
import { lovedItem, user } from '~~/server/db/schema'
import { canAccessLovedItem, listLovedItemParticipantIds, notifyLovedItemParticipants } from '~~/server/services/loved'
import { assertTrashItemOwner, createNotInTrashError, deletingUser, hasDeletionDate, isInTrash, NOT_DELETED, toTrashItemOrigin } from '~~/server/services/trash/common'
import type { User } from '~~/shared/types'
import type { DeletedLovedItem } from '~~/shared/types/trash'

export const listDeletedLovedItems = async (viewerId: string, event: H3Event): Promise<DeletedLovedItem[]> => {
  const db = useDatabase(event)
  const itemRows = await db
    .select({
      id: lovedItem.id,
      title: lovedItem.title,
      ownerId: lovedItem.userId,
      ownerUsername: user.username,
      deletedAt: lovedItem.deletedAt,
      deletedById: lovedItem.deletedById,
      deletedByUsername: deletingUser.username,
    })
    .from(lovedItem)
    .innerJoin(user, eq(lovedItem.userId, user.id))
    .leftJoin(deletingUser, eq(lovedItem.deletedById, deletingUser.id))
    .where(and(isInTrash(lovedItem.deletedAt), canAccessLovedItem(db, viewerId)))
    .orderBy(desc(lovedItem.deletedAt), lovedItem.id)

  return itemRows.filter(hasDeletionDate).map(itemRow => ({
    ...toTrashItemOrigin(itemRow, viewerId),
    kind: 'loved',
    title: itemRow.title,
  }))
}

export const restoreLovedItem = async (actor: User, itemId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const [itemRow] = await db
    .update(lovedItem)
    .set(NOT_DELETED)
    .where(and(eq(lovedItem.id, itemId), isInTrash(lovedItem.deletedAt), canAccessLovedItem(db, actor.id)))
    .returning()

  if (!itemRow) {
    throw createNotInTrashError()
  }

  await notifyLovedItemParticipants(event, actor, itemRow, await listLovedItemParticipantIds(itemRow, event), 'loved_restored')
}

export const eraseLovedItem = async (actor: User, itemId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const [itemRow] = await db
    .select({ ownerId: lovedItem.userId })
    .from(lovedItem)
    .where(and(eq(lovedItem.id, itemId), isInTrash(lovedItem.deletedAt), canAccessLovedItem(db, actor.id)))
    .limit(1)

  if (!itemRow) {
    throw createNotInTrashError()
  }

  assertTrashItemOwner(itemRow.ownerId, actor.id)

  await db.delete(lovedItem).where(and(eq(lovedItem.id, itemId), isInTrash(lovedItem.deletedAt)))
}
