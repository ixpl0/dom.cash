import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { useDatabase, type Database } from '~~/server/db'
import { budgetShare, deletedEntry, deletedMonth, entry, month, plan, user } from '~~/server/db/schema'
import { convertPlansToCurrency } from '~~/server/services/budget/currency'
import { sendNotification } from '~~/server/services/notifications'
import { assertTrashItemOwner, createNotInTrashError, deletingUser, isInTrash, toTrashItemOrigin } from '~~/server/services/trash/common'
import { isUniqueConstraintError } from '~~/server/utils/database-errors'
import type { User } from '~~/shared/types'
import { MONTH_KEYS } from '~~/shared/types/i18n'
import type { DeletedMonth } from '~~/shared/types/trash'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

const canChangeBudget = (db: Database, viewerId: string) => or(
  eq(deletedMonth.userId, viewerId),
  inArray(
    deletedMonth.userId,
    db
      .select({ ownerId: budgetShare.ownerId })
      .from(budgetShare)
      .where(and(eq(budgetShare.sharedWithId, viewerId), eq(budgetShare.access, 'write'))),
  ),
)

const findDeletedMonth = async (monthId: string, viewerId: string, event: H3Event) => {
  const db = useDatabase(event)
  const [found] = await db
    .select({ monthRow: deletedMonth, mainCurrency: user.mainCurrency })
    .from(deletedMonth)
    .innerJoin(user, eq(deletedMonth.userId, user.id))
    .where(and(eq(deletedMonth.id, monthId), isInTrash(deletedMonth.deletedAt), canChangeBudget(db, viewerId)))
    .limit(1)

  if (!found) {
    throw createNotInTrashError()
  }

  return found
}

export const listDeletedMonths = async (viewerId: string, event: H3Event): Promise<DeletedMonth[]> => {
  const db = useDatabase(event)
  const monthRows = await db
    .select({
      id: deletedMonth.id,
      year: deletedMonth.year,
      month: deletedMonth.month,
      entryCount: db.$count(deletedEntry, eq(deletedEntry.monthId, deletedMonth.id)),
      ownerId: deletedMonth.userId,
      ownerUsername: user.username,
      deletedAt: deletedMonth.deletedAt,
      deletedById: deletedMonth.deletedById,
      deletedByUsername: deletingUser.username,
    })
    .from(deletedMonth)
    .innerJoin(user, eq(deletedMonth.userId, user.id))
    .leftJoin(deletingUser, eq(deletedMonth.deletedById, deletingUser.id))
    .where(and(isInTrash(deletedMonth.deletedAt), canChangeBudget(db, viewerId)))

  return monthRows.map(monthRow => ({
    ...toTrashItemOrigin(monthRow, viewerId),
    kind: 'budget_month',
    year: monthRow.year,
    month: monthRow.month,
    entryCount: monthRow.entryCount,
  }))
}

export const restoreMonth = async (actor: User, monthId: string, event: H3Event): Promise<void> => {
  const { monthRow, mainCurrency } = await findDeletedMonth(monthId, actor.id, event)
  const [convertedPlan] = await convertPlansToCurrency([monthRow], monthRow.planCurrency, mainCurrency, event)
  const db = useDatabase(event)

  try {
    const [, , , erasedRows] = await db.batch([
      db.insert(month).select(db
        .select({ id: deletedMonth.id, userId: deletedMonth.userId, year: deletedMonth.year, month: deletedMonth.month })
        .from(deletedMonth)
        .where(eq(deletedMonth.id, monthId))),
      db.insert(entry).select(db
        .select({
          id: deletedEntry.id,
          monthId: deletedEntry.monthId,
          kind: deletedEntry.kind,
          description: deletedEntry.description,
          amount: deletedEntry.amount,
          currency: deletedEntry.currency,
          date: deletedEntry.date,
          isOptional: deletedEntry.isOptional,
        })
        .from(deletedEntry)
        .where(eq(deletedEntry.monthId, monthId))
        .orderBy(sql`${deletedEntry}.rowid`)),
      db.insert(plan).select(db
        .select({
          id: sql<string>`${deletedMonth.planId}`.as('id'),
          userId: deletedMonth.userId,
          year: deletedMonth.year,
          month: deletedMonth.month,
          plannedBalanceChange: sql<number | null>`${convertedPlan?.plannedBalanceChange ?? null}`.as('planned_balance_change'),
          comment: deletedMonth.planComment,
        })
        .from(deletedMonth)
        .where(and(eq(deletedMonth.id, monthId), isNotNull(deletedMonth.planId))))
        .onConflictDoNothing(),
      db.delete(deletedMonth).where(eq(deletedMonth.id, monthId)).returning({ id: deletedMonth.id }),
    ])

    if (erasedRows.length === 0) {
      throw createNotInTrashError()
    }
  }
  catch (error) {
    if (isUniqueConstraintError(error)) {
      throw createError({
        statusCode: 409,
        message: ERROR_KEYS.TRASH_MONTH_EXISTS,
      })
    }
    throw error
  }

  await sendNotification(event, {
    sourceUserId: actor.id,
    budgetOwnerId: monthRow.userId,
    type: 'budget_month_restored',
    params: { username: actor.username, month: MONTH_KEYS[monthRow.month], year: monthRow.year },
  })
}

export const eraseMonth = async (actor: User, monthId: string, event: H3Event): Promise<void> => {
  const { monthRow } = await findDeletedMonth(monthId, actor.id, event)
  assertTrashItemOwner(monthRow.userId, actor.id)

  await useDatabase(event).delete(deletedMonth).where(eq(deletedMonth.id, monthId))
}
