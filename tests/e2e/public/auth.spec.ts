import { test, expect } from '@playwright/test'
import { BASE_URL, INPUT_LIMITS, DEV_VERIFICATION_CODE } from '../constants'
import { waitForHydration } from '../helpers/wait-for-hydration'
import { createTestEmail } from '../helpers/users'
import { logout, registerUser } from '../helpers/auth'

test.describe('Authentication', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/auth')
    await waitForHydration(page)
  })

  test('auth page displays correctly', async ({ page }) => {
    await expect(page.getByTestId('welcome-text')).toBeVisible()
    await expect(page.getByTestId('email-input')).toBeVisible()
    await expect(page.getByTestId('password-input')).toBeVisible()
    await expect(page.getByTestId('login-btn')).toBeVisible()
    await expect(page.getByTestId('google-auth-btn')).toBeVisible()
  })

  test('redirects to /auth when accessing protected route', async ({ page }) => {
    await page.goto('/budget')
    await expect(page).toHaveURL('/auth?redirect=/budget')
  })

  test('form inputs enforce minimum length via HTML5 validation', async ({ page }) => {
    const usernameInput = page.getByTestId('email-input')
    const passwordInput = page.getByTestId('password-input')

    await usernameInput.fill('ab')
    await passwordInput.fill('pass123')

    const usernameValidity = await usernameInput.evaluate((el: HTMLInputElement) => el.validity.valid)
    const passwordValidity = await passwordInput.evaluate((el: HTMLInputElement) => el.validity.valid)

    expect(usernameValidity).toBe(false)
    expect(passwordValidity).toBe(false)
  })

  test('form inputs enforce maximum length via HTML5 validation', async ({ page }) => {
    const usernameInput = page.getByTestId('email-input')
    const passwordInput = page.getByTestId('password-input')

    const longUsername = 'a'.repeat(INPUT_LIMITS.USERNAME_MAX + 1)
    const longPassword = 'a'.repeat(INPUT_LIMITS.PASSWORD_MAX + 1)

    await usernameInput.fill(longUsername)
    await passwordInput.fill(longPassword)

    const actualUsername = await usernameInput.inputValue()
    const actualPassword = await passwordInput.inputValue()

    expect(actualUsername.length).toBe(INPUT_LIMITS.USERNAME_MAX)
    expect(actualPassword.length).toBe(INPUT_LIMITS.PASSWORD_MAX)
  })

  test('successful registration redirects to home page', async ({ page }) => {
    const testUsername = createTestEmail('auth')

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill('TestPassword123!')
    await page.getByTestId('register-btn').click()
    await page.getByTestId('verification-code-input').fill(DEV_VERIFICATION_CODE)
    await page.getByTestId('verify-code-btn').click()

    await page.waitForURL('/')
    await expect(page).toHaveURL('/')

    const userDropdown = page.getByTestId('user-dropdown')
    await expect(userDropdown).toBeVisible()
    await expect(page.getByTestId('home-sections')).toBeVisible()
  })

  test('successful login with redirect parameter goes to correct page', async ({ page }) => {
    await page.goto('/auth?redirect=/budget')
    await waitForHydration(page)

    const testUsername = createTestEmail('auth')

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill('TestPassword123!')
    await page.getByTestId('register-btn').click()
    await page.getByTestId('verification-code-input').fill(DEV_VERIFICATION_CODE)
    await page.getByTestId('verify-code-btn').click()

    await page.waitForURL('/budget')
    await expect(page).toHaveURL('/budget')
  })

  test('Google OAuth button is visible and clickable', async ({ page }) => {
    const googleButton = page.getByTestId('google-auth-btn')
    await expect(googleButton).toBeVisible()
    await expect(googleButton).toBeEnabled()
  })

  test('redirect parameter is preserved in URL', async ({ page }) => {
    await page.goto('/auth?redirect=/budget')
    await expect(page).toHaveURL('/auth?redirect=/budget')
  })

  test('login, register and Google OAuth buttons are visible and enabled', async ({ page }) => {
    const loginButton = page.getByTestId('login-btn')
    const registerButton = page.getByTestId('register-btn')
    const googleButton = page.getByTestId('google-auth-btn')

    await expect(loginButton).toBeVisible()
    await expect(registerButton).toBeVisible()
    await expect(googleButton).toBeVisible()
    await expect(loginButton).toBeEnabled()
    await expect(registerButton).toBeEnabled()
    await expect(googleButton).toBeEnabled()
  })

  test('form inputs have correct attributes', async ({ page }) => {
    const emailInput = page.getByTestId('email-input')
    const passwordInput = page.getByTestId('password-input')

    await expect(emailInput).toHaveAttribute('minlength', INPUT_LIMITS.USERNAME_MIN.toString())
    await expect(emailInput).toHaveAttribute('maxlength', INPUT_LIMITS.USERNAME_MAX.toString())
    await expect(emailInput).toHaveAttribute('required', '')
    await expect(emailInput).toHaveAttribute('type', 'email')
    await expect(emailInput).toHaveAttribute('autocomplete', 'email')

    await expect(passwordInput).toHaveAttribute('minlength', INPUT_LIMITS.PASSWORD_MIN.toString())
    await expect(passwordInput).toHaveAttribute('maxlength', INPUT_LIMITS.PASSWORD_MAX.toString())
    await expect(passwordInput).toHaveAttribute('required', '')
    await expect(passwordInput).toHaveAttribute('type', 'password')
    await expect(passwordInput).toHaveAttribute('autocomplete', 'current-password')
  })

  test('home button navigates to home page', async ({ page }) => {
    const homeButton = page.getByTestId('home-btn')

    await expect(homeButton).toBeVisible()
    await homeButton.click()
    await page.waitForURL('/')
    await expect(page).toHaveURL('/')
  })

  test('shows error for incorrect password', async ({ page }) => {
    const testUsername = createTestEmail('auth')
    const correctPassword = 'TestPassword123!'
    const incorrectPassword = 'WrongPassword456!'

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(correctPassword)
    await page.getByTestId('register-btn').click()
    await page.getByTestId('verification-code-input').fill(DEV_VERIFICATION_CODE)
    await page.getByTestId('verify-code-btn').click()

    await page.waitForURL('/')
    await expect(page.getByTestId('user-dropdown')).toBeVisible()

    await logout(page)

    await page.goto('/auth')
    await waitForHydration(page)

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(incorrectPassword)
    await page.getByTestId('login-btn').click()

    await expect(page).toHaveURL('/auth')
  })

  test('pauses sign-in after five wrong passwords until the password is reset', async ({ page }) => {
    const username = createTestEmail('auth')
    const password = 'TestPassword123!'
    const newPassword = 'NewPassword789!'
    const post = (path: string, data: Record<string, string>) => page.request.post(`${BASE_URL}/api/auth${path}`, { data })

    await registerUser(page, username, password)
    await page.context().clearCookies()

    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await post('', { username, password: 'WrongPassword456!' })).status()).toBe(401)
    }

    await page.goto('/auth')
    await waitForHydration(page)
    await page.getByTestId('email-input').fill(username)
    await page.getByTestId('password-input').fill(password)
    const refusedSignIn = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth')
    await page.getByTestId('login-btn').click()

    expect((await refusedSignIn).status()).toBe(429)
    await expect(page.getByTestId('toast-error')).toBeVisible()
    await expect(page).toHaveURL('/auth')

    expect((await post('/forgot-password', { email: username })).ok()).toBe(true)
    expect((await post('/reset-password', { email: username, code: DEV_VERIFICATION_CODE, newPassword })).ok()).toBe(true)

    await page.getByTestId('password-input').fill(newPassword)
    await page.getByTestId('login-btn').click()

    await page.waitForURL('/')
    await expect(page.getByTestId('user-dropdown')).toBeVisible()
  })

  test('logs in with the email typed in another case', async ({ page }) => {
    const testUsername = createTestEmail('auth')
    const password = 'TestPassword123!'

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(password)
    await page.getByTestId('register-btn').click()
    await page.getByTestId('verification-code-input').fill(DEV_VERIFICATION_CODE)
    await page.getByTestId('verify-code-btn').click()
    await page.waitForURL('/')

    await page.context().clearCookies()
    await page.goto('/auth')
    await waitForHydration(page)

    await page.getByTestId('email-input').fill(testUsername.toUpperCase())
    await page.getByTestId('password-input').fill(password)
    await page.getByTestId('login-btn').click()

    await page.waitForURL('/')
    await expect(page.getByTestId('user-dropdown')).toBeVisible()
  })

  test('blocks verification after 3 failed attempts', async ({ page }) => {
    const testUsername = createTestEmail('auth')
    const testPassword = 'TestPassword123!'
    const wrongCode = '000000'

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(testPassword)
    await page.getByTestId('register-btn').click()

    await expect(page.getByTestId('verification-code-input')).toBeVisible()

    for (let i = 0; i < 3; i++) {
      await page.getByTestId('verification-code-input').fill(wrongCode)
      await page.getByTestId('verify-code-btn').click()
      await page.waitForTimeout(500)
    }

    const errorToast = page.getByTestId('toast-error').filter({ hasText: 'Too many failed attempts' })
    await expect(errorToast).toBeVisible()
  })

  test('shows the code form again when the code was already sent', async ({ page }) => {
    const testUsername = createTestEmail('auth')
    const testPassword = 'TestPassword123!'

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(testPassword)
    await page.getByTestId('register-btn').click()
    await expect(page.getByTestId('verification-code-input')).toBeVisible()

    await page.reload()
    await waitForHydration(page)
    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(testPassword)
    await page.getByTestId('register-btn').click()

    await expect(page.getByTestId('toast-info')).toBeVisible()
    await page.getByTestId('verification-code-input').fill(DEV_VERIFICATION_CODE)
    await page.getByTestId('verify-code-btn').click()

    await page.waitForURL('/')
    await expect(page.getByTestId('user-dropdown')).toBeVisible()
  })

  test('correct code works after failed attempts within limit', async ({ page }) => {
    const testUsername = createTestEmail('auth')
    const testPassword = 'TestPassword123!'
    const wrongCode = '000000'

    await page.getByTestId('email-input').fill(testUsername)
    await page.getByTestId('password-input').fill(testPassword)
    await page.getByTestId('register-btn').click()

    await expect(page.getByTestId('verification-code-input')).toBeVisible()

    await page.getByTestId('verification-code-input').fill(wrongCode)
    await page.getByTestId('verify-code-btn').click()
    await page.waitForTimeout(500)

    await page.getByTestId('verification-code-input').fill(wrongCode)
    await page.getByTestId('verify-code-btn').click()
    await page.waitForTimeout(500)

    await page.getByTestId('verification-code-input').fill(DEV_VERIFICATION_CODE)
    await page.getByTestId('verify-code-btn').click()

    await page.waitForURL('/')
    await expect(page.getByTestId('user-dropdown')).toBeVisible()
  })
})
