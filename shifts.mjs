const eastern = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit'
})

export function offsetDay(day, days) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function scheduleClock(date = new Date()) {
  const now = eastern.format(date).replace(' ', 'T')
  const today = now.slice(0, 10)
  return { now, today, tomorrow: offsetDay(today, 1) }
}

function apiDate(day) {
  const [year, month, date] = day.split('-')
  return [month, date, year].join('/')
}

function shiftDate(value) {
  const input = String(value ?? '').trim()
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(input)
  if (us) return [us[3], us[1].padStart(2, '0'), us[2].padStart(2, '0')].join('-')
  return /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(input) ? input.slice(0, 10) : ''
}

function shiftTime(value) {
  const match = /^(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?\s*(AM|PM)?$/i.exec(String(value ?? '').trim())
  if (!match) return ''
  const [, hours, minutes, seconds = '00', meridiem] = match
  if (minutes === undefined && !meridiem) return ''
  let hour = Number(hours)
  if (Number(minutes) > 59 || Number(seconds) > 59) return ''
  if (meridiem) {
    if (hour < 1 || hour > 12) return ''
    hour = hour % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0)
  } else if (hour > 23) return ''
  return [String(hour).padStart(2, '0'), minutes ?? '00', seconds].join(':')
}

export function normalize(rows) {
  let skipped = 0
  const shifts = []
  for (const row of rows) {
    if (row.PUBLISHED !== 'Y') continue
    const startDate = shiftDate(row.START_DATE)
    const endDate = shiftDate(row.END_DATE)
    const startTime = shiftTime(row.START_TIME)
    const endTime = shiftTime(row.END_TIME)
    const start = startDate + 'T' + startTime
    const end = endDate + 'T' + endTime
    if (!startDate || !endDate || !startTime || !endTime || end <= start) {
      skipped++
      continue
    }
    shifts.push({
      name: [row.FIRST_NAME, row.LAST_NAME].filter(Boolean).join(' ') || 'Staff member',
      role: String(row.POSITION_NAME || 'Unspecified position'),
      description: String(row.DESCRIPTION ?? '').trim(),
      position: String(row.POSITION_ID || row.POSITION_NAME || ''),
      start,
      end
    })
  }
  shifts.sort((a, b) => a.start.localeCompare(b.start))
  return { shifts, skipped }
}

function readRows(payload) {
  if (payload && !Array.isArray(payload) && typeof payload === 'object') {
    const arrays = Object.values(payload).filter(Array.isArray)
    const populated = arrays.filter(rows => rows.length && rows.every(row => row && 'PUBLISHED' in Object(row)))
    payload = populated.length === 1 ? populated[0] : arrays.length === 1 ? arrays[0] : null
  }
  if (!Array.isArray(payload) || !payload.every(row => row && ['SHIFT_ID', 'PUBLISHED', 'START_DATE'].every(field => Object.hasOwn(row, field)))) {
    throw new Error('WhenToWork returned an unexpected response. Check that the URL is for AssignedShiftList and that the API key and IP settings are correct.')
  }
  return payload
}

function assignedShiftUrl(env) {
  if (!env.W2W_ASSIGNED_SHIFT_URL || !env.W2W_API_KEY) {
    throw new Error('Set W2W_ASSIGNED_SHIFT_URL and W2W_API_KEY in .env first.')
  }
  let url
  try {
    url = new URL(env.W2W_ASSIGNED_SHIFT_URL)
  } catch {
    throw new Error('Copy the full AssignedShiftList URL from WhenToWork.')
  }
  if (url.protocol !== 'https:' || !/(^|\.)(when2work\.com|whentowork\.com)$/i.test(url.hostname)
      || !/\/api\/assignedshiftlist\/?$/i.test(url.pathname) || url.username || url.password) {
    throw new Error('Use the HTTPS AssignedShiftList endpoint copied directly from WhenToWork.')
  }
  for (const name of [...url.searchParams.keys()]) {
    if (['key', 'start_date', 'end_date'].includes(name.toLowerCase())) url.searchParams.delete(name)
  }
  return url
}

async function requestWhenToWork(url, env, request) {
  let response
  try {
    response = await request(url, {
      headers: { key: env.W2W_API_KEY, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    })
  } catch {
    throw new Error('Could not reach WhenToWork. Check your connection and the copied URL.')
  }
  if (!response.ok) {
    throw new Error('WhenToWork returned HTTP ' + response.status + '. Check the copied endpoint, key, and any IP restrictions.')
  }
  try {
    return await response.json()
  } catch {
    throw new Error('WhenToWork returned a response that was not JSON. Check the copied endpoint and API settings.')
  }
}

export async function fetchRows(clock, env = process.env, request = fetch) {
  const url = assignedShiftUrl(env)
  url.searchParams.set('START_DATE', apiDate(offsetDay(clock.today, -1)))
  url.searchParams.set('END_DATE', apiDate(clock.tomorrow))
  return readRows(await requestWhenToWork(url, env, request))
}

export async function fetchEmployeeRows(env = process.env, request = fetch) {
  const url = assignedShiftUrl(env)
  url.pathname = url.pathname.replace(/assignedshiftlist\/?$/i, 'EmployeeList')
  for (const name of [...url.searchParams.keys()]) {
    if (name.toLowerCase() === 'detail') url.searchParams.delete(name)
  }
  url.searchParams.set('detail', 'Y')
  const payload = await requestWhenToWork(url, env, request)
  const isEmployee = row => row && typeof row === 'object' && Object.hasOwn(row, 'W2W_EMPLOYEE_ID')
  const arrays = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? Object.values(payload).filter(Array.isArray) : []
  const employeeArrays = arrays.filter(rows => rows.length && rows.every(isEmployee))
  const rows = Array.isArray(payload) ? payload
    : employeeArrays.length === 1 ? employeeArrays[0] : arrays.length === 1 ? arrays[0] : null
  if (!Array.isArray(rows) || !rows.every(isEmployee)) {
    throw new Error('WhenToWork returned an unexpected Employee List response.')
  }
  return rows
}

export function sampleRows({ today, tomorrow }) {
  return [
    [today, '06:00', '12:00', 'Jamie', 'CSR'],
    [today, '12:00', '17:00', 'Morgan', 'CSR'],
    [today, '17:00', '22:00', 'Taylor', 'CSR'],
    [today, '14:00', '22:00', 'Alex', 'MOD'],
    [today, '09:00', '13:00', 'Sam', 'Lifeguard'],
    [today, '14:00', '16:00', 'Jordan', 'Event support', 'Set up equipment for the evening event.'],
    [tomorrow, '06:00', '12:00', 'Sam', 'Lifeguard'],
    [tomorrow, '16:00', '22:00', 'Jordan', 'MOD']
  ].map(([day, start, end, name, role, description], index) => ({
    SHIFT_ID: index + 1, PUBLISHED: 'Y', FIRST_NAME: name, POSITION_NAME: role,
    START_DATE: day, END_DATE: day, START_TIME: start, END_TIME: end, DESCRIPTION: description
  }))
}
