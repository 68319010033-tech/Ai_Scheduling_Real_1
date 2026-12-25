import ExcelJS from 'exceljs'
import { triggerDownloadBlob } from './csv'
import { buildSchedulingContext } from './diagnostics'
import {
  formatOfficialThaiDay,
  OFFICIAL_SLOT_HEADERS,
  parseTermAndYear,
} from './exportBranding'
import {
  buildEntitySubjectSummary,
  enrichScheduleEntries,
  filterEntriesForEntity,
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
  top: { style: 'thin', color: { argb: 'FF111111' } },
  left: { style: 'thin', color: { argb: 'FF111111' } },
  bottom: { style: 'thin', color: { argb: 'FF111111' } },
  right: { style: 'thin', color: { argb: 'FF111111' } },
}

const HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
}

const BLOCKED_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
}

function applyBoxBorder(ws, r1, c1, r2, c2, border = THIN_BORDER) {
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      ws.getCell(r, c).border = border
    }
  }
}

/**
 * Official Thai Vocational College (สอศ.) Multi-Sheet ExcelJS Exporter:
 * - 14 columns total:
 *   Col 1: วัน/คาบ/เวลา | Col 2: ก่อนคาบแรก | Cols 3..6: คาบ 1..4 | Col 7: คาบ 5 (พัก 12:00-13:00) | Cols 8..14: คาบ 6..12 (13:00-20:00)
 * - Top section (Rows 1..N):
 *   - Left (Cols 1..4): College Logo (embedded image) + College Name + Document Title + Term/Group/Advisor/Count metadata
 *   - Right (Cols 5..14): 2-column side-by-side subject summary (รหัสวิชา, ชื่อวิชา, ท, ป, น, ช × 2 + รวม totals)
 * - Bottom section:
 *   - Official 2-row header (1..12 + times) + 5 day rows (3 sub-rows per day or crisp multiline 3-line lesson cells)
 */
export async function exportTimetableExcel({
  tables,
  entries,
  scopeMode = 'group', // 'group' | 'teacher' | 'room'
  entityIds = [],
  institutionName = '',
  logoDataUrl = '',
  termLabel = '',
  dateRangeNote = '',
  advisorName = '',
  homeroomNote = 'โฮมรูม',
  filename = 'vocational-timetables.xlsx',
}) {
  const ctx = buildSchedulingContext(tables)
  const enriched = enrichScheduleEntries(tables, entries)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Vocational AI Scheduler'
  wb.created = new Date()

  // Register uploaded College Logo once in workbook if available
  let logoImageId = null
  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    const ext = logoDataUrl.includes('image/jpeg') || logoDataUrl.includes('image/jpg') ? 'jpeg' : 'png'
    try {
      logoImageId = wb.addImage({ base64: logoDataUrl, extension: ext })
    } catch {
      logoImageId = null
    }
  }

  const usedSheetNames = new Set()
  const docTitle =
    scopeMode === 'teacher'
      ? 'ตารางสอนครูผู้สอน'
      : scopeMode === 'room'
        ? 'ตารางการใช้ห้องเรียน / ห้องปฏิบัติการ'
        : 'ตารางเรียนนักเรียน นักศึกษา'

  const termInfo = parseTermAndYear(termLabel)

  for (const entityId of entityIds) {
    const entityEntries = filterEntriesForEntity(tables, enriched, scopeMode, entityId)
    const summaryRows = buildEntitySubjectSummary(entityEntries)
    const totals = summaryRows.reduce(
      (acc, r) => ({
        theory: acc.theory + (Number(r.theory) || 0),
        practice: acc.practice + (Number(r.practice) || 0),
        credits: acc.credits + (Number(r.credits) || 0),
        hours: acc.hours + (Number(r.total_periods) || 0),
      }),
      { theory: 0, practice: 0, credits: 0, hours: 0 },
    )

    let primaryLabel = 'กลุ่มเรียน'
    let primaryValue = entityId
    let countLabel = ''
    let countValue = ''
    if (scopeMode === 'group') {
      const g = ctx.groupMap.get(entityId)
      primaryLabel = 'กลุ่มเรียน'
      primaryValue = g ? `${g.group_name || g.group_id}${g.department ? ` (${g.department})` : ''}` : entityId
      countLabel = 'จำนวน นร.-นศ.'
      countValue = g?.size ? `${g.size} คน` : ''
    } else if (scopeMode === 'teacher') {
      const t = ctx.teacherMap.get(entityId)
      primaryLabel = 'ครูผู้สอน'
      primaryValue = t ? `${t.teacher_name} (${t.teacher_id})` : entityId
      countLabel = 'แผนกวิชา'
      countValue = t?.department || ''
    } else if (scopeMode === 'room') {
      const r = ctx.roomMap.get(entityId)
      primaryLabel = 'ห้องเรียน'
      primaryValue = r ? `${r.room_name || r.room_id} [${r.room_id}]` : entityId
      countLabel = 'ความจุ / อาคาร'
      countValue = r ? `${r.capacity || '-'} คน${r.building ? ` • ${r.building}` : ''}` : ''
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

    // 14 balanced columns matching the official สอศ. sheet:
    // Col 1 (Day), Col 2 (Pre-P1), Cols 3..14 (Periods 1..12 where Col 7 = Period 5 Lunch)
    ws.columns = [
      { width: 13 }, // 1: วัน/คาบ/เวลา
      { width: 8 },  // 2: ก่อนคาบแรก
      { width: 12 }, // 3: คาบ 1
      { width: 12 }, // 4: คาบ 2
      { width: 12 }, // 5: คาบ 3
      { width: 12 }, // 6: คาบ 4
      { width: 11 }, // 7: คาบ 5 (พัก)
      { width: 12 }, // 8: คาบ 6
      { width: 12 }, // 9: คาบ 7
      { width: 12 }, // 10: คาบ 8
      { width: 12 }, // 11: คาบ 9
      { width: 12 }, // 12: คาบ 10
      { width: 12 }, // 13: คาบ 11
      { width: 12 }, // 14: คาบ 12
    ]

    // Top Summary Block uses 10 rows minimum (Row 1 = Header, Rows 2..10 = 9 subject rows)
    const leftRowCount = Math.max(9, Math.ceil((summaryRows.length + 1) / 2))
    const topBlockEndRow = 1 + leftRowCount

    // --- Top-Left Branding & Metadata (Cols 1..4) ---
    if (logoImageId !== null) {
      ws.addImage(logoImageId, {
        tl: { col: 0.15, row: 0.2 },
        ext: { width: 62, height: 62 },
      })
    }

    ws.mergeCells(1, 2, 1, 4)
    const instCell = ws.getCell(1, 2)
    instCell.value = institutionName.trim() || docTitle
    instCell.font = { name: 'Sarabun', size: 13, bold: true }
    instCell.alignment = { horizontal: 'center', vertical: 'middle' }

    ws.mergeCells(2, 2, 2, 4)
    const titleCell = ws.getCell(2, 2)
    titleCell.value = institutionName.trim() ? docTitle : ''
    titleCell.font = { name: 'Sarabun', size: 11.5, bold: true }
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' }

    ws.mergeCells(3, 2, 3, 4)
    const dateCell = ws.getCell(3, 2)
    dateCell.value = dateRangeNote.trim()
    dateCell.font = { name: 'Sarabun', size: 9.5 }
    dateCell.alignment = { horizontal: 'center', vertical: 'middle' }

    const metaRows = [
      termInfo.year
        ? ['ภาคเรียน', `${termInfo.term}   ปีการศึกษา ${termInfo.year}`]
        : termInfo.raw
          ? ['ภาคเรียน', termInfo.raw]
          : null,
      [primaryLabel, primaryValue],
      advisorName.trim() ? ['ครูที่ปรึกษา', advisorName.trim()] : null,
      countValue ? [countLabel, countValue] : null,
    ].filter(Boolean)

    metaRows.forEach(([k, v], idx) => {
      const r = 5 + idx
      const kCell = ws.getCell(r, 1)
      kCell.value = k
      kCell.font = { name: 'Sarabun', size: 10, bold: true }
      kCell.alignment = { horizontal: 'left', vertical: 'middle' }

      ws.mergeCells(r, 2, r, 4)
      const vCell = ws.getCell(r, 2)
      vCell.value = String(v)
      vCell.font = { name: 'Sarabun', size: 10 }
      vCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }
    })

    // --- Top-Right 2-Column Subject Summary (Cols 5..9 Left Half | Cols 10..14 Right Half) ---
    // Each half uses 5 columns: Code (1), Name (2 merged), T/P/C/H compactly mapped:
    // Left half: Col 5 = รหัสวิชา, Col 6-7 = ชื่อวิชา, Col 8 = ท-ป-น, Col 9 = ช
    // Right half: Col 10 = รหัสวิชา, Col 11-12 = ชื่อวิชา, Col 13 = ท-ป-น, Col 14 = ช
    ws.getRow(1).height = 22
    const writeSummaryHeader = (startCol) => {
      ws.getCell(1, startCol).value = 'รหัสวิชา'
      ws.mergeCells(1, startCol + 1, 1, startCol + 2)
      ws.getCell(1, startCol + 1).value = 'ชื่อวิชา'
      ws.getCell(1, startCol + 3).value = 'ท-ป-น'
      ws.getCell(1, startCol + 4).value = 'ช'
      for (let c = startCol; c <= startCol + 4; c += 1) {
        const cell = ws.getCell(1, c)
        cell.font = { name: 'Sarabun', size: 10, bold: true }
        cell.fill = HEADER_FILL
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.border = THIN_BORDER
      }
    }
    writeSummaryHeader(5)
    writeSummaryHeader(10)

    const leftSubjects = summaryRows.slice(0, leftRowCount)
    const rightSubjects = summaryRows.slice(leftRowCount)

    for (let i = 0; i < leftRowCount; i += 1) {
      const r = 2 + i
      ws.getRow(r).height = 19
      const isLast = i === leftRowCount - 1
      const left = leftSubjects[i] || null
      const right = !isLast ? rightSubjects[i] || null : null

      // Left half
      ws.mergeCells(r, 6, r, 7)
      ws.getCell(r, 5).value = left ? String(left.subject_id) : ''
      ws.getCell(r, 5).alignment = { horizontal: 'center', vertical: 'middle' }
      ws.getCell(r, 5).font = { name: 'Sarabun', size: 9.5, bold: Boolean(left) }

      ws.getCell(r, 6).value = left ? String(left.subject_name) : ''
      ws.getCell(r, 6).alignment = { horizontal: 'left', vertical: 'middle' }
      ws.getCell(r, 6).font = { name: 'Sarabun', size: 9.5 }

      ws.getCell(r, 8).value = left ? `${left.theory}-${left.practice}-${left.credits}` : ''
      ws.getCell(r, 8).alignment = { horizontal: 'center', vertical: 'middle' }
      ws.getCell(r, 8).font = { name: 'Sarabun', size: 9.5 }

      ws.getCell(r, 9).value = left ? left.total_periods : ''
      ws.getCell(r, 9).alignment = { horizontal: 'center', vertical: 'middle' }
      ws.getCell(r, 9).font = { name: 'Sarabun', size: 9.5 }

      // Right half
      if (isLast) {
        ws.mergeCells(r, 10, r, 12)
        ws.getCell(r, 10).value = 'รวม'
        ws.getCell(r, 10).alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getCell(r, 10).font = { name: 'Sarabun', size: 10, bold: true }
        ws.getCell(r, 10).fill = HEADER_FILL

        ws.getCell(r, 13).value = `${totals.theory}-${totals.practice}-${totals.credits}`
        ws.getCell(r, 13).alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getCell(r, 13).font = { name: 'Sarabun', size: 10, bold: true }
        ws.getCell(r, 13).fill = HEADER_FILL

        ws.getCell(r, 14).value = totals.hours
        ws.getCell(r, 14).alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getCell(r, 14).font = { name: 'Sarabun', size: 10, bold: true }
        ws.getCell(r, 14).fill = HEADER_FILL
      } else {
        ws.mergeCells(r, 11, r, 12)
        ws.getCell(r, 10).value = right ? String(right.subject_id) : ''
        ws.getCell(r, 10).alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getCell(r, 10).font = { name: 'Sarabun', size: 9.5, bold: Boolean(right) }

        ws.getCell(r, 11).value = right ? String(right.subject_name) : ''
        ws.getCell(r, 11).alignment = { horizontal: 'left', vertical: 'middle' }
        ws.getCell(r, 11).font = { name: 'Sarabun', size: 9.5 }

        ws.getCell(r, 13).value = right ? `${right.theory}-${right.practice}-${right.credits}` : ''
        ws.getCell(r, 13).alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getCell(r, 13).font = { name: 'Sarabun', size: 9.5 }

        ws.getCell(r, 14).value = right ? right.total_periods : ''
        ws.getCell(r, 14).alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getCell(r, 14).font = { name: 'Sarabun', size: 9.5 }
      }

      applyBoxBorder(ws, r, 5, r, 14)
    }

    // --- Official 12-Period Grid Header (2 rows: period number + time) ---
    const hdrRow1 = topBlockEndRow + 1
    const hdrRow2 = topBlockEndRow + 2
    ws.getRow(hdrRow1).height = 20
    ws.getRow(hdrRow2).height = 19

    ws.mergeCells(hdrRow1, 1, hdrRow2, 1)
    ws.getCell(hdrRow1, 1).value = 'วัน/คาบ/เวลา'
    ws.mergeCells(hdrRow1, 2, hdrRow2, 2)
    ws.getCell(hdrRow1, 2).value = 'ก่อนคาบแรก'

    OFFICIAL_SLOT_HEADERS.forEach((slot, idx) => {
      const col = 3 + idx
      ws.getCell(hdrRow1, col).value = slot.col
      ws.getCell(hdrRow2, col).value = slot.time
    })

    for (let r = hdrRow1; r <= hdrRow2; r += 1) {
      for (let c = 1; c <= 14; c += 1) {
        const cell = ws.getCell(r, c)
        cell.font = { name: 'Sarabun', size: r === hdrRow1 ? 10 : 8.5, bold: true }
        cell.fill = HEADER_FILL
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        cell.border = THIN_BORDER
      }
    }

    // --- Daily Timetable Rows (Exact 3-line official lesson format) ---
    const morningSlots = OFFICIAL_SLOT_HEADERS.filter((s) => !s.isLunch && s.col <= 4)
    const afternoonSlots = OFFICIAL_SLOT_HEADERS.filter((s) => !s.isLunch && s.col >= 6)

    ctx.days.forEach((day, dIdx) => {
      const rowNum = hdrRow2 + 1 + dIdx
      ws.getRow(rowNum).height = 54
      const dayEntries = entityEntries.filter((e) => e.day === day)

      // Col 1: Day
      const dayCell = ws.getCell(rowNum, 1)
      dayCell.value = formatOfficialThaiDay(day)
      dayCell.font = { name: 'Sarabun', size: 10.5, bold: true }
      dayCell.alignment = { horizontal: 'center', vertical: 'middle' }
      dayCell.border = THIN_BORDER

      // Col 2: Pre-P1 (Homeroom on Tuesday)
      const preCell = ws.getCell(rowNum, 2)
      const isTuesday = day === 'อังคาร' || day === 'วันอังคาร'
      preCell.value = isTuesday && homeroomNote.trim() ? homeroomNote.trim() : ''
      preCell.font = { name: 'Sarabun', size: 9.5 }
      preCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      preCell.border = THIN_BORDER

      // Col 7 (Period 5): พัก
      const lunchCell = ws.getCell(rowNum, 7)
      lunchCell.value = 'พัก'
      lunchCell.font = { name: 'Sarabun', size: 10.5, bold: true }
      lunchCell.alignment = { horizontal: 'center', vertical: 'middle' }
      lunchCell.border = THIN_BORDER

      const fillSlice = (slice, startCol) => {
        let i = 0
        while (i < slice.length) {
          const slot = slice[i]
          const p = slot.dataPeriod
          const col = startCol + i
          const starting = dayEntries.find((e) => Number(e.start_period) === p)

          if (starting) {
            const span = Math.min(Number(starting.length) || 1, slice.length - i)
            const endCol = col + span - 1
            if (span > 1) ws.mergeCells(rowNum, col, rowNum, endCol)

            const line2 =
              scopeMode === 'teacher'
                ? `${starting.group_ids.join(', ')}`
                : `${starting.teacher_name}`
            const line3 =
              scopeMode === 'room'
                ? `[${starting.group_ids.join(', ')}]`
                : `[${starting.room_id}]`

            const cell = ws.getCell(rowNum, col)
            cell.value = `${starting.subject_id}\n${line2}\n${line3}`
            cell.font = { name: 'Sarabun', size: 10 }
            cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
            applyBoxBorder(ws, rowNum, col, rowNum, endCol)
            i += span
            continue
          }

          const ts = ctx.slotMap.get(`${day}|${p}`)
          const cell = ws.getCell(rowNum, col)
          if (ts && !ts.isAvailable) {
            cell.value = ts.note || 'งดสอน'
            cell.fill = BLOCKED_FILL
            cell.font = { name: 'Sarabun', size: 9 }
          } else {
            cell.value = ''
          }
          cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
          cell.border = THIN_BORDER
          i += 1
        }
      }

      fillSlice(morningSlots, 3)
      fillSlice(afternoonSlots, 8)
    })
  }

  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  triggerDownloadBlob(blob, filename)
}
