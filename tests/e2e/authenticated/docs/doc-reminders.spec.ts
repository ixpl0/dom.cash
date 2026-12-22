import { test, expect } from '../../fixtures'
import { cleanupUserData } from '../../helpers/auth'
import { createDocumentThroughApi, createFolderThroughApi, setExpiryDateThroughApi } from '../../helpers/docs'
import {
  createPushEndpoint,
  openTodoNotifications,
  readRecordedPushes,
  recordClosedNotifications,
  sendDocRemindersNow,
  stubPushService,
} from '../../helpers/push'
import { waitForHydration } from '../../helpers/wait-for-hydration'
import { toLocalIsoDate } from '../../../../shared/utils/shared/dates'

test.describe('Document reminders', () => {
  test.afterEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test('sends a reminder that opens the document and closes itself there', async ({ page, context, request }) => {
    const endpoint = createPushEndpoint()
    await stubPushService(context, endpoint)
    await recordClosedNotifications(context)
    await page.goto('/todo')
    await waitForHydration(page)
    await openTodoNotifications(page)
    await page.getByTestId('todo-notifications-device-toggle').click()
    await expect(page.getByTestId('todo-notifications-test')).toBeVisible()

    const today = toLocalIsoDate(new Date())
    const folder = await createFolderThroughApi(request, 'Andrew')
    const document = await createDocumentThroughApi(request, folder.id, 'Passport')
    expect(await sendDocRemindersNow(request, today)).toBe(0)

    await setExpiryDateThroughApi(request, document.id, today)
    expect(await sendDocRemindersNow(request, today)).toBe(1)

    const url = `/docs/${folder.id}/${document.id}`
    const tag = document.id.replaceAll('-', '')
    expect(await readRecordedPushes(request, endpoint)).toEqual([{
      title: 'Passport, Andrew',
      body: expect.stringContaining('Expires today'),
      tag,
      url,
      isSilent: true,
    }])

    await page.goto(url)
    await waitForHydration(page)
    await expect(page.getByTestId('docs-document-title')).toHaveText('Passport')
    await expect(page.locator('html')).toHaveAttribute('data-e2e-closed-notification', tag)
  })
})
