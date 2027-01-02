import JSZip from 'jszip'
import { buildCsvText, downloadCsvFile, triggerDownloadBlob } from './csv'
import { OUTPUT_CSV_COLUMNS, TABLE_SCHEMAS } from './schema'

/**
 * 1. Download Competition-Required Result CSV:
 * Exact 6 columns from README: section_id, meeting_no, day, start_period, length, room_id
 * (1 row = 1 meeting block, UTF-8 BOM + CRLF).
 */
export function downloadResultCsv(entries, filename = 'schedule_result.csv') {
  const rows = (entries || []).map((e) => ({
    section_id: String(e.section_id ?? ''),
    meeting_no: String(e.meeting_no ?? 1),
    day: String(e.day ?? ''),
    start_period: String(e.start_period ?? ''),
    length: String(e.length ?? ''),
    room_id: String(e.room_id ?? ''),
  }))
  downloadCsvFile(filename, OUTPUT_CSV_COLUMNS, rows)
}

/**
 * 2. Download Validation & Optimization Audit Report (.json and .txt summary).
 */
export function downloadValidationReport(activeSchedule, workspaceLabel = '', format = 'txt') {
  const audit = activeSchedule?.audit
  if (!audit) return

  if (format === 'json') {
    const payload = {
      exportedAt: new Date().toISOString(),
      workspaceLabel,
      scheduleId: activeSchedule.id,
      status: activeSchedule.status,
      seed: activeSchedule.seed,
      engine: activeSchedule.engine,
      durationMs: activeSchedule.durationMs,
      totalBlocks: activeSchedule.entries?.length || 0,
      audit,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    triggerDownloadBlob(blob, 'schedule-validation-report.json')
    return
  }

  const lines = [
    '============================================================',
    'รายงานตรวจสอบผลการจัดตารางเรียนตารางสอน (Vocational AI Scheduler)',
    '============================================================',
    `ภาคเรียน / พื้นที่ทำงาน: ${workspaceLabel || '-'}`,
    `สถานะผลลัพธ์: ${activeSchedule.status} | Seed: ${activeSchedule.seed} | เวลาที่ใช้: ${((activeSchedule.durationMs || 0) / 1000).toFixed(2)} วินาที`,
    `จำนวนช่วงเรียนที่จัดแล้ว: ${activeSchedule.entries?.length || 0} ช่วง`,
    `รวมการละเมิดข้อบังคับ Hard (H1–H12): ${audit.totalHardViolations} ข้อ`,
    `คะแนนปรับ Soft (S1–S3): ${audit.totalSoftPenalty}`,
    '',
    '--- ผลตรวจสอบข้อบังคับหลัก (Hard Constraints H1–H12) ---',
    ...audit.hardSummary.map(
      (r) => `[${r.violations === 0 ? 'PASS' : `FAIL (${r.violations})`}] ${r.id} ${r.titleTh}${r.examples?.length ? ` -> ตัวอย่าง: ${r.examples.slice(0, 2).join('; ')}` : ''}`,
    ),
    '',
    '--- คะแนนเงื่อนไขคุณภาพ (Soft Constraints S1–S3) ---',
    ...audit.softSummary.map(
      (r) => `- ${r.id} ${r.titleTh}: ค่าที่วัดได้ = ${r.metric} (น้ำหนัก ${r.weight}, ${r.enabled ? 'เปิด' : 'ปิด'})`,
    ),
  ]

  if (audit.customViolations?.length) {
    lines.push('', '--- เงื่อนไขกำหนดเองที่ถูกละเมิด ---', ...audit.customViolations.map((v) => `- ${v}`))
  }

  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/plain;charset=utf-8' })
  triggerDownloadBlob(blob, 'schedule-validation-report.txt')
}

/**
 * 3. Download Cleaned 9-Table Data ZIP + CLEANSING_LOG.csv
 */
export async function downloadCleanedDataZip(tables, cleansingLog = [], filename = 'cleaned-data.zip') {
  const zip = new JSZip()

  for (const schema of TABLE_SCHEMAS) {
    const t = tables?.[schema.key]
    const rows = t?.rows || []
    const csv = buildCsvText(schema.columns, rows)
    zip.file(`${schema.key}.csv`, csv)
  }

  const logCols = ['timestamp', 'table', 'sourceFile', 'row', 'column', 'previousValue', 'newValue', 'actor']
  zip.file('CLEANSING_LOG.csv', buildCsvText(logCols, cleansingLog || []))

  const blob = await zip.generateAsync({ type: 'blob' })
  triggerDownloadBlob(blob, filename)
}

/**
 * 4. Download Separate Generated Schedule JSON Backup (distinct from input backup).
 */
export function downloadScheduleJsonBackup(activeSchedule, workspaceLabel = '') {
  if (!activeSchedule) return
  const payload = {
    format: 'vais-schedule-backup',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    workspaceLabel,
    schedule: activeSchedule,
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  triggerDownloadBlob(blob, `vocational-schedule-backup-${new Date().toISOString().slice(0, 10)}.json`)
}
