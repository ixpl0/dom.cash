import { test, expect } from '../fixtures'
import { grantAdmin } from '../helpers/auth'
import { waitForHydration } from '../helpers/wait-for-hydration'

test.describe('Section tiles of an admin', () => {
  test('opens the metrics from the tiles of the main page', async ({ page }) => {
    await grantAdmin(page.request)
    await page.goto('/')
    await waitForHydration(page)

    await page.getByTestId('home-section-metrics').click()

    await page.waitForURL('/metrics')
    await expect(page.getByTestId('registration-toggle')).toBeVisible()
  })
})
