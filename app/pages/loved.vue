<template>
  <div class="container mx-auto px-4 py-6">
    <LovedScreen />
  </div>
</template>

<script setup lang="ts">
const lovedStore = useLovedStore()

await callOnce('loved-page', () => lovedStore.load(), { mode: 'navigation' })
</script>
