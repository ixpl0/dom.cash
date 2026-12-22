import type { TrashItemReference, TrashKind } from '~~/shared/types/trash'

interface SectionStore {
  markStale: () => void
  refreshIfStale: () => Promise<void>
}

const RESTORE_OFFER_MS = 10000

export const useTrashActions = () => {
  const trashStore = useTrashStore()
  const budgetStore = useBudgetStore()
  const todoStore = useTodoStore()
  const docsStore = useDocsStore()
  const lovedStore = useLovedStore()
  const { t } = useI18n()
  const { confirm } = useConfirmation()
  const { toast, removeToast } = useToast()
  const { formatError } = useServerError()
  const offeredToastId = useState<string | null>('trash.offeredToastId', () => null)

  const sectionStores: Record<TrashKind, SectionStore> = {
    todo: todoStore,
    loved: lovedStore,
    docs_folder: docsStore,
    docs_document: docsStore,
    docs_image: docsStore,
    budget_month: budgetStore,
  }

  const restore = async (reference: TrashItemReference): Promise<void> => {
    try {
      await trashStore.restoreItem(reference)
    }
    catch (error) {
      toast({ type: 'error', message: formatError(error, t('trash.errors.restoreFailed')) })
      return
    }

    toast({ type: 'success', message: t('trash.restored'), timeout: 2000 })

    const sectionStore = sectionStores[reference.kind]
    sectionStore.markStale()
    await sectionStore.refreshIfStale()
  }

  const offerRestore = (reference: TrashItemReference): void => {
    if (offeredToastId.value) {
      removeToast(offeredToastId.value)
    }

    offeredToastId.value = toast({
      type: 'info',
      message: t(`trash.deleted.${reference.kind}`),
      timeout: RESTORE_OFFER_MS,
      action: { label: t('trash.restore'), run: () => restore(reference) },
    })
  }

  const erase = async (reference: TrashItemReference, name: string): Promise<void> => {
    const isConfirmed = await confirm({
      title: t('trash.erase.title'),
      message: t('trash.erase.message', { name }),
      variant: 'danger',
      confirmText: t('trash.erase.confirm'),
      icon: 'heroicons:trash',
    })

    if (!isConfirmed) {
      return
    }

    try {
      await trashStore.eraseItem(reference)
    }
    catch (error) {
      toast({ type: 'error', message: formatError(error, t('trash.errors.eraseFailed')) })
    }
  }

  return { restore, offerRestore, erase }
}
