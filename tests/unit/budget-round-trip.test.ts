import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { useDatabase } from '../../server/db'
import { budgetShare, currency, entry, month, plan, user } from '../../server/db/schema'
import contentValidation from '../../server/middleware/content-validation'
import { resolveBudget } from '../../server/services/budget/access'
import { exportBudget, importBudget } from '../../server/services/budget/import-export'
import { createGoogleUser } from '../../server/utils/auth'
import { chunkArray, getRowsPerInsertStatement } from '../../server/utils/d1-limits'
import { MAX_AMOUNT, type AccessLevel } from '../../shared/schemas/common'
import { budgetExportSchema } from '../../shared/schemas/export-import'
import type { User } from '../../shared/types'
import type { BudgetExportData, BudgetExportMonth, BudgetExportPlan, BudgetImportResult } from '../../shared/types/export-import'
import { CURRENCY_CODES } from '../../shared/utils/shared/currencies'
import { createRequestEvent } from './helpers/request-event'
import { createTestDatabase, type TestDatabase } from './helpers/test-database'

type StoredEntry = Omit<typeof entry.$inferInsert, 'id' | 'monthId'>

type StoredPlan = Omit<typeof plan.$inferInsert, 'id' | 'userId'>

interface StoredMonth {
  year: number
  month: number
  entries: StoredEntry[]
}

const OWNER_ID = 'owner'
const RESTORED_ID = 'restored'

const JULY_RATES = { USD: 1, EUR: 0.8, BTC: 0.00001 }
const AUGUST_RATES = { USD: 1, EUR: 0.9, BTC: 0.00002 }

const createDatabase = async (context: TestContext): Promise<TestDatabase> => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-15T12:00:00Z') })
  const database = createTestDatabase()
  await useDatabase(database.event).insert(currency).values([
    { date: '2026-07-01', rates: JULY_RATES },
    { date: '2026-08-01', rates: AUGUST_RATES },
  ])
  return database
}

const createAccount = async (database: TestDatabase, id: string, mainCurrency = 'USD'): Promise<User> => {
  const username = `${id}@example.com`
  await useDatabase(database.event)
    .insert(user)
    .values({ id, username, passwordHash: 'hash', mainCurrency, createdAt: new Date() })
  return { id, username, mainCurrency, isAdmin: false }
}

const shareBudget = async (database: TestDatabase, ownerId: string, sharedWithId: string, access: AccessLevel): Promise<void> => {
  await useDatabase(database.event)
    .insert(budgetShare)
    .values({ id: `${ownerId}-${sharedWithId}`, ownerId, sharedWithId, access, createdAt: new Date() })
}

const storeMonths = async (database: TestDatabase, userId: string, months: readonly StoredMonth[]): Promise<void> => {
  const db = useDatabase(database.event)
  const monthsWithIds = months.map(storedMonth => ({ ...storedMonth, id: crypto.randomUUID() }))
  const monthRows = monthsWithIds.map(({ id, year, month: monthIndex }) => ({ id, userId, year, month: monthIndex }))
  const entryRows = monthsWithIds.flatMap(({ id, entries }) => entries.map(storedEntry => ({ ...storedEntry, id: crypto.randomUUID(), monthId: id })))

  await Promise.all(chunkArray(monthRows, getRowsPerInsertStatement(month)).map(chunk => db.insert(month).values(chunk)))
  await Promise.all(chunkArray(entryRows, getRowsPerInsertStatement(entry)).map(chunk => db.insert(entry).values(chunk)))
}

const storePlans = async (database: TestDatabase, userId: string, plans: readonly StoredPlan[]): Promise<void> => {
  await useDatabase(database.event)
    .insert(plan)
    .values(plans.map(storedPlan => ({ ...storedPlan, id: crypto.randomUUID(), userId })))
}

const exportToFile = async (database: TestDatabase, userId: string): Promise<unknown> =>
  JSON.parse(JSON.stringify(await exportBudget(userId, database.event)))

const findImportIssues = (file: unknown) => budgetExportSchema.safeParse(file).error?.issues ?? []

const STORED_MONTHS: StoredMonth[] = [
  {
    year: 2026,
    month: 7,
    entries: [
      { kind: 'expense', description: 'Rent', amount: 900, currency: 'EUR', date: '2026-08-01', isOptional: false },
      { kind: 'balance', description: 'Card', amount: 1500.55, currency: 'EUR' },
      { kind: 'income', description: 'Salary', amount: 3000, currency: 'USD', date: '2026-08-05' },
      { kind: 'expense', description: 'Trip', amount: 450.4, currency: 'USD', date: '2026-08-31', isOptional: true },
      { kind: 'balance', description: 'Empty wallet', amount: 0, currency: 'USD' },
      { kind: 'income', description: 'Gift', amount: 0.01, currency: 'EUR', date: null },
      { kind: 'expense', description: 'Concert', amount: 60, currency: 'EUR', date: '', isOptional: true },
      { kind: 'balance', description: 'Bitcoin', amount: 0.00012345, currency: 'BTC' },
      { kind: 'expense', description: 'Repair', amount: 120, currency: 'USD', date: null, isOptional: null },
    ],
  },
  { year: 2025, month: 11, entries: [] },
  {
    year: 2026,
    month: 6,
    entries: [{ kind: 'balance', description: 'Наличные «дома» 💵', amount: MAX_AMOUNT, currency: 'USD' }],
  },
]

const STORED_PLANS: StoredPlan[] = [
  { year: 2027, month: 0, plannedBalanceChange: 0, comment: null },
  { year: 2026, month: 7, plannedBalanceChange: 500, comment: 'Save for a trip\nand a "gift"' },
  { year: 2026, month: 8, plannedBalanceChange: null, comment: 'Only a note' },
  { year: 2026, month: 9, plannedBalanceChange: -200, comment: null },
]

const EXPECTED_AUGUST: BudgetExportMonth = {
  year: 2026,
  month: 7,
  entries: [
    { kind: 'balance', description: 'Card', amount: 1500.55, currency: 'EUR' },
    { kind: 'balance', description: 'Empty wallet', amount: 0, currency: 'USD' },
    { kind: 'balance', description: 'Bitcoin', amount: 0.00012345, currency: 'BTC' },
    { kind: 'income', description: 'Salary', amount: 3000, currency: 'USD', date: '2026-08-05' },
    { kind: 'income', description: 'Gift', amount: 0.01, currency: 'EUR' },
    { kind: 'expense', description: 'Rent', amount: 900, currency: 'EUR', date: '2026-08-01' },
    { kind: 'expense', description: 'Trip', amount: 450.4, currency: 'USD', date: '2026-08-31', isOptional: true },
    { kind: 'expense', description: 'Concert', amount: 60, currency: 'EUR', isOptional: true },
    { kind: 'expense', description: 'Repair', amount: 120, currency: 'USD' },
  ],
  exchangeRates: AUGUST_RATES,
}

const EXPECTED_EARLIER_MONTHS: BudgetExportMonth[] = [
  {
    year: 2026,
    month: 6,
    entries: [{ kind: 'balance', description: 'Наличные «дома» 💵', amount: MAX_AMOUNT, currency: 'USD' }],
    exchangeRates: JULY_RATES,
  },
  { year: 2025, month: 11, entries: [], exchangeRates: JULY_RATES },
]

const EXPECTED_PLANS: BudgetExportPlan[] = [
  { year: 2026, month: 7, plannedBalanceChange: 500, comment: 'Save for a trip\nand a "gift"' },
  { year: 2026, month: 8, plannedBalanceChange: null, comment: 'Only a note' },
  { year: 2026, month: 9, plannedBalanceChange: -200, comment: null },
  { year: 2027, month: 0, plannedBalanceChange: 0, comment: null },
]

const EXPECTED_PLANS_IN_EUR: BudgetExportPlan[] = [
  { year: 2026, month: 7, plannedBalanceChange: 450, comment: 'Save for a trip\nand a "gift"' },
  { year: 2026, month: 8, plannedBalanceChange: null, comment: 'Only a note' },
  { year: 2026, month: 9, plannedBalanceChange: -180, comment: null },
  { year: 2027, month: 0, plannedBalanceChange: 0, comment: null },
]

const EXPECTED_FILE: BudgetExportData = {
  version: '1.1',
  exportDate: '2026-08-15T12:00:00.000Z',
  user: { username: 'owner@example.com', mainCurrency: 'USD' },
  months: [EXPECTED_AUGUST, ...EXPECTED_EARLIER_MONTHS],
  plans: EXPECTED_PLANS,
}

const createStoredBudget = async (context: TestContext): Promise<TestDatabase> => {
  const database = await createDatabase(context)
  await createAccount(database, OWNER_ID)
  await storeMonths(database, OWNER_ID, STORED_MONTHS)
  await storePlans(database, OWNER_ID, STORED_PLANS)
  return database
}

test('a budget exported to a file comes back the same in an empty account', async (context) => {
  const database = await createStoredBudget(context)
  await createAccount(database, RESTORED_ID)

  const file = await exportToFile(database, OWNER_ID)
  assert.deepEqual(file, EXPECTED_FILE)

  const result = await importBudget(RESTORED_ID, budgetExportSchema.parse(file), { strategy: 'skip' }, database.event)

  assert.deepEqual(result, { importedMonths: 3, importedEntries: 10, skippedMonths: 0 })
  assert.deepEqual(await exportToFile(database, RESTORED_ID), {
    ...EXPECTED_FILE,
    user: { username: 'restored@example.com', mainCurrency: 'USD' },
  })
})

const REPEATED_IMPORTS: { strategy: 'skip' | 'overwrite', expectedResult: BudgetImportResult }[] = [
  { strategy: 'skip', expectedResult: { importedMonths: 0, importedEntries: 0, skippedMonths: 3 } },
  { strategy: 'overwrite', expectedResult: { importedMonths: 3, importedEntries: 10, skippedMonths: 0 } },
]

REPEATED_IMPORTS.forEach(({ strategy, expectedResult }) => {
  test(`importing an export into the budget it came from with ${strategy} changes nothing`, async (context) => {
    const database = await createStoredBudget(context)
    const file = budgetExportSchema.parse(await exportToFile(database, OWNER_ID))

    const result = await importBudget(OWNER_ID, file, { strategy }, database.event)

    assert.deepEqual(result, expectedResult)
    assert.deepEqual(await exportToFile(database, OWNER_ID), EXPECTED_FILE)
  })
})

test('entries keep their order after an import', async (context) => {
  const database = await createDatabase(context)
  await createAccount(database, OWNER_ID)
  await createAccount(database, RESTORED_ID)
  const descriptions = Array.from({ length: 30 }, (_, index) => `Expense ${(index * 7) % 30}`)
  await storeMonths(database, OWNER_ID, [{
    year: 2026,
    month: 7,
    entries: descriptions.map(description => ({ kind: 'expense', description, amount: 10, currency: 'USD' })),
  }])

  const file = budgetExportSchema.parse(await exportToFile(database, OWNER_ID))
  await importBudget(RESTORED_ID, file, { strategy: 'skip' }, database.event)

  const restored = budgetExportSchema.parse(await exportToFile(database, RESTORED_ID))
  assert.deepEqual(restored.months.map(({ entries }) => entries.map(({ description }) => description)), [descriptions])
})

test('a participant with write access imports into the budget of its owner and in the owner\'s currency', async (context) => {
  const database = await createStoredBudget(context)
  await createAccount(database, 'family', 'EUR')
  const participant = await createAccount(database, 'participant')
  await shareBudget(database, 'family', participant.id, 'write')
  const file = budgetExportSchema.parse(await exportToFile(database, OWNER_ID))

  const { owner } = await resolveBudget(database.event, participant, 'family@example.com', 'write')
  await importBudget(owner.id, file, { strategy: 'skip' }, database.event)

  assert.deepEqual(await exportToFile(database, 'family'), {
    ...EXPECTED_FILE,
    user: { username: 'family@example.com', mainCurrency: 'EUR' },
    plans: EXPECTED_PLANS_IN_EUR,
  })
  assert.deepEqual(await exportToFile(database, participant.id), {
    ...EXPECTED_FILE,
    user: { username: 'participant@example.com', mainCurrency: 'USD' },
    months: [],
    plans: [],
  })
})

test('a participant who may only read cannot import', async (context) => {
  const database = await createStoredBudget(context)
  const reader = await createAccount(database, 'reader')
  await shareBudget(database, OWNER_ID, reader.id, 'read')

  await assert.rejects(resolveBudget(database.event, reader, 'owner@example.com', 'write'), { statusCode: 403 })
})

test('a version 1.0 file replaces its months and leaves the plans and the other months alone', async (context) => {
  const database = await createStoredBudget(context)
  const trip = { kind: 'expense', description: 'Trip', amount: 500, currency: 'USD', date: '2026-08-30' } as const
  const file = budgetExportSchema.parse({
    version: '1.0',
    exportDate: '2025-08-20T10:00:00.000Z',
    user: { username: 'owner@example.com', mainCurrency: 'USD' },
    months: [{ year: 2026, month: 7, entries: [trip] }],
  })

  await importBudget(OWNER_ID, file, { strategy: 'overwrite' }, database.event)

  assert.deepEqual(await exportToFile(database, OWNER_ID), {
    ...EXPECTED_FILE,
    months: [{ year: 2026, month: 7, entries: [trip], exchangeRates: AUGUST_RATES }, ...EXPECTED_EARLIER_MONTHS],
  })
})

test('ten years with 30 entries a month fit into an import request', async (context) => {
  const database = createTestDatabase()
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-15T12:00:00Z') })
  await useDatabase(database.event)
    .insert(currency)
    .values({ date: '2026-08-01', rates: Object.fromEntries(CURRENCY_CODES.map((code, index) => [code, 1000.123456 + index])) })
  await createAccount(database, OWNER_ID)
  await storeMonths(database, OWNER_ID, Array.from({ length: 120 }, (_, monthNumber) => ({
    year: 2017 + Math.floor(monthNumber / 12),
    month: monthNumber % 12,
    entries: Array.from({ length: 30 }, () => ({
      kind: 'expense',
      description: 'Продукты в магазине у дома',
      amount: 12345.67,
      currency: 'USD',
      date: '2026-08-05',
    })),
  })))

  const body = JSON.stringify({ data: await exportToFile(database, OWNER_ID), options: { strategy: 'overwrite' } })
  const request = createRequestEvent('POST', '/api/budget/import', {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(body)),
  })

  assert.equal(await contentValidation(request), undefined)
})

test('overwrite removes a plan that the exported month did not have', {
  todo: 'the plan stays, though the import modal promises to delete the month and to write it again from the file',
}, async (context) => {
  const database = await createStoredBudget(context)
  const file = budgetExportSchema.parse(await exportToFile(database, OWNER_ID))
  await storePlans(database, OWNER_ID, [{ year: 2026, month: 6, plannedBalanceChange: 700, comment: 'Added after the export' }])

  await importBudget(OWNER_ID, file, { strategy: 'overwrite' }, database.event)

  assert.deepEqual(await exportToFile(database, OWNER_ID), EXPECTED_FILE)
})

const ROWS_OF_OLDER_VERSIONS: { name: string, storedEntry: StoredEntry }[] = [
  { name: 'an income of zero', storedEntry: { kind: 'income', description: 'Freelance', amount: 0, currency: 'CAD' } },
  { name: 'an expense of zero', storedEntry: { kind: 'expense', description: 'Groceries', amount: 0, currency: 'AUD' } },
  { name: 'a year of five digits in a date', storedEntry: { kind: 'expense', description: 'Rent', amount: 900, currency: 'USD', date: '20255-08-12' } },
  { name: 'a date with a time', storedEntry: { kind: 'expense', description: 'Rent', amount: 900, currency: 'USD', date: '2025-08-12T00:00:00.000Z' } },
  { name: 'a description of spaces only', storedEntry: { kind: 'expense', description: '   ', amount: 900, currency: 'USD' } },
]

ROWS_OF_OLDER_VERSIONS.forEach(({ name, storedEntry }) => {
  test(`an export with ${name} can be imported`, {
    todo: 'the server accepted such rows until September 2026, the import refuses the whole file because of one',
  }, async (context) => {
    const database = await createStoredBudget(context)
    await storeMonths(database, OWNER_ID, [{ year: 2025, month: 7, entries: [storedEntry] }])

    assert.deepEqual(findImportIssues(await exportToFile(database, OWNER_ID)), [])
  })
})

test('the export of a Google user with an email longer than 64 characters can be imported', {
  todo: 'Google sign-in stores an email of any length, the import file allows 64 characters',
}, async (context) => {
  const database = await createDatabase(context)
  const { id } = await createGoogleUser(`${'a'.repeat(60)}@example.com`, 'google-id', database.event)

  assert.deepEqual(findImportIssues(await exportToFile(database, id)), [])
})
