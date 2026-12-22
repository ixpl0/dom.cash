import { test, expect } from '../fixtures'
import { cleanupUserData, registerUser } from '../helpers/auth'
import { pressBrowserBack } from '../helpers/back-navigation'
import { initBudget } from '../helpers/budget-setup'
import { returnDeletedItem } from '../helpers/confirmation'
import { createDocumentThroughApi, createFolderThroughApi, uploadImageThroughApi } from '../helpers/docs'
import { createTestEmail } from '../helpers/users'
import { waitForHydration } from '../helpers/wait-for-hydration'

test.describe('Mobile layout', () => {
  test.afterEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test('navigates between pages from the mobile menu', async ({ page }) => {
    await page.goto('/budget')
    await waitForHydration(page)

    await page.getByTestId('mobile-menu-btn').click()
    await page.getByTestId('mobile-todo-btn').click()
    await page.waitForURL('/todo')
    await expect(page.getByTestId('todo-page')).toBeVisible()

    await page.getByTestId('mobile-menu-btn').click()
    await page.getByTestId('mobile-budget-btn').click()
    await page.waitForURL('/budget')

    await page.getByTestId('mobile-menu-btn').click()
    await page.getByTestId('mobile-docs-btn').click()
    await page.waitForURL('/docs')
    await expect(page.getByTestId('docs-page')).toBeVisible()

    await page.getByTestId('mobile-menu-btn').click()
    await page.getByTestId('mobile-loved-btn').click()
    await page.waitForURL('/loved')
    await expect(page.getByTestId('loved-page')).toBeVisible()
  })

  test('opens a section from the tiles of the main page, which fit the screen', async ({ page }) => {
    await page.goto('/')
    await waitForHydration(page)

    await expect(page.getByTestId('home-sections')).toBeVisible()
    for (const key of ['budget', 'todo', 'docs', 'loved']) {
      await expect(page.getByTestId(`home-section-${key}`)).toBeInViewport({ ratio: 1 })
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true)

    await page.getByTestId('home-section-loved').click()
    await page.waitForURL('/loved')
    await expect(page.getByTestId('loved-page')).toBeVisible()

    await page.goBack()
    await page.waitForURL('/')
    await expect(page.getByTestId('home-sections')).toBeVisible()
  })

  test('opens the Claude access window from the mobile menu and closes it with back', async ({ page }) => {
    await page.goto('/budget')
    await waitForHydration(page)

    await page.getByTestId('mobile-menu-btn').click()
    await page.getByTestId('mobile-mcp-btn').click()

    const modal = page.getByTestId('mcp-modal')
    await expect(modal).toBeVisible()
    await expect(page.getByTestId('mobile-mcp-btn')).toBeHidden()
    await expect(modal.getByTestId('mcp-empty-state')).toBeVisible()

    await pressBrowserBack(page)
    await expect(modal).toBeHidden()
    await expect(page).toHaveURL('/budget')
  })

  test('shows a document with its photos and opens a photo full screen', async ({ page, request }) => {
    const folder = await createFolderThroughApi(request, 'Andrew')
    const document = await createDocumentThroughApi(request, folder.id, 'Passport', [{ name: 'Number', value: '45 12 345678' }])
    await uploadImageThroughApi(request, document.id, 'page-1.png')
    await uploadImageThroughApi(request, document.id, 'page-2.png')

    await page.goto(`/docs/${folder.id}/${document.id}`)
    await waitForHydration(page)

    await expect(page.getByTestId('docs-photo')).toHaveCount(2)
    await expect(page.getByTestId('docs-field-value')).toHaveText(['45 12 345678'])
    expect(await page.evaluate(() => window.document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await page.getByTestId('docs-photo-open').first().click()
    const viewer = page.getByTestId('docs-photo-viewer')
    await expect(viewer.getByTestId('docs-photo-viewer-image')).toBeVisible()
    await viewer.getByTestId('docs-photo-viewer-close').click()
    await expect(viewer).not.toBeVisible()
  })

  test('opens the trash from the mobile menu, where long texts fit the screen', async ({ page, request }) => {
    const longText = 'Averyveryverylongwordwithoutasinglespace'.repeat(4)
    const response = await request.post('/api/todo', { data: { content: longText } })
    expect(response.ok()).toBe(true)
    const { id } = await response.json() as { id: string }
    expect((await request.delete(`/api/todo/${id}`)).ok()).toBe(true)

    await page.goto('/budget')
    await waitForHydration(page)
    await page.getByTestId('mobile-menu-btn').click()
    await page.getByTestId('mobile-trash-btn').click()
    await page.waitForURL('/trash')

    const item = page.getByTestId('trash-item')
    await expect(item.getByTestId('trash-item-title')).toHaveText(longText)
    await expect(item.getByTestId('trash-item-restore')).toBeInViewport({ ratio: 1 })
    await expect(item.getByTestId('trash-item-erase')).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('returns a deleted task with the button in the message', async ({ page, request }) => {
    expect((await request.post('/api/todo', { data: { content: 'Buy milk' } })).ok()).toBe(true)
    await page.goto('/todo')
    await waitForHydration(page)

    const card = page.getByTestId('todo-card').filter({ hasText: 'Buy milk' })
    await card.getByTestId('todo-card-delete-button').click()
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId('toast-action')).toBeInViewport({ ratio: 1 })

    await returnDeletedItem(page)
    await expect(card).toBeVisible()
  })

  test('adds an income through the mobile entry card', async ({ page, request }) => {
    const monthResponse = await request.post('/api/budget/months', { data: { year: 2099, month: 0 } })
    expect(monthResponse.ok()).toBe(true)

    await page.goto('/budget')
    await waitForHydration(page)
    await page.getByTestId('incomes-button').first().click()

    const modal = page.getByTestId('entry-modal')
    await expect(modal).toBeVisible()
    await modal.getByTestId('add-entry-button').click()
    await modal.getByTestId('entry-description-input').fill('Salary')
    await modal.getByTestId('entry-amount-input').fill('1500')
    await modal.getByTestId('entry-save-button').click()

    await expect(modal.getByTestId('entry-row')).toHaveCount(1)
    await expect(modal.getByTestId('entry-row')).toContainText('Salary')
  })

  test('a reader opens the entries of a shared month as cards without edit buttons', async ({ browser, page, workerCredentials }) => {
    const ownerContext = await browser.newContext()
    const ownerPage = await ownerContext.newPage()
    const ownerEmail = createTestEmail('owner')
    await registerUser(ownerPage, ownerEmail, 'TestPassword123!')
    await initBudget(ownerPage, 'one-month-with-data')

    const shareResponse = await ownerPage.request.post('/api/budget/shares', { data: { username: workerCredentials.email, access: 'read' } })
    expect(shareResponse.ok()).toBe(true)

    await page.goto(`/budget/${ownerEmail}`)
    await waitForHydration(page)
    await page.getByTestId('expenses-button').first().click()

    const modal = page.getByTestId('entry-modal')
    await expect(modal.getByTestId('entry-row')).toHaveCount(2)
    await expect(modal.getByTestId('entry-edit-button')).toHaveCount(0)
    await expect(modal.getByTestId('add-entry-button')).toHaveCount(0)
    await ownerContext.close()
  })

  test('creates and completes a task', async ({ page }) => {
    await page.goto('/todo')
    await waitForHydration(page)
    await page.getByTestId('todo-add-button').click()

    const modal = page.getByTestId('todo-modal')
    await modal.getByTestId('todo-modal-content-input').fill('Buy milk')
    await modal.getByTestId('todo-modal-save-button').click()
    await expect(modal).not.toBeVisible()

    const checkbox = page.getByTestId('todo-card').filter({ hasText: 'Buy milk' }).getByTestId('todo-card-checkbox')
    await checkbox.click()
    await expect(checkbox).toHaveClass(/is-completed/)
  })
})
