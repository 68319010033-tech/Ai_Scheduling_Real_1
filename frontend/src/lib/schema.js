/**
 * Single source of truth for the 9-table Vocational Scheduling dataset schema
 * and H1-H12 / S1-S3 constraints defined in the competition workbook README.
 */

export const CANONICAL_DAYS = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์']

export const DAY_ALIASES = {
  'จันทร์': 'จันทร์',
  'จ.': 'จันทร์',
  'จ': 'จันทร์',
  mon: 'จันทร์',
  monday: 'จันทร์',
  'อังคาร': 'อังคาร',
  'อ.': 'อังคาร',
  'อ': 'อังคาร',
  tue: 'อังคาร',
  tuesday: 'อังคาร',
  'พุธ': 'พุธ',
  'พ.': 'พุธ',
  'พ': 'พุธ',
  wed: 'พุธ',
  wednesday: 'พุธ',
  'พฤหัสบดี': 'พฤหัสบดี',
  'พฤ.': 'พฤหัสบดี',
  'พฤ': 'พฤหัสบดี',
  thu: 'พฤหัสบดี',
  thursday: 'พฤหัสบดี',
  'ศุกร์': 'ศุกร์',
  'ศ.': 'ศุกร์',
  'ศ': 'ศุกร์',
  fri: 'ศุกร์',
  friday: 'ศุกร์',
}

export const DAY_ORDER_MAP = {
  'จันทร์': 1,
  'อังคาร': 2,
  'พุธ': 3,
  'พฤหัสบดี': 4,
  'ศุกร์': 5,
}

export const CANONICAL_ROOM_TYPES = [
  'lecture',
  'computer_lab',
  'electrical_lab',
  'auto_workshop',
  'hall',
]

export const ROOM_TYPE_LABELS = {
  lecture: { th: 'ห้องเรียนทฤษฎี (lecture)', en: 'Lecture Room (lecture)' },
  computer_lab: { th: 'ห้องปฏิบัติการคอมพิวเตอร์ (computer_lab)', en: 'Computer Lab (computer_lab)' },
  electrical_lab: { th: 'ห้องปฏิบัติการไฟฟ้า (electrical_lab)', en: 'Electrical Lab (electrical_lab)' },
  auto_workshop: { th: 'โรงฝึกงานยานยนต์ (auto_workshop)', en: 'Auto Workshop (auto_workshop)' },
  hall: { th: 'ห้องบรรยายรวม (hall)', en: 'Lecture Hall (hall)' },
}

export const TABLE_SCHEMAS = [
  {
    key: 'timeslots',
    labelTh: 'ช่วงเวลาเรียน (timeslots)',
    labelEn: 'Timeslots',
    descTh: 'วันและคาบเรียน (5 วัน × 8 คาบ พักกลางวัน 12:00–13:00 ระหว่างคาบ 4–5 และ is_available=0 คือห้ามจัดสอน)',
    descEn: 'Day-period grid (5 days × 8 periods, lunch between P4–P5, is_available=0 blocks scheduling)',
    columns: ['day', 'day_order', 'period', 'time', 'is_available', 'note'],
    requiredColumns: ['day', 'day_order', 'period', 'time', 'is_available'],
    allowEmpty: false,
    primaryKey: ['day', 'period'],
  },
  {
    key: 'teachers',
    labelTh: 'ครูผู้สอน (teachers)',
    labelEn: 'Teachers',
    descTh: 'รายชื่อครู แผนก และเพดานภาระสอนสูงสุดต่อวัน/ต่อสัปดาห์',
    descEn: 'Teacher roster, department, and daily/weekly maximum teaching periods',
    columns: ['teacher_id', 'teacher_name', 'department', 'max_periods_per_day', 'max_periods_per_week'],
    requiredColumns: ['teacher_id', 'teacher_name', 'max_periods_per_day', 'max_periods_per_week'],
    allowEmpty: false,
    primaryKey: ['teacher_id'],
  },
  {
    key: 'teacher_unavailability',
    labelTh: 'คาบที่ครูไม่สะดวก (teacher_unavailability)',
    labelEn: 'Teacher Unavailability',
    descTh: 'ช่วงเวลาที่ครูไม่สะดวกสอน (1 แถว = 1 คาบ เช่น ประชุม/นิเทศฝึกงาน)',
    descEn: 'Unavailable teacher slots (1 row = 1 period, e.g. meetings or supervision)',
    columns: ['teacher_id', 'day', 'period', 'reason'],
    requiredColumns: ['teacher_id', 'day', 'period'],
    allowEmpty: true,
    primaryKey: ['teacher_id', 'day', 'period'],
  },
  {
    key: 'rooms',
    labelTh: 'ห้องเรียนและห้องปฏิบัติการ (rooms)',
    labelEn: 'Rooms',
    descTh: 'รหัสห้อง ชื่อห้อง ประเภทห้อง ความจุที่นั่ง และอาคาร',
    descEn: 'Room IDs, names, types, seating capacity, and building',
    columns: ['room_id', 'room_name', 'room_type', 'capacity', 'building'],
    requiredColumns: ['room_id', 'room_name', 'room_type', 'capacity'],
    allowEmpty: false,
    primaryKey: ['room_id'],
  },
  {
    key: 'subjects',
    labelTh: 'รายวิชา (subjects)',
    labelEn: 'Subjects',
    descTh: 'รหัสวิชา ชื่อวิชา ท-ป-น จำนวนคาบต่อสัปดาห์ รูปแบบคาบติดกัน (block_pattern) และประเภทห้อง',
    descEn: 'Subjects with T-P-C credits, weekly periods, block_pattern (e.g. 4, 2+2), and room_type',
    columns: [
      'subject_id',
      'subject_name',
      'department',
      'theory',
      'practice',
      'credits',
      'periods_per_week',
      'block_pattern',
      'room_type',
    ],
    requiredColumns: [
      'subject_id',
      'subject_name',
      'theory',
      'practice',
      'credits',
      'periods_per_week',
      'block_pattern',
      'room_type',
    ],
    allowEmpty: false,
    primaryKey: ['subject_id'],
  },
  {
    key: 'groups',
    labelTh: 'กลุ่มเรียน (groups)',
    labelEn: 'Student Groups',
    descTh: 'รหัสกลุ่มเรียน ชื่อกลุ่ม แผนก ระดับชั้น และจำนวนนักศึกษา',
    descEn: 'Student groups, departments, level, and enrollment size',
    columns: ['group_id', 'group_name', 'department', 'level', 'size'],
    requiredColumns: ['group_id', 'group_name', 'size'],
    allowEmpty: false,
    primaryKey: ['group_id'],
  },
  {
    key: 'sections',
    labelTh: 'ตอนเรียนที่ต้องจัด (sections)',
    labelEn: 'Sections',
    descTh: 'ตอนเรียนที่ต้องจัดลงตาราง ระบุวิชา ครู กลุ่มเรียน (เรียนรวมคั่นด้วย ;) จำนวน นศ. รวม และประเภทห้อง',
    descEn: 'Schedulable sections linking subject, teacher, group_ids (;-separated), total_students, block_pattern, required_room_type',
    columns: [
      'section_id',
      'subject_id',
      'subject_name',
      'teacher_id',
      'group_ids',
      'total_students',
      'periods_per_week',
      'block_pattern',
      'required_room_type',
    ],
    requiredColumns: [
      'section_id',
      'subject_id',
      'teacher_id',
      'group_ids',
      'total_students',
      'periods_per_week',
      'block_pattern',
      'required_room_type',
    ],
    allowEmpty: false,
    primaryKey: ['section_id'],
  },
  {
    key: 'students',
    labelTh: 'รายชื่อนักศึกษา (students)',
    labelEn: 'Students',
    descTh: 'รหัสนักศึกษา ชื่อ-นามสกุล และกลุ่มเรียนหลักของนักศึกษา',
    descEn: 'Student roster mapped to each primary group_id',
    columns: ['student_id', 'student_name', 'group_id'],
    requiredColumns: ['student_id', 'student_name', 'group_id'],
    allowEmpty: false,
    primaryKey: ['student_id'],
  },
  {
    key: 'extra_enrollments',
    labelTh: 'ลงทะเบียนข้ามกลุ่ม (extra_enrollments)',
    labelEn: 'Extra Enrollments',
    descTh: 'นักศึกษาที่ลงทะเบียนเรียนซ้ำ/ตกค้างข้ามกลุ่ม ตารางส่วนตัวต้องไม่ชนกัน (H4)',
    descEn: 'Students enrolled in cross-group retake sections; personal timetable must be conflict-free (H4)',
    columns: ['student_id', 'section_id', 'subject_id', 'note'],
    requiredColumns: ['student_id', 'section_id', 'subject_id'],
    allowEmpty: true,
    primaryKey: ['student_id', 'section_id'],
  },
]

export const TABLE_KEYS = TABLE_SCHEMAS.map((t) => t.key)

export const TABLE_SCHEMA_MAP = Object.fromEntries(TABLE_SCHEMAS.map((t) => [t.key, t]))

export const HARD_RULES = [
  { id: 'H1', titleTh: 'ครูไม่สอนซ้อนคาบ', titleEn: 'No teacher double-booking', descTh: 'ครู 1 คนสอนได้ไม่เกิน 1 ตอนเรียนในคาบเดียวกัน', descEn: 'A teacher teaches at most one section per period.' },
  { id: 'H2', titleTh: 'ห้องไม่ใช้ซ้อนคาบ', titleEn: 'No room double-booking', descTh: 'ห้อง 1 ห้องใช้ได้ไม่เกิน 1 ตอนเรียนในคาบเดียวกัน', descEn: 'A room hosts at most one section per period.' },
  { id: 'H3', titleTh: 'กลุ่มเรียนไม่เรียนซ้อนคาบ', titleEn: 'No group double-booking', descTh: 'กลุ่มเรียน 1 กลุ่มเรียนได้ไม่เกิน 1 ตอนเรียนในคาบเดียวกัน', descEn: 'A group attends at most one section per period.' },
  { id: 'H4', titleTh: 'นักศึกษาข้ามกลุ่มไม่ชนคาบ', titleEn: 'No cross-group student clash', descTh: 'นักศึกษาที่ลงทะเบียนข้ามกลุ่ม (extra_enrollments) ต้องไม่มีคาบชนกัน', descEn: 'Students in extra_enrollments have no overlapping sessions.' },
  { id: 'H5', titleTh: 'ประเภทห้องตรงตามวิชา', titleEn: 'Room type matches section', descTh: 'ประเภทห้องต้องตรงกับ required_room_type ของตอนเรียน', descEn: 'Assigned room_type must equal required_room_type.' },
  { id: 'H6', titleTh: 'ความจุห้องเพียงพอ', titleEn: 'Sufficient room capacity', descTh: 'ความจุห้อง (capacity) >= total_students ของตอนเรียน', descEn: 'Room capacity must be >= total_students.' },
  { id: 'H7', titleTh: 'ไม่จัดในคาบครูไม่สะดวก', titleEn: 'Respect teacher unavailability', descTh: 'ห้ามจัดสอนในคาบที่ระบุใน teacher_unavailability', descEn: 'Never schedule during teacher_unavailability slots.' },
  { id: 'H8', titleTh: 'ไม่จัดในคาบที่ปิดใช้งาน', titleEn: 'Respect unavailable timeslots', descTh: 'ห้ามจัดในคาบที่ is_available = 0 (เช่น พุธ คาบ 7–8 กิจกรรมองค์การวิชาชีพ)', descEn: 'Never schedule on slots with is_available = 0.' },
  { id: 'H9', titleTh: 'คาบติดกันและไม่คร่อมพักเที่ยง', titleEn: 'Consecutive blocks & no lunch bridge', descTh: 'แต่ละช่วงใน block_pattern ต้องเป็นคาบติดกันในวันเดียวกัน และห้ามคร่อมพักกลางวัน (คาบ 4 → 5)', descEn: 'Each block runs consecutively on one day and never bridges lunch (P4 -> P5).' },
  { id: 'H10', titleTh: 'หลายช่วงต้องจัดคนละวัน', titleEn: 'Multi-meeting distinct days', descTh: 'ตอนเรียนที่มีหลายช่วง (เช่น 2+2) ต้องจัดคนละวัน', descEn: 'Sections with multiple blocks (e.g. 2+2) must be placed on different days.' },
  { id: 'H11', titleTh: 'ไม่เกินภาระสอนสูงสุดของครู', titleEn: 'Teacher daily & weekly caps', descTh: 'ครูสอนไม่เกิน max_periods_per_day และ max_periods_per_week', descEn: 'Teachers stay within max_periods_per_day and max_periods_per_week.' },
  { id: 'H12', titleTh: 'จัดครบทุกตอนเรียนและครบคาบ', titleEn: 'Complete schedule coverage', descTh: 'จัดครบทุกตอนเรียน ครบจำนวนคาบตาม periods_per_week', descEn: 'Every section is scheduled for all its periods_per_week.' },
]

export const SOFT_RULES = [
  { id: 'S1', titleTh: 'ลดคาบว่างคั่นกลางวันของกลุ่มเรียน', titleEn: 'Minimize group idle gaps', descTh: 'กลุ่มเรียนมีคาบว่างคั่นกลางวันน้อยที่สุด', descEn: 'Minimize idle periods between classes for each student group.', defaultWeight: 10 },
  { id: 'S2', titleTh: 'กระจายภาระสอนครูให้สม่ำเสมอ', titleEn: 'Balance teacher daily load', descTh: 'กระจายจำนวนคาบสอนของครูแต่ละวันให้สมดุล', descEn: 'Spread each teacher daily teaching load evenly across the week.', defaultWeight: 6 },
  { id: 'S3', titleTh: 'กลุ่มเรียนไม่เกิน 7 คาบ/วัน', titleEn: 'Max 7 periods/day per group', descTh: 'หลีกเลี่ยงการจัดให้กลุ่มเรียนใดเรียนเต็ม 8 คาบในวันเดียว', descEn: 'Prefer keeping each student group at <= 7 periods per day.', defaultWeight: 8 },
]

export const OUTPUT_CSV_COLUMNS = [
  'section_id',
  'meeting_no',
  'day',
  'start_period',
  'length',
  'room_id',
]

export function normalizeHeader(header) {
  return String(header || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
}

export function parseBlockPattern(pattern) {
  const clean = String(pattern || '').trim()
  if (!clean) return []
  const parts = clean.split('+').map((p) => Number(p.trim()))
  if (parts.some((n) => !Number.isInteger(n) || n <= 0)) return []
  return parts
}

export function parseGroupIds(groupIdsStr) {
  return String(groupIdsStr || '')
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Detect which of the 9 tables a set of headers (and optional sheet/file name) belongs to.
 * Header signature takes priority over filename so renamed files still auto-classify cleanly.
 */
export function detectTableType(headers = [], sourceHint = '') {
  const normSet = new Set(headers.map(normalizeHeader).filter(Boolean))
  let bestKey = ''
  let bestScore = 0

  for (const schema of TABLE_SCHEMAS) {
    const reqMatched = schema.requiredColumns.filter((col) => normSet.has(col)).length
    const allMatched = schema.columns.filter((col) => normSet.has(col)).length
    const reqRatio = reqMatched / schema.requiredColumns.length
    // Prioritize schemas where required columns match strongly
    if (reqRatio >= 0.75) {
      const extraDiff = Math.abs(normSet.size - schema.columns.length) * 0.05
      const score = reqRatio * 10 + allMatched - extraDiff
      if (score > bestScore) {
        bestScore = score
        bestKey = schema.key
      }
    }
  }

  if (bestKey) return bestKey

  // Fallback by normalized filename or sheet name if headers were partially missing
  const hint = normalizeHeader(sourceHint.replace(/\.(csv|xlsx|xls)$/i, ''))
  if (TABLE_SCHEMA_MAP[hint]) return hint
  for (const schema of TABLE_SCHEMAS) {
    if (hint.includes(schema.key)) return schema.key
  }
  return ''
}
