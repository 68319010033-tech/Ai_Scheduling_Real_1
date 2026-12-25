import { toPng } from 'html-to-image'
import { jsPDF } from 'jspdf'
import { buildSchedulingContext } from './diagnostics'
import {
  buildEntitySubjectSummary,
  enrichScheduleEntries,
  filterEntriesForEntity,
  getDisplayPeriods,
  getFallbackPeriodTime,
} from './timetableEdit'

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Render one formal black-and-white timetable HTML block for PDF/Print.
 * Follows CLAUDE-frontend.md line 95:
 * - Formal black-and-white grid + Subject summary table
 * - Keeps subject names in the PDF summary table
 * - Omits subject names from PDF lesson cells (shows subject_id, teacher/group, [room_id])
 *   so long Thai names never overflow or split rows!
 */
export function renderFormalSheetHtml({
  ctx,
  entityEntries,
  scopeMode,
  entityId,
  institutionName = '',
  termLabel = '',
  compact = false,
}) {
  const summaryRows = buildEntitySubjectSummary(entityEntries)
  const displayPeriods = getDisplayPeriods(ctx.periods)
  const morningPeriods = displayPeriods.filter((p) => p <= 4)
  const afternoonPeriods = displayPeriods.filter((p) => p >= 5)

  let entityTitle = entityId
  let entitySub = ''
  if (scopeMode === 'group') {
    const g = ctx.groupMap.get(entityId)
    entityTitle = g ? `ตารางเรียนกลุ่ม ${g.group_id} — ${g.group_name}` : entityId
    entitySub = g ? `แผนกวิชา ${g.department} • ระดับชั้น ${g.level} • นักศึกษา ${g.size} คน` : ''
  } else if (scopeMode === 'teacher') {
    const t = ctx.teacherMap.get(entityId)
    entityTitle = t ? `ตารางสอน ${t.teacher_name} (${t.teacher_id})` : entityId
    entitySub = t ? `แผนกวิชา ${t.department}` : ''
  } else if (scopeMode === 'room') {
    const r = ctx.roomMap.get(entityId)
    entityTitle = r ? `ตารางใช้ห้อง ${r.room_id} — ${r.room_name}` : entityId
    entitySub = r ? `ประเภท ${r.room_type} • ความจุ ${r.capacity} คน • ${r.building}` : ''
  }

  const getTime = (p) => {
    for (const d of ctx.days) {
      const ts = ctx.slotMap.get(`${d}|${p}`)
      if (ts?.time) return ts.time
    }
    return getFallbackPeriodTime(p)
  }

  const topHeader = [institutionName.trim(), termLabel.trim()].filter(Boolean).join(' • ')

  const renderHalfCells = (day, dayEntries, slice) => {
    let html = ''
    let i = 0
    while (i < slice.length) {
      const p = slice[i]
      const starting = dayEntries.find((e) => e.start_period === p)
      if (starting) {
        const span = Math.min(starting.length, slice.length - i)
        const line2 =
          scopeMode === 'teacher'
            ? `${starting.group_ids.join(', ')}`
            : scopeMode === 'room'
              ? `${starting.teacher_name}`
              : `${starting.teacher_name}`
        const line3 =
          scopeMode === 'room'
            ? `${starting.group_ids.join(', ')}`
            : `[${starting.room_id}]`

        // Omit subject_name in PDF lesson cells per CLAUDE-frontend.md!
        html += `<td colspan="${span}" style="border:1px solid #111;padding:${compact ? '2px 3px' : '4px 4px'};text-align:center;vertical-align:middle;line-height:1.25;background:#fff;color:#111;">
          <div style="font-weight:700;font-size:${compact ? '9.5px' : '11px'};">${escapeHtml(starting.subject_id)}</div>
          <div style="font-size:${compact ? '8.5px' : '10px'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(line2)}</div>
          <div style="font-size:${compact ? '8.5px' : '10px'};font-weight:600;">${escapeHtml(line3)}</div>
        </td>`
        i += span
        continue
      }

      const ts = ctx.slotMap.get(`${day}|${p}`)
      if (ts && !ts.isAvailable) {
        html += `<td style="border:1px solid #111;padding:2px;text-align:center;vertical-align:middle;background:#f1f5f9;color:#111;font-size:${compact ? '8px' : '9.5px'};">${escapeHtml(ts.note || 'งดสอน')}</td>`
      } else {
        html += `<td style="border:1px solid #111;padding:2px;background:#fff;"></td>`
      }
      i += 1
    }
    return html
  }

  const rowsHtml = ctx.days
    .map((day, dIdx) => {
      const dayEntries = entityEntries.filter((e) => e.day === day)
      const lunchTd =
        dIdx === 0
          ? `<td rowspan="${ctx.days.length}" style="border:1px solid #111;background:#f1f5f9;color:#111;text-align:center;vertical-align:middle;font-weight:700;font-size:${compact ? '8px' : '9.5px'};width:26px;writing-mode:vertical-rl;">พัก 12:00–13:00</td>`
          : ''
      return `<tr style="height:${compact ? '36px' : '48px'};">
        <th style="border:1px solid #111;background:#f8fafc;color:#111;font-weight:700;padding:2px 4px;font-size:${compact ? '9.5px' : '11px'};">${escapeHtml(day)}</th>
        ${renderHalfCells(day, dayEntries, morningPeriods)}
        ${lunchTd}
        ${renderHalfCells(day, dayEntries, afternoonPeriods)}
      </tr>`
    })
    .join('')

  const summaryHtml =
    summaryRows.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin-bottom:${compact ? '6px' : '10px'};font-size:${compact ? '8.5px' : '10px'};">
          <thead>
            <tr style="background:#f1f5f9;">
              <th style="border:1px solid #111;padding:2px 5px;width:90px;">รหัสวิชา</th>
              <th style="border:1px solid #111;padding:2px 5px;text-align:left;">ชื่อรายวิชา</th>
              <th style="border:1px solid #111;padding:2px 4px;width:54px;">ท-ป-น</th>
              <th style="border:1px solid #111;padding:2px 4px;width:44px;">คาบ</th>
              <th style="border:1px solid #111;padding:2px 5px;text-align:left;width:150px;">ผู้สอน</th>
            </tr>
          </thead>
          <tbody>
            ${summaryRows
              .map(
                (s) => `<tr>
                  <td style="border:1px solid #111;padding:1.5px 5px;text-align:center;font-weight:700;">${escapeHtml(s.subject_id)}</td>
                  <td style="border:1px solid #111;padding:1.5px 5px;">${escapeHtml(s.subject_name)}</td>
                  <td style="border:1px solid #111;padding:1.5px 4px;text-align:center;">${s.theory}-${s.practice}-${s.credits}</td>
                  <td style="border:1px solid #111;padding:1.5px 4px;text-align:center;font-weight:700;">${s.total_periods}</td>
                  <td style="border:1px solid #111;padding:1.5px 5px;">${escapeHtml(s.teachersText)}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>`
      : ''

  return `<div style="font-family:'Sarabun','Noto Sans Thai',sans-serif;color:#111;background:#fff;width:100%;">
    <div style="text-align:center;margin-bottom:${compact ? '4px' : '8px'};">
      ${topHeader ? `<div style="font-size:${compact ? '10px' : '12px'};font-weight:700;">${escapeHtml(topHeader)}</div>` : ''}
      <div style="font-size:${compact ? '11.5px' : '14px'};font-weight:700;">${escapeHtml(entityTitle)}</div>
      ${entitySub ? `<div style="font-size:${compact ? '8.5px' : '10.5px'};color:#333;">${escapeHtml(entitySub)}</div>` : ''}
    </div>
    ${summaryHtml}
    <table style="width:100%;table-layout:fixed;border-collapse:collapse;overflow:hidden;">
      <thead>
        <tr style="background:#f1f5f9;">
          <th style="border:1px solid #111;padding:2px;width:54px;font-size:${compact ? '8px' : '9.5px'};">วัน/คาบ</th>
          ${morningPeriods
            .map(
              (p) => `<th style="border:1px solid #111;padding:1.5px;font-size:${compact ? '7.5px' : '9px'};">คาบ ${p}<div style="font-weight:400;font-size:${compact ? '6.5px' : '8px'};">${escapeHtml(getTime(p))}</div></th>`,
            )
            .join('')}
          <th style="border:1px solid #111;padding:1.5px;width:22px;font-size:${compact ? '7px' : '8.5px'};">พัก</th>
          ${afternoonPeriods
            .map(
              (p) => `<th style="border:1px solid #111;padding:1.5px;font-size:${compact ? '7.5px' : '9px'};">คาบ ${p}<div style="font-weight:400;font-size:${compact ? '6.5px' : '8px'};">${escapeHtml(getTime(p))}</div></th>`,
            )
            .join('')}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>`
}

/**
 * Direct PDF Blob download (zero window.print() dependency!) using crisp white off-screen
 * .pdf-render-stage -> html-to-image -> jsPDF.
 * Supports:
 * - orientation: 'landscape' (1 timetable per A4 landscape page)
 * - orientation: 'portrait'  (2 timetables stacked cleanly per A4 portrait page)
 */
export async function exportTimetablePdfDirect({
  tables,
  entries,
  scopeMode = 'group',
  entityIds = [],
  orientation = 'landscape', // 'landscape' | 'portrait'
  institutionName = '',
  termLabel = '',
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

  // Off-screen crisp white stage isolated from Dark Mode
  const stage = document.createElement('div')
  stage.className = 'pdf-render-stage'
  stage.style.position = 'fixed'
  stage.style.left = '-99999px'
  stage.style.top = '0'
  stage.style.background = '#ffffff'
  stage.style.color = '#111111'
  stage.style.zIndex = '-1'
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
      pageEl.style.width = isPortrait ? '794px' : '1123px'
      pageEl.style.minHeight = isPortrait ? '1123px' : '794px'
      pageEl.style.padding = isPortrait ? '22px 24px' : '24px 28px'
      pageEl.style.overflow = 'hidden'
      pageEl.style.display = 'flex'
      pageEl.style.flexDirection = 'column'
      pageEl.style.justifyContent = chunk.length === 2 ? 'space-between' : 'flex-start'
      pageEl.style.gap = '22px'

      for (const entityId of chunk) {
        const entityEntries = filterEntriesForEntity(tables, enriched, scopeMode, entityId)
        const block = document.createElement('div')
        block.innerHTML = renderFormalSheetHtml({
          ctx,
          entityEntries,
          scopeMode,
          entityId,
          institutionName,
          termLabel,
          compact: isPortrait,
        })
        pageEl.appendChild(block)
      }

      stage.innerHTML = ''
      stage.appendChild(pageEl)
      await new Promise((r) => setTimeout(r, 40))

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
