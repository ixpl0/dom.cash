import { eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { z } from 'zod'
import { useDatabase } from '~~/server/db'
import { budgetShare, user } from '~~/server/db/schema'
import { resolveBudget, type BudgetOwner } from '~~/server/services/budget/access'
import { listEntries, type EntryFilter, type ListedEntry } from '~~/server/services/budget/entries'
import { getAvailableYears, loadMonths } from '~~/server/services/budget/months'
import { getUserPlans } from '~~/server/services/budget/plans'
import { loadExchangeRates } from '~~/server/services/budget/rates'
import { defineMcpTool, toolError, toolResult, type McpContext } from '~~/server/services/mcp/tool-definition'
import { groupBy } from '~~/server/utils/group-by'
import { entryKindSchema, usernameSchema, type EntryKind } from '~~/shared/schemas/common'
import type { BudgetAccess, ComputedMonthData, MonthData, PlanData, SavedEntry, YearInfo, YearSummary } from '~~/shared/types/budget'
import { convertAmount, hasValidRate } from '~~/shared/utils/budget/budget'
import { computeExpectedBalances, computeMonthData, computeYearSummary } from '~~/shared/utils/budget/budget-calculations'
import { fromMonthNumber, toMonthNumber, type MonthPosition } from '~~/shared/utils/budget/month-helpers'
import { getCurrencyFractionDigits } from '~~/shared/utils/shared/currency-formatter'
import { matchesAllWords, normalizeText, toSearchWords } from '~~/shared/utils/shared/text-search'

const DEFAULT_RANGE_MONTHS = 12
const MAX_RANGE_MONTHS = 120
const CALENDAR_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/
const MAX_FOUND_ENTRIES = 200
const WRONG_RANGE_ERROR = 'from must not be later than to'
const DEFAULT_SEARCH_KINDS: EntryKind[] = ['expense', 'income']
const ENTRY_GROUP_NAMES: Record<EntryKind, string> = { expense: 'expenses', income: 'incomes', balance: 'balances' }

interface LoadedBudget {
  owner: BudgetOwner
  access: BudgetAccess
  plans: PlanData[]
  latestRecordedMonth: number | null
}

interface MonthRange {
  fromMonth: number
  toMonth: number
}

interface FoundEntry extends ListedEntry {
  amountInMainCurrency: number | null
}

const usernameInput = usernameSchema
  .optional()
  .describe('Email of the owner of a budget shared with the user; omit for the user\'s own budget')

const calendarMonthInput = (description: string) =>
  z.string().regex(CALENDAR_MONTH_PATTERN, 'Expected YYYY-MM').optional().describe(description)

const parseCalendarMonth = (value: string): number => {
  const [year = 0, month = 1] = value.split('-').map(Number)
  return toMonthNumber({ year, month: month - 1 })
}

const formatCalendarMonth = ({ year, month }: MonthPosition): string =>
  `${year}-${String(month + 1).padStart(2, '0')}`

const roundAmount = (value: number, currency: string): number => {
  const factor = 10 ** getCurrencyFractionDigits(currency)
  const rounded = Math.round(value * factor) / factor
  return rounded === 0 ? 0 : rounded
}

const roundNullableAmount = (value: number | null, currency: string): number | null =>
  value === null ? null : roundAmount(value, currency)

const findLatestRecordedMonth = ([latestYear]: readonly YearInfo[]): number | null => {
  const latestMonth = latestYear?.months.at(-1)
  return latestYear && latestMonth !== undefined ? toMonthNumber({ year: latestYear.year, month: latestMonth }) : null
}

const findLatestKnownMonth = ({ plans, latestRecordedMonth }: LoadedBudget): number | null => {
  const knownMonths = [...plans.map(toMonthNumber), ...(latestRecordedMonth === null ? [] : [latestRecordedMonth])]
  return knownMonths.length > 0 ? Math.max(...knownMonths) : null
}

const loadBudget = async ({ event, user: viewer }: McpContext, username: string | undefined): Promise<LoadedBudget> => {
  const { owner, access } = await resolveBudget(event, viewer, username, 'read')
  const [availableYears, plans] = await Promise.all([
    getAvailableYears(owner.id, event),
    getUserPlans(owner.id, event),
  ])

  return { owner, access, plans, latestRecordedMonth: findLatestRecordedMonth(availableYears) }
}

const listBudgetsSharedWithViewer = ({ event, user: viewer }: McpContext) =>
  useDatabase(event)
    .select({ owner: user.username, access: budgetShare.access })
    .from(budgetShare)
    .innerJoin(user, eq(budgetShare.ownerId, user.id))
    .where(eq(budgetShare.sharedWithId, viewer.id))

const createPlanOnlyMonth = ({ year, month }: PlanData): MonthData => ({
  id: `plan-only-${year}-${month}`,
  year,
  month,
  balanceSources: [],
  incomeEntries: [],
  expenseEntries: [],
  exchangeRates: {},
  exchangeRatesSource: '',
  isPlanOnly: true,
})

const listYearsAround = ({ fromMonth, toMonth }: MonthRange): number[] => {
  const firstYear = fromMonthNumber(fromMonth).year - 1
  const lastYear = fromMonthNumber(toMonth).year + 1
  return Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index)
}

const computeBudgetMonths = async ({ owner, plans }: LoadedBudget, range: MonthRange, event: H3Event): Promise<ComputedMonthData[]> => {
  const years = listYearsAround(range)
  const recordedMonths = await loadMonths(owner.id, years, event)
  const recordedMonthNumbers = new Set(recordedMonths.map(toMonthNumber))
  const planOnlyMonths = plans
    .filter(plan => years.includes(plan.year) && !recordedMonthNumbers.has(toMonthNumber(plan)))
    .map(createPlanOnlyMonth)
  const allMonths = [...recordedMonths, ...planOnlyMonths]
  const planByMonth = new Map(plans.map(plan => [toMonthNumber(plan), plan]))

  const computedMonths = allMonths.map((monthData) => {
    const plan = planByMonth.get(toMonthNumber(monthData))
    return computeMonthData(monthData, allMonths, owner.mainCurrency, [], plan?.plannedBalanceChange ?? null, plan?.comment ?? null)
  })

  return computeExpectedBalances(computedMonths)
    .filter(monthData => toMonthNumber(monthData) >= range.fromMonth && toMonthNumber(monthData) <= range.toMonth)
    .sort((first, second) => toMonthNumber(first) - toMonthNumber(second))
}

const toPlanTotals = (monthData: ComputedMonthData, currency: string) => ({
  balanceChange: monthData.plannedBalanceChange,
  ...(monthData.planComment ? { comment: monthData.planComment } : {}),
  expectedBalance: roundNullableAmount(monthData.expectedBalance, currency),
  ...(monthData.plannedVsActualDiff === null ? {} : { difference: roundAmount(monthData.plannedVsActualDiff, currency) }),
})

const toMonthTotals = (monthData: ComputedMonthData, currency: string) => {
  const month = formatCalendarMonth(monthData)
  const money = (value: number | null): number | null => roundNullableAmount(value, currency)
  const hasPlan = monthData.plannedBalanceChange !== null || monthData.planComment !== null
  const plan = hasPlan ? { plan: toPlanTotals(monthData, currency) } : {}

  if (monthData.isPlanOnly) {
    return { month, planOnly: true, ...plan }
  }

  return {
    month,
    startBalance: money(monthData.startBalance),
    income: money(monthData.totalIncome),
    expenses: money(monthData.totalExpenses),
    optionalExpenses: money(monthData.totalOptionalExpenses),
    pocketExpenses: money(monthData.calculatedPocketExpenses),
    allExpenses: money(monthData.totalAllExpenses),
    currencyFluctuations: money(monthData.currencyProfitLoss),
    balanceChange: money(monthData.calculatedBalanceChange),
    ...(monthData.missingRateCurrencies.length > 0 ? { missingRates: monthData.missingRateCurrencies } : {}),
    ...plan,
  }
}

const toYearTotals = (summary: YearSummary, currency: string) => {
  const money = (value: number): number => roundAmount(value, currency)

  return {
    year: summary.year,
    months: summary.monthCount,
    income: money(summary.totalIncome),
    expenses: money(summary.totalExpenses),
    pocketExpenses: money(summary.totalPocketExpenses),
    allExpenses: money(summary.totalAllExpenses),
    currencyFluctuations: money(summary.totalCurrencyProfitLoss),
    balanceChange: money(summary.totalBalanceChange),
    averageIncome: money(summary.avgIncome),
    averageAllExpenses: money(summary.avgAllExpenses),
    averageBalanceChange: money(summary.avgBalanceChange),
    ...(summary.plannedMonthCount > 0
      ? {
          plannedBalanceChange: summary.totalPlannedBalanceChange,
          expectedYearEndBalance: roundNullableAmount(summary.endOfYearExpectedBalance, currency),
        }
      : {}),
  }
}

const convertToMainCurrency = ({ amount, currency }: SavedEntry, exchangeRates: Record<string, number>, mainCurrency: string): number | null => {
  const hasRates = currency === mainCurrency || [currency, mainCurrency].every(code => hasValidRate(exchangeRates, code))
  return hasRates ? convertAmount(amount, currency, mainCurrency, exchangeRates) : null
}

const toEntryLine = ({ description, amount, currency, date, isOptional }: SavedEntry, amountInMainCurrency: number | null, mainCurrency: string) => ({
  description,
  amount,
  currency,
  ...(currency === mainCurrency || amountInMainCurrency === null ? {} : { inMainCurrency: roundAmount(amountInMainCurrency, mainCurrency) }),
  ...(date ? { date } : {}),
  ...(isOptional ? { optional: true } : {}),
})

const resolveSummaryRange = (budget: LoadedBudget, from: string | undefined, to: string | undefined): MonthRange | null => {
  const latestKnownMonth = findLatestKnownMonth(budget)

  if (from === undefined && to === undefined) {
    if (latestKnownMonth === null) {
      return null
    }
    const fromMonth = (budget.latestRecordedMonth ?? latestKnownMonth) - DEFAULT_RANGE_MONTHS + 1
    return { fromMonth, toMonth: Math.min(latestKnownMonth, fromMonth + MAX_RANGE_MONTHS - 1) }
  }

  const toMonth = to === undefined ? latestKnownMonth : parseCalendarMonth(to)

  if (toMonth === null) {
    return null
  }

  return { fromMonth: from === undefined ? toMonth - DEFAULT_RANGE_MONTHS + 1 : parseCalendarMonth(from), toMonth }
}

const listYears = (months: readonly ComputedMonthData[]): number[] =>
  [...new Set(months.map(({ year }) => year))].sort((first, second) => first - second)

export const getBudgetSummaryTool = defineMcpTool({
  name: 'get_budget_summary',
  title: 'Budget summary',
  description: 'Monthly totals of a dom.cash budget in its main currency. startBalance: savings on the first day of the month; '
    + 'balanceChange: next month\'s startBalance minus this one; pocketExpenses: spending that was not recorded, derived from the balances; '
    + 'allExpenses = expenses + pocketExpenses. A null value needs the next month\'s balances. '
    + 'Without from and to: the latest 12 recorded months and the planned months after them.',
  scope: 'budget',
  input: z.object({
    username: usernameInput,
    from: calendarMonthInput('First month, YYYY-MM'),
    to: calendarMonthInput('Last month, YYYY-MM'),
  }),
  run: async ({ username, from, to }, context) => {
    const [budget, sharedBudgets] = await Promise.all([loadBudget(context, username), listBudgetsSharedWithViewer(context)])
    const range = resolveSummaryRange(budget, from, to)

    if (range && to !== undefined && range.fromMonth > range.toMonth) {
      return toolError(WRONG_RANGE_ERROR)
    }

    if (range && range.toMonth - range.fromMonth + 1 > MAX_RANGE_MONTHS) {
      return toolError(`The range must not be longer than ${MAX_RANGE_MONTHS} months`)
    }

    const months = range && range.fromMonth <= range.toMonth ? await computeBudgetMonths(budget, range, context.event) : []
    const { username: owner, mainCurrency } = budget.owner

    return toolResult({
      owner,
      mainCurrency,
      access: budget.access,
      months: months.map(monthData => toMonthTotals(monthData, mainCurrency)),
      years: listYears(months).map(year => toYearTotals(computeYearSummary(year, months), mainCurrency)),
      ...(sharedBudgets.length > 0 ? { budgetsSharedWithUser: sharedBudgets } : {}),
    })
  },
})

export const getBudgetMonthTool = defineMcpTool({
  name: 'get_budget_month',
  title: 'Budget month',
  description: 'One month of a dom.cash budget: the accounts that make up its start balance, the incomes and the expenses '
    + 'in their own currencies, and the month totals in the main currency. Without month: the latest recorded month.',
  scope: 'budget',
  input: z.object({
    username: usernameInput,
    month: calendarMonthInput('Month, YYYY-MM'),
  }),
  run: async ({ username, month }, context) => {
    const budget = await loadBudget(context, username)
    const monthNumber = month === undefined ? budget.latestRecordedMonth : parseCalendarMonth(month)

    if (monthNumber === null) {
      return toolError('The budget has no months yet')
    }

    const [monthData] = await computeBudgetMonths(budget, { fromMonth: monthNumber, toMonth: monthNumber }, context.event)

    if (!monthData) {
      return toolError(`The budget has no data for ${formatCalendarMonth(fromMonthNumber(monthNumber))}`)
    }

    const { username: owner, mainCurrency } = budget.owner
    const toMonthEntryLine = (entry: SavedEntry) =>
      toEntryLine(entry, convertToMainCurrency(entry, monthData.exchangeRates, mainCurrency), mainCurrency)

    return toolResult({
      owner,
      mainCurrency,
      access: budget.access,
      totals: toMonthTotals(monthData, mainCurrency),
      balances: monthData.balanceSources.map(toMonthEntryLine),
      incomes: monthData.incomeEntries.map(toMonthEntryLine),
      expenses: monthData.expenseEntries.map(toMonthEntryLine),
    })
  },
})

const findEntries = async ({ id, mainCurrency }: BudgetOwner, filter: EntryFilter, query: string, event: H3Event): Promise<FoundEntry[]> => {
  const words = toSearchWords(query)
  const entries = (await listEntries(id, filter, event)).filter(({ description }) => matchesAllWords([description], words))
  const getExchangeRates = await loadExchangeRates(entries.filter(({ currency }) => currency !== mainCurrency), event)

  return entries.map((entry) => {
    const exchangeRates = entry.currency === mainCurrency ? {} : getExchangeRates(entry.year, entry.month).rates
    return { ...entry, amountInMainCurrency: convertToMainCurrency(entry, exchangeRates, mainCurrency) }
  })
}

const sumInMainCurrency = (entries: readonly FoundEntry[]): number =>
  entries.reduce((total, { amountInMainCurrency }) => total + (amountInMainCurrency ?? 0), 0)

const sumByDescription = (entries: readonly FoundEntry[], mainCurrency: string): Record<string, number> => {
  const entriesByName = groupBy(entries, ({ description }) => normalizeText(description))

  return Object.fromEntries([...entriesByName.values()]
    .flatMap((sameNameEntries): Array<[string, number]> => {
      const [latestEntry] = sameNameEntries
      return latestEntry ? [[latestEntry.description, roundAmount(sumInMainCurrency(sameNameEntries), mainCurrency)]] : []
    })
    .sort(([, firstTotal], [, secondTotal]) => secondTotal - firstTotal)
    .slice(0, MAX_FOUND_ENTRIES))
}

const toFoundEntryLine = (entry: FoundEntry, mainCurrency: string) => {
  const month = formatCalendarMonth(entry)

  return {
    ...(entry.date?.startsWith(month) ? {} : { month }),
    ...toEntryLine(entry, entry.amountInMainCurrency, mainCurrency),
  }
}

const describeFoundEntries = (kind: EntryKind, entries: readonly FoundEntry[], mainCurrency: string) => {
  const currenciesWithoutRate = [...new Set(entries.filter(entry => entry.amountInMainCurrency === null).map(({ currency }) => currency))]

  return {
    count: entries.length,
    ...(kind === 'balance'
      ? {}
      : { total: roundAmount(sumInMainCurrency(entries), mainCurrency), totalsByDescription: sumByDescription(entries, mainCurrency) }),
    ...(currenciesWithoutRate.length > 0 ? { missingRates: currenciesWithoutRate } : {}),
    entries: entries.slice(0, MAX_FOUND_ENTRIES).map(entry => toFoundEntryLine(entry, mainCurrency)),
    ...(entries.length > MAX_FOUND_ENTRIES ? { truncated: true } : {}),
  }
}

export const searchBudgetEntriesTool = defineMcpTool({
  name: 'search_budget_entries',
  title: 'Search budget entries',
  description: 'Expenses and incomes of a dom.cash budget from all months in one call, newest first: how much went on the car this year, '
    + 'when the fridge was bought. The query matches inside words, so short stems find every form. '
    + 'Descriptions are free text, so for a whole topic leave the query out, narrow the months and pick the entries by meaning. '
    + 'total and totalsByDescription are in the main currency and count every match, even when the list is truncated. '
    + 'An entry without a date has its month. Spending that was not recorded is not here, see pocketExpenses in get_budget_summary.',
  scope: 'budget',
  input: z.object({
    username: usernameInput,
    query: z.string().trim().min(1).max(200).optional().describe('Words that must all occur in the description of an entry'),
    kind: entryKindSchema.optional().describe('Only this kind; omit for expenses and incomes. balance: the accounts that make up the start balance of every month'),
    from: calendarMonthInput('First month, YYYY-MM; omit for the whole history'),
    to: calendarMonthInput('Last month, YYYY-MM'),
  }),
  run: async ({ username, query, kind, from, to }, { event, user: viewer }) => {
    const fromMonth = from === undefined ? undefined : parseCalendarMonth(from)
    const toMonth = to === undefined ? undefined : parseCalendarMonth(to)

    if (fromMonth !== undefined && toMonth !== undefined && fromMonth > toMonth) {
      return toolError(WRONG_RANGE_ERROR)
    }

    const { owner } = await resolveBudget(event, viewer, username, 'read')
    const kinds = kind ? [kind] : DEFAULT_SEARCH_KINDS
    const entries = await findEntries(owner, { kinds, fromMonth, toMonth }, query ?? '', event)
    const groups = kinds
      .map(groupKind => ({ groupKind, groupEntries: entries.filter(entry => entry.kind === groupKind) }))
      .filter(({ groupEntries }) => groupEntries.length > 0)

    return toolResult({
      owner: owner.username,
      mainCurrency: owner.mainCurrency,
      count: entries.length,
      ...Object.fromEntries(groups.map(({ groupKind, groupEntries }) =>
        [ENTRY_GROUP_NAMES[groupKind], describeFoundEntries(groupKind, groupEntries, owner.mainCurrency)])),
    })
  },
})
