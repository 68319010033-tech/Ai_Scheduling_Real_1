import { buildSchedulingContext, crossesLunchBreak } from './diagnostics.js'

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

  // Check H10 (same section cannot have two non-split meetings on the same day unless split siblings)
  // Note: If user split a block into adjacent pieces on the same day, allow moving within same day only if adjacent or distinct meeting
  const sameSectionSameDay = others.filter(
    (e) => e.section_id === movingEntry.section_id && e.day === targetDay,
  )
  // Allow same day ONLY if it's adjacent (so user can re-position split blocks cleanly) or disallow distinct multi-day meetings
  const hasNonAdjacentSameDay = sameSectionSameDay.some((other) => {
    const oStart = Number(other.start_period)
    const oEnd = oStart + Number(other.length) - 1
    return !(endP + 1 === oStart || oEnd + 1 === startP)
  })
  if (hasNonAdjacentSameDay) {
    return {
      valid: false,
      ruleId: 'H10',
      shortTh: 'ซ้ำวัน (H10)',
      shortEn: 'Same day (H10)',
      reasonTh: `ตอนเรียน ${sec.section_id} มีช่วงเรียนอื่นในวัน${targetDay}แล้ว (H10)`,
      reasonEn: `Section ${sec.section_id} already meets on ${targetDay} (H10)`,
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
 * 1-Block Split: peel off 1 period from the end of a multi-period block (length > 1).
 */
export function splitBlockByOne(allEntries, targetEntry) {
  const len = Number(targetEntry.length) || 1
  if (len <= 1) return null
  const key = getEntryKey(targetEntry)
  const maxMeetingNo = allEntries
    .filter((e) => e.section_id === targetEntry.section_id)
    .reduce((m, e) => Math.max(m, Number(e.meeting_no) || 0), 0)

  const next = []
  for (const e of allEntries) {
    if (getEntryKey(e) === key) {
      next.push({
        ...e,
        length: len - 1,
      })
      next.push({
        section_id: e.section_id,
        meeting_no: maxMeetingNo + 1,
        day: e.day,
        start_period: Number(e.start_period) + (len - 1),
        length: 1,
        room_id: e.room_id,
      })
    } else {
      next.push({ ...e })
    }
  }
  return next
}

/**
 * Find an adjacent block of the same section on the same day & same room that can be merged
 * without crossing lunch break (P4 -> P5).
 */
export function findMergeablePartner(allEntries, targetEntry) {
  const tStart = Number(targetEntry.start_period)
  const tEnd = tStart + Number(targetEntry.length) - 1
  const tKey = getEntryKey(targetEntry)

  return (
    allEntries.find((other) => {
      if (getEntryKey(other) === tKey) return false
      if (other.section_id !== targetEntry.section_id) return false
      if (other.day !== targetEntry.day) return false
      if (other.room_id !== targetEntry.room_id) return false

      const oStart = Number(other.start_period)
      const oEnd = oStart + Number(other.length) - 1
      const adjacentRight = tEnd + 1 === oStart
      const adjacentLeft = oEnd + 1 === tStart
      if (!adjacentRight && !adjacentLeft) return false

      const mergedStart = Math.min(tStart, oStart)
      const mergedLen = Number(targetEntry.length) + Number(other.length)
      return !crossesLunchBreak(mergedStart, mergedLen)
    }) || null
  )
}

export function mergeTwoBlocks(allEntries, entryA, entryB) {
  const keyA = getEntryKey(entryA)
  const keyB = getEntryKey(entryB)
  const start = Math.min(Number(entryA.start_period), Number(entryB.start_period))
  const length = Number(entryA.length) + Number(entryB.length)
  const keepMeetingNo = Math.min(Number(entryA.meeting_no), Number(entryB.meeting_no))

  const next = []
  let inserted = false
  for (const e of allEntries) {
    const k = getEntryKey(e)
    if (k === keyA || k === keyB) {
      if (!inserted) {
        next.push({
          section_id: entryA.section_id,
          meeting_no: keepMeetingNo,
          day: entryA.day,
          start_period: start,
          length,
          room_id: entryA.room_id,
        })
        inserted = true
      }
    } else {
      next.push({ ...e })
    }
  }
  return next
}
