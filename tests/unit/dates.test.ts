import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDaysToPlainDate, addMonthsToPlainDate } from '../../shared/utils/shared/dates'

test('addDaysToPlainDate crosses months, years and the end of February', () => {
  assert.equal(addDaysToPlainDate('2026-12-29', 3), '2027-01-01')
  assert.equal(addDaysToPlainDate('2027-01-22', -7), '2027-01-15')
  assert.equal(addDaysToPlainDate('2027-03-01', -1), '2027-02-28')
  assert.equal(addDaysToPlainDate('2028-03-01', -1), '2028-02-29')
  assert.equal(addDaysToPlainDate('2026-10-09T00:00', 0), '2026-10-09')
})

test('addMonthsToPlainDate keeps the day or takes the last one of a shorter month', () => {
  assert.equal(addMonthsToPlainDate('2027-01-22', -1), '2026-12-22')
  assert.equal(addMonthsToPlainDate('2027-01-22', -2), '2026-11-22')
  assert.equal(addMonthsToPlainDate('2026-10-15', 3), '2027-01-15')
  assert.equal(addMonthsToPlainDate('2027-03-31', -1), '2027-02-28')
  assert.equal(addMonthsToPlainDate('2028-03-31', -1), '2028-02-29')
  assert.equal(addMonthsToPlainDate('2026-12-31', 2), '2027-02-28')
})
