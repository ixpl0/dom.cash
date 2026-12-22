import type { RecurrencePattern } from '~~/shared/types/recurrence'
import type { TodoListItem } from '~~/shared/types/todo'
import { calculateInitialDate, formatDateForDb } from '~~/shared/utils/recurrence'
import { getPlainDate } from '~~/shared/utils/shared/dates'

export const isTodoOverdue = ({ plannedDate, isCompleted }: Pick<TodoListItem, 'plannedDate' | 'isCompleted'>, today: string | null): boolean =>
  today !== null && !isCompleted && plannedDate !== null && getPlainDate(plannedDate) <= today

export const getSeenPlannedDate = ({ plannedDate }: Pick<TodoListItem, 'plannedDate'>): string | null =>
  plannedDate === null ? null : getPlainDate(plannedDate)

export const toPlannedDate = (day: string | null, recurrence: RecurrencePattern | null): string | null => {
  if (recurrence) {
    return formatDateForDb(calculateInitialDate(recurrence, day === null ? null : new Date(`${day}T00:00`)))
  }

  return day === null ? null : `${day}T00:00`
}
