import type { DocDocument } from '~~/shared/types/docs'
import type { TrashItemReference } from '~~/shared/types/trash'
import { formatDocFieldsForCopy } from '~~/shared/utils/docs'
import { copyText } from '~/utils/clipboard'

export const useDocsActions = () => {
  const docsStore = useDocsStore()
  const { t } = useI18n()
  const { toast } = useToast()
  const { formatError } = useServerError()
  const { offerRestore } = useTrashActions()

  const runAction = async <T>(action: () => Promise<T>, fallback: string): Promise<{ value: T } | null> => {
    try {
      return { value: await action() }
    }
    catch (error) {
      toast({ type: 'error', message: formatError(error, fallback) })
      return null
    }
  }

  const getDocumentTitle = (title: string): string => title.trim() || t('docs.document.untitled')

  const moveToTrash = async (reference: TrashItemReference, deleteItem: () => Promise<unknown>): Promise<boolean> => {
    const isDeleted = (await runAction(deleteItem, t('docs.errors.deleteFailed'))) !== null

    if (isDeleted) {
      offerRestore(reference)
    }

    return isDeleted
  }

  const deleteFolder = (folderId: string): Promise<boolean> =>
    moveToTrash({ kind: 'docs_folder', id: folderId }, () => docsStore.deleteFolder(folderId))

  const deleteDocument = (documentId: string): Promise<boolean> =>
    moveToTrash({ kind: 'docs_document', id: documentId }, () => docsStore.deleteDocument(documentId))

  const deleteImage = (imageId: string): Promise<boolean> =>
    moveToTrash({ kind: 'docs_image', id: imageId }, () => docsStore.deleteImage(imageId))

  const copyAllFields = async ({ title, fields }: Pick<DocDocument, 'title' | 'fields'>): Promise<void> => {
    const isCopied = await copyText(formatDocFieldsForCopy(getDocumentTitle(title), fields))
    toast(isCopied
      ? { type: 'success', message: t('docs.copy.allDone'), timeout: 2000 }
      : { type: 'error', message: t('docs.copy.failed') })
  }

  return {
    runAction,
    getDocumentTitle,
    deleteFolder,
    deleteDocument,
    deleteImage,
    copyAllFields,
  }
}
