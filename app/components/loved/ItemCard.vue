<template>
  <article
    class="rounded-box border-2 border-transparent bg-base-200/50 p-4 transition-colors duration-200 hover:bg-base-200"
    data-testid="loved-card"
  >
    <div class="flex items-start gap-2">
      <h2
        class="min-w-0 flex-1 text-lg font-semibold break-words"
        data-testid="loved-card-title"
      >
        {{ item.title }}
      </h2>
      <div class="-mt-1 -mr-2 flex flex-shrink-0 items-center">
        <button
          type="button"
          class="btn btn-ghost btn-sm btn-square text-base-content/60 hover:text-base-content"
          :aria-label="t('loved.card.edit')"
          :title="t('loved.card.edit')"
          data-testid="loved-card-edit-button"
          @click="lovedModalsStore.openItemModal(item.id)"
        >
          <Icon
            name="heroicons:pencil"
            size="16"
          />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm btn-square text-base-content/60 hover:text-error"
          :aria-label="t('loved.card.delete')"
          :title="t('loved.card.delete')"
          data-testid="loved-card-delete-button"
          @click="handleDelete"
        >
          <Icon
            name="heroicons:trash"
            size="16"
          />
        </button>
      </div>
    </div>

    <a
      v-if="item.url"
      :href="item.url"
      target="_blank"
      rel="noopener noreferrer"
      class="link link-hover link-primary mt-1 inline-flex max-w-full items-center gap-1 text-sm"
      data-testid="loved-card-link"
    >
      <Icon
        name="heroicons:arrow-top-right-on-square"
        size="14"
        class="flex-shrink-0"
      />
      <span class="truncate">{{ urlHost }}</span>
    </a>

    <template v-if="item.note">
      <p
        ref="noteElement"
        class="mt-2 whitespace-pre-wrap break-words text-base-content/80"
        :class="{ 'line-clamp-6': !isNoteExpanded }"
        data-testid="loved-card-note"
      >
        {{ item.note }}
      </p>
      <button
        v-if="isNoteOverflowing || isNoteExpanded"
        type="button"
        class="link link-hover mt-1 text-sm text-base-content/60"
        data-testid="loved-card-note-toggle"
        @click="isNoteExpanded = !isNoteExpanded"
      >
        {{ isNoteExpanded ? t('loved.card.showLess') : t('loved.card.showMore') }}
      </button>
    </template>

    <div
      v-if="item.tags.length > 0"
      class="mt-3 flex flex-wrap gap-1"
    >
      <button
        v-for="tag in item.tags"
        :key="tag"
        type="button"
        class="badge badge-sm cursor-pointer"
        :class="tag === activeTag ? 'badge-primary' : 'badge-ghost'"
        data-testid="loved-card-tag"
        @click="emit('selectTag', tag)"
      >
        #{{ tag }}
      </button>
    </div>

    <UiShareBadges
      class="mt-3"
      :is-owner="item.isOwner"
      :owner-username="item.ownerUsername"
      :shared-with="item.sharedWith"
      :author-tooltip="t('loved.card.author')"
      :shared-with-tooltip="t('loved.card.sharedWith')"
    />
  </article>
</template>

<script setup lang="ts">
import type { LovedItem } from '~~/shared/types/loved'
import { getLovedUrlHost } from '~~/shared/utils/loved'

interface Props {
  item: LovedItem
  activeTag: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  selectTag: [tag: string]
}>()

const lovedStore = useLovedStore()
const lovedModalsStore = useLovedModalsStore()
const { confirm } = useConfirmation()
const { toast } = useToast()
const { t } = useI18n()
const { formatError } = useServerError()

const noteElement = ref<HTMLElement | null>(null)
const isNoteExpanded = ref(false)
const isNoteOverflowing = ref(false)

const urlHost = computed(() => props.item.url ? getLovedUrlHost(props.item.url) : '')

const measureNote = (): void => {
  const element = noteElement.value

  if (element && !isNoteExpanded.value) {
    isNoteOverflowing.value = element.scrollHeight > element.clientHeight + 1
  }
}

const noteObserver = import.meta.client ? new ResizeObserver(measureNote) : null

watch(noteElement, (element, previousElement) => {
  if (previousElement) {
    noteObserver?.unobserve(previousElement)
  }
  if (element) {
    noteObserver?.observe(element)
  }
})

watch([() => props.item.note, isNoteExpanded], () => nextTick(measureNote))

onBeforeUnmount(() => {
  noteObserver?.disconnect()
})

const handleDelete = async (): Promise<void> => {
  const isConfirmed = await confirm({
    title: t('loved.delete.title'),
    message: t('loved.delete.message', { title: props.item.title }),
    variant: 'danger',
    confirmText: t('loved.delete.confirm'),
    icon: 'heroicons:trash',
  })

  if (!isConfirmed) {
    return
  }

  try {
    await lovedStore.deleteItem(props.item.id)
  }
  catch (error) {
    toast({ type: 'error', message: formatError(error, t('loved.errors.deleteFailed')) })
  }
}
</script>
