<template>
  <div>
    <div
      class="input input-bordered flex h-auto min-h-10 w-full cursor-text flex-wrap items-center gap-1 py-1.5"
      data-testid="tag-input"
      @click="focusInput"
    >
      <span
        v-for="tag in modelValue"
        :key="tag"
        class="badge badge-neutral gap-1"
        data-testid="tag-input-chip"
      >
        #{{ tag }}
        <button
          type="button"
          class="-mr-1 flex rounded-full opacity-70 hover:opacity-100"
          :aria-label="t('tagInput.remove', { tag })"
          data-testid="tag-input-remove"
          @click.stop="removeTag(tag)"
        >
          <Icon
            name="heroicons:x-mark"
            size="12"
          />
        </button>
      </span>
      <input
        v-if="canAddMore"
        ref="inputElement"
        v-model="draft"
        type="text"
        class="min-w-28 flex-1 bg-transparent outline-none"
        :maxlength="maxLength"
        :placeholder="modelValue.length === 0 ? t('tagInput.placeholder') : ''"
        :aria-label="t('tagInput.placeholder')"
        autocomplete="off"
        enterkeyhint="done"
        data-testid="tag-input-field"
        @keydown="handleKeydown"
        @input="handleInput"
      >
    </div>

    <div
      v-if="visibleSuggestions.length > 0"
      class="mt-2 flex flex-wrap gap-1"
      data-testid="tag-input-suggestions"
    >
      <button
        v-for="tag in visibleSuggestions"
        :key="tag"
        type="button"
        class="badge badge-outline cursor-pointer gap-1 hover:badge-primary"
        data-testid="tag-input-suggestion"
        @mousedown.prevent
        @click="addTag(tag)"
      >
        <Icon
          name="heroicons:plus"
          size="10"
        />
        {{ tag }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
interface Props {
  modelValue: string[]
  suggestions?: string[]
  maxTags: number
  maxLength: number
  normalize?: (tag: string) => string
}

const props = withDefaults(defineProps<Props>(), {
  suggestions: () => [],
  normalize: (tag: string) => tag.trim(),
})

const emit = defineEmits<{
  'update:modelValue': [tags: string[]]
}>()

const MAX_SUGGESTIONS = 12
const TAG_SEPARATOR = ','

const { t } = useI18n()

const draft = ref('')
const inputElement = ref<HTMLInputElement | null>(null)

const canAddMore = computed(() => props.modelValue.length < props.maxTags)

const visibleSuggestions = computed((): string[] => {
  if (!canAddMore.value) {
    return []
  }

  const typedText = props.normalize(draft.value)

  return props.suggestions
    .filter(tag => !props.modelValue.includes(tag) && tag.includes(typedText))
    .slice(0, MAX_SUGGESTIONS)
})

const focusInput = (): void => {
  inputElement.value?.focus()
}

const addTags = (rawTags: readonly string[]): void => {
  const addedTags = rawTags
    .map(props.normalize)
    .filter(tag => tag.length > 0)
    .reduce<string[]>((tags, tag) => tags.includes(tag) ? tags : [...tags, tag], [...props.modelValue])
    .slice(0, props.maxTags)

  if (addedTags.length !== props.modelValue.length) {
    emit('update:modelValue', addedTags)
  }
}

const addTag = (tag: string): void => {
  addTags([tag])
  draft.value = ''
}

const commitDraft = (): void => {
  if (draft.value.trim() !== '') {
    addTag(draft.value)
  }
}

const removeTag = (removedTag: string): void => {
  emit('update:modelValue', props.modelValue.filter(tag => tag !== removedTag))
  nextTick(focusInput)
}

const handleInput = (): void => {
  if (!draft.value.includes(TAG_SEPARATOR)) {
    return
  }

  const parts = draft.value.split(TAG_SEPARATOR)
  addTags(parts.slice(0, -1))
  draft.value = parts.at(-1) ?? ''
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.isComposing) {
    return
  }

  if (event.key === 'Enter' && draft.value.trim() !== '') {
    event.preventDefault()
    commitDraft()
    return
  }

  if (event.key === 'Backspace' && draft.value === '' && props.modelValue.length > 0) {
    emit('update:modelValue', props.modelValue.slice(0, -1))
  }
}

defineExpose({ commitDraft })
</script>
