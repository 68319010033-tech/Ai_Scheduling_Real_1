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
        'No. All exported CSV files include a UTF-8 BOM header so Thai day names and text open cleanly in Microsoft Excel.',
      ),
    },
  ]
}
