<template>
  <article
    class="relative rounded-box border-2 bg-base-200/50 p-4 transition-colors duration-200 hover:bg-base-200"
    :class="isDocExpired(document.expiresOn, today) ? 'border-error' : 'border-transparent hover:border-base-300'"
    data-testid="docs-document-card"
  >
    <div class="flex items-start justify-between gap-2">
      <NuxtLink
        :to="`/docs/${document.folderId}/${document.id}`"
        class="min-w-0 text-lg font-semibold break-words after:absolute after:inset-0 after:content-['']"
        data-testid="docs-document-card-title"
      >
        {{ getDocumentTitle(document.title) }}
      </NuxtLink>
      <button
        v-if="document.fields.length > 0"
        type="button"
        class="btn btn-ghost btn-sm btn-square relative z-10 -mr-2 flex-shrink-0 text-base-content/60 hover:text-base-content"
        :aria-label="t('docs.document.copyAll')"
        :title="t('docs.document.copyAll')"
        data-testid="docs-document-card-copy-all"
        @click="copyAllFields(document)"
      >
        <Icon
          name="heroicons:clipboard-document-list"
          size="18"
        />
      </button>
    </div>

    <DocsFieldList
      v-if="mainField"
      class="relative z-10 mt-1"
      :fields="[mainField]"
    />

    <DocsExpiryNote
      class="mt-2"
      :expires-on="document.expiresOn"
    />

    <div
      v-if="document.images.length > 0"
      class="relative z-10 mt-3 flex w-fit max-w-full gap-2 overflow-x-auto pb-1"
      data-testid="docs-document-card-photos"
    >
      <button
        v-for="image in document.images"
        :key="image.id"
        type="button"
        class="h-20 max-w-40 flex-shrink-0 cursor-pointer overflow-hidden rounded-lg bg-base-300 transition-opacity duration-200 hover:opacity-80"
        :style="{ aspectRatio: getImageAspectRatio(image) }"
        :aria-label="image.fileName"
        data-testid="docs-document-card-photo"
        @click="docsModalsStore.openPhotoViewer(document.id, image.id)"
      >
        <img
          :src="getDocImagePath(image.id, 'thumbnail')"
          :alt="image.fileName"
          loading="lazy"
          class="h-full w-full object-contain"
        >
      </button>
    </div>

    <DocsActivityStatus
      class="mt-3"
      :document-id="document.id"
    />
  </article>
</template>

<script setup lang="ts">
import type { DocDocument, DocImage } from '~~/shared/types/docs'
import { getDocImagePath, isDocExpired } from '~~/shared/utils/docs'

interface Props {
  document: DocDocument
}

const props = defineProps<Props>()

const docsModalsStore = useDocsModalsStore()
const { copyAllFields, getDocumentTitle } = useDocsActions()
const today = useToday()
const { t } = useI18n()

const mainField = computed(() => props.document.fields.find(({ value }) => value !== ''))

const getImageAspectRatio = ({ width, height }: DocImage): string =>
  width && height ? `${width} / ${height}` : '1'
</script>
