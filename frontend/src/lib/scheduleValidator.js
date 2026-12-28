import { buildSchedulingContext, crossesLunchBreak } from './diagnostics.js'
import { HARD_RULES, SOFT_RULES } from './schema.js'

/**
 * Independent full schedule auditor verifying ALL H1-H12 hard constraints,
 * S1-S3 soft metrics, and active Custom Constraints.
 * Entries shape: [{ section_id, meeting_no, day, start_period, length, room_id }]
 */
export function auditSchedule(tables, entries = [], customConstraints = [], softConfig = {}) {
  const ctx = buildSchedulingContext(tables)
  const violationsByRule = {}
  for (const r of HARD_RULES) violationsByRule[r.id] = []
  violationsByRule.Custom = []

  const teacherSlot = new Map() // `${tid}|${day}|${p}` -> entry
  const roomSlot = new Map()
  const groupSlot = new Map()
  const studentSlot = new Map()

  const sectionDayEntries = new Map() // `${section_id}|${day}` -> Array<entry>
  const sectionScheduledPeriods = new Map() // section_id -> total periods
  const teacherDayPeriods = new Map() // `${tid}|${day}` -> count
  const teacherWeekPeriods = new Map() // tid -> count
  const groupDayOccupied = new Map() // `${gid}|${day}` -> Set<period>

  const enabledCustom = (customConstraints || []).filter((c) => c.enabled !== false)

  for (const entry of entries) {
    const sec = ctx.sectionMap.get(entry.section_id)
    const startP = Number(entry.start_period) || 0
    const len = Number(entry.length) || 0
    const endP = startP + len - 1
    const day = String(entry.day || '').trim()
    const room = ctx.roomMap.get(entry.room_id)

    if (!sec) {
      violationsByRule.H12.push(`ไม่พบตอนเรียน ${entry.section_id} ในตาราง sections`)
      continue
    }

    // H5 & H6: Room type & capacity
    if (!room) {
      violationsByRule.H5.push(`${sec.section_id}: ไม่พบห้อง '${entry.room_id}'`)
    } else {
      if (room.room_type !== sec.required_room_type) {
        violationsByRule.H5.push(`${sec.section_id}: ห้อง ${room.room_id} (${room.room_type}) ไม่ตรงกับ ${sec.required_room_type}`)
      }
      if (room.capacity < sec.total_students) {
        violationsByRule.H6.push(`${sec.section_id}: ห้อง ${room.room_id} จุ ${room.capacity} < นศ. ${sec.total_students}`)
      }
    }

    // H9: Consecutive within half-day (no lunch bridge P4 -> P5)
    if (len <= 0 || startP < 1 || endP > 8 || crossesLunchBreak(startP, len)) {
      violationsByRule.H9.push(`${sec.section_id} ช่วงที่ ${entry.meeting_no}: ${day} คาบ ${startP}–${endP} คร่อมพักกลางวันหรืออยู่นอกช่วงคาบ`)
    }

    // H10 tracking (checked after loop so contiguous split siblings sharing the same splitGroupId on one day are allowed)
    const sdKey = `${sec.section_id}|${day}`
    if (!sectionDayEntries.has(sdKey)) sectionDayEntries.set(sdKey, [])
    sectionDayEntries.get(sdKey).push({
      ...entry,
      start_period: startP,
      length: len,
    })

    sectionScheduledPeriods.set(sec.section_id, (sectionScheduledPeriods.get(sec.section_id) || 0) + len)
    teacherDayPeriods.set(`${sec.teacher_id}|${day}`, (teacherDayPeriods.get(`${sec.teacher_id}|${day}`) || 0) + len)
    teacherWeekPeriods.set(sec.teacher_id, (teacherWeekPeriods.get(sec.teacher_id) || 0) + len)

    for (let p = startP; p <= endP; p += 1) {
      const ts = ctx.slotMap.get(`${day}|${p}`)
      if (!ts || !ts.isAvailable) {
        violationsByRule.H8.push(`${sec.section_id}: จัดลงคาบปิดใช้งาน ${day} คาบ ${p} (${ts?.note || 'is_available=0'})`)
      }

      // H7: Teacher unavailability
      const tKey = `${sec.teacher_id}|${day}|${p}`
      if (ctx.teacherUnavailSet.has(tKey)) {
        violationsByRule.H7.push(`${sec.section_id}: ครู ${sec.teacher_id} ไม่สะดวก ${day} คาบ ${p}`)
      }

      // H1: Teacher double booking
      if (teacherSlot.has(tKey)) {
        const other = teacherSlot.get(tKey)
        violationsByRule.H1.push(`ครู ${sec.teacher_id} สอนซ้อน ${day} คาบ ${p} (${other.section_id} ชน ${sec.section_id})`)
      } else {
        teacherSlot.set(tKey, entry)
      }

      // H2: Room double booking
      if (entry.room_id) {
        const rKey = `${entry.room_id}|${day}|${p}`
        if (roomSlot.has(rKey)) {
          const other = roomSlot.get(rKey)
          violationsByRule.H2.push(`ห้อง ${entry.room_id} ใช้ซ้อน ${day} คาบ ${p} (${other.section_id} ชน ${sec.section_id})`)
        } else {
          roomSlot.set(rKey, entry)
        }
      }

      // H3: Group double booking
      for (const gid of sec.group_ids) {
        const gKey = `${gid}|${day}|${p}`
        if (groupSlot.has(gKey)) {
          const other = groupSlot.get(gKey)
          violationsByRule.H3.push(`กลุ่ม ${gid} เรียนซ้อน ${day} คาบ ${p} (${other.section_id} ชน ${sec.section_id})`)
        } else {
          groupSlot.set(gKey, entry)
        }

        const gdKey = `${gid}|${day}`
        if (!groupDayOccupied.has(gdKey)) groupDayOccupied.set(gdKey, new Set())
        groupDayOccupied.get(gdKey).add(p)
      }

      // H4: Cross-group student clash
      const tracked = ctx.sectionTrackedStudents.get(sec.section_id) || []
      for (const sid of tracked) {
        const sKey = `${sid}|${day}|${p}`
        if (studentSlot.has(sKey)) {
          const other = studentSlot.get(sKey)
          if (other.section_id !== sec.section_id) {
            violationsByRule.H4.push(`นศ. ${sid} ชนคาบ ${day} คาบ ${p} (${other.section_id} ชน ${sec.section_id})`)
          }
        } else {
          studentSlot.set(sKey, entry)
        }
      }
    }
  }

  // H10: Multi-meeting distinct days (allow contiguous same-lineage split siblings on the same day)
  for (const [sdKey, list] of sectionDayEntries.entries()) {
    if (list.length <= 1) continue
    const [secId, day] = sdKey.split('|')
    const sorted = [...list].sort((a, b) => a.start_period - b.start_period)
    const firstGroup = sorted[0].splitGroupId || ''
    const allSameSplitGroup = Boolean(firstGroup) && sorted.every((item) => item.splitGroupId === firstGroup)
    const allContiguous = sorted.every(
      (item, idx) =>
        idx === 0 ||
        (sorted[idx - 1].start_period + sorted[idx - 1].length === item.start_period &&
          !crossesLunchBreak(sorted[idx - 1].start_period, sorted[idx - 1].length + item.length)),
    )
    if (!allSameSplitGroup || !allContiguous) {
      violationsByRule.H10.push(`${secId}: จัดหลายช่วงในวัน ${day} ซ้ำกัน`)
    }
  }

  // H11: Teacher daily & weekly caps
  for (const t of ctx.teachers) {
    const wk = teacherWeekPeriods.get(t.teacher_id) || 0
    if (wk > t.max_periods_per_week) {
      violationsByRule.H11.push(`ครู ${t.teacher_id} สอน ${wk} คาบ/สัปดาห์ เกินเพดาน ${t.max_periods_per_week}`)
    }
    for (const day of ctx.days) {
      const dk = teacherDayPeriods.get(`${t.teacher_id}|${day}`) || 0
      if (dk > t.max_periods_per_day) {
        violationsByRule.H11.push(`ครู ${t.teacher_id} สอนวัน${day} ${dk} คาบ เกินเพดาน ${t.max_periods_per_day} คาบ/วัน`)
      }
    }
  }

  // H12: Complete section coverage
  for (const sec of ctx.sections) {
    const placed = sectionScheduledPeriods.get(sec.section_id) || 0
    if (placed !== sec.periods_per_week) {
      violationsByRule.H12.push(`${sec.section_id} (${sec.subject_id}): จัดได้ ${placed}/${sec.periods_per_week} คาบ`)
    }
  }

  // Custom constraints verification
  for (const c of enabledCustom) {
    if (c.type === 'pin_section') {
      const mNo = Number(c.meeting_no) || 1
      const found = entries.find(
        (e) =>
          e.section_id === c.section_id &&
          Number(e.meeting_no) === mNo &&
          e.day === c.day &&
          Number(e.start_period) === Number(c.start_period) &&
          (!c.room_id || e.room_id === c.room_id),
      )
      if (!found) {
        violationsByRule.Custom.push(`เงื่อนไขปักหมุด '${c.label || c.section_id}' ไม่ได้ลงตามตำแหน่งที่กำหนด`)
      }
    } else if (c.type === 'block_teacher') {
      const k = `${c.teacher_id}|${c.day}|${Number(c.period)}`
      if (teacherSlot.has(k)) {
        violationsByRule.Custom.push(`เงื่อนไขล็อกครู '${c.label || c.teacher_id}' ถูกละเมิดในวัน${c.day} คาบ ${c.period}`)
      }
    } else if (c.type === 'block_group') {
      const k = `${c.group_id}|${c.day}|${Number(c.period)}`
      if (groupSlot.has(k)) {
        violationsByRule.Custom.push(`เงื่อนไขล็อกกลุ่ม '${c.label || c.group_id}' ถูกละเมิดในวัน${c.day} คาบ ${c.period}`)
      }
    }
  }

  // Soft metrics (S1, S2, S3)
  // S1: Total idle gaps between earliest and latest occupied period per group-day (excluding lunch boundary)
  let s1Gaps = 0
  let s3Over7Days = 0
  for (const g of ctx.groups) {
    for (const day of ctx.days) {
      const occ = groupDayOccupied.get(`${g.group_id}|${day}`)
      if (!occ || occ.size === 0) continue
      if (occ.size > 7) s3Over7Days += 1
      const sorted = Array.from(occ).sort((a, b) => a - b)
      const span = sorted[sorted.length - 1] - sorted[0] + 1
      s1Gaps += Math.max(0, span - sorted.length)
    }
  }

  // S2: Sum of (maxDay - minDay) imbalance across teachers with teaching load
  let s2Imbalance = 0
  for (const t of ctx.teachers) {
    const wk = teacherWeekPeriods.get(t.teacher_id) || 0
    if (wk === 0) continue
    const counts = ctx.days.map((d) => teacherDayPeriods.get(`${t.teacher_id}|${d}`) || 0)
    const mean = wk / ctx.days.length
    const dev = counts.reduce((sum, c) => sum + Math.abs(c - mean), 0)
    s2Imbalance += Math.round(dev * 10) / 10
  }

  const wS1 = softConfig?.S1?.enabled === false ? 0 : Number(softConfig?.S1?.weight ?? 10)
  const wS2 = softConfig?.S2?.enabled === false ? 0 : Number(softConfig?.S2?.weight ?? 6)
  const wS3 = softConfig?.S3?.enabled === false ? 0 : Number(softConfig?.S3?.weight ?? 8)
  const totalSoftPenalty = Math.round((s1Gaps * wS1 + s2Imbalance * wS2 + s3Over7Days * wS3) * 10) / 10

  const hardSummary = HARD_RULES.map((r) => ({
    id: r.id,
    titleTh: r.titleTh,
    titleEn: r.titleEn,
    violations: violationsByRule[r.id].length,
    examples: violationsByRule[r.id].slice(0, 8),
  }))

  const totalHardViolations =
    hardSummary.reduce((sum, r) => sum + r.violations, 0) + violationsByRule.Custom.length

  const softSummary = SOFT_RULES.map((r) => {
    const metric = r.id === 'S1' ? s1Gaps : r.id === 'S2' ? Math.round(s2Imbalance * 10) / 10 : s3Over7Days
    return {
      id: r.id,
      titleTh: r.titleTh,
      titleEn: r.titleEn,
      metric,
      enabled: softConfig?.[r.id]?.enabled !== false,
      weight: softConfig?.[r.id]?.weight ?? r.defaultWeight,
    }
  })

  return {
    valid: totalHardViolations === 0,
    totalHardViolations,
    hardSummary,
    customViolations: violationsByRule.Custom,
    softSummary,
    totalSoftPenalty,
    metrics: {
      s1Gaps,
      s2Imbalance: Math.round(s2Imbalance * 10) / 10,
      s3Over7Days,
    },
  }
}
