<template>
  <div>
    <div
      v-for="group in toastGroups"
      :key="group.name"
      class="toast z-[99999] max-w-[calc(100vw-2rem)]"
      :class="group.placeClass"
    >
      <div
        v-for="toast in group.toasts"
        :key="toast.id"
        :class="getToastClass(toast.type)"
        :data-testid="`toast-${toast.type}`"
        class="alert shadow-lg cursor-pointer"
        @click="removeToast(toast.id)"
      >
        <span class="whitespace-normal break-words">{{ toast.message }}</span>
        <button
          v-if="toast.action"
          type="button"
          class="btn btn-sm"
          data-testid="toast-action"
          @click.stop="runAction(toast.id, toast.action)"
        >
          {{ toast.action.label }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ToastAction } from '~/composables/shared/useToast'

const TOAST_CLASSES = {
  success: 'alert-success',
  warning: 'alert-warning',
  error: 'alert-error',
  info: 'alert-info',
} as const

const { toasts, removeToast } = useToast()

const toastGroups = computed(() => [
  {
    name: 'notices',
    placeClass: 'toast-top toast-end',
    toasts: toasts.value.filter(toast => !toast.action),
  },
  {
    name: 'offers',
    placeClass: 'toast-bottom toast-center',
    toasts: toasts.value.filter(toast => toast.action),
  },
])

const getToastClass = (type?: string) => {
  return TOAST_CLASSES[type as keyof typeof TOAST_CLASSES] ?? TOAST_CLASSES.info
}

const runAction = (id: string, action: ToastAction): Promise<void> => {
  removeToast(id)
  return action.run()
}
</script>
