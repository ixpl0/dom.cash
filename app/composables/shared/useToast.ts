import { readonly } from 'vue'

export interface ToastAction {
  label: string
  run: () => Promise<void>
}

export interface ToastMessage {
  id: string
  type?: 'info' | 'success' | 'warning' | 'error'
  message: string
  timeout?: number
  action?: ToastAction
}

export const useToast = () => {
  const toasts = useState<ToastMessage[]>('toast.messages', () => [])

  const addToast = (options: Omit<ToastMessage, 'id'>) => {
    const id = crypto.randomUUID()
    const newToast: ToastMessage = {
      id,
      type: options.type ?? 'warning',
      message: options.message,
      timeout: options.timeout ?? 7000,
      action: options.action,
    }

    toasts.value = [...toasts.value, newToast]

    const timeout = newToast.timeout
    if (timeout && timeout > 0) {
      setTimeout(() => {
        removeToast(id)
      }, timeout)
    }

    return id
  }

  const removeToast = (id: string) => {
    toasts.value = toasts.value.filter(toastMessage => toastMessage.id !== id)
  }

  const toast = (options: Omit<ToastMessage, 'id'>) => {
    return addToast(options)
  }

  return {
    toasts: readonly(toasts),
    toast,
    removeToast,
  }
}
