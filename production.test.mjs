import assert from 'node:assert/strict'
import test from 'node:test'
import { Temporal } from '@js-temporal/polyfill'
import { groupMemberships, statsRange } from './production.mjs'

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

test('membership stats merge every guest variant and spelling variants of other types', () => {
  const row = (membership, entries, paid, net) => ({ membership, entries: String(entries), paid: String(paid), net: String(net) })
  const types = groupMemberships([
    row('Undergraduate', 65, 0, 0), row('undergraduate', 1, 0, 0), row('Full-Time Undergraduate', 4, 0, 0), row('Undergrad', 2, 0, 0), row('Add on', 1, 1, 26913), row('Add-On', 2, 2, 2000),
    row('Guest (Davison M.)', 1, 1, 500), row('Guest(Angela Maza)', 1, 1, 500), row('Guest Not Affiliated', 1, 1, 1500),
    row('Not recorded', 3, 3, 900)
  ])
  assert.deepEqual(types.map(({ name, entries, paid, net }) => [name, entries, paid, net]), [
    ['Undergraduate', 72, 0, 0], ['Add-On', 3, 3, 28913], ['Guest', 3, 3, 2500], ['Not recorded', 3, 3, 900]
  ])
})
