<template>
  <div class="container mx-auto px-4 py-6">
    <TodoScreen />
  </div>
</template>

<script setup lang="ts">
import { TODO_DIGEST_TAG } from '~~/shared/schemas/push'
import { closeNotifications } from '~/utils/push'

const todoStore = useTodoStore()

await callOnce('todo-page', () => todoStore.load(), { mode: 'navigation' })

onMounted(() => {
  closeNotifications(TODO_DIGEST_TAG).catch((error: unknown) => {
    console.error('Failed to close the task digest notifications', error)
  })
})
</script>
