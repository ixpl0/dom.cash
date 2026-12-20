import { test, expect } from '../fixtures'
import { cleanupUserData } from '../helpers/auth'
import { waitForHydration } from '../helpers/wait-for-hydration'

const SECTIONS = [
  { key: 'budget', path: '/budget' },
  { key: 'todo', path: '/todo' },
  { key: 'docs', path: '/docs' },
  { key: 'loved', path: '/loved' },
]

test.describe('Section tiles on the main page', () => {
  test.afterEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test('shows the sections instead of the landing', async ({ page }) => {
    await page.goto('/')
    await waitForHydration(page)

    await expect(page.getByTestId('home-sections')).toBeVisible()
    for (const { key } of SECTIONS) {
      await expect(page.getByTestId(`home-section-${key}`)).toBeVisible()
    }
    await expect(page.getByTestId('home-section-metrics')).toHaveCount(0)
    await expect(page.getByTestId('home-title')).toHaveCount(0)
    await expect(page.getByTestId('demo-title')).toHaveCount(0)
  })

  test('opens every section from its tile', async ({ page }) => {
    for (const { key, path } of SECTIONS) {
      await page.goto('/')
      await waitForHydration(page)

      await page.getByTestId(`home-section-${key}`).click()
      await page.waitForURL(path)
      await expect(page.getByTestId('home-sections')).toHaveCount(0)
    }
  })

  test('shows the overdue task count on the TODO tile', async ({ page, request }) => {
    const response = await request.post('/api/todo', { data: { content: 'Past task', plannedDate: '2020-01-01T00:00' } })
    expect(response.ok()).toBe(true)

    await page.goto('/')
    await waitForHydration(page)

    await expect(page.getByTestId('home-section-todo').getByTestId('home-section-badge')).toHaveText('1')
    await expect(page.getByTestId('home-section-budget').getByTestId('home-section-badge')).toHaveCount(0)
  })
})
