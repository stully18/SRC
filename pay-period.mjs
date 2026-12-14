import { pathToFileURL } from 'node:url'
import { fetchRows, normalize, offsetDay } from './shifts.mjs'

export function payPeriod(number) {
  if (!Number.isInteger(number) || number < 1 || number > 26) {
    throw new Error('Choose a 2027 pay period number from 1 through 26.')
  }
  const start = offsetDay('2026-12-14', (number - 1) * 14)
  return { start, end: offsetDay(start, 13) }
}

export function scheduledHours(rows, { start, end }) {
  // Compare Eastern wall-clock dates so boundaries stay at local midnight.
  const stamp = value => Date.parse(value + 'Z')
  const startAt = stamp(start + 'T00:00:00')
  const endAt = stamp(offsetDay(end, 1) + 'T00:00:00')
  const employees = new Map()
  const seen = new Set()
  let skipped = 0

  for (const row of rows) {
    if (row.PUBLISHED !== 'Y') continue
    const id = String(row.W2W_EMPLOYEE_ID ?? '').trim()
    const employeeNumber = String(row.EMPLOYEE_NUMBER ?? '').trim()
    const employee = id ? 'w2w:' + id : employeeNumber ? 'employee:' + employeeNumber : ''
    const [shift] = normalize([row]).shifts
    if (!shift || !employee) {
      skipped++
      continue
    }
    const from = stamp(shift.start)
    const to = stamp(shift.end)
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
      skipped++
      continue
    }
    const overlap = Math.min(endAt, to) - Math.max(startAt, from)
    if (overlap <= 0) continue

    const shiftId = String(row.SHIFT_ID ?? '').trim()
    if (shiftId && seen.has(shiftId)) continue
    if (shiftId) seen.add(shiftId)

    const duration = String(row.DURATION ?? '').trim()
    const hours = duration && Number.isFinite(Number(duration)) && Number(duration) >= 0
      ? Number(duration) * (overlap / (to - from))
      : overlap / 3_600_000
    const total = employees.get(employee) ?? { name: shift.name, hours: 0, shifts: [] }
    total.hours += hours
    total.shifts.push({ ...shift, hours })
    employees.set(employee, total)
  }

  for (const employee of employees.values()) {
    employee.shifts.sort((a, b) => a.start.localeCompare(b.start))
  }

  return { employees: [...employees.values()].sort((a, b) => a.name.localeCompare(b.name)), skipped }
}

async function main() {
  const args = process.argv.slice(2)
  const summary = args.includes('--summary')
  const period = payPeriod(Number(args.find(arg => arg !== '--summary')))
  // fetchRows already looks back one day for overnight shifts.
  const rows = await fetchRows({ today: period.start, tomorrow: period.end })
  const result = scheduledHours(rows, period)
  console.log(period.start + ' to ' + period.end + ' ET | Published scheduled hours')
  if (!summary) {
    for (const employee of result.employees) {
      console.log(employee.name.replace(/[\x00-\x1f\x7f]/g, ' ') + '\t' + employee.hours.toFixed(2))
    }
  }
  const hours = result.employees.reduce((sum, employee) => sum + employee.hours, 0)
  console.log(result.employees.length + ' workers | ' + hours.toFixed(2) + ' hours | ' + result.skipped + ' unreadable or unidentified published shifts')
  if (result.skipped) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
