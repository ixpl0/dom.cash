import { and, eq, inArray, isNotNull, lt } from 'drizzle-orm'
import type { Database } from '~~/server/db'
import { deletedMonth, docDocument, docFolder, docImage, lovedItem, todo } from '~~/server/db/schema'
import { getDocumentStoragePrefix, getFolderStoragePrefix, removeImageFiles, removePrefixFiles, type StoredImageLocation } from '~~/server/services/docs/storage'
import { getTrashStart } from '~~/server/services/trash/common'
import type { DocsBucket } from '~~/server/types/cloudflare'

type StoredDocumentLocation = Pick<StoredImageLocation, 'folderId' | 'documentId'>

export interface TrashErasureResult {
  todoCount: number
  lovedItemCount: number
  monthCount: number
  folderCount: number
  documentCount: number
  imageCount: number
}

const ERASURE_DELAY_MS = 60 * 60 * 1000

const MAX_FOLDERS_PER_RUN = 5
const MAX_DOCUMENTS_PER_RUN = 10
const MAX_IMAGES_PER_RUN = 50

export const eraseFolders = async (database: Database, bucket: DocsBucket, folderIds: readonly string[]): Promise<void> => {
  if (folderIds.length === 0) {
    return
  }

  await removePrefixFiles(bucket, folderIds.map(getFolderStoragePrefix))
  await database.delete(docFolder).where(and(inArray(docFolder.id, [...folderIds]), isNotNull(docFolder.deletedAt)))
}

export const eraseDocuments = async (database: Database, bucket: DocsBucket, locations: readonly StoredDocumentLocation[]): Promise<void> => {
  if (locations.length === 0) {
    return
  }

  await removePrefixFiles(bucket, locations.map(({ folderId, documentId }) => getDocumentStoragePrefix(folderId, documentId)))
  await database
    .delete(docDocument)
    .where(and(inArray(docDocument.id, locations.map(({ documentId }) => documentId)), isNotNull(docDocument.deletedAt)))
}

export const eraseImages = async (database: Database, bucket: DocsBucket, locations: readonly StoredImageLocation[]): Promise<void> => {
  if (locations.length === 0) {
    return
  }

  await removeImageFiles(bucket, locations)
  await database
    .delete(docImage)
    .where(and(inArray(docImage.id, locations.map(({ imageId }) => imageId)), isNotNull(docImage.deletedAt)))
}

export const eraseExpiredTrash = async (database: Database, bucket: DocsBucket | undefined, now: Date): Promise<TrashErasureResult> => {
  const eraseBefore = new Date(getTrashStart(now).getTime() - ERASURE_DELAY_MS)

  const [erasedTodos, erasedLovedItems, erasedMonths, folders, documents, images] = await database.batch([
    database.delete(todo).where(lt(todo.deletedAt, eraseBefore)).returning({ id: todo.id }),
    database.delete(lovedItem).where(lt(lovedItem.deletedAt, eraseBefore)).returning({ id: lovedItem.id }),
    database.delete(deletedMonth).where(lt(deletedMonth.deletedAt, eraseBefore)).returning({ id: deletedMonth.id }),
    database
      .select({ id: docFolder.id })
      .from(docFolder)
      .where(lt(docFolder.deletedAt, eraseBefore))
      .limit(MAX_FOLDERS_PER_RUN),
    database
      .select({ folderId: docDocument.folderId, documentId: docDocument.id })
      .from(docDocument)
      .where(lt(docDocument.deletedAt, eraseBefore))
      .limit(MAX_DOCUMENTS_PER_RUN),
    database
      .select({ folderId: docDocument.folderId, documentId: docImage.documentId, imageId: docImage.id })
      .from(docImage)
      .innerJoin(docDocument, eq(docImage.documentId, docDocument.id))
      .where(lt(docImage.deletedAt, eraseBefore))
      .limit(MAX_IMAGES_PER_RUN),
  ])

  if (bucket) {
    await eraseFolders(database, bucket, folders.map(({ id }) => id))
    await eraseDocuments(database, bucket, documents)
    await eraseImages(database, bucket, images)
  }

  return {
    todoCount: erasedTodos.length,
    lovedItemCount: erasedLovedItems.length,
    monthCount: erasedMonths.length,
    folderCount: bucket ? folders.length : 0,
    documentCount: bucket ? documents.length : 0,
    imageCount: bucket ? images.length : 0,
  }
}
