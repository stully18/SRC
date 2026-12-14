function linesFromText(items) {
  const lines = []
  for (const item of items) {
    if (!item.str?.trim()) continue
    const [, , , , x, y] = item.transform
    const line = lines.find(candidate => Math.abs(candidate.y - y) <= 2)
    const word = { text: item.str.trim(), x, end: x + item.width }
    if (line) line.words.push(word)
    else lines.push({ y, words: [word] })
  }
  for (const line of lines) line.words.sort((a, b) => a.x - b.x)
  return lines.sort((a, b) => b.y - a.y)
}

function headerCenters(words, headers) {
  const centers = []
  let index = 0
  for (const header of headers) {
    const first = words[index]
    let text = ''
    while (index < words.length && text.length < header.length) {
      text = [text, words[index++].text.toLowerCase()].filter(Boolean).join(' ')
    }
    if (text !== header) return null
    centers.push((first.x + words[index - 1].end) / 2)
  }
  return index === words.length ? centers : null
}

export async function readSalesPdf(bytes, headers, makeRow, amountCents) {
  const [{ getDocument }, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  ])
  // Register the traced worker explicitly for the Node serverless runtime.
  globalThis.pdfjsWorker = worker
  const task = getDocument({
    data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true,
    isEvalSupported: false, useWasm: false
  })
  try {
    const document = await task.promise
    if (document.numPages > 30) throw new Error('PDF exceeds 30 pages.')
    const result = []
    let salesPages = 0
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const { items } = await page.getTextContent()
      const lines = linesFromText(items)
      let columns
      let firstBoundary
      let subtotal = 0
      let started = false
      let reconciled = false
      for (const { words } of lines) {
        if (!columns) {
          columns = headerCenters(words, headers)
          if (columns) firstBoundary = words[0].x - 1
          continue
        }
        const numbered = /^\d+$/.test(words[0].text) && words[0].end < firstBoundary
        const total = /^total$/i.test(words[0].text)
        if (!numbered && !total) {
          if (started) throw new Error(`PDF page ${pageNumber}: Unrecognized line in the Sales table.`)
          continue
        }
        const values = columns.map(() => [])
        for (const word of words.slice(1)) {
          const center = (word.x + word.end) / 2
          const closest = columns.reduce((best, x, index) =>
            Math.abs(center - x) < Math.abs(center - columns[best]) ? index : best, 0)
          values[closest].push(word.text)
        }
        const fields = values.map(parts => parts.join(' '))
        if (total) {
          // Excel's accounting format can place the currency symbol at the far left.
          const printedTotal = words.slice(1).map(word => word.text).join(' ')
          const printed = amountCents(printedTotal)
          if (printed !== subtotal) throw new Error(`PDF page ${pageNumber}: Printed total and row amounts differ (printed ${printed} cents, parsed ${subtotal} cents).`)
          reconciled = true
          break
        }
        started = true
        const sourceRow = `PDF p${pageNumber}!${words[0].text}`
        let row
        try {
          row = makeRow(fields, sourceRow)
        } catch (error) {
          throw new Error(`${sourceRow}: ${error.message}`)
        }
        if (row) {
          subtotal += row.cents ?? 0
          result.push(row)
        }
      }
      if (columns) {
        salesPages++
        if (!reconciled) throw new Error(`PDF page ${pageNumber}: Printed total missing.`)
      } else if (!lines.length) {
        throw new Error(`PDF page ${pageNumber}: No extractable text. A text-based PDF or OCR copy is needed.`)
      } else if (lines.some(line => line.words.map(word => word.text).join(' ').toLowerCase().includes('daily production log'))) {
        throw new Error(`PDF page ${pageNumber}: Sales columns could not be identified.`)
      }
    }
    if (!salesPages) throw new Error('Could not find a readable Sales table in this PDF.')
    return result
  } finally {
    await task.destroy()
  }
}
