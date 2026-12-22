<template>
  <div class="container mx-auto px-4 py-6">
    <DocsDocumentScreen
      :folder-id="folderId"
      :document-id="documentId"
    />
  </div>
</template>

<script setup lang="ts">
import { getDocReminderTag } from '~~/shared/utils/docs'
import { closeNotifications } from '~/utils/push'
import { readRouteParam } from '~/utils/route-params'

const route = useRoute()
const docsStore = useDocsStore()

const folderId = readRouteParam(route.params.folderId)
const documentId = readRouteParam(route.params.documentId)

await callOnce('docs-document-page', () => docsStore.loadFolder(folderId), { mode: 'navigation' })

onMounted(() => {
  closeNotifications(getDocReminderTag(documentId)).catch((error: unknown) => {
    console.error('Failed to close the document reminder', error)
  })
})
</script>
