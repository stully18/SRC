import { createHash } from 'node:crypto'
import ExcelJS from 'exceljs'
import { readSalesPdf } from './dpr-pdf.mjs'
import { neon } from '@neondatabase/serverless'

const headers = ['member id number', 'first name', 'last name', 'type of membership', 'amount', 'method of payment', 'uam rep']
const months = 'january february march april may june july august september october november december'.split(' ')
const brands = { visa: 'Visa', mastercard: 'Mastercard', discover: 'Discover', amex: 'American Express', 'american express': 'American Express' }
const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ')

export function reportDate(name) {
  const stem = name.trim().replace(/\s*-\s*copy(?=\.(?:xlsx|pdf)$)/i, '')
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{2}|\d{4})\s*\.(?:xlsx|pdf)$/i.exec(stem)
  const monthFirst = /^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{2}|\d{4})\s*\.(?:xlsx|pdf)$/i.exec(stem)
  const [, day, month, year] = dayFirst ?? (monthFirst ? [null, monthFirst[2], monthFirst[1], monthFirst[3]] : [])
  const monthName = month?.toLowerCase().replace(/^feburary$/, 'february')
  const monthIndex = months.findIndex(value => value === monthName || value.slice(0, 3) === monthName)
  if (monthIndex < 0) throw new Error('Expected a dated filename such as 8 October 2026.xlsx or Oct 8 2026.pdf.')
  const date = `${year.length === 2 ? '20' + year : year}-${String(monthIndex + 1).padStart(2, '0')}-${day.padStart(2, '0')}`
  if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Invalid filename date.')
  return date
}

function amountCents(value) {
  const amount = clean(value).replace(/[$,\s]/g, '')
  if (/^[-–—]$/.test(amount)) return 0
  if (!/^-?\d{1,8}(?:\.\d{1,2}0*)?$/.test(amount)) throw new Error('Amount is missing or invalid.')
  const [whole, fraction = ''] = amount.replace(/^-/, '').split('.')
  const cents = (Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'))) * (amount.startsWith('-') ? -1 : 1)
  if (cents < -2147483648 || cents > 2147483647) throw new Error('Amount exceeds the supported range.')
  return cents
}

function salesRow([member, first, last, kind, amount, method, rep], sourceRow) {
  if (amount === '$') amount = ''
  if (/^\$?0(?:\.00)?\s*\(waived\)$/i.test(amount)) amount = '0'
  if (![member, first, last, kind, method, rep].some(Boolean)) {
    if (amount && amountCents(amount)) throw new Error('Amount has no member details.')
    return null
  }
  if (member && !/^no\s*id$/i.test(member) && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(member)) {
    throw new Error('Member ID is missing or invalid.')
  }
  if (rep && !/^[A-Za-z]{1,8}$/.test(rep)) {
    throw new Error('Rep initials must contain only letters.')
  }
  const payment = /^(Visa|Mastercard|Discover|AMEX|American Express)(?:\s*\((\d{4})\))?$/i.exec(method)
  if ((method.match(/[0-9]/g) ?? []).length > 4) throw new Error('Payment field contains more than four digits.')
  const cents = amount ? amountCents(amount) : null
  return { member: !member || /^no\s*id$/i.test(member) ? null : member,
    first: first || null, last: last || null, kind: kind || null, method: method || null,
    rep: rep ? rep.toUpperCase() : null, cents, brand: cents > 0 && payment ? brands[payment[1].toLowerCase()] : null,
    last_four: payment?.[2] ?? null, source_row: sourceRow }
}

const previewFields = [
  ['member', 'member ID'], ['first', 'first name'], ['last', 'last name'],
  ['kind', 'membership type'], ['method', 'payment method'], ['rep', 'rep initials'],
  ['cents', 'amount']
]

export function missingFieldWarnings(rows) {
  return rows.flatMap(row => {
    const fields = previewFields.filter(([key]) => row[key] === null).map(([, label]) => label)
    if (row.brand && !row.last_four) fields.push('card last four')
    return fields.length ? [{ row: row.source_row, fields }] : []
  })
}

export async function parseDpr(name, bytes) {
  const date = reportDate(name)
  if (/\.pdf$/i.test(name)) {
    return { date, rows: await readSalesPdf(bytes, headers, salesRow, amountCents) }
  }
  const book = new ExcelJS.Workbook()
  try { await book.xlsx.load(bytes) } catch { throw new Error('Could not open this Excel workbook.') }
  const tabs = book.worksheets.filter(tab => /^Sales(?:\s*\(\d+\))?$/i.test(tab.name))
  if (!tabs.length) throw new Error('Sales tab missing.')
  const rows = []
  for (const tab of tabs) {
    const cells = row => headers.map((_, index) => tab.getCell(row, index + 2))
    const value = cell => cell.type === ExcelJS.ValueType.Formula ? cell.result : cell.value
    let header = 1
    while (header <= Math.min(tab.rowCount, 100) &&
      !cells(header).every((cell, index) => clean(cell.text).toLowerCase() === headers[index])) header++
    if (header > Math.min(tab.rowCount, 100)) throw new Error(`${tab.name}: Sales headers missing.`)
    let total = 0
    let foundTotal = false
    for (let line = header + 2; line <= Math.min(tab.rowCount, 10000); line++) {
      const fields = cells(line)
      let [member, first, last, kind, amount, method, rep] = fields.map(cell => clean(value(cell)))
      try {
        if (kind.toLowerCase() === 'total') {
          const printed = amountCents(amount)
          if (printed !== total) throw new Error(`Sheet total and row amounts differ (printed ${printed} cents, parsed ${total} cents).`)
          foundTotal = true
          break
        }
        const rawId = value(fields[0])
        if (Number.isSafeInteger(rawId) && /^0+$/.test(fields[0].numFmt ?? '')) member = String(rawId).padStart(fields[0].numFmt.length, '0')
        else if (member && typeof rawId !== 'string') throw new Error('Member ID must be text or use a zero-padding format.')
        const row = salesRow([member, first, last, kind, amount, method, rep], `${tab.name}!${line}`)
        if (row) {
          total += row.cents ?? 0
          rows.push(row)
        }
      } catch (error) {
        throw new Error(`${tab.name}, row ${line}: ${error.message}`)
      }
    }
    if (!foundTotal) throw new Error(`${tab.name}: Total row missing.`)
  }
  return { date, rows }
}

export function importReport(sql, name, date, rows) {
  return sql.transaction([
    sql`SELECT pg_advisory_xact_lock(17852641, ${date}::date - DATE '2000-01-01')`,
    sql`WITH incoming AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        AS r(member text, first text, last text, kind text, method text, rep text, cents int,
             brand text, last_four text, source_row text)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.dpr_entries WHERE report_date = ${date}::date
      )
    ), receipts AS (
      INSERT INTO public.production_transactions
        (member_number, rep_initials, card_brand, card_last_four, sale_amount_cents, transaction_at, report_date, dpr_source_row)
      SELECT member, rep, brand, last_four, cents, NULL, ${date}::date, source_row
      FROM incoming WHERE brand IS NOT NULL
      RETURNING id, dpr_source_row
    ), dpr AS (
      INSERT INTO public.dpr_entries (report_date, member_number, first_name, last_name, membership_type,
        rep_initials, payment_method, amount_cents, receipt_id, source_document, source_row)
      SELECT ${date}::date, member, first, last, kind, rep, method, cents, receipts.id, ${name}, source_row
      FROM incoming LEFT JOIN receipts ON receipts.dpr_source_row = incoming.source_row
      RETURNING id
    )
    SELECT (SELECT count(*)::int FROM dpr) AS imported,
           (SELECT count(*)::int FROM receipts) AS receipts`
  ])
}

export function reportFingerprint(rows) {
  const normalized = rows.map(row => JSON.stringify([
    row.member, row.first, row.last, row.kind, row.cents, row.method, row.rep
  ].map(value => typeof value === 'string' ? clean(value).toLowerCase() : value))).sort()
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

const salesSection = row => row.source_row.slice(0, row.source_row.lastIndexOf('!'))

export function summarizeSalesSections(rows) {
  const sections = Map.groupBy(rows, salesSection)
  return Array.from(sections, ([label, entries]) => {
    const payments = entries.filter(row => row.cents !== null && row.cents !== 0)
    return {
      label, count: entries.length, cents: entries.reduce((sum, row) => sum + (row.cents ?? 0), 0),
      fingerprint: reportFingerprint(entries),
      paymentCount: payments.length,
      paymentFingerprint: payments.length >= 2 ? reportFingerprint(payments) : null,
      rowKeys: entries.map(row => reportFingerprint([{ ...row, method: null, rep: null }]))
    }
  })
}

export function repeatedSalesSections(reports) {
  const sections = reports.flatMap(report => report.sections
    .filter(section => section.paymentCount)
    .map(section => ({ report, section })))
  const groups = Map.groupBy(sections, ({ section }) => section.paymentFingerprint
    ? 'payments:' + section.paymentFingerprint
    : 'section:' + section.fingerprint)
  return [...groups.values()].filter(group => new Set(group.map(({ report }) => report.date)).size > 1)
}

export function supplementalPdfSections(workbook, pdf, repeated) {
  const workbookRepeats = repeated.get(workbook)
  const pdfRepeats = repeated.get(pdf)
  if (!workbookRepeats || !pdfRepeats || workbookRepeats.size !== workbook.sections.length) return []
  const shared = workbook.sections.some(sheet => pdf.sections.some(page => pdfRepeats.has(page.label) &&
    (sheet.fingerprint === page.fingerprint ||
      (sheet.paymentFingerprint && sheet.paymentFingerprint === page.paymentFingerprint))))
  if (!shared) return []
  const seen = new Set([
    ...workbook.sections.flatMap(section => section.rowKeys),
    ...pdf.sections.filter(section => pdfRepeats.has(section.label)).flatMap(section => section.rowKeys)
  ])
  const selected = []
  for (const page of pdf.sections.filter(section => !pdfRepeats.has(section.label))) {
    for (const key of page.rowKeys) {
      if (seen.has(key)) return []
      seen.add(key)
    }
    selected.push(page)
  }
  return selected
}

const script = `
const months = ${JSON.stringify(months)}
const reportDate = ${reportDate.toString()}
const repeatedSalesSections = ${repeatedSalesSections.toString()}
const supplementalPdfSections = ${supplementalPdfSections.toString()}
const chooser = document.querySelector('#dpr-folder')
const preview = document.querySelector('#dpr-preview')
const save = document.querySelector('#dpr-save')
const status = document.querySelector('#dpr-progress')
const list = document.querySelector('#dpr-results')
const details = document.querySelector('#dpr-details')
const detailList = document.querySelector('#dpr-file-results')
let approved = []
function show(message, target = list) {
  const item = document.createElement('li')
  item.textContent = message
  target.append(item)
}
function resetResults() {
  list.replaceChildren()
  detailList.replaceChildren()
  details.hidden = true
  details.open = false
  save.textContent = 'Import reports'
}
async function send(file, mode, digest = '', sections = []) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  const workbook = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  const response = await fetch('/dpr', { method: 'POST', body: new URLSearchParams({
    mode, name: file.name, workbook, digest, sections: sections.join(',')
  }) })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Request failed. Check that you are still signed in.')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}
async function run(commit) {
  preview.disabled = save.disabled = chooser.disabled = true
  resetResults()
  let failed = 0
  try {
    const files = commit ? approved : Array.from(chooser.files)
      .filter(file => /[.](xlsx|pdf)$/i.test(file.name) && !file.name.startsWith('~$')).map(file => ({ file }))
    if (!commit) {
      approved = []
      const skipped = chooser.files.length - files.length
      if (skipped) show(skipped + ' unsupported or temporary files skipped.', detailList)
    }
    const byDate = new Map()
    const failedWorkbooks = new Set()
    for (const [index, entry] of files.entries()) {
      const file = entry.file
      status.textContent = (commit ? 'Importing ' : 'Checking ') + (index + 1) + ' of ' + files.length
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('Workbook exceeds 2 MB.')
        const result = await send(file, commit ? 'import' : 'preview', entry.digest, entry.selectedSections)
        if (commit) show(result.date + ' · ' + (result.imported ? result.imported + ' DPR / ' + result.receipts + ' receipt rows added' : 'Already imported or empty'))
        else {
          show(file.name + ' · ' + result.count + ' DPR / ' + result.receipts + ' receipt rows · $' +
            (result.cents / 100).toFixed(2) + (result.incomplete ? ' · ' + result.incomplete + ' rows with blanks' : ''), detailList)
          for (const warning of result.warnings) {
            show(file.name + ' · ' + warning.row + ' · Will leave blank: ' + warning.fields.join(', '), detailList)
          }
          if (result.incomplete > result.warnings.length) {
            show(file.name + ' · ' + (result.incomplete - result.warnings.length) + ' more rows with blanks.', detailList)
          }
          const reports = byDate.get(result.date) ?? []
          reports.push({ file, ...result })
          byDate.set(result.date, reports)
        }
      } catch (error) {
        failed++
        if (!commit && /[.]xlsx$/i.test(file.name)) {
          try { failedWorkbooks.add(reportDate(file.name)) } catch { /* Invalid filename already reported. */ }
        }
        show(file.name + ' · ' + error.message)
      }
    }
    const repeatedReports = new Map()
    if (!commit) for (const group of repeatedSalesSections([...byDate.values()].flat())) {
      const exact = group.every(({ section }) => section.fingerprint === group[0].section.fingerprint)
      show(exact ? 'Repeated Sales section across dates' : 'Matching nonzero Sales rows across dates', detailList)
      for (const { report, section } of group) {
        if (!repeatedReports.has(report)) repeatedReports.set(report, new Set())
        repeatedReports.get(report).add(section.label)
        const folder = report.file.webkitRelativePath || report.file.name
        show(folder + ' · ' + section.label + ' · ' + section.count + ' DPR rows · $' +
          (section.cents / 100).toFixed(2) + ' · ' + section.paymentCount + ' nonzero rows', detailList)
      }
    }
    if (!commit) for (const [date, entries] of byDate) {
      const workbooks = entries.filter(entry => /[.]xlsx$/i.test(entry.file.name))
      if (failedWorkbooks.has(date)) continue
      const preferred = workbooks.length ? workbooks : entries
      if (preferred.length > 1) {
        failed++
        show(date + ' · Multiple copies of the same format. None selected for import.')
        continue
      }
      const report = preferred[0]
      if (workbooks.length) for (const pdf of entries.filter(entry => /[.]pdf$/i.test(entry.file.name))) {
        if (report.fingerprint === pdf.fingerprint) {
          show(date + ' · PDF matches Excel.', detailList)
          continue
        }
        const differences = []
        if (report.count !== pdf.count) differences.push('row count')
        if (report.receipts !== pdf.receipts) differences.push('card receipt count')
        if (report.cents !== pdf.cents) differences.push('total amount')
        show(date + ' · PDF differs from Excel (' + (differences.join(', ') || 'row details') +
          '). Excel takes precedence.', detailList)
      }
      for (const entry of entries.filter(entry => repeatedReports.has(entry) && entry.sections.length > 1)) {
        for (const section of entry.sections) show(entry.file.name + ' · ' + section.label + ' subtotal · $' +
          (section.cents / 100).toFixed(2) + ' · ' + section.count + ' DPR rows', detailList)
      }
      if (report.existing) show(date + ' · Already imported.')
      else if (!report.count) show(date + ' · Reconciled with no DPR rows.')
      else if (repeatedReports.has(report)) {
        const pdfs = entries.filter(entry => /[.]pdf$/i.test(entry.file.name))
        if (workbooks.length && pdfs.length === 1) {
          const [pdf] = pdfs
          const sections = supplementalPdfSections(report, pdf, repeatedReports)
          if (sections.length) {
            approved.push({ ...pdf, selectedSections: sections.map(section => section.label) })
            const count = sections.reduce((sum, section) => sum + section.count, 0)
            const cents = sections.reduce((sum, section) => sum + section.cents, 0)
            show(date + ' · Ready to import ' + sections.map(section => section.label).join(', ') + ' from ' +
              pdf.file.name + ' · ' + count + (count === 1 ? ' DPR row' : ' DPR rows') + ' · $' +
              (cents / 100).toFixed(2) + ' · Repeated sections excluded. This date will be marked imported.')
            continue
          }
        }
        failed++
        show(date + ' · Held for review because the selected report contains Sales rows repeated on another date. Excluded from import.')
      }
      else {
        approved.push(report)
        show(date + ' · Ready to import from ' + report.file.name + ' · ' + report.count + ' DPR rows · $' +
          (report.cents / 100).toFixed(2))
      }
    }
    if (!commit) for (const date of failedWorkbooks) show(date + ' · Held for review because Excel failed validation.')
    if (commit) approved = []
    status.textContent = commit ? 'Import finished. ' + failed + ' files failed.'
      : approved.length + ' reports ready to import. ' + failed + ' issues.'
  } finally {
    details.hidden = !detailList.childElementCount
    if (approved.length) save.textContent = 'Import ' + approved.length + ' ready reports'
    chooser.disabled = preview.disabled = false
    save.disabled = approved.length === 0
  }
}
chooser.addEventListener('change', () => { approved = []; save.disabled = true; resetResults(); status.textContent = '' })
preview.addEventListener('click', () => run(false))
save.addEventListener('click', () => {
  if (window.confirm('Import ' + approved.length + ' reports into Neon?')) run(true)
})
`

export async function dpr(request, response, form, page) {
  if (request.method === 'GET') {
    const hash = createHash('sha256').update(script).digest('base64')
    return response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; script-src 'sha256-${hash}'; form-action 'self'; frame-ancestors 'none'`
    }).end(page(`<section class="report"><h2>Import DPR reports</h2>
      <p>Choose a month or year folder. Preview checks Excel and PDF files in that folder and its subfolders. The filename gives the report date.</p>
      <p><label>Report folder <input id="dpr-folder" type="file" webkitdirectory multiple></label></p>
      <p>Only dates marked Ready to import will be added. Dates held for review are skipped.</p>
      <p><button id="dpr-preview">Preview</button> <button id="dpr-save" disabled>Import reports</button></p>
      <p id="dpr-progress" role="status"></p><ul id="dpr-results"></ul>
      <details id="dpr-details" hidden><summary>File totals, duplicate matches, and field warnings</summary>
        <ul id="dpr-file-results"></ul>
      </details>
      </section><script>${script}</script>`))
  }
  const send = (status, data) => response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data))
  if (request.method !== 'POST') return send(405, { error: 'Method not allowed.' })
  const mode = form?.get('mode')
  const name = form?.get('name') ?? ''
  const payload = form?.get('workbook') ?? ''
  if (!['preview', 'import'].includes(mode) || name.length > 128 || !/^[\w-]+$/.test(payload) || payload.length > 2796203) {
    return send(400, { error: 'Invalid upload or workbook exceeds 2 MB.' })
  }
  const bytes = Buffer.from(payload, 'base64url')
  const digest = createHash('sha256').update(name).update(bytes).digest('hex')
  if (mode === 'import' && form.get('digest') !== digest) return send(409, { error: 'Workbook changed. Preview it again.' })
  let parsed
  try { parsed = await parseDpr(name, bytes) } catch (error) { return send(422, { error: error.message }) }
  const { date, rows } = parsed
  const sections = form.get('sections') || ''
  const selected = sections ? new Set(sections.split(',')) : null
  let importRows = rows
  if (mode === 'import' && selected) {
    const available = new Set(rows.map(salesSection))
    if (!/\.pdf$/i.test(name) || [...selected].some(label => !available.has(label))) {
      return send(400, { error: 'Invalid PDF page selection. Preview the folder again.' })
    }
    importRows = rows.filter(row => selected.has(salesSection(row)))
  }
  try {
    const sql = neon(process.env.DATABASE_URL)
    if (mode === 'import') {
      const [, [result]] = await importReport(sql, name, date, importRows)
      return send(200, { date, ...result })
    }
    const [result] = await sql`SELECT EXISTS(SELECT 1 FROM public.dpr_entries WHERE report_date = ${date}::date) AS existing`
    const warnings = missingFieldWarnings(rows)
    return send(200, { date, digest, fingerprint: reportFingerprint(rows), sections: summarizeSalesSections(rows),
      count: rows.length, existing: result.existing,
      receipts: rows.filter(row => row.brand).length,
      incomplete: warnings.length, warnings: warnings.slice(0, 30),
      cents: rows.reduce((sum, row) => sum + (row.cents ?? 0), 0) })
  } catch {
    return send(503, { error: 'The DPR database is unavailable.' })
  }
}
