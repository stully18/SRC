import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { missingFieldWarnings, parseDpr, repeatedSalesSections, reportDate, reportFingerprint, summarizeSalesSections, supplementalPdfSections } from './dpr.mjs'

async function workbook(total = 5) {
  const book = new ExcelJS.Workbook()
  const sales = book.addWorksheet('Sales (1)')
  sales.getCell('E1').value = { formula: 'TODAY()', result: 46370 }
  sales.getRow(6).values = [null, 'Member ID Number', 'First Name', 'Last Name', 'Type of Membership', 'Amount', 'Method of Payment', 'UAM Rep']
  sales.getRow(8).values = [1, '00123', 'Test', 'Member', 'Guest (Sponsor)', 5, 'Visa (0004)', 'nv']
  sales.getRow(9).values = [2, '00456', 'Test', 'Member', 'Faculty/Staff', 0, 'N/A', 'JD']
  sales.getCell('F10').value = 0
  sales.getCell('F11').value = '$'
  sales.getCell('E32').value = 'Total'
  sales.getCell('F32').value = { formula: 'SUM(F8:F31)', result: total }
  book.addWorksheet('Cash Drawer Reconciliation')
  return book.xlsx.writeBuffer()
}

test('DPR recognizes date formats from the year-folder preview', () => {
  assert.equal(reportDate('1 Dec 2026.xlsx'), '2026-12-01')
  assert.equal(reportDate('August 31 2026.xlsx'), '2026-08-31')
  assert.equal(reportDate('Feb 8 2026.pdf'), '2026-02-08')
  assert.equal(reportDate('Feburary 1st 2026.xlsx'), '2026-02-01')
  assert.equal(reportDate('4 August 2026 - Copy.pdf'), reportDate('04 Aug 26.xlsx'))
  assert.throws(() => reportDate('Feb 29 2026.pdf'), /Invalid filename date/)
  assert.throws(() => reportDate('Daily Production Log TEMPLATE JAN 02 2026.pdf'), /Expected a dated filename/)
  assert.throws(() => reportDate('Usage Jul 2025-July 2026.xlsx'), /Expected a dated filename/)
})

test('DPR uses filename date and preserves zero-padded IDs and card digits', async () => {
  const report = await parseDpr('8 October 26.xlsx', await workbook())
  assert.equal(report.date, '2026-10-08')
  assert.deepEqual(report.rows.map(row => [row.member, row.cents, row.brand, row.last_four]),
    [['00123', 500, 'Visa', '0004'], ['00456', 0, null, null]])
})

test('DPR rejects skipped totals and impossible dates', async () => {
  await assert.rejects(parseDpr('8 October 2026.xlsx', await workbook(6)), /Sheet total and row amounts differ/)
  await assert.rejects(parseDpr('31 September 2026.xlsx', await workbook()), /Invalid filename date/)
})

test('DPR retains free undergraduate and waived guest entries with no card receipts', async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await workbook())
  const sales = book.getWorksheet('Sales (1)')
  sales.getCell('E9').value = 'Undergraduate'
  sales.getRow(10).values = [3, null, 'Test', 'Guest', 'Guest', '0 (Waived)', 'N/A', 'JD']
  const { rows } = await parseDpr('22 November 2026.xlsx', await book.xlsx.writeBuffer())
  assert.deepEqual(rows.slice(1).map(row => [row.kind, row.member, row.cents, row.brand]), [
    ['Undergraduate', '00456', 0, null], ['Guest', null, 0, null]
  ])
  sales.getCell('F10').value = '5 (Waived)'
  await assert.rejects(parseDpr('22 November 2026.xlsx', await book.xlsx.writeBuffer()), /Amount is missing or invalid/)
})


test('PDF DPR reconciles card payments and preserves a guest without a member ID', async () => {
  const pdf = await readFile(new URL('./test-fixtures/sample-dpr.pdf', import.meta.url))
  const { date, rows } = await parseDpr('27 July 2026.pdf', pdf)
  assert.equal(date, '2026-07-27')
  assert.equal(rows.length, 3)
  assert.equal(rows.reduce((total, row) => total + row.cents, 0), 4640)
  assert.equal(rows[0].last_four, '0004')
  assert.equal(rows[2].member, null)
  assert.equal(rows[2].brand, 'Visa')
})

test('historical rows retain known amounts and leave omitted details blank', async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await workbook())
  const sales = book.getWorksheet('Sales (1)')
  sales.getCell('G8').value = null
  sales.getCell('H8').value = null
  sales.getCell('F9').value = '$'
  const { rows } = await parseDpr('8 July 2026.xlsx', await book.xlsx.writeBuffer())
  assert.deepEqual(rows.map(row => [row.cents, row.method, row.rep, row.brand]),
    [[500, null, null, null], [null, 'N/A', 'JD', null]])
  assert.deepEqual(missingFieldWarnings(rows), [
    { row: 'Sales (1)!8', fields: ['payment method', 'rep initials'] },
    { row: 'Sales (1)!9', fields: ['amount'] }
  ])
})


test('cross-format comparison ignores row order and source references but detects changed details', () => {
  const a = { member: '00123', first: 'Test', last: 'Member', kind: 'Guest', cents: 500,
    method: 'Visa (0004)', rep: 'NV', source_row: 'Sales!8' }
  const b = { ...a, member: '00456', cents: 250 }
  assert.equal(reportFingerprint([a, b]), reportFingerprint([
    { ...b, first: 'TEST', source_row: 'PDF p1!2' },
    { ...a, source_row: 'PDF p1!1' }
  ]))
  assert.notEqual(reportFingerprint([a, b]), reportFingerprint([{ ...a, method: 'Cash' }, b]))
  assert.notEqual(reportFingerprint([a, b]), reportFingerprint([a, a, b]))
})

test('repeat detection finds carried-over sections and ignores same-date copies and equal totals alone', () => {
  const row = { member: '00123', first: 'Test', last: 'Member', kind: 'Guest', cents: 500,
    method: 'Visa (0004)', rep: 'NV', source_row: 'Sales (2)!8' }
  const second = { ...row, member: '00456', cents: 250, source_row: 'Sales (2)!9' }
  const blank = { ...row, cents: null, source_row: 'Sales (2)!10' }
  const report = (date, rows) => ({ date, sections: summarizeSalesSections(rows) })
  const a = report('2026-11-07', [row, second, blank])
  const pdf = report(a.date, [second, row, blank].map((entry, index) => ({ ...entry, source_row: 'PDF p2!' + index })))
  const near = report('2026-11-12', [row, second, { ...row, source_row: 'Sales!8' }])
  const different = report('2026-11-19', [{ ...row, member: '00789' }, second])
  assert.deepEqual(repeatedSalesSections([a, pdf, different]), [])
  const [group] = repeatedSalesSections([a, pdf, near, different])
  assert.deepEqual(group.map(({ report, section }) => [report.date, section.label, section.count]), [
    ['2026-11-07', 'Sales (2)', 3], ['2026-11-07', 'PDF p2', 3], ['2026-11-12', 'Sales (2)', 2]
  ])
})

test('a PDF can supplement a fully repeated workbook only with a distinct page', () => {
  const row = { member: '00123', first: 'Test', last: 'Member', kind: 'Guest', cents: 500,
    method: 'Visa (0004)', rep: 'NV', source_row: 'Sales (2)!8' }
  const second = { ...row, member: '00456', cents: 250, source_row: 'Sales (2)!9' }
  const workbook = { sections: summarizeSalesSections([row, second]) }
  const repeatedRows = [row, second].map((entry, index) => ({ ...entry, source_row: 'PDF p2!' + index }))
  const separate = { ...row, member: '00789', source_row: 'PDF p1!1' }
  const pdf = { sections: summarizeSalesSections([separate, ...repeatedRows]) }
  const repeated = new Map([[workbook, new Set(['Sales (2)'])], [pdf, new Set(['PDF p2'])]])
  assert.deepEqual(supplementalPdfSections(workbook, pdf, repeated).map(section => section.label), ['PDF p1'])
  pdf.sections = summarizeSalesSections([{ ...separate, member: row.member, rep: 'AB' }, ...repeatedRows])
  assert.deepEqual(supplementalPdfSections(workbook, pdf, repeated), [])
  assert.deepEqual(supplementalPdfSections(workbook, pdf, new Map()), [])
})
