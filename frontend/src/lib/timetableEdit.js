import { buildSchedulingContext, crossesLunchBreak } from './diagnostics.js'
import { auditSchedule } from './scheduleValidator.js'

export const DISPLAY_MIN_PERIODS = 12

const DEFAULT_PERIOD_TIMES = {
  1: '08:00-09:00',
  2: '09:00-10:00',
  3: '10:00-11:00',
  4: '11:00-12:00',
  5: '13:00-14:00',
  6: '14:00-15:00',
  7: '15:00-16:00',
  8: '16:00-17:00',
  9: '17:00-18:00',
  10: '18:00-19:00',
  11: '19:00-20:00',
  12: '20:00-21:00',
}

/**
 * Always display at least 12 periods (P1–P12) in timetable views & exports,
 * even when periods 9–12 have no scheduled classes.
 */
export function getDisplayPeriods(periods = []) {
  const numeric = (periods || []).map((p) => Number(p)).filter((p) => Number.isFinite(p) && p >= 1)
  const maxPeriod = Math.max(DISPLAY_MIN_PERIODS, ...numeric)
  return Array.from({ length: maxPeriod }, (_, i) => i + 1)
}

export function getFallbackPeriodTime(period) {
  const p = Number(period)
  if (DEFAULT_PERIOD_TIMES[p]) return DEFAULT_PERIOD_TIMES[p]
  if (!Number.isFinite(p) || p < 1) return ''
  const startHour = p <= 4 ? 7 + p : 8 + p
  const endHour = startHour + 1
  return `${String(startHour).padStart(2, '0')}:00-${String(endHour).padStart(2, '0')}:00`
}

/**
 * Deterministic golden-angle HSL palette per subject_id (CLAUDE-frontend.md):
 * hue = round((i * 137.508) mod 360)
 * Text: 55% / 20%, Fill: 76% / 90%, Border (2px): 52% / 64%
 */
export function buildSubjectColorMap(tables) {
  const ids = new Set()
  for (const r of tables?.subjects?.rows || []) {
    const id = String(r.subject_id || '').trim()
    if (id) ids.add(id)
  }
  for (const r of tables?.sections?.rows || []) {
    const id = String(r.subject_id || '').trim()
    if (id) ids.add(id)
  }
  const sorted = Array.from(ids).sort((a, b) => a.localeCompare(b))
  const map = new Map()
  sorted.forEach((id, i) => {
    const hue = Math.round((i * 137.508) % 360)
    map.set(id, {
      hue,
      color: `hsl(${hue}, 55%, 20%)`,
      backgroundColor: `hsl(${hue}, 76%, 90%)`,
      borderColor: `hsl(${hue}, 52%, 64%)`,
    })
  })
  return map
}

export function getEntryKey(entry) {
  return `${entry.section_id}#${entry.meeting_no}`
}

export function getOriginalBlockId(entry) {
  return String(entry?.originalBlockId || entry?.splitGroupId || getEntryKey(entry))
}

export function getSplitGroupId(entry) {
  return String(entry?.splitGroupId || '')
}

export function getStableBlockId(entry) {
  return String(entry?.stableBlockId || getEntryKey(entry))
}

export function isBlockLockedByConstraint(entry, customConstraints = []) {
  if (!entry) return false
  const enabled = (customConstraints || []).filter((c) => c.enabled !== false)
  const origId = getOriginalBlockId(entry)
  return enabled.some((c) => {
    if (c.type !== 'pin_section') return false
    if (String(c.section_id || '').trim() !== String(entry.section_id || '').trim()) return false
    const pinnedNo = Number(c.meeting_no) || 1
    return Number(entry.meeting_no) === pinnedNo || origId === `${c.section_id}#${pinnedNo}`
  })
}

export function isBlockSplittable(entry, { tables = null, customConstraints = [] } = {}) {
  if (!entry) return false
  const len = Number(entry.length) || 0
  if (len <= 1) return false
  if (entry.locked === true || entry.isLocked === true || entry.protected === true) return false
  if (isBlockLockedByConstraint(entry, customConstraints)) return false

  const startP = Number(entry.start_period) || 1
  if (crossesLunchBreak(startP, len)) return false

  if (tables) {
    const ctx = buildSchedulingContext(tables)
    if (!ctx.sectionMap.has(entry.section_id)) return false
    for (let p = startP; p < startP + len; p += 1) {
      const ts = ctx.slotMap.get(`${entry.day}|${p}`)
      if (ts && !ts.isAvailable) return false
    }
  }
  return true
}

/**
 * Enrich raw schedule entries with section, subject, teacher, room, and extra-student details.
 */
export function enrichScheduleEntries(tables, entries = []) {
  const ctx = buildSchedulingContext(tables)
  const colorMap = buildSubjectColorMap(tables)

  return entries.map((e) => {
    const sec = ctx.sectionMap.get(e.section_id)
    const subj = sec ? ctx.subjectMap.get(sec.subject_id) : null
    const teacher = sec ? ctx.teacherMap.get(sec.teacher_id) : null
    const room = ctx.roomMap.get(e.room_id)
    const startP = Number(e.start_period) || 1
    const len = Number(e.length) || 1
    const endP = startP + len - 1
    const startSlot = ctx.slotMap.get(`${e.day}|${startP}`)
    const endSlot = ctx.slotMap.get(`${e.day}|${endP}`)
    const timeRange =
      startSlot?.time && endSlot?.time
        ? `${startSlot.time.split('-')[0]}-${endSlot.time.split('-')[1] || ''}`
        : ''

    const extraStudents = Array.from(ctx.sectionExtraStudents.get(e.section_id) || [])
    const subjectId = sec?.subject_id || ''

    return {
      ...e,
      key: getEntryKey(e),
      originalBlockId: e.originalBlockId || undefined,
      splitGroupId: e.splitGroupId || undefined,
      stableBlockId: e.stableBlockId || getEntryKey(e),
      start_period: startP,
      length: len,
      end_period: endP,
      timeRange,
      subject_id: subjectId,
      subject_name: sec?.subject_name || subj?.subject_name || '',
      theory: subj?.theory ?? 0,
      practice: subj?.practice ?? 0,
      credits: subj?.credits ?? 0,
      teacher_id: sec?.teacher_id || '',
      teacher_name: teacher?.teacher_name || sec?.teacher_id || '',
      room_name: room?.room_name || e.room_id || '',
      room_type: room?.room_type || sec?.required_room_type || '',
      room_capacity: room?.capacity ?? 0,
      group_ids: sec?.group_ids || [],
      total_students: sec?.total_students || 0,
      block_pattern: sec?.block_pattern || String(len),
      required_room_type: sec?.required_room_type || '',
      isMultiGroup: (sec?.group_ids?.length || 0) > 1,
      isMultiMeeting: (sec?.blocks?.length || 1) > 1,
      extraStudents,
      hasExtraStudents: extraStudents.length > 0,
      palette: colorMap.get(subjectId) || {
        color: 'hsl(160, 55%, 20%)',
        backgroundColor: 'hsl(160, 76%, 90%)',
        borderColor: 'hsl(160, 52%, 64%)',
      },
    }
  })
}

/**
 * Filter enriched entries for a given view mode & selected entity ID.
 * In 'student' view, combines primary group's entries + student's extra_enrollments!
 */
export function filterEntriesForEntity(tables, enrichedEntries, viewMode, entityId) {
  if (!entityId) return []
  const ctx = buildSchedulingContext(tables)

  if (viewMode === 'group') {
    return enrichedEntries.filter((e) => e.group_ids.includes(entityId))
  }
  if (viewMode === 'teacher') {
    return enrichedEntries.filter((e) => e.teacher_id === entityId)
  }
  if (viewMode === 'room') {
    return enrichedEntries.filter((e) => e.room_id === entityId)
  }
  if (viewMode === 'student') {
    const stu = ctx.studentMap.get(entityId)
    if (!stu) return []
    const extraSecSet = ctx.extraStudentSections.get(entityId) || new Set()
    const seen = new Set()
    const list = []
    for (const e of enrichedEntries) {
      const fromGroup = e.group_ids.includes(stu.group_id)
      const fromExtra = extraSecSet.has(e.section_id)
      if (!fromGroup && !fromExtra) continue
      if (seen.has(e.key)) continue
      seen.add(e.key)
      list.push({
        ...e,
        isExtraEnrollment: fromExtra && !fromGroup,
      })
    }
    return list
  }
  return []
}

/**
 * Build per-entity subject summary rows (for formal headers, Excel, PDF).
 */
export function buildEntitySubjectSummary(entityEntries) {
  const bySubject = new Map()
  for (const e of entityEntries) {
    if (!e.subject_id) continue
    const prev = bySubject.get(e.subject_id)
    if (!prev) {
      bySubject.set(e.subject_id, {
        subject_id: e.subject_id,
        subject_name: e.subject_name,
        theory: e.theory,
        practice: e.practice,
        credits: e.credits,
        total_periods: e.length,
        teachers: new Set([e.teacher_name]),
      })
    } else {
      prev.total_periods += e.length
      if (e.teacher_name) prev.teachers.add(e.teacher_name)
    }
  }
  return Array.from(bySubject.values())
    .map((item) => ({
      ...item,
      teachersText: Array.from(item.teachers).filter(Boolean).join(', '),
    }))
    .sort((a, b) => a.subject_id.localeCompare(b.subject_id))
}

/**
 * Evaluate whether moving a specific block to (targetDay, targetStartPeriod) is valid under
 * ALL H1-H11 + active Custom Constraints, returning exact conflict reasons when blocked.
 */
export function evaluateMoveTarget({
  tables,
  allEntries,
  movingEntry,
  targetDay,
  targetStartPeriod,
  customConstraints = [],
}) {
  const ctx = buildSchedulingContext(tables)
  const sec = ctx.sectionMap.get(movingEntry.section_id)
  if (!sec) {
    return { valid: false, ruleId: 'H12', reasonTh: 'ไม่พบข้อมูลตอนเรียน', reasonEn: 'Section not found' }
  }

  const len = Number(movingEntry.length) || 1
  const startP = Number(targetStartPeriod) || 1
  const endP = startP + len - 1
  const maxPeriod = Math.max(...ctx.periods, 8)

  if (startP < 1 || endP > maxPeriod) {
    return {
      valid: false,
      ruleId: 'H9',
      shortTh: 'เกินคาบสุดท้าย',
      shortEn: 'Out of bounds',
      reasonTh: `เริ่มคาบ ${startP} ยาว ${len} คาบ ทะลุคาบที่ ${maxPeriod} (H9)`,
      reasonEn: `Start P${startP} + ${len}p exceeds period ${maxPeriod} (H9)`,
    }
  }

  if (crossesLunchBreak(startP, len)) {
    return {
      valid: false,
      ruleId: 'H9',
      shortTh: 'คร่อมพักเที่ยง',
      shortEn: 'Crosses lunch',
      reasonTh: `คาบ ${startP}–${endP} คร่อมพักกลางวัน (คาบ 4 → 5) ผิดกฎ H9`,
      reasonEn: `P${startP}–P${endP} bridges lunch break P4 -> P5 (H9)`,
    }
  }

  const enabledCustom = (customConstraints || []).filter((c) => c.enabled !== false)
  const customTeacherBlock = new Map()
  const customGroupBlock = new Map()
  for (const c of enabledCustom) {
    if (c.type === 'block_teacher') customTeacherBlock.set(`${c.teacher_id}|${c.day}|${Number(c.period)}`, c)
    if (c.type === 'block_group') customGroupBlock.set(`${c.group_id}|${c.day}|${Number(c.period)}`, c)
  }

  // Filter out the moving entry itself
  const movingKey = getEntryKey(movingEntry)
  const others = allEntries.filter((e) => getEntryKey(e) !== movingKey)

  // Check H10: allow same-day placement ONLY if moving next to an adjacent sibling from the SAME splitGroupId
  // without crossing lunch break; distinct unrelated meetings on the same day violate H10.
  const movingSplitGroup = getSplitGroupId(movingEntry)
  const sameSectionSameDay = others.filter(
    (e) => e.section_id === movingEntry.section_id && e.day === targetDay,
  )
  if (sameSectionSameDay.length > 0) {
    const combined = [
      ...sameSectionSameDay.map((o) => ({
        start: Number(o.start_period),
        len: Number(o.length),
        splitGroupId: getSplitGroupId(o),
      })),
      { start: startP, len, splitGroupId: movingSplitGroup },
    ].sort((a, b) => a.start - b.start)

    const allSameSplitGroup =
      Boolean(movingSplitGroup) && combined.every((item) => item.splitGroupId === movingSplitGroup)
    const allContiguous = combined.every(
      (item, idx) =>
        idx === 0 ||
        (combined[idx - 1].start + combined[idx - 1].len === item.start &&
          !crossesLunchBreak(combined[idx - 1].start, combined[idx - 1].len + item.len)),
    )

    if (!allSameSplitGroup || !allContiguous) {
      return {
        valid: false,
        ruleId: 'H10',
        shortTh: 'ซ้ำวัน (H10)',
        shortEn: 'Same day (H10)',
        reasonTh: `ตอนเรียน ${sec.section_id} มีช่วงเรียนอื่นในวัน${targetDay}แล้ว (H10)`,
        reasonEn: `Section ${sec.section_id} already meets on ${targetDay} (H10)`,
      }
    }
  }

  // Check H11 teacher daily cap
  const tObj = ctx.teacherMap.get(sec.teacher_id)
  if (tObj) {
    const otherDayLoad = others
      .filter((e) => {
        const s = ctx.sectionMap.get(e.section_id)
        return s?.teacher_id === sec.teacher_id && e.day === targetDay
      })
      .reduce((sum, e) => sum + (Number(e.length) || 0), 0)
    if (otherDayLoad + len > tObj.max_periods_per_day) {
      return {
        valid: false,
        ruleId: 'H11',
        shortTh: 'เกินเพดานครู',
        shortEn: 'Teacher cap',
        reasonTh: `ครู ${sec.teacher_id} จะสอนวัน${targetDay} ${otherDayLoad + len} คาบ เกินเพดาน ${tObj.max_periods_per_day} คาบ/วัน (H11)`,
        reasonEn: `Teacher ${sec.teacher_id} would exceed ${tObj.max_periods_per_day} periods/day (H11)`,
      }
    }
  }

  // Check slot-by-slot H8, H7, Custom, H1, H3, H4
  const trackedStudents = ctx.sectionTrackedStudents.get(sec.section_id) || []

  for (let p = startP; p <= endP; p += 1) {
    const ts = ctx.slotMap.get(`${targetDay}|${p}`)
    if (!ts || !ts.isAvailable) {
      return {
        valid: false,
        ruleId: 'H8',
        shortTh: ts?.note ? 'กิจกรรม (H8)' : 'คาบปิด (H8)',
        shortEn: 'Blocked (H8)',
        reasonTh: `${targetDay} คาบ ${p} ปิดใช้งาน (${ts?.note || 'is_available=0'}) (H8)`,
        reasonEn: `${targetDay} P${p} is unavailable (${ts?.note || 'is_available=0'}) (H8)`,
      }
    }

    const tKey = `${sec.teacher_id}|${targetDay}|${p}`
    if (ctx.teacherUnavailSet.has(tKey)) {
      return {
        valid: false,
        ruleId: 'H7',
        shortTh: 'ครูไม่สะดวก',
        shortEn: 'Teacher unavail',
        reasonTh: `ครู ${sec.teacher_id} ไม่สะดวกสอน (${ctx.teacherUnavailReason.get(tKey)}) (H7)`,
        reasonEn: `Teacher ${sec.teacher_id} unavailable on ${targetDay} P${p} (H7)`,
      }
    }
    if (customTeacherBlock.has(tKey)) {
      const rule = customTeacherBlock.get(tKey)
      return {
        valid: false,
        ruleId: 'Custom',
        shortTh: 'ติดเงื่อนไขเอง',
        shortEn: 'Custom rule',
        reasonTh: `ติดเงื่อนไขกำหนดเอง: ${rule.label}`,
        reasonEn: `Blocked by custom constraint: ${rule.label}`,
      }
    }

    for (const gid of sec.group_ids) {
      const gKey = `${gid}|${targetDay}|${p}`
      if (customGroupBlock.has(gKey)) {
        const rule = customGroupBlock.get(gKey)
        return {
          valid: false,
          ruleId: 'Custom',
          shortTh: 'ติดเงื่อนไขเอง',
          shortEn: 'Custom rule',
          reasonTh: `กลุ่ม ${gid} ติดเงื่อนไขกำหนดเอง: ${rule.label}`,
          reasonEn: `Group ${gid} blocked by custom constraint: ${rule.label}`,
        }
      }
    }

    // Check clashes with other scheduled entries
    for (const other of others) {
      if (other.day !== targetDay) continue
      const oStart = Number(other.start_period)
      const oEnd = oStart + Number(other.length) - 1
      if (p < oStart || p > oEnd) continue
      const oSec = ctx.sectionMap.get(other.section_id)
      if (!oSec) continue

      if (oSec.teacher_id === sec.teacher_id) {
        return {
          valid: false,
          ruleId: 'H1',
          shortTh: 'ครูไม่ว่าง',
          shortEn: 'Teacher busy',
          reasonTh: `ครู ${sec.teacher_id} ติดสอน ${other.section_id} ในคาบ ${p} (H1)`,
          reasonEn: `Teacher ${sec.teacher_id} busy teaching ${other.section_id} at P${p} (H1)`,
        }
      }

      const sharedGroup = sec.group_ids.find((g) => oSec.group_ids.includes(g))
      if (sharedGroup) {
        return {
          valid: false,
          ruleId: 'H3',
          shortTh: 'กลุ่มไม่ว่าง',
          shortEn: 'Group busy',
          reasonTh: `กลุ่ม ${sharedGroup} ติดเรียน ${other.section_id} ในคาบ ${p} (H3)`,
          reasonEn: `Group ${sharedGroup} busy with ${other.section_id} at P${p} (H3)`,
        }
      }

      if (trackedStudents.length > 0) {
        const otherTracked = new Set(ctx.sectionTrackedStudents.get(oSec.section_id) || [])
        const clashStudent = trackedStudents.find((sid) => otherTracked.has(sid))
        if (clashStudent) {
          return {
            valid: false,
            ruleId: 'H4',
            shortTh: 'นศ. ข้ามกลุ่มชน',
            shortEn: 'Student clash',
            reasonTh: `นศ. ${clashStudent} (extra_enrollments) ติดเรียน ${other.section_id} ในคาบ ${p} (H4)`,
            reasonEn: `Retake student ${clashStudent} busy with ${other.section_id} at P${p} (H4)`,
          }
        }
      }
    }
  }

  // Check available rooms matching H5, H6, H2
  const eligibleRooms = ctx.rooms
    .filter((r) => r.room_type === sec.required_room_type && r.capacity >= sec.total_students)
    .sort((a, b) => a.capacity - b.capacity)

  const availableRooms = eligibleRooms.filter((room) => {
    for (let p = startP; p <= endP; p += 1) {
      const busy = others.some((other) => {
        if (other.day !== targetDay || other.room_id !== room.room_id) return false
        const oStart = Number(other.start_period)
        const oEnd = oStart + Number(other.length) - 1
        return p >= oStart && p <= oEnd
      })
      if (busy) return false
    }
    return true
  })

  if (availableRooms.length === 0) {
    return {
      valid: false,
      ruleId: 'H2',
      shortTh: 'ห้องเต็มหมด',
      shortEn: 'No free room',
      reasonTh: `ไม่มีห้องประเภท '${sec.required_room_type}' (จุ ≥ ${sec.total_students}) ว่างในช่วง ${targetDay} คาบ ${startP}–${endP} (H2/H5/H6)`,
      reasonEn: `No free '${sec.required_room_type}' room (cap >= ${sec.total_students}) at ${targetDay} P${startP}–P${endP}`,
    }
  }

  // Prefer keeping existing room if available
  const preferredRoom = availableRooms.find((r) => r.room_id === movingEntry.room_id) || availableRooms[0]

  return {
    valid: true,
    preferredRoomId: preferredRoom.room_id,
    availableRooms,
  }
}

/**
 * General-purpose boundary split: divides a multi-period block at any valid internal offset
 * (1 <= splitOffset < targetEntry.length), preserving total teaching hours & lineage metadata.
 */
export function splitBlockAtBoundary(
  allEntries,
  targetEntry,
  splitOffset,
  { tables = null, customConstraints = [] } = {},
) {
  if (!Array.isArray(allEntries) || !targetEntry) {
    return {
      ok: false,
      reasonCode: 'INVALID_TARGET',
      reasonTh: 'ไม่พบคาบเรียนที่ต้องการตัดแบ่ง',
      reasonEn: 'Target lesson block not found.',
    }
  }

  const key = getEntryKey(targetEntry)
  const sourceEntry = allEntries.find((e) => getEntryKey(e) === key)
  if (!sourceEntry) {
    return {
      ok: false,
      reasonCode: 'NOT_FOUND',
      reasonTh: 'ไม่พบคาบเรียนนี้ในตารางสอนปัจจุบัน',
      reasonEn: 'Lesson block no longer exists in the schedule.',
    }
  }

  const len = Number(sourceEntry.length) || 0
  if (len <= 1) {
    return {
      ok: false,
      reasonCode: 'SINGLE_PERIOD',
      reasonTh: 'ไม่สามารถแบ่งคาบเรียนที่มีความยาว 1 คาบได้',
      reasonEn: 'Cannot split a single-period lesson.',
    }
  }

  if (!isBlockSplittable(sourceEntry, { tables, customConstraints })) {
    return {
      ok: false,
      reasonCode: 'LOCKED_OR_PROTECTED',
      reasonTh: 'ไม่สามารถแบ่งคาบเรียนที่ถูกล็อกหรือมีเงื่อนไขปักหมุดได้',
      reasonEn: 'This lesson block is locked or protected and cannot be split.',
    }
  }

  const offset = Number(splitOffset)
  if (!Number.isInteger(offset) || offset < 1 || offset >= len) {
    return {
      ok: false,
      reasonCode: 'INVALID_OFFSET',
      reasonTh: 'ตำแหน่งรอยต่อที่เลือกไม่สามารถตัดแบ่งได้',
      reasonEn: 'Invalid split boundary position.',
    }
  }

  const startP = Number(sourceEntry.start_period) || 1
  const rightStart = startP + offset
  const rightLen = len - offset

  if (crossesLunchBreak(startP, offset) || crossesLunchBreak(rightStart, rightLen)) {
    return {
      ok: false,
      reasonCode: 'LUNCH_BREAK',
      reasonTh: 'ไม่สามารถแบ่งคาบที่คร่อมเวลาพักกลางวันได้',
      reasonEn: 'Cannot split across the lunch break.',
    }
  }

  // Generate guaranteed collision-free meeting_no and preserve exact origin lineage
  const usedMeetingNos = new Set(
    allEntries
      .filter((e) => e.section_id === sourceEntry.section_id)
      .map((e) => Number(e.meeting_no) || 0),
  )
  let nextMeetingNo = Math.max(0, ...usedMeetingNos) + 1
  while (usedMeetingNos.has(nextMeetingNo)) nextMeetingNo += 1

  const originalBlockId = getOriginalBlockId(sourceEntry)
  const splitGroupId = sourceEntry.splitGroupId || originalBlockId

  const firstBlock = {
    ...sourceEntry,
    length: offset,
    originalBlockId,
    splitGroupId,
    stableBlockId: sourceEntry.stableBlockId || `${sourceEntry.section_id}#${sourceEntry.meeting_no}`,
  }

  const secondBlock = {
    section_id: sourceEntry.section_id,
    meeting_no: nextMeetingNo,
    day: sourceEntry.day,
    start_period: rightStart,
    length: rightLen,
    room_id: sourceEntry.room_id,
    originalBlockId,
    splitGroupId,
    stableBlockId: `${originalBlockId}.m${nextMeetingNo}`,
  }

  const nextEntries = []
  for (const e of allEntries) {
    if (getEntryKey(e) === key) {
      nextEntries.push(firstBlock)
      nextEntries.push(secondBlock)
    } else {
      nextEntries.push({ ...e })
    }
  }

  if (tables) {
    const beforeAudit = auditSchedule(tables, allEntries, customConstraints)
    const afterAudit = auditSchedule(tables, nextEntries, customConstraints)
    if (afterAudit.totalHardViolations > beforeAudit.totalHardViolations) {
      return {
        ok: false,
        reasonCode: 'CONSTRAINT_VIOLATION',
        reasonTh: 'ไม่สามารถแบ่งคาบได้เนื่องจากขัดกับข้อบังคับของตารางสอน',
        reasonEn: 'Cannot split: this operation violates a hard scheduling constraint.',
      }
    }
  }

  return {
    ok: true,
    entries: nextEntries,
    firstBlock,
    secondBlock,
    originalLength: len,
  }
}

/**
 * 1-Block Split (backward-compatible helper): peels off 1 period from the end of a block.
 */
export function splitBlockByOne(allEntries, targetEntry, opts = {}) {
  const len = Number(targetEntry?.length) || 1
  if (len <= 1) return null
  const res = splitBlockAtBoundary(allEntries, targetEntry, len - 1, opts)
  return res.ok ? res.entries : null
}

/**
 * Evaluate whether two blocks are eligible to merge under ALL Section 11 rules.
 */
export function evaluateMergePair(
  entryA,
  entryB,
  { tables = null, allEntries = null, customConstraints = [], requireSameLineage = true } = {},
) {
  if (!entryA || !entryB || getEntryKey(entryA) === getEntryKey(entryB)) {
    return {
      eligible: false,
      reasonCode: 'SAME_BLOCK',
      reasonTh: 'ต้องเลือกคาบเรียน 2 ช่วงที่แตกต่างกัน',
      reasonEn: 'Two distinct lesson blocks are required.',
    }
  }

  if (entryA.section_id !== entryB.section_id) {
    return {
      eligible: false,
      reasonCode: 'DIFFERENT_SECTION',
      reasonTh: 'ไม่สามารถรวมคาบเรียนจากคนละตอนเรียนได้',
      reasonEn: 'Cannot merge blocks from different sections.',
    }
  }

  if (requireSameLineage) {
    const grpA = getSplitGroupId(entryA)
    const grpB = getSplitGroupId(entryB)
    if (!grpA || !grpB || grpA !== grpB) {
      return {
        eligible: false,
        reasonCode: 'DIFFERENT_LINEAGE',
        reasonTh: 'รวมได้เฉพาะคาบเรียนที่เคยตัดแบ่งมาจากช่วงเรียนเดียวกันเท่านั้น',
        reasonEn: 'Only blocks previously split from the same original lesson can be merged.',
      }
    }
  }

  if (entryA.day !== entryB.day) {
    return {
      eligible: false,
      reasonCode: 'DIFFERENT_DAY',
      reasonTh: 'ไม่สามารถรวมคาบเรียนที่อยู่คนละวันได้',
      reasonEn: 'Cannot merge blocks on different days.',
    }
  }

  if (entryA.room_id !== entryB.room_id) {
    return {
      eligible: false,
      reasonCode: 'DIFFERENT_ROOM',
      reasonTh: 'ไม่สามารถรวมคาบเรียนที่อยู่คนละห้องได้',
      reasonEn: 'Cannot merge blocks assigned to different rooms.',
    }
  }

  const startA = Number(entryA.start_period)
  const lenA = Number(entryA.length)
  const startB = Number(entryB.start_period)
  const lenB = Number(entryB.length)
  const leftBlock = startA <= startB ? entryA : entryB
  const rightBlock = startA <= startB ? entryB : entryA
  const leftStart = Number(leftBlock.start_period)
  const leftLen = Number(leftBlock.length)
  const rightStart = Number(rightBlock.start_period)
  const rightLen = Number(rightBlock.length)

  if (leftStart + leftLen !== rightStart) {
    return {
      eligible: false,
      reasonCode: 'NOT_ADJACENT',
      reasonTh: 'ไม่สามารถรวมคาบได้ เนื่องจากคาบเรียนไม่ติดกัน',
      reasonEn: 'Cannot merge because the lesson blocks are not adjacent.',
    }
  }

  const mergedLength = leftLen + rightLen
  if (crossesLunchBreak(leftStart, mergedLength)) {
    return {
      eligible: false,
      reasonCode: 'LUNCH_BREAK',
      reasonTh: 'ไม่สามารถรวมคาบข้ามเวลาพักกลางวันได้',
      reasonEn: 'Cannot merge blocks across the lunch break.',
    }
  }

  if (tables) {
    const ctx = buildSchedulingContext(tables)
    const sec = ctx.sectionMap.get(leftBlock.section_id)
    if (!sec) {
      return {
        eligible: false,
        reasonCode: 'SECTION_MISSING',
        reasonTh: 'ไม่พบข้อมูลตอนเรียน',
        reasonEn: 'Section not found.',
      }
    }
    for (let p = leftStart; p < leftStart + mergedLength; p += 1) {
      const ts = ctx.slotMap.get(`${leftBlock.day}|${p}`)
      if (!ts || !ts.isAvailable) {
        return {
          eligible: false,
          reasonCode: 'UNAVAILABLE_SLOT',
          reasonTh: 'ไม่สามารถรวมคาบผ่านช่วงเวลาที่ปิดใช้งานได้',
          reasonEn: 'Cannot merge across an unavailable period.',
        }
      }
    }
  }

  // Verify no hard constraint is broken if full schedule + tables provided
  if (tables && Array.isArray(allEntries) && allEntries.length > 0) {
    const candidate = buildMergedEntriesList(allEntries, leftBlock, rightBlock)
    const beforeAudit = auditSchedule(tables, allEntries, customConstraints)
    const afterAudit = auditSchedule(tables, candidate.entries, customConstraints)
    if (afterAudit.totalHardViolations > beforeAudit.totalHardViolations) {
      return {
        eligible: false,
        reasonCode: 'CONSTRAINT_VIOLATION',
        reasonTh: 'ไม่สามารถรวมคาบได้เนื่องจากขัดกับข้อบังคับของตารางสอน',
        reasonEn: 'Cannot merge: this operation violates a hard scheduling constraint.',
      }
    }
  }

  return {
    eligible: true,
    leftBlock,
    rightBlock,
    mergedStart: leftStart,
    mergedLength,
  }
}

function buildMergedEntriesList(allEntries, leftBlock, rightBlock) {
  const keyL = getEntryKey(leftBlock)
  const keyR = getEntryKey(rightBlock)
  const start = Math.min(Number(leftBlock.start_period), Number(rightBlock.start_period))
  const length = Number(leftBlock.length) + Number(rightBlock.length)
  const keepMeetingNo = Math.min(Number(leftBlock.meeting_no), Number(rightBlock.meeting_no))
  const originalBlockId = leftBlock.originalBlockId || rightBlock.originalBlockId || undefined
  const splitGroupId = leftBlock.splitGroupId || rightBlock.splitGroupId || undefined

  // Check if any OTHER sibling block still remains in the same splitGroupId after merging these two
  const hasRemainingSibling =
    Boolean(splitGroupId) &&
    allEntries.some(
      (e) => getEntryKey(e) !== keyL && getEntryKey(e) !== keyR && getSplitGroupId(e) === splitGroupId,
    )

  const mergedBlock = {
    section_id: leftBlock.section_id,
    meeting_no: keepMeetingNo,
    day: leftBlock.day,
    start_period: start,
    length,
    room_id: leftBlock.room_id,
    ...(originalBlockId ? { originalBlockId } : {}),
    ...(hasRemainingSibling && splitGroupId ? { splitGroupId } : {}),
    stableBlockId: leftBlock.stableBlockId || `${leftBlock.section_id}#${keepMeetingNo}`,
  }

  const next = []
  let inserted = false
  for (const e of allEntries) {
    const k = getEntryKey(e)
    if (k === keyL || k === keyR) {
      if (!inserted) {
        next.push(mergedBlock)
        inserted = true
      }
    } else {
      next.push({ ...e })
    }
  }
  return { entries: next, mergedBlock }
}

/**
 * Find every unique eligible adjacent split-block merge boundary in the given visible entries.
 * Each boundary pair is counted exactly once.
 */
export function findEligibleMergeBoundaries(
  visibleEntries = [],
  { tables = null, allEntries = null, customConstraints = [] } = {},
) {
  const byDay = new Map()
  for (const e of visibleEntries || []) {
    if (!e?.day) continue
    if (!byDay.has(e.day)) byDay.set(e.day, [])
    byDay.get(e.day).push(e)
  }

  const boundaries = []
  const seenPairs = new Set()

  for (const [day, list] of byDay.entries()) {
    const sorted = [...list].sort(
      (a, b) => Number(a.start_period) - Number(b.start_period) || Number(a.meeting_no) - Number(b.meeting_no),
    )
    for (let i = 0; i < sorted.length; i += 1) {
      const left = sorted[i]
      const leftEnd = Number(left.start_period) + Number(left.length) - 1
      for (let j = i + 1; j < sorted.length; j += 1) {
        const right = sorted[j]
        if (Number(right.start_period) > leftEnd + 1) break
        if (Number(right.start_period) !== leftEnd + 1) continue

        const pairId = `${getEntryKey(left)}::${getEntryKey(right)}`
        if (seenPairs.has(pairId)) continue

        const check = evaluateMergePair(left, right, {
          tables,
          allEntries,
          customConstraints,
          requireSameLineage: true,
        })
        if (check.eligible) {
          seenPairs.add(pairId)
          boundaries.push({
            id: pairId,
            day,
            room_id: left.room_id,
            boundaryAfterPeriod: leftEnd,
            leftEntry: left,
            rightEntry: right,
            leftKey: getEntryKey(left),
            rightKey: getEntryKey(right),
            leftLength: Number(left.length),
            rightLength: Number(right.length),
            mergedLength: check.mergedLength,
          })
        }
      }
    }
  }
  return boundaries
}

/**
 * Strict lineage-validated merge for Merge Mode.
 */
export function mergeSplitBlocks(
  allEntries,
  entryA,
  entryB,
  { tables = null, customConstraints = [] } = {},
) {
  const check = evaluateMergePair(entryA, entryB, {
    tables,
    allEntries,
    customConstraints,
    requireSameLineage: true,
  })
  if (!check.eligible) {
    return {
      ok: false,
      reasonCode: check.reasonCode,
      reasonTh: check.reasonTh,
      reasonEn: check.reasonEn,
    }
  }
  const { entries, mergedBlock } = buildMergedEntriesList(allEntries, check.leftBlock, check.rightBlock)
  return {
    ok: true,
    entries,
    mergedBlock,
    leftLength: Number(check.leftBlock.length),
    rightLength: Number(check.rightBlock.length),
    mergedLength: check.mergedLength,
  }
}

/**
 * Find an adjacent block of the same section on the same day & same room that can be merged
 * without crossing lunch break (P4 -> P5). Used by normal detail dialog manual merge.
 */
export function findMergeablePartner(allEntries, targetEntry, { requireSameLineage = false } = {}) {
  const tKey = getEntryKey(targetEntry)
  return (
    allEntries.find((other) => {
      if (getEntryKey(other) === tKey) return false
      return evaluateMergePair(targetEntry, other, { requireSameLineage }).eligible
    }) || null
  )
}

export function mergeTwoBlocks(allEntries, entryA, entryB) {
  const startA = Number(entryA.start_period)
  const startB = Number(entryB.start_period)
  const left = startA <= startB ? entryA : entryB
  const right = startA <= startB ? entryB : entryA
  return buildMergedEntriesList(allEntries, left, right).entries
}
