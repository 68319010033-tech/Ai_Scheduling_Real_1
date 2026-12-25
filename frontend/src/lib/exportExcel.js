import ExcelJS from 'exceljs'
import { triggerDownloadBlob } from './csv'
import { buildSchedulingContext } from './diagnostics'
import {
  buildEntitySubjectSummary,
  enrichScheduleEntries,
  filterEntriesForEntity,
  getDisplayPeriods,
  getFallbackPeriodTime,
} from './timetableEdit'

function sanitizeSheetName(raw, usedSet) {
  let clean = String(raw || 'Sheet')
    .replace(/[\\/*?:[\]]/g, '_')
    .trim()
    .slice(0, 28)
  if (!clean) clean = 'Sheet'
  let candidate = clean
  let counter = 2
  while (usedSet.has(candidate)) {
    candidate = `${clean.slice(0, 25)}_${counter}`
    counter += 1
  }
  usedSet.add(candidate)
  return candidate
}

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FF1E293B' } },
  left: { style: 'thin', color: { argb: 'FF1E293B' } },
  bottom: { style: 'thin', color: { argb: 'FF1E293B' } },
  right: { style: 'thin', color: { argb: 'FF1E293B' } },
}

const HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE2E8F0' },
}

const LUNCH_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFEF3C7' },
}

const BLOCKED_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
}

/**
 * Build and download a styled multi-sheet ExcelJS workbook (1 worksheet per selected entity).
 * Follows CLAUDE-frontend.md + emerald-vue-frontend Module 5:
 * - Actual entity info + Subject summary table (code, name, theory, practice, credits, total periods)
 * - 1-row spacer between summary table and daily 5x8 grid
 * - Preserves leading zeros on codes (explicit string values)
 * - Keeps subject names inside Excel lesson cells
 * - Merges consecutive period spans cleanly with outer borders
 * - Omits unknown institution/semester fields when blank
 */
export async function exportTimetableExcel({
  tables,
  entries,
  scopeMode = 'group', // 'group' | 'teacher' | 'room'
  entityIds = [],
  institutionName = '',
  termLabel = '',
  filename = 'vocational-timetables.xlsx',
}) {
  const ctx = buildSchedulingContext(tables)
  const enriched = enrichScheduleEntries(tables, entries)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Vocational AI Scheduler'
  wb.created = new Date()

  const usedSheetNames = new Set()
  const displayPeriods = getDisplayPeriods(ctx.periods)
  const morningPeriods = displayPeriods.filter((p) => p <= 4)
  const afternoonPeriods = displayPeriods.filter((p) => p >= 5)
  const totalGridCols = 1 + morningPeriods.length + 1 + afternoonPeriods.length // Day + 4 + Lunch + 8 = 14

  const getPeriodTime = (p) => {
    for (const d of ctx.days) {
      const ts = ctx.slotMap.get(`${d}|${p}`)
      if (ts?.time) return ts.time
    }
    return getFallbackPeriodTime(p)
  }

  for (const entityId of entityIds) {
    const entityEntries = filterEntriesForEntity(tables, enriched, scopeMode, entityId)
    const summaryRows = buildEntitySubjectSummary(entityEntries)

    let entityTitle = entityId
    let entitySubtitle = ''
    if (scopeMode === 'group') {
      const g = ctx.groupMap.get(entityId)
      entityTitle = g ? `ตารางเรียนกลุ่ม ${g.group_id} — ${g.group_name}` : `กลุ่ม ${entityId}`
      entitySubtitle = g ? `แผนกวิชา: ${g.department} | ระดับชั้น: ${g.level} | นักศึกษา: ${g.size} คน` : ''
    } else if (scopeMode === 'teacher') {
      const t = ctx.teacherMap.get(entityId)
      entityTitle = t ? `ตารางสอน ${t.teacher_name} (${t.teacher_id})` : `ครู ${entityId}`
      entitySubtitle = t ? `แผนกวิชา: ${t.department} | เพดาน: ${t.max_periods_per_day} คาบ/วัน, ${t.max_periods_per_week} คาบ/สัปดาห์` : ''
    } else if (scopeMode === 'room') {
      const r = ctx.roomMap.get(entityId)
      entityTitle = r ? `ตารางใช้ห้อง ${r.room_id} — ${r.room_name}` : `ห้อง ${entityId}`
      entitySubtitle = r ? `ประเภท: ${r.room_type} | ความจุ: ${r.capacity} คน | อาคาร: ${r.building}` : ''
    }

    const sheetName = sanitizeSheetName(entityId, usedSheetNames)
    const ws = wb.addWorksheet(sheetName, {
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
      },
    })

    // Balanced column widths across Day + morning + Lunch + afternoon (12+ periods)
    ws.columns = [
      { width: 12 },
      ...morningPeriods.map(() => ({ width: 13 })),
      { width: 5.5 },
      ...afternoonPeriods.map(() => ({ width: 13 })),
    ]

    let rowPtr = 1

    // Optional Institution / Term header (omit if blank!)
    const headerLine = [institutionName.trim(), termLabel.trim()].filter(Boolean).join(' • ')
    if (headerLine) {
      ws.mergeCells(rowPtr, 1, rowPtr, totalGridCols)
      const c = ws.getCell(rowPtr, 1)
      c.value = headerLine
      c.font = { name: 'Sarabun', size: 13, bold: true, color: { argb: 'FF064E3B' } }
      c.alignment = { horizontal: 'center', vertical: 'middle' }
      ws.getRow(rowPtr).height = 24
      rowPtr += 1
    }

    // Entity Title Row
    ws.mergeCells(rowPtr, 1, rowPtr, totalGridCols)
    const titleCell = ws.getCell(rowPtr, 1)
    titleCell.value = entityTitle
    titleCell.font = { name: 'Sarabun', size: 12, bold: true }
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getRow(rowPtr).height = 22
    rowPtr += 1

    if (entitySubtitle) {
      ws.mergeCells(rowPtr, 1, rowPtr, totalGridCols)
      const subCell = ws.getCell(rowPtr, 1)
      subCell.value = entitySubtitle
      subCell.font = { name: 'Sarabun', size: 10, color: { argb: 'FF334155' } }
      subCell.alignment = { horizontal: 'center', vertical: 'middle' }
      ws.getRow(rowPtr).height = 18
      rowPtr += 1
    }

    // Subject Summary Table
    if (summaryRows.length > 0) {
      const sumHeaders = [
        { colStart: 1, colEnd: 2, label: 'รหัสวิชา' },
        { colStart: 3, colEnd: 5, label: 'ชื่อรายวิชา' },
        { colStart: 6, colEnd: 6, label: 'ท' },
        { colStart: 7, colEnd: 7, label: 'ป' },
        { colStart: 8, colEnd: 8, label: 'น' },
        { colStart: 9, colEnd: 9, label: 'รวมคาบ' },
        { colStart: 10, colEnd: 10, label: 'ผู้สอน' },
      ]
      for (const sh of sumHeaders) {
        if (sh.colEnd > sh.colStart) ws.mergeCells(rowPtr, sh.colStart, rowPtr, sh.colEnd)
        for (let c = sh.colStart; c <= sh.colEnd; c += 1) {
          const cell = ws.getCell(rowPtr, c)
          cell.fill = HEADER_FILL
          cell.border = THIN_BORDER
        }
        const first = ws.getCell(rowPtr, sh.colStart)
        first.value = sh.label
        first.font = { name: 'Sarabun', size: 10, bold: true }
        first.alignment = { horizontal: 'center', vertical: 'middle' }
      }
      ws.getRow(rowPtr).height = 20
      rowPtr += 1

      for (const sRow of summaryRows) {
        ws.mergeCells(rowPtr, 1, rowPtr, 2)
        ws.mergeCells(rowPtr, 3, rowPtr, 5)

        const codeCell = ws.getCell(rowPtr, 1)
        codeCell.value = String(sRow.subject_id) // Preserve leading zeros!
        codeCell.numFmt = '@'
        codeCell.alignment = { horizontal: 'center', vertical: 'middle' }

        const nameCell = ws.getCell(rowPtr, 3)
        nameCell.value = String(sRow.subject_name)
        nameCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }

        ws.getCell(rowPtr, 6).value = Number(sRow.theory)
        ws.getCell(rowPtr, 7).value = Number(sRow.practice)
        ws.getCell(rowPtr, 8).value = Number(sRow.credits)
        ws.getCell(rowPtr, 9).value = Number(sRow.total_periods)
        ws.getCell(rowPtr, 10).value = String(sRow.teachersText || '')

        for (let c = 1; c <= totalGridCols; c += 1) {
          const cell = ws.getCell(rowPtr, c)
          cell.font = { name: 'Sarabun', size: 10 }
          cell.border = THIN_BORDER
          if (c >= 6 && c <= 9) cell.alignment = { horizontal: 'center', vertical: 'middle' }
          if (c === 10) cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }
        }
        ws.getRow(rowPtr).height = 19
        rowPtr += 1
      }
    }

    // 1-row spacer between summary table and daily grid
    ws.getRow(rowPtr).height = 10
    rowPtr += 1

    // Timetable Grid Header Row
    const gridHeaderRow = rowPtr
    const headers = [
      'วัน / คาบ',
      ...morningPeriods.map((p) => `คาบ ${p}\n${getPeriodTime(p)}`),
      'พัก\n12-13',
      ...afternoonPeriods.map((p) => `คาบ ${p}\n${getPeriodTime(p)}`),
    ]
    headers.forEach((txt, idx) => {
      const cell = ws.getCell(gridHeaderRow, idx + 1)
      cell.value = txt
      cell.font = { name: 'Sarabun', size: 10, bold: true }
      cell.fill = idx === 5 ? LUNCH_FILL : HEADER_FILL
      cell.border = THIN_BORDER
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    })
    ws.getRow(gridHeaderRow).height = 30
    rowPtr += 1

    // Daily Rows
    const firstDayRow = rowPtr
    for (const day of ctx.days) {
      const dayEntries = entityEntries.filter((e) => e.day === day)
      const dayCell = ws.getCell(rowPtr, 1)
      dayCell.value = day
      dayCell.font = { name: 'Sarabun', size: 11, bold: true }
      dayCell.fill = HEADER_FILL
      dayCell.border = THIN_BORDER
      dayCell.alignment = { horizontal: 'center', vertical: 'middle' }

      // Initialize all day cells with thin border first
      for (let c = 2; c <= totalGridCols; c += 1) {
        const cell = ws.getCell(rowPtr, c)
        cell.border = THIN_BORDER
        cell.font = { name: 'Sarabun', size: 10 }
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      }

      let maxLinesInRow = 3

      const fillHalfDay = (periodList, colOffset) => {
        let i = 0
        while (i < periodList.length) {
          const p = periodList[i]
          const colNum = colOffset + i
          const starting = dayEntries.find((e) => e.start_period === p)

          if (starting) {
            const span = Math.min(starting.length, periodList.length - i)
            if (span > 1) {
              ws.mergeCells(rowPtr, colNum, rowPtr, colNum + span - 1)
            }
            const detailLine =
              scopeMode === 'teacher'
                ? `${starting.group_ids.join(', ')} [${starting.room_id}]`
                : scopeMode === 'room'
                  ? `${starting.teacher_name} (${starting.group_ids.join(', ')})`
                  : `${starting.teacher_name} [${starting.room_id}]`
            // Keep subject names in Excel lesson cells (CLAUDE-frontend.md)
            const text = `${starting.subject_id}\n${starting.subject_name}\n${detailLine}`
            const cell = ws.getCell(rowPtr, colNum)
            cell.value = text
            cell.font = { name: 'Sarabun', size: 10, bold: false }
            cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }

            // Re-apply outer borders across merged range
            for (let c = colNum; c < colNum + span; c += 1) {
              ws.getCell(rowPtr, c).border = THIN_BORDER
            }
            const estLines = Math.max(3, Math.ceil((starting.subject_name.length || 12) / (15 * span)) + 2)
            if (estLines > maxLinesInRow) maxLinesInRow = estLines
            i += span
            continue
          }

          const ts = ctx.slotMap.get(`${day}|${p}`)
          if (ts && !ts.isAvailable) {
            const cell = ws.getCell(rowPtr, colNum)
            cell.value = ts.note || 'งดสอน'
            cell.fill = BLOCKED_FILL
            cell.font = { name: 'Sarabun', size: 9, italic: true }
          }
          i += 1
        }
      }

      fillHalfDay(morningPeriods, 2)
      fillHalfDay(afternoonPeriods, 7)

      ws.getRow(rowPtr).height = Math.max(46, maxLinesInRow * 15)
      rowPtr += 1
    }

    // Merge vertical Lunch column (col 6) across all days
    const lastDayRow = firstDayRow + ctx.days.length - 1
    ws.mergeCells(firstDayRow, 6, lastDayRow, 6)
    const lunchCell = ws.getCell(firstDayRow, 6)
    lunchCell.value = 'พักกลางวัน\n12:00–13:00'
    lunchCell.font = { name: 'Sarabun', size: 10, bold: true }
    lunchCell.fill = LUNCH_FILL
    lunchCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
    for (let r = firstDayRow; r <= lastDayRow; r += 1) {
      ws.getCell(r, 6).border = THIN_BORDER
      ws.getCell(r, 6).fill = LUNCH_FILL
    }
  }

  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  triggerDownloadBlob(blob, filename)
}
