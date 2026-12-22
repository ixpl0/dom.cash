import { createHash, randomBytes } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { test, expect } from '../fixtures'
import { BASE_URL } from '../constants'
import { cleanupUserData } from '../helpers/auth'
import { initBudget } from '../helpers/budget-setup'
import { acceptConfirmModal } from '../helpers/confirmation'
import { readClipboardText } from '../helpers/text'
import { waitForHydration } from '../helpers/wait-for-hydration'

interface TokenResponse {
  access_token: string
  refresh_token: string
  scope: string
}

const MCP_URL = `${BASE_URL}/api/mcp`
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const STATE = 'e2e-state'

const toBase64Url = (buffer: Buffer): string => buffer.toString('base64url')

const createVerifier = (): string => toBase64Url(randomBytes(32))

const createChallenge = (verifier: string): string => toBase64Url(createHash('sha256').update(verifier).digest())

const registerClaude = async (request: APIRequestContext): Promise<string> => {
  const response = await request.post('/oauth/register', {
    data: {
      redirect_uris: [CALLBACK],
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
  })
  expect(response.status()).toBe(201)
  return (await response.json()).client_id
}

const buildAuthorizeUrl = (clientId: string, verifier: string, scope = 'budget todo docs'): string => `/oauth/authorize?${new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: CALLBACK,
  code_challenge: createChallenge(verifier),
  code_challenge_method: 'S256',
  state: STATE,
  scope,
  resource: MCP_URL,
}).toString()}`

const catchClaudeCallback = (page: Page) =>
  page.route('https://claude.ai/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: 'Claude callback' }))

const waitForCallback = async (page: Page): Promise<URL> => {
  await page.waitForURL(url => url.href.startsWith(CALLBACK))
  return new URL(page.url())
}

const callMcp = (request: APIRequestContext, accessToken: string | null, method: string, params: Record<string, unknown> = {}) =>
  request.post(MCP_URL, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    data: { jsonrpc: '2.0', id: 1, method, params },
  })

const exchangeCode = async (request: APIRequestContext, clientId: string, verifier: string, code: string): Promise<TokenResponse> => {
  const response = await request.post('/oauth/token', {
    form: { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: clientId, code_verifier: verifier, resource: MCP_URL },
  })
  expect(response.status()).toBe(200)
  return response.json()
}

const callTool = async (request: APIRequestContext, accessToken: string, name: string, args: Record<string, unknown> = {}): Promise<unknown> => {
  const response = await callMcp(request, accessToken, 'tools/call', { name, arguments: args })
  const { result } = await response.json() as { result: { content: Array<{ text: string }>, isError?: boolean } }
  expect(result.isError, result.content[0]?.text).toBeUndefined()
  return JSON.parse(result.content[0]?.text ?? '')
}

test.describe('Claude access', () => {
  test.beforeEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test.afterEach(async ({ request }) => {
    await cleanupUserData(request)
  })

  test('Claude connects through OAuth, reads the granted sections and loses access after a disconnect', async ({ page, request, context, workerCredentials }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await initBudget(page, 'extended-data')
    const taskResponse = await request.post('/api/todo', { data: { content: 'Ask Claude about me', plannedDate: '2099-01-01T00:00' } })
    expect(taskResponse.ok()).toBe(true)

    const resourceMetadata = await (await request.get('/.well-known/oauth-protected-resource/api/mcp')).json()
    expect(resourceMetadata.resource).toBe(MCP_URL)
    expect(resourceMetadata.authorization_servers).toEqual([BASE_URL])
    const serverMetadata = await (await request.get('/.well-known/oauth-authorization-server')).json()
    expect(serverMetadata.registration_endpoint).toBe(`${BASE_URL}/oauth/register`)
    const unauthorized = await callMcp(request, null, 'initialize')
    expect(unauthorized.status()).toBe(401)
    expect(unauthorized.headers()['www-authenticate']).toBe(`Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/api/mcp"`)

    const clientId = await registerClaude(request)
    const verifier = createVerifier()
    await catchClaudeCallback(page)
    await page.goto(buildAuthorizeUrl(clientId, verifier))
    await waitForHydration(page)

    await expect(page.getByTestId('oauth-title')).toBeVisible()
    await page.getByTestId('oauth-scope-docs').uncheck()
    await page.getByTestId('oauth-allow-btn').click()
    const callback = await waitForCallback(page)
    expect(callback.searchParams.get('state')).toBe(STATE)
    const code = callback.searchParams.get('code') ?? ''

    const tokens = await exchangeCode(request, clientId, verifier, code)
    expect(tokens.scope).toBe('budget todo')

    const toolsResponse = await callMcp(request, tokens.access_token, 'tools/list')
    const { result: { tools } } = await toolsResponse.json() as { result: { tools: Array<{ name: string }> } }
    expect(tools.map(({ name }) => name)).toEqual(['get_budget_summary', 'get_budget_month', 'search_budget_entries', 'list_tasks'])
    expect(await callTool(request, tokens.access_token, 'list_tasks')).toEqual({ count: 1, tasks: [{ text: 'Ask Claude about me', plannedDate: '2099-01-01' }] })
    expect(await callTool(request, tokens.access_token, 'search_budget_entries', { query: 'TEST exp', from: '2099-10', to: '2099-11' })).toEqual({
      owner: workerCredentials.email,
      mainCurrency: 'USD',
      count: 2,
      expenses: {
        count: 2,
        total: 100,
        totalsByDescription: { 'Test Expense': 50, 'Test Expense 2': 50 },
        entries: [
          { month: '2099-11', description: 'Test Expense 2', amount: 50, currency: 'USD' },
          { month: '2099-10', description: 'Test Expense', amount: 50, currency: 'USD' },
        ],
      },
    })

    const refreshResponse = await request.post('/oauth/token', {
      form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource: MCP_URL },
    })
    expect(refreshResponse.status()).toBe(200)
    const refreshedTokens = await refreshResponse.json() as TokenResponse
    const reusedRefresh = await request.post('/oauth/token', {
      form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId },
    })
    expect(reusedRefresh.status()).toBe(400)
    expect((await reusedRefresh.json()).error).toBe('invalid_grant')

    await page.goto('/')
    await waitForHydration(page)
    await page.getByTestId('user-dropdown').click()
    await page.getByTestId('mcp-btn').click()
    const modal = page.getByTestId('mcp-modal')
    await expect(modal.getByTestId('mcp-server-url')).toHaveValue(MCP_URL)
    await modal.getByTestId('mcp-copy-url-btn').click()
    expect(await readClipboardText(page)).toBe(MCP_URL)
    await expect(modal.getByTestId('mcp-connection-row')).toHaveCount(1)
    await expect(modal.getByTestId('mcp-connection-scope')).toHaveCount(2)

    await modal.getByTestId('mcp-connection-disconnect-btn').click()
    await acceptConfirmModal(page)
    await expect(modal.getByTestId('mcp-empty-state')).toBeVisible()
    expect((await callMcp(request, refreshedTokens.access_token, 'ping')).status()).toBe(401)
  })

  test('changing Loved is allowed only when ticked, comes with reading it and lets Claude save a thing', async ({ page, request }) => {
    const clientId = await registerClaude(request)
    const verifier = createVerifier()
    await catchClaudeCallback(page)
    await page.goto(buildAuthorizeUrl(clientId, verifier, 'loved loved_write'))
    await waitForHydration(page)

    const readScope = page.getByTestId('oauth-scope-loved')
    const writeScope = page.getByTestId('oauth-scope-loved_write')
    const accessNote = page.getByTestId('oauth-access-note')
    await expect(readScope).toBeChecked()
    await expect(writeScope).not.toBeChecked()
    const readOnlyNote = await accessNote.textContent()

    await readScope.uncheck()
    await writeScope.check()
    await expect(readScope).toBeChecked()
    await expect(accessNote).not.toHaveText(readOnlyNote ?? '')
    await readScope.uncheck()
    await expect(writeScope).not.toBeChecked()
    await expect(accessNote).toHaveText(readOnlyNote ?? '')
    await writeScope.check()
    await page.getByTestId('oauth-allow-btn').click()
    const code = (await waitForCallback(page)).searchParams.get('code') ?? ''

    const tokens = await exchangeCode(request, clientId, verifier, code)
    expect(tokens.scope).toBe('loved loved_write')

    const savedThing = await callTool(request, tokens.access_token, 'add_loved_item', { title: 'Pollock with garlic', url: 'example.com/fish', tags: ['#Recipe'] })
    expect(savedThing).toMatchObject({ title: 'Pollock with garlic', url: 'https://example.com/fish', tags: ['recipe'] })

    const lovedResponse = await request.get('/api/loved')
    const { items } = await lovedResponse.json() as { items: Array<{ title: string }> }
    expect(items.map(({ title }) => title)).toEqual(['Pollock with garlic'])
  })

  test('changing tasks is allowed apart from changing Loved and lets Claude add, complete, delete and restore a task', async ({ page, request }) => {
    const clientId = await registerClaude(request)
    const verifier = createVerifier()
    await catchClaudeCallback(page)
    await page.goto(buildAuthorizeUrl(clientId, verifier, 'todo loved todo_write loved_write'))
    await waitForHydration(page)

    const writeScope = page.getByTestId('oauth-scope-todo_write')
    await expect(writeScope).not.toBeChecked()
    await writeScope.check()
    await expect(page.getByTestId('oauth-scope-loved_write')).not.toBeChecked()
    await page.getByTestId('oauth-allow-btn').click()
    const code = (await waitForCallback(page)).searchParams.get('code') ?? ''
    const tokens = await exchangeCode(request, clientId, verifier, code)
    expect(tokens.scope).toBe('todo loved todo_write')

    const added = await callTool(request, tokens.access_token, 'add_task', {
      text: 'Water the plants',
      plannedDate: '2099-01-01',
      repeat: { type: 'weekdays', days: ['Monday'] },
    }) as { id: string }
    expect(added).toEqual({ id: added.id, text: 'Water the plants', plannedDate: '2099-01-05', repeats: 'every week on Monday' })

    await page.goto('/todo')
    await waitForHydration(page)
    const card = page.getByTestId('todo-card')
    await expect(card.getByTestId('todo-card-content')).toHaveText('Water the plants')
    await expect(card.getByTestId('todo-card-recurrence-badge')).toBeVisible()

    expect(await callTool(request, tokens.access_token, 'complete_task', { id: added.id, plannedDate: '2099-01-05' })).toMatchObject({ plannedDate: '2099-01-12' })
    expect(await callTool(request, tokens.access_token, 'delete_task', { id: added.id })).toEqual({ deleted: true })
    await page.reload()
    await waitForHydration(page)
    await expect(page.getByTestId('todo-add-button')).toBeVisible()
    await expect(card).toHaveCount(0)

    expect(await callTool(request, tokens.access_token, 'list_deleted_tasks', {})).toMatchObject({ count: 1, tasks: [{ id: added.id, text: 'Water the plants' }] })
    expect(await callTool(request, tokens.access_token, 'restore_task', { id: added.id })).toEqual({ restored: true })
    await page.reload()
    await waitForHydration(page)
    await expect(card.getByTestId('todo-card-content')).toHaveText('Water the plants')
  })

  test('a denied request sends Claude an error and no code', async ({ page, request }) => {
    const clientId = await registerClaude(request)
    await catchClaudeCallback(page)
    await page.goto(buildAuthorizeUrl(clientId, createVerifier()))
    await waitForHydration(page)

    await page.getByTestId('oauth-deny-btn').click()

    const callback = await waitForCallback(page)
    expect(callback.searchParams.get('error')).toBe('access_denied')
    expect(callback.searchParams.get('state')).toBe(STATE)
    expect(callback.searchParams.get('code')).toBeNull()
  })

  test('a signed-out user signs in first and comes back to the consent page', async ({ browser, request, workerCredentials }) => {
    const clientId = await registerClaude(request)
    const signedOutContext = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } })
    const page = await signedOutContext.newPage()

    await page.goto(buildAuthorizeUrl(clientId, createVerifier()))
    await expect(page).toHaveURL(/\/auth\?redirect=/)
    await waitForHydration(page)
    await page.getByTestId('email-input').fill(workerCredentials.email)
    await page.getByTestId('password-input').fill(workerCredentials.password)
    await page.getByTestId('login-btn').click()

    await expect(page.getByTestId('oauth-allow-btn')).toBeVisible()
    await expect(page).toHaveURL(/\/oauth\/authorize\?/)
    await signedOutContext.close()
  })

  test('a link with an unknown client shows an error instead of the consent', async ({ page }) => {
    await page.goto(buildAuthorizeUrl('unknown-client', createVerifier()))
    await waitForHydration(page)

    await expect(page.getByTestId('oauth-error')).toBeVisible()
    await expect(page.getByTestId('oauth-allow-btn')).toHaveCount(0)
  })
})
