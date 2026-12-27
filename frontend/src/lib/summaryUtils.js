import { toRaw } from 'vue'
import { tr } from './preferences'
import { parseGroupIds, TABLE_SCHEMA_MAP } from './schema'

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
    keys: ['sections', 'timeslots', 'teacher_unavailability', 'extra_enrollments'],
  },
]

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

export function getTableFriendlyLabel(tableKey) {
  const entry = TABLE_FRIENDLY_NAMES[tableKey]
  if (entry) return tr(entry.th, entry.en)
  const schema = TABLE_SCHEMA_MAP[tableKey]
  return schema ? tr(schema.labelTh, schema.labelEn) : tableKey
}

/**
 * Foreign-key dependencies when selectively copying tables to a new semester.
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
 * Primary display title & subtitle for a record in global search / lists.
 */
export function describeRecord(tableKey, row = {}) {
  switch (tableKey) {
    case 'students':
      return {
        primary: row.student_name || row.student_id || '-',
        secondary: [row.student_id, row.group_id].filter(Boolean).join(' · '),
      }
    case 'teachers':
      return {
        primary: row.teacher_name || row.teacher_id || '-',
        secondary: [row.teacher_id, row.department].filter(Boolean).join(' · '),
      }
    case 'groups':
      return {
        primary: row.group_name || row.group_id || '-',
        secondary: [row.group_id, row.department, row.size ? `${row.size} คน` : ''].filter(Boolean).join(' · '),
      }
    case 'rooms':
      return {
        primary: row.room_name ? `${row.room_id} — ${row.room_name}` : row.room_id || '-',
        secondary: [row.room_type, row.capacity ? `${row.capacity} ที่นั่ง` : '', row.building].filter(Boolean).join(' · '),
      }
    case 'subjects':
      return {
        primary: row.subject_name ? `${row.subject_id} ${row.subject_name}` : row.subject_id || '-',
        secondary: [row.department, row.block_pattern ? `รูปแบบ ${row.block_pattern}` : ''].filter(Boolean).join(' · '),
      }
    case 'sections':
      return {
        primary: row.section_id ? `${row.section_id} — ${row.subject_name || row.subject_id}` : '-',
        secondary: [row.teacher_id, row.group_ids, row.required_room_type].filter(Boolean).join(' · '),
      }
    case 'extra_enrollments':
      return {
        primary: `${row.student_id || '-'} → ${row.section_id || '-'}`,
        secondary: [row.subject_id, row.note].filter(Boolean).join(' · '),
      }
    case 'teacher_unavailability':
      return {
        primary: `${row.teacher_id || '-'} · ${row.day || ''} คาบ ${row.period || ''}`,
        secondary: row.reason || '',
      }
    case 'timeslots':
      return {
        primary: `${row.day || '-'} · คาบ ${row.period || ''}`,
        secondary: [row.time, String(row.is_available) === '0' ? 'ปิดใช้งาน' : 'เปิดสอน', row.note].filter(Boolean).join(' · '),
      }
    default:
      return { primary: Object.values(row)[0] || '-', secondary: '' }
  }
}

/**
 * Global search across all 9 tables, grouped by entity type.
 * Returns stable row object references so clicking jumps directly to the exact record.
 */
export function searchAcrossAllTables(tables, query, maxPerTable = 6) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return { totalMatches: 0, groups: [] }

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
      const hit = cols.some((col) => String(row?.[col] ?? '').toLowerCase().includes(q))
      if (hit) {
        tableMatchCount += 1
        if (matches.length < maxPerTable) {
          const desc = describeRecord(key, row)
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
 * Derive real related records for a selected Teacher, Room, Student, Group, Subject, or Section.
 * Never fabricates data — computed strictly from current tables & active schedule.
 */
export function getRelatedDataForRecord(tableKey, row, tables, activeSchedule) {
  if (!row || !tables) return null
  const sections = tables.sections?.rows || []
  const subjects = tables.subjects?.rows || []
  const teachers = tables.teachers?.rows || []
  const groups = tables.groups?.rows || []
  const students = tables.students?.rows || []
  const extraEnrollments = tables.extra_enrollments?.rows || []
  const unavail = tables.teacher_unavailability?.rows || []
  const entries = Array.isArray(activeSchedule?.entries) ? activeSchedule.entries : []

  const subjectMap = new Map(subjects.map((s) => [String(s.subject_id || '').trim(), s]))
  const teacherMap = new Map(teachers.map((t) => [String(t.teacher_id || '').trim(), t]))
  const sectionMap = new Map(sections.map((s) => [String(s.section_id || '').trim(), s]))

  if (tableKey === 'teachers') {
    const tid = String(row.teacher_id || '').trim()
    const mySections = sections.filter((s) => String(s.teacher_id || '').trim() === tid)
    const totalPeriods = mySections.reduce((sum, s) => sum + (Number(s.periods_per_week) || 0), 0)
    const groupSet = new Set()
    const subjectNames = []
    for (const s of mySections) {
      for (const gid of parseGroupIds(s.group_ids)) groupSet.add(gid)
      const subj = subjectMap.get(String(s.subject_id || '').trim())
      subjectNames.push(`${s.section_id}: ${subj?.subject_name || s.subject_name || s.subject_id} (${s.periods_per_week}p)`)
    }
    const myUnavail = unavail.filter((u) => String(u.teacher_id || '').trim() === tid)
    const myScheduled = entries.filter((e) => {
      const sec = sectionMap.get(String(e.section_id || '').trim())
      return sec && String(sec.teacher_id || '').trim() === tid
    })
    return {
      stats: [
        { labelTh: 'ตอนเรียนที่สอน', labelEn: 'Assigned sections', value: mySections.length },
        { labelTh: 'รวมคาบ/สัปดาห์', labelEn: 'Weekly periods', value: totalPeriods },
        { labelTh: 'กลุ่มเรียนที่สอน', labelEn: 'Student groups', value: groupSet.size },
        { labelTh: 'คาบไม่สะดวก', labelEn: 'Unavailable slots', value: myUnavail.length },
      ],
      lists: [
        {
          titleTh: 'รายวิชา / ตอนเรียนที่รับผิดชอบ',
          titleEn: 'Assigned Subjects & Sections',
          items: subjectNames.slice(0, 8),
        },
        {
          titleTh: 'ช่วงเวลาไม่สะดวกสอน',
          titleEn: 'Unavailable Slots',
          items: myUnavail.slice(0, 6).map((u) => `${u.day} คาบ ${u.period}${u.reason ? ` (${u.reason})` : ''}`),
        },
        {
          titleTh: 'ตารางสอนปัจจุบัน',
          titleEn: 'Current Scheduled Slots',
          items: myScheduled.slice(0, 8).map((e) => `${e.day} P${e.start_period}–${e.start_period + e.length - 1} · ${e.section_id} [${e.room_id}]`),
        },
      ],
    }
  }

  if (tableKey === 'rooms') {
    const rid = String(row.room_id || '').trim()
    const myScheduled = entries.filter((e) => String(e.room_id || '').trim() === rid)
    const usedPeriods = myScheduled.reduce((sum, e) => sum + (Number(e.length) || 0), 0)
    return {
      stats: [
        { labelTh: 'ความจุห้อง', labelEn: 'Capacity', value: `${row.capacity || 0}` },
        { labelTh: 'ประเภทห้อง', labelEn: 'Room type', value: row.room_type || '-' },
        { labelTh: 'ช่วงเรียนที่ใช้งาน', labelEn: 'Scheduled blocks', value: myScheduled.length },
        { labelTh: 'รวมคาบที่ใช้/สัปดาห์', labelEn: 'Used periods/wk', value: usedPeriods },
      ],
      lists: [
        {
          titleTh: 'คาบเรียนที่จัดลงห้องนี้',
          titleEn: 'Scheduled Classes in This Room',
          items: myScheduled.slice(0, 10).map((e) => {
            const sec = sectionMap.get(String(e.section_id || '').trim())
            return `${e.day} P${e.start_period}–${e.start_period + e.length - 1} · ${e.section_id} ${sec?.subject_name || ''}`
          }),
        },
      ],
    }
  }

  if (tableKey === 'students') {
    const sid = String(row.student_id || '').trim()
    const gid = String(row.group_id || '').trim()
    const groupSections = sections.filter((s) => parseGroupIds(s.group_ids).includes(gid))
    const myExtras = extraEnrollments.filter((e) => String(e.student_id || '').trim() === sid)
    const sectionIdSet = new Set([
      ...groupSections.map((s) => String(s.section_id || '').trim()),
      ...myExtras.map((e) => String(e.section_id || '').trim()),
    ])
    const myScheduled = entries.filter((e) => sectionIdSet.has(String(e.section_id || '').trim()))
    return {
      stats: [
        { labelTh: 'กลุ่มเรียนหลัก', labelEn: 'Primary group', value: gid || '-' },
        { labelTh: 'วิชาของกลุ่ม', labelEn: 'Group sections', value: groupSections.length },
        { labelTh: 'ลงข้ามกลุ่ม (H4)', labelEn: 'Extra enrollments', value: myExtras.length },
        { labelTh: 'คาบในตาราง', labelEn: 'Scheduled blocks', value: myScheduled.length },
      ],
      lists: [
        {
          titleTh: 'วิชาที่ลงทะเบียนเรียน',
          titleEn: 'Registered Sections',
          items: groupSections.slice(0, 8).map((s) => `${s.section_id}: ${s.subject_name || s.subject_id}`),
        },
        {
          titleTh: 'วิชาลงทะเบียนข้ามกลุ่ม (H4)',
          titleEn: 'Additional Cross-Group Enrollments',
          items: myExtras.slice(0, 6).map((e) => `${e.section_id} (${e.subject_id})${e.note ? ` · ${e.note}` : ''}`),
        },
      ],
    }
  }

  if (tableKey === 'groups') {
    const gid = String(row.group_id || '').trim()
    const members = students.filter((st) => String(st.group_id || '').trim() === gid)
    const mySections = sections.filter((s) => parseGroupIds(s.group_ids).includes(gid))
    const totalPeriods = mySections.reduce((sum, s) => sum + (Number(s.periods_per_week) || 0), 0)
    return {
      stats: [
        { labelTh: 'จำนวนนักศึกษาในรายชื่อ', labelEn: 'Listed students', value: members.length },
        { labelTh: 'ขนาดกลุ่มที่ระบุ', labelEn: 'Group size', value: row.size || '0' },
        { labelTh: 'ตอนเรียนทั้งหมด', labelEn: 'Sections', value: mySections.length },
        { labelTh: 'รวมคาบ/สัปดาห์', labelEn: 'Weekly periods', value: totalPeriods },
      ],
      lists: [
        {
          titleTh: 'ตอนเรียนของกลุ่มนี้',
          titleEn: 'Group Sections',
          items: mySections.slice(0, 8).map((s) => `${s.section_id}: ${s.subject_name || s.subject_id} (${s.periods_per_week}p)`),
        },
      ],
    }
  }

  if (tableKey === 'sections') {
    const secId = String(row.section_id || '').trim()
    const teacher = teacherMap.get(String(row.teacher_id || '').trim())
    const myScheduled = entries.filter((e) => String(e.section_id || '').trim() === secId)
    return {
      stats: [
        { labelTh: 'ครูผู้สอน', labelEn: 'Teacher', value: teacher?.teacher_name || row.teacher_id || '-' },
        { labelTh: 'จำนวน นศ.', labelEn: 'Students', value: row.total_students || '0' },
        { labelTh: 'รูปแบบคาบ', labelEn: 'Block pattern', value: row.block_pattern || '-' },
        { labelTh: 'จัดลงตารางแล้ว', labelEn: 'Scheduled', value: myScheduled.length },
      ],
      lists: [
        {
          titleTh: 'ช่วงเวลาที่จัดในตารางปัจจุบัน',
          titleEn: 'Scheduled Time Slots',
          items: myScheduled.map((e) => `${e.day} P${e.start_period}–${e.start_period + e.length - 1} · ห้อง ${e.room_id}`),
        },
      ],
    }
  }

  if (tableKey === 'subjects') {
    const subId = String(row.subject_id || '').trim()
    const mySections = sections.filter((s) => String(s.subject_id || '').trim() === subId)
    return {
      stats: [
        { labelTh: 'ตอนเรียนที่เปิดสอน', labelEn: 'Sections', value: mySections.length },
        { labelTh: 'คาบ/สัปดาห์', labelEn: 'Periods/wk', value: row.periods_per_week || '0' },
        { labelTh: 'รูปแบบคาบ', labelEn: 'Block pattern', value: row.block_pattern || '-' },
        { labelTh: 'ประเภทห้อง', labelEn: 'Room type', value: row.room_type || '-' },
      ],
      lists: [
        {
          titleTh: 'ตอนเรียนที่ใช้รายวิชานี้',
          titleEn: 'Sections Teaching This Subject',
          items: mySections.slice(0, 8).map((s) => `${s.section_id} · ${s.group_ids} (${s.teacher_id})`),
        },
      ],
    }
  }

  return null
}

// Columns that are purely descriptive (editing them does NOT break schedule constraints)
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
 * Compute real scheduling impact when a record is edited or deleted while a schedule exists.
 * Never fabricates counts — derives exact affected section IDs from real schedule entries.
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
    if (changedColumns.includes('capacity') && action === 'edit') {
      summaryTh = `ความจุห้อง ${rid} เปลี่ยนจาก ${beforeRow.capacity} เป็น ${afterRow.capacity} คน`
      summaryEn = `Room ${rid} capacity changed from ${beforeRow.capacity} to ${afterRow.capacity}`
    } else {
      summaryTh = `ข้อมูลห้องเรียน ${rid} มีการเปลี่ยนแปลง`
      summaryEn = `Room ${rid} configuration changed`
    }
  } else if (tableKey === 'teachers') {
    const tid = String(afterRow.teacher_id || beforeRow.teacher_id || '').trim()
    for (const e of entries) {
      const sec = sectionMap.get(String(e.section_id || '').trim())
      if (sec && String(sec.teacher_id || '').trim() === tid) affected.add(e.section_id)
    }
    summaryTh = `เงื่อนไขภาระสอนของครู ${tid} มีการเปลี่ยนแปลง`
    summaryEn = `Teaching constraints for teacher ${tid} changed`
  } else if (tableKey === 'teacher_unavailability') {
    const tid = String(afterRow.teacher_id || beforeRow.teacher_id || '').trim()
    const day = String(afterRow.day || beforeRow.day || '').trim()
    const period = Number(afterRow.period || beforeRow.period)
    for (const e of entries) {
      const sec = sectionMap.get(String(e.section_id || '').trim())
      if (sec && String(sec.teacher_id || '').trim() === tid && e.day === day && period >= e.start_period && period < e.start_period + e.length) {
        affected.add(e.section_id)
      }
    }
    summaryTh = `เวลาไม่สะดวกสอนของครู ${tid} (${day} คาบ ${period}) เปลี่ยนแปลง`
    summaryEn = `Unavailable slot for teacher ${tid} (${day} P${period}) changed`
  } else if (tableKey === 'timeslots') {
    const day = String(afterRow.day || beforeRow.day || '').trim()
    const period = Number(afterRow.period || beforeRow.period)
    if (String(afterRow.is_available) === '0' || action === 'delete') {
      for (const e of entries) {
        if (e.day === day && period >= e.start_period && period < e.start_period + e.length) {
          affected.add(e.section_id)
        }
      }
    }
    summaryTh = `สถานะช่วงเวลาเรียนวัน${day} คาบ ${period} เปลี่ยนแปลง`
    summaryEn = `Timeslot ${day} P${period} availability changed`
  } else if (tableKey === 'sections') {
    const sid = String(afterRow.section_id || beforeRow.section_id || '').trim()
    if (entries.some((e) => String(e.section_id || '').trim() === sid)) {
      affected.add(sid)
    }
    summaryTh = `เงื่อนไขตอนเรียน ${sid} มีการเปลี่ยนแปลง`
    summaryEn = `Section ${sid} constraints changed`
  } else if (tableKey === 'groups') {
    const gid = String(afterRow.group_id || beforeRow.group_id || '').trim()
    for (const e of entries) {
      const sec = sectionMap.get(String(e.section_id || '').trim())
      if (sec && parseGroupIds(sec.group_ids).includes(gid)) affected.add(e.section_id)
    }
    summaryTh = `ขนาดกลุ่มเรียน ${gid} เปลี่ยนจาก ${beforeRow.size} เป็น ${afterRow.size}`
    summaryEn = `Group ${gid} size changed from ${beforeRow.size} to ${afterRow.size}`
  } else if (tableKey === 'extra_enrollments') {
    const sid = String(afterRow.section_id || beforeRow.section_id || '').trim()
    if (sid) affected.add(sid)
    summaryTh = `ข้อมูลลงทะเบียนข้ามกลุ่ม (${afterRow.student_id || beforeRow.student_id}) เปลี่ยนแปลง`
    summaryEn = `Extra enrollment (${afterRow.student_id || beforeRow.student_id}) changed`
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
