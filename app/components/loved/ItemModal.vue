<template>
  <UiDialog
    :is-open="isOpen"
    content-class="modal-box overflow-y-auto sm:max-w-lg"
    data-testid="loved-modal"
    :title="isEditing ? t('loved.modal.editTitle') : t('loved.modal.createTitle')"
    close-button-test-id="loved-modal-close"
    @close="requestClose"
  >
    <form
      novalidate
      @submit.prevent="handleSubmit"
    >
      <label class="form-control mb-4 block">
        <span class="label pb-1">
          <span class="label-text">{{ t('loved.modal.titleLabel') }}</span>
        </span>
        <input
          ref="titleInput"
          v-model="form.title"
          type="text"
          class="input input-bordered w-full"
          :maxlength="LOVED_TITLE_MAX_LENGTH"
          :placeholder="t('loved.modal.titlePlaceholder')"
          data-testid="loved-modal-title-input"
        >
      </label>

      <label class="form-control mb-4 block">
        <span class="label pb-1">
          <span class="label-text">{{ t('loved.modal.urlLabel') }}</span>
        </span>
        <input
          v-model="form.url"
          type="url"
          inputmode="url"
          autocomplete="off"
          class="input input-bordered w-full"
          :class="{ 'input-error': isUrlInvalid }"
          :maxlength="LOVED_URL_MAX_LENGTH"
          placeholder="https://"
          data-testid="loved-modal-url-input"
        >
        <span
          v-if="isUrlInvalid"
          class="block pt-1 text-xs text-error"
          data-testid="loved-modal-url-error"
        >
          {{ t('loved.modal.urlInvalid') }}
        </span>
      </label>

      <label class="form-control mb-4 block">
        <span class="label w-full justify-between pb-1">
          <span class="label-text">{{ t('loved.modal.noteLabel') }}</span>
          <span
            v-if="isNoteNearLimit"
            class="label-text-alt"
            :class="{ 'text-error': form.note.length > LOVED_NOTE_MAX_LENGTH }"
            data-testid="loved-modal-note-count"
          >
            {{ form.note.length }} / {{ LOVED_NOTE_MAX_LENGTH }}
          </span>
        </span>
        <textarea
          v-model="form.note"
          class="textarea textarea-bordered h-32 w-full"
          :class="{ 'textarea-error': form.note.length > LOVED_NOTE_MAX_LENGTH }"
          :placeholder="t('loved.modal.notePlaceholder')"
          data-testid="loved-modal-note-input"
        />
      </label>

      <div class="form-control mb-4">
        <span class="label pb-1">
          <span class="label-text">{{ t('loved.modal.tagsLabel') }}</span>
        </span>
        <UiTagInput
          ref="tagInput"
          v-model="form.tags"
          :suggestions="tagSuggestions"
          :max-tags="LOVED_MAX_TAGS"
          :max-length="LOVED_TAG_MAX_LENGTH"
          :normalize="normalizeLovedTag"
        />
      </div>

      <UiShareSelect
        v-if="isOwner"
        v-model="form.sharedWithUserIds"
        class="mb-4"
        :options="shareOptions"
        :label="t('loved.modal.shareLabel')"
        :private-text="t('loved.modal.sharePrivate')"
        :hint="t('loved.modal.shareHint')"
        :empty-hint="t('loved.modal.noConnections')"
      />

      <div class="mt-6 flex justify-end gap-2">
        <button
          type="button"
          class="btn btn-ghost"
          data-testid="loved-modal-cancel-button"
          @click="closeModal"
        >
          {{ t('loved.modal.cancel') }}
        </button>
        <button
          type="submit"
          class="btn btn-primary"
          :disabled="!isValid || isSaving"
          data-testid="loved-modal-save-button"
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
import {
  LOVED_MAX_TAGS,
  LOVED_NOTE_MAX_LENGTH,
  LOVED_TAG_MAX_LENGTH,
  LOVED_TITLE_MAX_LENGTH,
  LOVED_URL_MAX_LENGTH,
  lovedItemFormSchema,
  lovedUrlSchema,
} from '~~/shared/schemas/loved'
import type { LovedParticipant } from '~~/shared/types/loved'
import { normalizeLovedTag, normalizeLovedUrl } from '~~/shared/utils/loved'

interface LovedItemForm {
  title: string
  url: string
  note: string
  tags: string[]
  sharedWithUserIds: string[]
}

const NOTE_COUNT_THRESHOLD = 0.9

const lovedStore = useLovedStore()
const lovedModalsStore = useLovedModalsStore()
const { t } = useI18n()
const { toast } = useToast()
const { formatError } = useServerError()
const { confirmDiscardChanges } = useUnsavedChanges()

const isSaving = ref(false)
const titleInput = ref<HTMLInputElement | null>(null)
const tagInput = ref<{ commitDraft: () => void } | null>(null)

const isOpen = computed(() => lovedModalsStore.itemModal.isOpen)

const editingItem = computed(() => {
  const itemId = lovedModalsStore.itemModal.editingItemId
  return itemId ? lovedStore.getItemById(itemId) ?? null : null
})

const isEditing = computed(() => editingItem.value !== null)
const isOwner = computed(() => editingItem.value?.isOwner ?? true)

const tagSuggestions = computed(() => lovedStore.tagCounts.map(({ tag }) => tag))

const shareOptions = computed<LovedParticipant[]>(() => {
  const connectionIds = new Set(lovedStore.connections.map(({ id }) => id))
  const formerConnections = (editingItem.value?.sharedWith ?? []).filter(participant => !connectionIds.has(participant.id))
  return [...lovedStore.connections, ...formerConnections]
})

const getInitialForm = (): LovedItemForm => ({
  title: editingItem.value?.title ?? '',
  url: editingItem.value?.url ?? '',
  note: editingItem.value?.note ?? '',
  tags: editingItem.value?.tags ?? [],
  sharedWithUserIds: editingItem.value?.sharedWith.map(participant => participant.id) ?? [],
})

const initialForm = ref<LovedItemForm>(getInitialForm())
const form = ref<LovedItemForm>(getInitialForm())

const normalizedUrl = computed(() => normalizeLovedUrl(form.value.url))

const isUrlInvalid = computed(() => normalizedUrl.value !== null && !lovedUrlSchema.safeParse(normalizedUrl.value).success)

const isNoteNearLimit = computed(() => form.value.note.length >= LOVED_NOTE_MAX_LENGTH * NOTE_COUNT_THRESHOLD)

const isValid = computed(() => lovedItemFormSchema.safeParse({
  title: form.value.title,
  url: normalizedUrl.value,
  note: form.value.note,
  tags: form.value.tags,
}).success)

const hasSameValues = (firstValues: readonly string[], secondValues: readonly string[]): boolean =>
  firstValues.length === secondValues.length && firstValues.every(value => secondValues.includes(value))

const hasUnsavedChanges = computed(() =>
  form.value.title !== initialForm.value.title
  || form.value.url !== initialForm.value.url
  || form.value.note !== initialForm.value.note
  || !hasSameValues(form.value.tags, initialForm.value.tags)
  || !hasSameValues(form.value.sharedWithUserIds, initialForm.value.sharedWithUserIds),
)

const closeModal = (): void => {
  lovedModalsStore.closeItemModal()
}

const requestClose = async (): Promise<void> => {
  if (await confirmDiscardChanges(hasUnsavedChanges.value, 'close')) {
    closeModal()
  }
}

const saveItem = async (): Promise<void> => {
  const { title, note, tags, sharedWithUserIds } = form.value
  const url = normalizedUrl.value

  if (editingItem.value) {
    await lovedStore.updateItem(editingItem.value.id, {
      title,
      url,
      note,
      tags,
      ...(isOwner.value ? { sharedWithUserIds } : {}),
    })
    return
  }

  await lovedStore.createItem({
    title,
    url,
    note,
    tags,
    sharedWithUserIds: sharedWithUserIds.length > 0 ? sharedWithUserIds : undefined,
  })
}

const handleSubmit = async (): Promise<void> => {
  tagInput.value?.commitDraft()

  if (!isValid.value || isSaving.value) {
    return
  }

  isSaving.value = true

  try {
    await saveItem()
    closeModal()
  }
  catch (error) {
    toast({ type: 'error', message: formatError(error, t('loved.errors.saveFailed')) })
  }
  finally {
    isSaving.value = false
  }
}

watch(isOpen, (isNowOpen) => {
  if (!isNowOpen) {
    return
  }

  initialForm.value = getInitialForm()
  form.value = getInitialForm()

  nextTick(() => {
    titleInput.value?.focus()
  })
})
</script>
