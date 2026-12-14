import assert from 'node:assert/strict'
import test from 'node:test'
import { Temporal } from '@js-temporal/polyfill'
import { statsRange } from './production.mjs'

const today = Temporal.PlainDate.from('2026-12-16')
const range = query => statsRange(new URLSearchParams(query), today)

test('stats default to the last four weeks, Monday-based', () => {
  const { from, to } = range('')
  assert.deepEqual([from, to], ['2026-11-23', '2026-12-16'])
})

test('stats presets cover this week, last week, and last month', () => {
  const find = label => range('').presets.find(p => p.label === label)
  assert.deepEqual([find('This week').from, find('This week').to], ['2026-12-14', '2026-12-16'])
  assert.deepEqual([find('Last week').from, find('Last week').to], ['2026-12-07', '2026-12-13'])
  assert.deepEqual([find('Last month').from, find('Last month').to], ['2026-11-01', '2026-11-30'])
})

test('stats reject reversed, impossible, partial, and oversized ranges', () => {
  for (const query of ['from=2026-12-10&to=2026-12-01', 'from=2026-02-30&to=2026-03-01',
    'from=2026-12-01', 'from=2020-01-01&to=2026-12-01']) assert.ok(range(query).error, query)
  assert.equal(range('from=2026-12-01&to=2026-12-07').error, undefined)
})
