import { toJpeg } from 'html-to-image'
import { jsPDF } from 'jspdf'
import { getGuideFaqs, getQuickTips, getWalkthroughSteps } from './guideContent'
import { lang, tr } from './preferences'
import { HARD_RULES, OUTPUT_CSV_COLUMNS, SOFT_RULES, TABLE_SCHEMAS } from './schema'

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildPageFrame({ pageNo, totalPages, subtitle, bodyHtml }) {
  const isTh = lang.value !== 'en'
  const headerBrand = isTh
    ? 'คู่มือการใช้งาน — ระบบจัดตารางสอนอัตโนมัติสำหรับอาชีวศึกษา (AI Scheduler)'
    : 'User Manual — Vocational AI Timetable Scheduler'
  const footerLeft = isTh
    ? 'เอกสารคู่มือการใช้งานฉบับสมบูรณ์ · อัปเดตล่าสุดพร้อมใช้งานจริง'
    : 'Complete Production User Guide · Ready for Print & Reference'
  const footerRight = isTh ? `หน้า ${pageNo} / ${totalPages}` : `Page ${pageNo} of ${totalPages}`

  return `<div style="font-family:'Sarabun','Noto Sans Thai',sans-serif;color:#111827;background:#ffffff;width:794px;height:1123px;box-sizing:border-box;padding:34px 38px 28px 38px;display:flex;flex-direction:column;justify-content:space-between;">
    <div style="flex:1;min-height:0;display:flex;flex-direction:column;">
      <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #047857;padding-bottom:8px;margin-bottom:14px;">
        <div style="font-size:11px;font-weight:700;color:#065f46;">${escapeHtml(headerBrand)}</div>
        <div style="font-size:10.5px;font-weight:600;color:#475569;">${escapeHtml(subtitle)}</div>
      </div>
      <div style="flex:1;min-height:0;">
        ${bodyHtml}
      </div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid #cbd5e1;padding-top:8px;margin-top:12px;font-size:10px;color:#64748b;">
      <span>${escapeHtml(footerLeft)}</span>
      <span style="font-weight:700;color:#065f46;">${escapeHtml(footerRight)}</span>
    </div>
  </div>`
}

function buildPage1Html(steps, tips) {
  const isTh = lang.value !== 'en'
  const dateLabel = new Date().toLocaleDateString(isTh ? 'th-TH' : 'en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  const stepsHtml = steps
    .map(
      (s) => `<div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;background:#f8fafc;break-inside:avoid;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;">
          <span style="display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;background:#047857;color:#ffffff;font-size:11px;font-weight:700;flex-shrink:0;">${escapeHtml(s.step)}</span>
          <span style="font-size:12.5px;font-weight:700;color:#064e3b;">${escapeHtml(s.title)}</span>
        </div>
        <p style="margin:0 0 5px 0;font-size:11px;line-height:1.45;color:#1e293b;">${escapeHtml(s.summary)}</p>
        <ul style="margin:0;padding-left:15px;font-size:10px;line-height:1.42;color:#475569;">
          ${s.highlights.map((h) => `<li style="margin-bottom:2px;">${escapeHtml(h)}</li>`).join('')}
        </ul>
      </div>`,
    )
    .join('')

  const tipsHtml = tips
    .map(
      (t) => `<div style="border-left:3px solid #059669;padding:6px 10px;background:#ecfdf5;border-radius:0 8px 8px 0;">
        <div style="font-size:11px;font-weight:700;color:#065f46;margin-bottom:2px;">${escapeHtml(t.title)}</div>
        <div style="font-size:10px;line-height:1.42;color:#334155;">${escapeHtml(t.detail)}</div>
      </div>`,
    )
    .join('')

  return `
    <div style="background:#064e3b;color:#ffffff;border-radius:12px;padding:18px 20px;margin-bottom:14px;">
      <div style="font-size:10px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;margin-bottom:4px;">
        ${escapeHtml(tr('คู่มือสำหรับครูผู้สอนและฝ่ายวิชาการ', 'GUIDE FOR TEACHERS & ACADEMIC COORDINATORS'))}
      </div>
      <div style="font-size:20px;font-weight:700;line-height:1.25;margin-bottom:6px;">
        ${escapeHtml(tr('คู่มือการใช้งานระบบจัดตารางสอนอัตโนมัติ (AI Scheduler)', 'AI Timetable Scheduler — Complete User Manual'))}
      </div>
      <div style="font-size:11.5px;line-height:1.45;color:#d1fae5;">
        ${escapeHtml(
          tr(
            'ครอบคลุมครบทุกขั้นตอนตั้งแต่การนำเข้าข้อมูล 9 ตาราง ตรวจสอบอัตโนมัติ จัดตารางด้วย Agentic AI ปรับแก้ตาราง ส่งออกเอกสารทางการ และการนำข้อมูลกลับมาใช้ซ้ำในภาคเรียนถัดไป',
            'Covers the full 6-step workflow: 9-table import, Safe Auto-Clean validation, Agentic AI generation, interactive timetable editing, official exports, and multi-semester data reuse.',
          ),
        )}
      </div>
      <div style="margin-top:8px;font-size:10px;color:#a7f3d0;">
        ${escapeHtml(tr(`วันที่จัดทำเอกสาร: ${dateLabel}`, `Generated on: ${dateLabel}`))}
      </div>
    </div>

    <div style="margin-bottom:14px;">
      <div style="font-size:13px;font-weight:700;color:#064e3b;margin-bottom:8px;">
        ${escapeHtml(tr('1. ภาพรวมขั้นตอนการทำงานทั้ง 6 ขั้นตอน', '1. Complete 6-Step Scheduling Workflow'))}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;">
        ${stepsHtml}
      </div>
    </div>

    <div>
      <div style="font-size:13px;font-weight:700;color:#064e3b;margin-bottom:7px;">
        ${escapeHtml(tr('2. เคล็ดลับการใช้งานและการบันทึกข้อมูล', '2. Navigation, Themes & Data Persistence Tips'))}
      </div>
      <div style="display:flex;flex-direction:column;gap:7px;">
        ${tipsHtml}
      </div>
    </div>
  `
}

function buildPage2Html() {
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
      <td style="border:1px solid #cbd5e1;padding:6px 7px;vertical-align:top;width:33%;font-size:10.5px;line-height:1.4;color:#334155;">
        ${escapeHtml(tr(s.descTh, s.descEn))}
      </td>
      <td style="border:1px solid #cbd5e1;padding:6px 7px;vertical-align:top;width:48%;font-size:9.8px;line-height:1.45;">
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
        ${escapeHtml(tr('3. โครงสร้างข้อมูลนำเข้ามาตรฐาน (9 ตาราง)', '3. Standard 9-Table Input Schemas'))}
      </div>
      <p style="margin:0 0 10px 0;font-size:10.8px;line-height:1.45;color:#475569;">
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
      <div style="font-size:12px;font-weight:700;color:#065f46;margin-bottom:4px;">
        ${escapeHtml(tr('รูปแบบไฟล์ผลลัพธ์มาตรฐาน (schedule_result.csv — 1 แถว = 1 ช่วงเรียน)', 'Standard Output CSV Format (schedule_result.csv — 1 Row = 1 Class Block)'))}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
        ${OUTPUT_CSV_COLUMNS.map(
          (col) =>
            `<span style="font-family:monospace;font-size:10.5px;font-weight:700;background:#ffffff;color:#064e3b;border:1px solid #6ee7b7;border-radius:6px;padding:2px 8px;">${escapeHtml(col)}</span>`,
        ).join('')}
      </div>
      <div style="font-size:10.5px;color:#334155;">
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

function buildPage3Html() {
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
        ${escapeHtml(tr('4. ข้อบังคับหลักที่ห้ามละเมิด (Hard Constraints: H1–H12)', '4. Mandatory Hard Constraints (H1–H12)'))}
      </div>
      <p style="margin:0 0 10px 0;font-size:10.8px;line-height:1.42;color:#475569;">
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
        ${escapeHtml(tr('5. เงื่อนไขคุณภาพตารางสอน (Soft Constraints: S1–S3)', '5. Schedule Quality Objectives (S1–S3)'))}
      </div>
      <p style="margin:0 0 9px 0;font-size:10.8px;line-height:1.42;color:#475569;">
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

function buildPage4Html(faqs) {
  const faqHtml = faqs
    .map(
      (item, idx) => `<div style="border:1px solid #cbd5e1;border-radius:9px;padding:10px 12px;background:#ffffff;">
        <div style="font-size:11.5px;font-weight:700;color:#064e3b;margin-bottom:4px;">Q${idx + 1}. ${escapeHtml(item.q)}</div>
        <div style="font-size:10.5px;line-height:1.48;color:#334155;">${escapeHtml(item.a)}</div>
      </div>`,
    )
    .join('')

  return `
    <div style="margin-bottom:16px;">
      <div style="font-size:13.5px;font-weight:700;color:#064e3b;margin-bottom:4px;">
        ${escapeHtml(tr('6. คำถามที่พบบ่อยและการแก้ปัญหาเบื้องต้น (FAQ)', '6. Troubleshooting & Frequently Asked Questions'))}
      </div>
      <p style="margin:0 0 10px 0;font-size:10.8px;line-height:1.42;color:#475569;">
        ${escapeHtml(
          tr(
            'สรุปปัญหาที่พบบ่อยในการเตรียมข้อมูล จัดตาราง ลากย้ายคาบ และการใช้งานข้ามภาคเรียนพร้อมวิธีแก้ไขทันที',
            'Quick solutions for common import, scheduling, drag-and-drop editing, and multi-semester reuse questions.',
          ),
        )}
      </p>
      <div style="display:flex;flex-direction:column;gap:9px;">
        ${faqHtml}
      </div>
    </div>

    <div style="border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;padding:12px 14px;">
      <div style="font-size:12px;font-weight:700;color:#064e3b;margin-bottom:5px;">
        ${escapeHtml(tr('เช็กลิสต์ก่อนส่งออกตารางสอนจริง (Pre-Export Checklist)', 'Pre-Export Readiness Checklist'))}
      </div>
      <ol style="margin:0;padding-left:18px;font-size:10.5px;line-height:1.55;color:#334155;">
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
 * Direct A4 Portrait PDF User Guide export (crisp Thai rendering via .pdf-render-stage + toPng + jsPDF).
 */
export async function exportGuidePdfDirect({ onProgress = () => {} } = {}) {
  const isTh = lang.value !== 'en'
  const steps = getWalkthroughSteps()
  const tips = getQuickTips()
  const faqs = getGuideFaqs()

  const pageSpecs = [
    {
      subtitle: tr('ภาพรวมขั้นตอนการทำงาน', 'Workflow Overview'),
      bodyHtml: buildPage1Html(steps, tips),
    },
    {
      subtitle: tr('โครงสร้างข้อมูล 9 ตาราง', '9-Table Data Schemas'),
      bodyHtml: buildPage2Html(),
    },
    {
      subtitle: tr('ข้อบังคับ H1–H12 & คุณภาพ S1–S3', 'Constraints H1–H12 & S1–S3'),
      bodyHtml: buildPage3Html(),
    },
    {
      subtitle: tr('คำถามที่พบบ่อย & เช็กลิสต์', 'FAQ & Readiness Checklist'),
      bodyHtml: buildPage4Html(faqs),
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
      await new Promise((r) => setTimeout(r, 60))

      const imgData = await toJpeg(pageEl, {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        quality: 0.92,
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
