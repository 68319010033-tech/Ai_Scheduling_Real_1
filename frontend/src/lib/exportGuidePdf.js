import { toJpeg } from 'html-to-image'
import { jsPDF } from 'jspdf'
import {
  getGuideFaqs,
  getIllustratedStepGuides,
  getQuickTips,
  getWalkthroughSteps,
} from './guideContent'
import { lang, tr } from './preferences'
import { HARD_RULES, OUTPUT_CSV_COLUMNS, SOFT_RULES, TABLE_SCHEMAS } from './schema'

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Preload static PNG screenshots as inline Data URLs so html-to-image renders
 * every image reliably inside its offscreen SVG foreignObject without blanks.
 */
async function loadImageAsDataUrl(url) {
  try {
    const res = await fetch(url, { cache: 'force-cache' })
    if (!res.ok) return ''
    const blob = await res.blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '')
      reader.onerror = () => resolve('')
      reader.readAsDataURL(blob)
    })
  } catch {
    return ''
  }
}

function buildPageFrame({ pageNo, totalPages, subtitle, bodyHtml }) {
  const isTh = lang.value !== 'en'
  const headerBrand = isTh
    ? 'คู่มือการใช้งานฉบับภาพประกอบ — ระบบจัดตารางสอนอัตโนมัติ (AI Scheduler)'
    : 'Illustrated User Manual — Vocational AI Timetable Scheduler'
  const footerLeft = isTh
    ? 'คู่มือการใช้งานฉบับสมบูรณ์พร้อมภาพหน้าจอประกอบทุกขั้นตอน · พิมพ์หรือเปิดอ่านออฟไลน์ได้ทันที'
    : 'Complete Illustrated User Guide · Ready for Print & Offline Reference'
  const footerRight = isTh ? `หน้า ${pageNo} / ${totalPages}` : `Page ${pageNo} of ${totalPages}`

  return `<div style="font-family:'Sarabun','Noto Sans Thai',sans-serif;color:#111827;background:#ffffff;width:794px;height:1123px;box-sizing:border-box;padding:30px 34px 24px 34px;display:flex;flex-direction:column;justify-content:space-between;">
    <div style="flex:1;min-height:0;display:flex;flex-direction:column;">
      <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #047857;padding-bottom:7px;margin-bottom:12px;">
        <div style="font-size:10.8px;font-weight:700;color:#065f46;">${escapeHtml(headerBrand)}</div>
        <div style="font-size:10.2px;font-weight:600;color:#475569;">${escapeHtml(subtitle)}</div>
      </div>
      <div style="flex:1;min-height:0;">
        ${bodyHtml}
      </div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #cbd5e1;padding-top:7px;margin-top:10px;font-size:9.8px;color:#64748b;">
      <span>${escapeHtml(footerLeft)}</span>
      <span style="font-weight:700;color:#065f46;">${escapeHtml(footerRight)}</span>
    </div>
  </div>`
}

function buildPage1CoverHtml(steps, tips) {
  const isTh = lang.value !== 'en'
  const dateLabel = new Date().toLocaleDateString(isTh ? 'th-TH' : 'en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  const stepsHtml = steps
    .map(
      (s) => `<div style="border:1px solid #cbd5e1;border-radius:10px;padding:9px 11px;background:#f8fafc;">
        <div style="display:flex;align-items:center;gap:7px;margin-bottom:4px;">
          <span style="display:inline-flex;align-items:center;justify-content:center;width:21px;height:21px;border-radius:6px;background:#047857;color:#ffffff;font-size:11px;font-weight:700;flex-shrink:0;">${escapeHtml(s.step)}</span>
          <span style="font-size:12px;font-weight:700;color:#064e3b;">${escapeHtml(s.title)}</span>
        </div>
        <p style="margin:0 0 4px 0;font-size:10.5px;line-height:1.42;color:#1e293b;">${escapeHtml(s.summary)}</p>
        <ul style="margin:0;padding-left:14px;font-size:9.8px;line-height:1.38;color:#475569;">
          ${s.highlights.map((h) => `<li style="margin-bottom:1.5px;">${escapeHtml(h)}</li>`).join('')}
        </ul>
      </div>`,
    )
    .join('')

  const tipsHtml = tips
    .map(
      (t) => `<div style="border-left:3px solid #059669;padding:6px 10px;background:#ecfdf5;border-radius:0 8px 8px 0;">
        <div style="font-size:10.8px;font-weight:700;color:#065f46;margin-bottom:1.5px;">${escapeHtml(t.title)}</div>
        <div style="font-size:9.8px;line-height:1.4;color:#334155;">${escapeHtml(t.detail)}</div>
      </div>`,
    )
    .join('')

  return `
    <div style="background:#064e3b;color:#ffffff;border-radius:12px;padding:17px 20px;margin-bottom:12px;">
      <div style="font-size:10px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;margin-bottom:3px;">
        ${escapeHtml(tr('คู่มือสำหรับครูผู้สอนและฝ่ายวิชาการ (ฉบับภาพประกอบละเอียด)', 'ILLUSTRATED GUIDE FOR TEACHERS & ACADEMIC COORDINATORS'))}
      </div>
      <div style="font-size:19px;font-weight:700;line-height:1.25;margin-bottom:5px;">
        ${escapeHtml(tr('คู่มือการใช้งานระบบจัดตารางสอนอัตโนมัติ (AI Scheduler)', 'AI Timetable Scheduler — Illustrated Step-by-Step Manual'))}
      </div>
      <div style="font-size:11px;line-height:1.42;color:#d1fae5;">
        ${escapeHtml(
          tr(
            'อธิบายทุกขั้นตอนพร้อมภาพหน้าจอจริง ตำแหน่งปุ่มที่ต้องกด (① ② ③) และผลลัพธ์ที่แสดงบนหน้าจอ ตั้งแต่การนำเข้าข้อมูล 9 ตาราง ตรวจสอบ จัดตาราง ลากย้ายคาบ ส่งออกเอกสาร ไปจนถึงการใช้ข้อมูลซ้ำข้ามภาคเรียน',
            'Step-by-step instructions with real annotated screenshots (① ② ③), exact buttons to click, and expected outcomes from 9-table import to multi-semester reuse.',
          ),
        )}
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:9.8px;color:#a7f3d0;">
        <span>${escapeHtml(tr(`วันที่จัดทำเอกสาร: ${dateLabel}`, `Generated on: ${dateLabel}`))}</span>
        <span>${escapeHtml(tr('สารบัญ: หน้า 2–4 ภาพประกอบขั้นตอน 1–6 · หน้า 5 ตารางข้อมูล · หน้า 6 กฎ H1–H12 · หน้า 7 FAQ', 'Contents: P.2–4 Visual Steps 1–6 · P.5 Schemas · P.6 Rules · P.7 FAQ'))}</span>
      </div>
    </div>

    <div style="margin-bottom:12px;">
      <div style="font-size:12.5px;font-weight:700;color:#064e3b;margin-bottom:7px;">
        ${escapeHtml(tr('ภาพรวมขั้นตอนการทำงานทั้ง 6 ขั้นตอน', 'Complete 6-Step Workflow Overview'))}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        ${stepsHtml}
      </div>
    </div>

    <div>
      <div style="font-size:12.5px;font-weight:700;color:#064e3b;margin-bottom:6px;">
        ${escapeHtml(tr('เคล็ดลับการใช้งานแถบเมนู การบันทึกข้อมูล และธีมสี', 'Navigation, Cloud Sync & Theme Tips'))}
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${tipsHtml}
      </div>
    </div>
  `
}

/**
 * Renders ONE detailed visual step block (takes ~48% of an A4 page so 2 steps fit cleanly per page):
 * - Header bar with step number + route + goal
 * - Left: Crisp live screenshot with numbered crimson/emerald callout pins (1, 2, 3) overlaid directly on the buttons
 * - Right: Numbered click-by-click instructions + green "ผลลัพธ์ที่จะเห็น" (Expected Screen Result) box
 */
function buildVisualStepBlockHtml(guide, dataUrl) {
  const pinsHtml = guide.callouts
    .map(
      (c) => `<div style="position:absolute;left:${c.xPct}%;top:${c.yPct}%;transform:translate(-50%,-50%);width:22px;height:22px;border-radius:999px;background:#dc2626;color:#ffffff;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;line-height:1;">
        ${escapeHtml(c.num)}
      </div>`,
    )
    .join('')

  const calloutListHtml = guide.callouts
    .map(
      (c) => `<div style="display:flex;align-items:flex-start;gap:7px;margin-bottom:6px;">
        <span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:999px;background:#dc2626;color:#ffffff;font-size:10px;font-weight:800;flex-shrink:0;margin-top:1px;">${escapeHtml(c.num)}</span>
        <div style="min-width:0;flex:1;">
          <div style="font-size:10.5px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(c.label)}</div>
          <div style="font-size:9.5px;color:#475569;line-height:1.38;margin-top:1.5px;">${escapeHtml(c.detail)}</div>
        </div>
      </div>`,
    )
    .join('')

  const screenshotBoxHtml = dataUrl
    ? `<div style="position:relative;width:100%;aspect-ratio:16/9;border:1.5px solid #94a3b8;border-radius:8px;overflow:hidden;background:#f8fafc;box-shadow:0 3px 10px rgba(15,23,42,0.08);">
        <img src="${dataUrl}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;" />
        ${pinsHtml}
      </div>`
    : `<div style="width:100%;aspect-ratio:16/9;border:1px dashed #cbd5e1;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:10px;color:#64748b;background:#f8fafc;">${escapeHtml(guide.route)}</div>`

  return `<div style="border:1.5px solid #cbd5e1;border-radius:12px;padding:12px 14px;background:#ffffff;box-sizing:border-box;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;border-bottom:1px solid #e2e8f0;padding-bottom:6px;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:7px;background:#047857;color:#ffffff;font-size:12px;font-weight:800;flex-shrink:0;">${escapeHtml(guide.step)}</span>
        <div>
          <div style="font-size:12.5px;font-weight:700;color:#064e3b;line-height:1.2;">${escapeHtml(guide.title)}</div>
          <div style="font-size:9.8px;color:#475569;margin-top:1px;">${escapeHtml(guide.goal)}</div>
        </div>
      </div>
      <span style="font-family:monospace;font-size:9.5px;font-weight:700;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;border-radius:999px;padding:2px 8px;flex-shrink:0;">${escapeHtml(guide.route)}</span>
    </div>

    <div style="display:grid;grid-template-columns:1.18fr 1fr;gap:12px;align-items:start;">
      <div>
        ${screenshotBoxHtml}
        <div style="margin-top:7px;border-left:3px solid #059669;background:#ecfdf5;border-radius:0 7px 7px 0;padding:5px 8px;">
          <div style="font-size:9.6px;font-weight:700;color:#065f46;">${escapeHtml(tr('ผลลัพธ์ที่จะแสดงบนหน้าจอ:', 'What happens next:'))}</div>
          <div style="font-size:9.3px;line-height:1.38;color:#1e293b;margin-top:1px;">${escapeHtml(guide.outcome)}</div>
        </div>
      </div>

      <div>
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#047857;margin-bottom:5px;">
          ${escapeHtml(tr('ตำแหน่งปุ่มและวิธีใช้งานทีละจุด', 'Where to Click & Step-by-Step Guide'))}
        </div>
        ${calloutListHtml}
      </div>
    </div>
  </div>`
}

function buildVisualPairPageHtml(guideA, imgA, guideB, imgB) {
  return `<div style="display:flex;flex-direction:column;gap:14px;height:100%;justify-content:space-between;">
    ${buildVisualStepBlockHtml(guideA, imgA)}
    ${buildVisualStepBlockHtml(guideB, imgB)}
  </div>`
}

function buildSchemasPageHtml() {
  const rowsHtml = TABLE_SCHEMAS.map((s, idx) => {
    const reqCols = s.requiredColumns.join(', ')
    const optCols = s.columns.filter((c) => !s.requiredColumns.includes(c)).join(', ')
    return `<tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
      <td style="border:1px solid #cbd5e1;padding:6px 7px;vertical-align:top;width:19%;">
        <div style="font-weight:700;font-size:11px;color:#064e3b;">${escapeHtml(tr(s.labelTh, s.labelEn))}</div>
        <div style="font-family:monospace;font-size:9.5px;color:#047857;margin-top:1px;">${escapeHtml(s.key)}.csv</div>
        <div style="margin-top:3px;">
          <span style="display:inline-block;padding:1px 6px;border-radius:999px;font-size:9px;font-weight:700;background:${s.allowEmpty ? '#e2e8f0' : '#d1fae5'};color:${s.allowEmpty ? '#475569' : '#065f46'};">
            ${escapeHtml(s.allowEmpty ? tr('ว่างได้', 'Optional rows') : tr('จำเป็น', 'Required'))}
          </span>
        </div>
      </td>
      <td style="border:1px solid #cbd5e1;padding:6px 7px;vertical-align:top;width:33%;font-size:10.3px;line-height:1.4;color:#334155;">
        ${escapeHtml(tr(s.descTh, s.descEn))}
      </td>
      <td style="border:1px solid #cbd5e1;padding:6px 7px;vertical-align:top;width:48%;font-size:9.7px;line-height:1.45;">
        <div style="margin-bottom:3px;">
          <strong style="color:#065f46;">${escapeHtml(tr('คอลัมน์จำเป็น:', 'Required:'))}</strong>
          <span style="font-family:monospace;color:#0f172a;"> ${escapeHtml(reqCols)}</span>
        </div>
        ${
          optCols
            ? `<div><strong style="color:#64748b;">${escapeHtml(tr('เพิ่มเติม:', 'Optional:'))}</strong><span style="font-family:monospace;color:#475569;"> ${escapeHtml(optCols)}</span></div>`
            : ''
        }
      </td>
    </tr>`
  }).join('')

  return `
    <div style="margin-bottom:14px;">
      <div style="font-size:13.5px;font-weight:700;color:#064e3b;margin-bottom:4px;">
        ${escapeHtml(tr('โครงสร้างข้อมูลนำเข้ามาตรฐาน (9 ตาราง)', 'Standard 9-Table Input Schemas'))}
      </div>
      <p style="margin:0 0 10px 0;font-size:10.6px;line-height:1.45;color:#475569;">
        ${escapeHtml(
          tr(
            'สามารถเตรียมข้อมูลรวมเป็นไฟล์ Excel (.xlsx) 1 ไฟล์ที่มี 9 ชีต หรือแยกเป็นไฟล์ .csv 9 ไฟล์ (หรือรวมเป็นไฟล์ .zip) ระบบตรวจจับชื่อคอลัมน์ให้อัตโนมัติ',
            'Prepare either a single 9-sheet Excel (.xlsx) workbook, 9 separate .csv files, or a .zip archive. Column headers are matched automatically.',
          ),
        )}
      </p>

      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:#064e3b;color:#ffffff;">
            <th style="border:1px solid #064e3b;padding:6px 7px;text-align:left;font-size:10.5px;">${escapeHtml(tr('ตาราง / ชื่อไฟล์', 'Table / File'))}</th>
            <th style="border:1px solid #064e3b;padding:6px 7px;text-align:left;font-size:10.5px;">${escapeHtml(tr('คำอธิบาย', 'Description'))}</th>
            <th style="border:1px solid #064e3b;padding:6px 7px;text-align:left;font-size:10.5px;">${escapeHtml(tr('คอลัมน์ที่รองรับ', 'Supported Columns'))}</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>

    <div style="border:1px solid #a7f3d0;background:#ecfdf5;border-radius:10px;padding:11px 14px;">
      <div style="font-size:11.8px;font-weight:700;color:#065f46;margin-bottom:4px;">
        ${escapeHtml(tr('รูปแบบไฟล์ผลลัพธ์มาตรฐาน (schedule_result.csv — 1 แถว = 1 ช่วงเรียน)', 'Standard Output CSV Format (schedule_result.csv — 1 Row = 1 Class Block)'))}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
        ${OUTPUT_CSV_COLUMNS.map(
          (col) =>
            `<span style="font-family:monospace;font-size:10.3px;font-weight:700;background:#ffffff;color:#064e3b;border:1px solid #6ee7b7;border-radius:6px;padding:2px 8px;">${escapeHtml(col)}</span>`,
        ).join('')}
      </div>
      <div style="font-size:10.3px;color:#334155;">
        ${escapeHtml(
          tr(
            'ทุกไฟล์ CSV ที่ส่งออกใส่รหัส UTF-8 BOM อัตโนมัติ เพื่อเปิดภาษาไทยใน Microsoft Excel ได้ทันทีโดยตัวอักษรไม่เพี้ยน',
            'Every exported CSV includes UTF-8 BOM encoding so Thai day names and titles open cleanly in Microsoft Excel.',
          ),
        )}
      </div>
    </div>
  `
}

function buildRulesPageHtml() {
  const hardHtml = HARD_RULES.map(
    (r) => `<div style="border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;background:#f8fafc;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;">
        <span style="display:inline-block;background:#047857;color:#ffffff;font-size:10px;font-weight:700;border-radius:5px;padding:1px 6px;">${escapeHtml(r.id)}</span>
        <span style="font-size:11px;font-weight:700;color:#0f172a;">${escapeHtml(tr(r.titleTh, r.titleEn))}</span>
      </div>
      <div style="font-size:10px;line-height:1.4;color:#475569;">${escapeHtml(tr(r.descTh, r.descEn))}</div>
    </div>`,
  ).join('')

  const softHtml = SOFT_RULES.map(
    (r) => `<div style="border:1px solid #a7f3d0;border-radius:8px;padding:9px 11px;background:#ecfdf5;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;">
        <span style="display:inline-block;background:#059669;color:#ffffff;font-size:10px;font-weight:700;border-radius:5px;padding:1px 6px;">${escapeHtml(r.id)}</span>
        <span style="font-size:11.5px;font-weight:700;color:#065f46;">${escapeHtml(tr(r.titleTh, r.titleEn))}</span>
      </div>
      <div style="font-size:10.5px;line-height:1.42;color:#334155;">${escapeHtml(tr(r.descTh, r.descEn))}</div>
    </div>`,
  ).join('')

  return `
    <div style="margin-bottom:16px;">
      <div style="font-size:13.5px;font-weight:700;color:#064e3b;margin-bottom:4px;">
        ${escapeHtml(tr('ข้อบังคับหลักที่ห้ามละเมิด (Hard Constraints: H1–H12)', 'Mandatory Hard Constraints (H1–H12)'))}
      </div>
      <p style="margin:0 0 10px 0;font-size:10.6px;line-height:1.42;color:#475569;">
        ${escapeHtml(
          tr(
            'ระบบจัดตารางสอนและหน้าลากย้ายคาบจะตรวจสอบเงื่อนไขทั้ง 12 ข้อนี้ตลอดเวลา เพื่อให้ตารางสอนใช้งานได้จริงโดยไม่มีครู ห้องเรียน หรือนักศึกษาชนกัน',
            'Both the AI solver and interactive drag-and-drop editor enforce all 12 hard constraints continuously.',
          ),
        )}
      </p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        ${hardHtml}
      </div>
    </div>

    <div>
      <div style="font-size:13.5px;font-weight:700;color:#064e3b;margin-bottom:4px;">
        ${escapeHtml(tr('เงื่อนไขคุณภาพตารางสอน (Soft Constraints: S1–S3)', 'Schedule Quality Objectives (S1–S3)'))}
      </div>
      <p style="margin:0 0 9px 0;font-size:10.6px;line-height:1.42;color:#475569;">
        ${escapeHtml(
          tr(
            'ผู้ใช้สามารถเปิด-ปิดและปรับน้ำหนักความสำคัญของ S1–S3 ได้ในหัวข้อ "ตั้งค่าเพิ่มเติม" ของหน้าจัดตารางสอนอัตโนมัติ',
            'You can toggle and tune S1–S3 priority weights under Additional Settings on the Generate Schedule page.',
          ),
        )}
      </p>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${softHtml}
      </div>
    </div>
  `
}

function buildFaqChecklistPageHtml(faqs) {
  const faqHtml = faqs
    .map(
      (item, idx) => `<div style="border:1px solid #cbd5e1;border-radius:9px;padding:10px 12px;background:#ffffff;">
        <div style="font-size:11.3px;font-weight:700;color:#064e3b;margin-bottom:3px;">Q${idx + 1}. ${escapeHtml(item.q)}</div>
        <div style="font-size:10.3px;line-height:1.46;color:#334155;">${escapeHtml(item.a)}</div>
      </div>`,
    )
    .join('')

  return `
    <div style="margin-bottom:15px;">
      <div style="font-size:13.5px;font-weight:700;color:#064e3b;margin-bottom:4px;">
        ${escapeHtml(tr('คำถามที่พบบ่อยและการแก้ปัญหาเบื้องต้น (FAQ)', 'Troubleshooting & Frequently Asked Questions'))}
      </div>
      <p style="margin:0 0 10px 0;font-size:10.6px;line-height:1.42;color:#475569;">
        ${escapeHtml(
          tr(
            'สรุปปัญหาที่พบบ่อยในการเตรียมข้อมูล จัดตาราง ลากย้ายคาบ และการใช้งานข้ามภาคเรียนพร้อมวิธีแก้ไขทันที',
            'Quick solutions for common import, scheduling, drag-and-drop editing, and multi-semester reuse questions.',
          ),
        )}
      </p>
      <div style="display:flex;flex-direction:column;gap:8.5px;">
        ${faqHtml}
      </div>
    </div>

    <div style="border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;padding:12px 14px;">
      <div style="font-size:12px;font-weight:700;color:#064e3b;margin-bottom:5px;">
        ${escapeHtml(tr('เช็กลิสต์ 5 ข้อก่อนส่งออกตารางสอนจริง (Pre-Export Checklist)', '5-Point Pre-Export Readiness Checklist'))}
      </div>
      <ol style="margin:0;padding-left:18px;font-size:10.3px;line-height:1.52;color:#334155;">
        <li>${escapeHtml(tr('นำเข้าครบทั้ง 9 ตาราง และหน้าตรวจสอบข้อมูลขึ้นสถานะผ่านครบ 0 ข้อผิดพลาด', 'All 9 tables imported and Validation reports 0 blocking errors.'))}</li>
        <li>${escapeHtml(tr('จัดตารางสอนได้สถานะ OPTIMAL หรือ FEASIBLE และ Hard ชน 0 ข้อ', 'Schedule generated with OPTIMAL or FEASIBLE status and 0 hard conflicts.'))}</li>
        <li>${escapeHtml(tr('ตรวจมุมมองกลุ่มเรียน ครู ห้องเรียน และนักศึกษาข้ามกลุ่ม (H4) ในหน้าดูและแก้ตารางเรียบร้อยแล้ว', 'Reviewed Group, Teacher, Room, and Student (H4) views in Timetable.'))}</li>
        <li>${escapeHtml(tr('อัปโหลดโลโก้ กรอกชื่อสถานศึกษา และภาคเรียนในหน้าส่งออกเอกสาร ก่อนดาวน์โหลด Excel / PDF ทางการ', 'Uploaded institution logo and filled college name & semester on Export before downloading PDF/Excel.'))}</li>
        <li>${escapeHtml(tr('บันทึกชุดข้อมูลและผลตารางสอนลงคลังไว้ใช้งานต่อในภาคเรียนถัดไป', 'Saved dataset and timetable to the Data Library for future reuse.'))}</li>
      </ol>
    </div>
  `
}

/**
 * Direct 7-Page A4 Portrait Illustrated PDF User Guide export:
 * Preloads all 6 real app screenshots as inline Data URLs, overlays numbered callout pins (1, 2, 3),
 * and renders crisp 2x compressed JPEG pages into a lightweight printable PDF.
 */
export async function exportGuidePdfDirect({ onProgress = () => {} } = {}) {
  const isTh = lang.value !== 'en'
  const steps = getWalkthroughSteps()
  const visualGuides = getIllustratedStepGuides()
  const tips = getQuickTips()
  const faqs = getGuideFaqs()

  // Preload all 6 real screenshots as Data URLs in parallel so SVG foreignObject never drops an image
  const imgDataUrls = await Promise.all(visualGuides.map((g) => loadImageAsDataUrl(g.imagePath)))

  const pageSpecs = [
    {
      subtitle: tr('ภาพรวมระบบและเคล็ดลับการใช้งาน', 'System Overview & Tips'),
      bodyHtml: buildPage1CoverHtml(steps, tips),
    },
    {
      subtitle: tr('ภาพประกอบ: ขั้นที่ 1 นำเข้าข้อมูล & ขั้นที่ 2 ตรวจสอบข้อมูล', 'Visual Guide: Steps 1 & 2'),
      bodyHtml: buildVisualPairPageHtml(visualGuides[0], imgDataUrls[0], visualGuides[1], imgDataUrls[1]),
    },
    {
      subtitle: tr('ภาพประกอบ: ขั้นที่ 3 จัดตาราง AI & ขั้นที่ 4 ดูและแก้ตาราง', 'Visual Guide: Steps 3 & 4'),
      bodyHtml: buildVisualPairPageHtml(visualGuides[2], imgDataUrls[2], visualGuides[3], imgDataUrls[3]),
    },
    {
      subtitle: tr('ภาพประกอบ: ขั้นที่ 5 ส่งออกเอกสาร & ขั้นที่ 6 สรุปและจัดการข้อมูล', 'Visual Guide: Steps 5 & 6'),
      bodyHtml: buildVisualPairPageHtml(visualGuides[4], imgDataUrls[4], visualGuides[5], imgDataUrls[5]),
    },
    {
      subtitle: tr('โครงสร้างข้อมูล 9 ตาราง & CSV ผลลัพธ์', '9-Table Data Schemas & Output CSV'),
      bodyHtml: buildSchemasPageHtml(),
    },
    {
      subtitle: tr('ข้อบังคับ H1–H12 & คุณภาพ S1–S3', 'Constraints H1–H12 & S1–S3'),
      bodyHtml: buildRulesPageHtml(),
    },
    {
      subtitle: tr('คำถามที่พบบ่อย & เช็กลิสต์ก่อนส่งออก', 'FAQ & Pre-Export Checklist'),
      bodyHtml: buildFaqChecklistPageHtml(faqs),
    },
  ]

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  })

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
    const totalPages = pageSpecs.length
    for (let i = 0; i < totalPages; i += 1) {
      onProgress({ current: i + 1, total: totalPages })
      const spec = pageSpecs[i]

      const pageEl = document.createElement('div')
      pageEl.className = 'pdf-page'
      pageEl.style.width = '794px'
      pageEl.style.height = '1123px'
      pageEl.style.background = '#ffffff'
      pageEl.style.color = '#111111'
      pageEl.style.overflow = 'hidden'
      pageEl.innerHTML = buildPageFrame({
        pageNo: i + 1,
        totalPages,
        subtitle: spec.subtitle,
        bodyHtml: spec.bodyHtml,
      })

      stage.innerHTML = ''
      stage.appendChild(pageEl)
      await new Promise((r) => setTimeout(r, 80))

      const imgData = await toJpeg(pageEl, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        quality: 0.9,
        width: 794,
        height: 1123,
        cacheBust: true,
      })

      if (i > 0) pdf.addPage('a4', 'portrait')
      const pageW = pdf.internal.pageSize.getWidth()
      const pageH = pdf.internal.pageSize.getHeight()
      pdf.addImage(imgData, 'JPEG', 0, 0, pageW, pageH, undefined, 'FAST')
    }

    const filename = isTh
      ? 'คู่มือการใช้งาน-ระบบจัดตารางสอน-AI.pdf'
      : 'AI-Timetable-Scheduler-User-Guide.pdf'
    pdf.save(filename)
    return { filename, totalPages }
  } finally {
    stage.remove()
  }
}
