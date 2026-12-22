<template>
  <div
    class="mx-auto max-w-4xl"
    data-testid="trash-page"
  >
    <div class="animate-fade-in-left mb-6">
      <h1 class="text-2xl font-bold">
        {{ t('trash.title') }}
      </h1>
      <p class="mt-1 text-base-content/60">
        {{ t('trash.description', { count: TRASH_KEEP_DAYS }, TRASH_KEEP_DAYS) }}
      </p>
    </div>

    <div
      v-if="trashStore.isLoading"
      class="flex justify-center py-8"
    >
      <span class="loading loading-spinner loading-lg" />
    </div>

    <div
      v-else-if="trashStore.loadError"
      class="alert alert-error"
      data-testid="trash-load-error"
    >
      {{ formatError(trashStore.loadError, t('trash.errors.loadFailed')) }}
    </div>

    <p
      v-else-if="trashStore.items.length === 0"
      class="animate-fade-in-up-delayed-2 mx-auto max-w-md py-8 text-center text-base-content/60"
      data-testid="trash-empty-state"
    >
      {{ t('trash.emptyState') }}
    </p>

    <div
      v-else
      class="animate-fade-in-up-delayed-2 flex flex-col gap-3"
      data-testid="trash-list"
    >
      <TrashItemCard
        v-for="item in trashStore.items"
        :key="item.id"
        :item="item"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { TRASH_KEEP_DAYS } from '~~/shared/schemas/trash'

const trashStore = useTrashStore()
const { t } = useI18n()
const { formatError } = useServerError()
</script>
