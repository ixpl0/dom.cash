<template>
  <div
    class="form-control"
    data-testid="share-select"
  >
    <template v-if="options.length > 0">
      <span class="label pb-1">
        <span class="label-text">{{ label }}</span>
      </span>
      <div class="flex flex-col gap-2">
        <label
          v-for="option in options"
          :key="option.id"
          class="flex cursor-pointer items-center gap-2"
        >
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            :checked="modelValue.includes(option.id)"
            data-testid="share-select-option"
            @change="toggleOption(option.id)"
          >
          <span class="break-all">{{ option.username }}</span>
        </label>
      </div>
      <span
        v-if="modelValue.length === 0"
        class="pt-1 text-xs text-base-content/60"
      >
        {{ privateText }}
      </span>
    </template>
    <p class="pt-1 text-xs text-base-content/50">
      {{ options.length > 0 ? hint : emptyHint }}
    </p>
  </div>
</template>

<script setup lang="ts">
interface ShareOption {
  id: string
  username: string
}

interface Props {
  modelValue: string[]
  options: readonly ShareOption[]
  label: string
  privateText: string
  hint: string
  emptyHint: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  'update:modelValue': [userIds: string[]]
}>()

const toggleOption = (userId: string): void => {
  emit('update:modelValue', props.modelValue.includes(userId)
    ? props.modelValue.filter(selectedId => selectedId !== userId)
    : [...props.modelValue, userId])
}
</script>
