interface ItemModalState {
  isOpen: boolean
  editingItemId: string | null
}

export const useLovedModalsStore = defineStore('lovedModals', () => {
  const itemModal = ref<ItemModalState>({
    isOpen: false,
    editingItemId: null,
  })
  const isShareModalOpen = ref(false)

  const openItemModal = (itemId?: string): void => {
    itemModal.value = {
      isOpen: true,
      editingItemId: itemId ?? null,
    }
  }

  const closeItemModal = (): void => {
    itemModal.value = {
      isOpen: false,
      editingItemId: null,
    }
  }

  const openShareModal = (): void => {
    isShareModalOpen.value = true
  }

  const closeShareModal = (): void => {
    isShareModalOpen.value = false
  }

  return {
    itemModal,
    isShareModalOpen,
    openItemModal,
    closeItemModal,
    openShareModal,
    closeShareModal,
  }
})
