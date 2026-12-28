import { tr } from './preferences'

export function getWalkthroughSteps() {
  return [
    {
      step: '1',
      to: '/upload',
      title: tr('นำเข้าข้อมูล (Upload)', '1. Import Data'),
      summary: tr(
        'อัปโหลดไฟล์ Excel (.xlsx/.xls 9 ชีต), ZIP หรือ CSV หลายไฟล์ ระบบจับคู่ตารางให้อัตโนมัติ',
        'Upload a 9-sheet Excel (.xlsx/.xls), ZIP, or multiple CSV files; tables match automatically.',
      ),
      highlights: [
        tr('แสดงข้อผิดพลาดรายไฟล์ในกรอบอัปโหลดทันทีโดยไม่ลบข้อมูลที่นำเข้าสำเร็จแล้ว', 'Inline per-file error recovery without discarding already imported tables'),
        tr('มีคลังชุดข้อมูลที่บันทึกไว้ ชุดข้อมูลตัวอย่าง และปุ่มสำรอง/กู้คืนไฟล์ JSON', 'Includes Saved Datasets Library, built-in samples, and JSON backup/restore'),
      ],
    },
    {
      step: '2',
      to: '/validate',
      title: tr('ตรวจสอบและทำความสะอาด (Validate)', '2. Validate & Auto-Clean'),
      summary: tr(
        'ตรวจสอบความครบถ้วน ข้อมูลซ้ำ ค่าอ้างอิงข้ามตาราง และแก้รูปแบบอัตโนมัติอย่างปลอดภัย',
        'Audit duplicates, broken foreign keys, room capacities, and apply selective Safe Auto-Clean.',
      ),
      highlights: [
        tr('แยกชัดเจนระหว่างรายการที่แก้อัตโนมัติได้กับรายการที่ต้องตรวจสอบเอง', 'Separates safe automatic fixes from items needing manual review'),
        tr('เลือกติ๊กแก้เฉพาะรายการที่ต้องการ พร้อมปุ่มย้อนกลับ (Undo) ทุกขั้นตอน', 'Selection-driven bulk fix with full Undo support'),
      ],
    },
    {
      step: '3',
      to: '/generate',
      title: tr('จัดตารางสอนอัตโนมัติ (Generate)', '3. Auto-Generate Schedule'),
      summary: tr(
        'ใช้ Agentic AI + OR-Tools CP-SAT จัดวางคาบเรียนครบทุกเงื่อนไข H1–H12 และคุณภาพ S1–S3',
        'Uses Agentic AI + OR-Tools CP-SAT to satisfy all H1–H12 hard rules and S1–S3 quality weights.',
      ),
      highlights: [
        tr('แสดงสถานะ OPTIMAL / FEASIBLE / PARTIAL และค่า Seed เพื่อทำซ้ำผลลัพธ์เดิมได้', 'Displays OPTIMAL / FEASIBLE / PARTIAL status and reproducible Seed'),
        tr('แจ้งเตือนข้อขัดแย้งล่วงหน้า ทรัพยากรตึงตัว และตั้งเงื่อนไขกำหนดเอง (ปักหมุด/ล็อกเวลา) ได้', 'Proactive conflict & capacity diagnostics plus custom pin/block constraints'),
      ],
    },
    {
      step: '4',
      to: '/timetable',
      title: tr('ดูและปรับแก้ตาราง (Timetable)', '4. View & Edit Timetable'),
      summary: tr(
        'ดูตาราง 4 มุมมอง (กลุ่มเรียน ครู ห้องเรียน นักศึกษา H4) สลับโหมดสี/ขาวดำทางการ และลากย้ายคาบได้',
        'Inspect Group, Teacher, Room, and Student (H4) views in Colorful or Formal B&W modes with drag-and-drop editing.',
      ),
      highlights: [
        tr('กดค้างและลากคาบไปวางในช่องสีเขียวที่ว่าง (ช่องสีแดงแสดงเหตุผลที่วางไม่ได้ทันที)', 'Drag blocks onto green valid slots; red slots explain exact conflict reasons'),
        tr('คลิกคาบเพื่อเปลี่ยนห้อง แยกคาบ รวมคาบ กดย้อนกลับ (Undo) หรือโหลดภาพ PNG', 'Click any class to change room, split/merge blocks, undo, or export crisp PNG'),
      ],
    },
    {
      step: '5',
      to: '/export',
      title: tr('ส่งออกเอกสารทางการ (Export)', '5. Export Official Documents'),
      summary: tr(
        'ใส่โลโก้และชื่อวิทยาลัย แล้วส่งออก CSV, Excel แยกชีต, PDF ขาวดำทางการ และรายงานตรวจสอบ',
        'Add your college logo and title, then export CSV, multi-sheet Excel, official B&W PDF, and audit reports.',
      ),
      highlights: [
        tr('ไฟล์ CSV 6 คอลัมน์ (UTF-8 BOM) เปิดภาษาไทยใน Excel ได้ทันทีไม่เพี้ยน', '6-column competition CSV (UTF-8 BOM) opens cleanly in Microsoft Excel'),
        tr('ส่งออก PDF A4 แนวนอน (1 ตาราง/หน้า) หรือแนวตั้ง (2 ตาราง/หน้า) พร้อมตารางสรุป ท-ป-น-ช', 'Direct A4 Landscape/Portrait formal PDF export with credit summary tables'),
      ],
    },
    {
      step: '6',
      to: '/summary',
      title: tr('สรุปและจัดการข้อมูล (Summary)', '6. Summary & Data Center'),
      summary: tr(
        'อัปโหลดครั้งเดียว แก้ไขรายแถวและใช้ซ้ำข้ามภาคเรียนได้โดยไม่ต้องอัปโหลด Excel ใหม่ทุกรอบ',
        'Upload once, edit individual records anytime, and reuse master data across semesters.',
      ),
      highlights: [
        tr('4 แท็บครบจบ: ภาพรวม, ข้อมูลทั้งหมด (ค้นหาข้าม 9 ตาราง + ดูข้อมูลที่เกี่ยวข้อง), ประวัติ/กู้คืนเวอร์ชัน, คลังข้อมูล', '4 tabs: Overview, All Data (global search & related records), History/Restore, and Data Library'),
        tr('สร้างภาคเรียนใหม่โดยคัดลอกครู ห้อง รายวิชา ช่วงเวลาจากเทอมเดิม พร้อมตรวจ FK และเตือนผลกระทบต่อตารางสอน', 'Create new semesters via selective table copy with FK validation & schedule impact alerts'),
      ],
    },
  ]
}

/**
 * Detailed visual step-by-step instructions paired with real app screenshots
 * and numbered callout pins (①, ②, ③) for both the PDF manual and web preview.
 */
export function getIllustratedStepGuides() {
  return [
    {
      step: '1',
      route: '/upload',
      imagePath: '/guide/step1-upload.png',
      title: tr('ขั้นตอนที่ 1: นำเข้าข้อมูลตารางสอน (/upload)', 'Step 1: Import Scheduling Data (/upload)'),
      goal: tr(
        'นำเข้าข้อมูลทั้ง 9 ตารางเข้าสู่ระบบ หรือเรียกเปิดชุดข้อมูลที่เคยบันทึกไว้แล้ว',
        'Import all 9 scheduling tables into your workspace or reopen a previously saved dataset.',
      ),
      outcome: tr(
        'แถบความคืบหน้าด้านบนจะแสดง "นำเข้าแล้ว 9 จาก 9 ตาราง" และปุ่ม "ตรวจสอบข้อมูล →" จะปรากฏด้านล่างเพื่อไปขั้นตอนถัดไป',
        'The progress bar updates to "Imported 9 of 9 tables" and the sticky "Validate data →" bar appears at the bottom.',
      ),
      callouts: [
        {
          num: '1',
          xPct: 52,
          yPct: 51,
          label: tr('กดปุ่ม "เลือกไฟล์" หรือลากไฟล์มาวางในกรอบประ', 'Click "Choose files" or drag files into the dropzone'),
          detail: tr(
            'รองรับไฟล์ Excel (.xlsx/.xls 9 ชีต), .CSV หลายไฟล์ หรือ .ZIP หากไฟล์ใดผิดประเภท กรอบนี้จะแจ้งเตือนพร้อมปุ่มเลือกไฟล์ใหม่ทันทีโดยไม่ลบตารางที่นำเข้าแล้ว',
            'Supports 9-sheet Excel (.xlsx/.xls), multiple CSVs, or ZIP. Invalid files show inline recovery without removing valid tables.',
          ),
        },
        {
          num: '2',
          xPct: 88,
          yPct: 69,
          label: tr('คลังชุดข้อมูลที่บันทึกไว้ (ปุ่ม "คลังทั้งหมด" / "บันทึก")', 'Saved Datasets Library ("Library" / "Save")'),
          detail: tr(
            'คลิกชิปชุดข้อมูลล่าสุดเพื่อเปิดใช้งานต่อได้ทันทีโดยไม่ต้องอัปโหลดใหม่ หรือพิมพ์ชื่อชุดข้อมูลแล้วกด "บันทึก" เพื่อเก็บไว้ใช้ครั้งถัดไป',
            'Click a recent dataset chip to resume work immediately without re-uploading, or name and save the active dataset.',
          ),
        },
        {
          num: '3',
          xPct: 90,
          yPct: 17,
          label: tr('ปุ่ม "คู่มือและเทมเพลต" (และแผงชุดข้อมูลตัวอย่างด้านล่าง)', '"Guide & Templates" (plus Sample Datasets below)'),
          detail: tr(
            'กดเพื่อโหลดไฟล์เทมเพลต Excel 9 ชีต หรือเลื่อนลงมาใต้การ์ดคลังเพื่อกด "ชุดข้อมูลตัวอย่าง" / "สำรอง JSON" / "กู้คืน JSON"',
            'Download the 9-sheet Excel template, or use the Sample Datasets & JSON Backup card right below the library.',
          ),
        },
      ],
    },
    {
      step: '2',
      route: '/validate',
      imagePath: '/guide/step2-validate.png',
      title: tr('ขั้นตอนที่ 2: ตรวจสอบและทำความสะอาดข้อมูล (/validate)', 'Step 2: Validate & Auto-Clean Data (/validate)'),
      goal: tr(
        'ตรวจจับข้อมูลซ้ำ รหัสครู/ห้องที่ขาดหาย ชื่อวันผิดรูปแบบ หรือตัวเลขที่เก็บเป็นข้อความ แล้วแก้ไขให้สะอาดก่อนจัดตาราง',
        'Detect duplicates, missing foreign keys, invalid day names, or text-formatted numbers and clean them safely.',
      ),
      outcome: tr(
        'เมื่อปัญหาครบ 0 รายการ หน้าจอจะแสดงการ์ดสีเขียว "ตรวจสอบข้อมูลเรียบร้อยแล้ว" พร้อมปุ่ม "จัดตารางอัตโนมัติ →"',
        'Once all blocking issues reach 0, a green "Validation passed" banner appears with the primary "Generate schedule →" button.',
      ),
      callouts: [
        {
          num: '1',
          xPct: 16,
          yPct: 41,
          label: tr('สลับแท็บ "แก้อัตโนมัติได้" และ "ต้องแก้เอง"', 'Switch between "Auto-fixable" and "Manual review"'),
          detail: tr(
            'ระบบแยกข้อผิดพลาดที่แก้ได้อย่างปลอดภัย (เช่น ตัดช่องว่าง ปรับชื่อวันให้ตรงมาตรฐาน) ออกจากรายการที่ครูควรตรวจสอบด้วยตนเอง',
            'Safe deterministic fixes (whitespace, standard day names) are separated cleanly from items requiring teacher review.',
          ),
        },
        {
          num: '2',
          xPct: 86,
          yPct: 51,
          label: tr('กดปุ่มสีเขียว "แก้ไข N รายการที่เลือก"', 'Click "Fix N selected issues"'),
          detail: tr(
            'ติ๊กเลือกหรือยกเลิกรายการที่ต้องการแก้ จากนั้นกดปุ่มหลักนี้เพื่อแก้พร้อมกันทั้งหมด (สามารถกดปุ่ม "ย้อนกลับ" ได้ทุกเมื่อหากต้องการคืนค่า)',
            'Check or uncheck specific items, then apply all selected fixes at once (Undo remains available afterward).',
          ),
        },
        {
          num: '3',
          xPct: 26,
          yPct: 73,
          label: tr('ตรวจสอบ "ค่าเดิม → ค่าใหม่" หรือกด "ดูข้อมูลต้นทาง"', 'Inspect "Before → After" or click "View source"'),
          detail: tr(
            'แต่ละรายการจะแสดงชื่อตาราง แถว คอลัมน์ และค่าก่อน-หลังชัดเจน หากต้องการแก้เฉพาะรายการนั้นกด "แก้รายการนี้" ที่มุมขวาล่างของการ์ด',
            'Each card displays the exact table, row, column, and before/after diff, plus single-item "Fix this" and "View source" buttons.',
          ),
        },
      ],
    },
    {
      step: '3',
      route: '/generate',
      imagePath: '/guide/step3-generate.png',
      title: tr('ขั้นตอนที่ 3: จัดตารางสอนอัตโนมัติด้วย AI (/generate)', 'Step 3: Auto-Generate Timetable with AI (/generate)'),
      goal: tr(
        'สั่ง Agentic AI + OR-Tools CP-SAT จัดวางคาบเรียนทุกตอนเรียนให้ครบ 100% โดยไม่ละเมิดกฎบังคับ H1–H12',
        'Run Agentic AI + OR-Tools CP-SAT to place every class block with zero H1–H12 conflicts.',
      ),
      outcome: tr(
        'หน้าจอแสดงการ์ด "จัดตารางสำเร็จ" พร้อมป้ายสถานะ OPTIMAL/FEASIBLE ค่า Seed และปุ่มสีเขียว "เปิดดูตารางสอน →"',
        'Displays "Timetable generated" with an OPTIMAL/FEASIBLE badge, reproducible Seed, and the primary "View timetable →" CTA.',
      ),
      callouts: [
        {
          num: '1',
          xPct: 31,
          yPct: 26,
          label: tr('ดูป้ายสถานะ "OPTIMAL / FEASIBLE" และค่า "Seed"', 'Check "OPTIMAL / FEASIBLE" badge & "Seed"'),
          detail: tr(
            'ยืนยันว่าจัดครบทุกช่วงเรียน 0 ข้อขัดแย้ง พร้อมค่า Seed ด้านขวาเพื่อทำซ้ำผลเดิมได้ หากพบเงื่อนไขชนกันล่วงหน้าจะขึ้นกล่องเตือนสีแดงพร้อมปุ่มปิดเงื่อนไขที่ชน',
            'Confirms 100% placement with 0 conflicts plus reproducible Seed. If pre-check blockers exist, a red alert panel explains why with 1-click disable.',
          ),
        },
        {
          num: '2',
          xPct: 16,
          yPct: 36,
          label: tr('กดปุ่ม "เปิดดูตารางสอน →" (หรือ "จัดตารางใหม่")', 'Click "View timetable →" (or "Regenerate")'),
          detail: tr(
            'ปุ่มสีเขียวหลักจะพาไปหน้าดูและปรับแก้ตารางทันที ส่วนปุ่ม "จัดตารางใหม่" จะแสดงหน้าต่างยืนยันก่อนเสมอเพื่อป้องกันการทับตารางที่ปรับแก้ไว้',
            'Opens the interactive timetable immediately. "Regenerate" always asks for confirmation before replacing an existing schedule.',
          ),
        },
        {
          num: '3',
          xPct: 34,
          yPct: 49,
          label: tr('กดเปิด "ตั้งค่าเพิ่มเติม" & "รายละเอียดการทำงาน"', 'Expand "Additional Settings" & "Execution Details"'),
          detail: tr(
            'ใช้เพิ่มเงื่อนไขกำหนดเอง (ปักหมุดวิชา/ล็อกเวลาครูหรือกลุ่ม), ปรับน้ำหนักคุณภาพ S1–S3, เปลี่ยน Seed/เวลาคำนวณ และดูอัตราการใช้ความจุห้องแต่ละประเภท',
            'Configure custom pin/block rules, S1–S3 quality weights, Seed/time limit, room utilization, and solver execution trace.',
          ),
        },
      ],
    },
    {
      step: '4',
      route: '/timetable',
      imagePath: '/guide/step4-timetable.png',
      title: tr('ขั้นตอนที่ 4: ดูและปรับแก้ตารางสอนแบบโต้ตอบ (/timetable)', 'Step 4: View & Edit Timetable Interactively (/timetable)'),
      goal: tr(
        'ตรวจสอบตารางสอนครบทุกมุมมอง ลากย้ายคาบด้วยมือ เปลี่ยนห้อง แยก/รวมคาบ และส่งออกภาพ PNG',
        'Inspect timetables from every perspective, drag-and-drop classes, change rooms, split/merge blocks, and save PNG images.',
      ),
      outcome: tr(
        'ทุกการย้ายหรือปรับแก้จะถูกตรวจชน H1–H12 แบบเรียลไทม์ อัปเดตตารางทันที และกดย้อนกลับ (Undo) ได้ทุกครั้ง',
        'Every edit is validated against H1–H12 in real time, updates the timetable immediately, and supports full Undo.',
      ),
      callouts: [
        {
          num: '1',
          xPct: 24,
          yPct: 27,
          label: tr('เลือกมุมมอง 4 แบบ: กลุ่มเรียน / ครู / ห้อง / นักศึกษา (H4)', 'Switch 4 views: Groups / Teachers / Rooms / Students (H4)'),
          detail: tr(
            'เลือกมุมมองที่ต้องการแล้วเลือกชื่อจากช่อง dropdown หรือกดปุ่มลูกศร < > เพื่อไล่ตรวจทีละกลุ่ม/ครู/ห้องได้อย่างรวดเร็ว',
            'Pick any entity perspective, choose a specific group/teacher/room/student, or step through items with < >.',
          ),
        },
        {
          num: '2',
          xPct: 78,
          yPct: 27,
          label: tr('ปุ่มสลับ "โหมดสี" / "ขาวดำทางการ" และ "ตัวกรอง"', 'Toggle "Colorful" / "Formal B&W" & "Options"'),
          detail: tr(
            'สลับดูแบบแยกสีรายวิชาหรือแบบขาวดำทางการ (พื้นขาวคมชัดแม้เปิดโหมดมืด) พร้อมปุ่ม "โหลดภาพ PNG" และ "ส่งออกเอกสาร →" ด้านขวาบน',
            'Switch between color-coded blocks and crisp print-ready B&W mode, plus Save PNG and Export buttons at top-right.',
          ),
        },
        {
          num: '3',
          xPct: 55,
          yPct: 55,
          label: tr('กดค้างลากย้ายคาบ หรือคลิกคาบเพื่อดูรายละเอียด/เปลี่ยนห้อง', 'Drag blocks to green slots, or click to edit'),
          detail: tr(
            'กดค้างแล้วลากไปยังช่องสีเขียว ("วางได้") ช่องสีแดงจะระบุเหตุผลที่ชนทันที หรือคลิกที่คาบเพื่อเปลี่ยนห้อง แยกคาบ รวมคาบ และกดย้อนกลับได้',
            'Hold and drag onto green valid slots (red slots explain exact conflicts), or click a block to change room, split, or merge.',
          ),
        },
      ],
    },
    {
      step: '5',
      route: '/export',
      imagePath: '/guide/step5-export.png',
      title: tr('ขั้นตอนที่ 5: ส่งออกเอกสารทางการและรายงาน (/export)', 'Step 5: Export Official Documents & Reports (/export)'),
      goal: tr(
        'ใส่โลโก้และชื่อสถานศึกษา แล้วดาวน์โหลดไฟล์ตารางสอนครบทุกรูปแบบทั้ง CSV, Excel, PDF ทางการ และรายงานตรวจสอบ',
        'Add institution branding and export CSV, multi-sheet Excel, official B&W A4 PDF, and H1–H12 audit reports.',
      ),
      outcome: tr(
        'ได้ไฟล์เอกสารพร้อมพิมพ์ส่งฝ่ายวิชาการและส่งกรรมการได้ทันที โดยภาษาไทยแสดงผลถูกต้อง 100%',
        'Produces print-ready official Thai vocational timetables and UTF-8 BOM CSV files immediately.',
      ),
      callouts: [
        {
          num: '1',
          xPct: 34,
          yPct: 29,
          label: tr('แถบยืนยันความถูกต้อง H1–H12 ก่อนส่งออก', 'H1–H12 Verification Status Bar'),
          detail: tr(
            'ตรวจสอบให้แน่ใจว่าขึ้นเครื่องหมายถูกสีเขียว "0 ข้อขัดแย้ง" พร้อมคะแนน S1–S3 และ Seed ครบถ้วน หากต้องการแก้เพิ่มกด "กลับไปดู/แก้ตาราง"',
            'Verify 0 hard conflicts, S1–S3 quality scores, and Seed before exporting; click "Back to Timetable" if edits are needed.',
          ),
        },
        {
          num: '2',
          xPct: 20,
          yPct: 64,
          label: tr('กด "อัปโหลดโลโก้" และกรอกชื่อวิทยาลัย / ภาคเรียน', 'Upload College Logo & Enter Institution / Term'),
          detail: tr(
            'รองรับภาพ PNG/JPG/WebP ระบบจำข้อมูลหัวกระดาษให้อัตโนมัติและนำไปใส่บนหัวตาราง Excel และ PDF ทางการ (สอศ.) ทุกหน้า',
            'Upload a PNG/JPG/WebP logo and set your college name & semester; automatically saved and printed on every Excel & PDF sheet.',
          ),
        },
        {
          num: '3',
          xPct: 52,
          yPct: 86,
          label: tr('เลือกดาวน์โหลด CSV / Excel แยกชีต / PDF A4 ทางการ', 'Export CSV / Multi-Sheet Excel / Official A4 PDF'),
          detail: tr(
            'เลือกส่งออก schedule_result.csv (6 คอลัมน์), Excel แยก 1 ชีตต่อ 1 ตารางพร้อมสรุป ท-ป-น-ช, หรือ PDF ขาวดำ A4 แนวนอน/แนวตั้ง รวมถึงรายงาน H1–H12 และ ZIP ชุดข้อมูลสะอาด',
            'Download competition CSV (6 cols), multi-sheet Excel with credit tables, A4 Landscape/Portrait formal PDF, audit report, or cleaned ZIP.',
          ),
        },
      ],
    },
    {
      step: '6',
      route: '/summary',
      imagePath: '/guide/step6-summary.png',
      title: tr('ขั้นตอนที่ 6: สรุปและจัดการข้อมูลข้ามภาคเรียน (/summary)', 'Step 6: Summary & Multi-Semester Data Center (/summary)'),
      goal: tr(
        'อัปโหลดครั้งเดียว แก้ไขรายแถว ดูประวัติ/กู้คืนเวอร์ชัน และสร้างภาคเรียนใหม่จากข้อมูลเดิมโดยไม่ต้องอัปโหลด Excel ใหม่ทุกรอบ',
        'Upload once, edit records inline, recover previous versions, and spin up new semesters from existing master data.',
      ),
      outcome: tr(
        'ข้อมูลถูกบันทึกและซิงก์อย่างปลอดภัย พร้อมแจ้งเตือนอัตโนมัติเมื่อการแก้ข้อมูลกระทบตารางสอนที่มีอยู่',
        'Data stays safely persisted and synced, with automatic impact warnings whenever an edit affects an existing schedule.',
      ),
      callouts: [
        {
          num: '1',
          xPct: 20,
          yPct: 19,
          label: tr('ตัวเลือกชุดข้อมูล/ภาคเรียน และป้ายสถานะการซิงก์', 'Dataset / Semester Switcher & Live Sync Badge'),
          detail: tr(
            'สลับระหว่างชุดข้อมูลที่บันทึกไว้ได้ทันที ส่วนมุมขวาบนแสดงสถานะการบันทึกจริง (บันทึกแล้วบนคลาวด์ / บันทึกไว้ในเครื่องเท่านั้น / กำลังบันทึก)',
            'Switch saved semesters anytime; top-right badge shows honest persistence status (Cloud synced / Local only / Saving).',
          ),
        },
        {
          num: '2',
          xPct: 29,
          yPct: 27,
          label: tr('สลับ 4 แท็บ: ภาพรวม / ข้อมูลทั้งหมด / ประวัติ / คลังข้อมูล', '4 Tabs: Overview / All Data / History / Data Library'),
          detail: tr(
            'แท็บ "ข้อมูลทั้งหมด" ค้นหาข้าม 9 ตาราง แก้ไขรายแถวพร้อมดูข้อมูลที่เกี่ยวข้องได้; แท็บ "ประวัติ" กู้คืนเวอร์ชันเดิมได้; แท็บ "คลังข้อมูล" กด "สร้างภาคเรียนใหม่" เพื่อคัดลอกครู ห้อง รายวิชาข้ามเทอมได้ทันที',
            'Use All Data for global search & record editing, History for version restore, and Data Library → New Semester to copy master tables forward.',
          ),
        },
        {
          num: '3',
          xPct: 51,
          yPct: 59,
          label: tr('สถานะการดำเนินงานทั้ง 5 ขั้น & ปุ่มขั้นตอนถัดไป', 'Live Workflow Status & Contextual Next Action'),
          detail: tr(
            'คลิกตัวเลขสถิติ (เช่น นักศึกษา ครู ห้องเรียน) เพื่อเปิดตารางนั้นทันที และหากแก้ไขความจุห้องหรือเวลาครูจนกระทบตารางสอน ระบบจะขึ้นแถบเตือนสีเหลืองระบุตอนเรียนที่ได้รับผลกระทบ',
            'Click any metric tile to jump straight to that table; constraint-affecting edits automatically display an amber schedule impact alert.',
          ),
        },
      ],
    },
  ]
}

export function getQuickTips() {
  return [
    {
      title: tr('แถบเมนูซ้ายขยายอัตโนมัติ (Hover Sidebar)', 'Auto-Expanding Hover Sidebar'),
      detail: tr(
        'บนคอมพิวเตอร์ แถบเมนูจะย่อเป็นไอคอน 68px เพื่อเพิ่มพื้นที่ดูตาราง และขยายอัตโนมัติเมื่อนำเมาส์ชี้ (ไม่ดันตารางขยับ) ส่วนมือถือใช้ปุ่มเมนูมุมซ้ายบน',
        'On desktop, the sidebar stays compact (68px) to maximize workspace and expands smoothly on hover without shifting tables. On mobile, tap the top-left menu button.',
      ),
    },
    {
      title: tr('การบันทึกและซิงก์ข้อมูลข้ามอุปกรณ์', 'Cloud Sync & Local Persistence'),
      detail: tr(
        'เมื่อเข้าสู่ระบบ ข้อมูลที่บันทึกและแก้ไขในหน้าสรุปจะซิงก์ขึ้นคลาวด์อัตโนมัติและแสดงเวลาบันทึกล่าสุด หากออฟไลน์ระบบจะแจ้งชัดเจนว่าบันทึกไว้ในเครื่องเท่านั้น',
        'When signed in, dataset edits sync automatically to the cloud with honest status badges; offline changes clearly indicate local-only storage.',
      ),
    },
    {
      title: tr('โหมดสว่าง/มืด และภาษาไทย/อังกฤษ', 'Light/Dark Theme & TH/EN Toggle'),
      detail: tr(
        'สลับโหมดสีและภาษาได้ที่มุมขวาบนได้ทุกหน้า โดยเอกสารทางการ ตารางขาวดำ และไฟล์ PDF จะยังคงพื้นหลังสีขาวตัวอักษรสีดำคมชัดเสมอเพื่อพร้อมพิมพ์',
        'Switch themes and languages anytime in the top-right bar. Official formal timetables and PDFs always stay crisp white with black ink for printing.',
      ),
    },
  ]
}

export function getGuideFaqs() {
  return [
    {
      q: tr('อัปโหลดไฟล์แล้วขึ้นเตือนว่าไม่รองรับหรืออ่านไฟล์ไม่ได้ ต้องทำอย่างไร?', 'Why did my uploaded file show an unsupported or unreadable error?'),
      a: tr(
        'ตรวจสอบว่าไฟล์เป็นนามสกุล .xlsx, .xls, .csv หรือ .zip ที่ไม่เสียหายและไม่ติดรหัสผ่าน หากชื่อชีตไม่ตรงมาตรฐาน ระบบจะแสดงช่องให้เลือกประเภทตารางด้านล่างโดยไม่ลบตารางอื่นที่นำเข้าสำเร็จแล้ว',
        'Ensure the file is a valid, unencrypted .xlsx, .xls, .csv, or .zip archive. Unrecognized sheets appear below the dropzone for manual table assignment while preserving valid imports.',
      ),
    },
    {
      q: tr('ทำไมหน้าจัดตารางสอนแจ้งข้อขัดแย้งล่วงหน้า หรือจัดได้สถานะ PARTIAL?', 'Why does Generate show pre-check conflicts or a PARTIAL status?'),
      a: tr(
        'มักเกิดจากเงื่อนไขกำหนดเองชนกับเวลาไม่ว่างของครู/กิจกรรม หรือจำนวนคาบของห้องประเภทนั้นเกินความจุรวมต่อสัปดาห์ ดูรายการสีแดงในหน้าจัดตารางแล้วกด "ปิดเงื่อนไขนี้" หรือปรับเวลาไม่ว่างของครูแล้วจัดใหม่',
        'This usually happens when a custom rule conflicts with teacher unavailability/activities, or required room-type periods exceed total weekly supply. Review the red alert panel to disable conflicting rules or adjust room/teacher availability.',
      ),
    },
    {
      q: tr('ตอนลากย้ายคาบเรียน ช่องขึ้นสีแดงและวางไม่ได้เกิดจากอะไร?', 'Why do some slots turn red when dragging a class block?'),
      a: tr(
        'ระบบตรวจสอบกฎบังคับ H1–H12 แบบเรียลไทม์ ช่องสีแดงจะระบุเหตุผลสั้นๆ เช่น ครูไม่ว่าง กลุ่มไม่ว่าง ห้องเต็มหมด คร่อมพักเที่ยง หรือเกินเพดานสอน/วัน ให้วางลงเฉพาะช่องสีเขียวที่ระบุว่า "วางได้"',
        'The grid checks H1–H12 constraints live. Red slots show the exact reason (teacher busy, group busy, no room, crosses lunch, or exceeds daily cap). Drop only onto green valid slots.',
      ),
    },
    {
      q: tr('แก้ไขข้อมูลครูหรือความจุห้องในหน้า "สรุปและจัดการข้อมูล" แล้ว ต้องอัปโหลด Excel ใหม่ไหม?', 'Do I need to re-upload Excel after editing teachers or room capacity in Summary?'),
      a: tr(
        'ไม่ต้องอัปโหลดใหม่ครับ แก้ไขรายแถวในแท็บ "ข้อมูลทั้งหมด" ได้ทันที หากการแก้ไขกระทบตารางสอนปัจจุบัน (เช่น ลดความจุห้องต่ำกว่าจำนวนนักศึกษา) ระบบจะแจ้งเตือนตอนเรียนที่ได้รับผลกระทบเพื่อให้ตรวจสอบและจัดตารางใหม่เฉพาะเมื่อจำเป็น',
        'No re-upload needed. Edit individual records directly in the All Data tab. If an edit affects existing schedule constraints (such as lowering room capacity), the system flags exact affected sections for revalidation.',
      ),
    },
    {
      q: tr('ขึ้นภาคเรียนใหม่ ต้องเริ่มเตรียมไฟล์ครู ห้องเรียน และรายวิชาใหม่ทั้งหมดหรือไม่?', 'Do I have to rebuild all tables from scratch for a new semester?'),
      a: tr(
        'ไม่จำเป็นครับ ไปที่หน้า "สรุปและจัดการข้อมูล" → แท็บ "คลังข้อมูล" → กด "สร้างภาคเรียนใหม่" แล้วเลือกคัดลอกเฉพาะตารางข้อมูลพื้นฐาน (ครู ห้องเรียน รายวิชา ช่วงเวลาเรียน) จากภาคเรียนเดิมมาใช้ต่อได้ทันทีโดยไม่กระทบข้อมูลเทอมเก่า',
        'No. Open Summary → Data Library → New Semester, then selectively copy master tables (Teachers, Rooms, Subjects, Timeslots) from a previous semester while keeping the original semester untouched.',
      ),
    },
    {
      q: tr('เปิดไฟล์ CSV ผลลัพธ์ใน Microsoft Excel แล้วภาษาไทยจะเพี้ยนหรือไม่?', 'Will Thai text look garbled when opening exported CSV files in Excel?'),
      a: tr(
        'ไม่เพี้ยนครับ ระบบใส่ UTF-8 BOM ให้ทุกไฟล์ CSV (ทั้งเทมเพลตและ schedule_result.csv) จึงดับเบิลคลิกเปิดใน Microsoft Excel ได้ทันทีพร้อมภาษาไทยที่ถูกต้องครบถ้วน',
        'No. All exported CSV files include a UTF-8 BOM header so Thai day names and titles open cleanly in Microsoft Excel.',
      ),
    },
  ]
}
