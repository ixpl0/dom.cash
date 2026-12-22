import type { APIRequestContext } from '@playwright/test'
import { test, expect } from '../../fixtures'
import { cleanupUserData, registerUser } from '../../helpers/auth'
import { acceptConfirmModal, cancelConfirmModal } from '../../helpers/confirmation'
import { createDocumentThroughApi, createFolderThroughApi, uploadImageThroughApi } from '../../helpers/docs'
import { createTestEmail } from '../../helpers/users'
import { waitForHydration } from '../../helpers/wait-for-hydration'

const createThroughApi = async (request: APIRequestContext, path: string, data: object): Promise<string> => {
  const response = await request.post(path, { data })
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { id: string }).id
}

const deleteThroughApi = async (request: APIRequestContext, path: string): Promise<void> => {
  expect((await request.delete(path)).ok()).toBe(true)
}

test.describe('Trash', () => {
  test.afterEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test('opens from the user menu and says when it is empty', async ({ page }) => {
    await page.goto('/')
    await waitForHydration(page)

    await page.getByTestId('user-dropdown').click()
    await page.getByTestId('trash-btn').click()

    await page.waitForURL('/trash')
    await expect(page.getByTestId('trash-page')).toBeVisible()
    await expect(page.getByTestId('trash-empty-state')).toBeVisible()
  })

  test('lists things of every section with the latest deletion first and returns one', async ({ page, request }) => {
    const taskId = await createThroughApi(request, '/api/todo', { content: 'Buy milk' })
    const lovedItemId = await createThroughApi(request, '/api/loved', { title: 'Chianti Classico' })
    const folder = await createFolderThroughApi(request, 'Andrew')
    const document = await createDocumentThroughApi(request, folder.id, 'Passport')
    const monthId = await createThroughApi(request, '/api/budget/months', { year: 2099, month: 8 })
    await deleteThroughApi(request, `/api/todo/${taskId}`)
    await deleteThroughApi(request, `/api/loved/${lovedItemId}`)
    await deleteThroughApi(request, `/api/docs/documents/${document.id}`)
    await deleteThroughApi(request, `/api/budget/months/${monthId}`)

    await page.goto('/trash')
    await waitForHydration(page)
    const titles = page.getByTestId('trash-item-title')
    await expect(titles).toHaveText([/2099/, 'Passport', 'Chianti Classico', 'Buy milk'])

    await page.getByTestId('trash-item').filter({ hasText: 'Chianti Classico' }).getByTestId('trash-item-restore').click()
    await expect(titles).toHaveText([/2099/, 'Passport', 'Buy milk'])
    await expect(page.getByTestId('toast-success')).toBeVisible()

    await page.getByTestId('loved-btn').click()
    await page.waitForURL('/loved')
    await expect(page.getByTestId('loved-card-title')).toHaveText(['Chianti Classico'])
  })

  test('shows a deleted photo and returns it to its document', async ({ page, request }) => {
    const folder = await createFolderThroughApi(request, 'Andrew')
    const document = await createDocumentThroughApi(request, folder.id, 'Passport')
    const { imageId } = await uploadImageThroughApi(request, document.id, 'page-1.png')
    await deleteThroughApi(request, `/api/docs/images/${imageId}`)

    await page.goto('/trash')
    await waitForHydration(page)
    const photo = page.getByTestId('trash-item-photo')
    await expect(photo).toHaveAttribute('src', `/api/docs/images/${imageId}/thumbnail`)
    await expect.poll(() => photo.evaluate(element => element instanceof HTMLImageElement ? element.naturalWidth : 0)).toBeGreaterThan(0)

    await page.getByTestId('trash-item-restore').click()
    await expect(page.getByTestId('trash-empty-state')).toBeVisible()

    await page.goto(`/docs/${folder.id}/${document.id}`)
    await waitForHydration(page)
    await expect(page.getByTestId('docs-photo')).toHaveCount(1)
  })

  test('erases a thing for good only after a question', async ({ page, request }) => {
    const taskId = await createThroughApi(request, '/api/todo', { content: 'Old task' })
    await deleteThroughApi(request, `/api/todo/${taskId}`)
    await page.goto('/trash')
    await waitForHydration(page)

    await page.getByTestId('trash-item-erase').click()
    await expect(page.getByTestId('confirmation-modal')).toContainText('Old task')
    await cancelConfirmModal(page)
    await expect(page.getByTestId('trash-item')).toHaveCount(1)

    await page.getByTestId('trash-item-erase').click()
    await acceptConfirmModal(page)
    await expect(page.getByTestId('trash-empty-state')).toBeVisible()

    const response = await request.post('/api/trash/restore', { data: { kind: 'todo', id: taskId } })
    expect(response.status()).toBe(404)
  })

  test('keeps a deleted month in the trash while the same month exists again', async ({ page, request }) => {
    const monthId = await createThroughApi(request, '/api/budget/months', { year: 2099, month: 8 })
    await deleteThroughApi(request, `/api/budget/months/${monthId}`)
    await createThroughApi(request, '/api/budget/months', { year: 2099, month: 8 })
    await page.goto('/trash')
    await waitForHydration(page)

    await page.getByTestId('trash-item-restore').click()

    await expect(page.getByTestId('toast-error')).toBeVisible()
    await expect(page.getByTestId('trash-item')).toHaveCount(1)
  })

  test('a participant returns a shared task but cannot erase it', async ({ page, request, browser, workerCredentials }) => {
    const friendContext = await browser.newContext()
    const friendPage = await friendContext.newPage()
    const friendEmail = createTestEmail('friend')
    await registerUser(friendPage, friendEmail, 'TestPassword123!')
    const shareResponse = await friendContext.request.post('/api/budget/shares', { data: { username: workerCredentials.email, access: 'read' } })
    expect(shareResponse.ok()).toBe(true)
    const connections = await (await request.get('/api/todo/connections')).json() as Array<{ id: string }>
    const taskId = await createThroughApi(request, '/api/todo', { content: 'Plan the trip', sharedWithUserIds: connections.map(({ id }) => id) })
    await deleteThroughApi(request, `/api/todo/${taskId}`)

    await friendPage.goto('/trash')
    await waitForHydration(friendPage)
    const item = friendPage.getByTestId('trash-item')
    await expect(item.getByTestId('trash-item-title')).toHaveText('Plan the trip')
    await expect(item.getByTestId('share-badges-owner')).toHaveText(workerCredentials.email)
    await expect(item.getByTestId('trash-item-deletion')).toContainText(workerCredentials.email)
    await expect(item.getByTestId('trash-item-erase')).toHaveCount(0)
    const eraseResponse = await friendContext.request.delete(`/api/trash/todo/${taskId}`)
    expect(eraseResponse.status()).toBe(403)

    await item.getByTestId('trash-item-restore').click()
    await expect(friendPage.getByTestId('trash-empty-state')).toBeVisible()

    await page.goto('/todo')
    await waitForHydration(page)
    await expect(page.getByTestId('todo-card-content')).toHaveText(['Plan the trip'])
    await friendContext.close()
  })
})
