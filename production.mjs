import { createHash } from 'node:crypto'
import { Temporal } from '@js-temporal/polyfill'
import { neon } from '@neondatabase/serverless'

const pageScript = `const membership = document.querySelector('#membership-type')
if (membership) {
  const payment = document.querySelector('#payment-fields')
  const notice = document.querySelector('#free-entry')
  const member = document.querySelector('#entry-member')
  const memberLabel = document.querySelector('#entry-member-label')
  const amount = payment.querySelector('[name="amount"]')
  function updatePaymentFields() {
    const option = membership.selectedOptions[0]
    const isFree = option.hasAttribute('data-free')
    const guestPrice = option.dataset.guestPrice
    member.required = !option.hasAttribute('data-no-member-required')
    memberLabel.textContent = member.required ? 'Member number' : 'Member number (optional)'
    if (guestPrice) amount.value = guestPrice
    else if (amount.readOnly) amount.value = ''
    amount.readOnly = Boolean(guestPrice)
    payment.hidden = payment.disabled = isFree
    notice.hidden = !isFree
  }
  membership.addEventListener('change', updatePaymentFields)
  updatePaymentFields()
}
const activityDate = document.querySelector('#activity-date')
activityDate?.addEventListener('change', () => {
  if (activityDate.value && activityDate.validity.valid) activityDate.form.requestSubmit()
})
document.addEventListener('submit', event => {
  if (event.target.matches('.delete-sale') && !window.confirm(event.target.dataset.confirm)) {
    event.preventDefault()
  }
})
const memberInput = document.querySelector('#member-search')
if (memberInput) {
  const suggestions = document.querySelector('#member-suggestions')
  let timer
  let request
  memberInput.addEventListener('input', () => {
    clearTimeout(timer)
    request?.abort()
    suggestions.replaceChildren()
    const term = memberInput.value.trim()
    if (!term) return
    timer = setTimeout(async () => {
      const pending = new AbortController()
      request = pending
      try {
        const query = new URLSearchParams({ suggest: term })
        const response = await fetch('/production?' + query, { signal: pending.signal })
        if (!response.ok) return
        const matches = await response.json()
        if (pending.signal.aborted) return
        for (const match of matches) {
          const option = document.createElement('option')
          option.value = match
          suggestions.append(option)
        }
      } catch {
        // The exact member search remains available.
      }
    }, 180)
  })
}`
const scriptHash = createHash('sha256').update(pageScript).digest('base64')

const zone = 'America/New_York'
const brands = ['Visa', 'Mastercard', 'American Express', 'Discover', 'Other']
const membershipTypes = ['Pool Only', 'Community Member', 'Full-Time Undergraduate', 'Full-Time Graduate',
  'Full-Time Faculty', 'Part-Time Faculty', 'White Pines Apartments', 'Add-On', 'Guest Affiliated', 'Guest Not Affiliated']
const freeMemberships = new Set(['Full-Time Undergraduate', 'Full-Time Graduate'])
const guestPrices = new Map([['Guest Affiliated', 500], ['Guest Not Affiliated', 1500]])
const paymentFields = [
  ['last', 'Last four card digits', 'maxlength="4" inputmode="numeric" pattern="[0-9]{4}"'],
  ['batch', 'Batch number'], ['sequence', 'Sequence number'], ['invoice', 'Invoice number'],
  ['amount', 'Sale amount ($)', 'inputmode="decimal" placeholder="0.00"']
]
const headings = ['Receipt / report date (ET)', 'Saved (ET)', 'Member', 'Rep initials', 'Card', 'Last four', 'Batch', 'Sequence', 'Invoice', 'Amount ($)',
  'First name', 'Last name', 'Membership type', 'Payment method', 'Source', 'Source document', 'Source row']
const tableColumns = ['Member', 'First name', 'Last name', 'Membership type', 'Amount ($)', 'Rep initials',
  'Receipt / report date (ET)', 'Payment method', 'Last four', 'Batch', 'Sequence', 'Invoice', 'Source']
  .map(heading => ({ heading: heading === 'Member' ? 'Member number' : heading, index: headings.indexOf(heading) }))
const dollars = cents => (cents / 100).toFixed(2)
const displayTime = new Intl.DateTimeFormat('en-US', {
  timeZone: zone, month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit'
})
const eastern = instant => Temporal.Instant.from(instant.toISOString()).toZonedDateTimeISO(zone)
  .toString({ smallestUnit: 'second', timeZoneName: 'never' }).replace('T', ' ')

const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)

export function groupMemberships(rows) {
  const groups = new Map()
  for (const { membership, entries, paid, net } of rows) {
    const key = /guest/i.test(membership) ? 'guest' : /undergrad/i.test(membership) ? 'undergraduate' : membership.toLowerCase().replace(/[^a-z0-9]+/g, '')
    const group = groups.get(key) ?? { entries: 0, paid: 0, net: 0, spellings: new Map() }
    group.entries += Number(entries)
    group.paid += Number(paid)
    group.net += Number(net)
    group.spellings.set(membership, (group.spellings.get(membership) ?? 0) + Number(entries))
    groups.set(key, group)
  }
  return [...groups].map(([key, { spellings, ...totals }]) => ({
    name: key === 'guest' ? 'Guest' : key === 'undergraduate' ? 'Undergraduate' : [...spellings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
    ...totals
  })).sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name))
}

export function statsRange(params, today) {
  const monday = today.subtract({ days: today.dayOfWeek - 1 })
  const lastMonthEnd = today.with({ day: 1 }).subtract({ days: 1 })
  const presets = [
    ['This week', monday, today],
    ['Last week', monday.subtract({ days: 7 }), monday.subtract({ days: 1 })],
    ['Last 4 weeks', monday.subtract({ days: 21 }), today],
    ['This month', today.with({ day: 1 }), today],
    ['Last month', lastMonthEnd.with({ day: 1 }), lastMonthEnd],
    ['Year to date', today.with({ month: 1, day: 1 }), today]
  ].map(([label, from, to]) => ({ label, from: from.toString(), to: to.toString() }))
  const read = value => {
    if (!/^\d{4}-\d\d-\d\d$/.test(value ?? '')) return null
    try { return Temporal.PlainDate.from(value, { overflow: 'reject' }) } catch { return null }
  }
  const [rawFrom, rawTo] = [params.get('from'), params.get('to')]
  if (!rawFrom && !rawTo) return { presets, from: presets[2].from, to: presets[2].to }
  const [from, to] = [read(rawFrom), read(rawTo)]
  if (!from || !to || Temporal.PlainDate.compare(from, to) > 0 || from.until(to, { largestUnit: 'days' }).days > 731) {
    return { presets, error: 'Choose a valid start and end date, at most two years apart.' }
  }
  return { presets, from: from.toString(), to: to.toString() }
}

export function sale(form) {
  const get = key => (form.get(key) ?? '').trim()
  const [member, first, lastName, membership, initials, time] = ['member', 'first', 'lastName', 'membership', 'rep', 'receipt'].map(get)
  const identifier = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/
  const unaffiliatedGuest = membership === 'Guest Not Affiliated'
  if ((member || !unaffiliatedGuest) && !identifier.test(member)) throw new RangeError()
  if (![first, lastName].every(name => name && name.length <= 80)
      || !membershipTypes.includes(membership) || !/^[a-zA-Z]{1,8}$/.test(initials)
      || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time)) throw new RangeError()
  const wall = Temporal.PlainDateTime.from(time)
  const receipt = wall.toZonedDateTime(zone, { disambiguation: 'earlier' })
  if (!receipt.toPlainDateTime().equals(wall)) throw new RangeError()
  const entry = { member: member || null, first, lastName, membership, rep: initials.toUpperCase(), receipt }
  if (freeMemberships.has(membership)) return { ...entry, cents: 0 }

  const [last, batch, sequence, invoice, amount] = paymentFields.map(([key]) => get(key))
  const brand = get('brand')
  const guestPrice = guestPrices.get(membership)
  if (![batch, sequence, invoice].every(value => identifier.test(value))
      || !brands.includes(brand) || !/^\d{4}$/.test(last)
      || (guestPrice === undefined && !/^\d{1,8}(\.\d{1,2})?$/.test(amount))) throw new RangeError()
  const [whole, fraction = ''] = amount.split('.')
  const cents = guestPrice ?? (Number(whole) * 100 + Number(fraction.padEnd(2, '0')))
  if (!cents || cents > 2147483647) throw new RangeError()
  return { ...entry, brand, last, batch, sequence, invoice, cents, unaffiliatedGuest }
}

export async function production(request, response, url, form, escape, page) {
  const html = (code, content) => response.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; script-src 'sha256-" + scriptHash + "'"
  }).end(page(content))
  const now = Temporal.Now.zonedDateTimeISO(zone)
  const member = url.searchParams.get('member')?.trim() || ''
  const day = url.searchParams.get('day') || now.toPlainDate().toString()
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0,10) !== day || member.length > 64) return response.writeHead(400).end()
  const query = new URLSearchParams(member ? { member } : { day })
  if (!process.env.DATABASE_URL) return html(503, '<p>Production Log is not configured.</p>')
  try {
    const sql = neon(process.env.DATABASE_URL)
    if (request.method === 'POST') {
      const action = form?.get('action')
      if (action === 'delete-sale' || action === 'delete-free-entry') {
        const id = form.get('id') ?? ''
        if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
          return html(400, '<p role="alert">Invalid transaction ID.</p>')
        }
        if (action === 'delete-free-entry') {
          await sql`DELETE FROM public.dpr_entries WHERE id = ${id}::bigint
            AND source_document IS NULL AND receipt_id IS NULL AND amount_cents = 0 AND payment_method = 'Free'`
        } else {
          await sql.transaction([
            sql`DELETE FROM public.dpr_entries d USING public.production_transactions p
              WHERE p.id = ${id}::bigint AND p.report_date IS NULL AND d.receipt_id = p.id AND d.source_document IS NULL`,
            sql`DELETE FROM public.production_transactions WHERE id = ${id}::bigint`
          ])
        }
        return response.writeHead(303, { Location: '/production?' + query }).end()
      }
      let entry
      try { entry = sale(form) } catch {
        return html(400, '<p role="alert">Go back and check the member details, membership type, and Eastern entry time. Paid entries also need card and receipt details and a positive amount with at most two decimals.</p>')
      }
      const { member, first, lastName, membership, rep, brand, last, batch, sequence, invoice, cents, receipt, unaffiliatedGuest } = entry
      const date = receipt.toPlainDate().toString()
      if (!cents) {
        await sql`INSERT INTO public.dpr_entries
          (report_date, member_number, first_name, last_name, membership_type, rep_initials, payment_method, amount_cents)
          VALUES (${date}::date, ${member}, ${first}, ${lastName}, ${membership}, ${rep}, 'Free', 0)`
      } else {
        await sql`WITH saved_receipt AS (
          INSERT INTO public.production_transactions
            (member_number, rep_initials, card_brand, card_last_four, batch_number, sequence_number,
             invoice_number, sale_amount_cents, transaction_at, unaffiliated_guest)
          VALUES (${member}, ${rep}, ${brand}, ${last}, ${batch}, ${sequence}, ${invoice}, ${cents}, ${receipt.toInstant().toString()}, ${unaffiliatedGuest})
          RETURNING id, member_number, rep_initials, card_brand, sale_amount_cents
        )
        INSERT INTO public.dpr_entries
          (report_date, member_number, first_name, last_name, membership_type, rep_initials, payment_method, amount_cents, receipt_id)
        SELECT ${date}::date, member_number, ${first}, ${lastName}, ${membership}, rep_initials, card_brand, sale_amount_cents, id
        FROM saved_receipt`
      }
      return response.writeHead(303, { Location: '/production?day=' + date }).end()
    }
    if (request.method !== 'GET') return response.writeHead(405).end()
    if (url.searchParams.has('suggest')) {
      const term = url.searchParams.get('suggest').trim()
      const matches = term && term.length <= 64 ? await sql`
        SELECT member_number FROM (
          SELECT member_number FROM public.production_transactions
          WHERE strpos(lower(member_number), lower(${term})) > 0
          UNION
          SELECT member_number FROM public.dpr_entries
          WHERE strpos(lower(member_number), lower(${term})) > 0
        ) matches
        ORDER BY (lower(member_number) = lower(${term})) DESC,
          (strpos(lower(member_number), lower(${term})) = 1) DESC, member_number
        LIMIT 12` : []
      return response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify(matches.map(row => row.member_number)))
    }
    if (url.searchParams.has('stats')) {
      const range = statsRange(url.searchParams, now.toPlainDate())
      if (range.error) return html(400, '<p role="alert">' + range.error + ' <a href="/production?stats=1">Back to stats</a></p>')
      const { from, to } = range
      const activity = sql`
        SELECT d.report_date AS day, d.amount_cents AS cents,
          COALESCE(NULLIF(btrim(d.membership_type), ''), 'Not recorded') AS membership
        FROM public.dpr_entries d
        WHERE d.report_date BETWEEN ${from}::date AND ${to}::date
        UNION ALL
        SELECT COALESCE(p.report_date, (p.transaction_at AT TIME ZONE 'America/New_York')::date),
          p.sale_amount_cents, 'Not recorded'
        FROM public.production_transactions p
        WHERE NOT EXISTS (SELECT 1 FROM public.dpr_entries d WHERE d.receipt_id = p.id)
          AND COALESCE(p.report_date, (p.transaction_at AT TIME ZONE 'America/New_York')::date)
            BETWEEN ${from}::date AND ${to}::date`
      const [weekRows, typeRows] = await sql.transaction([
        sql`WITH activity AS (${activity})
          SELECT (day - (extract(isodow FROM day)::int - 1))::text AS week, sum(cents) AS net,
            coalesce(sum(cents) FILTER (WHERE cents > 0), 0) AS gross,
            count(*) FILTER (WHERE cents > 0) AS paid, count(*) FILTER (WHERE cents < 0) AS refunds,
            count(*) FILTER (WHERE cents = 0) AS free, count(*) AS entries
          FROM activity GROUP BY 1 ORDER BY 1`,
        sql`WITH activity AS (${activity})
          SELECT membership, count(*) AS entries, count(*) FILTER (WHERE cents > 0) AS paid, sum(cents) AS net
          FROM activity GROUP BY 1 ORDER BY count(*) DESC, membership`
      ])
      const byWeek = new Map(weekRows.map(r => [r.week, r]))
      const weeks = []
      const start = Temporal.PlainDate.from(from)
      for (let week = start.subtract({ days: start.dayOfWeek - 1 }); Temporal.PlainDate.compare(week, Temporal.PlainDate.from(to)) <= 0; week = week.add({ days: 7 })) {
        const r = byWeek.get(week.toString())
        weeks.push({ week: week.toString(), net: Number(r?.net ?? 0), gross: Number(r?.gross ?? 0), paid: Number(r?.paid ?? 0),
          refunds: Number(r?.refunds ?? 0), free: Number(r?.free ?? 0), entries: Number(r?.entries ?? 0) })
      }
      const types = groupMemberships(typeRows)
      const sum = key => weeks.reduce((n, w) => n + w[key], 0)
      const [net, paid, refunds, free, entries] = ['net', 'paid', 'refunds', 'free', 'entries'].map(sum)
      const maxNet = Math.max(1, ...weeks.map(w => w.net))
      const maxEntries = Math.max(1, ...types.map(t => t.entries))
      const bar = (value, max) => '<span class="bar" aria-hidden="true"><i style="width:' + Math.max(0, Math.round(value / max * 100)) + '%"></i></span>'
      const kpi = (label, value) => '<div class="kpi"><dt>' + label + '</dt><dd>' + value + '</dd></div>'
      return html(200, `<style>
        body:has(.log) { max-width:90rem }
        body:has(.log) > header { justify-content:center; text-align:center }
        body:has(.log) .board-actions, body:has(.log) nav { justify-content:center }
        .log { text-align:center }
        .log section { margin:0 auto 1rem; padding:clamp(1rem, 3vw, 1.75rem) }
        .log h3 { margin:0 0 .25rem; font-size:1.15rem }
        .log section > p { max-width:42rem; margin:.5rem auto 0; font-size:.95rem }
        .log .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap }
        .log .range { display:flex; flex-wrap:wrap; justify-content:center; align-items:end; gap:1rem; margin:1.25rem 0 1rem }
        .log .range label { display:grid; gap:.4rem; font-size:.95rem; font-weight:650 }
        .log .range input[type=date] { width:11rem; padding:0 .75rem }
        .log .control { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; min-height:2.75rem;
          padding:0 1.25rem; font-size:.95rem; font-weight:650; line-height:1.2; text-align:center; text-decoration:none; border-radius:.45rem }
        .log input.control { padding:0 .75rem; font-weight:500 }
        .log .secondary { color:var(--accent-dark); background:var(--surface); border:2px solid var(--accent) }
        .log a.secondary:hover { background:var(--accent-wash); color:var(--accent-dark) }
        .log .presets { display:grid; grid-template-columns:repeat(6, minmax(0, 1fr)); gap:.6rem; max-width:56rem; margin:0 auto 1rem }
        .log .presets .control { width:100% }
        .log .presets [aria-current] { color:var(--surface); background:var(--accent-dark); border-color:var(--accent-dark) }
        .log .presets [aria-current]::before { content:"\\2713\\00a0" }
        .log .back { margin-top:.25rem }
        .log .kpis { display:grid; grid-template-columns:repeat(auto-fit, minmax(10rem, 1fr)); gap:.75rem; margin:1.5rem 0 0; padding:0 }
        .log .kpi { display:flex; flex-direction:column-reverse; align-items:center; justify-content:center; gap:.3rem; min-height:5.5rem; margin:0; padding:.9rem .75rem;
          background:var(--canvas); border:1px solid var(--line); border-radius:.6rem }
        .log .kpi dd { margin:0; font-size:1.65rem; font-weight:750; line-height:1.1; font-variant-numeric:tabular-nums }
        .log .kpi dt { color:var(--muted); font-size:.9rem; font-weight:600 }
        .log .scroll { overflow:auto; margin-top:1rem }
        .log table { width:auto; min-width:min(100%, 34rem); margin:0 auto }
        .log table :is(th,td),.log table :is(th,td):last-child { text-align:center; vertical-align:middle; padding:.65rem .9rem; white-space:nowrap; font-variant-numeric:tabular-nums }
        .log thead th { font-size:.9rem; color:var(--muted); border-bottom:2px solid var(--line) }
        .log tbody tr:nth-child(even) { background:var(--canvas) }
        .log .chart { width:10rem }
        .log .bar { display:block; width:100%; height:.75rem; background:var(--line-soft); border-radius:999px; overflow:hidden }
        .log .bar i { display:block; height:100%; background:var(--accent) }
        @media (max-width:760px) { .log .presets { grid-template-columns:repeat(3, minmax(0, 1fr)) } }
        @media (max-width:640px) {
          .log .chart { display:none }
          .log table :is(th,td),.log table :is(th,td):last-child { padding:.5rem .2rem; font-size:.8rem }
          .log .types tbody th { white-space:normal }
          .log thead th { white-space:normal; line-height:1.2 }
          .log table { min-width:0; width:100% }
          .log .scroll { margin-inline:-.25rem }
        }
        @media (max-width:460px) {
          .log .presets { grid-template-columns:repeat(2, minmax(0, 1fr)) }
          .log .range label, .log .range input[type=date], .log .range button { width:100% }
          .log .range { flex-direction:column; align-items:stretch }
        }
      </style><main class="report log">
      <section><h3>Stats · ${from} to ${to} ET</h3>
      <form class="range" aria-label="Choose a date range"><label>From<input class="control" type="date" name="from" required value="${from}"></label>
        <label>To<input class="control" type="date" name="to" required value="${to}"></label>
        <input type="hidden" name="stats" value="1"><button class="control">Show stats</button></form>
      <nav class="presets" aria-label="Quick date ranges">${range.presets.map(r => '<a class="control secondary" href="/production?stats=1&amp;from=' + r.from + '&amp;to=' + r.to + '"'
        + (r.from === from && r.to === to ? ' aria-current="true"' : '') + '>' + r.label + '</a>').join('')}</nav>
      <a class="control secondary back" href="/production">Back to Production Log</a>
      <dl class="kpis">${kpi('Net revenue', money(net))}${kpi('Entries', entries)}${kpi('Paid sales', paid)}
        ${kpi('Average paid sale', paid ? money(sum('gross') / paid) : '\u2014')}
        ${kpi('Refunds', refunds)}${kpi('Free / $0 entries', free)}</dl></section>
      <section><h3>Revenue by week</h3><p>Weeks start Monday. Weeks at the edge of the range include only the selected days.</p>
      <div class="scroll"><table><caption class="sr-only">Revenue and entry counts by week</caption><thead><tr><th scope="col">Week of</th><th scope="col">Net revenue</th><th scope="col" class="chart"><span class="sr-only">Chart</span></th><th scope="col">Entries</th><th scope="col">Paid</th><th scope="col">Refunds</th><th scope="col">Free</th></tr></thead>
      <tbody>${weeks.map(w => '<tr><th scope="row">' + w.week + '</th><td>' + money(w.net) + '</td><td class="chart">' + bar(w.net, maxNet) + '</td><td>' + w.entries
        + '</td><td>' + w.paid + '</td><td>' + w.refunds + '</td><td>' + w.free + '</td></tr>').join('')}</tbody></table></div></section>
      <section><h3>Membership types</h3>${types.length ? `<div class="scroll"><table class="types"><caption class="sr-only">Entries and revenue by membership type</caption><thead><tr><th scope="col">Membership type</th><th scope="col">Entries</th><th scope="col" class="chart"><span class="sr-only">Chart</span></th><th scope="col">Share</th><th scope="col">Paid</th><th scope="col">Net revenue</th></tr></thead>
      <tbody>${types.map(t => '<tr><th scope="row">' + escape(t.name) + '</th><td>' + t.entries + '</td><td class="chart">' + bar(t.entries, maxEntries) + '</td><td>'
        + (entries ? Math.round(t.entries / entries * 100) : 0) + '%</td><td>' + t.paid + '</td><td>' + money(t.net) + '</td></tr>').join('')}</tbody></table></div>`
        : '<p>No entries in this range.</p>'}</section></main>`)
    }
    const dprFilter = member ? sql`d.member_number = ${member}
      OR (d.member_number IS NULL AND p.member_number = ${member})` : sql`d.report_date = ${day}::date`
    const receiptFilter = member ? sql`p.member_number = ${member}`
      : sql`p.report_date = ${day}::date OR (p.report_date IS NULL
        AND p.transaction_at >= (${day}::date::timestamp AT TIME ZONE 'America/New_York')
        AND p.transaction_at < ((${day}::date + 1)::timestamp AT TIME ZONE 'America/New_York'))`
    const rows = await sql`
      SELECT * FROM (
        SELECT d.report_date AS activity_day, d.report_date::text AS report_date_text,
          p.transaction_at, COALESCE(p.entered_at, d.imported_at) AS entered_at,
          COALESCE(d.member_number, p.member_number) AS member_number,
          COALESCE(d.rep_initials, p.rep_initials) AS rep_initials,
          p.card_brand, p.card_last_four, p.batch_number, p.sequence_number, p.invoice_number,
          COALESCE(d.amount_cents, p.sale_amount_cents) AS sale_amount_cents, d.first_name, d.last_name, d.membership_type,
          d.payment_method, d.source_document, d.source_row,
          CASE WHEN d.source_document IS NULL THEN 'Manual DPR' ELSE 'DPR' END AS source,
          p.id, d.id AS sort_id, d.id AS dpr_id
        FROM public.dpr_entries d
        LEFT JOIN public.production_transactions p ON p.id = d.receipt_id
        WHERE ${dprFilter}
        UNION ALL
        SELECT COALESCE(p.report_date, (p.transaction_at AT TIME ZONE 'America/New_York')::date),
          p.report_date::text, p.transaction_at, p.entered_at, p.member_number, p.rep_initials,
          p.card_brand, p.card_last_four, p.batch_number, p.sequence_number, p.invoice_number,
          p.sale_amount_cents, NULL, NULL, NULL, NULL, NULL, p.dpr_source_row,
          CASE WHEN p.report_date IS NULL THEN 'Manual receipt' ELSE 'Unlinked imported receipt' END,
          p.id, p.id, NULL::bigint
        FROM public.production_transactions p
        WHERE (${receiptFilter})
          AND NOT EXISTS (SELECT 1 FROM public.dpr_entries d WHERE d.receipt_id = p.id)
      ) daily_activity
      ORDER BY activity_day DESC, transaction_at DESC NULLS LAST, entered_at DESC, source, sort_id DESC`
    const values = rows.map(r => [r.transaction_at ? eastern(r.transaction_at) : r.report_date_text, eastern(r.entered_at), r.member_number,
      r.rep_initials, r.card_brand, r.card_last_four, r.batch_number, r.sequence_number, r.invoice_number,
      r.sale_amount_cents == null ? '' : dollars(r.sale_amount_cents),
      r.first_name, r.last_name, r.membership_type, r.payment_method, r.source, r.source_document, r.source_row].map(value => value ?? ''))
    if (url.searchParams.has('csv')) {
      const csv = [headings, ...values].map(row => row.map((v, index) =>
        '"' + (index === 9 ? v : v.replace(/^[\s]*[=+@-]/, "'$&")).replaceAll('"', '""') + '"').join(',')).join('\r\n')
      return response.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="production.csv"' }).end(csv + '\r\n')
    }
    const total = rows.reduce((sum, r) => sum + (r.sale_amount_cents ?? 0), 0)
    const paid = rows.filter(r => r.sale_amount_cents > 0).length
    const refunds = rows.filter(r => r.sale_amount_cents < 0).length
    const free = rows.filter(r => r.sale_amount_cents === 0).length
    const missing = rows.length - paid - refunds - free
    const time = now.toPlainDateTime().toString({ smallestUnit: 'minute' })
    html(200, `<style>
      body:has(.log) { max-width:90rem }
      body:has(.log) > header { justify-content:center; text-align:center }
      body:has(.log) .board-actions, body:has(.log) nav { justify-content:center }
      .log { text-align:center }
      .log section { margin:0 auto 1rem; padding:clamp(.85rem, 3vw, 1.5rem) }
      .log .entry { max-width:53rem }
      .log form { justify-content:center; align-items:end }
      .log label { display:grid; gap:.35rem; font-size:.9rem; font-weight:600 }
      .log input,.log select,.log button { padding:.6rem; min-width:0; min-height:2.7rem }
      .log input,.log select { text-align:center }
      .log .sale,.log .payment-fields:not([hidden]) { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:1rem }
      .log .payment-fields,.log .free-entry { grid-column:1/-1; margin:0 }
      .log .payment-fields { border:0; padding:0; min-width:0 }
      .log .payment-fields legend { margin:0 auto .65rem; font-weight:600 }
      .log .save { grid-column:1/-1; justify-self:center; min-width:10rem }
      .log .filters { display:flex; flex-wrap:wrap; justify-content:center; align-items:end; gap:.75rem 1.25rem }
      .log .scroll { overflow:auto }
      .log table { width:auto; margin-inline:auto }
      .log table :is(th,td),.log table :is(th,td):last-child { text-align:center; vertical-align:middle; padding:.3rem .5rem; white-space:nowrap; font-variant-numeric:tabular-nums }
      .log .delete-sale { display:flex; justify-content:center }
      .log .delete-sale { margin:0 }
      .log .delete-sale button { min-height:2rem; padding:.25rem .45rem }
      @media (max-width:620px) {
        .log .sale,.log .payment-fields:not([hidden]) { grid-template-columns:repeat(2,minmax(0,1fr)) }
        .log .receipt { grid-column:1/-1 }
      }
    </style><main class="report log">
    <section class="entry"><h3>New DPR entry</h3><form class="sale" method="post" action="/production" autocomplete="off">
    <label><span id="entry-member-label">Member number</span><input id="entry-member" name="member" maxlength="64" required></label>
    <label>First name<input name="first" maxlength="80" required></label>
    <label>Last name<input name="lastName" maxlength="80" required></label>
    <label>Membership type<select id="membership-type" name="membership" required>
      <option value="">Select membership</option>
      ${membershipTypes.map(type => `<option${freeMemberships.has(type) ? ' data-free' : ''}${
        guestPrices.has(type) ? ' data-guest-price="' + dollars(guestPrices.get(type)) + '"' : ''}${
        type === 'Guest Not Affiliated' ? ' data-no-member-required' : ''}>${type}</option>`).join('')}
    </select></label>
    <label>Rep initials<input name="rep" maxlength="8" pattern="[A-Za-z]{1,8}" required></label>
    <label class="receipt">Entry time (ET)<input type="datetime-local" name="receipt" required value="${time}"></label>
    <p class="free-entry" id="free-entry" role="status" hidden>Free membership · $0.00</p>
    <fieldset class="payment-fields" id="payment-fields"><legend>Payment details</legend>
    <label>Card brand<select name="brand" required><option value="">Select brand</option>${brands.map(b => '<option>'+b+'</option>').join('')}</select></label>
    ${paymentFields.map(([name,label,attrs]) => `<label>${label}<input required name="${name}" ${attrs || 'maxlength="64"'}></label>`).join('')}
    </fieldset>
    <button class="save">Save entry</button></form></section>
    <section><h3>${member ? 'Member '+escape(member)+' · All dates' : 'Daily totals · '+day+' ET'}</h3>
    <p>${rows.length} ${rows.length === 1 ? 'entry' : 'entries'} · <strong>$${dollars(total)} net</strong></p>
    ${rows.length ? `<p>${paid} paid · ${refunds} refunds · ${free} zero-dollar${missing ? ' · ' + missing + ' without an amount' : ''}</p>` : ''}
    <p><a href="/production?stats=1">View stats &amp; KPIs for a date range</a></p>
    <div class="filters"><form><label>Activity date (ET)<input id="activity-date" type="date" name="day" required value="${day}"></label>
    <noscript><button>Show day</button></noscript></form>
    <form><label>Member number<input id="member-search" name="member" list="member-suggestions" autocomplete="off" required maxlength="64" value="${escape(member)}"></label>
    <datalist id="member-suggestions"></datalist><button>Find entries</button>
    <a href="/production?${escape(query.toString())}&amp;csv=1">Export CSV</a></form></div>
    <div class="scroll"><table><thead><tr>${tableColumns.map(({ heading }) => '<th>'+heading+'</th>').join('')}<th>Actions</th></tr></thead>
    <tbody>${values.map((row, index) => {
      const receipt = rows[index]
      const method = receipt.payment_method || receipt.card_brand || ''
      const card = /^(Visa|Mastercard|Discover|AMEX|American Express)\s*\((\d{4})\)$/i.exec(method)
      const display = [...row]
      if (receipt.transaction_at) display[0] = displayTime.format(receipt.transaction_at)
      display[13] = card?.[1] ?? method
      display[5] = receipt.card_last_four ?? card?.[2] ?? ''
      const manualFree = receipt.source === 'Manual DPR' && receipt.id == null &&
        receipt.sale_amount_cents === 0 && receipt.payment_method === 'Free'
      const canDelete = manualFree || receipt.id != null
      const deletesEntry = manualFree || receipt.source === 'Manual DPR'
      return `<tr>${tableColumns.map(({ index: column }) => '<td>'+escape(display[column])+'</td>').join('')}
    <td>${canDelete ? `<form class="delete-sale" method="post" action="/production?${escape(query.toString())}"
    data-confirm="Are you sure you want to delete this transaction?${receipt.source === 'DPR' ? ' The imported DPR entry will remain.' : ''}">
    <input type="hidden" name="id" value="${escape(manualFree ? receipt.dpr_id : receipt.id)}">
    <button name="action" value="${manualFree ? 'delete-free-entry' : 'delete-sale'}">Delete ${deletesEntry ? 'entry' : 'receipt'}</button></form>` : ''}</td>
    </tr>`
    }).join('')}</tbody></table></div>
    ${rows.length ? '' : '<p>No entries found.</p>'}</section></main><script>${pageScript}</script>`)
  } catch {
    html(503, '<p role="alert">Production Log unavailable. Check the log before retrying a sale.</p>')
  }
}
