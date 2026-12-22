import assert from 'node:assert/strict'
import { test } from 'node:test'
import XLSX from 'xlsx-js-style'
import { generateExcelFromBudgetData } from '../../app/utils/excel-export'
import type { BudgetExportData } from '../../shared/types/export-import'

const MESSAGES: Record<string, string> = {
  'excel.budgetSheet': 'Бюджет',
  'excel.summarySheet': 'Итоги',
  'excel.type': 'Тип',
  'excel.description': 'Описание',
  'excel.amount': 'Сумма',
  'excel.currency': 'Валюта',
  'excel.date': 'Дата',
  'excel.year': 'Год',
  'excel.month': 'Месяц',
  'excel.balanceTotal': 'Баланс ({currency})',
  'excel.incomeTotal': 'Доходы ({currency})',
  'excel.expensesTotal': 'Расходы ({currency})',
  'excel.yearIncomeTotal': 'Доходы за {year} год ({currency})',
  'excel.yearExpensesTotal': 'Расходы за {year} год ({currency})',
  'entryKind.balance': 'баланс',
  'entryKind.income': 'доход',
  'entryKind.expense': 'расход',
}

const translate = (key: string, params: Record<string, string | number> = {}): string =>
  Object.entries(params).reduce((message, [name, value]) => message.replace(`{${name}}`, String(value)), MESSAGES[key] ?? key)

const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']

const exportData: BudgetExportData = {
  version: '1.0',
  exportDate: '2026-09-28T10:00:00.000Z',
  user: { username: 'anna@example.com', mainCurrency: 'USD' },
  months: [{
    year: 2026,
    month: 8,
    exchangeRates: { USD: 1 },
    entries: [{ kind: 'income', description: 'Salary', amount: 1000, currency: 'USD', date: '2026-09-10' }],
  }],
}

const createWorkbook = async (data: BudgetExportData): Promise<XLSX.WorkBook> => {
  const file = generateExcelFromBudgetData(data, { t: translate, monthNames: MONTH_NAMES })
  return XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' })
}

const readRows = (workbook: XLSX.WorkBook, sheetName: string): unknown[][] => {
  const sheet = workbook.Sheets[sheetName]
  assert.ok(sheet)
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 })
}

const readFilledRows = (workbook: XLSX.WorkBook, sheetName: string): unknown[][] =>
  readRows(workbook, sheetName)
    .filter(row => row.length > 0)
    .map(row => Array.from(row, cell => cell ?? ''))

test('generateExcelFromBudgetData writes the texts in the interface language', async () => {
  const workbook = await createWorkbook(exportData)

  assert.deepEqual(workbook.SheetNames, ['Бюджет', 'Итоги'])

  const budgetRows = readRows(workbook, 'Бюджет')
  assert.equal(budgetRows[1]?.[0], 'Сентябрь 2026')
  assert.deepEqual(budgetRows[2], ['Тип', 'Описание', 'Сумма', 'Валюта', 'Дата'])
  assert.deepEqual(budgetRows[3], ['Доход', 'Salary', 1000, 'USD', '2026-09-10'])
  assert.equal(budgetRows[4]?.[0], 'Баланс (USD):')

  assert.deepEqual(readRows(workbook, 'Итоги')[0]?.slice(0, 3), ['Год', 'Месяц', 'Баланс (USD)'])
})

const twoYearsData: BudgetExportData = {
  version: '1.1',
  exportDate: '2026-09-28T10:00:00.000Z',
  user: { username: 'anna@example.com', mainCurrency: 'USD' },
  months: [
    {
      year: 2025,
      month: 11,
      exchangeRates: { USD: 1, EUR: 0.8 },
      entries: [
        { kind: 'balance', description: 'Cash', amount: 500, currency: 'USD' },
        { kind: 'income', description: 'Bonus', amount: 40, currency: 'EUR', date: '2025-12-30' },
        { kind: 'expense', description: 'Gift', amount: 8, currency: 'EUR' },
      ],
    },
    { year: 2026, month: 7, exchangeRates: { USD: 1, EUR: 0.5 }, entries: [] },
    {
      year: 2026,
      month: 8,
      exchangeRates: { USD: 1, EUR: 0.5 },
      entries: [
        { kind: 'expense', description: 'Rent', amount: 50, currency: 'EUR', date: '2026-09-01' },
        { kind: 'balance', description: 'Card', amount: 100, currency: 'EUR' },
        { kind: 'income', description: 'Salary', amount: 1000, currency: 'USD', date: '2026-09-10' },
        { kind: 'expense', description: 'Trip', amount: 30.5, currency: 'USD', isOptional: true },
        { kind: 'balance', description: 'Cash', amount: 23, currency: 'USD' },
      ],
    },
  ],
}

const TABLE_HEADER = ['Тип', 'Описание', 'Сумма', 'Валюта', 'Дата']

test('generateExcelFromBudgetData lists every entry and converts the totals with the rates of the month', async () => {
  const workbook = await createWorkbook(twoYearsData)

  assert.deepEqual(readFilledRows(workbook, 'Бюджет'), [
    ['📅 2026'],
    ['Сентябрь 2026'],
    TABLE_HEADER,
    ['Баланс', 'Card', 100, 'EUR', ''],
    ['Баланс', 'Cash', 23, 'USD', ''],
    ['Доход', 'Salary', 1000, 'USD', '2026-09-10'],
    ['Расход', 'Rent', 50, 'EUR', '2026-09-01'],
    ['Расход', 'Trip', 30.5, 'USD', ''],
    ['Баланс (USD):', '', 223],
    ['Доходы (USD):', '', 1000],
    ['Расходы (USD):', '', 130.5],
    ['Август 2026'],
    TABLE_HEADER,
    ['Баланс (USD):', '', 0],
    ['Доходы (USD):', '', 0],
    ['Расходы (USD):', '', 0],
    ['Доходы за 2026 год (USD):', '', 1000],
    ['Расходы за 2026 год (USD):', '', 130.5],
    ['📅 2025'],
    ['Декабрь 2025'],
    TABLE_HEADER,
    ['Баланс', 'Cash', 500, 'USD', ''],
    ['Доход', 'Bonus', 40, 'EUR', '2025-12-30'],
    ['Расход', 'Gift', 8, 'EUR', ''],
    ['Баланс (USD):', '', 500],
    ['Доходы (USD):', '', 50],
    ['Расходы (USD):', '', 10],
    ['Доходы за 2025 год (USD):', '', 50],
    ['Расходы за 2025 год (USD):', '', 10],
  ])
  assert.deepEqual(readFilledRows(workbook, 'Итоги'), [
    ['Год', 'Месяц', 'Баланс (USD)', 'Доходы (USD)', 'Расходы (USD)'],
    [2026, 'Сентябрь', 223, 1000, 130.5],
    [2026, 'Август', 0, 0, 0],
    [2025, 'Декабрь', 500, 50, 10],
  ])
})

test('generateExcelFromBudgetData shows every decimal of a bitcoin amount', {
  todo: 'every amount has the format #,##0.00, so the cell keeps the value but shows 0.00',
}, async () => {
  const workbook = await createWorkbook({
    ...exportData,
    months: [{
      year: 2026,
      month: 8,
      exchangeRates: { USD: 1, BTC: 0.00001 },
      entries: [{ kind: 'balance', description: 'Bitcoin', amount: 0.00012345, currency: 'BTC' }],
    }],
  })
  const amountCell: XLSX.CellObject | undefined = workbook.Sheets['Бюджет']?.C4

  assert.equal(amountCell?.v, 0.00012345)
  assert.equal(amountCell?.w, '0.00012345')
})
