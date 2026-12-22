import { inArray, or, sql } from 'drizzle-orm'
import { useDatabase } from '~~/server/db'
import { appSettings, budgetShare, deletedMonth, docFolder, docFolderShare, emailVerificationCode, entry, lovedItem, lovedItemShare, lovedShare, month, oauthAuthorizationCode, oauthGrant, plan, pushSubscription, session, todo, todoDigestSettings, todoShare, user } from '~~/server/db/schema'
import { deleteFolderFiles } from '~~/server/services/docs/folders'
import { secureLog } from '~~/server/utils/secure-logger'
import { isTestMode } from '~~/server/utils/test-mode'

const TEST_EMAIL_PATTERN = 'test_*@example.com'

export default defineEventHandler(async (event) => {
  if (!isTestMode()) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Not found',
    })
  }

  const db = useDatabase(event)
  const isTestUser = sql`${user.username} GLOB ${TEST_EMAIL_PATTERN}`
  const testUserIds = db.select({ id: user.id }).from(user).where(isTestUser)
  const testMonthIds = db.select({ id: month.id }).from(month).where(inArray(month.userId, testUserIds))
  const testTodoIds = db.select({ id: todo.id }).from(todo).where(inArray(todo.userId, testUserIds))
  const testFolderIds = db.select({ id: docFolder.id }).from(docFolder).where(inArray(docFolder.userId, testUserIds))
  const testLovedItemIds = db.select({ id: lovedItem.id }).from(lovedItem).where(inArray(lovedItem.userId, testUserIds))

  try {
    const folderIds = (await db.select({ id: docFolder.id }).from(docFolder).where(inArray(docFolder.userId, testUserIds)))
      .map(({ id }) => id)

    await db.batch([
      db.delete(docFolderShare).where(or(inArray(docFolderShare.folderId, testFolderIds), inArray(docFolderShare.sharedWithId, testUserIds))),
      db.delete(docFolder).where(inArray(docFolder.userId, testUserIds)),
      db.delete(entry).where(inArray(entry.monthId, testMonthIds)),
      db.delete(month).where(inArray(month.userId, testUserIds)),
      db.delete(plan).where(inArray(plan.userId, testUserIds)),
      db.delete(deletedMonth).where(inArray(deletedMonth.userId, testUserIds)),
      db.delete(todoShare).where(or(inArray(todoShare.todoId, testTodoIds), inArray(todoShare.sharedWithId, testUserIds))),
      db.delete(todo).where(inArray(todo.userId, testUserIds)),
      db.delete(lovedItemShare).where(or(inArray(lovedItemShare.itemId, testLovedItemIds), inArray(lovedItemShare.sharedWithId, testUserIds))),
      db.delete(lovedItem).where(inArray(lovedItem.userId, testUserIds)),
      db.delete(lovedShare).where(or(inArray(lovedShare.ownerId, testUserIds), inArray(lovedShare.sharedWithId, testUserIds))),
      db.delete(budgetShare).where(or(inArray(budgetShare.ownerId, testUserIds), inArray(budgetShare.sharedWithId, testUserIds))),
      db.delete(pushSubscription).where(inArray(pushSubscription.userId, testUserIds)),
      db.delete(todoDigestSettings).where(inArray(todoDigestSettings.userId, testUserIds)),
      db.delete(session).where(inArray(session.userId, testUserIds)),
      db.delete(oauthGrant).where(inArray(oauthGrant.userId, testUserIds)),
      db.delete(oauthAuthorizationCode).where(inArray(oauthAuthorizationCode.userId, testUserIds)),
      db.delete(emailVerificationCode).where(sql`${emailVerificationCode.email} GLOB ${TEST_EMAIL_PATTERN}`),
      db.delete(user).where(isTestUser),
      db.delete(appSettings),
    ])
    await deleteFolderFiles(folderIds, event)

    return { message: 'Test data cleaned up successfully' }
  }
  catch (error) {
    secureLog.error('Test data cleanup failed:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to cleanup test data',
    })
  }
})
