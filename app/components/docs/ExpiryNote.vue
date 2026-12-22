<template>
  <p
    v-if="expiresOn"
    class="flex items-center gap-1 text-sm"
    :class="isExpired ? 'font-medium text-error' : 'text-base-content/60'"
    data-testid="docs-expiry-note"
  >
    <Icon
      v-if="isExpired"
      name="heroicons:exclamation-triangle"
      size="16"
      class="flex-shrink-0"
    />
    {{ text }}
  </p>
</template>

<script setup lang="ts">
import { isDocExpired } from '~~/shared/utils/docs'
import { formatPlainDate } from '~~/shared/utils/shared/dates'

interface Props {
  expiresOn: string | null
}

const props = defineProps<Props>()

const today = useToday()
const { t, locale } = useI18n()

const isExpired = computed(() => isDocExpired(props.expiresOn, today.value))

const text = computed(() => {
  if (props.expiresOn === null) {
    return ''
  }

  const date = formatPlainDate(props.expiresOn, locale.value, { day: 'numeric', month: 'long', year: 'numeric' })
  return isExpired.value ? t('docs.document.expired', { date }) : t('docs.document.validUntil', { date })
})
</script>
