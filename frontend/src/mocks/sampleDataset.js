/**
 * Compact, realistic Vocational College sample dataset matching ALL 9 sheets
 * and ALL H1-H12 + S1-S3 rules from the competition workbook README:
 * - 5 days x 8 periods (lunch 12:00-13:00 between P4-P5, Wed P7-P8 activity is_available=0)
 * - 8 teachers with daily/weekly caps + unavailability slots
 * - 6 rooms across all 5 room types (lecture, computer_lab, electrical_lab, auto_workshop, hall)
 * - 10 subjects including block_pattern 2, 3, 4, and 2+2
 * - 4 groups (AI-1-1, AI-1-2, EL-1-1, MC-1-1)
 * - 20 sections including a multi-group hall section (AI-1-1;AI-1-2) and 2+2 multi-day sections
 * - 24 students + 4 cross-group extra_enrollments (H4)
 */

const PERIOD_TIMES = [
  '08:00-09:00',
  '09:00-10:00',
  '10:00-11:00',
  '11:00-12:00',
  '13:00-14:00',
  '14:00-15:00',
  '15:00-16:00',
  '16:00-17:00',
]

const DAYS = [
  { day: 'จันทร์', order: '1' },
  { day: 'อังคาร', order: '2' },
  { day: 'พุธ', order: '3' },
  { day: 'พฤหัสบดี', order: '4' },
  { day: 'ศุกร์', order: '5' },
]

function buildTimeslots() {
  const rows = []
  for (const d of DAYS) {
    for (let p = 1; p <= 8; p += 1) {
      const blocked = d.day === 'พุธ' && (p === 7 || p === 8)
      rows.push({
        day: d.day,
        day_order: d.order,
        period: String(p),
        time: PERIOD_TIMES[p - 1],
        is_available: blocked ? '0' : '1',
        note: blocked ? 'กิจกรรมองค์การวิชาชีพ' : '',
      })
    }
  }
  return rows
}

export function createSampleDataset() {
  return {
    timeslots: buildTimeslots(),
    teachers: [
      { teacher_id: 'T001', teacher_name: 'ครูวรรณิศา ยิ้มแย้ม', department: 'สามัญ-ภาษาอังกฤษ', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T002', teacher_name: 'ครูมณีรัตน์ ศิริมงคล', department: 'สามัญ-ภาษาไทย', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T003', teacher_name: 'ครูอภิสิทธิ์ สายทอง', department: 'สามัญ-คณิตศาสตร์', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T004', teacher_name: 'ครูประเสริฐ กิจเจริญ', department: 'เทคโนโลยีปัญญาประดิษฐ์', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T005', teacher_name: 'ครูนภาพร มณีวงศ์', department: 'เทคโนโลยีปัญญาประดิษฐ์', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T006', teacher_name: 'ครูพงศกร จันทร์หอม', department: 'ไฟฟ้า', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T007', teacher_name: 'ครูพิมพ์ชนก แก้วประเสริฐ', department: 'ไฟฟ้า', max_periods_per_day: '6', max_periods_per_week: '18' },
      { teacher_id: 'T008', teacher_name: 'ครูสมหญิง ทองสุข', department: 'เทคนิคเครื่องกล', max_periods_per_day: '6', max_periods_per_week: '18' },
    ],
    teacher_unavailability: [
      { teacher_id: 'T001', day: 'จันทร์', period: '5', reason: 'ภาระงานฝ่ายวิชาการ' },
      { teacher_id: 'T001', day: 'จันทร์', period: '6', reason: 'ภาระงานฝ่ายวิชาการ' },
      { teacher_id: 'T001', day: 'จันทร์', period: '7', reason: 'ภาระงานฝ่ายวิชาการ' },
      { teacher_id: 'T001', day: 'จันทร์', period: '8', reason: 'ภาระงานฝ่ายวิชาการ' },
      { teacher_id: 'T004', day: 'อังคาร', period: '1', reason: 'ประชุมฝ่ายบริหาร' },
      { teacher_id: 'T004', day: 'อังคาร', period: '2', reason: 'ประชุมฝ่ายบริหาร' },
      { teacher_id: 'T004', day: 'อังคาร', period: '3', reason: 'ประชุมฝ่ายบริหาร' },
      { teacher_id: 'T004', day: 'อังคาร', period: '4', reason: 'ประชุมฝ่ายบริหาร' },
      { teacher_id: 'T006', day: 'พฤหัสบดี', period: '1', reason: 'นิเทศนักศึกษาฝึกงาน' },
      { teacher_id: 'T006', day: 'พฤหัสบดี', period: '2', reason: 'นิเทศนักศึกษาฝึกงาน' },
      { teacher_id: 'T008', day: 'ศุกร์', period: '5', reason: 'อบรมพัฒนาวิชาชีพ' },
      { teacher_id: 'T008', day: 'ศุกร์', period: '6', reason: 'อบรมพัฒนาวิชาชีพ' },
    ],
    rooms: [
      { room_id: 'LR01', room_name: 'ห้องเรียนทฤษฎี 1', room_type: 'lecture', capacity: '45', building: 'อาคาร 1' },
      { room_id: 'LR02', room_name: 'ห้องเรียนทฤษฎี 2', room_type: 'lecture', capacity: '42', building: 'อาคาร 1' },
      { room_id: 'HL01', room_name: 'ห้องบรรยายรวม 1', room_type: 'hall', capacity: '95', building: 'อาคารอเนกประสงค์' },
      { room_id: 'CL01', room_name: 'ห้องปฏิบัติการคอมพิวเตอร์ 1', room_type: 'computer_lab', capacity: '45', building: 'อาคาร 3' },
      { room_id: 'CL02', room_name: 'ห้องปฏิบัติการคอมพิวเตอร์ 2', room_type: 'computer_lab', capacity: '42', building: 'อาคาร 3' },
      { room_id: 'EL01', room_name: 'ห้องปฏิบัติการไฟฟ้า 1', room_type: 'electrical_lab', capacity: '42', building: 'อาคารช่างไฟฟ้า' },
      { room_id: 'WS01', room_name: 'โรงฝึกงานยานยนต์ 1', room_type: 'auto_workshop', capacity: '45', building: 'อาคารช่างยนต์' },
    ],
    subjects: [
      { subject_id: '30000-1102', subject_name: 'ภาษาอังกฤษเพื่อการสื่อสารในงานอาชีพ', department: 'สามัญ', theory: '2', practice: '0', credits: '2', periods_per_week: '2', block_pattern: '2', room_type: 'lecture' },
      { subject_id: '30000-1206', subject_name: 'ภาษาไทยเพื่อการสื่อสารในงานอาชีพ', department: 'สามัญ', theory: '2', practice: '0', credits: '2', periods_per_week: '2', block_pattern: '2', room_type: 'lecture' },
      { subject_id: '30000-1309', subject_name: 'คณิตศาสตร์สำหรับงานอาชีพ', department: 'สามัญ', theory: '3', practice: '0', credits: '3', periods_per_week: '3', block_pattern: '3', room_type: 'lecture' },
      { subject_id: '30238-2001', subject_name: 'หลักการปัญญาประดิษฐ์', department: 'เทคโนโลยีปัญญาประดิษฐ์', theory: '2', practice: '0', credits: '2', periods_per_week: '2', block_pattern: '2', room_type: 'lecture' },
      { subject_id: '30286-2002', subject_name: 'การเขียนโปรแกรมภาษาไพทอน', department: 'เทคโนโลยีปัญญาประดิษฐ์', theory: '1', practice: '3', credits: '2', periods_per_week: '4', block_pattern: '4', room_type: 'computer_lab' },
      { subject_id: '30263-2005', subject_name: 'วิทยาการข้อมูลเบื้องต้น', department: 'เทคโนโลยีปัญญาประดิษฐ์', theory: '1', practice: '3', credits: '2', periods_per_week: '4', block_pattern: '2+2', room_type: 'computer_lab' },
      { subject_id: '30411-2001', subject_name: 'วงจรไฟฟ้า', department: 'ไฟฟ้า', theory: '1', practice: '3', credits: '2', periods_per_week: '4', block_pattern: '4', room_type: 'electrical_lab' },
      { subject_id: '30496-2004', subject_name: 'ไมโครคอนโทรลเลอร์', department: 'ไฟฟ้า', theory: '1', practice: '2', credits: '2', periods_per_week: '3', block_pattern: '3', room_type: 'electrical_lab' },
      { subject_id: '30560-2001', subject_name: 'งานเครื่องยนต์', department: 'เทคนิคเครื่องกล', theory: '1', practice: '3', credits: '2', periods_per_week: '4', block_pattern: '4', room_type: 'auto_workshop' },
      { subject_id: '30558-2005', subject_name: 'กลศาสตร์วิศวกรรม', department: 'เทคนิคเครื่องกล', theory: '2', practice: '0', credits: '2', periods_per_week: '2', block_pattern: '2', room_type: 'lecture' },
    ],
    groups: [
      { group_id: 'AI-1-1', group_name: 'ปวส.1/1 เทคโนโลยีปัญญาประดิษฐ์', department: 'เทคโนโลยีปัญญาประดิษฐ์', level: 'ปวส.1', size: '29' },
      { group_id: 'AI-1-2', group_name: 'ปวส.1/2 เทคโนโลยีปัญญาประดิษฐ์', department: 'เทคโนโลยีปัญญาประดิษฐ์', level: 'ปวส.1', size: '30' },
      { group_id: 'EL-1-1', group_name: 'ปวส.1/1 ไฟฟ้า', department: 'ไฟฟ้า', level: 'ปวส.1', size: '34' },
      { group_id: 'MC-1-1', group_name: 'ปวส.1/1 เทคนิคเครื่องกล', department: 'เทคนิคเครื่องกล', level: 'ปวส.1', size: '28' },
    ],
    sections: [
      { section_id: 'S0001', subject_id: '30000-1102', subject_name: 'ภาษาอังกฤษเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T001', group_ids: 'AI-1-1;AI-1-2', total_students: '59', periods_per_week: '2', block_pattern: '2', required_room_type: 'hall' },
      { section_id: 'S0002', subject_id: '30000-1102', subject_name: 'ภาษาอังกฤษเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T001', group_ids: 'EL-1-1', total_students: '34', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0003', subject_id: '30000-1102', subject_name: 'ภาษาอังกฤษเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T001', group_ids: 'MC-1-1', total_students: '28', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0004', subject_id: '30000-1206', subject_name: 'ภาษาไทยเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T002', group_ids: 'AI-1-1', total_students: '30', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0005', subject_id: '30000-1206', subject_name: 'ภาษาไทยเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T002', group_ids: 'AI-1-2', total_students: '31', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0006', subject_id: '30000-1206', subject_name: 'ภาษาไทยเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T002', group_ids: 'EL-1-1', total_students: '35', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0007', subject_id: '30000-1206', subject_name: 'ภาษาไทยเพื่อการสื่อสารในงานอาชีพ', teacher_id: 'T002', group_ids: 'MC-1-1', total_students: '29', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0008', subject_id: '30000-1309', subject_name: 'คณิตศาสตร์สำหรับงานอาชีพ', teacher_id: 'T003', group_ids: 'AI-1-1', total_students: '29', periods_per_week: '3', block_pattern: '3', required_room_type: 'lecture' },
      { section_id: 'S0009', subject_id: '30000-1309', subject_name: 'คณิตศาสตร์สำหรับงานอาชีพ', teacher_id: 'T003', group_ids: 'AI-1-2', total_students: '30', periods_per_week: '3', block_pattern: '3', required_room_type: 'lecture' },
      { section_id: 'S0010', subject_id: '30000-1309', subject_name: 'คณิตศาสตร์สำหรับงานอาชีพ', teacher_id: 'T003', group_ids: 'EL-1-1', total_students: '34', periods_per_week: '3', block_pattern: '3', required_room_type: 'lecture' },
      { section_id: 'S0011', subject_id: '30000-1309', subject_name: 'คณิตศาสตร์สำหรับงานอาชีพ', teacher_id: 'T003', group_ids: 'MC-1-1', total_students: '28', periods_per_week: '3', block_pattern: '3', required_room_type: 'lecture' },
      { section_id: 'S0012', subject_id: '30238-2001', subject_name: 'หลักการปัญญาประดิษฐ์', teacher_id: 'T004', group_ids: 'AI-1-1', total_students: '29', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0013', subject_id: '30238-2001', subject_name: 'หลักการปัญญาประดิษฐ์', teacher_id: 'T005', group_ids: 'AI-1-2', total_students: '30', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
      { section_id: 'S0014', subject_id: '30286-2002', subject_name: 'การเขียนโปรแกรมภาษาไพทอน', teacher_id: 'T004', group_ids: 'AI-1-1', total_students: '29', periods_per_week: '4', block_pattern: '4', required_room_type: 'computer_lab' },
      { section_id: 'S0015', subject_id: '30286-2002', subject_name: 'การเขียนโปรแกรมภาษาไพทอน', teacher_id: 'T005', group_ids: 'AI-1-2', total_students: '30', periods_per_week: '4', block_pattern: '4', required_room_type: 'computer_lab' },
      { section_id: 'S0016', subject_id: '30263-2005', subject_name: 'วิทยาการข้อมูลเบื้องต้น', teacher_id: 'T004', group_ids: 'AI-1-1', total_students: '29', periods_per_week: '4', block_pattern: '2+2', required_room_type: 'computer_lab' },
      { section_id: 'S0017', subject_id: '30263-2005', subject_name: 'วิทยาการข้อมูลเบื้องต้น', teacher_id: 'T005', group_ids: 'AI-1-2', total_students: '30', periods_per_week: '4', block_pattern: '2+2', required_room_type: 'computer_lab' },
      { section_id: 'S0018', subject_id: '30411-2001', subject_name: 'วงจรไฟฟ้า', teacher_id: 'T006', group_ids: 'EL-1-1', total_students: '34', periods_per_week: '4', block_pattern: '4', required_room_type: 'electrical_lab' },
      { section_id: 'S0019', subject_id: '30496-2004', subject_name: 'ไมโครคอนโทรลเลอร์', teacher_id: 'T007', group_ids: 'EL-1-1', total_students: '34', periods_per_week: '3', block_pattern: '3', required_room_type: 'electrical_lab' },
      { section_id: 'S0020', subject_id: '30560-2001', subject_name: 'งานเครื่องยนต์', teacher_id: 'T008', group_ids: 'MC-1-1', total_students: '28', periods_per_week: '4', block_pattern: '4', required_room_type: 'auto_workshop' },
      { section_id: 'S0021', subject_id: '30558-2005', subject_name: 'กลศาสตร์วิศวกรรม', teacher_id: 'T008', group_ids: 'MC-1-1', total_students: '28', periods_per_week: '2', block_pattern: '2', required_room_type: 'lecture' },
    ],
    students: [
      { student_id: '69320001', student_name: 'ศุภชัย สายทอง', group_id: 'AI-1-1' },
      { student_id: '69320002', student_name: 'พิมพ์ชนก มั่นคง', group_id: 'AI-1-1' },
      { student_id: '69320003', student_name: 'ภูมิพัฒน์ บุญเรือง', group_id: 'AI-1-1' },
      { student_id: '69320030', student_name: 'สมชาย บุญมา', group_id: 'AI-1-2' },
      { student_id: '69320031', student_name: 'ปัณณวัฒน์ เพชรรัตน์', group_id: 'AI-1-2' },
      { student_id: '69320032', student_name: 'ธนภัทร สุขเจริญ', group_id: 'AI-1-2' },
      { student_id: '69340364', student_name: 'ศิริพร ประเสริฐศรี', group_id: 'EL-1-1' },
      { student_id: '69340365', student_name: 'ณัฐธิดา สมบูรณ์', group_id: 'EL-1-1' },
      { student_id: '69340366', student_name: 'สิริกร เจริญผล', group_id: 'EL-1-1' },
      { student_id: '69350509', student_name: 'สิริกร อ่อนศรี', group_id: 'MC-1-1' },
      { student_id: '69350510', student_name: 'พีรพัฒน์ บุญเรือง', group_id: 'MC-1-1' },
      { student_id: '69350511', student_name: 'ดวงใจ ยิ้มแย้ม', group_id: 'MC-1-1' },
    ],
    extra_enrollments: [
      { student_id: '69340364', section_id: 'S0004', subject_id: '30000-1206', note: 'ลงทะเบียนเรียนซ้ำ/ตกค้าง เรียนร่วมกับกลุ่มอื่น' },
      { student_id: '69350509', section_id: 'S0005', subject_id: '30000-1206', note: 'ลงทะเบียนเรียนซ้ำ/ตกค้าง เรียนร่วมกับกลุ่มอื่น' },
      { student_id: '69320001', section_id: 'S0006', subject_id: '30000-1206', note: 'ลงทะเบียนเรียนซ้ำ/ตกค้าง เรียนร่วมกับกลุ่มอื่น' },
      { student_id: '69320030', section_id: 'S0007', subject_id: '30000-1206', note: 'ลงทะเบียนเรียนซ้ำ/ตกค้าง เรียนร่วมกับกลุ่มอื่น' },
    ],
  }
}

export const SAMPLE_CATALOG = [
  {
    id: 'small',
    labelTh: 'Small (ชุดเล็กสะอาด)',
    labelEn: 'Small (Clean)',
    descTh: '4 กลุ่มเรียน • 21 ตอนเรียน • พร้อมจัดตารางทันที',
    descEn: '4 groups • 21 sections • Ready to solve',
  },
  {
    id: 'small_dirty',
    labelTh: 'Small Dirty (ลอง Auto-Clean)',
    labelEn: 'Small Dirty (Test Auto-Clean)',
    descTh: 'มีช่องว่าง, เลขไทย, ตัวพิมพ์ใหญ่, แถวว่าง และแถวซ้ำ ไว้ทดสอบปุ่มแก้อัตโนมัติ',
    descEn: 'Contains whitespace, Thai digits, casing typos, blank & duplicate rows for Auto-Clean demo',
  },
  {
    id: 'medium',
    labelTh: 'Medium (ชุดกลาง)',
    labelEn: 'Medium',
    descTh: '12 กลุ่มเรียน • 63 ตอนเรียน • ทดสอบความเร็วและสมดุล',
    descEn: '12 groups • 63 sections • Balanced mid-size dataset',
  },
  {
    id: 'large',
    labelTh: 'Large (ชุดใหญ่)',
    labelEn: 'Large',
    descTh: '24 กลุ่มเรียน • 126 ตอนเรียน • ทดสอบประสิทธิภาพชุดใหญ่',
    descEn: '24 groups • 126 sections • Large stress benchmark',
  },
]

function scaleDataset(base, factor) {
  if (factor <= 1) return base
  const out = {
    timeslots: base.timeslots.map((r) => ({ ...r })),
    subjects: base.subjects.map((r) => ({ ...r })),
    teachers: [],
    teacher_unavailability: [],
    rooms: [],
    groups: [],
    sections: [],
    students: [],
    extra_enrollments: [],
  }

  let tSeq = 1
  let rSeq = 1
  let sSeq = 1
  let stuSeq = 69300001

  for (let b = 0; b < factor; b += 1) {
    const suffix = b === 0 ? '' : `-${b + 1}`
    const tMap = new Map()
    for (const t of base.teachers) {
      const nextId = `T${String(tSeq).padStart(3, '0')}`
      tSeq += 1
      tMap.set(t.teacher_id, nextId)
      out.teachers.push({
        ...t,
        teacher_id: nextId,
        teacher_name: b === 0 ? t.teacher_name : `${t.teacher_name} (${b + 1})`,
      })
    }

    for (const u of base.teacher_unavailability) {
      out.teacher_unavailability.push({
        ...u,
        teacher_id: tMap.get(u.teacher_id) || u.teacher_id,
      })
    }

    for (const rm of base.rooms) {
      const prefix = rm.room_id.slice(0, 2)
      const nextRoomId = `${prefix}${String(rSeq).padStart(2, '0')}`
      rSeq += 1
      out.rooms.push({
        ...rm,
        room_id: nextRoomId,
        room_name: b === 0 ? rm.room_name : `${rm.room_name} (อาคาร ${b + 1})`,
      })
    }

    const gMap = new Map()
    for (const g of base.groups) {
      const nextGid = `${g.group_id}${suffix}`
      gMap.set(g.group_id, nextGid)
      out.groups.push({
        ...g,
        group_id: nextGid,
        group_name: b === 0 ? g.group_name : `${g.group_name} รุ่น ${b + 1}`,
      })
    }

    const secMap = new Map()
    for (const sec of base.sections) {
      const nextSecId = `S${String(sSeq).padStart(4, '0')}`
      sSeq += 1
      secMap.set(sec.section_id, nextSecId)
      const mappedGroups = sec.group_ids
        .split(';')
        .map((gid) => gMap.get(gid.trim()) || gid.trim())
        .join(';')
      out.sections.push({
        ...sec,
        section_id: nextSecId,
        teacher_id: tMap.get(sec.teacher_id) || sec.teacher_id,
        group_ids: mappedGroups,
      })
    }

    const stuMap = new Map()
    for (const stu of base.students) {
      const nextStuId = String(stuSeq)
      stuSeq += 1
      stuMap.set(stu.student_id, nextStuId)
      out.students.push({
        ...stu,
        student_id: nextStuId,
        group_id: gMap.get(stu.group_id) || stu.group_id,
      })
    }

    for (const ex of base.extra_enrollments) {
      out.extra_enrollments.push({
        ...ex,
        student_id: stuMap.get(ex.student_id) || ex.student_id,
        section_id: secMap.get(ex.section_id) || ex.section_id,
      })
    }
  }

  return out
}

export function createSampleById(sampleId = 'small') {
  const base = createSampleDataset()
  if (sampleId === 'small_dirty') {
    const dirty = JSON.parse(JSON.stringify(base))
    // Deterministic safe auto-fixable dirtiness for Auto-Clean demonstration
    dirty.timeslots[0].day = ' Mon '
    dirty.timeslots[0].time = '8.00-9.00'
    dirty.teachers[0].teacher_id = ' T001 '
    dirty.teachers[1].max_periods_per_week = '๑๘'
    dirty.rooms[0].room_type = 'LECTURE'
    dirty.rooms[0].capacity = '45.0'
    dirty.rooms[3].room_type = 'COMPUTER_LAB'
    dirty.sections[0].group_ids = 'AI-1-1 ; AI-1-2'
    dirty.sections[15].block_pattern = '2 + 2'
    // 1 exact duplicate row + 1 completely blank row
    dirty.rooms.push({ ...dirty.rooms[1] })
    dirty.students.push({ student_id: '', student_name: '', group_id: '' })
    return dirty
  }
  if (sampleId === 'medium') return scaleDataset(base, 3)
  if (sampleId === 'large') return scaleDataset(base, 6)
  return base
}

export const SAMPLE_README_ROWS = [
  { หัวข้อ: 'ชุดข้อมูล', รายละเอียด: 'ชุดตัวอย่างวิทยาลัยอาชีวศึกษา (9 ตารางมาตรฐาน)' },
  { หัวข้อ: 'รูปแบบผลลัพธ์ที่ต้องส่ง', รายละเอียด: 'CSV คอลัมน์ section_id, meeting_no, day, start_period, length, room_id' },
]
