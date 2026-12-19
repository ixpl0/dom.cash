import type { CreateLovedItemPayload, LovedData, LovedItem, LovedParticipant, LovedSharesData, LovedTagCount, UpdateLovedItemPayload } from '~~/shared/types/loved'
import { countLovedTags } from '~~/shared/utils/loved'
import { readServerErrorKey } from '~/utils/server-error'

export const useLovedStore = defineStore('loved', () => {
  const data = ref<LovedData | null>(null)
  const connections = ref<LovedParticipant[]>([])
  const loadError = ref<{ message: string } | null>(null)
  const isLoading = ref(false)
  const isStale = ref(false)
  const lastLoadAt = ref<number | null>(null)

  const items = computed((): LovedItem[] => data.value?.items ?? [])

  const sharedWith = computed((): LovedParticipant[] => data.value?.sharedWith ?? [])

  const tagCounts = computed((): LovedTagCount[] => countLovedTags(items.value))

  const getItemById = (id: string): LovedItem | undefined => items.value.find(item => item.id === id)

  const load = async (): Promise<void> => {
    const requestFetch = useRequestFetch()
    isLoading.value = data.value === null

    try {
      const [lovedData, connectionsData] = await Promise.all([
        requestFetch<LovedData>('/api/loved'),
        requestFetch<LovedParticipant[]>('/api/loved/connections'),
      ])

      data.value = lovedData
      connections.value = connectionsData
      loadError.value = null
      isStale.value = false
    }
    catch (error) {
      if (!data.value) {
        loadError.value = { message: readServerErrorKey(error) ?? '' }
      }
    }
    finally {
      isLoading.value = false
      lastLoadAt.value = Date.now()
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

  const setItems = (updateItems: (currentItems: LovedItem[]) => LovedItem[]): void => {
    if (data.value) {
      data.value = { ...data.value, items: updateItems(data.value.items) }
    }
  }

  const createItem = async (payload: CreateLovedItemPayload): Promise<LovedItem> => {
    const createdItem = await $fetch<LovedItem>('/api/loved', {
      method: 'POST',
      body: payload,
    })

    setItems(currentItems => [createdItem, ...currentItems])
    return createdItem
  }

  const updateItem = async (id: string, payload: UpdateLovedItemPayload): Promise<LovedItem> => {
    try {
      const updatedItem = await $fetch<LovedItem>(`/api/loved/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: payload,
      })

      setItems(currentItems => currentItems.map(item => item.id === id ? updatedItem : item))
      return updatedItem
    }
    catch (error) {
      markStale()
      throw error
    }
  }

  const deleteItem = async (id: string): Promise<void> => {
    try {
      await $fetch(`/api/loved/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })

      setItems(currentItems => currentItems.filter(item => item.id !== id))
    }
    catch (error) {
      markStale()
      throw error
    }
  }

  const updateShares = async (sharedWithUserIds: string[]): Promise<LovedParticipant[]> => {
    try {
      const { sharedWith: updatedSharedWith } = await $fetch<LovedSharesData>('/api/loved/shares', {
        method: 'PUT',
        body: { sharedWithUserIds },
      })

      if (data.value) {
        data.value = { ...data.value, sharedWith: updatedSharedWith }
      }
      return updatedSharedWith
    }
    catch (error) {
      markStale()
      throw error
    }
  }

  return {
    data,
    connections,
    loadError,
    isLoading,
    isStale,
    lastLoadAt,
    items,
    sharedWith,
    tagCounts,
    getItemById,
    load,
    markStale,
    refreshIfStale,
    createItem,
    updateItem,
    deleteItem,
    updateShares,
  }
})
