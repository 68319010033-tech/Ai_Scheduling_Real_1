import JSZip from 'jszip'
import Papa from 'papaparse'
import * as XLSX from 'xlsx'
import { detectTableType, normalizeHeader, TABLE_SCHEMAS } from './schema'

/**
 * Parse a CSV string into { headers, rows } while stripping UTF-8 BOM and trimming headers.
 */
export function parseCsvText(csvText) {
  const cleaned = String(csvText || '').replace(/^\uFEFF/, '')
  const result = Papa.parse(cleaned, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => String(h || '').replace(/^\uFEFF/, '').trim(),
  })

  const rawHeaders = (result.meta?.fields || []).filter((h) => String(h || '').trim() !== '')
  const rows = (result.data || []).map((row) => {
    const out = {}
    for (const h of rawHeaders) {
      const val = row?.[h]
      out[h] = val === undefined || val === null ? '' : String(val)
    }
    return out
  })

  return {
    headers: rawHeaders,
    rows,
    parseErrors: result.errors || [],
  }
}

/**
 * Serialize rows to UTF-8 BOM + CRLF CSV string so Thai characters open cleanly in Microsoft Excel.
 */
export function buildCsvText(columns, rows) {
  const data = (rows || []).map((row) =>
    columns.map((col) => {
      const val = row?.[col]
      return val === undefined || val === null ? '' : String(val)
    }),
  )
  const csv = Papa.unparse(
    {
      fields: columns,
      data,
    },
    { newline: '\r\n' },
  )
  return `\uFEFF${csv}`
}

export function triggerDownloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadCsvFile(filename, columns, rows) {
  const csvText = buildCsvText(columns, rows)
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' })
  triggerDownloadBlob(blob, filename)
}

/**
 * Read a single uploaded File (.csv, .xlsx, .xls) into one or more parsed sheet entries:
 * [{ sourceName, sheet, headers, rows, suggestedType, isReadme }]
 */
export async function parseUploadedFile(file) {
  const name = file.name || 'untitled'
  const lower = name.toLowerCase()

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text()
    const { headers, rows, parseErrors } = parseCsvText(text)
    if (headers.length === 0) {
      throw new Error(`ไฟล์ ${name} ไม่มีแถวหัวคอลัมน์`)
    }
    const suggestedType = detectTableType(headers, name)
    return [
      {
        sourceName: name,
        sheet: '',
        headers,
        rows,
        suggestedType,
        parseErrors,
        isReadme: false,
      },
    ]
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer()
    const workbook = XLSX.read(buffer, { type: 'array', raw: false })
    if (!workbook.SheetNames?.length) {
      throw new Error(`ไฟล์ Excel ${name} ไม่มีชีตข้อมูล`)
    }

    const entries = []
    for (const sheetName of workbook.SheetNames) {
      const isReadme = normalizeHeader(sheetName) === 'readme'
      const ws = workbook.Sheets[sheetName]
      const matrix = XLSX.utils.sheet_to_json(ws, {
        header: 1,
        defval: '',
        blankrows: false,
      })
      if (!matrix || matrix.length === 0) {
        entries.push({
          sourceName: name,
          sheet: sheetName,
          headers: [],
          rows: [],
          suggestedType: isReadme ? '' : detectTableType([], sheetName),
          parseErrors: [],
          isReadme,
        })
        continue
      }

      const rawHeaders = (matrix[0] || [])
        .map((cell) => String(cell ?? '').replace(/^\uFEFF/, '').trim())
      const validColIndexes = rawHeaders
        .map((h, idx) => (h ? idx : -1))
        .filter((idx) => idx >= 0)
      const headers = validColIndexes.map((idx) => rawHeaders[idx])

      const rows = matrix.slice(1).map((arr) => {
        const obj = {}
        for (let i = 0; i < validColIndexes.length; i += 1) {
          const colIdx = validColIndexes[i]
          const val = arr?.[colIdx]
          obj[headers[i]] = val === undefined || val === null ? '' : String(val)
        }
        return obj
      })

      entries.push({
        sourceName: name,
        sheet: sheetName,
        headers,
        rows,
        suggestedType: isReadme ? '' : detectTableType(headers, sheetName),
        parseErrors: [],
        isReadme,
      })
    }
    return entries
  }

  if (lower.endsWith('.zip')) {
    const buffer = await file.arrayBuffer()
    const zip = await JSZip.loadAsync(buffer)
    const entries = []
    const files = Object.values(zip.files).filter((f) => !f.dir && f.name.toLowerCase().endsWith('.csv'))
    if (files.length === 0) {
      throw new Error(`ไฟล์ ZIP ${name} ไม่มีไฟล์ .csv อยู่ภายใน`)
    }
    for (const zf of files) {
      const baseName = zf.name.split('/').pop() || zf.name
      const isReadme = normalizeHeader(baseName.replace(/\.csv$/i, '')) === 'readme'
      if (isReadme || baseName.toLowerCase().includes('cleansing_log')) continue
      const text = await zf.async('string')
      const { headers, rows, parseErrors } = parseCsvText(text)
      if (headers.length === 0) continue
      entries.push({
        sourceName: `${name}/${baseName}`,
        sheet: baseName.replace(/\.csv$/i, ''),
        headers,
        rows,
        suggestedType: detectTableType(headers, baseName),
        parseErrors,
        isReadme: false,
      })
    }
    return entries
  }

  throw new Error(`ไม่รองรับนามสกุลไฟล์ ${name} (รองรับ .xlsx, .xls, .csv, .zip)`)
}

/**
 * Normalize row keys to canonical lowercase schema column names when importing a matched table.
 */
export function normalizeTableRows(tableKey, headers, rows) {
  const schema = TABLE_SCHEMAS.find((t) => t.key === tableKey)
  if (!schema) return { columns: headers, rows }

  const headerLookup = {}
  for (const h of headers) {
    headerLookup[normalizeHeader(h)] = h
  }

  const columns = [...schema.columns]
  const normalizedRows = (rows || []).map((row) => {
    const out = {}
    for (const col of columns) {
      const originalKey = headerLookup[col]
      const val = originalKey !== undefined ? row[originalKey] : row[col]
      out[col] = val === undefined || val === null ? '' : String(val)
    }
    return out
  })

  return { columns, rows: normalizedRows }
}

/**
 * Generate and download a complete 9-sheet Excel (.xlsx) template or sample workbook.
 */
export function downloadWorkbookXlsx(filename, tablesMap, readmeRows = []) {
  const wb = XLSX.utils.book_new()

  if (readmeRows.length > 0) {
    const readmeWs = XLSX.utils.json_to_sheet(readmeRows)
    XLSX.utils.book_append_sheet(wb, readmeWs, 'README')
  }

  for (const schema of TABLE_SCHEMAS) {
    const rows = tablesMap?.[schema.key] || []
    const aoa = [
      schema.columns,
      ...rows.map((r) => schema.columns.map((c) => (r?.[c] === undefined || r?.[c] === null ? '' : r[c]))),
    ]
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    XLSX.utils.book_append_sheet(wb, ws, schema.key)
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  triggerDownloadBlob(blob, filename)
}
