<template>
  <UiDialog
    :is-open="lovedModalsStore.isShareModalOpen"
    content-class="modal-box overflow-y-auto sm:max-w-md"
    data-testid="loved-share-modal"
    :title="t('loved.share.title')"
    close-button-test-id="loved-share-modal-close"
    @close="requestClose"
  >
    <form
      novalidate
      @submit.prevent="handleSubmit"
    >
      <p class="mb-4 text-sm text-base-content/70">
        {{ t('loved.share.description') }}
      </p>

      <UiShareSelect
        v-model="selectedUserIds"
        :options="shareOptions"
        :label="t('loved.share.label')"
        :private-text="t('loved.share.private')"
        :hint="t('loved.share.hint')"
        :empty-hint="t('loved.modal.noConnections')"
      />

      <div class="mt-6 flex justify-end gap-2">
        <button
          type="button"
          class="btn btn-ghost"
          data-testid="loved-share-cancel-button"
          @click="closeModal"
        >
          {{ t('loved.modal.cancel') }}
        </button>
        <button
          type="submit"
          class="btn btn-primary"
          :disabled="!hasUnsavedChanges || isSaving"
          data-testid="loved-share-save-button"
        >
          <span
            v-if="isSaving"
            class="loading loading-spinner loading-sm"
          />
          {{ t('loved.modal.save') }}
        </button>
      </div>
    </form>
  </UiDialog>
</template>

<script setup lang="ts">
import type { LovedParticipant } from '~~/shared/types/loved'

const lovedStore = useLovedStore()
const lovedModalsStore = useLovedModalsStore()
const { t } = useI18n()
const { toast } = useToast()
const { formatError } = useServerError()
const { confirmDiscardChanges } = useUnsavedChanges()

const isSaving = ref(false)
const selectedUserIds = ref<string[]>([])

const savedUserIds = computed(() => lovedStore.sharedWith.map(participant => participant.id))

const shareOptions = computed<LovedParticipant[]>(() => {
  const connectionIds = new Set(lovedStore.connections.map(({ id }) => id))
  const formerConnections = lovedStore.sharedWith.filter(participant => !connectionIds.has(participant.id))
  return [...lovedStore.connections, ...formerConnections]
})

const hasUnsavedChanges = computed(() =>
  selectedUserIds.value.length !== savedUserIds.value.length
  || selectedUserIds.value.some(userId => !savedUserIds.value.includes(userId)),
)

const closeModal = (): void => {
  lovedModalsStore.closeShareModal()
}

const requestClose = async (): Promise<void> => {
  if (await confirmDiscardChanges(hasUnsavedChanges.value, 'close')) {
    closeModal()
  }
}

const handleSubmit = async (): Promise<void> => {
  if (!hasUnsavedChanges.value || isSaving.value) {
    return
  }

  isSaving.value = true

  try {
    await lovedStore.updateShares(selectedUserIds.value)
    closeModal()
  }
  catch (error) {
    toast({ type: 'error', message: formatError(error, t('loved.errors.saveFailed')) })
  }
  finally {
    isSaving.value = false
  }
}

watch(() => lovedModalsStore.isShareModalOpen, (isNowOpen) => {
  if (isNowOpen) {
    selectedUserIds.value = [...savedUserIds.value]
  }
})
</script>
