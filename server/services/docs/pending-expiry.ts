import { and, eq } from 'drizzle-orm'
import type { Database } from '~~/server/db'
import { docDocument } from '~~/server/db/schema'

export interface PendingExpiryResult {
  checkedCount: number
  foundCount: number
}

const MAX_DOCUMENTS_PER_RUN = 3

export const fillPendingExpiryDates = async (database: Database): Promise<PendingExpiryResult> => {
  const pendingDocuments = await database
    .select({ id: docDocument.id, title: docDocument.title, fields: docDocument.fields })
    .from(docDocument)
    .where(eq(docDocument.isExpiryPending, true))
    .limit(MAX_DOCUMENTS_PER_RUN)

  if (pendingDocuments.length === 0) {
    return { checkedCount: 0, foundCount: 0 }
  }

  const { recognizeExpiryDate } = await import('~~/server/services/docs/recognizer')
  const answers = await Promise.allSettled(pendingDocuments.map(async document => ({
    id: document.id,
    expiresOn: await recognizeExpiryDate(document),
  })))
  const checkedDocuments = answers.flatMap(answer => answer.status === 'fulfilled' ? [answer.value] : [])
  const [firstUpdate, ...otherUpdates] = checkedDocuments.map(({ id, expiresOn }) => database
    .update(docDocument)
    .set({ expiresOn, isExpiryPending: false })
    .where(and(eq(docDocument.id, id), eq(docDocument.isExpiryPending, true))))

  if (firstUpdate) {
    await database.batch([firstUpdate, ...otherUpdates])
  }

  return {
    checkedCount: checkedDocuments.length,
    foundCount: checkedDocuments.filter(({ expiresOn }) => expiresOn !== null).length,
  }
}
