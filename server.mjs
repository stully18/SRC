import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { fetchEmployeeRows, fetchRows, normalize, offsetDay, sampleRows, scheduleClock } from './shifts.mjs'
import { payPeriod, scheduledHours } from './pay-period.mjs'
import { theme } from './theme.mjs'
import { dpr } from './dpr.mjs'
import { production } from './production.mjs'
import { navScript, policy, register, scriptTag } from './shell.mjs'

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]))

function timeLabel(timestamp, day) {
  const [hour, minute] = timestamp.slice(11).split(':')
  const time = (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) < 12 ? ' AM' : ' PM')
  return timestamp.startsWith(day) ? time : timestamp.slice(5, 10).replace('-', '/') + ' ' + time
}

function row(shift, day, label, showDescription) {
  const description = showDescription && shift.description
    ? '<small class="shift-description">' + escape(shift.description) + '</small>' : ''
  return '<li><div><strong>' + escape(shift.name) + '</strong><small>' + escape(shift.role)
    + '</small>' + description + '</div><div class="time">'
    + (label ? '<small>' + label + '</small>' : '')
    + timeLabel(shift.start, day) + '–' + timeLabel(shift.end, day) + '</div></li>'
}

function section(title, rows, empty) {
  return '<section><h3>' + title + '</h3>' + (rows.length
    ? '<ul>' + rows.join('') + '</ul>'
    : '<p>' + empty + '</p>') + '</section>'
}

function board(shifts, { now, today, tomorrow }, showDescription) {
  const onNow = shifts.filter(shift => shift.start <= now && now < shift.end)
  const upcoming = new Map()
  for (const shift of shifts) {
    if (shift.start > now && shift.start.startsWith(today) && !upcoming.has(shift.position)) {
      upcoming.set(shift.position, shift.start)
    }
  }
  const next = shifts.filter(shift => upcoming.get(shift.position) === shift.start)
  const tomorrowEnd = offsetDay(tomorrow, 1) + 'T00:00:00'
  const tomorrowStart = tomorrow + 'T00:00:00'
  const tomorrowShifts = shifts.filter(shift => shift.start < tomorrowEnd && shift.end > tomorrowStart)
  const first = tomorrowShifts[0]?.start
  const last = tomorrowShifts.reduce((latest, shift) => shift.end > latest ? shift.end : latest, '')
  const edges = tomorrowShifts.filter(shift => shift.start === first || shift.end === last)

  return '<div class="shift-grid">'
    + section('On now', onNow.map(shift => row(shift, today, 'Scheduled', showDescription)), 'Nobody is scheduled right now.')
    + section('Up next', next.map(shift => row(shift, today, 'Next shift', showDescription)), 'No more shifts start today.')
    + section('Tomorrow', edges.map(shift => row(shift, tomorrow,
      shift.start === first && shift.end === last ? 'First and last' : shift.start === first ? 'First in' : 'Last out',
      showDescription
    )), 'No published shifts found for tomorrow.')
    + '</div>'
}

const poolPosition = /^(?:lifeguards?|hac|eastern express|rec swim|(?:rider )?swim team)$/

function groupShifts(shifts) {
  const groups = { SRC: [], Pool: [], Miscellaneous: [] }
  for (const shift of shifts) {
    const role = shift.role.trim().toLowerCase().replace(/\s+/g, ' ')
    const poolAssignment = poolPosition.test(role)
    const group = poolAssignment ? 'Pool' : ['mod', 'csr'].includes(role) ? 'SRC' : 'Miscellaneous'
    groups[group].push(shift)
  }

  return groups
}

function groupedBoard(shifts, clock) {
  return '<main>' + Object.entries(groupShifts(shifts))
    .map(([name, shifts]) => '<div class="shift-group"><h2>' + name + '</h2>'
      + board(shifts, clock, name === 'Miscellaneous') + '</div>')
    .join('') + '</main>'
}

const weekDateLabel = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'
})

const weekScrollScript = register(`const grid = document.querySelector('.week-scroll')
const scrollbar = document.querySelector('.week-scroll-top')
const table = grid.querySelector('table')
const resize = new ResizeObserver(() => {
  if (!grid.isConnected) {
    resize.disconnect()
    return
  }
  scrollbar.firstElementChild.style.width = grid.scrollWidth + 'px'
  scrollbar.hidden = grid.scrollWidth <= grid.clientWidth
  scrollbar.scrollLeft = grid.scrollLeft
})
resize.observe(grid)
resize.observe(table)
scrollbar.addEventListener('scroll', () => { grid.scrollLeft = scrollbar.scrollLeft })
grid.addEventListener('scroll', () => { scrollbar.scrollLeft = grid.scrollLeft })

let drag
grid.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse' || event.button !== 0 ||
      !table.contains(event.target) || grid.scrollWidth <= grid.clientWidth) return
  event.preventDefault()
  drag = { id: event.pointerId, x: event.clientX, start: grid.scrollLeft }
  grid.setPointerCapture(drag.id)
  grid.classList.add('week-dragging')
})
grid.addEventListener('pointermove', event => {
  if (drag?.id === event.pointerId) grid.scrollLeft = drag.start + drag.x - event.clientX
})
grid.addEventListener('lostpointercapture', event => {
  if (drag?.id !== event.pointerId) return
  drag = undefined
  grid.classList.remove('week-dragging')
})`)

function weekGrid(days, result) {
  const headings = days.map(day => '<th scope="col"><time datetime="' + day + '">'
    + weekDateLabel.format(new Date(day)) + '</time></th>').join('')
  const opening = 6 * 60 + 30
  const closing = 22 * 60
  const minutesPerSlot = 30
  const wallTime = minutes => String(Math.floor(minutes / 60)).padStart(2, '0')
    + ':' + String(minutes % 60).padStart(2, '0') + ':00'
  const duration = closing - opening
  const percent = minutes => 100 * (minutes - opening) / duration
  const minutes = timestamp => {
    const [hours, minutes, seconds] = timestamp.slice(11).split(':').map(Number)
    return hours * 60 + minutes + (seconds || 0) / 60
  }
  const axis = Array.from({ length: duration / minutesPerSlot + 1 }, (_, index) => {
    const minute = opening + index * minutesPerSlot
    return '<span style="top:' + percent(minute) + '%">'
      + timeLabel(days[0] + 'T' + wallTime(minute), days[0]) + '</span>'
  }).join('')
  const rows = Object.entries(groupShifts(result.shifts)).map(([area, shifts]) => {
    const cells = days.map(day => {
      const opens = day + 'T' + wallTime(opening)
      const closes = day + 'T' + wallTime(closing)
      const laneEnds = []
      const bars = shifts.filter(shift => shift.start < closes && shift.end > opens)
        .sort((a, b) => a.start.localeCompare(b.start))
        .map(shift => {
          const start = minutes(shift.start < opens ? opens : shift.start)
          const end = minutes(shift.end > closes ? closes : shift.end)
          let lane = laneEnds.findIndex(lastEnd => lastEnd <= start)
          if (lane === -1) lane = laneEnds.length
          laneEnds[lane] = end
          return { shift, start, end, lane }
        })
      return '<td><div class="week-timeline" style="--lanes:' + Math.max(1, laneEnds.length) + '">'
        + bars.map(({ shift, start, end, lane }) => {
          const range = timeLabel(shift.start, day) + '–' + timeLabel(shift.end, day)
          const label = [shift.name, shift.role, range, shift.description].filter(Boolean).join(' · ')
          return '<div class="week-shift" style="top:' + percent(start) + '%;bottom:' + (100 - percent(end))
            + '%;left:' + (100 * lane / laneEnds.length) + '%;width:' + (100 / laneEnds.length)
            + '%" title="' + escape(label) + '" aria-label="' + escape(label) + '"><strong>'
            + escape(shift.name) + '</strong> <small>' + escape(shift.role) + '</small></div>'
        }).join('') + '</div></td>'
    }).join('')
    return '<tbody><tr class="week-area"><th scope="rowgroup" colspan="' + (days.length + 1) + '"><span>' + area + '</span></th></tr>'
      + '<tr><th scope="row" class="week-time"><div class="week-axis">' + axis + '</div></th>' + cells + '</tr></tbody>'
  }).join('')
  return '<div class="week-scroll-top" tabindex="0" role="region" aria-label="Scroll weekly schedule horizontally" hidden><div></div></div>'
    + '<div class="week-scroll" style="--week-intervals:' + duration / minutesPerSlot
    + '" tabindex="0" role="region" aria-label="Weekly shift grid">'
    + '<table><thead><tr><th scope="col">Shift time</th>' + headings + '</tr></thead>'
    + rows + '</table></div>' + scriptTag(weekScrollScript)
}

async function loadHistory(url, live, clock) {
  const date = url.searchParams.get('week') ?? clock.today
  const selectedDay = new Date(date + 'T00:00:00Z')
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(selectedDay.getTime())
    || selectedDay.toISOString().slice(0, 10) !== date || date < '1001-01-01' || date > '9998-12-31') {
    return { status: 400, content: '<main><p role="alert">Choose a valid date.</p><p><a href="/history">This week</a></p></main>' }
  }
  const monday = offsetDay(date, -((selectedDay.getUTCDay() + 6) % 7))
  const days = Array.from({ length: 7 }, (_, index) => offsetDay(monday, index))
  const sunday = days.at(-1)
  const header = `<main class="history"><h2>Schedule history</h2><p>Published shifts · Eastern time</p>
<nav class="week-nav" aria-label="Choose week">
<a href="/history?week=${offsetDay(monday, -7)}">Previous week</a>
<a href="/history">This week</a><a href="/history?week=${offsetDay(monday, 7)}">Next week</a>
<form action="/history"><label for="week">Jump to date</label>
<input id="week" name="week" type="date" value="${date}" required><button>Go</button></form></nav>
<h3>${monday} to ${sunday}</h3>`
  try {
    const rows = live ? await fetchRows({ today: monday, tomorrow: sunday })
      : days.flatMap(today => sampleRows({ today, tomorrow: offsetDay(today, 1) })
        .filter(shift => shift.START_DATE === today))
    const result = normalize(rows)
    const warning = result.skipped
      ? '<p role="status">' + result.skipped + ' published shifts had unreadable dates or times.</p>' : ''
    return { status: 200, content: header + warning + weekGrid(days, result) + '</main>' }
  } catch (error) {
    return { status: 502, content: header + '<p class="error" role="alert">' + escape(error.message) + '</p></main>' }
  }
}

const payPeriodScript = register("document.getElementById('period').addEventListener('change', event => event.target.form.requestSubmit())")

function payPeriodShift(shift) {
  const day = shift.start.slice(0, 10)
  return `<li><div><strong>${day} · ${escape(shift.role)}</strong>
<small>${timeLabel(shift.start, day)}–${timeLabel(shift.end, day)}</small></div>
<span>${shift.hours.toFixed(2)} h</span></li>`
}

function payPeriodReport(number, report) {
  const options = Array.from({ length: 26 }, (_, index) => {
    const value = index + 1
    const { start, end } = payPeriod(value)
    return `<option value="${value}"${value === number ? ' selected' : ''}>${value} · ${start} to ${end}</option>`
  }).join('')
  const rows = report?.employees.map(({ name, hours, shifts }) => `
<tr><th scope="row">${escape(name)}</th><td><details class="pay-breakdown">
<summary aria-label="${hours.toFixed(2)} hours for ${escape(name)}, shift breakdown">${hours.toFixed(2)}</summary>
<ul aria-label="Shifts in this total">${shifts.map(payPeriodShift).join('')}</ul>
</details></td></tr>`).join('')
  const total = report?.employees.reduce((sum, worker) => sum + worker.hours, 0)
  return `<main><section class="report"><h2>2027 student pay periods</h2>
<form action="/pay-periods"><label for="period">Pay period</label>
<select id="period" name="period">${options}</select><button type="submit">Refresh hours</button></form>
${scriptTag(payPeriodScript)}
<p>Published scheduled hours (ET). Select a worker’s hours to see the shifts in their total. Use approved time entries for payroll.</p>
${report?.skipped ? '<p role="status">' + report.skipped + ' unreadable or unidentified published shifts were excluded.</p>' : ''}
${rows ? `<table><thead><tr><th scope="col">Worker</th><th scope="col">Hours</th></tr></thead>
<tbody>${rows}</tbody><tfoot><tr><th scope="row">Total · ${report.employees.length} workers</th><td>${total.toFixed(2)}</td></tr></tfoot></table>`
: report ? '<p>No published shifts found for this period.</p>' : ''}
</section></main>`
}

async function loadPayPeriod(url, live, clock) {
  const requested = url.searchParams.get('period')
  const number = requested === null
    ? Array.from({ length: 26 }, (_, index) => index + 1).find(value => {
      const { start, end } = payPeriod(value)
      return start <= clock.today && clock.today <= end
    }) ?? 1 : Number(requested)
  if (!Number.isInteger(number) || number < 1 || number > 26) {
    return { status: 400, content: '<p role="alert">Choose a pay period from 1 to 26.</p>' + payPeriodReport(1) }
  }
  const period = payPeriod(number)
  try {
    const rows = live ? await fetchRows({ today: period.start, tomorrow: period.end })
      : sampleRows({ today: period.start, tomorrow: offsetDay(period.start, 1) })
        .map(row => ({ ...row, W2W_EMPLOYEE_ID: row.FIRST_NAME }))
    return { status: 200, content: payPeriodReport(number, scheduledHours(rows, period)) }
  } catch (error) {
    return { status: 502, content: '<p class="error" role="alert">' + escape(error.message) + '</p>' + payPeriodReport(number) }
  }
}

function employeeStatus(value) {
  const status = String(value ?? '').trim().toLowerCase()
  // The live WhenToWork roster uses 0 for its currently scheduled employees.
  if (['0', 'a', 'active'].includes(status)) return 'Active'
  if (['i', 'inactive'].includes(status)) return 'Inactive'
  return 'Unverified'
}

function employeePhone(row) {
  const phone = [row.PHONE, row.MOBILE_PHONE, row.PHONE_2]
    .map(value => String(value ?? '').trim()).find(Boolean)
  if (!phone) return '—'
  const dial = phone.replace(/[\s().\-–—]/g, '')
  const formatted = dial.replace(/^(?:\+?1)?(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3')
  const label = formatted === dial ? phone : formatted
  return /^\+?\d{7,15}$/.test(dial)
    ? '<a href="tel:' + dial + '">' + escape(label) + '</a>' : escape(phone)
}

const rosterRoles = ['CSR', 'MOD', 'Official', 'Graduate Assistant', 'Lifeguard']
const printScript = register("document.getElementById('print-roster').addEventListener('click', () => window.print())")

function employeePositions(shifts) {
  const positions = new Map()
  for (const shift of shifts) {
    if (shift.PUBLISHED !== 'Y' || !shift.W2W_EMPLOYEE_ID) continue
    const name = String(shift.POSITION_NAME ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const role = poolPosition.test(name) ? 'Lifeguard'
      : name === 'mod+' ? 'MOD' : rosterRoles.find(label => label.toLowerCase() === name)
    if (!role) continue
    const employee = String(shift.W2W_EMPLOYEE_ID)
    if (!positions.has(employee)) positions.set(employee, new Set())
    positions.get(employee).add(role)
  }
  return positions
}

function rosterGroup(role, employees, showStatus) {
  const rows = employees.map(({ name, status, row }) =>
    '<tr><th scope="row">' + escape(name) + '</th><td class="roster-phone">' + employeePhone(row)
      + '</td>' + (showStatus ? '<td class="roster-status">' + status + '</td>' : '') + '</tr>'
  ).join('')
  return '<div class="roster-group"><h3>' + role + '</h3>' + (rows
    ? '<table><thead><tr><th scope="col">Employee</th><th scope="col" class="roster-phone">Phone</th>'
      + (showStatus ? '<th scope="col" class="roster-status">Status</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody></table>'
    : '<p>No employees match.</p>') + '</div>'
}

async function loadEmployees(url, live, clock) {
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 120)
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const all = url.searchParams.get('status') === 'all'
  const form = `<main><section class="report roster"><h2>Employee phone roster</h2>
<form action="/employees"><label for="q">Employee name</label><input id="q" name="q" type="search" value="${escape(query)}" maxlength="120">
<label for="status">Status</label><select id="status" name="status"><option value="active">Active</option>
<option value="all"${all ? ' selected' : ''}>All statuses</option></select><button>Show employees</button>
<button type="button" id="print-roster">Print roster</button></form>${scriptTag(printScript)}`
  try {
    if (!live) return { status: 200, content: form + '<p>Connect WhenToWork to view your employee roster.</p></section></main>' }
    const start = offsetDay(clock.today, -28)
    const [rows, shifts] = await Promise.all([
      fetchEmployeeRows(),
      fetchRows({ today: offsetDay(start, 1), tomorrow: clock.tomorrow })
    ])
    const positions = employeePositions(shifts)
    const employees = rows.map(row => {
      const first = String(row.FIRST_NAME ?? '').trim()
      const last = String(row.LAST_NAME ?? '').trim()
      return { first, last, name: [first, last].filter(Boolean).join(' ') || 'Unnamed employee', status: employeeStatus(row.STATUS),
        roles: positions.get(String(row.W2W_EMPLOYEE_ID)) ?? new Set(), row }
    }).sort((a, b) => a.last.localeCompare(b.last) || a.first.localeCompare(b.first))
    const matching = employees.filter(employee =>
      (all || employee.status === 'Active') && terms.every(term => employee.name.toLowerCase().includes(term))
    )
    const other = matching.filter(employee => !employee.roles.size)
    const groups = rosterRoles.map(role => rosterGroup(role, matching.filter(employee => employee.roles.has(role)), all)).join('')
    const content = `<p>Published shift positions · ${start} to ${clock.tomorrow} ET</p>
<p>${matching.length} ${all ? 'employees' : 'active employees'} shown. Employees can appear in multiple groups.</p>
${groups}${other.length ? rosterGroup('Other employees', other, all) : ''}`
    return { status: 200, content: form + content + '</section></main>' }
  } catch (error) {
    return { status: 502, content: form + '<p class="error" role="alert">' + escape(error.message) + '</p></section></main>' }
  }
}

function page(mode, clock, result, error, reportContent, path, signedIn) {
  const links = [
    ['/', 'Shift board'], ['/history', 'Schedule history'],
    ['/pay-periods', 'Pay periods'], ['/employees', 'Employees'], ['/production', 'Production Log'], ['/dpr', 'DPR']
  ]
  const title = links.find(([href]) => href === path)?.[1] ?? 'Staff dashboard'
  const nav = links.map(([href, label]) => `<a href="${href}" data-swap${path === href ? ' aria-current="page"' : ''}>${label}</a>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · SRC</title>
<style>${theme}
  html { scrollbar-gutter: stable }
  body { max-width: 80rem; margin: auto; padding: 0 clamp(1rem, 4vw, 3rem) clamp(1rem, 4vw, 3rem) }
  header { display: flex; align-items: center; gap: .6rem 1.25rem; flex-wrap: wrap; padding: .85rem 0; margin-bottom: 1.5rem; border-bottom: 1px solid var(--line); background: var(--canvas) }
  @media (min-width: 700px) { header { position: sticky; top: 0; z-index: 10 } }
  header nav { flex: 1; justify-content: center; gap: .4rem }
  header form { margin: 0 }
  .page-head { text-align: center; margin-bottom: 1.5rem }
  .page-head a { margin-top: .9rem }
  #view { transition: opacity 120ms ease }
  #view[aria-busy="true"] { opacity: .55; pointer-events: none }
  #view h1:focus { outline: none }
  @media (prefers-reduced-motion: reduce) { #view { transition: none } }
  h1 { font-size: clamp(2rem, 5vw, 3rem); letter-spacing: -.055em; line-height: 1.1; margin: 0 }
  p { color: var(--muted); line-height: 1.5; margin: .7rem 0 0 }
  a { display: inline-block; padding: .6rem .9rem; color: white; background: var(--accent); border-radius: .4rem; text-decoration: none }
  .brand { display: inline-grid; place-items: center; padding: .3rem .55rem; border-radius: .5rem; background: var(--accent); color: var(--surface); font-weight: 750; font-size: .875rem }
  header nav a, header button { display: inline-flex; align-items: center; min-height: 2.5rem; color: var(--accent-dark); background: transparent; font-weight: 650; font-size: .875rem; padding: 0 .8rem }
  header button:hover, header nav a:hover, header nav [aria-current] { background: var(--accent-wash); color: var(--accent-dark) }
  @media (max-width: 699px) {
    header { justify-content: space-between }
    header nav { order: 3; flex: 1 1 100%; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .3rem }
    header nav a { justify-content: center; text-align: center; padding: 0 .3rem; line-height: 1.2 }
  }
  .shift-group + .shift-group { margin-top: 2rem }
  .shift-group h2 { margin: 0 0 .65rem }
  .shift-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem }
  section { background: white; border: 1px solid var(--line); border-radius: .7rem; padding: 1rem }
  .shift-grid section { box-shadow: var(--shadow); border-radius: var(--radius) }
  .shift-grid section:first-child { border-top: .2rem solid var(--accent) }
  h3 { font-size: 1.1rem; margin: 0 }
  ul { list-style: none; padding: 0; margin: .5rem 0 0 }
  li { display: flex; justify-content: space-between; gap: .75rem; border-top: 1px solid var(--line-soft); padding: .8rem 0; overflow-wrap: anywhere }
  li:last-child { padding-bottom: 0 }
  small { display: block; color: var(--muted); font-size: .8rem }
  .time { text-align: right; font-size: .875rem; font-variant-numeric: tabular-nums }
  .error { border-left: .25rem solid var(--accent); background: #fff; padding: 1rem }
  nav, .report form { display: flex; gap: .65rem; flex-wrap: wrap; align-items: center }
  .report form { margin-top: 1rem }
  .report select, .report button { font: inherit; padding: .45rem; max-width: 100% }
  .report table { width: 100%; border-collapse: collapse; margin-top: 1rem }
  .report th, .report td { border-bottom: 1px solid var(--line); padding: .55rem; text-align: left }
  .report th:last-child, .report td:last-child { text-align: right; font-variant-numeric: tabular-nums }
  .report th, .report td { vertical-align: top }
  .pay-breakdown summary { cursor: pointer; color: var(--accent); text-decoration: underline; padding: .15rem 0 }
  .pay-breakdown li { text-align: left; font-size: .875rem }
  .pay-breakdown li span { white-space: nowrap }
  .roster input { font: inherit; padding: .45rem; max-width: 100% }
  .roster-group { margin-top: 1.35rem }
  .roster-group table { margin-top: .55rem; table-layout: fixed }
  .roster .roster-group :is(th, td) { text-align: left; overflow-wrap: anywhere }
  .roster-group thead { background: var(--accent-wash); color: var(--accent-dark) }
  .roster-group tbody th { font-weight: 500 }
  .roster-group tbody tr:nth-child(even) { background: #f8f5f5 }
  .roster-phone { width: 34%; font-variant-numeric: tabular-nums }
  .roster-status { width: 19% }
  .roster td a { display: inline; padding: 0; background: transparent; color: var(--accent); text-decoration: underline }
  @page employee-roster { margin: .55in }
  @media print {
    body:has(.roster) { page: employee-roster; max-width: none; padding: 0; background: white; color: black }
    body:has(.roster) :is(header, .page-head), .roster form { display: none }
    .roster { border: 0; padding: 0; font-size: 10.5pt }
    .roster-group { margin-top: 0 }
    .roster-group + .roster-group { break-before: page }
    .roster h3 { break-after: avoid; font-size: 15pt; padding-top: .25rem }
    .roster thead { display: table-header-group; color: black }
    .roster thead th { border-bottom: 1.5px solid black }
    .roster-group :is(th, td) { padding: .28rem .45rem; border-bottom: 1px solid #bbb }
    .roster tr { break-inside: avoid }
    .roster td a { color: black; text-decoration: none }
  }
  .week-nav, .week-scroll { margin: 1rem 0 }
  .week-nav form { display: flex; align-items: center; flex-wrap: wrap; gap: .45rem }
  .week-nav input, .week-nav button { font: inherit; padding: .4rem }
  .week-scroll { overflow: auto; border: 1px solid var(--line); border-radius: .7rem; background: white }
  .week-scroll-top { overflow-x: scroll; overflow-y: hidden }
  .week-scroll-top > div { height: 1px }
  .week-scroll-top:not([hidden]) + .week-scroll { margin-top: .25rem }
  .week-scroll table { cursor: grab }
  .week-scroll.week-dragging, .week-scroll.week-dragging table { cursor: grabbing; user-select: none }
  .week-scroll table { width: 100%; border-spacing: 0 }
  .week-scroll th, .week-scroll td { text-align: left; vertical-align: top; padding: .55rem .65rem; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line) }
  .week-scroll tr > :last-child { border-right: 0 }
  .week-scroll th { background: var(--canvas) }
  .week-scroll :is(thead th:first-child, .week-time, .week-area span) { position: sticky; left: 0; z-index: 1 }
  .week-scroll .week-time { min-width: 5.5rem; font-size: .8rem; font-variant-numeric: tabular-nums }
  .week-scroll .week-area th { background: var(--accent-wash); color: var(--accent-dark); padding-inline: 0 }
  .week-scroll .week-area span { padding-inline: .65rem }
  .week-scroll :is(thead th:not(:first-child), td) { min-width: 9rem }
  .week-scroll td { padding-inline: 0 }
  .week-scroll { --week-interval-height: 32px }
  .week-axis,.week-timeline { position: relative; height: calc(var(--week-intervals) * var(--week-interval-height)) }
  .week-axis span { position: absolute; left: 0; white-space: nowrap; transform: translateY(-50%) }
  .week-timeline { min-width: calc(var(--lanes) * 9rem); background: repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px var(--week-interval-height)) }
  .week-shift { position: absolute; box-sizing: border-box; overflow: hidden; padding: 0 .35rem; font-size: .8rem;
    background: var(--accent-wash); color: var(--accent-dark); border: 1px solid var(--line); border-radius: .25rem }
  .week-shift small { font-size: inherit }

  .no-shifts { color: var(--muted) }
  .shift-description { white-space: pre-wrap }
  @media (max-width: 790px) { .shift-grid { grid-template-columns: 1fr } }
</style>
</head>
<body>
<header><span class="brand">SRC</span><nav aria-label="Dashboard">${nav}</nav>
${signedIn ? '<form method="post"><button name="action" value="sign-out">Sign out</button></form>' : ''}</header>
<div id="view">
<div class="page-head"><h1 tabindex="-1">${title}</h1>
<p>${path === '/production' ? '' : mode + ' · '}${clock.today} · ${timeLabel(clock.now, clock.today)} ET</p>
${path === '/' ? '<a href="/" data-swap>Refresh</a>' : ''}</div>
${reportContent ?? (error ? '<p class="error" role="alert">' + escape(error) + '</p>' : groupedBoard(result.shifts, clock))}
${result?.skipped ? '<p role="status">' + result.skipped + ' published shifts could not be displayed because their dates or times were unreadable.</p>' : ''}
</div>
${scriptTag(navScript)}
</body>
</html>`
}

export async function handleRequest(request, response, route, form) {
  const url = new URL('http://localhost' + request.url)
  const live = Boolean(process.env.W2W_ASSIGNED_SHIFT_URL || process.env.W2W_API_KEY)
  url.pathname = route ?? url.pathname
  const signedIn = true
  if (route === '/dpr') {
    return dpr(request, response, form, content =>
      page('Daily Production Report', scheduleClock(), null, null, content, route, true))
  }
  if (route === '/production') {
    return production(request, response, url, form, escape, content =>
      page('Production Log', scheduleClock(), null, null, content, route, true))
  }
  const reportLoaders = { '/history': loadHistory, '/pay-periods': loadPayPeriod, '/employees': loadEmployees }
  if ((url.pathname !== '/' && !Object.hasOwn(reportLoaders, url.pathname)) || request.method !== 'GET') {
    response.writeHead(404).end()
    return
  }

  const clock = scheduleClock()
  const mode = live ? 'Live WhenToWork' : 'Sample schedule'
  let html
  let status = 200
  const load = reportLoaders[url.pathname]
  if (load) {
    const report = await load(url, live, clock)
    status = report.status
    html = page(mode, clock, null, null, report.content, url.pathname, signedIn)
  } else try {
    const rows = live ? await fetchRows(clock) : sampleRows(clock)
    html = page(mode, clock, normalize(rows), null, null, url.pathname, signedIn)
  } catch (error) {
    status = 502
    html = page(mode, clock, null, error.message, null, url.pathname, signedIn)
  }
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': policy(),
    'X-Content-Type-Options': 'nosniff'
  }).end(html)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {
    try {
      const rows = await fetchRows(scheduleClock())
      const { shifts, skipped } = normalize(rows)
      console.log('Connected to WhenToWork. Received ' + rows.length + ' assigned shifts, including '
        + shifts.length + ' displayable published shifts. Unreadable published shifts: ' + skipped + '.')
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  } else {
    const port = Number(process.env.PORT || 3000)
    const { default: dashboard } = await import('./api/dashboard.js')
    createServer(dashboard).listen(port, '127.0.0.1', () => console.log('SRC Shift Board is at http://127.0.0.1:' + port))
  }
}
