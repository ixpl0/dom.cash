import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { useDatabase, type Database } from '~~/server/db'
import { lovedItem, lovedItemShare, lovedShare, user, type LovedItemRow } from '~~/server/db/schema'
import { resolveConnections, resolveSharedUsers } from '~~/server/services/connections'
import { sendNotification, type NotificationType } from '~~/server/services/notifications'
import { createDeletion, NOT_DELETED } from '~~/server/services/trash/common'
import { chunkArray, getRowsPerInsertStatement } from '~~/server/utils/d1-limits'
import type { User } from '~~/shared/types'
import type { CreateLovedItemPayload, LovedItem, LovedParticipant, UpdateLovedItemPayload } from '~~/shared/types/loved'
import { normalizeLovedTags } from '~~/shared/utils/loved'
import { ERROR_KEYS, type ErrorKey } from '~~/shared/utils/shared/error-keys'

interface LovedItemAccess {
  itemRow: LovedItemRow
  ownerUsername: string
  sharedWith: LovedParticipant[]
  sectionParticipantIds: string[]
  isOwner: boolean
}

interface LovedNotification {
  ownerId: string
  recipientIds: readonly string[]
  type: NotificationType
  lovedTitle?: string
}

const NOTIFICATION_TITLE_LENGTH = 50

const toLovedItem = (itemRow: LovedItemRow, ownerUsername: string, sharedWith: readonly LovedParticipant[], viewerId: string): LovedItem => ({
  id: itemRow.id,
  title: itemRow.title,
  url: itemRow.url,
  note: itemRow.note,
  tags: itemRow.tags,
  createdAt: itemRow.createdAt.toISOString(),
  updatedAt: itemRow.updatedAt.toISOString(),
  isOwner: itemRow.userId === viewerId,
  ownerUsername,
  sharedWith: sharedWith.filter(participant => participant.id !== viewerId),
})

const sortByUsername = (participants: readonly LovedParticipant[]): LovedParticipant[] =>
  [...participants].sort((first, second) => first.username.localeCompare(second.username))

const getParticipantIds = ({ itemRow, sharedWith, sectionParticipantIds }: Pick<LovedItemAccess, 'itemRow' | 'sharedWith' | 'sectionParticipantIds'>): string[] =>
  [itemRow.userId, ...sharedWith.map(participant => participant.id), ...sectionParticipantIds]

const shortenTitle = (title: string): string =>
  title.length > NOTIFICATION_TITLE_LENGTH ? `${title.slice(0, NOTIFICATION_TITLE_LENGTH)}...` : title

const notifyLovedParticipants = async (event: H3Event, actor: User, { ownerId, recipientIds, type, lovedTitle }: LovedNotification): Promise<void> => {
  const targetUserIds = [...new Set(recipientIds)].filter(userId => userId !== actor.id)

  await Promise.all(targetUserIds.map(targetUserId => sendNotification(event, {
    sourceUserId: actor.id,
    budgetOwnerId: ownerId,
    targetUserId,
    type,
    params: lovedTitle === undefined
      ? { username: actor.username }
      : { username: actor.username, lovedTitle: shortenTitle(lovedTitle) },
  })))
}

export const notifyLovedItemParticipants = (
  event: H3Event,
  actor: User,
  itemRow: LovedItemRow,
  recipientIds: readonly string[],
  type: NotificationType,
): Promise<void> => notifyLovedParticipants(event, actor, { ownerId: itemRow.userId, recipientIds, type, lovedTitle: itemRow.title })

const buildItemShareInserts = (db: Database, itemId: string, sharedUsers: readonly LovedParticipant[], createdAt: Date) =>
  chunkArray(
    sharedUsers.map(sharedUser => ({ id: crypto.randomUUID(), itemId, sharedWithId: sharedUser.id, createdAt })),
    getRowsPerInsertStatement(lovedItemShare),
  ).map(shareRows => db.insert(lovedItemShare).values(shareRows))

const buildSectionShareInserts = (db: Database, ownerId: string, sharedUsers: readonly LovedParticipant[], createdAt: Date) =>
  chunkArray(
    sharedUsers.map(sharedUser => ({ id: crypto.randomUUID(), ownerId, sharedWithId: sharedUser.id, createdAt })),
    getRowsPerInsertStatement(lovedShare),
  ).map(shareRows => db.insert(lovedShare).values(shareRows))

const listSectionParticipantIds = async (ownerId: string, event: H3Event): Promise<string[]> =>
  (await useDatabase(event)
    .select({ id: lovedShare.sharedWithId })
    .from(lovedShare)
    .where(eq(lovedShare.ownerId, ownerId)))
    .map(({ id }) => id)

const listItemSharedWith = (itemId: string, event: H3Event): Promise<LovedParticipant[]> =>
  useDatabase(event)
    .select({ id: user.id, username: user.username })
    .from(lovedItemShare)
    .innerJoin(user, eq(lovedItemShare.sharedWithId, user.id))
    .where(eq(lovedItemShare.itemId, itemId))

export const listLovedItemParticipantIds = async (itemRow: LovedItemRow, event: H3Event): Promise<string[]> => {
  const [sharedWith, sectionParticipantIds] = await Promise.all([
    listItemSharedWith(itemRow.id, event),
    listSectionParticipantIds(itemRow.userId, event),
  ])
  return getParticipantIds({ itemRow, sharedWith, sectionParticipantIds })
}

const getLovedItemAccess = async (itemId: string, viewerId: string, forbiddenKey: ErrorKey, event: H3Event): Promise<LovedItemAccess> => {
  const db = useDatabase(event)
  const [found] = await db
    .select({ itemRow: lovedItem, ownerUsername: user.username })
    .from(lovedItem)
    .innerJoin(user, eq(lovedItem.userId, user.id))
    .where(and(eq(lovedItem.id, itemId), isNull(lovedItem.deletedAt)))
    .limit(1)

  if (!found) {
    throw createError({
      statusCode: 404,
      message: ERROR_KEYS.LOVED_ITEM_NOT_FOUND,
    })
  }

  const [sharedWith, sectionParticipantIds] = await Promise.all([
    listItemSharedWith(itemId, event),
    listSectionParticipantIds(found.itemRow.userId, event),
  ])

  const isOwner = found.itemRow.userId === viewerId
  const isParticipant = sharedWith.some(participant => participant.id === viewerId) || sectionParticipantIds.includes(viewerId)

  if (!isOwner && !isParticipant) {
    throw createError({
      statusCode: 403,
      message: forbiddenKey,
    })
  }

  return { ...found, sharedWith, sectionParticipantIds, isOwner }
}

export const canAccessLovedItem = (db: Database, viewerId: string) => or(
  eq(lovedItem.userId, viewerId),
  inArray(lovedItem.id, db.select({ itemId: lovedItemShare.itemId }).from(lovedItemShare).where(eq(lovedItemShare.sharedWithId, viewerId))),
  inArray(lovedItem.userId, db.select({ ownerId: lovedShare.ownerId }).from(lovedShare).where(eq(lovedShare.sharedWithId, viewerId))),
)

export const listLovedItems = async (viewerId: string, event: H3Event): Promise<LovedItem[]> => {
  const db = useDatabase(event)
  const isVisibleItem = and(isNull(lovedItem.deletedAt), canAccessLovedItem(db, viewerId))

  const [itemRows, shareRows] = await Promise.all([
    db
      .select({ itemRow: lovedItem, ownerUsername: user.username })
      .from(lovedItem)
      .innerJoin(user, eq(lovedItem.userId, user.id))
      .where(isVisibleItem)
      .orderBy(desc(lovedItem.createdAt)),
    db
      .select({ itemId: lovedItemShare.itemId, id: user.id, username: user.username })
      .from(lovedItemShare)
      .innerJoin(user, eq(lovedItemShare.sharedWithId, user.id))
      .where(inArray(lovedItemShare.itemId, db.select({ id: lovedItem.id }).from(lovedItem).where(isVisibleItem))),
  ])

  const sharedWithByItemId = shareRows.reduce(
    (sharesMap, { itemId, id, username }) => sharesMap.set(itemId, [...(sharesMap.get(itemId) ?? []), { id, username }]),
    new Map<string, LovedParticipant[]>(),
  )

  return itemRows.map(({ itemRow, ownerUsername }) =>
    toLovedItem(itemRow, ownerUsername, sharedWithByItemId.get(itemRow.id) ?? [], viewerId))
}

export const listLovedShares = async (ownerId: string, event: H3Event): Promise<LovedParticipant[]> =>
  sortByUsername(await useDatabase(event)
    .select({ id: user.id, username: user.username })
    .from(lovedShare)
    .innerJoin(user, eq(lovedShare.sharedWithId, user.id))
    .where(eq(lovedShare.ownerId, ownerId)))

export const updateLovedShares = async (actor: User, sharedWithUserIds: readonly string[], event: H3Event): Promise<LovedParticipant[]> => {
  const previousSharedWith = await listLovedShares(actor.id, event)
  const sharedWith = await resolveSharedUsers(actor.id, sharedWithUserIds, previousSharedWith, event)

  const db = useDatabase(event)
  await db.batch([
    db.delete(lovedShare).where(eq(lovedShare.ownerId, actor.id)),
    ...buildSectionShareInserts(db, actor.id, sharedWith, new Date()),
  ])

  const previousIds = previousSharedWith.map(participant => participant.id)
  const currentIds = sharedWith.map(participant => participant.id)

  await Promise.all([
    notifyLovedParticipants(event, actor, {
      ownerId: actor.id,
      recipientIds: currentIds.filter(userId => !previousIds.includes(userId)),
      type: 'loved_section_shared',
    }),
    notifyLovedParticipants(event, actor, {
      ownerId: actor.id,
      recipientIds: previousIds.filter(userId => !currentIds.includes(userId)),
      type: 'loved_section_unshared',
    }),
  ])

  return sortByUsername(sharedWith)
}

export const createLovedItem = async (actor: User, payload: CreateLovedItemPayload, event: H3Event): Promise<LovedItem> => {
  const [sharedWith, sectionParticipantIds] = await Promise.all([
    resolveConnections(actor.id, payload.sharedWithUserIds ?? [], event),
    listSectionParticipantIds(actor.id, event),
  ])
  const now = new Date()
  const itemRow: LovedItemRow = {
    id: crypto.randomUUID(),
    userId: actor.id,
    title: payload.title,
    url: payload.url ?? null,
    note: payload.note ?? '',
    tags: normalizeLovedTags(payload.tags ?? []),
    createdAt: now,
    updatedAt: now,
    ...NOT_DELETED,
  }

  const db = useDatabase(event)
  await db.batch([
    db.insert(lovedItem).values(itemRow),
    ...buildItemShareInserts(db, itemRow.id, sharedWith, now),
  ])

  await notifyLovedItemParticipants(event, actor, itemRow, getParticipantIds({ itemRow, sharedWith, sectionParticipantIds }), 'loved_created')

  return toLovedItem(itemRow, actor.username, sharedWith, actor.id)
}

export const updateLovedItem = async (actor: User, itemId: string, payload: UpdateLovedItemPayload, event: H3Event): Promise<LovedItem> => {
  const access = await getLovedItemAccess(itemId, actor.id, ERROR_KEYS.INSUFFICIENT_PERMISSIONS_UPDATE, event)

  if (!access.isOwner && payload.sharedWithUserIds !== undefined) {
    throw createError({
      statusCode: 403,
      message: ERROR_KEYS.CANNOT_MODIFY_SHARE_AS_NON_OWNER,
    })
  }

  const newSharedWith = payload.sharedWithUserIds === undefined
    ? null
    : await resolveSharedUsers(actor.id, payload.sharedWithUserIds, access.sharedWith, event)
  const updatedRow: LovedItemRow = {
    ...access.itemRow,
    title: payload.title ?? access.itemRow.title,
    url: payload.url === undefined ? access.itemRow.url : payload.url,
    note: payload.note ?? access.itemRow.note,
    tags: payload.tags === undefined ? access.itemRow.tags : normalizeLovedTags(payload.tags),
    updatedAt: new Date(),
  }

  const db = useDatabase(event)
  const { title, url, note, tags, updatedAt } = updatedRow
  const replaceShares = newSharedWith
    ? [db.delete(lovedItemShare).where(eq(lovedItemShare.itemId, itemId)), ...buildItemShareInserts(db, itemId, newSharedWith, updatedAt)]
    : []

  await db.batch([
    db.update(lovedItem).set({ title, url, note, tags, updatedAt }).where(eq(lovedItem.id, itemId)),
    ...replaceShares,
  ])

  const sharedWith = newSharedWith ?? access.sharedWith
  const previousIds = getParticipantIds(access)
  const currentIds = getParticipantIds({ ...access, sharedWith })

  await Promise.all([
    notifyLovedItemParticipants(event, actor, updatedRow, previousIds.filter(userId => currentIds.includes(userId)), 'loved_updated'),
    notifyLovedItemParticipants(event, actor, updatedRow, currentIds.filter(userId => !previousIds.includes(userId)), 'loved_created'),
    notifyLovedItemParticipants(event, actor, access.itemRow, previousIds.filter(userId => !currentIds.includes(userId)), 'loved_unshared'),
  ])

  return toLovedItem(updatedRow, access.ownerUsername, sharedWith, actor.id)
}

export const deleteLovedItem = async (actor: User, itemId: string, event: H3Event): Promise<void> => {
  const access = await getLovedItemAccess(itemId, actor.id, ERROR_KEYS.INSUFFICIENT_PERMISSIONS_DELETE, event)

  const [deletedRow] = await useDatabase(event)
    .update(lovedItem)
    .set(createDeletion(actor.id))
    .where(and(eq(lovedItem.id, itemId), isNull(lovedItem.deletedAt)))
    .returning({ id: lovedItem.id })

  if (deletedRow) {
    await notifyLovedItemParticipants(event, actor, access.itemRow, getParticipantIds(access), 'loved_deleted')
  }
}
