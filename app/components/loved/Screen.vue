<template>
  <div data-testid="loved-page">
    <div class="mb-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="animate-fade-in-left flex items-center gap-2">
        <h1 class="text-2xl font-bold">
          {{ t('loved.title') }}
        </h1>
        <div
          v-if="lovedStore.data"
          class="indicator"
        >
          <span
            v-if="lovedStore.sharedWith.length > 0"
            class="indicator-item badge badge-primary badge-xs"
            data-testid="loved-share-count"
          >
            {{ lovedStore.sharedWith.length }}
          </span>
          <button
            type="button"
            class="btn btn-ghost btn-sm btn-square"
            :title="shareButtonTitle"
            :aria-label="shareButtonTitle"
            data-testid="loved-share-button"
            @click="lovedModalsStore.openShareModal()"
          >
            <Icon
              :name="lovedStore.sharedWith.length > 0 ? 'heroicons:users' : 'heroicons:user-plus'"
              size="20"
            />
          </button>
        </div>
      </div>

      <div class="animate-fade-in-right-delayed flex items-center gap-2">
        <label class="input input-bordered flex flex-1 items-center gap-2 sm:w-64 sm:flex-none">
          <Icon
            name="heroicons:magnifying-glass"
            size="16"
            class="flex-shrink-0 opacity-50"
          />
          <input
            v-model="searchQuery"
            type="search"
            class="grow"
            :placeholder="t('loved.search')"
            :aria-label="t('loved.search')"
            data-testid="loved-search-input"
          >
        </label>

        <button
          class="btn btn-primary"
          data-testid="loved-add-button"
          @click="lovedModalsStore.openItemModal()"
        >
          <Icon
            name="heroicons:plus"
            size="20"
          />
          {{ t('loved.addNew') }}
        </button>
      </div>
    </div>

    <div
      v-if="lovedStore.isLoading"
      class="flex justify-center py-8"
    >
      <span class="loading loading-spinner loading-lg" />
    </div>

    <div
      v-else-if="lovedStore.loadError"
      class="alert alert-error"
    >
      {{ formatError(lovedStore.loadError, t('loved.errors.loadFailed')) }}
    </div>

    <div
      v-else
      class="animate-fade-in-up-delayed-2"
    >
      <div
        v-if="lovedStore.tagCounts.length > 0"
        class="mb-6 flex flex-wrap gap-2"
        data-testid="loved-tag-filter"
      >
        <button
          type="button"
          class="btn btn-sm rounded-full"
          :class="activeTag === null ? 'btn-primary' : 'btn-ghost bg-base-200'"
          :aria-pressed="activeTag === null"
          data-testid="loved-tag-filter-all"
          @click="selectTag(null)"
        >
          {{ t('loved.allTags') }}
        </button>
        <button
          v-for="{ tag, count } in lovedStore.tagCounts"
          :key="tag"
          type="button"
          class="btn btn-sm rounded-full"
          :class="activeTag === tag ? 'btn-primary' : 'btn-ghost bg-base-200'"
          :aria-pressed="activeTag === tag"
          data-testid="loved-tag-filter-option"
          @click="selectTag(tag)"
        >
          #{{ tag }}
          <span class="opacity-60">{{ count }}</span>
        </button>
      </div>

      <div data-testid="loved-list">
        <div class="columns-1 gap-4 md:columns-2 xl:columns-3">
          <div
            v-for="item in visibleItems"
            :key="item.id"
            class="mb-4 break-inside-avoid"
          >
            <LovedItemCard
              :item="item"
              :active-tag="activeTag"
              @select-tag="selectTag"
            />
          </div>
        </div>

        <p
          v-if="visibleItems.length === 0"
          class="mx-auto max-w-md py-8 text-center text-base-content/60"
          data-testid="loved-empty-state"
        >
          {{ lovedStore.items.length === 0 ? t('loved.emptyState') : t('loved.nothingFound') }}
        </p>
      </div>
    </div>

    <LovedItemModal />
    <LovedShareModal />
  </div>
</template>

<script setup lang="ts">
import { filterLovedItems } from '~~/shared/utils/loved'

const lovedStore = useLovedStore()
const lovedModalsStore = useLovedModalsStore()
const { t } = useI18n()
const { formatError } = useServerError()

const searchQuery = ref('')
const selectedTag = ref<string | null>(null)

const activeTag = computed((): string | null =>
  lovedStore.tagCounts.some(({ tag }) => tag === selectedTag.value) ? selectedTag.value : null,
)

const shareButtonTitle = computed(() => lovedStore.sharedWith.length > 0
  ? t('loved.share.sharedWith', { usernames: lovedStore.sharedWith.map(({ username }) => username).join(', ') })
  : t('loved.share.open'))

const visibleItems = computed(() =>
  filterLovedItems(lovedStore.items, { tag: activeTag.value, query: searchQuery.value }),
)

const selectTag = (tag: string | null): void => {
  selectedTag.value = tag === activeTag.value ? null : tag
}
</script>
