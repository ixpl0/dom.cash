import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { useDatabase } from '../../server/db'
import { budgetShare, currency, docDocument, docFolder, docFolderShare, entry, lovedItem, lovedItemShare, lovedShare, month, plan, todo, todoShare, user } from '../../server/db/schema'
import { handleMcpMessage, type McpReply } from '../../server/services/mcp/protocol'
import { describeRecurrence } from '../../server/services/mcp/todo-tools'
import type { McpContext } from '../../server/services/mcp/tool-definition'
import { MCP_SCOPES, type McpScope } from '../../shared/schemas/mcp'
import type { User } from '../../shared/types'
import { createTestDatabase, type TestDatabase } from './helpers/test-database'

interface ToolCallResult {
  content: Array<{ type: string, text: string }>
  isError?: boolean
}

interface ListedTool {
  name: string
  inputSchema: Record<string, unknown>
  annotations: { readOnlyHint: boolean, destructiveHint: boolean, idempotentHint?: boolean }
}

const NOW = new Date('2026-08-15T12:00:00Z')

const ALL_SCOPES: McpScope[] = [...MCP_SCOPES]

const toUser = (id: string): User => ({ id, username: `${id}@example.com`, mainCurrency: 'USD', isAdmin: false })

const owner = toUser('owner')
const friend = toUser('friend')
const stranger = toUser('stranger')

const pinClock = (context: TestContext) => {
  context.mock.timers.enable({ apis: ['Date'], now: NOW })
}

const createDatabaseWithUsers = async (): Promise<TestDatabase> => {
  const database = createTestDatabase()
  await useDatabase(database.event).insert(user).values([owner, friend, stranger].map(({ id, username }) => ({
    id,
    username,
    passwordHash: 'hash',
    mainCurrency: 'USD',
    createdAt: new Date('2026-01-01T00:00:00Z'),
  })))
  return database
}

const connectOwnerWith = async (database: TestDatabase, people: readonly User[]): Promise<void> => {
  await useDatabase(database.event).insert(budgetShare).values(people.map(person => ({
    id: `budget-share-${person.id}`,
    ownerId: person.id,
    sharedWithId: owner.id,
    access: 'read' as const,
    createdAt: NOW,
  })))
}

const createContext = (database: TestDatabase, viewer: User, scopes: McpScope[] = ALL_SCOPES): McpContext =>
  ({ event: database.event, user: viewer, scopes })

const readResult = (reply: McpReply): unknown => {
  assert.ok(reply.status === 200 && 'result' in reply.body, JSON.stringify(reply))
  return reply.body.result
}

const sendRequest = async (database: TestDatabase, method: string, params?: Record<string, unknown>, scopes: McpScope[] = ALL_SCOPES) =>
  handleMcpMessage({ jsonrpc: '2.0', id: 7, method, ...(params ? { params } : {}) }, createContext(database, owner, scopes))

const callTool = async (database: TestDatabase, viewer: User, name: string, args: Record<string, unknown> = {}, scopes: McpScope[] = ALL_SCOPES) => {
  const reply = await handleMcpMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    createContext(database, viewer, scopes),
  )
  const result = readResult(reply) as ToolCallResult
  return { isError: result.isError ?? false, text: result.content[0]?.text ?? '' }
}

const readToolData = async (
  database: TestDatabase,
  viewer: User,
  name: string,
  args: Record<string, unknown> = {},
  scopes: McpScope[] = ALL_SCOPES,
): Promise<unknown> => {
  const { isError, text } = await callTool(database, viewer, name, args, scopes)
  assert.equal(isError, false, text)
  return JSON.parse(text)
}

test('initialize answers with a supported requested version and describes the token scopes', async () => {
  const database = await createDatabaseWithUsers()

  const reply = await sendRequest(database, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, ['budget', 'todo'])

  assert.deepEqual(readResult(reply), {
    protocolVersion: '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: 'dom-cash', title: 'dom.cash', version: '1.0.0' },
    instructions: 'Read-only access to the user\'s data in dom.cash, a personal finance app: the budget (account balances, incomes, expenses, plans), tasks.',
  })
})

test('initialize offers the latest version when the requested one is unknown', async () => {
  const database = await createDatabaseWithUsers()

  const result = readResult(await sendRequest(database, 'initialize', { protocolVersion: '2099-01-01' })) as { protocolVersion: string }

  assert.equal(result.protocolVersion, '2025-11-25')
})

test('notifications and client responses are accepted without an answer', async () => {
  const database = await createDatabaseWithUsers()
  const context = createContext(database, owner)

  assert.deepEqual(await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, context), { status: 202 })
  assert.deepEqual(await handleMcpMessage({ jsonrpc: '2.0', id: 3, result: {} }, context), { status: 202 })
})

test('a message that is not a JSON-RPC request is refused', async () => {
  const database = await createDatabaseWithUsers()
  const context = createContext(database, owner)
  const refusal = { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } } }

  assert.deepEqual(await handleMcpMessage([{ jsonrpc: '2.0', id: 1, method: 'ping' }], context), refusal)
  assert.deepEqual(await handleMcpMessage({ id: 1, method: 'ping' }, context), refusal)
  assert.deepEqual(await handleMcpMessage('ping', context), refusal)
})

test('ping answers and an unknown method gets the method not found error', async () => {
  const database = await createDatabaseWithUsers()

  assert.deepEqual(await sendRequest(database, 'ping'), { status: 200, body: { jsonrpc: '2.0', id: 7, result: {} } })
  assert.deepEqual(await sendRequest(database, 'resources/list'), {
    status: 200,
    body: { jsonrpc: '2.0', id: 7, error: { code: -32601, message: 'Method not found: resources/list' } },
  })
})

test('tools/list shows the tools of the token scopes, read-only ones apart from the ones that change data', async () => {
  const database = await createDatabaseWithUsers()
  const listTools = async (scopes: McpScope[]): Promise<ListedTool[]> =>
    (readResult(await sendRequest(database, 'tools/list', undefined, scopes)) as { tools: ListedTool[] }).tools
  const readOnly = { readOnlyHint: true, destructiveHint: false }
  const adding = { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  const changing = { readOnlyHint: false, destructiveHint: true, idempotentHint: true }
  const repeatable = { readOnlyHint: false, destructiveHint: false, idempotentHint: true }

  const allTools = await listTools(ALL_SCOPES)

  assert.deepEqual(allTools.map(({ name }) => name), [
    'get_budget_summary',
    'get_budget_month',
    'search_budget_entries',
    'list_tasks',
    'list_task_contacts',
    'add_task',
    'update_task',
    'complete_task',
    'delete_task',
    'list_deleted_tasks',
    'restore_task',
    'list_doc_folders',
    'search_documents',
    'list_loved_items',
    'list_loved_contacts',
    'add_loved_item',
    'update_loved_item',
    'delete_loved_item',
    'list_deleted_loved_items',
    'restore_loved_item',
    'share_all_loved',
  ])
  assert.deepEqual((await listTools(['todo'])).map(({ name }) => name), ['list_tasks'])
  assert.deepEqual((await listTools(['docs'])).map(({ name }) => name), ['list_doc_folders', 'search_documents'])
  assert.deepEqual((await listTools(['loved'])).map(({ name }) => name), ['list_loved_items'])
  assert.deepEqual(Object.fromEntries(allTools.map(({ name, annotations }) => [name, annotations])), {
    get_budget_summary: readOnly,
    get_budget_month: readOnly,
    search_budget_entries: readOnly,
    list_tasks: readOnly,
    list_task_contacts: readOnly,
    add_task: adding,
    update_task: changing,
    complete_task: repeatable,
    delete_task: changing,
    list_deleted_tasks: readOnly,
    restore_task: repeatable,
    list_doc_folders: readOnly,
    search_documents: readOnly,
    list_loved_items: readOnly,
    list_loved_contacts: readOnly,
    add_loved_item: adding,
    update_loved_item: changing,
    delete_loved_item: changing,
    list_deleted_loved_items: readOnly,
    restore_loved_item: repeatable,
    share_all_loved: changing,
  })
  allTools.forEach(({ name, inputSchema }) => {
    assert.equal(inputSchema.type, 'object', name)
    assert.equal('$schema' in inputSchema, false, name)
  })
})

test('initialize names what the token may change and says that the rest is read-only', async () => {
  const database = await createDatabaseWithUsers()
  const readInstructions = async (scopes: McpScope[]): Promise<string> => {
    const reply = await sendRequest(database, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, scopes)
    return (readResult(reply) as { instructions: string }).instructions
  }

  assert.equal(
    await readInstructions(['todo', 'loved', 'loved_write']),
    'Access to the user\'s data in dom.cash, a personal finance app: tasks, things the user loved and saved (products, recipes and more). '
    + 'Loved things can also be added, changed, shared, deleted and restored; everything else is read-only.',
  )
  assert.equal(
    await readInstructions(['todo', 'docs', 'loved', 'todo_write', 'loved_write']),
    'Access to the user\'s data in dom.cash, a personal finance app: tasks, documents, things the user loved and saved (products, recipes and more). '
    + 'Tasks can also be added, changed, completed, shared, deleted and restored; '
    + 'Loved things can also be added, changed, shared, deleted and restored; everything else is read-only.',
  )
})

test('tools/call refuses a tool outside the token scopes', async () => {
  const database = await createDatabaseWithUsers()

  assert.deepEqual(await sendRequest(database, 'tools/call', { name: 'get_budget_summary', arguments: {} }, ['todo']), {
    status: 200,
    body: { jsonrpc: '2.0', id: 7, error: { code: -32602, message: 'Unknown tool: get_budget_summary' } },
  })
})

test('tools/call reports invalid arguments to the model', async () => {
  const database = await createDatabaseWithUsers()

  assert.deepEqual(await callTool(database, owner, 'get_budget_month', { month: '2026-13' }), {
    isError: true,
    text: 'Invalid arguments: month: Expected YYYY-MM',
  })
})

const createBudget = async (): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  const db = useDatabase(database.event)
  await db.insert(currency).values([
    { date: '2026-06-01', rates: { USD: 1, EUR: 0.8 } },
    { date: '2026-07-01', rates: { USD: 1, EUR: 0.5 } },
  ])
  await db.insert(month).values([
    { id: 'june', userId: owner.id, year: 2026, month: 5 },
    { id: 'july', userId: owner.id, year: 2026, month: 6 },
  ])
  await db.insert(entry).values([
    { id: 'june-bank', monthId: 'june', kind: 'balance', description: 'Bank', amount: 1000, currency: 'USD' },
    { id: 'june-savings', monthId: 'june', kind: 'balance', description: 'Savings', amount: 400, currency: 'EUR' },
    { id: 'june-salary', monthId: 'june', kind: 'income', description: 'Salary', amount: 3000, currency: 'USD', date: '2026-06-05' },
    { id: 'june-rent', monthId: 'june', kind: 'expense', description: 'Rent', amount: 1200, currency: 'USD', date: '2026-06-01', isOptional: false },
    { id: 'june-cinema', monthId: 'june', kind: 'expense', description: 'Cinema', amount: 50, currency: 'USD', isOptional: true },
    { id: 'july-bank', monthId: 'july', kind: 'balance', description: 'Bank', amount: 2500, currency: 'USD' },
    { id: 'july-savings', monthId: 'july', kind: 'balance', description: 'Savings', amount: 400, currency: 'EUR' },
  ])
  await db.insert(plan).values([
    { id: 'plan-july', userId: owner.id, year: 2026, month: 6, plannedBalanceChange: 600, comment: 'Vacation' },
    { id: 'plan-august', userId: owner.id, year: 2026, month: 7, plannedBalanceChange: 500, comment: null },
    { id: 'plan-september', userId: owner.id, year: 2026, month: 8, plannedBalanceChange: 1000, comment: null },
  ])
  await db.insert(budgetShare).values({ id: 'share', ownerId: owner.id, sharedWithId: friend.id, access: 'read', createdAt: NOW })
  return database
}

const JUNE_TOTALS = {
  month: '2026-06',
  startBalance: 1500,
  income: 3000,
  expenses: 1250,
  optionalExpenses: 50,
  pocketExpenses: 250,
  allExpenses: 1500,
  currencyFluctuations: 300,
  balanceChange: 1800,
}

const JULY_TOTALS = {
  month: '2026-07',
  startBalance: 3300,
  income: 0,
  expenses: 0,
  optionalExpenses: 0,
  pocketExpenses: null,
  allExpenses: null,
  currencyFluctuations: null,
  balanceChange: null,
}

test('get_budget_summary gives the latest recorded months, the planned months after them and the year totals', async (context) => {
  pinClock(context)
  const database = await createBudget()

  assert.deepEqual(await readToolData(database, owner, 'get_budget_summary'), {
    owner: owner.username,
    mainCurrency: 'USD',
    access: 'owner',
    months: [
      JUNE_TOTALS,
      { ...JULY_TOTALS, plan: { balanceChange: 600, comment: 'Vacation', expectedBalance: 3300 } },
      { month: '2026-08', planOnly: true, plan: { balanceChange: 500, expectedBalance: 3800 } },
      { month: '2026-09', planOnly: true, plan: { balanceChange: 1000, expectedBalance: 4800 } },
    ],
    years: [{
      year: 2026,
      months: 4,
      income: 3000,
      expenses: 1250,
      pocketExpenses: 250,
      allExpenses: 1500,
      currencyFluctuations: 300,
      balanceChange: 1800,
      averageIncome: 1500,
      averageAllExpenses: 1500,
      averageBalanceChange: 1800,
      plannedBalanceChange: 2100,
      expectedYearEndBalance: 4800,
    }],
  })
})

test('get_budget_summary keeps to the requested months', async (context) => {
  pinClock(context)
  const database = await createBudget()

  const summary = await readToolData(database, owner, 'get_budget_summary', { from: '2026-06', to: '2026-06' }) as { months: unknown[] }

  assert.deepEqual(summary.months, [JUNE_TOTALS])
})

test('get_budget_summary shows a reader the same budget as its owner, plans included', async (context) => {
  pinClock(context)
  const database = await createBudget()

  const ownerSummary = await readToolData(database, owner, 'get_budget_summary') as Record<string, unknown>
  const readerSummary = await readToolData(database, friend, 'get_budget_summary', { username: 'OWNER@example.com' })

  assert.deepEqual(readerSummary, {
    ...ownerSummary,
    access: 'read',
    budgetsSharedWithUser: [{ owner: owner.username, access: 'read' }],
  })
})

test('get_budget_summary refuses a budget that is not shared and a wrong range', async (context) => {
  pinClock(context)
  const database = await createBudget()

  assert.deepEqual(await callTool(database, stranger, 'get_budget_summary', { username: owner.username }), { isError: true, text: 'access_denied' })
  assert.deepEqual(await callTool(database, owner, 'get_budget_summary', { username: 'nobody@example.com' }), { isError: true, text: 'user_not_found' })
  assert.deepEqual(await callTool(database, owner, 'get_budget_summary', { from: '2026-07', to: '2026-06' }), {
    isError: true,
    text: 'from must not be later than to',
  })
  assert.deepEqual(await callTool(database, owner, 'get_budget_summary', { from: '2010-01', to: '2026-06' }), {
    isError: true,
    text: 'The range must not be longer than 120 months',
  })
})

test('get_budget_summary of an empty budget has no months', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithUsers()

  assert.deepEqual(await readToolData(database, owner, 'get_budget_summary'), {
    owner: owner.username,
    mainCurrency: 'USD',
    access: 'owner',
    months: [],
    years: [],
  })
})

test('get_budget_month lists the entries in their currencies with the month totals', async (context) => {
  pinClock(context)
  const database = await createBudget()

  assert.deepEqual(await readToolData(database, owner, 'get_budget_month', { month: '2026-06' }), {
    owner: owner.username,
    mainCurrency: 'USD',
    access: 'owner',
    totals: JUNE_TOTALS,
    balances: [
      { description: 'Bank', amount: 1000, currency: 'USD' },
      { description: 'Savings', amount: 400, currency: 'EUR', inMainCurrency: 500 },
    ],
    incomes: [{ description: 'Salary', amount: 3000, currency: 'USD', date: '2026-06-05' }],
    expenses: [
      { description: 'Rent', amount: 1200, currency: 'USD', date: '2026-06-01' },
      { description: 'Cinema', amount: 50, currency: 'USD', optional: true },
    ],
  })
})

test('get_budget_month takes the latest recorded month by default and knows planned months', async (context) => {
  pinClock(context)
  const database = await createBudget()

  const latest = await readToolData(database, owner, 'get_budget_month') as Record<string, unknown>
  const planned = await readToolData(database, owner, 'get_budget_month', { month: '2026-09' }) as Record<string, unknown>

  assert.deepEqual(latest.totals, { ...JULY_TOTALS, plan: { balanceChange: 600, comment: 'Vacation', expectedBalance: 3300 } })
  assert.deepEqual(latest.balances, [
    { description: 'Bank', amount: 2500, currency: 'USD' },
    { description: 'Savings', amount: 400, currency: 'EUR', inMainCurrency: 800 },
  ])
  assert.deepEqual(planned.totals, { month: '2026-09', planOnly: true, plan: { balanceChange: 1000, expectedBalance: 4800 } })
  assert.deepEqual(await callTool(database, owner, 'get_budget_month', { month: '2020-01' }), {
    isError: true,
    text: 'The budget has no data for 2020-01',
  })
})

const createBudgetHistory = async (): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  const db = useDatabase(database.event)
  await db.insert(currency).values([
    { date: '2025-12-01', rates: { USD: 1, EUR: 0.8 } },
    { date: '2026-06-01', rates: { USD: 1, EUR: 0.5 } },
  ])
  await db.insert(month).values([
    { id: 'december', userId: owner.id, year: 2025, month: 11 },
    { id: 'june', userId: owner.id, year: 2026, month: 5 },
    { id: 'july', userId: owner.id, year: 2026, month: 6 },
    { id: 'stranger-july', userId: stranger.id, year: 2026, month: 6 },
  ])
  await db.insert(entry).values([
    { id: 'december-insurance', monthId: 'december', kind: 'expense', description: 'Страховка на машину', amount: 400, currency: 'EUR', date: '2025-12-10' },
    { id: 'december-fridge', monthId: 'december', kind: 'expense', description: 'Холодильник', amount: 900, currency: 'USD', date: '2025-12-20' },
    { id: 'december-salary', monthId: 'december', kind: 'income', description: 'Зарплата', amount: 3000, currency: 'USD', date: '2025-12-05' },
    { id: 'june-insurance', monthId: 'june', kind: 'expense', description: 'страховка на машину', amount: 300, currency: 'EUR', date: '2026-06-10' },
    { id: 'june-petrol', monthId: 'june', kind: 'expense', description: 'Бензин для машины', amount: 60, currency: 'USD', date: '2026-06-03' },
    { id: 'june-refund', monthId: 'june', kind: 'income', description: 'Возврат за машину', amount: 100, currency: 'USD', date: '2026-06-15' },
  ])
  await db.insert(entry).values([
    { id: 'june-gift', monthId: 'june', kind: 'expense', description: 'Подарок', amount: 50, currency: 'USD', isOptional: true },
    { id: 'june-account', monthId: 'june', kind: 'balance', description: 'Счёт на машину', amount: 1000, currency: 'EUR' },
    { id: 'july-petrol', monthId: 'july', kind: 'expense', description: 'Бензин для машины', amount: 40, currency: 'USD', date: '2026-07-02' },
    { id: 'stranger-petrol', monthId: 'stranger-july', kind: 'expense', description: 'Бензин для машины', amount: 77, currency: 'USD', date: '2026-07-03' },
  ])
  await db.insert(budgetShare).values({ id: 'share', ownerId: owner.id, sharedWithId: friend.id, access: 'read', createdAt: NOW })
  return database
}

const CAR_ENTRIES = {
  owner: owner.username,
  mainCurrency: 'USD',
  count: 5,
  expenses: {
    count: 4,
    total: 1200,
    totalsByDescription: { 'страховка на машину': 1100, 'Бензин для машины': 100 },
    entries: [
      { description: 'Бензин для машины', amount: 40, currency: 'USD', date: '2026-07-02' },
      { description: 'страховка на машину', amount: 300, currency: 'EUR', inMainCurrency: 600, date: '2026-06-10' },
      { description: 'Бензин для машины', amount: 60, currency: 'USD', date: '2026-06-03' },
      { description: 'Страховка на машину', amount: 400, currency: 'EUR', inMainCurrency: 500, date: '2025-12-10' },
    ],
  },
  incomes: {
    count: 1,
    total: 100,
    totalsByDescription: { 'Возврат за машину': 100 },
    entries: [{ description: 'Возврат за машину', amount: 100, currency: 'USD', date: '2026-06-15' }],
  },
}

test('search_budget_entries finds a word in every month with two queries and adds up the entries of one name', async (context) => {
  pinClock(context)
  const database = await createBudgetHistory()
  const earlierQueryCount = database.getQueries().length

  const found = await readToolData(database, owner, 'search_budget_entries', { query: 'МАШИН' }) as typeof CAR_ENTRIES

  assert.deepEqual(found, CAR_ENTRIES)
  assert.deepEqual(Object.keys(found.expenses.totalsByDescription), ['страховка на машину', 'Бензин для машины'])
  assert.equal(database.getQueries().length - earlierQueryCount, 2)
})

test('search_budget_entries narrows the search by words, kind and months', async (context) => {
  pinClock(context)
  const database = await createBudgetHistory()
  const countEntries = async (args: Record<string, unknown>): Promise<Record<string, number>> => {
    const { expenses, incomes, balances } = await readToolData(database, owner, 'search_budget_entries', args) as Record<string, { count: number } | undefined>
    return { expenses: expenses?.count ?? 0, incomes: incomes?.count ?? 0, balances: balances?.count ?? 0 }
  }

  assert.deepEqual(await countEntries({}), { expenses: 6, incomes: 2, balances: 0 })
  assert.deepEqual(await countEntries({ query: 'машин страхов' }), { expenses: 2, incomes: 0, balances: 0 })
  assert.deepEqual(await countEntries({ kind: 'income' }), { expenses: 0, incomes: 2, balances: 0 })
  assert.deepEqual(await countEntries({ from: '2026-06' }), { expenses: 4, incomes: 1, balances: 0 })
  assert.deepEqual(await countEntries({ to: '2025-12' }), { expenses: 2, incomes: 1, balances: 0 })
  assert.deepEqual(await countEntries({ from: '2026-06', to: '2026-06', query: 'бензин' }), { expenses: 1, incomes: 0, balances: 0 })
  assert.deepEqual(await callTool(database, owner, 'search_budget_entries', { from: '2026-07', to: '2026-06' }), {
    isError: true,
    text: 'from must not be later than to',
  })
})

test('search_budget_entries gives the month of an entry without a date and never adds up balances', async (context) => {
  pinClock(context)
  const database = await createBudgetHistory()

  assert.deepEqual(await readToolData(database, owner, 'search_budget_entries', { query: 'подарок' }), {
    owner: owner.username,
    mainCurrency: 'USD',
    count: 1,
    expenses: {
      count: 1,
      total: 50,
      totalsByDescription: { Подарок: 50 },
      entries: [{ month: '2026-06', description: 'Подарок', amount: 50, currency: 'USD', optional: true }],
    },
  })
  assert.deepEqual(await readToolData(database, owner, 'search_budget_entries', { query: 'счет', kind: 'balance' }), {
    owner: owner.username,
    mainCurrency: 'USD',
    count: 1,
    balances: {
      count: 1,
      entries: [{ month: '2026-06', description: 'Счёт на машину', amount: 1000, currency: 'EUR', inMainCurrency: 2000 }],
    },
  })
  assert.deepEqual(await readToolData(database, owner, 'search_budget_entries', { query: 'самолёт' }), {
    owner: owner.username,
    mainCurrency: 'USD',
    count: 0,
  })
})

test('search_budget_entries shows a shared budget to its reader and to nobody else', async (context) => {
  pinClock(context)
  const database = await createBudgetHistory()

  assert.deepEqual(await readToolData(database, friend, 'search_budget_entries', { username: owner.username, query: 'машин' }), CAR_ENTRIES)
  assert.deepEqual(await callTool(database, stranger, 'search_budget_entries', { username: owner.username }), { isError: true, text: 'access_denied' })
})

test('an amount in a currency without a rate is not converted and stays out of the totals', async (context) => {
  pinClock(context)
  const database = await createBudgetHistory()
  await useDatabase(database.event).insert(entry).values([
    { id: 'june-taxi', monthId: 'june', kind: 'expense', description: 'Такси', amount: 100, currency: 'GEL', date: '2026-06-20' },
    { id: 'june-airport-taxi', monthId: 'june', kind: 'expense', description: 'Такси', amount: 30, currency: 'EUR', date: '2026-06-01' },
  ])
  const taxiLine = { description: 'Такси', amount: 100, currency: 'GEL', date: '2026-06-20' }

  const found = await readToolData(database, owner, 'search_budget_entries', { query: 'такси' }) as Record<string, unknown>
  const june = await readToolData(database, owner, 'get_budget_month', { month: '2026-06' }) as { expenses: Array<{ currency: string }> }

  assert.deepEqual(found.expenses, {
    count: 2,
    total: 60,
    totalsByDescription: { Такси: 60 },
    missingRates: ['GEL'],
    entries: [taxiLine, { description: 'Такси', amount: 30, currency: 'EUR', inMainCurrency: 60, date: '2026-06-01' }],
  })
  assert.deepEqual(june.expenses.filter(({ currency: code }) => code === 'GEL'), [taxiLine])
})

test('search_budget_entries lists the latest 200 entries and still counts all of them', async (context) => {
  pinClock(context)
  const database = await createBudgetHistory()
  const db = useDatabase(database.event)
  await Promise.all(Array.from({ length: 205 }, (_, index) => db.insert(entry).values({
    id: `coffee-${index}`,
    monthId: index < 5 ? 'december' : 'july',
    kind: 'expense',
    description: 'Coffee',
    amount: 2,
    currency: 'USD',
  })))

  const { expenses } = await readToolData(database, owner, 'search_budget_entries', { query: 'coffee' }) as {
    expenses: { count: number, total: number, truncated?: boolean, entries: Array<{ month: string }> }
  }

  assert.equal(expenses.count, 205)
  assert.equal(expenses.total, 410)
  assert.equal(expenses.truncated, true)
  assert.equal(expenses.entries.length, 200)
  assert.equal(expenses.entries.every(({ month: entryMonth }) => entryMonth === '2026-07'), true)
})

test('describeRecurrence names every kind of repetition', () => {
  assert.equal(describeRecurrence({ type: 'interval', unit: 'day', value: 1 }), 'every day')
  assert.equal(describeRecurrence({ type: 'interval', unit: 'week', value: 3 }), 'every 3 weeks')
  assert.equal(describeRecurrence({ type: 'weekdays', days: [0, 3] }), 'every week on Wednesday, Sunday')
  assert.equal(describeRecurrence({ type: 'dayOfMonth', day: 15 }), 'every month on day 15')
})

const createTasks = async (): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  const db = useDatabase(database.event)
  const toTask = (id: string, userId: string, content: string, plannedDate: string | null, isCompleted = false, updatedAt = NOW) => ({
    id,
    userId,
    content,
    plannedDate,
    isCompleted,
    recurrence: null,
    createdAt: NOW,
    updatedAt,
  })
  await db.insert(todo).values([
    toTask('rent', owner.id, 'Pay rent', '2026-08-20'),
    toTask('milk', owner.id, 'Buy milk', null),
    { ...toTask('mom', owner.id, 'Call mom', '2026-08-10T09:00'), recurrence: { type: 'weekdays', days: [4, 1] } },
    toTask('tree', owner.id, 'Купить ёлку', '2026-12-25'),
    toTask('old', owner.id, 'Old task', '2026-01-01', true, new Date('2026-02-01T00:00:00Z')),
    toTask('older', owner.id, 'Older task', '2025-01-01', true, new Date('2025-02-01T00:00:00Z')),
    toTask('car', friend.id, 'Fix car', '2026-08-01'),
    toTask('secret', stranger.id, 'Secret task', '2026-08-01'),
  ])
  await db.insert(todoShare).values({ id: 'car-share', todoId: 'car', sharedWithId: owner.id, createdAt: NOW })
  return database
}

test('list_tasks gives the open tasks by planned date, including the shared ones', async () => {
  const database = await createTasks()

  assert.deepEqual(await readToolData(database, owner, 'list_tasks', {}, ['todo']), {
    count: 5,
    tasks: [
      { text: 'Fix car', plannedDate: '2026-08-01', owner: friend.username },
      { text: 'Call mom', plannedDate: '2026-08-10', repeats: 'every week on Monday, Thursday' },
      { text: 'Pay rent', plannedDate: '2026-08-20' },
      { text: 'Купить ёлку', plannedDate: '2026-12-25' },
      { text: 'Buy milk' },
    ],
  })
})

test('list_tasks filters by status and by every word of the query', async () => {
  const database = await createTasks()
  const readTexts = async (args: Record<string, unknown>): Promise<string[]> =>
    ((await readToolData(database, owner, 'list_tasks', args)) as { tasks: Array<{ text: string }> }).tasks.map(({ text }) => text)

  assert.deepEqual(await readTexts({ status: 'completed' }), ['Old task', 'Older task'])
  assert.deepEqual(await readTexts({ status: 'all', query: 'task' }), ['Old task', 'Older task'])
  assert.deepEqual(await readTexts({ query: 'CAR fix' }), ['Fix car'])
  assert.deepEqual(await readTexts({ query: 'елк' }), ['Купить ёлку'])
  assert.deepEqual(await readTexts({ query: 'secret' }), [])
})

const readTaskTexts = async (database: TestDatabase, viewer: User): Promise<string[]> =>
  ((await readToolData(database, viewer, 'list_tasks')) as { tasks: Array<{ text: string }> }).tasks.map(({ text }) => text)

const readStoredTask = (database: TestDatabase, id: string) =>
  ({ ...database.sqlite.prepare('SELECT is_completed AS isCompleted, planned_date AS plannedDate, recurrence FROM todo WHERE id = ?').get(id) })

test('list_tasks gives the ids only to a token that may change tasks', async () => {
  const database = await createTasks()
  const readIds = async (scopes: McpScope[]) =>
    ((await readToolData(database, owner, 'list_tasks', { query: 'fix' }, scopes)) as { tasks: Array<{ id?: string }> }).tasks.map(({ id }) => id)

  assert.deepEqual(await readIds(['todo', 'todo_write']), ['car'])
  assert.deepEqual(await readIds(['todo', 'loved', 'loved_write']), [undefined])
})

test('the tools that change tasks need the permission to change them', async () => {
  const database = await createTasks()

  assert.deepEqual(await sendRequest(database, 'tools/call', { name: 'delete_task', arguments: { id: 'rent' } }, ['todo', 'loved', 'loved_write']), {
    status: 200,
    body: { jsonrpc: '2.0', id: 7, error: { code: -32602, message: 'Unknown tool: delete_task' } },
  })
})

test('list_task_contacts names the connections in order', async () => {
  const database = await createTasks()
  await connectOwnerWith(database, [stranger, friend])

  assert.deepEqual(await readToolData(database, owner, 'list_task_contacts'), { contacts: [friend.username, stranger.username] })
})

test('add_task saves a task with a day or without one', async () => {
  const database = await createTasks()

  const planned = (await readToolData(database, owner, 'add_task', { text: ' Buy bread ', plannedDate: '2026-08-16' })) as { id: string }
  const undated = (await readToolData(database, owner, 'add_task', { text: 'Read a book' })) as { id: string }

  assert.deepEqual(planned, { id: planned.id, text: 'Buy bread', plannedDate: '2026-08-16' })
  assert.deepEqual(undated, { id: undated.id, text: 'Read a book' })
  assert.deepEqual(readStoredTask(database, planned.id), { isCompleted: 0, plannedDate: '2026-08-16T00:00', recurrence: null })
  assert.deepEqual(readStoredTask(database, undated.id), { isCompleted: 0, plannedDate: null, recurrence: null })
})

test('add_task starts a repeating task on the first day that fits and shares it with a connection', async () => {
  const database = await createTasks()
  await connectOwnerWith(database, [friend])

  const added = (await readToolData(database, owner, 'add_task', {
    text: 'Полить цветы',
    plannedDate: '2026-08-15',
    repeat: { type: 'weekdays', days: ['Thursday', 'Monday', 'Thursday'] },
    shareWith: ['FRIEND@example.com'],
  })) as { id: string }

  assert.deepEqual(added, {
    id: added.id,
    text: 'Полить цветы',
    plannedDate: '2026-08-17',
    repeats: 'every week on Monday, Thursday',
    sharedWith: [friend.username],
  })
  assert.deepEqual(readStoredTask(database, added.id), { isCompleted: 0, plannedDate: '2026-08-17T00:00', recurrence: '{"type":"weekdays","days":[1,4]}' })
  assert.deepEqual(await readTaskTexts(database, friend), ['Fix car', 'Полить цветы'])
})

test('add_task refuses a repetition without a day, a day that does not exist and a person who is not a connection', async () => {
  const database = await createTasks()
  await connectOwnerWith(database, [friend])

  assert.deepEqual(await callTool(database, owner, 'add_task', { text: 'Stretch', repeat: { type: 'interval', unit: 'day', value: 1 } }), {
    isError: true,
    text: 'A repeating task needs plannedDate, the day it starts from',
  })
  assert.deepEqual(await callTool(database, owner, 'add_task', { text: 'Stretch', plannedDate: '2026-02-30' }), {
    isError: true,
    text: 'Invalid arguments: plannedDate: Invalid ISO date',
  })
  assert.deepEqual(await callTool(database, owner, 'add_task', { text: 'Stretch', shareWith: [stranger.username, friend.username] }), {
    isError: true,
    text: `Not among the people the user can share with: ${stranger.username}. list_task_contacts names them.`,
  })
  assert.equal(await useDatabase(database.event).$count(todo), 8)
})

test('update_task changes only the given fields', async () => {
  const database = await createTasks()

  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'mom', text: 'Позвонить маме' }), {
    id: 'mom',
    text: 'Позвонить маме',
    plannedDate: '2026-08-10',
    repeats: 'every week on Monday, Thursday',
  })
  assert.equal(readStoredTask(database, 'mom').plannedDate, '2026-08-10T09:00')
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'rent', plannedDate: '2026-09-01' }), { id: 'rent', text: 'Pay rent', plannedDate: '2026-09-01' })
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'rent', plannedDate: null }), { id: 'rent', text: 'Pay rent' })
  assert.deepEqual(await callTool(database, owner, 'update_task', { id: 'rent' }), { isError: true, text: 'Nothing to change: give a field to change besides the id' })
})

test('update_task keeps a repeating task on a day that fits the repetition', async () => {
  const database = await createTasks()
  const needsDay = {
    isError: true,
    text: 'A repeating task needs plannedDate, the day it starts from. To remove the day, stop the repetition too with repeat: null',
  }

  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'mom', plannedDate: '2026-08-18' }), {
    id: 'mom',
    text: 'Call mom',
    plannedDate: '2026-08-20',
    repeats: 'every week on Monday, Thursday',
  })
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'mom', repeat: { type: 'dayOfMonth', day: 5 } }), {
    id: 'mom',
    text: 'Call mom',
    plannedDate: '2026-09-05',
    repeats: 'every month on day 5',
  })
  assert.deepEqual(await callTool(database, owner, 'update_task', { id: 'mom', plannedDate: null }), needsDay)
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'mom', repeat: null }), { id: 'mom', text: 'Call mom', plannedDate: '2026-09-05' })
  assert.deepEqual(await callTool(database, owner, 'update_task', { id: 'milk', repeat: { type: 'interval', unit: 'week', value: 2 } }), needsDay)
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'milk', plannedDate: '2026-08-16', repeat: { type: 'interval', unit: 'week', value: 2 } }), {
    id: 'milk',
    text: 'Buy milk',
    plannedDate: '2026-08-16',
    repeats: 'every 2 weeks',
  })
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'milk', plannedDate: null, repeat: null }), { id: 'milk', text: 'Buy milk' })
})

test('update_task lets a participant change the task, and only its owner changes who sees it', async () => {
  const database = await createTasks()
  await connectOwnerWith(database, [friend])

  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'car', text: 'Fix the car' }), {
    id: 'car',
    text: 'Fix the car',
    plannedDate: '2026-08-01',
    owner: friend.username,
  })
  assert.deepEqual(await callTool(database, owner, 'update_task', { id: 'car', shareWith: [] }), { isError: true, text: 'cannot_modify_share_as_non_owner' })
  assert.deepEqual(await readToolData(database, friend, 'update_task', { id: 'car', shareWith: [owner.username] }), {
    id: 'car',
    text: 'Fix the car',
    plannedDate: '2026-08-01',
    sharedWith: [owner.username],
  })
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'milk', shareWith: [friend.username.toUpperCase()] }), {
    id: 'milk',
    text: 'Buy milk',
    sharedWith: [friend.username],
  })
  assert.deepEqual(await readTaskTexts(database, friend), ['Fix the car', 'Buy milk'])
  assert.deepEqual(await callTool(database, owner, 'update_task', { id: 'milk', shareWith: [stranger.username] }), {
    isError: true,
    text: `Not among the people the user can share with: ${stranger.username}. list_task_contacts names them.`,
  })
  assert.deepEqual(await readToolData(database, owner, 'update_task', { id: 'milk', shareWith: [] }), { id: 'milk', text: 'Buy milk' })
  assert.deepEqual(await callTool(database, stranger, 'update_task', { id: 'milk', text: 'Mine' }), { isError: true, text: 'insufficient_permissions_view' })
  assert.deepEqual(await callTool(database, owner, 'update_task', { id: 'missing', text: 'Mine' }), { isError: true, text: 'todo_not_found' })
})

test('complete_task marks a task as done and opens it again', async () => {
  const database = await createTasks()
  const completed = { id: 'rent', text: 'Pay rent', plannedDate: '2026-08-20', completed: true }

  assert.deepEqual(await readToolData(database, owner, 'complete_task', { id: 'rent', plannedDate: '2026-08-20' }), completed)
  assert.deepEqual(await readToolData(database, owner, 'complete_task', { id: 'rent', plannedDate: '2026-08-20' }), completed)
  assert.deepEqual(await readToolData(database, owner, 'complete_task', { id: 'rent', completed: false }), { id: 'rent', text: 'Pay rent', plannedDate: '2026-08-20' })
  assert.deepEqual(await readToolData(database, owner, 'complete_task', { id: 'milk' }), { id: 'milk', text: 'Buy milk', completed: true })
})

test('complete_task moves a repeating task once, however many times the call is repeated', async () => {
  const database = await createTasks()

  assert.deepEqual(await callTool(database, owner, 'complete_task', { id: 'mom' }), {
    isError: true,
    text: 'The task was not completed: its plannedDate is 2026-08-10 now, not empty. A repeating task that was completed already has moved to its next day.',
  })
  assert.deepEqual(await readToolData(database, owner, 'complete_task', { id: 'mom', plannedDate: '2026-08-10' }), {
    id: 'mom',
    text: 'Call mom',
    plannedDate: '2026-08-13',
    repeats: 'every week on Monday, Thursday',
  })
  assert.deepEqual(await callTool(database, owner, 'complete_task', { id: 'mom', plannedDate: '2026-08-10' }), {
    isError: true,
    text: 'The task was not completed: its plannedDate is 2026-08-13 now, not 2026-08-10. A repeating task that was completed already has moved to its next day.',
  })
  assert.deepEqual(readStoredTask(database, 'mom'), { isCompleted: 0, plannedDate: '2026-08-13T00:00', recurrence: '{"type":"weekdays","days":[4,1]}' })
})

test('delete_task deletes a task for everyone who sees it', async () => {
  const database = await createTasks()

  assert.deepEqual(await callTool(database, stranger, 'delete_task', { id: 'car' }), { isError: true, text: 'insufficient_permissions_delete' })
  assert.deepEqual(await readToolData(database, owner, 'delete_task', { id: 'car' }), { deleted: true })
  assert.deepEqual(await callTool(database, owner, 'delete_task', { id: 'car' }), { isError: true, text: 'todo_not_found' })
  assert.deepEqual(await readTaskTexts(database, friend), [])
})

test('restore_task brings a deleted task back for everyone who had it', async (context) => {
  pinClock(context)
  const database = await createTasks()
  const tasksBefore = await readToolData(database, owner, 'list_tasks')
  assert.deepEqual(await readToolData(database, owner, 'list_deleted_tasks'), { count: 0, tasks: [] })
  await readToolData(database, owner, 'delete_task', { id: 'mom' })
  context.mock.timers.tick(1)
  await readToolData(database, friend, 'delete_task', { id: 'car' })

  assert.deepEqual(await readToolData(database, owner, 'list_deleted_tasks'), {
    count: 2,
    tasks: [
      { id: 'car', text: 'Fix car', deletedOn: '2026-08-15', deletedBy: friend.username, owner: friend.username },
      { id: 'mom', text: 'Call mom', deletedOn: '2026-08-15' },
    ],
  })
  assert.deepEqual(await readToolData(database, stranger, 'list_deleted_tasks'), { count: 0, tasks: [] })
  assert.deepEqual(await callTool(database, stranger, 'restore_task', { id: 'car' }), { isError: true, text: 'trash_item_not_found' })
  assert.deepEqual(await readToolData(database, owner, 'restore_task', { id: 'car' }), { restored: true })
  assert.deepEqual(await readToolData(database, owner, 'restore_task', { id: 'mom' }), { restored: true })
  assert.deepEqual(await callTool(database, owner, 'restore_task', { id: 'mom' }), { isError: true, text: 'trash_item_not_found' })
  assert.deepEqual(await readToolData(database, owner, 'list_tasks'), tasksBefore)
  assert.deepEqual(await readTaskTexts(database, friend), ['Fix car'])
})

const createDocs = async (): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  const db = useDatabase(database.event)
  const createdAt = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
  await db.insert(docFolder).values([
    { id: 'masha', userId: owner.id, name: 'Маша', createdAt: createdAt(1), updatedAt: createdAt(1) },
    { id: 'car', userId: friend.id, name: 'Машина', createdAt: createdAt(2), updatedAt: createdAt(2) },
    { id: 'hidden', userId: stranger.id, name: 'Secret', createdAt: createdAt(3), updatedAt: createdAt(3) },
  ])
  await db.insert(docFolderShare).values({ id: 'car-share', folderId: 'car', sharedWithId: owner.id, createdAt: createdAt(2) })
  await db.insert(docDocument).values([
    { id: 'passport', folderId: 'masha', title: 'Паспорт', fields: [{ name: 'Номер', value: '4510 123456' }, { name: 'Выдан', value: '2020-01-01' }], expiresOn: '2030-01-01', createdAt: createdAt(4), updatedAt: createdAt(4) },
    { id: 'policy', folderId: 'masha', title: 'Полис ОМС', fields: [{ name: 'Номер', value: '777' }], createdAt: createdAt(5), updatedAt: createdAt(5) },
    { id: 'registration', folderId: 'car', title: 'СТС', fields: [{ name: 'VIN', value: 'XTA123' }], createdAt: createdAt(6), updatedAt: createdAt(6) },
    { id: 'hidden-passport', folderId: 'hidden', title: 'Паспорт', fields: [{ name: 'Номер', value: '0000' }], createdAt: createdAt(7), updatedAt: createdAt(7) },
  ])
  return database
}

test('Claude does not see deleted folders and documents', async () => {
  const database = await createDocs()
  database.sqlite.prepare('UPDATE doc_document SET deleted_at = ? WHERE id = ?').run(NOW.getTime(), 'policy')
  database.sqlite.prepare('UPDATE doc_folder SET deleted_at = ? WHERE id = ?').run(NOW.getTime(), 'car')

  const readTitles = async (query: string): Promise<string[]> =>
    ((await readToolData(database, owner, 'search_documents', { query })) as { documents: Array<{ title: string }> }).documents.map(({ title }) => title)

  assert.deepEqual(await readToolData(database, owner, 'list_doc_folders'), { folders: [{ name: 'Маша', documents: ['Паспорт'] }] })
  assert.deepEqual([await readTitles('номер'), await readTitles('VIN')], [['Паспорт'], []])
})

test('list_doc_folders gives the visible folders with the titles of their documents', async () => {
  const database = await createDocs()

  assert.deepEqual(await readToolData(database, owner, 'list_doc_folders'), {
    folders: [
      { name: 'Маша', documents: ['Паспорт', 'Полис ОМС'] },
      { name: 'Машина', owner: friend.username, documents: ['СТС'] },
    ],
  })
})

test('search_documents gives the visible documents that contain every word with their fields', async () => {
  const database = await createDocs()

  assert.deepEqual(await readToolData(database, owner, 'search_documents', { query: 'паспорт' }), {
    count: 1,
    documents: [{ folder: 'Маша', title: 'Паспорт', validUntil: '2030-01-01', fields: ['Номер: 4510 123456', 'Выдан: 2020-01-01'] }],
  })
  assert.deepEqual(await readToolData(database, owner, 'search_documents', { query: 'маш номер' }), {
    count: 2,
    documents: [
      { folder: 'Маша', title: 'Паспорт', validUntil: '2030-01-01', fields: ['Номер: 4510 123456', 'Выдан: 2020-01-01'] },
      { folder: 'Маша', title: 'Полис ОМС', fields: ['Номер: 777'] },
    ],
  })
  assert.deepEqual(await readToolData(database, friend, 'search_documents', { query: 'xta' }), {
    count: 1,
    documents: [{ folder: 'Машина', title: 'СТС', fields: ['VIN: XTA123'] }],
  })
})

interface LovedRowDetails {
  url?: string
  note?: string
  tags?: string[]
}

const createLovedItems = async (): Promise<TestDatabase> => {
  const database = await createDatabaseWithUsers()
  const db = useDatabase(database.event)
  const createdAt = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
  const toLovedRow = (id: string, userId: string, title: string, minutes: number, { url, note, tags }: LovedRowDetails = {}) => ({
    id,
    userId,
    title,
    url: url ?? null,
    note: note ?? '',
    tags: tags ?? [],
    createdAt: createdAt(minutes),
    updatedAt: createdAt(minutes),
  })
  await db.insert(lovedItem).values([
    toLovedRow('pizza', owner.id, 'Пицца «Маргарита»', 1, { note: 'Тесто на ночь, моцарелла', tags: ['рецепт', 'итальянское'] }),
    toLovedRow('headphones', owner.id, 'Sony WH-1000XM5', 2, { url: 'https://www.ozon.ru/product/1', tags: ['техника'] }),
    toLovedRow('wine', friend.id, 'Chianti Classico', 3, { tags: ['вино', 'итальянское'] }),
    toLovedRow('hidden', stranger.id, 'Secret', 4, { tags: ['рецепт'] }),
  ])
  await db.insert(lovedItemShare).values({ id: 'wine-share', itemId: 'wine', sharedWithId: owner.id, createdAt: createdAt(3) })
  return database
}

test('list_loved_items gives the visible things newest first with the tags in use', async () => {
  const database = await createLovedItems()

  assert.deepEqual(await readToolData(database, owner, 'list_loved_items', {}, ['loved']), {
    count: 3,
    tags: { итальянское: 2, вино: 1, рецепт: 1, техника: 1 },
    items: [
      { title: 'Chianti Classico', tags: ['вино', 'итальянское'], savedOn: '2026-08-15', owner: friend.username },
      { title: 'Sony WH-1000XM5', url: 'https://www.ozon.ru/product/1', tags: ['техника'], savedOn: '2026-08-15' },
      { title: 'Пицца «Маргарита»', note: 'Тесто на ночь, моцарелла', tags: ['рецепт', 'итальянское'], savedOn: '2026-08-15' },
    ],
  })
  assert.deepEqual(await readToolData(database, friend, 'list_loved_items', {}, ['loved']), {
    count: 1,
    tags: { вино: 1, итальянское: 1 },
    items: [{ title: 'Chianti Classico', tags: ['вино', 'итальянское'], savedOn: '2026-08-15', sharedWith: [owner.username] }],
  })
})

test('list_loved_items filters by tag and by every word of the query', async () => {
  const database = await createLovedItems()
  const readTitles = async (args: Record<string, unknown>): Promise<string[]> =>
    ((await readToolData(database, owner, 'list_loved_items', args)) as { items: Array<{ title: string }> }).items.map(({ title }) => title)

  assert.deepEqual(await readTitles({ tag: '#Итальянское' }), ['Chianti Classico', 'Пицца «Маргарита»'])
  assert.deepEqual(await readTitles({ query: 'моцарел' }), ['Пицца «Маргарита»'])
  assert.deepEqual(await readTitles({ query: 'OZON' }), ['Sony WH-1000XM5'])
  assert.deepEqual(await readTitles({ query: 'вин итал' }), ['Chianti Classico'])
  assert.deepEqual(await readTitles({ tag: 'рецепт', query: 'secret' }), [])
  assert.deepEqual(await readTitles({ tag: 'нет такой' }), [])
})

const readLovedTitles = async (database: TestDatabase, viewer: User): Promise<string[]> =>
  ((await readToolData(database, viewer, 'list_loved_items')) as { items: Array<{ title: string }> }).items.map(({ title }) => title)

test('list_loved_items gives the ids only to a token that may change Loved, and names who sees all of it', async () => {
  const database = await createLovedItems()
  await useDatabase(database.event).insert(lovedShare).values({ id: 'all', ownerId: owner.id, sharedWithId: friend.id, createdAt: NOW })
  const readTechnics = async (scopes: McpScope[]) =>
    (await readToolData(database, owner, 'list_loved_items', { tag: 'техника' }, scopes)) as { sharedAllWith: string[], items: Array<{ id?: string }> }

  const changing = await readTechnics(['loved', 'loved_write'])
  const reading = await readTechnics(['loved'])

  assert.deepEqual(changing.items.map(({ id }) => id), ['headphones'])
  assert.deepEqual(reading.items.map(({ id }) => id), [undefined])
  assert.deepEqual(changing.sharedAllWith, [friend.username])
  assert.deepEqual(reading.sharedAllWith, [friend.username])
})

test('the tools that change Loved need the permission to change it', async () => {
  const database = await createLovedItems()

  assert.deepEqual(await sendRequest(database, 'tools/call', { name: 'add_loved_item', arguments: { title: 'Минтай' } }, ['loved']), {
    status: 200,
    body: { jsonrpc: '2.0', id: 7, error: { code: -32602, message: 'Unknown tool: add_loved_item' } },
  })
})

test('list_loved_contacts names the connections in order', async () => {
  const database = await createLovedItems()
  await connectOwnerWith(database, [stranger, friend])

  assert.deepEqual(await readToolData(database, owner, 'list_loved_contacts'), { contacts: [friend.username, stranger.username] })
})

test('add_loved_item saves a thing with a full link and clean tags and shares it with a connection', async (context) => {
  pinClock(context)
  const database = await createLovedItems()
  await connectOwnerWith(database, [friend])

  const saved = (await readToolData(database, owner, 'add_loved_item', {
    title: 'Минтай с чесноком',
    url: 'example.com/fish',
    note: 'Пожарить или запечь',
    tags: ['#Рецепт', 'рыба'],
    shareWith: ['FRIEND@example.com'],
  })) as { id: string }

  assert.deepEqual(saved, {
    id: saved.id,
    title: 'Минтай с чесноком',
    url: 'https://example.com/fish',
    note: 'Пожарить или запечь',
    tags: ['рецепт', 'рыба'],
    savedOn: '2026-08-15',
    sharedWith: [friend.username],
  })
  assert.deepEqual(await readLovedTitles(database, friend), ['Chianti Classico', 'Минтай с чесноком'])
})

test('add_loved_item refuses a link that is not http and a person who is not a connection', async () => {
  const database = await createLovedItems()
  await connectOwnerWith(database, [friend])

  const link = await callTool(database, owner, 'add_loved_item', { title: 'Файл', url: 'ftp://example.com/file' })

  assert.equal(link.isError, true)
  assert.match(link.text, /^Invalid arguments: url: /)
  assert.deepEqual(await callTool(database, owner, 'add_loved_item', { title: 'Чужой', shareWith: [stranger.username, friend.username] }), {
    isError: true,
    text: `Not among the people the user can share with: ${stranger.username}. list_loved_contacts names them.`,
  })
  assert.deepEqual(await readLovedTitles(database, owner), ['Chianti Classico', 'Sony WH-1000XM5', 'Пицца «Маргарита»'])
})

test('update_loved_item changes only the given fields, and only the owner changes who sees the thing', async () => {
  const database = await createLovedItems()
  await connectOwnerWith(database, [friend])

  assert.deepEqual(await readToolData(database, owner, 'update_loved_item', { id: 'headphones', url: null, tags: ['Наушники'], shareWith: [friend.username] }), {
    id: 'headphones',
    title: 'Sony WH-1000XM5',
    tags: ['наушники'],
    savedOn: '2026-08-15',
    sharedWith: [friend.username],
  })
  assert.deepEqual(await readToolData(database, owner, 'update_loved_item', { id: 'wine', note: 'К пасте' }), {
    id: 'wine',
    title: 'Chianti Classico',
    note: 'К пасте',
    tags: ['вино', 'итальянское'],
    savedOn: '2026-08-15',
    owner: friend.username,
  })
  assert.deepEqual(await callTool(database, owner, 'update_loved_item', { id: 'wine', shareWith: [] }), { isError: true, text: 'cannot_modify_share_as_non_owner' })
  assert.deepEqual(await callTool(database, owner, 'update_loved_item', { id: 'pizza', shareWith: [stranger.username] }), {
    isError: true,
    text: `Not among the people the user can share with: ${stranger.username}. list_loved_contacts names them.`,
  })
  assert.deepEqual(await callTool(database, stranger, 'update_loved_item', { id: 'pizza', title: 'Моя пицца' }), { isError: true, text: 'insufficient_permissions_update' })
  assert.deepEqual(await callTool(database, owner, 'update_loved_item', { id: 'pizza' }), { isError: true, text: 'Nothing to change: give a field to change besides the id' })
})

test('delete_loved_item deletes a thing for everyone who sees it', async () => {
  const database = await createLovedItems()

  assert.deepEqual(await readToolData(database, owner, 'delete_loved_item', { id: 'wine' }), { deleted: true })
  assert.deepEqual(await callTool(database, owner, 'delete_loved_item', { id: 'wine' }), { isError: true, text: 'loved_item_not_found' })
  assert.deepEqual(await readLovedTitles(database, friend), [])
})

test('restore_loved_item brings a deleted thing back for everyone who had it', async (context) => {
  pinClock(context)
  const database = await createLovedItems()
  const itemsBefore = await readToolData(database, owner, 'list_loved_items')
  await readToolData(database, owner, 'delete_loved_item', { id: 'wine' })

  assert.deepEqual(await readToolData(database, owner, 'list_deleted_loved_items'), {
    count: 1,
    items: [{ id: 'wine', title: 'Chianti Classico', deletedOn: '2026-08-15', owner: friend.username }],
  })
  assert.deepEqual(await readToolData(database, friend, 'list_deleted_loved_items'), {
    count: 1,
    items: [{ id: 'wine', title: 'Chianti Classico', deletedOn: '2026-08-15', deletedBy: owner.username }],
  })
  assert.deepEqual(await callTool(database, stranger, 'restore_loved_item', { id: 'wine' }), { isError: true, text: 'trash_item_not_found' })
  assert.deepEqual(await readToolData(database, friend, 'restore_loved_item', { id: 'wine' }), { restored: true })
  assert.deepEqual(await readToolData(database, owner, 'list_loved_items'), itemsBefore)
  assert.deepEqual(await readLovedTitles(database, friend), ['Chianti Classico'])
})

test('share_all_loved shares all of Loved with a connection and an empty list stops it', async () => {
  const database = await createLovedItems()
  await connectOwnerWith(database, [friend])

  assert.deepEqual(await readToolData(database, owner, 'share_all_loved', { shareWith: [friend.username.toUpperCase()] }), { sharedAllWith: [friend.username] })
  assert.deepEqual(await readLovedTitles(database, friend), ['Chianti Classico', 'Sony WH-1000XM5', 'Пицца «Маргарита»'])
  assert.deepEqual(await callTool(database, owner, 'share_all_loved', { shareWith: [stranger.username] }), {
    isError: true,
    text: `Not among the people the user can share with: ${stranger.username}. list_loved_contacts names them.`,
  })
  assert.deepEqual(await readToolData(database, owner, 'share_all_loved', { shareWith: [] }), { sharedAllWith: [] })
  assert.deepEqual(await readLovedTitles(database, friend), ['Chianti Classico'])
})
