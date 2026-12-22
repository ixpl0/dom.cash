import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { useDatabase } from '~~/server/db'
import { docDocument, docImage, type DocDocumentRow } from '~~/server/db/schema'
import { getDocumentAccess, getFolderAccess, getParticipantIds } from '~~/server/services/docs/access'
import { toDocDocument } from '~~/server/services/docs/mappers'
import { notifyDocsParticipants } from '~~/server/services/docs/notifications'
import { createDeletion, NOT_DELETED } from '~~/server/services/trash/common'
import { DOC_MAX_DOCUMENTS } from '~~/shared/schemas/docs'
import type { User } from '~~/shared/types'
import type { CreateDocDocumentPayload, DocDocument, UpdateDocDocumentPayload } from '~~/shared/types/docs'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

export const listDocumentImages = (event: H3Event, documentId: string) =>
  useDatabase(event)
    .select()
    .from(docImage)
    .where(and(eq(docImage.documentId, documentId), isNull(docImage.deletedAt)))
    .orderBy(asc(docImage.position), asc(docImage.createdAt))

export const loadDocument = async (event: H3Event, documentId: string): Promise<DocDocument> => {
  const [[documentRow], imageRows] = await Promise.all([
    useDatabase(event).select().from(docDocument).where(and(eq(docDocument.id, documentId), isNull(docDocument.deletedAt))).limit(1),
    listDocumentImages(event, documentId),
  ])

  if (!documentRow) {
    throw createError({
      statusCode: 404,
      message: ERROR_KEYS.DOCS_DOCUMENT_NOT_FOUND,
    })
  }

  return toDocDocument(documentRow, imageRows)
}

export const assertRoomForDocument = async (folderId: string, event: H3Event): Promise<void> => {
  const [documentCount] = await useDatabase(event)
    .select({ total: count() })
    .from(docDocument)
    .where(and(eq(docDocument.folderId, folderId), isNull(docDocument.deletedAt)))

  if ((documentCount?.total ?? 0) >= DOC_MAX_DOCUMENTS) {
    throw createError({
      statusCode: 400,
      message: ERROR_KEYS.DOCS_TOO_MANY_DOCUMENTS,
    })
  }
}

export const createDocument = async (actor: User, folderId: string, payload: CreateDocDocumentPayload, event: H3Event): Promise<DocDocument> => {
  const access = await getFolderAccess(folderId, actor.id, event)
  await assertRoomForDocument(folderId, event)

  const now = new Date()
  const documentRow: DocDocumentRow = {
    id: crypto.randomUUID(),
    folderId,
    title: payload.title,
    fields: payload.fields ?? [],
    expiresOn: null,
    isExpiryPending: false,
    createdAt: now,
    updatedAt: now,
    ...NOT_DELETED,
  }

  await useDatabase(event).insert(docDocument).values(documentRow)

  await notifyDocsParticipants(event, actor, {
    ownerId: access.folderRow.userId,
    recipientIds: getParticipantIds(access),
    type: 'docs_document_created',
    params: { folderName: access.folderRow.name, documentTitle: documentRow.title },
  })

  return toDocDocument(documentRow, [])
}

export const updateDocument = async (actor: User, documentId: string, payload: UpdateDocDocumentPayload, event: H3Event): Promise<DocDocument> => {
  const access = await getDocumentAccess(documentId, actor.id, event)
  const title = payload.title ?? access.documentRow.title
  const fields = payload.fields ?? access.documentRow.fields
  const expiryChanges = payload.expiresOn === undefined ? {} : { expiresOn: payload.expiresOn, isExpiryPending: false }

  await useDatabase(event)
    .update(docDocument)
    .set({ title, fields, ...expiryChanges, updatedAt: new Date() })
    .where(eq(docDocument.id, documentId))

  await notifyDocsParticipants(event, actor, {
    ownerId: access.folderRow.userId,
    recipientIds: getParticipantIds(access),
    type: 'docs_document_updated',
    params: { folderName: access.folderRow.name, documentTitle: title },
  })

  return loadDocument(event, documentId)
}

export const deleteDocument = async (actor: User, documentId: string, event: H3Event): Promise<void> => {
  const access = await getDocumentAccess(documentId, actor.id, event)

  const [deletedRow] = await useDatabase(event)
    .update(docDocument)
    .set(createDeletion(actor.id))
    .where(and(eq(docDocument.id, documentId), isNull(docDocument.deletedAt)))
    .returning({ id: docDocument.id })

  if (!deletedRow) {
    return
  }

  await notifyDocsParticipants(event, actor, {
    ownerId: access.folderRow.userId,
    recipientIds: getParticipantIds(access),
    type: 'docs_document_deleted',
    params: { folderName: access.folderRow.name, documentTitle: access.documentRow.title },
  })
}
