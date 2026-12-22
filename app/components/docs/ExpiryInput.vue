<template>
  <div>
    <label class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {{ t('docs.document.expiresOnLabel') }}
      <input
        v-model="inputValue"
        type="date"
        class="input input-bordered input-sm w-40"
        :class="{ 'input-error': hasError }"
        :min="DOC_EXPIRY_MIN_DATE"
        :max="DOC_EXPIRY_MAX_DATE"
        data-testid="docs-expiry-input"
      >
    </label>
    <p
      v-if="hasError"
      class="mt-1 text-sm text-error"
      data-testid="docs-expiry-error"
    >
      {{ t('docs.document.expiresOnInvalid', { minYear: getPlainDateYear(DOC_EXPIRY_MIN_DATE), maxYear: getPlainDateYear(DOC_EXPIRY_MAX_DATE) }) }}
    </p>
    <p
      v-else
      class="mt-1 text-xs text-base-content/60"
    >
      {{ t('docs.document.expiresOnHint') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { DOC_EXPIRY_MAX_DATE, DOC_EXPIRY_MIN_DATE } from '~~/shared/schemas/docs'
import { getPlainDateYear } from '~~/shared/utils/shared/dates'

interface Props {
  hasError: boolean
}

defineProps<Props>()

const expiresOn = defineModel<string | null>({ required: true })

const { t } = useI18n()

const inputValue = computed({
  get: () => expiresOn.value ?? '',
  set: (value: string) => {
    expiresOn.value = value === '' ? null : value
  },
})
</script>
