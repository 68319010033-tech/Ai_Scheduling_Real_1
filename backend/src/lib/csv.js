/**
 * RFC-4180 UTF-8 CSV parser & serializer.
 * Preserves raw cell whitespace so dataset auditing can detect & log dirty spaces.
 */

export function parseCsv(text) {
  if (typeof text !== 'string') return { headers: [], rows: [] };
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  // Filter trailing completely blank line from EOF newline
  while (records.length > 0 && records[records.length - 1].every((c) => c === '')) {
    records.pop();
  }
  if (records.length === 0) return { headers: [], rows: [] };

  const headers = records[0].map((h) => h.trim());
  const rows = [];
  for (let r = 1; r < records.length; r += 1) {
    const vals = records[r];
    if (vals.every((c) => c === '' || c === null || c === undefined)) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      const val = c < vals.length ? vals[c] : '';
      obj[key] = val === '' ? null : val;
    }
    rows.push({ _rowNum: r + 1, data: obj });
  }
  return { headers, rows };
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function serializeCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
