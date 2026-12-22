<template>
  <div class="container mx-auto px-4 py-6">
    <TrashScreen />
  </div>
</template>

<script setup lang="ts">
const trashStore = useTrashStore()

await callOnce('trash-page', () => trashStore.load(), { mode: 'navigation' })
</script>
