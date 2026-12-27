import JSZip from 'jszip'
import Papa from 'papaparse'
import * as XLSX from 'xlsx'
import { detectTableType, normalizeHeader, TABLE_SCHEMA_MAP, TABLE_SCHEMAS } from './schema'

const SUPPORTED_EXTENSIONS = new Set(['xlsx', 'xls', 'csv', 'zip'])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'ico', 'tiff', 'tif'])

export class FileParseError extends Error {
  constructor(code, message, meta = {}) {
    super(message)
    this.name = 'FileParseError'
    this.code = code
    this.meta = meta
  }
}

export function getFileExtension(filename) {
  const clean = String(filename || '').trim()
  const dot = clean.lastIndexOf('.')
  if (dot <= 0 || dot === clean.length - 1) return ''
  return clean.slice(dot + 1).toLowerCase()
}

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
 * Read a single uploaded File (.csv, .xlsx, .xls, .zip) into one or more parsed sheet entries:
 * [{ sourceName, sheet, headers, rows, suggestedType, isReadme }]
 * Throws FileParseError with a structured error code for predictable, localized UX handling.
 */
export async function parseUploadedFile(file) {
  const name = file?.name || 'untitled'
  const ext = getFileExtension(name)

  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new FileParseError(
      'UNSUPPORTED_TYPE',
      `Unsupported file type: ${name}`,
      {
        ext: ext ? ext.toUpperCase() : '',
        isPdf: ext === 'pdf',
        isImage: IMAGE_EXTENSIONS.has(ext),
      },
    )
  }

  if (typeof file.size === 'number' && file.size === 0) {
    throw new FileParseError('EMPTY_FILE', `Empty file: ${name}`, { ext: ext.toUpperCase() })
  }

  if (ext === 'csv') {
    let text = ''
    try {
      text = await file.text()
    } catch {
      throw new FileParseError('CORRUPTED_FILE', `Could not read CSV file: ${name}`, { ext: 'CSV' })
    }
    if (!text.replace(/^\uFEFF/, '').trim()) {
      throw new FileParseError('EMPTY_FILE', `Empty CSV file: ${name}`, { ext: 'CSV' })
    }
    if (text.includes('\u0000')) {
      throw new FileParseError('CORRUPTED_FILE', `Binary content in CSV file: ${name}`, { ext: 'CSV' })
    }
    const { headers, rows, parseErrors } = parseCsvText(text)
    if (headers.length === 0) {
      throw new FileParseError('EMPTY_FILE', `No headers found in CSV file: ${name}`, { ext: 'CSV' })
    }
    const suggestedType = detectTableType(headers, name)
    const matchedSchema = suggestedType ? TABLE_SCHEMA_MAP[suggestedType] : null
    if (rows.length === 0 && matchedSchema && !matchedSchema.allowEmpty) {
      throw new FileParseError('EMPTY_FILE', `No data rows in CSV file: ${name}`, { ext: 'CSV' })
    }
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

  if (ext === 'xlsx' || ext === 'xls') {
    let workbook
    try {
      const buffer = await file.arrayBuffer()
      const bytes = new Uint8Array(buffer)
      const isZipHeader = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
      const isOle2Header =
        bytes.length >= 4 &&
        bytes[0] === 0xd0 &&
        bytes[1] === 0xcf &&
        bytes[2] === 0x11 &&
        bytes[3] === 0xe0
      const isBiffHeader =
        bytes.length >= 2 &&
        bytes[0] === 0x09 &&
        (bytes[1] === 0x00 || bytes[1] === 0x02 || bytes[1] === 0x04 || bytes[1] === 0x08)
      const isMarkupXls = bytes.length >= 4 && (bytes[0] === 0x3c || (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf && bytes[3] === 0x3c))

      if (ext === 'xlsx' && !isZipHeader) {
        throw new FileParseError('CORRUPTED_FILE', `Invalid XLSX header: ${name}`, { ext: 'XLSX' })
      }
      if (ext === 'xls' && !isOle2Header && !isBiffHeader && !isZipHeader && !isMarkupXls) {
        throw new FileParseError('CORRUPTED_FILE', `Invalid XLS header: ${name}`, { ext: 'XLS' })
      }

      workbook = XLSX.read(buffer, { type: 'array', raw: false })
    } catch (err) {
      if (err instanceof FileParseError) throw err
      throw new FileParseError('CORRUPTED_FILE', `Corrupted Excel file: ${name}`, { ext: ext.toUpperCase() })
    }

    if (!workbook?.SheetNames?.length) {
      throw new FileParseError('EMPTY_FILE', `Excel workbook has no sheets: ${name}`, { ext: ext.toUpperCase() })
    }

    const entries = []
    let hasAnyNonReadmeContent = false
    for (const sheetName of workbook.SheetNames) {
      const isReadme = normalizeHeader(sheetName) === 'readme'
      const ws = workbook.Sheets[sheetName]
      let matrix
      try {
        matrix = XLSX.utils.sheet_to_json(ws, {
          header: 1,
          defval: '',
          blankrows: false,
        })
      } catch {
        throw new FileParseError('CORRUPTED_FILE', `Failed to read sheet ${sheetName}`, { ext: ext.toUpperCase() })
      }
      if (!matrix || matrix.length === 0) {
        if (!isReadme) {
          const fallbackType = detectTableType([], sheetName)
          const fallbackSchema = fallbackType ? TABLE_SCHEMA_MAP[fallbackType] : null
          if (fallbackSchema?.allowEmpty) {
            hasAnyNonReadmeContent = true
            entries.push({
              sourceName: name,
              sheet: sheetName,
              headers: [...fallbackSchema.columns],
              rows: [],
              suggestedType: fallbackType,
              parseErrors: [],
              isReadme: false,
            })
          }
        }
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

      if (!isReadme && (headers.length > 0 || rows.length > 0)) {
        hasAnyNonReadmeContent = true
      }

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

    if (!hasAnyNonReadmeContent) {
      throw new FileParseError('EMPTY_FILE', `Excel workbook contains no data: ${name}`, { ext: ext.toUpperCase() })
    }
    return entries
  }

  if (ext === 'zip') {
    let zip
    try {
      const buffer = await file.arrayBuffer()
      zip = await JSZip.loadAsync(buffer)
    } catch {
      throw new FileParseError('CORRUPTED_FILE', `Corrupted ZIP archive: ${name}`, { ext: 'ZIP' })
    }

    const entries = []
    const files = Object.values(zip.files).filter((f) => !f.dir && f.name.toLowerCase().endsWith('.csv'))
    if (files.length === 0) {
      throw new FileParseError('ZIP_NO_CSV', `No CSV files in ZIP: ${name}`, { ext: 'ZIP' })
    }
    for (const zf of files) {
      const baseName = zf.name.split('/').pop() || zf.name
      const isReadme = normalizeHeader(baseName.replace(/\.csv$/i, '')) === 'readme'
      if (isReadme || baseName.toLowerCase().includes('cleansing_log')) continue
      let text = ''
      try {
        text = await zf.async('string')
      } catch {
        throw new FileParseError('CORRUPTED_FILE', `Corrupted CSV inside ZIP: ${baseName}`, { ext: 'ZIP' })
      }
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
    if (entries.length === 0) {
      throw new FileParseError('EMPTY_FILE', `ZIP archive contains only empty CSV files: ${name}`, { ext: 'ZIP' })
    }
    return entries
  }

  throw new FileParseError('UNSUPPORTED_TYPE', `Unsupported file type: ${name}`, { ext: ext.toUpperCase() })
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
