import { toRaw } from 'vue'
import { tr } from './preferences'
import { CANONICAL_DAYS, parseGroupIds, ROOM_TYPE_LABELS, TABLE_KEYS, TABLE_SCHEMA_MAP } from './schema'

export const TABLE_GROUPS = [
  {
    id: 'master',
    titleTh: 'ข้อมูลพื้นฐาน',
    titleEn: 'Master Data',
    keys: ['students', 'teachers', 'groups', 'rooms', 'subjects'],
  },
  {
    id: 'scheduling',
    titleTh: 'ข้อมูลการจัดตาราง',
    titleEn: 'Scheduling Data',
    keys: ['sections', 'extra_enrollments', 'teacher_unavailability', 'timeslots'],
  },
]

export const PRIMARY_TABLE_KEYS = ['students', 'teachers', 'groups', 'rooms', 'subjects']
export const SECONDARY_TABLE_KEYS = ['sections', 'extra_enrollments', 'teacher_unavailability', 'timeslots']

export const TABLE_FRIENDLY_NAMES = {
  students: { th: 'นักศึกษา', en: 'Students' },
  teachers: { th: 'ครูผู้สอน', en: 'Teachers' },
  groups: { th: 'กลุ่มเรียน', en: 'Student Groups' },
  rooms: { th: 'ห้องเรียน', en: 'Rooms' },
  subjects: { th: 'รายวิชา', en: 'Subjects' },
  sections: { th: 'ตอนเรียน', en: 'Sections' },
  extra_enrollments: { th: 'ลงทะเบียนข้ามกลุ่ม', en: 'Extra Enrollments' },
  teacher_unavailability: { th: 'เวลาที่ครูไม่สะดวก', en: 'Teacher Unavailability' },
  timeslots: { th: 'ช่วงเวลาเรียน', en: 'Timeslots' },
}

export const FIELD_LABELS = {
  student_id: { th: 'รหัสนักศึกษา', en: 'Student ID' },
  student_name: { th: 'ชื่อ-นามสกุล', en: 'Full Name' },
  group_id: { th: 'กลุ่มเรียน', en: 'Student Group' },
  group_name: { th: 'ชื่อกลุ่มเรียน', en: 'Group Name' },
  teacher_id: { th: 'รหัสครู', en: 'Teacher ID' },
  teacher_name: { th: 'ชื่อครูผู้สอน', en: 'Teacher Name' },
  department: { th: 'แผนกวิชา', en: 'Department' },
  max_periods_per_day: { th: 'คาบสูงสุด/วัน', en: 'Max Periods/Day' },
  max_periods_per_week: { th: 'คาบสูงสุด/สัปดาห์', en: 'Max Periods/Week' },
  room_id: { th: 'รหัสห้อง', en: 'Room ID' },
  room_name: { th: 'ชื่อห้องเรียน', en: 'Room Name' },
  room_type: { th: 'ประเภทห้อง', en: 'Room Type' },
  required_room_type: { th: 'ประเภทห้องที่ต้องการ', en: 'Required Room Type' },
  capacity: { th: 'ความจุ (ที่นั่ง)', en: 'Capacity' },
  building: { th: 'อาคาร', en: 'Building' },
  subject_id: { th: 'รหัสวิชา', en: 'Subject Code' },
  subject_name: { th: 'ชื่อวิชา', en: 'Subject Name' },
  theory: { th: 'ทฤษฎี (ชม.)', en: 'Theory' },
  practice: { th: 'ปฏิบัติ (ชม.)', en: 'Practice' },
  credits: { th: 'หน่วยกิต', en: 'Credits' },
  periods_per_week: { th: 'คาบ/สัปดาห์', en: 'Periods/Week' },
  block_pattern: { th: 'รูปแบบคาบ', en: 'Block Pattern' },
  level: { th: 'ระดับชั้น', en: 'Academic Level' },
  size: { th: 'จำนวนนักศึกษา', en: 'Group Size' },
  section_id: { th: 'รหัสตอนเรียน', en: 'Section ID' },
  group_ids: { th: 'กลุ่มเรียน', en: 'Student Groups' },
  total_students: { th: 'นักศึกษารวม', en: 'Total Students' },
  day: { th: 'วัน', en: 'Day' },
  day_order: { th: 'ลำดับวัน', en: 'Day Order' },
  period: { th: 'คาบที่', en: 'Period' },
  time: { th: 'ช่วงเวลา', en: 'Time Range' },
  is_available: { th: 'สถานะเปิดสอน', en: 'Availability' },
  note: { th: 'หมายเหตุ', en: 'Note' },
  reason: { th: 'เหตุผล', en: 'Reason' },
}

export const TABLE_PRIMARY_COLUMNS = {
  students: ['student_id', 'student_name', 'group_id'],
  teachers: ['teacher_id', 'teacher_name', 'department', 'max_periods_per_week'],
  groups: ['group_id', 'group_name', 'department', 'level', 'size'],
  rooms: ['room_id', 'room_name', 'room_type', 'capacity', 'building'],
  subjects: ['subject_id', 'subject_name', 'department', 'periods_per_week', 'room_type'],
  sections: ['section_id', 'subject_id', 'subject_name', 'teacher_id', 'group_ids', 'periods_per_week'],
  extra_enrollments: ['student_id', 'section_id', 'subject_id', 'note'],
  teacher_unavailability: ['teacher_id', 'day', 'period', 'reason'],
  timeslots: ['day', 'period', 'time', 'is_available', 'note'],
}

export const NUMERIC_COLUMNS = new Set([
  'max_periods_per_day',
  'max_periods_per_week',
  'capacity',
  'theory',
  'practice',
  'credits',
  'periods_per_week',
  'size',
  'total_students',
  'day_order',
  'period',
])

const SHORT_ROOM_TYPE_LABELS = {
  lecture: { th: 'ห้องทฤษฎี', en: 'Lecture' },
  computer_lab: { th: 'ห้องคอมพิวเตอร์', en: 'Computer Lab' },
  electrical_lab: { th: 'ห้องปฏิบัติการไฟฟ้า', en: 'Electrical Lab' },
  auto_workshop: { th: 'โรงฝึกยานยนต์', en: 'Auto Workshop' },
  hall: { th: 'ห้องบรรยายรวม', en: 'Lecture Hall' },
}

export function getTableFriendlyLabel(tableKey) {
  const entry = TABLE_FRIENDLY_NAMES[tableKey]
  if (entry) return tr(entry.th, entry.en)
  const schema = TABLE_SCHEMA_MAP[tableKey]
  return schema ? tr(schema.labelTh, schema.labelEn) : tableKey
}

export function getFieldLabel(col) {
  const entry = FIELD_LABELS[col]
  if (entry) return tr(entry.th, entry.en)
  return col
}

export function formatRoomTypeLabel(value) {
  const key = String(value || '').trim()
  if (!key) return '-'
  const short = SHORT_ROOM_TYPE_LABELS[key]
  if (short) return tr(short.th, short.en)
  const full = ROOM_TYPE_LABELS[key]
  if (full) return tr(full.th, full.en)
  return key
}

export function getSearchPlaceholder(tableKey) {
  switch (tableKey) {
    case 'students':
      return tr('ค้นหาชื่อหรือรหัสนักศึกษา...', 'Search student name or ID...')
    case 'teachers':
      return tr('ค้นหาชื่อหรือรหัสครู...', 'Search teacher name or ID...')
    case 'groups':
      return tr('ค้นหาชื่อหรือรหัสกลุ่มเรียน...', 'Search group name or ID...')
    case 'rooms':
      return tr('ค้นหาชื่อหรือรหัสห้อง...', 'Search room name or ID...')
    case 'subjects':
      return tr('ค้นหาชื่อหรือรหัสวิชา...', 'Search subject name or code...')
    case 'sections':
      return tr('ค้นหารหัสตอนเรียน วิชา ครู หรือกลุ่ม...', 'Search section, subject, teacher, or group...')
    case 'extra_enrollments':
      return tr('ค้นหานักศึกษา ตอนเรียน หรือวิชา...', 'Search student, section, or subject...')
    case 'teacher_unavailability':
      return tr('ค้นหาครู วัน หรือเหตุผล...', 'Search teacher, day, or reason...')
    case 'timeslots':
      return tr('ค้นหาวัน คาบ หรือหมายเหตุ...', 'Search day, period, or note...')
    default:
      return tr('ค้นหาข้อมูล...', 'Search records...')
  }
}

/**
 * Pure summary counter for any dataset tables snapshot (active or historical).
 */
export function computeDatasetSummaryCounts(tables) {
  const safe = tables || {}
  const sections = safe.sections?.rows || []
  const totalWeeklyPeriods = sections.reduce((sum, r) => sum + (Number(r.periods_per_week) || 0), 0)
  const loadedTables = TABLE_KEYS.filter((k) => Boolean(safe[k]?.loaded)).length
  return {
    loadedTables,
    totalTables: TABLE_KEYS.length,
    students: safe.students?.rows?.length || 0,
    teachers: safe.teachers?.rows?.length || 0,
    rooms: safe.rooms?.rows?.length || 0,
    subjects: safe.subjects?.rows?.length || 0,
    groups: safe.groups?.rows?.length || 0,
    sections: sections.length,
    extraEnrollments: safe.extra_enrollments?.rows?.length || 0,
    unavailability: safe.teacher_unavailability?.rows?.length || 0,
    timeslots: safe.timeslots?.rows?.length || 0,
    totalWeeklyPeriods,
  }
}

/**
 * Cached relationship maps built once per viewed dataset for O(1) readable formatting.
 */
export function buildLookupMaps(tables) {
  const safe = tables || {}
  const groupMap = new Map()
  for (const g of safe.groups?.rows || []) {
    const id = String(g.group_id || '').trim()
    if (id) groupMap.set(id, g)
  }
  const teacherMap = new Map()
  for (const t of safe.teachers?.rows || []) {
    const id = String(t.teacher_id || '').trim()
    if (id) teacherMap.set(id, t)
  }
  const subjectMap = new Map()
  for (const s of safe.subjects?.rows || []) {
    const id = String(s.subject_id || '').trim()
    if (id) subjectMap.set(id, s)
  }
  const studentMap = new Map()
  for (const st of safe.students?.rows || []) {
    const id = String(st.student_id || '').trim()
    if (id) studentMap.set(id, st)
  }
  const roomMap = new Map()
  for (const r of safe.rooms?.rows || []) {
    const id = String(r.room_id || '').trim()
    if (id) roomMap.set(id, r)
  }
  const sectionMap = new Map()
  for (const sec of safe.sections?.rows || []) {
    const id = String(sec.section_id || '').trim()
    if (id) sectionMap.set(id, sec)
  }
  return { groupMap, teacherMap, subjectMap, studentMap, roomMap, sectionMap }
}

/**
 * Format a cell value with human-readable relationship names where available.
 */
export function formatCellDisplay(tableKey, col, row, lookups) {
  const raw = String(row?.[col] ?? '').trim()
  if (!raw) return '-'

  if (col === 'room_type' || col === 'required_room_type') {
    return formatRoomTypeLabel(raw)
  }
  if (col === 'is_available') {
    return raw === '0' ? tr('ปิดใช้งาน', 'Closed') : tr('เปิดสอน', 'Available')
  }
  if (col === 'group_id' && tableKey === 'students') {
    const grp = lookups?.groupMap?.get(raw)
    return grp?.group_name ? `${grp.group_name}` : raw
  }
  if (col === 'group_ids' && tableKey === 'sections') {
    const ids = parseGroupIds(raw)
    return ids
      .map((gid) => {
        const grp = lookups?.groupMap?.get(gid)
        return grp?.group_name || gid
      })
      .join(', ')
  }
  if (col === 'teacher_id' && tableKey !== 'teachers') {
    const teacher = lookups?.teacherMap?.get(raw)
    return teacher?.teacher_name ? `${teacher.teacher_name} (${raw})` : raw
  }
  if (col === 'student_id' && tableKey === 'extra_enrollments') {
    const st = lookups?.studentMap?.get(raw)
    return st?.student_name ? `${st.student_name} (${raw})` : raw
  }
  if (col === 'subject_id' && tableKey === 'extra_enrollments') {
    const subj = lookups?.subjectMap?.get(raw)
    return subj?.subject_name ? `${raw} ${subj.subject_name}` : raw
  }
  if (col === 'period') {
    return tr(`คาบ ${raw}`, `P${raw}`)
  }
  if (col === 'capacity' || col === 'size' || col === 'total_students') {
    const n = Number(raw)
    return Number.isFinite(n) ? n.toLocaleString() : raw
  }
  return raw
}

/**
 * Build contextual filter options strictly from real existing values in the viewed dataset.
 */
export function getContextualFilterDefs(tableKey, tables, lookups) {
  const rows = tables?.[tableKey]?.rows || []
  if (rows.length === 0) return []

  const uniqueSorted = (values) =>
    Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'th'),
    )

  if (tableKey === 'students') {
    const defs = []
    const groupIds = uniqueSorted(rows.map((r) => r.group_id))
    if (groupIds.length > 0) {
      defs.push({
        id: 'group_id',
        label: tr('กลุ่มเรียน', 'Group'),
        options: groupIds.map((gid) => {
          const g = lookups?.groupMap?.get(gid)
          return { value: gid, label: g?.group_name ? `${g.group_name} (${gid})` : gid }
        }),
        match: (row, val) => String(row.group_id || '').trim() === val,
      })
    }
    const levels = uniqueSorted(
      rows.map((r) => lookups?.groupMap?.get(String(r.group_id || '').trim())?.level),
    )
    if (levels.length > 0) {
      defs.push({
        id: 'level',
        label: tr('ระดับชั้น', 'Level'),
        options: levels.map((lv) => ({ value: lv, label: lv })),
        match: (row, val) =>
          String(lookups?.groupMap?.get(String(row.group_id || '').trim())?.level || '').trim() === val,
      })
    }
    return defs
  }

  if (tableKey === 'teachers') {
    const depts = uniqueSorted(rows.map((r) => r.department))
    if (depts.length === 0) return []
    return [
      {
        id: 'department',
        label: tr('แผนกวิชา', 'Department'),
        options: depts.map((d) => ({ value: d, label: d })),
        match: (row, val) => String(row.department || '').trim() === val,
      },
    ]
  }

  if (tableKey === 'groups') {
    const defs = []
    const depts = uniqueSorted(rows.map((r) => r.department))
    if (depts.length > 0) {
      defs.push({
        id: 'department',
        label: tr('แผนกวิชา', 'Department'),
        options: depts.map((d) => ({ value: d, label: d })),
        match: (row, val) => String(row.department || '').trim() === val,
      })
    }
    const levels = uniqueSorted(rows.map((r) => r.level))
    if (levels.length > 0) {
      defs.push({
        id: 'level',
        label: tr('ระดับชั้น', 'Level'),
        options: levels.map((lv) => ({ value: lv, label: lv })),
        match: (row, val) => String(row.level || '').trim() === val,
      })
    }
    return defs
  }

  if (tableKey === 'rooms') {
    const defs = []
    const types = uniqueSorted(rows.map((r) => r.room_type))
    if (types.length > 0) {
      defs.push({
        id: 'room_type',
        label: tr('ประเภทห้อง', 'Room Type'),
        options: types.map((t) => ({ value: t, label: formatRoomTypeLabel(t) })),
        match: (row, val) => String(row.room_type || '').trim() === val,
      })
    }
    const caps = rows.map((r) => Number(r.capacity)).filter((n) => Number.isFinite(n) && n > 0)
    if (caps.length > 0) {
      defs.push({
        id: 'capacity_range',
        label: tr('ความจุห้อง', 'Capacity'),
        options: [
          { value: 'small', label: tr('น้อยกว่า 30 ที่นั่ง', 'Under 30 seats') },
          { value: 'medium', label: tr('30–49 ที่นั่ง', '30–49 seats') },
          { value: 'large', label: tr('50 ที่นั่งขึ้นไป', '50+ seats') },
        ],
        match: (row, val) => {
          const c = Number(row.capacity)
          if (!Number.isFinite(c)) return false
          if (val === 'small') return c < 30
          if (val === 'medium') return c >= 30 && c < 50
          if (val === 'large') return c >= 50
          return true
        },
      })
    }
    return defs
  }

  if (tableKey === 'subjects') {
    const defs = []
    const depts = uniqueSorted(rows.map((r) => r.department))
    if (depts.length > 0) {
      defs.push({
        id: 'department',
        label: tr('แผนกวิชา', 'Department'),
        options: depts.map((d) => ({ value: d, label: d })),
        match: (row, val) => String(row.department || '').trim() === val,
      })
    }
    const types = uniqueSorted(rows.map((r) => r.room_type))
    if (types.length > 0) {
      defs.push({
        id: 'room_type',
        label: tr('ประเภทห้อง', 'Room Type'),
        options: types.map((t) => ({ value: t, label: formatRoomTypeLabel(t) })),
        match: (row, val) => String(row.room_type || '').trim() === val,
      })
    }
    const periods = Array.from(
      new Set(rows.map((r) => Number(r.periods_per_week)).filter((n) => Number.isFinite(n) && n > 0)),
    ).sort((a, b) => a - b)
    if (periods.length > 1) {
      defs.push({
        id: 'periods_per_week',
        label: tr('คาบ/สัปดาห์', 'Periods/Wk'),
        options: periods.map((p) => ({ value: String(p), label: tr(`${p} คาบ/สัปดาห์`, `${p} periods/wk`) })),
        match: (row, val) => String(Number(row.periods_per_week)) === val,
      })
    }
    return defs
  }

  if (tableKey === 'sections') {
    const defs = []
    const types = uniqueSorted(rows.map((r) => r.required_room_type))
    if (types.length > 0) {
      defs.push({
        id: 'required_room_type',
        label: tr('ประเภทห้อง', 'Room Type'),
        options: types.map((t) => ({ value: t, label: formatRoomTypeLabel(t) })),
        match: (row, val) => String(row.required_room_type || '').trim() === val,
      })
    }
    const teacherIds = uniqueSorted(rows.map((r) => r.teacher_id))
    if (teacherIds.length > 0) {
      defs.push({
        id: 'teacher_id',
        label: tr('ครูผู้สอน', 'Teacher'),
        options: teacherIds.map((tid) => {
          const t = lookups?.teacherMap?.get(tid)
          return { value: tid, label: t?.teacher_name ? `${t.teacher_name} (${tid})` : tid }
        }),
        match: (row, val) => String(row.teacher_id || '').trim() === val,
      })
    }
    return defs
  }

  if (tableKey === 'extra_enrollments') {
    const subjIds = uniqueSorted(rows.map((r) => r.subject_id))
    if (subjIds.length === 0) return []
    return [
      {
        id: 'subject_id',
        label: tr('รายวิชา', 'Subject'),
        options: subjIds.map((sid) => {
          const s = lookups?.subjectMap?.get(sid)
          return { value: sid, label: s?.subject_name ? `${sid} ${s.subject_name}` : sid }
        }),
        match: (row, val) => String(row.subject_id || '').trim() === val,
      },
    ]
  }

  if (tableKey === 'teacher_unavailability') {
    const defs = []
    const days = uniqueSorted(rows.map((r) => r.day))
    if (days.length > 0) {
      defs.push({
        id: 'day',
        label: tr('วัน', 'Day'),
        options: days
          .sort((a, b) => CANONICAL_DAYS.indexOf(a) - CANONICAL_DAYS.indexOf(b))
          .map((d) => ({ value: d, label: d })),
        match: (row, val) => String(row.day || '').trim() === val,
      })
    }
    const teacherIds = uniqueSorted(rows.map((r) => r.teacher_id))
    if (teacherIds.length > 0) {
      defs.push({
        id: 'teacher_id',
        label: tr('ครูผู้สอน', 'Teacher'),
        options: teacherIds.map((tid) => {
          const t = lookups?.teacherMap?.get(tid)
          return { value: tid, label: t?.teacher_name ? `${t.teacher_name} (${tid})` : tid }
        }),
        match: (row, val) => String(row.teacher_id || '').trim() === val,
      })
    }
    return defs
  }

  if (tableKey === 'timeslots') {
    const defs = []
    const days = uniqueSorted(rows.map((r) => r.day))
    if (days.length > 0) {
      defs.push({
        id: 'day',
        label: tr('วัน', 'Day'),
        options: days
          .sort((a, b) => CANONICAL_DAYS.indexOf(a) - CANONICAL_DAYS.indexOf(b))
          .map((d) => ({ value: d, label: d })),
        match: (row, val) => String(row.day || '').trim() === val,
      })
    }
    defs.push({
      id: 'is_available',
      label: tr('สถานะ', 'Status'),
      options: [
        { value: '1', label: tr('เปิดสอน', 'Available') },
        { value: '0', label: tr('ปิดใช้งาน', 'Closed') },
      ],
      match: (row, val) => (String(row.is_available).trim() === '0' ? '0' : '1') === val,
    })
    return defs
  }

  return []
}

/**
 * Foreign-key dependencies when selectively copying tables to a new semester
 * (Preserved for shared components such as NewSemesterModal).
 */
export const SEMESTER_DEPENDENCIES = {
  students: ['groups'],
  sections: ['subjects', 'teachers', 'groups'],
  extra_enrollments: ['students', 'sections', 'subjects'],
  teacher_unavailability: ['teachers'],
}

export function checkSemesterCopyDependencies(selectedKeys = []) {
  const selected = new Set(selectedKeys)
  const missing = []
  const missingRequiredSet = new Set()

  for (const key of selected) {
    const deps = SEMESTER_DEPENDENCIES[key] || []
    const unpicked = deps.filter((d) => !selected.has(d))
    if (unpicked.length > 0) {
      for (const u of unpicked) missingRequiredSet.add(u)
      missing.push({
        tableKey: key,
        requires: unpicked,
        messageTh: `ตาราง "${TABLE_FRIENDLY_NAMES[key]?.th || key}" ต้องอ้างอิงข้อมูลจาก ${unpicked.map((u) => TABLE_FRIENDLY_NAMES[u]?.th || u).join(', ')}`,
        messageEn: `"${TABLE_FRIENDLY_NAMES[key]?.en || key}" depends on ${unpicked.map((u) => TABLE_FRIENDLY_NAMES[u]?.en || u).join(', ')}.`,
      })
    }
  }

  return {
    valid: missing.length === 0,
    issues: missing,
    suggestedAdditions: Array.from(missingRequiredSet),
  }
}

/**
 * Primary display title & subtitle for a record in global search / mobile lists / details drawer.
 */
export function describeRecord(tableKey, row = {}, lookups = null) {
  switch (tableKey) {
    case 'students': {
      const gid = String(row.group_id || '').trim()
      const g = lookups?.groupMap?.get(gid)
      return {
        primary: row.student_name || row.student_id || '-',
        secondary: [row.student_id, g?.group_name || gid].filter(Boolean).join(' · '),
      }
    }
    case 'teachers':
      return {
        primary: row.teacher_name || row.teacher_id || '-',
        secondary: [row.teacher_id, row.department].filter(Boolean).join(' · '),
      }
    case 'groups':
      return {
        primary: row.group_name || row.group_id || '-',
        secondary: [row.group_id, row.department, row.size ? tr(`${row.size} คน`, `${row.size} students`) : '']
          .filter(Boolean)
          .join(' · '),
      }
    case 'rooms':
      return {
        primary: row.room_name ? `${row.room_id} — ${row.room_name}` : row.room_id || '-',
        secondary: [
          formatRoomTypeLabel(row.room_type),
          row.capacity ? tr(`${row.capacity} ที่นั่ง`, `${row.capacity} seats`) : '',
          row.building,
        ]
          .filter(Boolean)
          .join(' · '),
      }
    case 'subjects':
      return {
        primary: row.subject_name ? `${row.subject_id} ${row.subject_name}` : row.subject_id || '-',
        secondary: [
          row.department,
          row.periods_per_week ? tr(`${row.periods_per_week} คาบ/สัปดาห์`, `${row.periods_per_week} periods/wk`) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      }
    case 'sections': {
      const teacher = lookups?.teacherMap?.get(String(row.teacher_id || '').trim())
      return {
        primary: row.section_id ? `${row.section_id} — ${row.subject_name || row.subject_id}` : '-',
        secondary: [teacher?.teacher_name || row.teacher_id, row.group_ids, formatRoomTypeLabel(row.required_room_type)]
          .filter(Boolean)
          .join(' · '),
      }
    }
    case 'extra_enrollments': {
      const st = lookups?.studentMap?.get(String(row.student_id || '').trim())
      return {
        primary: `${st?.student_name || row.student_id || '-'} → ${row.section_id || '-'}`,
        secondary: [row.student_id, row.subject_id, row.note].filter(Boolean).join(' · '),
      }
    }
    case 'teacher_unavailability': {
      const teacher = lookups?.teacherMap?.get(String(row.teacher_id || '').trim())
      return {
        primary: `${teacher?.teacher_name || row.teacher_id || '-'} · ${row.day || ''} ${tr(`คาบ ${row.period || ''}`, `P${row.period || ''}`)}`,
        secondary: [row.teacher_id, row.reason].filter(Boolean).join(' · '),
      }
    }
    case 'timeslots':
      return {
        primary: `${row.day || '-'} · ${tr(`คาบ ${row.period || ''}`, `P${row.period || ''}`)}`,
        secondary: [
          row.time,
          String(row.is_available) === '0' ? tr('ปิดใช้งาน', 'Closed') : tr('เปิดสอน', 'Available'),
          row.note,
        ]
          .filter(Boolean)
          .join(' · '),
      }
    default:
      return { primary: Object.values(row)[0] || '-', secondary: '' }
  }
}

/**
 * Global search across all 9 tables, grouped by entity type.
 * Searches both raw values and resolved relationship names (e.g. group name or teacher name).
 */
export function searchAcrossAllTables(tables, query, maxPerTable = 6, lookups = null) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return { totalMatches: 0, groups: [] }

  const resolvedLookups = lookups || buildLookupMaps(tables)
  const allKeys = TABLE_GROUPS.flatMap((g) => g.keys)
  const groups = []
  let totalMatches = 0

  for (const key of allKeys) {
    const rows = tables?.[key]?.rows || []
    const cols = TABLE_SCHEMA_MAP[key]?.columns || []
    const matches = []
    let tableMatchCount = 0

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]
      const desc = describeRecord(key, row, resolvedLookups)
      const hit =
        cols.some((col) => String(row?.[col] ?? '').toLowerCase().includes(q)) ||
        desc.primary.toLowerCase().includes(q) ||
        desc.secondary.toLowerCase().includes(q)
      if (hit) {
        tableMatchCount += 1
        if (matches.length < maxPerTable) {
          matches.push({
            tableKey: key,
            rowRef: toRaw(row),
            rowIndex: i,
            primary: desc.primary,
            secondary: desc.secondary,
          })
        }
      }
    }

    if (tableMatchCount > 0) {
      totalMatches += tableMatchCount
      groups.push({
        tableKey: key,
        total: tableMatchCount,
        items: matches,
      })
    }
  }

  return { totalMatches, groups }
}

/**
 * Build complete read-only record details including general fields & real related academic info.
 * Only includes schedule slots when matchingSchedule belongs to the currently viewed dataset & version.
 */
export function computeReadOnlyRecordDetails(tableKey, row, tables, matchingSchedule = null, lookups = null) {
  if (!row || !tables) return null
  const maps = lookups || buildLookupMaps(tables)
  const schema = TABLE_SCHEMA_MAP[tableKey]
  const cols = schema?.columns || Object.keys(row)
  const desc = describeRecord(tableKey, row, maps)

  const generalFields = cols.map((col) => ({
    key: col,
    label: getFieldLabel(col),
    value: formatCellDisplay(tableKey, col, row, maps),
    raw: String(row?.[col] ?? '').trim(),
  }))

  const sections = tables.sections?.rows || []
  const students = tables.students?.rows || []
  const extraEnrollments = tables.extra_enrollments?.rows || []
  const unavail = tables.teacher_unavailability?.rows || []
  const entries = Array.isArray(matchingSchedule?.entries) ? matchingSchedule.entries : []

  const formatSlot = (e) => {
    const endP = Number(e.start_period) + Number(e.length) - 1
    const periodText =
      Number(e.length) > 1
        ? tr(`คาบ ${e.start_period}–${endP}`, `P${e.start_period}–${endP}`)
        : tr(`คาบ ${e.start_period}`, `P${e.start_period}`)
    return `${e.day} ${periodText}`
  }

  let stats = []
  let relatedLists = []

  if (tableKey === 'students') {
    const sid = String(row.student_id || '').trim()
    const gid = String(row.group_id || '').trim()
    const groupObj = maps.groupMap.get(gid)
    const groupSections = sections.filter((s) => parseGroupIds(s.group_ids).includes(gid))
    const myExtras = extraEnrollments.filter((e) => String(e.student_id || '').trim() === sid)
    const sectionIdSet = new Set([
      ...groupSections.map((s) => String(s.section_id || '').trim()),
      ...myExtras.map((e) => String(e.section_id || '').trim()),
    ])
    const myScheduled = entries.filter((e) => sectionIdSet.has(String(e.section_id || '').trim()))
    const totalPeriods = groupSections.reduce((sum, s) => sum + (Number(s.periods_per_week) || 0), 0)

    stats = [
      { label: tr('กลุ่มเรียนหลัก', 'Primary Group'), value: groupObj?.group_name || gid || '-' },
      { label: tr('วิชาในกลุ่มเรียน', 'Registered Subjects'), value: groupSections.length.toLocaleString() },
      { label: tr('ลงทะเบียนข้ามกลุ่ม', 'Extra Enrollments'), value: myExtras.length.toLocaleString() },
      { label: tr('คาบเรียน/สัปดาห์', 'Weekly Periods'), value: totalPeriods.toLocaleString() },
    ]
    relatedLists = [
      {
        title: tr('รายวิชาที่ลงทะเบียนเรียน', 'Registered Subjects'),
        emptyText: tr('ไม่พบรายวิชาในกลุ่มเรียนนี้', 'No registered subjects found for this group.'),
        items: groupSections.map((s) => {
          const subj = maps.subjectMap.get(String(s.subject_id || '').trim())
          const t = maps.teacherMap.get(String(s.teacher_id || '').trim())
          return {
            primary: `${s.subject_id} ${subj?.subject_name || s.subject_name || ''}`.trim(),
            secondary: [s.section_id, t?.teacher_name || s.teacher_id, s.periods_per_week ? tr(`${s.periods_per_week} คาบ/สัปดาห์`, `${s.periods_per_week} p/wk`) : ''].filter(Boolean).join(' · '),
          }
        }),
      },
      {
        title: tr('รายวิชาลงทะเบียนข้ามกลุ่ม', 'Additional Enrollments'),
        emptyText: tr('ไม่มีการลงทะเบียนข้ามกลุ่ม', 'No additional cross-group enrollments.'),
        items: myExtras.map((e) => {
          const subj = maps.subjectMap.get(String(e.subject_id || '').trim())
          return {
            primary: `${e.subject_id} ${subj?.subject_name || ''}`.trim(),
            secondary: [e.section_id, e.note].filter(Boolean).join(' · '),
          }
        }),
      },
      {
        title: tr('ตารางเรียนที่จัดแล้ว', 'Scheduled Sessions'),
        emptyText: matchingSchedule
          ? tr('ไม่พบคาบเรียนในตารางสอนของชุดข้อมูลนี้', 'No scheduled sessions for this student.')
          : tr('ยังไม่มีตารางสอนสำหรับชุดข้อมูลนี้', 'No schedule generated for this dataset.'),
        items: myScheduled.map((e) => {
          const sec = maps.sectionMap.get(String(e.section_id || '').trim())
          return {
            primary: `${formatSlot(e)} · ${sec?.subject_name || sec?.subject_id || e.section_id}`,
            secondary: [e.section_id, tr(`ห้อง ${e.room_id}`, `Room ${e.room_id}`)].filter(Boolean).join(' · '),
          }
        }),
      },
    ]
  } else if (tableKey === 'teachers') {
    const tid = String(row.teacher_id || '').trim()
    const mySections = sections.filter((s) => String(s.teacher_id || '').trim() === tid)
    const totalPeriods = mySections.reduce((sum, s) => sum + (Number(s.periods_per_week) || 0), 0)
    const groupSet = new Set()
    const uniqueSubjects = new Map()
    for (const s of mySections) {
      for (const gid of parseGroupIds(s.group_ids)) groupSet.add(gid)
      const subId = String(s.subject_id || '').trim()
      if (subId && !uniqueSubjects.has(subId)) {
        const subj = maps.subjectMap.get(subId)
        uniqueSubjects.set(subId, subj?.subject_name || s.subject_name || subId)
      }
    }
    const myUnavail = unavail.filter((u) => String(u.teacher_id || '').trim() === tid)
    const myScheduled = entries.filter((e) => {
      const sec = maps.sectionMap.get(String(e.section_id || '').trim())
      return sec && String(sec.teacher_id || '').trim() === tid
    })

    stats = [
      { label: tr('จำนวนคาบ/สัปดาห์', 'Teaching Periods'), value: tr(`${totalPeriods} คาบ`, `${totalPeriods} periods`) },
      { label: tr('จำนวนวิชา', 'Assigned Subjects'), value: uniqueSubjects.size.toLocaleString() },
      { label: tr('กลุ่มเรียนที่สอน', 'Student Groups'), value: groupSet.size.toLocaleString() },
      { label: tr('คาบไม่สะดวก', 'Unavailable Slots'), value: myUnavail.length.toLocaleString() },
    ]
    relatedLists = [
      {
        title: tr('รายวิชาที่รับผิดชอบ', 'Assigned Subjects'),
        emptyText: tr('ยังไม่มีรายวิชาที่รับผิดชอบ', 'No assigned subjects.'),
        items: Array.from(uniqueSubjects.entries()).map(([subId, subName]) => {
          const secs = mySections.filter((s) => String(s.subject_id || '').trim() === subId)
          const p = secs.reduce((sum, s) => sum + (Number(s.periods_per_week) || 0), 0)
          return {
            primary: `${subId} ${subName}`.trim(),
            secondary: tr(`${secs.length} ตอนเรียน · ${p} คาบ/สัปดาห์`, `${secs.length} section(s) · ${p} periods/wk`),
          }
        }),
      },
      {
        title: tr('กลุ่มเรียนที่สอน', 'Assigned Student Groups'),
        emptyText: tr('ยังไม่มีกลุ่มเรียนที่รับผิดชอบ', 'No assigned student groups.'),
        items: Array.from(groupSet).map((gid) => {
          const g = maps.groupMap.get(gid)
          return {
            primary: g?.group_name || gid,
            secondary: [gid, g?.department, g?.size ? tr(`${g.size} คน`, `${g.size} students`) : ''].filter(Boolean).join(' · '),
          }
        }),
      },
      {
        title: tr('ช่วงเวลาไม่สะดวกสอน', 'Unavailable Periods'),
        emptyText: tr('ไม่มีช่วงเวลาที่ไม่สะดวกสอน', 'No unavailable periods recorded.'),
        items: myUnavail.map((u) => ({
          primary: `${u.day} ${tr(`คาบ ${u.period}`, `P${u.period}`)}`,
          secondary: u.reason || '',
        })),
      },
      {
        title: tr('ตารางสอนในชุดข้อมูลนี้', 'Scheduled Teaching Slots'),
        emptyText: matchingSchedule
          ? tr('ยังไม่มีคาบสอนในตารางของชุดข้อมูลนี้', 'No scheduled slots found for this teacher.')
          : tr('ยังไม่มีตารางสอนสำหรับชุดข้อมูลนี้', 'No schedule generated for this dataset.'),
        items: myScheduled.map((e) => {
          const sec = maps.sectionMap.get(String(e.section_id || '').trim())
          return {
            primary: `${formatSlot(e)} · ${sec?.subject_name || e.section_id}`,
            secondary: [sec?.group_ids, tr(`ห้อง ${e.room_id}`, `Room ${e.room_id}`)].filter(Boolean).join(' · '),
          }
        }),
      },
    ]
  } else if (tableKey === 'rooms') {
    const rid = String(row.room_id || '').trim()
    const myScheduled = entries.filter((e) => String(e.room_id || '').trim() === rid)
    const usedPeriods = myScheduled.reduce((sum, e) => sum + (Number(e.length) || 0), 0)
    const compatibleSections = sections.filter(
      (s) =>
        String(s.required_room_type || '').trim() === String(row.room_type || '').trim() &&
        Number(s.total_students || 0) <= Number(row.capacity || 0),
    )

    stats = [
      { label: tr('ความจุ', 'Capacity'), value: tr(`${Number(row.capacity || 0).toLocaleString()} ที่นั่ง`, `${Number(row.capacity || 0).toLocaleString()} seats`) },
      { label: tr('ประเภทห้อง', 'Room Type'), value: formatRoomTypeLabel(row.room_type) },
      { label: tr('คาบที่ใช้งานจริง', 'Scheduled Usage'), value: tr(`${usedPeriods} คาบ/สัปดาห์`, `${usedPeriods} periods/wk`) },
      { label: tr('ตอนเรียนที่รองรับได้', 'Compatible Sections'), value: compatibleSections.length.toLocaleString() },
    ]
    relatedLists = [
      {
        title: tr('การใช้งานห้องตามตารางสอน', 'Scheduled Classes in This Room'),
        emptyText: matchingSchedule
          ? tr('ยังไม่มีคาบเรียนที่จัดลงห้องนี้', 'No classes scheduled in this room.')
          : tr('ยังไม่มีตารางสอนสำหรับชุดข้อมูลนี้', 'No schedule generated for this dataset.'),
        items: myScheduled.map((e) => {
          const sec = maps.sectionMap.get(String(e.section_id || '').trim())
          const t = sec ? maps.teacherMap.get(String(sec.teacher_id || '').trim()) : null
          return {
            primary: `${formatSlot(e)} · ${sec?.subject_name || e.section_id}`,
            secondary: [e.section_id, t?.teacher_name || sec?.teacher_id, sec?.group_ids].filter(Boolean).join(' · '),
          }
        }),
      },
    ]
  } else if (tableKey === 'subjects') {
    const subId = String(row.subject_id || '').trim()
    const mySections = sections.filter((s) => String(s.subject_id || '').trim() === subId)
    const teacherIds = Array.from(new Set(mySections.map((s) => String(s.teacher_id || '').trim()).filter(Boolean)))
    const groupIds = Array.from(new Set(mySections.flatMap((s) => parseGroupIds(s.group_ids))))

    stats = [
      { label: tr('คาบ/สัปดาห์', 'Weekly Periods'), value: String(row.periods_per_week || '0') },
      { label: tr('ตอนเรียนที่เปิดสอน', 'Sections'), value: mySections.length.toLocaleString() },
      { label: tr('ครูผู้สอน', 'Assigned Teachers'), value: teacherIds.length.toLocaleString() },
      { label: tr('กลุ่มเรียนที่เรียน', 'Assigned Groups'), value: groupIds.length.toLocaleString() },
    ]
    relatedLists = [
      {
        title: tr('ครูผู้สอนรายวิชานี้', 'Assigned Teachers'),
        emptyText: tr('ยังไม่มีครูผู้สอนที่ได้รับมอบหมาย', 'No assigned teachers.'),
        items: teacherIds.map((tid) => {
          const t = maps.teacherMap.get(tid)
          const count = mySections.filter((s) => String(s.teacher_id || '').trim() === tid).length
          return {
            primary: t?.teacher_name || tid,
            secondary: [tid, t?.department, tr(`${count} ตอนเรียน`, `${count} section(s)`)].filter(Boolean).join(' · '),
          }
        }),
      },
      {
        title: tr('กลุ่มเรียนที่เรียนรายวิชานี้', 'Assigned Student Groups'),
        emptyText: tr('ยังไม่มีกลุ่มเรียนในรายวิชานี้', 'No student groups assigned.'),
        items: groupIds.map((gid) => {
          const g = maps.groupMap.get(gid)
          return {
            primary: g?.group_name || gid,
            secondary: [gid, g?.department, g?.level].filter(Boolean).join(' · '),
          }
        }),
      },
    ]
  } else if (tableKey === 'groups') {
    const gid = String(row.group_id || '').trim()
    const members = students.filter((st) => String(st.group_id || '').trim() === gid)
    const mySections = sections.filter((s) => parseGroupIds(s.group_ids).includes(gid))
    const totalPeriods = mySections.reduce((sum, s) => sum + (Number(s.periods_per_week) || 0), 0)
    const teacherIds = Array.from(new Set(mySections.map((s) => String(s.teacher_id || '').trim()).filter(Boolean)))

    stats = [
      { label: tr('นักศึกษาในรายชื่อ', 'Total Students'), value: (members.length || Number(row.size || 0)).toLocaleString() },
      { label: tr('รายวิชาที่เรียน', 'Assigned Subjects'), value: mySections.length.toLocaleString() },
      { label: tr('ครูผู้สอน', 'Assigned Teachers'), value: teacherIds.length.toLocaleString() },
      { label: tr('รวมคาบ/สัปดาห์', 'Weekly Periods'), value: totalPeriods.toLocaleString() },
    ]
    relatedLists = [
      {
        title: tr('รายวิชาและตอนเรียนของกลุ่มนี้', 'Assigned Subjects & Sections'),
        emptyText: tr('ยังไม่มีตอนเรียนของกลุ่มนี้', 'No sections assigned to this group.'),
        items: mySections.map((s) => {
          const subj = maps.subjectMap.get(String(s.subject_id || '').trim())
          const t = maps.teacherMap.get(String(s.teacher_id || '').trim())
          return {
            primary: `${s.subject_id} ${subj?.subject_name || s.subject_name || ''}`.trim(),
            secondary: [s.section_id, t?.teacher_name || s.teacher_id, tr(`${s.periods_per_week} คาบ/สัปดาห์`, `${s.periods_per_week} p/wk`)].filter(Boolean).join(' · '),
          }
        }),
      },
      {
        title: tr('ครูผู้สอนของกลุ่มนี้', 'Assigned Teachers'),
        emptyText: tr('ยังไม่มีครูผู้สอนของกลุ่มนี้', 'No teachers assigned.'),
        items: teacherIds.map((tid) => {
          const t = maps.teacherMap.get(tid)
          return {
            primary: t?.teacher_name || tid,
            secondary: [tid, t?.department].filter(Boolean).join(' · '),
          }
        }),
      },
    ]
  } else if (tableKey === 'sections') {
    const secId = String(row.section_id || '').trim()
    const teacher = maps.teacherMap.get(String(row.teacher_id || '').trim())
    const groupIds = parseGroupIds(row.group_ids)
    const myScheduled = entries.filter((e) => String(e.section_id || '').trim() === secId)
    const extraStudents = extraEnrollments.filter((e) => String(e.section_id || '').trim() === secId)

    stats = [
      { label: tr('ครูผู้สอน', 'Teacher'), value: teacher?.teacher_name || row.teacher_id || '-' },
      { label: tr('นักศึกษารวม', 'Students'), value: Number(row.total_students || 0).toLocaleString() },
      { label: tr('รูปแบบคาบ', 'Block Pattern'), value: row.block_pattern || '-' },
      { label: tr('ลงข้ามกลุ่มเพิ่ม', 'Extra Students'), value: extraStudents.length.toLocaleString() },
    ]
    relatedLists = [
      {
        title: tr('กลุ่มเรียนในตอนเรียนนี้', 'Student Groups'),
        emptyText: tr('ไม่พบข้อมูลกลุ่มเรียน', 'No groups linked.'),
        items: groupIds.map((gid) => {
          const g = maps.groupMap.get(gid)
          return {
            primary: g?.group_name || gid,
            secondary: [gid, g?.department, g?.size ? tr(`${g.size} คน`, `${g.size} students`) : ''].filter(Boolean).join(' · '),
          }
        }),
      },
      {
        title: tr('ตารางเรียนที่จัดแล้ว', 'Scheduled Time Slots'),
        emptyText: matchingSchedule
          ? tr('ยังไม่ได้จัดลงตารางในชุดข้อมูลนี้', 'Not yet scheduled in this dataset.')
          : tr('ยังไม่มีตารางสอนสำหรับชุดข้อมูลนี้', 'No schedule generated for this dataset.'),
        items: myScheduled.map((e) => ({
          primary: formatSlot(e),
          secondary: tr(`ห้อง ${e.room_id}`, `Room ${e.room_id}`),
        })),
      },
    ]
  } else if (tableKey === 'extra_enrollments') {
    const st = maps.studentMap.get(String(row.student_id || '').trim())
    const sec = maps.sectionMap.get(String(row.section_id || '').trim())
    const subj = maps.subjectMap.get(String(row.subject_id || '').trim())
    const t = sec ? maps.teacherMap.get(String(sec.teacher_id || '').trim()) : null

    stats = [
      { label: tr('นักศึกษา', 'Student'), value: st?.student_name || row.student_id || '-' },
      { label: tr('กลุ่มหลัก', 'Primary Group'), value: st?.group_id || '-' },
      { label: tr('ตอนเรียนที่ลงเพิ่ม', 'Target Section'), value: row.section_id || '-' },
      { label: tr('ครูผู้สอน', 'Teacher'), value: t?.teacher_name || sec?.teacher_id || '-' },
    ]
    relatedLists = [
      {
        title: tr('รายละเอียดรายวิชาที่ลงเพิ่ม', 'Target Subject Details'),
        emptyText: tr('ไม่พบข้อมูลรายวิชา', 'Subject details unavailable.'),
        items: subj
          ? [
              {
                primary: `${subj.subject_id} ${subj.subject_name}`,
                secondary: [sec?.group_ids ? tr(`กลุ่ม ${sec.group_ids}`, `Groups ${sec.group_ids}`) : '', subj.periods_per_week ? tr(`${subj.periods_per_week} คาบ/สัปดาห์`, `${subj.periods_per_week} p/wk`) : ''].filter(Boolean).join(' · '),
              },
            ]
          : [],
      },
    ]
  } else if (tableKey === 'teacher_unavailability') {
    const tid = String(row.teacher_id || '').trim()
    const teacher = maps.teacherMap.get(tid)
    const allSlots = unavail.filter((u) => String(u.teacher_id || '').trim() === tid)
    stats = [
      { label: tr('ครูผู้สอน', 'Teacher'), value: teacher?.teacher_name || tid || '-' },
      { label: tr('แผนกวิชา', 'Department'), value: teacher?.department || '-' },
      { label: tr('รวมคาบไม่สะดวกทั้งหมด', 'Total Unavailable'), value: allSlots.length.toLocaleString() },
    ]
  } else if (tableKey === 'timeslots') {
    const day = String(row.day || '').trim()
    const period = Number(row.period)
    const activeInSlot = entries.filter(
      (e) => e.day === day && period >= Number(e.start_period) && period < Number(e.start_period) + Number(e.length),
    )
    stats = [
      { label: tr('สถานะ', 'Status'), value: String(row.is_available) === '0' ? tr('ปิดใช้งาน', 'Closed') : tr('เปิดสอน', 'Available') },
      { label: tr('ช่วงเวลา', 'Time'), value: row.time || '-' },
      { label: tr('คาบเรียนที่จัดในช่วงนี้', 'Classes Scheduled'), value: activeInSlot.length.toLocaleString() },
    ]
  }

  return {
    tableKey,
    tableLabel: getTableFriendlyLabel(tableKey),
    title: desc.primary,
    subtitle: desc.secondary,
    generalFields,
    stats,
    relatedLists,
  }
}

/**
 * Legacy export kept intact for RecordEditDrawer.vue compatibility.
 */
export function getRelatedDataForRecord(tableKey, row, tables, activeSchedule) {
  const details = computeReadOnlyRecordDetails(tableKey, row, tables, activeSchedule)
  if (!details) return null
  return {
    stats: details.stats.map((s) => ({ labelTh: s.label, labelEn: s.label, value: s.value })),
    lists: details.relatedLists.map((l) => ({
      titleTh: l.title,
      titleEn: l.title,
      items: l.items.map((it) => (it.secondary ? `${it.primary} (${it.secondary})` : it.primary)),
    })),
  }
}

// Columns that are purely descriptive (kept for backward compatibility)
const DESCRIPTIVE_COLUMNS = {
  teachers: new Set(['teacher_name', 'department']),
  rooms: new Set(['room_name', 'building']),
  groups: new Set(['group_name', 'department', 'level']),
  students: new Set(['student_name']),
  subjects: new Set(['subject_name', 'department', 'theory', 'practice', 'credits']),
  sections: new Set(['subject_name']),
  teacher_unavailability: new Set(['reason']),
  extra_enrollments: new Set(['note']),
  timeslots: new Set(['note', 'time']),
}

/**
 * Legacy export preserved for shared modules.
 */
export function analyzeScheduleImpact(tables, activeSchedule, change) {
  if (!activeSchedule?.entries?.length || !change?.tableKey) {
    return { affectsSchedule: false, affectedSections: [], summaryTh: '', summaryEn: '' }
  }
  const { tableKey, changedColumns = [], beforeRow = {}, afterRow = {}, action = 'edit' } = change
  const descSet = DESCRIPTIVE_COLUMNS[tableKey] || new Set()
  if (action === 'edit' && changedColumns.length > 0 && changedColumns.every((c) => descSet.has(c))) {
    return { affectsSchedule: false, affectedSections: [], summaryTh: '', summaryEn: '' }
  }

  const entries = activeSchedule.entries
  const sections = tables?.sections?.rows || []
  const sectionMap = new Map(sections.map((s) => [String(s.section_id || '').trim(), s]))
  const affected = new Set()
  let summaryTh = ''
  let summaryEn = ''

  if (tableKey === 'rooms') {
    const rid = String(afterRow.room_id || beforeRow.room_id || '').trim()
    const newCap = Number(afterRow.capacity)
    const newType = String(afterRow.room_type || '').trim()
    for (const e of entries) {
      if (String(e.room_id || '').trim() !== rid) continue
      const sec = sectionMap.get(String(e.section_id || '').trim())
      if (action === 'delete') {
        affected.add(e.section_id)
      } else {
        if (changedColumns.includes('capacity') && Number.isFinite(newCap) && sec && Number(sec.total_students) > newCap) {
          affected.add(e.section_id)
        }
        if (changedColumns.includes('room_type') && sec && String(sec.required_room_type || '').trim() !== newType) {
          affected.add(e.section_id)
        }
      }
    }
    summaryTh = `ข้อมูลห้องเรียน ${rid} มีการเปลี่ยนแปลง`
    summaryEn = `Room ${rid} configuration changed`
  } else {
    summaryTh = `ข้อมูลตาราง ${TABLE_FRIENDLY_NAMES[tableKey]?.th || tableKey} มีการเปลี่ยนแปลง`
    summaryEn = `${TABLE_FRIENDLY_NAMES[tableKey]?.en || tableKey} data changed`
  }

  const affectedSections = Array.from(affected)
  return {
    affectsSchedule: affectedSections.length > 0 || action === 'add' || action === 'delete',
    affectedSections,
    summaryTh,
    summaryEn,
  }
}
