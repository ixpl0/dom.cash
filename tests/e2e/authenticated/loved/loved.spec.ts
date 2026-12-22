import type { APIRequestContext } from '@playwright/test'
import { test, expect } from '../../fixtures'
import { cleanupUserData, registerUser } from '../../helpers/auth'
import { returnDeletedItem } from '../../helpers/confirmation'
import { createTestEmail } from '../../helpers/users'
import { waitForHydration } from '../../helpers/wait-for-hydration'

interface LovedItemPayload {
  title: string
  url?: string
  note?: string
  tags?: string[]
}

const createLovedItemThroughApi = async (request: APIRequestContext, payload: LovedItemPayload): Promise<void> => {
  const response = await request.post('/api/loved', { data: payload })
  expect(response.ok()).toBe(true)
}

test.describe('Loved page', () => {
  test.afterEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test('adds a thing with a link, a note and tags', async ({ page }) => {
    await page.goto('/loved')
    await waitForHydration(page)
    await expect(page.getByTestId('loved-empty-state')).toBeVisible()

    await page.getByTestId('loved-add-button').click()
    const modal = page.getByTestId('loved-modal')
    await expect(modal).toBeVisible()

    await modal.getByTestId('loved-modal-title-input').fill('Pizza Margherita')
    await modal.getByTestId('loved-modal-url-input').fill('ozon.ru/product/123')
    await modal.getByTestId('loved-modal-note-input').fill('Dough overnight\nMozzarella and basil')
    const tagField = modal.getByTestId('tag-input-field')
    await tagField.fill('#Recipe')
    await tagField.press('Enter')
    await tagField.fill('italian,')
    await expect(modal.getByTestId('tag-input-chip')).toHaveText(['#recipe', '#italian'])
    await expect(modal).toBeVisible()

    await modal.getByTestId('loved-modal-save-button').click()
    await expect(modal).not.toBeVisible()

    const card = page.getByTestId('loved-card').filter({ hasText: 'Pizza Margherita' })
    const link = card.getByTestId('loved-card-link')
    await expect(link).toHaveText('ozon.ru')
    await expect(link).toHaveAttribute('href', 'https://ozon.ru/product/123')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(card.getByTestId('loved-card-note')).toHaveText('Dough overnight\nMozzarella and basil')
    await expect(card.getByTestId('loved-card-tag')).toHaveText(['#recipe', '#italian'])
    await expect(page.getByTestId('loved-empty-state')).not.toBeVisible()

    await page.reload()
    await waitForHydration(page)
    await expect(page.getByTestId('loved-card').filter({ hasText: 'Pizza Margherita' }).getByTestId('loved-card-tag')).toHaveText(['#recipe', '#italian'])
  })

  test('keeps the tag being typed when saving and refuses a link that is not a web address', async ({ page }) => {
    await page.goto('/loved')
    await waitForHydration(page)

    await page.getByTestId('loved-add-button').click()
    const modal = page.getByTestId('loved-modal')
    const saveButton = modal.getByTestId('loved-modal-save-button')
    await expect(saveButton).toBeDisabled()

    await modal.getByTestId('loved-modal-title-input').fill('Headphones')
    await modal.getByTestId('loved-modal-url-input').fill('javascript:alert(1)')
    await expect(modal.getByTestId('loved-modal-url-error')).toBeVisible()
    await expect(saveButton).toBeDisabled()

    await modal.getByTestId('loved-modal-url-input').fill('')
    await expect(modal.getByTestId('loved-modal-url-error')).not.toBeVisible()
    await modal.getByTestId('tag-input-field').fill('Gadgets')
    await saveButton.click()
    await expect(modal).not.toBeVisible()

    const card = page.getByTestId('loved-card').filter({ hasText: 'Headphones' })
    await expect(card.getByTestId('loved-card-tag')).toHaveText(['#gadgets'])
    await expect(card.getByTestId('loved-card-link')).toHaveCount(0)
  })

  test('filters by tag and by the search words', async ({ page, request }) => {
    await createLovedItemThroughApi(request, { title: 'Pizza Margherita', note: 'Mozzarella and basil', tags: ['recipe', 'italian'] })
    await createLovedItemThroughApi(request, { title: 'Chianti Classico', tags: ['wine', 'italian'] })
    await createLovedItemThroughApi(request, { title: 'Noise-cancelling headphones', url: 'https://www.ozon.ru/product/1' })
    await page.goto('/loved')
    await waitForHydration(page)

    const cardTitles = page.getByTestId('loved-card-title')
    const filterOptions = page.getByTestId('loved-tag-filter-option')
    await expect(cardTitles).toHaveText(['Noise-cancelling headphones', 'Chianti Classico', 'Pizza Margherita'])
    await expect(filterOptions).toHaveText([/#italian\s*2/, /#recipe\s*1/, /#wine\s*1/])

    await filterOptions.filter({ hasText: '#wine' }).click()
    await expect(cardTitles).toHaveText(['Chianti Classico'])
    await expect(filterOptions.filter({ hasText: '#wine' })).toHaveAttribute('aria-pressed', 'true')

    await page.getByTestId('loved-tag-filter-all').click()
    await expect(cardTitles).toHaveCount(3)

    await page.getByTestId('loved-card').filter({ hasText: 'Pizza Margherita' }).getByTestId('loved-card-tag').filter({ hasText: '#italian' }).click()
    await expect(cardTitles).toHaveText(['Chianti Classico', 'Pizza Margherita'])

    await page.getByTestId('loved-search-input').fill('MOZZAR basil')
    await expect(cardTitles).toHaveText(['Pizza Margherita'])

    await page.getByTestId('loved-tag-filter-all').click()
    await page.getByTestId('loved-search-input').fill('ozon')
    await expect(cardTitles).toHaveText(['Noise-cancelling headphones'])

    await page.getByTestId('loved-search-input').fill('nothing like this')
    await expect(cardTitles).toHaveCount(0)
    await expect(page.getByTestId('loved-empty-state')).toBeVisible()
  })

  test('edits a thing and offers the tags already in use', async ({ page, request }) => {
    await createLovedItemThroughApi(request, { title: 'Chianti', tags: ['wine'] })
    await createLovedItemThroughApi(request, { title: 'Lasagne', url: 'https://example.com/lasagne', tags: ['recipe'] })
    await page.goto('/loved')
    await waitForHydration(page)

    const card = page.getByTestId('loved-card').filter({ hasText: 'Lasagne' })
    await card.getByTestId('loved-card-edit-button').click()
    const modal = page.getByTestId('loved-modal')
    await expect(modal.getByTestId('loved-modal-title-input')).toHaveValue('Lasagne')
    await expect(modal.getByTestId('loved-modal-url-input')).toHaveValue('https://example.com/lasagne')
    await expect(modal.getByTestId('tag-input-chip')).toHaveText(['#recipe'])
    await expect(modal.getByTestId('tag-input-suggestion')).toHaveText(['wine'])

    await modal.getByTestId('tag-input-suggestion').click()
    await modal.getByTestId('tag-input-chip').filter({ hasText: '#recipe' }).getByTestId('tag-input-remove').click()
    await expect(modal.getByTestId('tag-input-chip')).toHaveText(['#wine'])
    await modal.getByTestId('loved-modal-title-input').fill('Lasagne with wine')
    await modal.getByTestId('loved-modal-url-input').fill('')
    await modal.getByTestId('loved-modal-save-button').click()
    await expect(modal).not.toBeVisible()

    const editedCard = page.getByTestId('loved-card').filter({ hasText: 'Lasagne with wine' })
    await expect(editedCard.getByTestId('loved-card-tag')).toHaveText(['#wine'])
    await expect(editedCard.getByTestId('loved-card-link')).toHaveCount(0)
    await expect(page.getByTestId('loved-tag-filter-option')).toHaveText([/#wine\s*2/])
  })

  test('collapses a long note and expands it on request', async ({ page, request }) => {
    const longNote = Array.from({ length: 12 }, (_, index) => `Step ${index + 1}`).join('\n')
    await createLovedItemThroughApi(request, { title: 'Borscht', note: longNote })
    await createLovedItemThroughApi(request, { title: 'Tea', note: 'Green' })
    await page.goto('/loved')
    await waitForHydration(page)

    const card = page.getByTestId('loved-card').filter({ hasText: 'Borscht' })
    const note = card.getByTestId('loved-card-note')
    const toggle = card.getByTestId('loved-card-note-toggle')
    await expect(note).toHaveClass(/line-clamp-6/)
    await expect(toggle).toBeVisible()

    await toggle.click()
    await expect(note).not.toHaveClass(/line-clamp-6/)
    await toggle.click()
    await expect(note).toHaveClass(/line-clamp-6/)

    await expect(page.getByTestId('loved-card').filter({ hasText: 'Tea' }).getByTestId('loved-card-note-toggle')).toHaveCount(0)
  })

  test('deletes a thing at once and returns it with its tags', async ({ page, request }) => {
    await createLovedItemThroughApi(request, { title: 'Old sneakers', tags: ['shoes'] })
    await page.goto('/loved')
    await waitForHydration(page)

    await page.getByTestId('loved-card').filter({ hasText: 'Old sneakers' }).getByTestId('loved-card-delete-button').click()

    await expect(page.getByTestId('loved-card')).toHaveCount(0)
    await expect(page.getByTestId('loved-tag-filter')).toHaveCount(0)
    await expect(page.getByTestId('loved-empty-state')).toBeVisible()

    await returnDeletedItem(page)
    await expect(page.getByTestId('loved-card').filter({ hasText: 'Old sneakers' }).getByTestId('loved-card-tag')).toHaveText(['#shoes'])
  })

  test('shares a thing with a connection, who sees it as shared', async ({ page, browser, workerCredentials }) => {
    const friendContext = await browser.newContext()
    const friendPage = await friendContext.newPage()
    const friendEmail = createTestEmail('friend')
    await registerUser(friendPage, friendEmail, 'TestPassword123!')
    const shareResponse = await friendContext.request.post('/api/budget/shares', { data: { username: workerCredentials.email, access: 'read' } })
    expect(shareResponse.ok()).toBe(true)

    await page.goto('/loved')
    await waitForHydration(page)
    await page.getByTestId('loved-add-button').click()
    const modal = page.getByTestId('loved-modal')
    await modal.getByTestId('loved-modal-title-input').fill('Board game for the weekend')
    const shareOption = modal.getByTestId('share-select-option')
    await expect(shareOption).toHaveCount(1)
    await shareOption.check()
    await modal.getByTestId('loved-modal-save-button').click()
    await expect(modal).not.toBeVisible()

    const card = page.getByTestId('loved-card').filter({ hasText: 'Board game for the weekend' })
    await expect(card.getByTestId('share-badges-participant')).toHaveText(friendEmail)

    await friendPage.goto('/loved')
    await waitForHydration(friendPage)
    const friendCard = friendPage.getByTestId('loved-card').filter({ hasText: 'Board game for the weekend' })
    await expect(friendCard.getByTestId('share-badges-owner')).toHaveText(workerCredentials.email)
    await friendContext.close()
  })

  test('shares all of Loved with a connection, who sees every thing, new ones too', async ({ page, request, browser, workerCredentials }) => {
    const friendContext = await browser.newContext()
    const friendPage = await friendContext.newPage()
    const friendEmail = createTestEmail('friend')
    await registerUser(friendPage, friendEmail, 'TestPassword123!')
    const shareResponse = await friendContext.request.post('/api/budget/shares', { data: { username: workerCredentials.email, access: 'read' } })
    expect(shareResponse.ok()).toBe(true)
    await createLovedItemThroughApi(request, { title: 'Pizza before sharing' })

    await page.goto('/loved')
    await waitForHydration(page)
    await expect(page.getByTestId('loved-share-count')).toHaveCount(0)
    await page.getByTestId('loved-share-button').click()
    const modal = page.getByTestId('loved-share-modal')
    await expect(modal.getByTestId('loved-share-save-button')).toBeDisabled()
    const shareOption = modal.getByTestId('share-select-option')
    await expect(shareOption).toHaveCount(1)
    await shareOption.check()
    await modal.getByTestId('loved-share-save-button').click()
    await expect(modal).not.toBeVisible()
    await expect(page.getByTestId('loved-share-count')).toHaveText('1')
    await expect(page.getByTestId('loved-card').getByTestId('share-badges-participant')).toHaveCount(0)

    await createLovedItemThroughApi(request, { title: 'Chianti after sharing' })

    await friendPage.goto('/loved')
    await waitForHydration(friendPage)
    const friendCards = friendPage.getByTestId('loved-card')
    await expect(friendCards).toHaveCount(2)
    await expect(friendCards.getByTestId('share-badges-owner')).toHaveText([workerCredentials.email, workerCredentials.email])
    await expect(friendCards.getByTestId('loved-card-title')).toHaveText(['Chianti after sharing', 'Pizza before sharing'])

    await page.reload()
    await waitForHydration(page)
    await page.getByTestId('loved-share-button').click()
    await expect(modal.getByTestId('share-select-option')).toBeChecked()
    await modal.getByTestId('share-select-option').uncheck()
    await modal.getByTestId('loved-share-save-button').click()
    await expect(page.getByTestId('loved-share-count')).toHaveCount(0)

    await friendPage.reload()
    await waitForHydration(friendPage)
    await expect(friendPage.getByTestId('loved-empty-state')).toBeVisible()
    await friendContext.close()
  })
})
