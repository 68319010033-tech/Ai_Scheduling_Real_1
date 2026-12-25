import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { serializeCsv } from './csv.js';
import { TABLE_SCHEMAS, parseStrictInt } from './datasetService.js';
import { KNOWN_TABLES } from './uploadIngestor.js';

const README_ROWS = [
  ['หัวข้อ', 'รายละเอียด'],
  ['ชุดข้อมูล', 'ตารางสอนระดับ ปวส. (ผ่านการตรวจสอบและทำความสะอาดข้อมูลโดยระบบ AI Scheduling Backend)'],
  ['ชีต timeslots', 'วัน-คาบเรียน 5 วัน x 8 คาบ (พักกลางวัน 12:00-13:00 ระหว่างคาบ 4 กับ 5) is_available=0 คือห้ามจัดสอน'],
  ['ชีต teachers', 'ครูผู้สอน + ภาระสอนสูงสุดต่อวัน/ต่อสัปดาห์ (หน่วย: คาบ)'],
  ['ชีต teacher_unavailability', 'ช่วงเวลาที่ครูไม่สะดวกสอน (1 แถว = 1 คาบ)'],
  ['ชีต rooms', 'ห้องเรียน ประเภท และความจุ'],
  ['ชีต subjects', 'รายวิชา ท-ป-น, คาบ/สัปดาห์, block_pattern = การแบ่งคาบเป็นช่วงติดกัน เช่น 4 หรือ 2+2'],
  ['ชีต groups', 'กลุ่มเรียน (ระดับชั้น/แผนก) และจำนวนนักศึกษา'],
  ['ชีต sections', 'ตอนเรียนที่ต้องจัดลงตาราง (กลุ่มเรียนหลายกลุ่มคั่นด้วย ;)'],
  ['ชีต students', 'รายชื่อนักศึกษาและกลุ่มเรียน'],
  ['ชีต extra_enrollments', 'นักศึกษาที่ลงทะเบียนเรียนข้ามกลุ่ม (เรียนซ้ำ/ตกค้าง)'],
  ['H1-H12', 'ข้อกำหนดบังคับ: ห้ามชนครู/ห้อง/กลุ่ม/นศ., ประเภทและความจุห้องตรง, เคารพเวลาไม่สะดวก, ไม่คร่อมพักเที่ยง, หลายช่วงอยู่คนละวัน, ไม่เกินภาระครู, จัดครบทุกตอน'],
  ['S1-S3', 'ข้อกำหนดแนะนำ: ลดคาบว่างกลางวัน, กระจายภาระครูสม่ำเสมอ, กลุ่มเรียนไม่เกิน 7 คาบ/วัน'],
];

function styleHeaderRow(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E3A5F' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
}

export async function buildCleanXlsxBuffer(tables, options = {}) {
  const { cleansingLog = [], includeCleansingLog = true } = options;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AI Scheduling Backend';
  wb.created = new Date();

  // 1. README sheet
  const readmeWs = wb.addWorksheet('README');
  readmeWs.columns = [
    { width: 26 },
    { width: 100 },
  ];
  for (const r of README_ROWS) {
    readmeWs.addRow(r);
  }
  styleHeaderRow(readmeWs.getRow(1));

  // 2. All 9 data sheets with strict native numeric cell types
  for (const tbl of KNOWN_TABLES) {
    const schema = TABLE_SCHEMAS[tbl];
    const ws = wb.addWorksheet(tbl);
    ws.columns = schema.columns.map((col) => ({
      header: col,
      key: col,
      width: Math.max(14, col.length + 4),
    }));
    styleHeaderRow(ws.getRow(1));

    const rows = tables[tbl] || [];
    for (const item of rows) {
      const out = {};
      for (const col of schema.columns) {
        const val = item[col];
        if (schema.numericColumns.includes(col)) {
          const parsed = parseStrictInt(val);
          out[col] = parsed.ok ? parsed.value : (val ?? null);
        } else {
          out[col] = val === undefined ? null : val;
        }
      }
      ws.addRow(out);
    }
  }

  // 3. Optional CLEANSING_LOG audit sheet
  if (includeCleansingLog && Array.isArray(cleansingLog) && cleansingLog.length > 0) {
    const logWs = wb.addWorksheet('CLEANSING_LOG');
    logWs.columns = [
      { header: 'sheet', key: 'sheet', width: 24 },
      { header: 'row', key: 'row', width: 10 },
      { header: 'field', key: 'field', width: 22 },
      { header: 'code', key: 'code', width: 28 },
      { header: 'confidence', key: 'confidence', width: 14 },
      { header: 'before', key: 'before', width: 32 },
      { header: 'after', key: 'after', width: 32 },
      { header: 'reason', key: 'reason', width: 60 },
    ];
    styleHeaderRow(logWs.getRow(1));
    for (const entry of cleansingLog) {
      logWs.addRow({
        sheet: entry.sheet,
        row: entry.row ?? '',
        field: entry.field ?? '',
        code: entry.code,
        confidence: entry.confidence,
        before: typeof entry.before === 'object' && entry.before !== null ? JSON.stringify(entry.before) : (entry.before ?? ''),
        after: typeof entry.after === 'object' && entry.after !== null ? JSON.stringify(entry.after) : (entry.after ?? ''),
        reason: entry.reason,
      });
    }
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function buildTemplateXlsxBuffer() {
  const emptyTables = {};
  for (const tbl of KNOWN_TABLES) {
    emptyTables[tbl] = [];
  }
  return buildCleanXlsxBuffer(emptyTables, { includeCleansingLog: false });
}

export async function buildCsvZipBuffer(tables) {
  const zip = new JSZip();
  for (const tbl of KNOWN_TABLES) {
    const schema = TABLE_SCHEMAS[tbl];
    const csv = serializeCsv(schema.columns, tables[tbl] || []);
    zip.file(`${tbl}.csv`, csv);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
