import {
  CANONICAL_DAYS,
  DAY_ORDER_MAP,
  parseBlockPattern,
  parseGroupIds,
} from './schema.js'

/**
 * Build indexed helpers from the 9 tables so diagnostics, solver, and validator
 * all read identical normalized structures.
 */
export function buildSchedulingContext(tables) {
  const timeslots = (tables.timeslots?.rows || []).map((r) => ({
    day: String(r.day || '').trim(),
    dayOrder: Number(r.day_order) || DAY_ORDER_MAP[String(r.day || '').trim()] || 99,
    period: Number(r.period) || 0,
    time: String(r.time || '').trim(),
    isAvailable: String(r.is_available ?? '1').trim() === '1',
    note: String(r.note || '').trim(),
  }))

  const dayList = Array.from(new Set(timeslots.map((t) => t.day).filter(Boolean))).sort(
    (a, b) => (DAY_ORDER_MAP[a] || 99) - (DAY_ORDER_MAP[b] || 99),
  )
  const days = dayList.length > 0 ? dayList : [...CANONICAL_DAYS]

  const periodList = Array.from(new Set(timeslots.map((t) => t.period).filter((p) => p > 0))).sort(
    (a, b) => a - b,
  )
  const periods = periodList.length > 0 ? periodList : [1, 2, 3, 4, 5, 6, 7, 8]

  const slotMap = new Map()
  for (const ts of timeslots) {
    slotMap.set(`${ts.day}|${ts.period}`, ts)
  }

  const teachers = (tables.teachers?.rows || []).map((r) => ({
    teacher_id: String(r.teacher_id || '').trim(),
    teacher_name: String(r.teacher_name || '').trim(),
    department: String(r.department || '').trim(),
    max_periods_per_day: Number(r.max_periods_per_day) || 6,
    max_periods_per_week: Number(r.max_periods_per_week) || 20,
  }))
  const teacherMap = new Map(teachers.map((t) => [t.teacher_id, t]))

  const teacherUnavailSet = new Set()
  const teacherUnavailReason = new Map()
  for (const r of tables.teacher_unavailability?.rows || []) {
    const tid = String(r.teacher_id || '').trim()
    const d = String(r.day || '').trim()
    const p = Number(r.period) || 0
    if (tid && d && p) {
      const k = `${tid}|${d}|${p}`
      teacherUnavailSet.add(k)
      teacherUnavailReason.set(k, String(r.reason || 'ไม่สะดวกสอน').trim())
    }
  }

  const rooms = (tables.rooms?.rows || []).map((r) => ({
    room_id: String(r.room_id || '').trim(),
    room_name: String(r.room_name || '').trim(),
    room_type: String(r.room_type || '').trim(),
    capacity: Number(r.capacity) || 0,
    building: String(r.building || '').trim(),
  }))
  const roomMap = new Map(rooms.map((r) => [r.room_id, r]))

  const subjects = (tables.subjects?.rows || []).map((r) => ({
    subject_id: String(r.subject_id || '').trim(),
    subject_name: String(r.subject_name || '').trim(),
    department: String(r.department || '').trim(),
    theory: Number(r.theory) || 0,
    practice: Number(r.practice) || 0,
    credits: Number(r.credits) || 0,
    periods_per_week: Number(r.periods_per_week) || 0,
    block_pattern: String(r.block_pattern || '').trim(),
    room_type: String(r.room_type || '').trim(),
  }))
  const subjectMap = new Map(subjects.map((s) => [s.subject_id, s]))

  const groups = (tables.groups?.rows || []).map((r) => ({
    group_id: String(r.group_id || '').trim(),
    group_name: String(r.group_name || '').trim(),
    department: String(r.department || '').trim(),
    level: String(r.level || '').trim(),
    size: Number(r.size) || 0,
  }))
  const groupMap = new Map(groups.map((g) => [g.group_id, g]))

  const sections = (tables.sections?.rows || []).map((r) => {
    const subjectId = String(r.subject_id || '').trim()
    const subj = subjectMap.get(subjectId)
    const blocks = parseBlockPattern(r.block_pattern || subj?.block_pattern || '')
    return {
      section_id: String(r.section_id || '').trim(),
      subject_id: subjectId,
      subject_name: String(r.subject_name || subj?.subject_name || '').trim(),
      teacher_id: String(r.teacher_id || '').trim(),
      group_ids: parseGroupIds(r.group_ids),
      total_students: Number(r.total_students) || 0,
      periods_per_week: Number(r.periods_per_week) || blocks.reduce((a, b) => a + b, 0),
      block_pattern: String(r.block_pattern || '').trim(),
      blocks,
      required_room_type: String(r.required_room_type || subj?.room_type || '').trim(),
    }
  })
  const sectionMap = new Map(sections.map((s) => [s.section_id, s]))

  const students = (tables.students?.rows || []).map((r) => ({
    student_id: String(r.student_id || '').trim(),
    student_name: String(r.student_name || '').trim(),
    group_id: String(r.group_id || '').trim(),
  }))
  const studentMap = new Map(students.map((s) => [s.student_id, s]))

  const extraEnrollments = (tables.extra_enrollments?.rows || []).map((r) => ({
    student_id: String(r.student_id || '').trim(),
    section_id: String(r.section_id || '').trim(),
    subject_id: String(r.subject_id || '').trim(),
    note: String(r.note || '').trim(),
  }))

  // H4 conflict lookup:
  // - sectionExtraStudents: section_id -> Set<student_id>
  // - extraStudentGroup: student_id -> primary group_id
  // - groupExtraStudents: group_id -> Set<student_id> (ONLY students appearing in extra_enrollments!)
  // - extraStudentSections: student_id -> Set<section_id>
  const sectionExtraStudents = new Map()
  const extraStudentGroup = new Map()
  const groupExtraStudents = new Map()
  const extraStudentSections = new Map()

  for (const ex of extraEnrollments) {
    if (!ex.student_id || !ex.section_id) continue
    const stu = studentMap.get(ex.student_id)
    if (!sectionExtraStudents.has(ex.section_id)) sectionExtraStudents.set(ex.section_id, new Set())
    sectionExtraStudents.get(ex.section_id).add(ex.student_id)

    if (!extraStudentSections.has(ex.student_id)) extraStudentSections.set(ex.student_id, new Set())
    extraStudentSections.get(ex.student_id).add(ex.section_id)

    if (stu?.group_id) {
      extraStudentGroup.set(ex.student_id, stu.group_id)
      if (!groupExtraStudents.has(stu.group_id)) groupExtraStudents.set(stu.group_id, new Set())
      groupExtraStudents.get(stu.group_id).add(ex.student_id)
    }
  }

  // For each section, which extra-enrollment student IDs participate (either via primary group or extra enrollment)
  const sectionTrackedStudents = new Map()
  for (const sec of sections) {
    const tracked = new Set()
    const direct = sectionExtraStudents.get(sec.section_id)
    if (direct) direct.forEach((sid) => tracked.add(sid))
    for (const gid of sec.group_ids) {
      const grpExtra = groupExtraStudents.get(gid)
      if (grpExtra) grpExtra.forEach((sid) => tracked.add(sid))
    }
    sectionTrackedStudents.set(sec.section_id, Array.from(tracked))
  }

  // Expand sections into individual schedulable meetings
  const meetings = []
  for (const sec of sections) {
    sec.blocks.forEach((len, idx) => {
      meetings.push({
        key: `${sec.section_id}#${idx + 1}`,
        section_id: sec.section_id,
        meeting_no: idx + 1,
        total_meetings: sec.blocks.length,
        length: len,
        subject_id: sec.subject_id,
        subject_name: sec.subject_name,
        teacher_id: sec.teacher_id,
        group_ids: sec.group_ids,
        total_students: sec.total_students,
        required_room_type: sec.required_room_type,
        tracked_students: sectionTrackedStudents.get(sec.section_id) || [],
      })
    })
  }

  return {
    timeslots,
    days,
    periods,
    slotMap,
    teachers,
    teacherMap,
    teacherUnavailSet,
    teacherUnavailReason,
    rooms,
    roomMap,
    subjects,
    subjectMap,
    groups,
    groupMap,
    sections,
    sectionMap,
    students,
    studentMap,
    extraEnrollments,
    sectionExtraStudents,
    extraStudentGroup,
    groupExtraStudents,
    extraStudentSections,
    sectionTrackedStudents,
    meetings,
  }
}

/**
 * Helper: Does a block [startPeriod .. startPeriod + length - 1] cross lunch (P4 -> P5)?
 */
export function crossesLunchBreak(startPeriod, length) {
  const endPeriod = startPeriod + length - 1
  return startPeriod <= 4 && endPeriod >= 5
}

/**
 * Proactive Pre-Check Diagnostics evaluated BEFORE running the solver.
 * Returns:
 * - overallStatus: 'ready' | 'tight' | 'conflict'
 * - ruleBadges: Map<ruleId, { status: 'ok'|'tight'|'conflict', shortTh, shortEn, details: [...] }>
 * - customBadges: Map<constraintId, { status: 'ok'|'tight'|'conflict', conflictsWith: string[], messageTh, messageEn }>
 * - blockers: Array<{ code, conflictsWith: string[], titleTh, titleEn, detailTh, detailEn, constraintId? }>
 * - warnings: Array<{ code, conflictsWith: string[], titleTh, titleEn, detailTh, detailEn, constraintId? }>
 * - roomUtilization: Array<{ roomType, roomsCount, requiredPeriods, capacityPeriods, percent }>
 */
export function runProactiveDiagnostics(tables, customConstraints = [], softConfig = {}) {
  const ctx = buildSchedulingContext(tables)
  const blockers = []
  const warnings = []
  const ruleBadges = {}
  const customBadges = {}

  const setRuleBadge = (ruleId, status, shortTh, shortEn, detail = null) => {
    const rank = { ok: 0, tight: 1, conflict: 2 }
    const existing = ruleBadges[ruleId]
    if (!existing || rank[status] > rank[existing.status]) {
      ruleBadges[ruleId] = {
        status,
        shortTh,
        shortEn,
        details: detail ? [...(existing?.details || []), detail] : existing?.details || [],
      }
    } else if (detail) {
      existing.details.push(detail)
    }
  }

  const availableSlots = ctx.timeslots.filter((t) => t.isAvailable)
  const availableSlotCount = availableSlots.length

  // Build custom block sets (enabled only)
  const enabledCustom = (customConstraints || []).filter((c) => c.enabled !== false)
  const customTeacherBlocks = new Map() // `${tid}|${day}|${period}` -> constraint
  const customGroupBlocks = new Map() // `${gid}|${day}|${period}` -> constraint

  for (const c of enabledCustom) {
    if (c.type === 'block_teacher' && c.teacher_id && c.day && c.period) {
      customTeacherBlocks.set(`${c.teacher_id}|${c.day}|${Number(c.period)}`, c)
    }
    if (c.type === 'block_group' && c.group_id && c.day && c.period) {
      customGroupBlocks.set(`${c.group_id}|${c.day}|${Number(c.period)}`, c)
    }
  }

  // 1. Room-type capacity & H5/H6 checks
  const roomTypes = Array.from(
    new Set([
      ...ctx.rooms.map((r) => r.room_type),
      ...ctx.sections.map((s) => s.required_room_type),
    ]),
  ).filter(Boolean)

  const roomUtilization = []
  for (const rt of roomTypes) {
    const matchingRooms = ctx.rooms.filter((r) => r.room_type === rt)
    const reqSections = ctx.sections.filter((s) => s.required_room_type === rt)
    const requiredPeriods = reqSections.reduce((sum, s) => sum + s.periods_per_week, 0)
    const capacityPeriods = matchingRooms.length * availableSlotCount
    const percent = capacityPeriods > 0 ? Math.round((requiredPeriods / capacityPeriods) * 100) : requiredPeriods > 0 ? 999 : 0

    roomUtilization.push({
      roomType: rt,
      roomsCount: matchingRooms.length,
      requiredPeriods,
      capacityPeriods,
      percent,
    })

    if (requiredPeriods > 0 && matchingRooms.length === 0) {
      const msgTh = `ไม่มีห้องประเภท '${rt}' สำหรับรองรับตอนเรียน ${reqSections.length} ตอน (${requiredPeriods} คาบ)`
      const msgEn = `No rooms of type '${rt}' available for ${reqSections.length} sections (${requiredPeriods} periods).`
      blockers.push({ code: 'ROOM_TYPE_MISSING', conflictsWith: ['H5', 'H12'], titleTh: `ขาดห้องประเภท ${rt}`, titleEn: `Missing room type ${rt}`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H5', 'conflict', 'จัดไม่ได้ / ขาดห้อง', 'Conflict / Missing room', msgTh)
    } else if (capacityPeriods > 0 && requiredPeriods > capacityPeriods) {
      const msgTh = `ห้องประเภท '${rt}' ต้องการ ${requiredPeriods} คาบ แต่มีคาบห้องว่างรวมเพียง ${capacityPeriods} คาบ (${matchingRooms.length} ห้อง × ${availableSlotCount} คาบ)`
      const msgEn = `Room type '${rt}' needs ${requiredPeriods} periods but only ${capacityPeriods} room-periods exist.`
      blockers.push({ code: 'ROOM_POOL_OVERLOAD', conflictsWith: ['H2', 'H5', 'H8', 'H12'], titleTh: `คาบห้อง ${rt} ไม่พอ`, titleEn: `${rt} room capacity exceeded`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H2', 'conflict', 'จัดไม่ได้ / ห้องไม่พอ', 'Conflict / Overbooked', msgTh)
      setRuleBadge('H5', 'conflict', 'จัดไม่ได้ / ห้องไม่พอ', 'Conflict / Overbooked', msgTh)
    } else if (percent >= 85) {
      const msgTh = `ห้องประเภท '${rt}' ใช้งานหนาแน่น ${percent}% (${requiredPeriods}/${capacityPeriods} คาบ)`
      const msgEn = `Room type '${rt}' utilization is tight at ${percent}% (${requiredPeriods}/${capacityPeriods}).`
      warnings.push({ code: 'ROOM_POOL_TIGHT', conflictsWith: ['H2', 'H5'], titleTh: `ห้อง ${rt} ค่อนข้างแน่น (${percent}%)`, titleEn: `${rt} rooms tight (${percent}%)`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H5', 'tight', `แน่นมาก ${percent}%`, `Tight ${percent}%`, msgTh)
    }
  }

  // Section-level H6 check
  for (const sec of ctx.sections) {
    const eligible = ctx.rooms.filter((r) => r.room_type === sec.required_room_type && r.capacity >= sec.total_students)
    if (eligible.length === 0) {
      const msgTh = `ตอนเรียน ${sec.section_id} (${sec.subject_id}) มี นศ. ${sec.total_students} คน ไม่มีห้อง '${sec.required_room_type}' ที่จุได้พอ`
      const msgEn = `Section ${sec.section_id} (${sec.total_students} students) has no '${sec.required_room_type}' room with enough capacity.`
      blockers.push({ code: 'CAPACITY_IMPOSSIBLE', conflictsWith: ['H5', 'H6', 'H12'], titleTh: `ความจุห้องไม่พอสำหรับ ${sec.section_id}`, titleEn: `No room fits ${sec.section_id}`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H6', 'conflict', 'จัดไม่ได้ / ความจุไม่พอ', 'Conflict / Too small', msgTh)
    }
  }

  // 2. Teacher workload & slot availability (H1, H7, H8, H9, H11, custom block_teacher)
  const teacherAssigned = new Map()
  const teacherMaxBlock = new Map()
  for (const sec of ctx.sections) {
    teacherAssigned.set(sec.teacher_id, (teacherAssigned.get(sec.teacher_id) || 0) + sec.periods_per_week)
    const maxB = Math.max(0, ...sec.blocks)
    teacherMaxBlock.set(sec.teacher_id, Math.max(teacherMaxBlock.get(sec.teacher_id) || 0, maxB))
  }

  for (const t of ctx.teachers) {
    const assigned = teacherAssigned.get(t.teacher_id) || 0
    if (assigned === 0) continue

    let freeSlots = 0
    let customBlockedCount = 0
    let maxContiguousBlock = 0

    for (const day of ctx.days) {
      for (const half of [[1, 2, 3, 4], [5, 6, 7, 8]]) {
        let run = 0
        for (const p of half) {
          const ts = ctx.slotMap.get(`${day}|${p}`)
          if (!ts || !ts.isAvailable) {
            run = 0
            continue
          }
          const k = `${t.teacher_id}|${day}|${p}`
          if (ctx.teacherUnavailSet.has(k)) {
            run = 0
            continue
          }
          if (customTeacherBlocks.has(k)) {
            customBlockedCount += 1
            run = 0
            continue
          }
          freeSlots += 1
          run += 1
          if (run > maxContiguousBlock) maxContiguousBlock = run
        }
      }
    }

    if (assigned > t.max_periods_per_week) {
      const msgTh = `ครู ${t.teacher_id} (${t.teacher_name}) สอนรวม ${assigned} คาบ เกิน max_periods_per_week (${t.max_periods_per_week})`
      const msgEn = `Teacher ${t.teacher_id} has ${assigned} periods > max_periods_per_week (${t.max_periods_per_week}).`
      blockers.push({ code: 'TEACHER_MAX_WEEK', conflictsWith: ['H11', 'H12'], titleTh: `ภาระสอนครู ${t.teacher_id} เกินเพดานสัปดาห์`, titleEn: `Teacher ${t.teacher_id} weekly cap exceeded`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H11', 'conflict', 'จัดไม่ได้ / เกินเพดานครู', 'Conflict / Teacher cap', msgTh)
    }

    const dailyTotalCap = ctx.days.length * t.max_periods_per_day
    if (assigned > dailyTotalCap) {
      const msgTh = `ครู ${t.teacher_id} สอนรวม ${assigned} คาบ เกินเพดาน 5 วัน × ${t.max_periods_per_day} คาบ/วัน (${dailyTotalCap})`
      const msgEn = `Teacher ${t.teacher_id} has ${assigned} periods > ${dailyTotalCap} max weekly from daily cap.`
      blockers.push({ code: 'TEACHER_MAX_DAY', conflictsWith: ['H11', 'H12'], titleTh: `ภาระสอนครู ${t.teacher_id} เกินเพดานรายวัน`, titleEn: `Teacher ${t.teacher_id} daily cap exceeded`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H11', 'conflict', 'จัดไม่ได้ / เกินเพดานวัน', 'Conflict / Daily cap', msgTh)
    }

    if (assigned > freeSlots) {
      const conflicts = ['H1', 'H7', 'H8', 'H12']
      if (customBlockedCount > 0) conflicts.push('Custom')
      const msgTh = `ครู ${t.teacher_id} (${t.teacher_name}) ต้องสอน ${assigned} คาบ แต่เหลือคาบว่างเพียง ${freeSlots} คาบ${customBlockedCount > 0 ? ` (ถูกล็อกเพิ่มจากเงื่อนไขกำหนดเอง ${customBlockedCount} คาบ)` : ''}`
      const msgEn = `Teacher ${t.teacher_id} needs ${assigned} periods but only ${freeSlots} free slots remain.`
      blockers.push({ code: 'TEACHER_SLOTS_SHORT', conflictsWith: conflicts, titleTh: `คาบว่างครู ${t.teacher_id} ไม่พอสอน`, titleEn: `Not enough free slots for ${t.teacher_id}`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H7', 'conflict', 'จัดไม่ได้ / คาบครูไม่พอ', 'Conflict / Teacher slots', msgTh)
    }

    const neededBlock = teacherMaxBlock.get(t.teacher_id) || 0
    if (neededBlock > maxContiguousBlock) {
      const msgTh = `ครู ${t.teacher_id} มีวิชาที่ต้องสอนติดกัน ${neededBlock} คาบ แต่คาบว่างติดกันสูงสุดที่เหลือมีเพียง ${maxContiguousBlock} คาบ`
      const msgEn = `Teacher ${t.teacher_id} has a ${neededBlock}-period block but max contiguous free span is ${maxContiguousBlock}.`
      blockers.push({ code: 'TEACHER_BLOCK_STARVED', conflictsWith: ['H7', 'H8', 'H9', 'Custom'], titleTh: `ครู ${t.teacher_id} ไม่มีช่วงคาบติดกัน ${neededBlock} คาบ`, titleEn: `Teacher ${t.teacher_id} lacks ${neededBlock}-period contiguous block`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H9', 'conflict', 'จัดไม่ได้ / ช่วงติดกันไม่พอ', 'Conflict / Block starved', msgTh)
    }
  }

  // 3. Group workload & S3 check (H3, H8, S3, custom block_group)
  const groupAssigned = new Map()
  for (const sec of ctx.sections) {
    for (const gid of sec.group_ids) {
      groupAssigned.set(gid, (groupAssigned.get(gid) || 0) + sec.periods_per_week)
    }
  }

  // Max periods/week under S3 (<=7/day, accounting for available slots per day e.g. Wed=6)
  const maxWeeklyUnderS3 = ctx.days.reduce((sum, day) => {
    const dayAvail = ctx.periods.filter((p) => ctx.slotMap.get(`${day}|${p}`)?.isAvailable).length
    return sum + Math.min(7, dayAvail)
  }, 0)

  for (const g of ctx.groups) {
    const assigned = groupAssigned.get(g.group_id) || 0
    let freeForGroup = 0
    let customBlocked = 0
    for (const ts of availableSlots) {
      if (customGroupBlocks.has(`${g.group_id}|${ts.day}|${ts.period}`)) {
        customBlocked += 1
      } else {
        freeForGroup += 1
      }
    }

    if (assigned > freeForGroup) {
      const msgTh = `กลุ่ม ${g.group_id} มีคาบเรียน ${assigned} คาบ แต่เหลือคาบว่างเพียง ${freeForGroup} คาบ${customBlocked > 0 ? ` (ถูกล็อกเพิ่ม ${customBlocked} คาบ)` : ''}`
      const msgEn = `Group ${g.group_id} needs ${assigned} periods but only ${freeForGroup} slots remain.`
      blockers.push({ code: 'GROUP_SLOTS_SHORT', conflictsWith: ['H3', 'H8', 'H12', ...(customBlocked ? ['Custom'] : [])], titleTh: `คาบว่างกลุ่ม ${g.group_id} ไม่พอ`, titleEn: `Group ${g.group_id} slots exceeded`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('H3', 'conflict', 'จัดไม่ได้ / คาบกลุ่มไม่พอ', 'Conflict / Group slots', msgTh)
    } else if (softConfig?.S3?.enabled !== false && assigned > maxWeeklyUnderS3) {
      const msgTh = `กลุ่ม ${g.group_id} มี ${assigned} คาบ/สัปดาห์ เกินเพดาน S3 (${maxWeeklyUnderS3} คาบ) จะมีบางวันเรียน 8 คาบ`
      const msgEn = `Group ${g.group_id} has ${assigned} periods/wk (> ${maxWeeklyUnderS3} under S3); some day will exceed 7 periods.`
      warnings.push({ code: 'S3_SOFT_TENSION', conflictsWith: ['S3', 'H8'], titleTh: `กลุ่ม ${g.group_id} แน่นเกินเพดาน S3`, titleEn: `Group ${g.group_id} exceeds S3 target`, detailTh: msgTh, detailEn: msgEn })
      setRuleBadge('S3', 'tight', 'แน่นมาก / มีวัน 8 คาบ', 'Tight / 8-period day', msgTh)
    }
  }

  // 4. Custom Constraints Deep Cross-Rule Compatibility Checks!
  const pinnedList = []
  for (const c of enabledCustom) {
    const conflictsWith = []
    const reasonsTh = []
    const reasonsEn = []

    if (c.type === 'pin_section') {
      const sec = ctx.sectionMap.get(c.section_id)
      const meetingNo = Number(c.meeting_no) || 1
      const startP = Number(c.start_period) || 0
      const day = String(c.day || '').trim()

      if (!sec) {
        conflictsWith.push('H12')
        reasonsTh.push(`ไม่พบตอนเรียน '${c.section_id}' ในชุดข้อมูล`)
        reasonsEn.push(`Section '${c.section_id}' not found in dataset`)
      } else {
        const len = sec.blocks[meetingNo - 1]
        if (!len) {
          conflictsWith.push('H9')
          reasonsTh.push(`ตอนเรียน ${sec.section_id} มีเพียง ${sec.blocks.length} ช่วง (ไม่มีช่วงที่ ${meetingNo})`)
          reasonsEn.push(`Section ${sec.section_id} has only ${sec.blocks.length} meeting(s)`)
        } else {
          const endP = startP + len - 1
          const maxPeriod = Math.max(...ctx.periods)
          if (startP < 1 || endP > maxPeriod) {
            conflictsWith.push('H9')
            reasonsTh.push(`เริ่มคาบ ${startP} ยาว ${len} คาบ ทะลุคาบสุดท้าย (${maxPeriod})`)
            reasonsEn.push(`Start P${startP} + length ${len} exceeds max period ${maxPeriod}`)
          }
          if (crossesLunchBreak(startP, len)) {
            conflictsWith.push('H9')
            reasonsTh.push(`คาบ ${startP}–${endP} คร่อมพักกลางวัน (คาบ 4 → 5) ขัดกับ H9`)
            reasonsEn.push(`Periods ${startP}–${endP} bridge lunch break (P4 -> P5), violating H9`)
          }

          for (let p = startP; p <= endP; p += 1) {
            const ts = ctx.slotMap.get(`${day}|${p}`)
            if (!ts || !ts.isAvailable) {
              conflictsWith.push('H8')
              reasonsTh.push(`${day} คาบ ${p} ถูกปิดใช้งาน (${ts?.note || 'is_available=0'}) ขัดกับ H8`)
              reasonsEn.push(`${day} P${p} is unavailable (${ts?.note || 'is_available=0'}), violating H8`)
            }
            const tKey = `${sec.teacher_id}|${day}|${p}`
            if (ctx.teacherUnavailSet.has(tKey)) {
              conflictsWith.push('H7')
              reasonsTh.push(`ครู ${sec.teacher_id} ไม่สะดวกสอน ${day} คาบ ${p} (${ctx.teacherUnavailReason.get(tKey)}) ขัดกับ H7`)
              reasonsEn.push(`Teacher ${sec.teacher_id} unavailable on ${day} P${p}, violating H7`)
            }
            if (customTeacherBlocks.has(tKey)) {
              const other = customTeacherBlocks.get(tKey)
              conflictsWith.push('Custom')
              reasonsTh.push(`ครู ${sec.teacher_id} ถูกล็อกห้ามสอน ${day} คาบ ${p} โดยเงื่อนไข '${other.label || other.id}'`)
              reasonsEn.push(`Teacher ${sec.teacher_id} blocked on ${day} P${p} by custom rule '${other.label || other.id}'`)
            }
            for (const gid of sec.group_ids) {
              const gKey = `${gid}|${day}|${p}`
              if (customGroupBlocks.has(gKey)) {
                const other = customGroupBlocks.get(gKey)
                conflictsWith.push('Custom')
                reasonsTh.push(`กลุ่ม ${gid} ถูกล็อกเวลา ${day} คาบ ${p} โดยเงื่อนไข '${other.label || other.id}'`)
                reasonsEn.push(`Group ${gid} blocked on ${day} P${p} by custom rule '${other.label || other.id}'`)
              }
            }
          }

          if (c.room_id) {
            const rm = ctx.roomMap.get(c.room_id)
            if (!rm) {
              conflictsWith.push('H5')
              reasonsTh.push(`ไม่พบห้อง '${c.room_id}'`)
              reasonsEn.push(`Room '${c.room_id}' not found`)
            } else {
              if (rm.room_type !== sec.required_room_type) {
                conflictsWith.push('H5')
                reasonsTh.push(`ห้อง ${rm.room_id} เป็นประเภท '${rm.room_type}' แต่ตอนเรียนต้องการ '${sec.required_room_type}' ขัดกับ H5`)
                reasonsEn.push(`Room ${rm.room_id} is '${rm.room_type}', section requires '${sec.required_room_type}' (H5)`)
              }
              if (rm.capacity < sec.total_students) {
                conflictsWith.push('H6')
                reasonsTh.push(`ห้อง ${rm.room_id} จุ ${rm.capacity} คน น้อยกว่าจำนวน นศ. ${sec.total_students} คน ขัดกับ H6`)
                reasonsEn.push(`Room ${rm.room_id} capacity (${rm.capacity}) < ${sec.total_students} students (H6)`)
              }
            }
          }

          // Cross-check against previously inspected pinned sections (H1, H2, H3, H4, H10)
          for (const prev of pinnedList) {
            if (prev.sec.section_id === sec.section_id && prev.meetingNo === meetingNo) {
              conflictsWith.push('Custom')
              reasonsTh.push(`ซ้ำกับเงื่อนไขปักหมุด '${prev.c.label || prev.c.id}' สำหรับตอนเรียนและช่วงเดียวกัน`)
              reasonsEn.push(`Duplicate pin for same section meeting with '${prev.c.label || prev.c.id}'`)
              continue
            }
            if (prev.sec.section_id === sec.section_id && prev.day === day) {
              conflictsWith.push('H10')
              reasonsTh.push(`ปักหมุดหลายช่วงของ ${sec.section_id} ไว้ในวัน ${day} เดียวกัน ขัดกับ H10 (ต้องจัดคนละวัน)`)
              reasonsEn.push(`Multiple meetings of ${sec.section_id} pinned on same day (${day}), violating H10`)
            }
            if (prev.day === day && startP <= prev.endP && endP >= prev.startP) {
              if (prev.sec.teacher_id === sec.teacher_id) {
                conflictsWith.push('H1')
                reasonsTh.push(`ชนครู ${sec.teacher_id} กับเงื่อนไข '${prev.c.label || prev.sec.section_id}' ขัดกับ H1`)
                reasonsEn.push(`Teacher ${sec.teacher_id} clash with pinned '${prev.sec.section_id}' (H1)`)
              }
              if (c.room_id && prev.c.room_id && c.room_id === prev.c.room_id) {
                conflictsWith.push('H2')
                reasonsTh.push(`ชนห้อง ${c.room_id} กับเงื่อนไข '${prev.c.label || prev.sec.section_id}' ขัดกับ H2`)
                reasonsEn.push(`Room ${c.room_id} clash with pinned '${prev.sec.section_id}' (H2)`)
              }
              const sharedGroups = sec.group_ids.filter((g) => prev.sec.group_ids.includes(g))
              if (sharedGroups.length > 0) {
                conflictsWith.push('H3')
                reasonsTh.push(`ชนกลุ่มเรียน ${sharedGroups.join(', ')} กับ '${prev.sec.section_id}' ขัดกับ H3`)
                reasonsEn.push(`Group ${sharedGroups.join(', ')} clash with '${prev.sec.section_id}' (H3)`)
              }
              const prevStu = new Set(ctx.sectionTrackedStudents.get(prev.sec.section_id) || [])
              const sharedStu = (ctx.sectionTrackedStudents.get(sec.section_id) || []).filter((s) => prevStu.has(s))
              if (sharedStu.length > 0) {
                conflictsWith.push('H4')
                reasonsTh.push(`ชนนักศึกษาข้ามกลุ่ม (${sharedStu[0]}) กับ '${prev.sec.section_id}' ขัดกับ H4`)
                reasonsEn.push(`Cross-group student (${sharedStu[0]}) clash with '${prev.sec.section_id}' (H4)`)
              }
            }
          }

          pinnedList.push({ c, sec, meetingNo, day, startP, endP })
        }
      }
    } else if (c.type === 'block_teacher') {
      const t = ctx.teacherMap.get(c.teacher_id)
      const ts = ctx.slotMap.get(`${c.day}|${Number(c.period)}`)
      if (!t) {
        conflictsWith.push('H7')
        reasonsTh.push(`ไม่พบครู '${c.teacher_id}' ในชุดข้อมูล`)
        reasonsEn.push(`Teacher '${c.teacher_id}' not found`)
      } else if (ts && !ts.isAvailable) {
        warnings.push({
          code: 'CUSTOM_REDUNDANT_H8',
          conflictsWith: ['H8'],
          constraintId: c.id,
          titleTh: `เงื่อนไข '${c.label}' ซ้อนกับคาบปิดใช้งาน H8`,
          titleEn: `'${c.label}' overlaps already-blocked H8 slot`,
          detailTh: `${c.day} คาบ ${c.period} ถูกปิดโดย H8 อยู่แล้ว`,
          detailEn: `${c.day} P${c.period} is already blocked by H8.`,
        })
      } else {
        // Check if this teacher already fell short of free slots
        const shortBlocker = blockers.find(
          (b) => (b.code === 'TEACHER_SLOTS_SHORT' || b.code === 'TEACHER_BLOCK_STARVED') && b.detailTh.includes(c.teacher_id),
        )
        if (shortBlocker) {
          conflictsWith.push(...shortBlocker.conflictsWith)
          reasonsTh.push(shortBlocker.detailTh)
          reasonsEn.push(shortBlocker.detailEn)
        }
      }
    } else if (c.type === 'block_group') {
      const g = ctx.groupMap.get(c.group_id)
      if (!g) {
        conflictsWith.push('H3')
        reasonsTh.push(`ไม่พบกลุ่มเรียน '${c.group_id}' ในชุดข้อมูล`)
        reasonsEn.push(`Group '${c.group_id}' not found`)
      } else {
        const shortBlocker = blockers.find(
          (b) => b.code === 'GROUP_SLOTS_SHORT' && b.detailTh.includes(c.group_id),
        )
        if (shortBlocker) {
          conflictsWith.push(...shortBlocker.conflictsWith)
          reasonsTh.push(shortBlocker.detailTh)
          reasonsEn.push(shortBlocker.detailEn)
        }
      }
    }

    const uniqueConflicts = Array.from(new Set(conflictsWith))
    if (uniqueConflicts.length > 0) {
      customBadges[c.id] = {
        status: 'conflict',
        conflictsWith: uniqueConflicts,
        messageTh: reasonsTh.join(' • '),
        messageEn: reasonsEn.join(' • '),
      }
      blockers.push({
        code: 'CUSTOM_CONFLICT',
        constraintId: c.id,
        conflictsWith: uniqueConflicts,
        titleTh: `เงื่อนไขกำหนดเอง '${c.label || c.id}' ขัดกับ ${uniqueConflicts.join(', ')}`,
        titleEn: `Custom rule '${c.label || c.id}' conflicts with ${uniqueConflicts.join(', ')}`,
        detailTh: reasonsTh.join(' • '),
        detailEn: reasonsEn.join(' • '),
      })
      for (const rId of uniqueConflicts) {
        if (rId !== 'Custom') {
          setRuleBadge(rId, 'conflict', `ขัดกับเงื่อนไขกำหนดเอง`, `Custom rule conflict`, reasonsTh[0])
        }
      }
    } else {
      customBadges[c.id] = {
        status: 'ok',
        conflictsWith: [],
        messageTh: 'สอดคล้องกับเงื่อนไข H1–H12 พร้อมใช้งาน',
        messageEn: 'Compatible with H1–H12',
      }
    }
  }

  // Ensure every H1-H12 & S1-S3 has at least an 'ok' badge
  for (const id of ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12', 'S1', 'S2', 'S3']) {
    if (!ruleBadges[id]) {
      ruleBadges[id] = {
        status: 'ok',
        shortTh: 'พร้อมใช้งาน',
        shortEn: 'Compatible',
        details: [],
      }
    }
  }

  const overallStatus = blockers.length > 0 ? 'conflict' : warnings.length > 0 ? 'tight' : 'ready'

  return {
    overallStatus,
    ruleBadges,
    customBadges,
    blockers,
    warnings,
    roomUtilization,
    stats: {
      totalSections: ctx.sections.length,
      totalMeetings: ctx.meetings.length,
      totalWeeklyPeriods: ctx.sections.reduce((s, x) => s + x.periods_per_week, 0),
      availableSlotsPerWeek: availableSlotCount,
      trackedExtraStudents: ctx.extraStudentSections.size,
    },
  }
}
