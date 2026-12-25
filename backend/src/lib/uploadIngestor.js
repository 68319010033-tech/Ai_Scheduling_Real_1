import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { parseCsv } from './csv.js';
import { AppError } from './errors.js';

export const KNOWN_TABLES = [
  'timeslots',
  'teachers',
  'teacher_unavailability',
  'rooms',
  'subjects',
  'groups',
  'sections',
  'students',
  'extra_enrollments',
];

const TABLE_ALIASES = {
  timeslot: 'timeslots',
  timeslots: 'timeslots',
  teacher: 'teachers',
  teachers: 'teachers',
  teacher_unavailability: 'teacher_unavailability',
  unavailability: 'teacher_unavailability',
  room: 'rooms',
  rooms: 'rooms',
  subject: 'subjects',
  subjects: 'subjects',
  group: 'groups',
  groups: 'groups',
  section: 'sections',
  sections: 'sections',
  student: 'students',
  students: 'students',
  extra_enrollment: 'extra_enrollments',
  extra_enrollments: 'extra_enrollments',
  readme: 'README',
};

function normalizeTableName(rawName) {
  if (!rawName) return null;
  const base = path.basename(String(rawName)).replace(/\.(csv|xlsx|json)$/i, '').trim();
  const key = base.toLowerCase().replace(/[\s-]+/g, '_');
  return TABLE_ALIASES[key] || null;
}

/**
 * Extract raw cell value from ExcelJS while preserving number vs string distinction
 * (crucial for auditing text-encoded numbers!) and normalizing Excel Date/time cells.
 */
function extractExcelCellValue(cell) {
  if (!cell) return null;
  let v = cell.value;
  if (v === null || v === undefined) return null;

  if (typeof v === 'object') {
    // Rich text: { richText: [{ text: '...' }, ...] }
    if (Array.isArray(v.richText)) {
      v = v.richText.map((part) => part.text || '').join('');
    } else if (v instanceof Date) {
      // Excel stores time-only values as UTC date on 1899-12-30
      const hh = String(v.getUTCHours()).padStart(2, '0');
      const mm = String(v.getUTCMinutes()).padStart(2, '0');
      return `${hh}:${mm}`;
    } else if ('result' in v) {
      // Formula cell
      v = v.result;
    } else if ('text' in v) {
      // Hyperlink cell
      v = v.text;
    } else {
      v = String(v);
    }
  }

  if (v === null || v === undefined) return null;
  if (typeof v === 'string' && v === '') return null;
  return v;
}

export async function parseXlsxBuffer(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch (err) {
    throw new AppError(400, 'INVALID_XLSX', 'Failed to parse Excel (.xlsx) workbook', {
      reason: err.message,
    });
  }

  const tables = {};
  const meta = {
    sourceFormat: 'xlsx',
    sheetsFound: [],
    hasReadme: false,
    unexpectedSheets: [],
  };

  for (const worksheet of workbook.worksheets) {
    meta.sheetsFound.push(worksheet.name);
    const canonical = normalizeTableName(worksheet.name);
    if (canonical === 'README') {
      meta.hasReadme = true;
      continue;
    }
    if (!canonical) {
      meta.unexpectedSheets.push(worksheet.name);
      continue;
    }

    const headerRow = worksheet.getRow(1);
    const headers = [];
    const colCount = worksheet.columnCount || headerRow.cellCount || 0;
    for (let c = 1; c <= colCount; c += 1) {
      const hv = extractExcelCellValue(headerRow.getCell(c));
      headers.push(hv === null ? '' : String(hv).trim());
    }

    const rows = [];
    for (let r = 2; r <= worksheet.rowCount; r += 1) {
      const row = worksheet.getRow(r);
      const obj = {};
      let hasAny = false;
      for (let c = 1; c <= headers.length; c += 1) {
        const key = headers[c - 1];
        if (!key) continue;
        const val = extractExcelCellValue(row.getCell(c));
        if (val !== null && val !== undefined && !(typeof val === 'string' && val.trim() === '')) {
          hasAny = true;
        }
        obj[key] = val;
      }
      if (hasAny) {
        rows.push({ _rowNum: r, data: obj });
      }
    }
    tables[canonical] = { headers: headers.filter(Boolean), rows };
  }

  return { tables, meta };
}

export async function parseZipBuffer(buffer, config) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (err) {
    throw new AppError(400, 'INVALID_ZIP', 'Failed to open ZIP archive', { reason: err.message });
  }

  const entries = Object.values(zip.files).filter((entry) => {
    if (entry.dir) return false;
    const norm = entry.name.replace(/\\/g, '/');
    if (norm.startsWith('__MACOSX/') || norm.includes('/__MACOSX/')) return false;
    if (path.basename(norm).startsWith('._')) return false;
    return true;
  });

  if (entries.length === 0) {
    throw new AppError(400, 'EMPTY_ZIP', 'ZIP archive contains no readable files');
  }
  if (entries.length > config.maxZipEntries) {
    throw new AppError(
      400,
      'ZIP_TOO_MANY_ENTRIES',
      `ZIP archive exceeds maximum allowed entry count (${config.maxZipEntries})`,
    );
  }

  let totalBytes = 0;
  const csvTables = {};
  const xlsxBuffers = [];

  for (const entry of entries) {
    const buf = await entry.async('nodebuffer');
    totalBytes += buf.length;
    if (totalBytes > config.maxZipUncompressedBytes) {
      throw new AppError(
        413,
        'ZIP_BOMB_DETECTED',
        `ZIP uncompressed size exceeds limit (${Math.round(config.maxZipUncompressedBytes / (1024 * 1024))} MB)`,
      );
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (ext === '.xlsx') {
      xlsxBuffers.push({ name: entry.name, buffer: buf });
    } else if (ext === '.csv') {
      const canonical = normalizeTableName(entry.name);
      if (canonical && canonical !== 'README') {
        csvTables[canonical] = parseCsv(buf.toString('utf8'));
      }
    }
  }

  if (Object.keys(csvTables).length > 0) {
    return {
      tables: csvTables,
      meta: { sourceFormat: 'zip-csv', hasReadme: true, sheetsFound: Object.keys(csvTables), unexpectedSheets: [] },
    };
  }
  if (xlsxBuffers.length === 1) {
    const parsed = await parseXlsxBuffer(xlsxBuffers[0].buffer);
    parsed.meta.sourceFormat = 'zip-xlsx';
    return parsed;
  }
  if (xlsxBuffers.length > 1) {
    throw new AppError(
      400,
      'AMBIGUOUS_ZIP',
      `ZIP contains ${xlsxBuffers.length} .xlsx files; upload a single .xlsx workbook or a CSV bundle`,
      { files: xlsxBuffers.map((f) => f.name) },
    );
  }
  throw new AppError(400, 'UNSUPPORTED_ZIP_CONTENTS', 'ZIP must contain dataset CSV files or a single .xlsx workbook');
}

export function normalizeJsonPayload(body) {
  if (!body || typeof body !== 'object') {
    throw new AppError(400, 'EMPTY_PAYLOAD', 'Request body must include files, tables, or an uploaded file');
  }

  // Format A: { tables: { teachers: [...], ... } }
  if (body.tables && typeof body.tables === 'object') {
    const tables = {};
    for (const [k, list] of Object.entries(body.tables)) {
      const canonical = normalizeTableName(k);
      if (!canonical || canonical === 'README') continue;
      if (!Array.isArray(list)) {
        throw new AppError(400, 'INVALID_TABLE_FORMAT', `Table "${k}" must be an array of row objects`);
      }
      const headers = list.length > 0 ? Object.keys(list[0]) : [];
      tables[canonical] = {
        headers,
        rows: list.map((obj, idx) => ({ _rowNum: idx + 2, data: { ...obj } })),
      };
    }
    return {
      tables,
      meta: { sourceFormat: 'json-tables', hasReadme: true, sheetsFound: Object.keys(tables), unexpectedSheets: [] },
    };
  }

  // Format B: { files: { "teachers.csv": "teacher_id,..." } }
  if (body.files && typeof body.files === 'object') {
    const tables = {};
    for (const [fname, csvText] of Object.entries(body.files)) {
      const canonical = normalizeTableName(fname);
      if (!canonical || canonical === 'README') continue;
      tables[canonical] = parseCsv(String(csvText || ''));
    }
    return {
      tables,
      meta: { sourceFormat: 'json-csv', hasReadme: true, sheetsFound: Object.keys(tables), unexpectedSheets: [] },
    };
  }

  throw new AppError(400, 'MISSING_DATA', 'Provide a multipart file (.xlsx, .csv, .zip, .json) or JSON { tables | files }');
}

export async function ingestUploadRequest(req, config) {
  const uploadedFiles = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];

  if (uploadedFiles.length === 0) {
    return normalizeJsonPayload(req.body);
  }

  if (uploadedFiles.length === 1) {
    const file = uploadedFiles[0];
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext === '.xlsx') {
      return parseXlsxBuffer(file.buffer);
    }
    if (ext === '.zip') {
      return parseZipBuffer(file.buffer, config);
    }
    if (ext === '.json') {
      let parsed;
      try {
        parsed = JSON.parse(file.buffer.toString('utf8'));
      } catch (err) {
        throw new AppError(400, 'INVALID_JSON_FILE', 'Uploaded .json file is not valid JSON', { reason: err.message });
      }
      return normalizeJsonPayload(parsed);
    }
  }

  // Multi-CSV upload
  const tables = {};
  for (const file of uploadedFiles) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.csv') {
      throw new AppError(
        400,
        'UNSUPPORTED_FILE_TYPE',
        `Unsupported file "${file.originalname}". Upload a single .xlsx/.zip/.json or one or more .csv files`,
      );
    }
    const canonical = normalizeTableName(file.originalname);
    if (!canonical || canonical === 'README') {
      throw new AppError(400, 'UNKNOWN_CSV_TABLE', `Unrecognized CSV table filename: "${file.originalname}"`);
    }
    tables[canonical] = parseCsv(file.buffer.toString('utf8'));
  }

  return {
    tables,
    meta: { sourceFormat: 'multipart-csv', hasReadme: true, sheetsFound: Object.keys(tables), unexpectedSheets: [] },
  };
}
