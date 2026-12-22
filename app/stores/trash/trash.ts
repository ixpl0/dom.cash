import type { TrashData, TrashItem, TrashItemReference } from '~~/shared/types/trash'
import { readServerErrorKey } from '~/utils/server-error'

export const useTrashStore = defineStore('trash', () => {
  const data = ref<TrashData | null>(null)
  const loadError = ref<{ message: string } | null>(null)
  const isLoading = ref(false)
  const isStale = ref(false)
  const lastLoadAt = ref<number | null>(null)
  let latestLoadId = 0

  const items = computed((): TrashItem[] => data.value?.items ?? [])

  const load = async (): Promise<void> => {
    const requestFetch = useRequestFetch()
    latestLoadId += 1
    const loadId = latestLoadId
    isLoading.value = data.value === null

    try {
      const trashData = await requestFetch<TrashData>('/api/trash')

      if (loadId === latestLoadId) {
        data.value = trashData
        loadError.value = null
        isStale.value = false
      }
    }
    catch (error) {
      if (loadId === latestLoadId && !data.value) {
        loadError.value = { message: readServerErrorKey(error) ?? '' }
      }
    }
    finally {
      if (loadId === latestLoadId) {
        isLoading.value = false
        lastLoadAt.value = Date.now()
      }
    }
  }

  const markStale = (): void => {
    if (data.value || loadError.value) {
      isStale.value = true
    }
  }

  const refreshIfStale = async (): Promise<void> => {
    if (!isStale.value) {
      return
    }
    isStale.value = false
    await load()
  }

  const removeItem = async (id: string): Promise<void> => {
    if (!data.value) {
      return
    }
    data.value = { items: data.value.items.filter(item => item.id !== id) }
    await load()
  }

  const restoreItem = async ({ kind, id }: TrashItemReference): Promise<void> => {
    try {
      await $fetch('/api/trash/restore', { method: 'POST', body: { kind, id } })
    }
    catch (error) {
      markStale()
      throw error
    }

    await removeItem(id)
  }

  const eraseItem = async ({ kind, id }: TrashItemReference): Promise<void> => {
    try {
      await $fetch(`/api/trash/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' })
    }
    catch (error) {
      markStale()
      throw error
    }

    await removeItem(id)
  }

  return {
    data,
    loadError,
    isLoading,
    isStale,
    lastLoadAt,
    items,
    load,
    markStale,
    refreshIfStale,
    restoreItem,
    eraseItem,
  }
})
