import { and, eq, lt, lte, or, sql } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { useDatabase } from '~~/server/db'
import { user } from '~~/server/db/schema'
import { ERROR_KEYS } from '~~/shared/utils/shared/error-keys'

export const MAX_FAILED_SIGN_INS = 5
export const SIGN_IN_PAUSE_MINUTES = 15

const SIGN_IN_PAUSE_MILLISECONDS = SIGN_IN_PAUSE_MINUTES * 60 * 1000

export const NO_FAILED_SIGN_INS = { failedSignInCount: 0, lastFailedSignInAt: null } as const

export const claimSignInAttempt = async (userId: string, now: Date, event: H3Event): Promise<void> => {
  const isLastFailureOld = lte(user.lastFailedSignInAt, new Date(now.getTime() - SIGN_IN_PAUSE_MILLISECONDS))

  const [attempt] = await useDatabase(event)
    .update(user)
    .set({
      failedSignInCount: sql`CASE WHEN ${isLastFailureOld} THEN 1 ELSE ${user.failedSignInCount} + 1 END`,
      lastFailedSignInAt: now,
    })
    .where(and(
      eq(user.id, userId),
      or(lt(user.failedSignInCount, MAX_FAILED_SIGN_INS), isLastFailureOld),
    ))
    .returning({ id: user.id })

  if (!attempt) {
    throw createError({ statusCode: 429, message: ERROR_KEYS.SIGN_IN_PAUSED })
  }
}

export const clearFailedSignIns = async (userId: string, event: H3Event): Promise<void> => {
  await useDatabase(event)
    .update(user)
    .set(NO_FAILED_SIGN_INS)
    .where(eq(user.id, userId))
}
