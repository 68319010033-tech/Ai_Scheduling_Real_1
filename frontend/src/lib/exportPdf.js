import { toPng } from 'html-to-image'
import { jsPDF } from 'jspdf'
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

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Render one official Thai Vocational College (สอศ.) black-and-white timetable sheet:
 * - Top-left: College Logo + Institution Name + Document Title + Date Note + Term/Group/Advisor/Count metadata
 * - Top-right: 2-Column Side-by-Side Subject Summary Table (รหัสวิชา | ชื่อวิชา | ท | ป | น | ช + รวม totals)
 * - Bottom: Official 12-Period Grid (วัน/คาบ/เวลา, ก่อนคาบแรก, 1–4, 5 พัก 12:00-13:00, 6–12 13:00-20:00)
 * - Lesson cells display 3 crisp centered lines: subject_id, teacher/group, [room_id]
 */
export function renderFormalSheetHtml({
  ctx,
  entityEntries,
  scopeMode,
  entityId,
  institutionName = '',
  logoDataUrl = '',
  termLabel = '',
  dateRangeNote = '',
  advisorName = '',
  homeroomNote = 'โฮมรูม',
  compact = false,
}) {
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

  const docTitle =
    scopeMode === 'teacher'
      ? 'ตารางสอนครูผู้สอน'
      : scopeMode === 'room'
        ? 'ตารางการใช้ห้องเรียน / ห้องปฏิบัติการ'
        : 'ตารางเรียนนักเรียน นักศึกษา'

  const termInfo = parseTermAndYear(termLabel)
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

  // Split summary subjects cleanly into Left half + Right half (2-column สอศ. layout)
  const minRows = compact ? 6 : 9
  const leftRowCount = Math.max(minRows, Math.ceil((summaryRows.length + 1) / 2))
  const leftSubjects = summaryRows.slice(0, leftRowCount)
  const rightSubjects = summaryRows.slice(leftRowCount)

  const summaryTableRowsHtml = Array.from({ length: leftRowCount }, (_, idx) => {
    const left = leftSubjects[idx] || null
    const isLastRow = idx === leftRowCount - 1
    const right = !isLastRow ? rightSubjects[idx] || null : null
    const cellPad = compact ? '1px 3px' : '1.5px 4px'

    const leftCells = left
      ? `<td style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:600;white-space:nowrap;">${escapeHtml(left.subject_id)}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(left.subject_name)}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${left.theory}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${left.practice}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${left.credits}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${left.total_periods}</td>`
      : `<td style="border:1px solid #111;padding:${cellPad};">&nbsp;</td>
         <td style="border:1px solid #111;padding:${cellPad};"></td>
         <td style="border:1px solid #111;padding:${cellPad};"></td>
         <td style="border:1px solid #111;padding:${cellPad};"></td>
         <td style="border:1px solid #111;padding:${cellPad};"></td>
         <td style="border:1px solid #111;padding:${cellPad};"></td>`

    const rightCells = isLastRow
      ? `<td colspan="2" style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:700;background:#f8fafc;">รวม</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:700;background:#f8fafc;">${totals.theory}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:700;background:#f8fafc;">${totals.practice}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:700;background:#f8fafc;">${totals.credits}</td>
         <td style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:700;background:#f8fafc;">${totals.hours}</td>`
      : right
        ? `<td style="border:1px solid #111;padding:${cellPad};text-align:center;font-weight:600;white-space:nowrap;">${escapeHtml(right.subject_id)}</td>
           <td style="border:1px solid #111;padding:${cellPad};text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(right.subject_name)}</td>
           <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${right.theory}</td>
           <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${right.practice}</td>
           <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${right.credits}</td>
           <td style="border:1px solid #111;padding:${cellPad};text-align:center;">${right.total_periods}</td>`
        : `<td style="border:1px solid #111;padding:${cellPad};">&nbsp;</td>
           <td style="border:1px solid #111;padding:${cellPad};"></td>
           <td style="border:1px solid #111;padding:${cellPad};"></td>
           <td style="border:1px solid #111;padding:${cellPad};"></td>
           <td style="border:1px solid #111;padding:${cellPad};"></td>
           <td style="border:1px solid #111;padding:${cellPad};"></td>`

    return `<tr>${leftCells}${rightCells}</tr>`
  }).join('')

  // Render official 12-period cells (1..4 morning, 5 = พัก, 6..12 afternoon/evening mapped to data periods 5..11)
  const renderDayCells = (day, dayEntries) => {
    const morningSlots = OFFICIAL_SLOT_HEADERS.filter((s) => !s.isLunch && s.col <= 4)
    const afternoonSlots = OFFICIAL_SLOT_HEADERS.filter((s) => !s.isLunch && s.col >= 6)

    const renderSlice = (slice) => {
      let html = ''
      let i = 0
      while (i < slice.length) {
        const slot = slice[i]
        const p = slot.dataPeriod
        const starting = dayEntries.find((e) => Number(e.start_period) === p)
        if (starting) {
          const span = Math.min(Number(starting.length) || 1, slice.length - i)
          const line2 =
            scopeMode === 'teacher'
              ? `${starting.group_ids.join(', ')}`
              : `${starting.teacher_name}`
          const line3 =
            scopeMode === 'room'
              ? `[${starting.group_ids.join(', ')}]`
              : `[${starting.room_id}]`

          html += `<td colspan="${span}" style="border:1px solid #111;padding:${compact ? '2px 2px' : '3px 4px'};text-align:center;vertical-align:middle;line-height:1.35;background:#fff;color:#111;">
            <div style="font-weight:700;font-size:${compact ? '8.5px' : '10.5px'};">${escapeHtml(starting.subject_id)}</div>
            <div style="font-size:${compact ? '8px' : '10px'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(line2)}</div>
            <div style="font-size:${compact ? '8px' : '10px'};font-weight:600;">${escapeHtml(line3)}</div>
          </td>`
          i += span
          continue
        }

        const ts = ctx.slotMap.get(`${day}|${p}`)
        if (ts && !ts.isAvailable) {
          html += `<td style="border:1px solid #111;padding:2px;text-align:center;vertical-align:middle;background:#f8fafc;color:#111;font-size:${compact ? '7.5px' : '9px'};">${escapeHtml(ts.note || 'งดสอน')}</td>`
        } else {
          html += `<td style="border:1px solid #111;padding:2px;background:#fff;"></td>`
        }
        i += 1
      }
      return html
    }

    const lunchCell = `<td style="border:1px solid #111;padding:2px;text-align:center;vertical-align:middle;font-weight:700;font-size:${compact ? '8.5px' : '10.5px'};background:#fff;color:#111;">พัก</td>`
    return `${renderSlice(morningSlots)}${lunchCell}${renderSlice(afternoonSlots)}`
  }

  const rowsHtml = ctx.days
    .map((day) => {
      const dayEntries = entityEntries.filter((e) => e.day === day)
      const isTuesday = day === 'อังคาร' || day === 'วันอังคาร'
      const preText = isTuesday && homeroomNote.trim() ? escapeHtml(homeroomNote.trim()) : ''
      return `<tr style="height:${compact ? '42px' : '60px'};">
        <th style="border:1px solid #111;background:#fff;color:#111;font-weight:700;padding:2px 4px;font-size:${compact ? '8.5px' : '10.5px'};white-space:nowrap;">${escapeHtml(formatOfficialThaiDay(day))}</th>
        <td style="border:1px solid #111;background:#fff;color:#111;text-align:center;vertical-align:middle;padding:2px;font-size:${compact ? '7.5px' : '9.5px'};line-height:1.2;">${preText}</td>
        ${renderDayCells(day, dayEntries)}
      </tr>`
    })
    .join('')

  const logoHtml = logoDataUrl
    ? `<img src="${logoDataUrl}" alt="" style="width:${compact ? '42px' : '58px'};height:${compact ? '42px' : '58px'};object-fit:contain;flex-shrink:0;" />`
    : ''

  const metaFontSize = compact ? '8px' : '10px'
  const summaryFontSize = compact ? '7.5px' : '9.5px'

  return `<div style="font-family:'Sarabun','Noto Sans Thai',sans-serif;color:#111;background:#fff;width:100%;box-sizing:border-box;">
    <!-- Top Section: Official Left College Branding + Right 2-Column Subject Summary -->
    <div style="display:flex;align-items:stretch;gap:0;border:1px solid #111;border-bottom:none;width:100%;box-sizing:border-box;">
      <!-- Left Metadata & Logo Panel -->
      <div style="width:33%;box-sizing:border-box;padding:${compact ? '5px 6px' : '8px 10px'};display:flex;flex-direction:column;justify-content:space-between;border-right:1px solid #111;">
        <div style="display:flex;align-items:center;gap:${compact ? '6px' : '10px'};">
          ${logoHtml}
          <div style="flex:1;text-align:center;min-width:0;">
            ${institutionName.trim() ? `<div style="font-size:${compact ? '10.5px' : '13px'};font-weight:700;line-height:1.25;">${escapeHtml(institutionName.trim())}</div>` : ''}
            <div style="font-size:${compact ? '9.5px' : '12px'};font-weight:700;line-height:1.25;">${escapeHtml(docTitle)}</div>
            ${dateRangeNote.trim() ? `<div style="font-size:${compact ? '7.5px' : '9.5px'};line-height:1.25;margin-top:1px;">${escapeHtml(dateRangeNote.trim())}</div>` : ''}
          </div>
        </div>
        <div style="margin-top:${compact ? '4px' : '8px'};font-size:${metaFontSize};line-height:1.45;">
          ${
            termInfo.year
              ? `<div><strong>ภาคเรียน</strong>&nbsp;${escapeHtml(termInfo.term)}&nbsp;&nbsp;<strong>ปีการศึกษา</strong>&nbsp;${escapeHtml(termInfo.year)}</div>`
              : termInfo.raw
                ? `<div><strong>ภาคเรียน</strong>&nbsp;${escapeHtml(termInfo.raw)}</div>`
                : ''
          }
          <div><strong>${escapeHtml(primaryLabel)}</strong>&nbsp;${escapeHtml(primaryValue)}</div>
          ${advisorName.trim() ? `<div><strong>ครูที่ปรึกษา</strong>&nbsp;${escapeHtml(advisorName.trim())}</div>` : ''}
          ${countValue ? `<div><strong>${escapeHtml(countLabel)}</strong>&nbsp;${escapeHtml(countValue)}</div>` : ''}
        </div>
      </div>

      <!-- Right 2-Column Subject Summary Table -->
      <div style="width:67%;box-sizing:border-box;">
        <table style="width:100%;height:100%;table-layout:fixed;border-collapse:collapse;font-size:${summaryFontSize};">
          <colgroup>
            <col style="width:11%;" />
            <col style="width:27%;" />
            <col style="width:3%;" />
            <col style="width:3%;" />
            <col style="width:3%;" />
            <col style="width:3%;" />
            <col style="width:11%;" />
            <col style="width:27%;" />
            <col style="width:3%;" />
            <col style="width:3%;" />
            <col style="width:3%;" />
            <col style="width:3%;" />
          </colgroup>
          <thead>
            <tr style="background:#f8fafc;font-weight:700;">
              <th style="border:1px solid #111;border-top:none;border-left:none;padding:2px;">รหัสวิชา</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ชื่อวิชา</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ท</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ป</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">น</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ช</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">รหัสวิชา</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ชื่อวิชา</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ท</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">ป</th>
              <th style="border:1px solid #111;border-top:none;padding:2px;">น</th>
              <th style="border:1px solid #111;border-top:none;border-right:none;padding:2px;">ช</th>
            </tr>
          </thead>
          <tbody>
            ${summaryTableRowsHtml}
          </tbody>
        </table>
      </div>
    </div>

    <!-- Bottom Section: Official 12-Period Grid (Pre-P1 + P1..P4 + P5 Lunch + P6..P12) -->
    <table style="width:100%;table-layout:fixed;border-collapse:collapse;border-top:2px solid #111;">
      <colgroup>
        <col style="width:7.5%;" />
        <col style="width:4.5%;" />
        ${OFFICIAL_SLOT_HEADERS.map(() => '<col style="width:7.333%;" />').join('')}
      </colgroup>
      <thead>
        <tr style="background:#f8fafc;">
          <th rowspan="2" style="border:1px solid #111;padding:2px;font-size:${compact ? '7.5px' : '9.5px'};font-weight:700;">วัน/คาบ/เวลา</th>
          <th rowspan="2" style="border:1px solid #111;padding:1.5px;font-size:${compact ? '7px' : '8.5px'};font-weight:700;line-height:1.15;">ก่อน<br/>คาบ<br/>แรก</th>
          ${OFFICIAL_SLOT_HEADERS.map(
            (s) => `<th style="border:1px solid #111;padding:1.5px;font-size:${compact ? '8px' : '10px'};font-weight:700;">${s.col}</th>`,
          ).join('')}
        </tr>
        <tr style="background:#f8fafc;">
          ${OFFICIAL_SLOT_HEADERS.map(
            (s) => `<th style="border:1px solid #111;padding:1.5px;font-size:${compact ? '6.5px' : '8.5px'};font-weight:600;white-space:nowrap;">${s.time}</th>`,
          ).join('')}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>`
}

/**
 * Direct PDF Blob download (zero window.print() dependency!) using crisp white off-screen
 * .pdf-render-stage -> html-to-image -> jsPDF.
 */
export async function exportTimetablePdfDirect({
  tables,
  entries,
  scopeMode = 'group',
  entityIds = [],
  orientation = 'landscape', // 'landscape' | 'portrait'
  institutionName = '',
  logoDataUrl = '',
  termLabel = '',
  dateRangeNote = '',
  advisorName = '',
  homeroomNote = 'โฮมรูม',
  filename = 'vocational-timetables.pdf',
  onProgress = () => {},
}) {
  const ctx = buildSchedulingContext(tables)
  const enriched = enrichScheduleEntries(tables, entries)
  const isPortrait = orientation === 'portrait'
  const perPage = isPortrait ? 2 : 1

  const pages = []
  for (let i = 0; i < entityIds.length; i += perPage) {
    pages.push(entityIds.slice(i, i + perPage))
  }

  const pdf = new jsPDF({
    orientation: isPortrait ? 'portrait' : 'landscape',
    unit: 'mm',
    format: 'a4',
  })

  // Off-screen wrapper keeps DOM hidden; inner pageEl stays at static 0,0 for html-to-image
  const stage = document.createElement('div')
  stage.className = 'pdf-render-stage'
  stage.style.position = 'fixed'
  stage.style.left = '-99999px'
  stage.style.top = '0'
  stage.style.background = '#ffffff'
  stage.style.color = '#111111'
  stage.style.zIndex = '-1'
  stage.style.pointerEvents = 'none'
  document.body.appendChild(stage)

  try {
    for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
      onProgress({ current: pageIdx + 1, total: pages.length })
      const chunk = pages[pageIdx]

      const pageEl = document.createElement('div')
      pageEl.className = 'pdf-page'
      pageEl.style.background = '#ffffff'
      pageEl.style.color = '#111111'
      pageEl.style.boxSizing = 'border-box'
      pageEl.style.width = isPortrait ? '794px' : '1180px'
      pageEl.style.minHeight = isPortrait ? '1123px' : '820px'
      pageEl.style.padding = isPortrait ? '20px 22px' : '22px 26px'
      pageEl.style.overflow = 'hidden'
      pageEl.style.display = 'flex'
      pageEl.style.flexDirection = 'column'
      pageEl.style.justifyContent = chunk.length === 2 ? 'space-between' : 'flex-start'
      pageEl.style.gap = '20px'

      for (const entityId of chunk) {
        const entityEntries = filterEntriesForEntity(tables, enriched, scopeMode, entityId)
        const block = document.createElement('div')
        block.innerHTML = renderFormalSheetHtml({
          ctx,
          entityEntries,
          scopeMode,
          entityId,
          institutionName,
          logoDataUrl,
          termLabel,
          dateRangeNote,
          advisorName,
          homeroomNote,
          compact: isPortrait,
        })
        pageEl.appendChild(block)
      }

      stage.innerHTML = ''
      stage.appendChild(pageEl)
      await new Promise((r) => setTimeout(r, 60))

      const imgData = await toPng(pageEl, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        width: pageEl.offsetWidth,
        height: pageEl.offsetHeight,
        cacheBust: true,
      })

      if (pageIdx > 0) pdf.addPage('a4', isPortrait ? 'portrait' : 'landscape')
      const pageW = pdf.internal.pageSize.getWidth()
      const pageH = pdf.internal.pageSize.getHeight()
      const renderH = Math.min(pageH, (pageEl.offsetHeight / pageEl.offsetWidth) * pageW)
      pdf.addImage(imgData, 'PNG', 0, 0, pageW, renderH)
    }

    pdf.save(filename)
  } finally {
    stage.remove()
  }
}
