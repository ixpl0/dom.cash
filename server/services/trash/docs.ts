import { and, eq, isNull } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { useDatabase } from '~~/server/db'
import { docDocument, docFolder, docImage, user, type DocFolder } from '~~/server/db/schema'
import { canAccessFolder, getParticipantIds, isFolderVisibleTo, listSharedWith } from '~~/server/services/docs/access'
import { assertRoomForDocument } from '~~/server/services/docs/documents'
import { assertRoomForImage, notifyImagesChanged } from '~~/server/services/docs/images'
import { notifyDocsParticipants } from '~~/server/services/docs/notifications'
import { useDocsBucket } from '~~/server/services/docs/storage'
import { assertTrashItemOwner, createNotInTrashError, deletingUser, hasDeletionDate, isInTrash, NOT_DELETED, PERMANENTLY_DELETED, toTrashItemOrigin } from '~~/server/services/trash/common'
import { eraseDocuments, eraseFolders, eraseImages } from '~~/server/services/trash/erasure'
import { secureLog } from '~~/server/utils/secure-logger'
import type { User } from '~~/shared/types'
import type { DeletedDocDocument, DeletedDocFolder, DeletedDocImage } from '~~/shared/types/trash'
import { ERROR_KEYS, type ErrorKey } from '~~/shared/utils/shared/error-keys'

const createParentDeletedError = (message: ErrorKey) => createError({ statusCode: 409, message })

const assertFolderIsNotDeleted = ({ deletedAt }: DocFolder): void => {
  if (deletedAt !== null) {
    throw createParentDeletedError(ERROR_KEYS.TRASH_FOLDER_DELETED)
  }
}

const eraseNowOrLater = async (erase: () => Promise<void>): Promise<void> => {
  try {
    await erase()
  }
  catch (error) {
    secureLog.error('Failed to erase files from the trash, the scheduled job will repeat it', error)
  }
}

export const listDeletedFolders = async (viewerId: string, event: H3Event): Promise<DeletedDocFolder[]> => {
  const db = useDatabase(event)
  const folderRows = await db
    .select({
      id: docFolder.id,
      name: docFolder.name,
      documentCount: db.$count(docDocument, and(eq(docDocument.folderId, docFolder.id), isNull(docDocument.deletedAt))),
      ownerId: docFolder.userId,
      ownerUsername: user.username,
      deletedAt: docFolder.deletedAt,
      deletedById: docFolder.deletedById,
      deletedByUsername: deletingUser.username,
    })
    .from(docFolder)
    .innerJoin(user, eq(docFolder.userId, user.id))
    .leftJoin(deletingUser, eq(docFolder.deletedById, deletingUser.id))
    .where(and(isInTrash(docFolder.deletedAt), canAccessFolder(db, viewerId)))

  return folderRows.filter(hasDeletionDate).map(folderRow => ({
    ...toTrashItemOrigin(folderRow, viewerId),
    kind: 'docs_folder',
    name: folderRow.name,
    documentCount: folderRow.documentCount,
  }))
}

export const listDeletedDocuments = async (viewerId: string, event: H3Event): Promise<DeletedDocDocument[]> => {
  const db = useDatabase(event)
  const documentRows = await db
    .select({
      id: docDocument.id,
      title: docDocument.title,
      folderName: docFolder.name,
      ownerId: docFolder.userId,
      ownerUsername: user.username,
      deletedAt: docDocument.deletedAt,
      deletedById: docDocument.deletedById,
      deletedByUsername: deletingUser.username,
    })
    .from(docDocument)
    .innerJoin(docFolder, eq(docDocument.folderId, docFolder.id))
    .innerJoin(user, eq(docFolder.userId, user.id))
    .leftJoin(deletingUser, eq(docDocument.deletedById, deletingUser.id))
    .where(and(isInTrash(docDocument.deletedAt), isFolderVisibleTo(db, viewerId)))

  return documentRows.filter(hasDeletionDate).map(documentRow => ({
    ...toTrashItemOrigin(documentRow, viewerId),
    kind: 'docs_document',
    title: documentRow.title,
    folderName: documentRow.folderName,
  }))
}

export const listDeletedImages = async (viewerId: string, event: H3Event): Promise<DeletedDocImage[]> => {
  const db = useDatabase(event)
  const imageRows = await db
    .select({
      id: docImage.id,
      documentTitle: docDocument.title,
      folderName: docFolder.name,
      ownerId: docFolder.userId,
      ownerUsername: user.username,
      deletedAt: docImage.deletedAt,
      deletedById: docImage.deletedById,
      deletedByUsername: deletingUser.username,
    })
    .from(docImage)
    .innerJoin(docDocument, eq(docImage.documentId, docDocument.id))
    .innerJoin(docFolder, eq(docDocument.folderId, docFolder.id))
    .innerJoin(user, eq(docFolder.userId, user.id))
    .leftJoin(deletingUser, eq(docImage.deletedById, deletingUser.id))
    .where(and(isInTrash(docImage.deletedAt), isNull(docDocument.deletedAt), isFolderVisibleTo(db, viewerId)))

  return imageRows.filter(hasDeletionDate).map(imageRow => ({
    ...toTrashItemOrigin(imageRow, viewerId),
    kind: 'docs_image',
    documentTitle: imageRow.documentTitle,
    folderName: imageRow.folderName,
  }))
}

const findDeletedDocument = async (documentId: string, viewerId: string, event: H3Event) => {
  const db = useDatabase(event)
  const [found] = await db
    .select({ documentRow: docDocument, folderRow: docFolder })
    .from(docDocument)
    .innerJoin(docFolder, eq(docDocument.folderId, docFolder.id))
    .where(and(eq(docDocument.id, documentId), isInTrash(docDocument.deletedAt), canAccessFolder(db, viewerId)))
    .limit(1)

  if (!found) {
    throw createNotInTrashError()
  }

  return found
}

const findDeletedImage = async (imageId: string, viewerId: string, event: H3Event) => {
  const db = useDatabase(event)
  const [found] = await db
    .select({ imageRow: docImage, documentRow: docDocument, folderRow: docFolder })
    .from(docImage)
    .innerJoin(docDocument, eq(docImage.documentId, docDocument.id))
    .innerJoin(docFolder, eq(docDocument.folderId, docFolder.id))
    .where(and(eq(docImage.id, imageId), isInTrash(docImage.deletedAt), canAccessFolder(db, viewerId)))
    .limit(1)

  if (!found) {
    throw createNotInTrashError()
  }

  return found
}

export const restoreFolder = async (actor: User, folderId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const [folderRow] = await db
    .update(docFolder)
    .set(NOT_DELETED)
    .where(and(eq(docFolder.id, folderId), isInTrash(docFolder.deletedAt), canAccessFolder(db, actor.id)))
    .returning()

  if (!folderRow) {
    throw createNotInTrashError()
  }

  await notifyDocsParticipants(event, actor, {
    ownerId: folderRow.userId,
    recipientIds: getParticipantIds({ folderRow, sharedWith: await listSharedWith(db, folderId) }),
    type: 'docs_folder_restored',
    params: { folderName: folderRow.name },
  })
}

export const restoreDocument = async (actor: User, documentId: string, event: H3Event): Promise<void> => {
  const { documentRow, folderRow } = await findDeletedDocument(documentId, actor.id, event)
  assertFolderIsNotDeleted(folderRow)
  await assertRoomForDocument(folderRow.id, event)

  const db = useDatabase(event)
  const [restoredRow] = await db
    .update(docDocument)
    .set(NOT_DELETED)
    .where(and(eq(docDocument.id, documentId), isInTrash(docDocument.deletedAt)))
    .returning({ id: docDocument.id })

  if (!restoredRow) {
    throw createNotInTrashError()
  }

  await notifyDocsParticipants(event, actor, {
    ownerId: folderRow.userId,
    recipientIds: getParticipantIds({ folderRow, sharedWith: await listSharedWith(db, folderRow.id) }),
    type: 'docs_document_restored',
    params: { folderName: folderRow.name, documentTitle: documentRow.title },
  })
}

export const restoreImage = async (actor: User, imageId: string, event: H3Event): Promise<void> => {
  const { documentRow, folderRow } = await findDeletedImage(imageId, actor.id, event)
  assertFolderIsNotDeleted(folderRow)

  if (documentRow.deletedAt !== null) {
    throw createParentDeletedError(ERROR_KEYS.TRASH_DOCUMENT_DELETED)
  }

  await assertRoomForImage(documentRow.id, event)

  const db = useDatabase(event)
  const [restoredRows] = await db.batch([
    db
      .update(docImage)
      .set(NOT_DELETED)
      .where(and(eq(docImage.id, imageId), isInTrash(docImage.deletedAt)))
      .returning({ id: docImage.id }),
    db.update(docDocument).set({ updatedAt: new Date() }).where(eq(docDocument.id, documentRow.id)),
  ])

  if (restoredRows.length === 0) {
    throw createNotInTrashError()
  }

  await notifyImagesChanged(event, actor, { folderRow, sharedWith: await listSharedWith(db, folderRow.id) }, documentRow.title)
}

export const eraseFolder = async (actor: User, folderId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const bucket = useDocsBucket(event)
  const isDeletedFolder = and(eq(docFolder.id, folderId), isInTrash(docFolder.deletedAt))
  const [folderRow] = await db
    .select({ ownerId: docFolder.userId })
    .from(docFolder)
    .where(and(isDeletedFolder, canAccessFolder(db, actor.id)))
    .limit(1)

  if (!folderRow) {
    throw createNotInTrashError()
  }

  assertTrashItemOwner(folderRow.ownerId, actor.id)

  const [erasedRow] = await db.update(docFolder).set(PERMANENTLY_DELETED).where(isDeletedFolder).returning({ id: docFolder.id })

  if (erasedRow) {
    await eraseNowOrLater(() => eraseFolders(db, bucket, [folderId]))
  }
}

export const eraseDocument = async (actor: User, documentId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const bucket = useDocsBucket(event)
  const { folderRow } = await findDeletedDocument(documentId, actor.id, event)
  assertTrashItemOwner(folderRow.userId, actor.id)

  const [erasedRow] = await db
    .update(docDocument)
    .set(PERMANENTLY_DELETED)
    .where(and(eq(docDocument.id, documentId), isInTrash(docDocument.deletedAt)))
    .returning({ id: docDocument.id })

  if (erasedRow) {
    await eraseNowOrLater(() => eraseDocuments(db, bucket, [{ folderId: folderRow.id, documentId }]))
  }
}

export const eraseImage = async (actor: User, imageId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const bucket = useDocsBucket(event)
  const { documentRow, folderRow } = await findDeletedImage(imageId, actor.id, event)
  assertTrashItemOwner(folderRow.userId, actor.id)

  const [erasedRow] = await db
    .update(docImage)
    .set(PERMANENTLY_DELETED)
    .where(and(eq(docImage.id, imageId), isInTrash(docImage.deletedAt)))
    .returning({ id: docImage.id })

  if (erasedRow) {
    await eraseNowOrLater(() => eraseImages(db, bucket, [{ folderId: folderRow.id, documentId: documentRow.id, imageId }]))
  }
}
