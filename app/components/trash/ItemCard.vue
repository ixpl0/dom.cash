<template>
  <article
    class="flex flex-col gap-3 rounded-box bg-base-200/50 p-4 sm:flex-row sm:items-center"
    data-testid="trash-item"
  >
    <div class="flex min-w-0 flex-1 items-start gap-3">
      <img
        v-if="item.kind === 'docs_image'"
        :src="getDocImagePath(item.id, 'thumbnail')"
        :alt="details.title"
        loading="lazy"
        class="h-12 w-12 flex-shrink-0 rounded-lg bg-base-300 object-cover"
        data-testid="trash-item-photo"
      >
      <div
        v-else
        class="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-lg bg-base-300 text-base-content/60"
      >
        <Icon
          :name="details.icon"
          size="22"
        />
      </div>

      <div class="min-w-0 flex-1">
        <h2
          class="line-clamp-3 font-semibold break-words"
          data-testid="trash-item-title"
        >
          {{ details.title }}
        </h2>
        <p
          class="text-sm break-words text-base-content/60"
          data-testid="trash-item-place"
        >
          {{ details.place }}
        </p>
        <p
          class="text-sm break-words text-base-content/60"
          data-testid="trash-item-deletion"
        >
          <ClientOnly>
            {{ deletionText }}
            <template #fallback>
              &nbsp;
            </template>
          </ClientOnly>
        </p>
        <UiShareBadges
          class="mt-1"
          :is-owner="item.isOwner"
          :owner-username="item.ownerUsername"
          :shared-with="[]"
          :author-tooltip="t('trash.owner')"
          shared-with-tooltip=""
        />
      </div>
    </div>

    <div class="flex flex-shrink-0 flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-primary btn-sm"
        :disabled="isBusy"
        data-testid="trash-item-restore"
        @click="handleRestore"
      >
        <span
          v-if="isRestoring"
          class="loading loading-spinner loading-xs"
        />
        <Icon
          v-else
          name="heroicons:arrow-uturn-left"
          size="16"
        />
        {{ t('trash.restore') }}
      </button>
      <button
        v-if="item.isOwner"
        type="button"
        class="btn btn-ghost btn-sm text-error"
        :disabled="isBusy"
        data-testid="trash-item-erase"
        @click="handleErase"
      >
        {{ t('trash.erase.button') }}
      </button>
    </div>
  </article>
</template>

<script setup lang="ts">
import type { TrashItem } from '~~/shared/types/trash'
import { getDocImagePath } from '~~/shared/utils/docs'
import { capitalizeFirstLetter } from '~~/shared/utils/shared/text'

interface Props {
  item: TrashItem
}

interface TrashItemDetails {
  icon: string
  title: string
  place: string
}

const props = defineProps<Props>()

const { restore, erase } = useTrashActions()
const { monthNames } = useMonthNames()
const { t, locale } = useI18n()

const isRestoring = ref(false)
const isErasing = ref(false)

const isBusy = computed(() => isRestoring.value || isErasing.value)

const getDocumentTitle = (title: string): string => title.trim() || t('docs.document.untitled')

const getDetails = (item: TrashItem): TrashItemDetails => {
  switch (item.kind) {
    case 'todo':
      return { icon: 'heroicons:document-text', title: item.content, place: t('trash.places.todo') }
    case 'loved':
      return { icon: 'heroicons:heart', title: item.title, place: t('trash.places.loved') }
    case 'docs_folder':
      return {
        icon: 'heroicons:folder',
        title: item.name,
        place: item.documentCount === 0
          ? t('trash.places.emptyFolder')
          : t('trash.places.docs_folder', { count: item.documentCount }, item.documentCount),
      }
    case 'docs_document':
      return {
        icon: 'heroicons:identification',
        title: getDocumentTitle(item.title),
        place: t('trash.places.docs_document', { folder: item.folderName }),
      }
    case 'docs_image':
      return {
        icon: 'heroicons:photo',
        title: getDocumentTitle(item.documentTitle),
        place: t('trash.places.docs_image', { folder: item.folderName }),
      }
    case 'budget_month':
      return {
        icon: 'heroicons:banknotes',
        title: capitalizeFirstLetter(`${monthNames.value[item.month]} ${item.year}`),
        place: item.entryCount === 0
          ? t('trash.places.emptyMonth')
          : t('trash.places.budget_month', { count: item.entryCount }, item.entryCount),
      }
    default: {
      const exhaustiveCheck: never = item
      return exhaustiveCheck
    }
  }
}

const details = computed(() => getDetails(props.item))

const deletionText = computed(() => {
  const { deletedAt, isDeletedByViewer, deletedByUsername } = props.item
  const date = new Date(deletedAt).toLocaleString(locale.value, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

  if (isDeletedByViewer) {
    return t('trash.deletion.byViewer', { date })
  }
  return deletedByUsername === null
    ? t('trash.deletion.byNobody', { date })
    : t('trash.deletion.byUser', { username: deletedByUsername, date })
})

const handleRestore = async (): Promise<void> => {
  isRestoring.value = true

  try {
    await restore(props.item)
  }
  finally {
    isRestoring.value = false
  }
}

const handleErase = async (): Promise<void> => {
  isErasing.value = true

  try {
    await erase(props.item, details.value.title)
  }
  finally {
    isErasing.value = false
  }
}
</script>
