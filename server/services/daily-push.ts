import { and, eq, exists, isNull, ne, or } from 'drizzle-orm'
import type { Database } from '~~/server/db'
import { pushSubscription, todoDigestSettings, type TodoDigestSettingsRow } from '~~/server/db/schema'
import { deleteGoneSubscriptions, type PushDeliveryResult } from '~~/server/services/push'
import { getZonedTime, type ZonedTime } from '~~/shared/utils/shared/time-zones'

export interface DailyPushRunResult {
  userCount: number
  deliveredCount: number
  goneCount: number
}

export interface DailyPush {
  claimColumn: 'lastSentDate' | 'lastDocsDate'
  maxUsersPerRun: number
  isDue: (settings: TodoDigestSettingsRow, zonedTime: ZonedTime) => boolean
  getClaimChanges: (settings: TodoDigestSettingsRow, today: string) => Partial<TodoDigestSettingsRow>
  deliver: (settings: TodoDigestSettingsRow, today: string) => Promise<PushDeliveryResult>
}

interface DueUser {
  settings: TodoDigestSettingsRow
  today: string
}

const readZonedTime = (now: Date, timeZone: string): ZonedTime | null => {
  try {
    return getZonedTime(now, timeZone)
  }
  catch {
    return null
  }
}

const findDueUsers = async (database: Database, now: Date, { isDue, maxUsersPerRun }: DailyPush): Promise<DueUser[]> => {
  const candidates = await database
    .select()
    .from(todoDigestSettings)
    .where(exists(database
      .select({ id: pushSubscription.id })
      .from(pushSubscription)
      .where(eq(pushSubscription.userId, todoDigestSettings.userId))))

  return candidates
    .flatMap((settings) => {
      const zonedTime = readZonedTime(now, settings.timeZone)
      return zonedTime && isDue(settings, zonedTime) ? [{ settings, today: zonedTime.date }] : []
    })
    .slice(0, maxUsersPerRun)
}

const claimDay = async (database: Database, dueUsers: readonly DueUser[], { claimColumn, getClaimChanges }: DailyPush): Promise<DueUser[]> => {
  const claimedDate = todoDigestSettings[claimColumn]
  const [firstClaim, ...otherClaims] = dueUsers.map(({ settings, today }) => database
    .update(todoDigestSettings)
    .set(getClaimChanges(settings, today))
    .where(and(
      eq(todoDigestSettings.userId, settings.userId),
      or(isNull(claimedDate), ne(claimedDate, today)),
    ))
    .returning({ userId: todoDigestSettings.userId }))

  if (!firstClaim) {
    return []
  }

  const claimedUserIds = new Set((await database.batch([firstClaim, ...otherClaims])).flat().map(({ userId }) => userId))

  return dueUsers.filter(({ settings }) => claimedUserIds.has(settings.userId))
}

export const runDailyPush = async (database: Database, now: Date, dailyPush: DailyPush): Promise<DailyPushRunResult> => {
  const claimedUsers = await claimDay(database, await findDueUsers(database, now, dailyPush), dailyPush)
  const results = await Promise.all(claimedUsers.map(({ settings, today }) => dailyPush.deliver(settings, today)))
  const goneIds = results.flatMap(result => result.goneIds)

  await deleteGoneSubscriptions(goneIds, database)

  return {
    userCount: claimedUsers.length,
    deliveredCount: results.reduce((total, result) => total + result.deliveredCount, 0),
    goneCount: goneIds.length,
  }
}
