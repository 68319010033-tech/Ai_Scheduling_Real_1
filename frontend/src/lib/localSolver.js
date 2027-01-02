import { buildSchedulingContext, crossesLunchBreak, runProactiveDiagnostics } from './diagnostics.js'
import { auditSchedule } from './scheduleValidator.js'

function mulberry32(seed) {
  let a = Number(seed) || 2026
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Fast, deterministic-seeded Browser Fallback Solver supporting ALL H1-H12, S1-S3,
 * and Custom Constraints (pin_section, block_teacher, block_group).
 * Designed to handle both the small 21-section sample and the 376-section large workbook
 * smoothly without freezing the UI, with exact root-cause failure diagnosis if INFEASIBLE/PARTIAL.
 */
export async function runLocalScheduleSolver({
  tables,
  customConstraints = [],
  softConfig = {},
  strategy = 'agentic', // 'agentic' | 'csp' | 'greedy'
  seed = 2026,
  timeBudgetMs = 8000,
  onProgress = () => {},
  shouldCancel = () => false,
}) {
  const startTime = performance.now()
  const rand = mulberry32(seed)
  const ctx = buildSchedulingContext(tables)
  const enabledCustom = (customConstraints || []).filter((c) => c.enabled !== false)
  const agentTrace = []
  const pushTrace = (phase, actionTh, actionEn, metrics = null) => {
    agentTrace.push({
      phase,
      elapsedMs: Math.round(performance.now() - startTime),
      actionTh,
      actionEn,
      metrics,
    })
  }
  pushTrace(
    'init',
    `เริ่มต้นกลยุทธ์ ${strategy.toUpperCase()} (${ctx.sections.length} ตอนเรียน, ${ctx.meetings.length} ช่วงเรียน)`,
    `Initialized ${strategy.toUpperCase()} strategy (${ctx.sections.length} sections, ${ctx.meetings.length} blocks)`,
  )

  // Step 0: Load & Check
  onProgress({ step: 0, messageTh: `โหลดข้อมูล ${ctx.sections.length} ตอนเรียน (${ctx.meetings.length} ช่วงเรียน) และ ${ctx.rooms.length} ห้อง`, messageEn: `Loaded ${ctx.sections.length} sections (${ctx.meetings.length} blocks) and ${ctx.rooms.length} rooms.` })
  await yieldToBrowser()
  if (shouldCancel()) return { status: 'CANCELLED', entries: [], unplaced: [], durationMs: Math.round(performance.now() - startTime) }

  // Step 1: Apply Rules & Proactive Diagnostics
  const diagnostics = runProactiveDiagnostics(tables, enabledCustom, softConfig)
  onProgress({
    step: 1,
    messageTh: `ตรวจเงื่อนไข H1–H12, S1–S3 และเงื่อนไขกำหนดเอง ${enabledCustom.length} ข้อ`,
    messageEn: `Checked H1–H12, S1–S3, and ${enabledCustom.length} custom constraint(s).`,
  })
  await yieldToBrowser()

  if (diagnostics.blockers.length > 0) {
    return {
      status: 'INFEASIBLE',
      entries: [],
      unplaced: [],
      diagnostics,
      failureReasons: diagnostics.blockers.map((b) => ({
        titleTh: b.titleTh,
        titleEn: b.titleEn,
        detailTh: b.detailTh,
        detailEn: b.detailEn,
        conflictsWith: b.conflictsWith,
        constraintId: b.constraintId || null,
      })),
      audit: auditSchedule(tables, [], enabledCustom, softConfig),
      agentTrace,
      durationMs: Math.round(performance.now() - startTime),
    }
  }

  // Step 2: Build Search Space (Windows & Eligible Rooms)
  const customTeacherBlock = new Set()
  const customGroupBlock = new Set()
  const pinnedMap = new Map() // `${section_id}#${meeting_no}` -> constraint

  for (const c of enabledCustom) {
    if (c.type === 'block_teacher') customTeacherBlock.add(`${c.teacher_id}|${c.day}|${Number(c.period)}`)
    if (c.type === 'block_group') customGroupBlock.add(`${c.group_id}|${c.day}|${Number(c.period)}`)
    if (c.type === 'pin_section') pinnedMap.set(`${c.section_id}#${Number(c.meeting_no) || 1}`, c)
  }

  // Precompute valid contiguous (day, start_period) windows per block length (H8 + H9)
  const windowsByLength = new Map()
  for (const len of [1, 2, 3, 4]) {
    const wins = []
    for (const day of ctx.days) {
      for (let startP = 1; startP <= 8 - len + 1; startP += 1) {
        if (crossesLunchBreak(startP, len)) continue
        let allAvail = true
        for (let p = startP; p < startP + len; p += 1) {
          if (!ctx.slotMap.get(`${day}|${p}`)?.isAvailable) {
            allAvail = false
            break
          }
        }
        if (allAvail) wins.push({ day, start_period: startP })
      }
    }
    windowsByLength.set(len, wins)
  }

  // Eligible rooms per meeting (H5 + H6), best-fit capacity ascending
  const eligibleRoomsByMeeting = new Map()
  const roomTypeCount = new Map()
  for (const r of ctx.rooms) {
    roomTypeCount.set(r.room_type, (roomTypeCount.get(r.room_type) || 0) + 1)
  }

  for (const m of ctx.meetings) {
    const eligible = ctx.rooms
      .filter((r) => r.room_type === m.required_room_type && r.capacity >= m.total_students)
      .sort((a, b) => a.capacity - b.capacity)
    eligibleRoomsByMeeting.set(m.key, eligible)
  }

  onProgress({
    step: 2,
    messageTh: `สร้างโมเดลช่วงเวลาที่ถูกกฎ H8/H9 และจับคู่ห้องที่ผ่าน H5/H6 สำเร็จ`,
    messageEn: `Built H8/H9 valid time windows and H5/H6 eligible room pools.`,
  })
  await yieldToBrowser()
  if (shouldCancel()) return { status: 'CANCELLED', entries: [], unplaced: [], durationMs: Math.round(performance.now() - startTime) }

  // Occupancy state structures
  const teacherOcc = new Map() // `${tid}|${day}|${p}` -> meetingKey
  const roomOcc = new Map()
  const groupOcc = new Map()
  const studentOcc = new Map()
  const sectionUsedDays = new Map() // section_id -> Map<day, meetingKey>
  const teacherDayCount = new Map() // `${tid}|${day}` -> count
  const teacherWeekCount = new Map() // tid -> count
  const groupDayPeriods = new Map() // `${gid}|${day}` -> Set<period>
  const placements = new Map() // meetingKey -> { ...meeting, day, start_period, room_id }

  const wS1 = softConfig?.S1?.enabled === false ? 0 : Number(softConfig?.S1?.weight ?? 10)
  const wS2 = softConfig?.S2?.enabled === false ? 0 : Number(softConfig?.S2?.weight ?? 6)
  const wS3 = softConfig?.S3?.enabled === false ? 0 : Number(softConfig?.S3?.weight ?? 8)

  function placeMeeting(m, day, startP, roomId) {
    const endP = startP + m.length - 1
    for (let p = startP; p <= endP; p += 1) {
      teacherOcc.set(`${m.teacher_id}|${day}|${p}`, m.key)
      roomOcc.set(`${roomId}|${day}|${p}`, m.key)
      for (const gid of m.group_ids) {
        groupOcc.set(`${gid}|${day}|${p}`, m.key)
        const gdKey = `${gid}|${day}`
        if (!groupDayPeriods.has(gdKey)) groupDayPeriods.set(gdKey, new Set())
        groupDayPeriods.get(gdKey).add(p)
      }
      for (const sid of m.tracked_students) {
        studentOcc.set(`${sid}|${day}|${p}`, m.key)
      }
    }
    if (!sectionUsedDays.has(m.section_id)) sectionUsedDays.set(m.section_id, new Map())
    sectionUsedDays.get(m.section_id).set(day, m.key)

    teacherDayCount.set(`${m.teacher_id}|${day}`, (teacherDayCount.get(`${m.teacher_id}|${day}`) || 0) + m.length)
    teacherWeekCount.set(m.teacher_id, (teacherWeekCount.get(m.teacher_id) || 0) + m.length)
    placements.set(m.key, {
      section_id: m.section_id,
      meeting_no: m.meeting_no,
      day,
      start_period: startP,
      length: m.length,
      room_id: roomId,
    })
  }

  function removeMeeting(m) {
    const cur = placements.get(m.key)
    if (!cur) return
    const { day, start_period: startP, room_id: roomId } = cur
    const endP = startP + m.length - 1
    for (let p = startP; p <= endP; p += 1) {
      teacherOcc.delete(`${m.teacher_id}|${day}|${p}`)
      roomOcc.delete(`${roomId}|${day}|${p}`)
      for (const gid of m.group_ids) {
        groupOcc.delete(`${gid}|${day}|${p}`)
        groupDayPeriods.get(`${gid}|${day}`)?.delete(p)
      }
      for (const sid of m.tracked_students) {
        studentOcc.delete(`${sid}|${day}|${p}`)
      }
    }
    sectionUsedDays.get(m.section_id)?.delete(day)
    teacherDayCount.set(`${m.teacher_id}|${day}`, Math.max(0, (teacherDayCount.get(`${m.teacher_id}|${day}`) || 0) - m.length))
    teacherWeekCount.set(m.teacher_id, Math.max(0, (teacherWeekCount.get(m.teacher_id) || 0) - m.length))
    placements.delete(m.key)
  }

  function checkTimeValidity(m, day, startP) {
    const tObj = ctx.teacherMap.get(m.teacher_id)
    const endP = startP + m.length - 1

    // H10: Distinct days for multi-meeting sections
    if (sectionUsedDays.get(m.section_id)?.has(day)) {
      return { ok: false, reason: 'H10' }
    }

    // H11: Teacher daily/weekly cap
    if (tObj) {
      if ((teacherDayCount.get(`${m.teacher_id}|${day}`) || 0) + m.length > tObj.max_periods_per_day) {
        return { ok: false, reason: 'H11_day' }
      }
      if ((teacherWeekCount.get(m.teacher_id) || 0) + m.length > tObj.max_periods_per_week) {
        return { ok: false, reason: 'H11_week' }
      }
    }

    for (let p = startP; p <= endP; p += 1) {
      const tKey = `${m.teacher_id}|${day}|${p}`
      if (ctx.teacherUnavailSet.has(tKey) || customTeacherBlock.has(tKey)) {
        return { ok: false, reason: 'H7' }
      }
      if (teacherOcc.has(tKey)) {
        return { ok: false, reason: 'H1', blockerKey: teacherOcc.get(tKey) }
      }
      for (const gid of m.group_ids) {
        const gKey = `${gid}|${day}|${p}`
        if (customGroupBlock.has(gKey)) return { ok: false, reason: 'Custom_group' }
        if (groupOcc.has(gKey)) return { ok: false, reason: 'H3', blockerKey: groupOcc.get(gKey) }
      }
      for (const sid of m.tracked_students) {
        const sKey = `${sid}|${day}|${p}`
        if (studentOcc.has(sKey)) return { ok: false, reason: 'H4', blockerKey: studentOcc.get(sKey) }
      }
    }
    return { ok: true }
  }

  function findFreeRoom(m, day, startP, forcedRoomId = '') {
    const rooms = forcedRoomId
      ? [ctx.roomMap.get(forcedRoomId)].filter(Boolean)
      : eligibleRoomsByMeeting.get(m.key) || []
    const endP = startP + m.length - 1

    for (const r of rooms) {
      let free = true
      for (let p = startP; p <= endP; p += 1) {
        if (roomOcc.has(`${r.room_id}|${day}|${p}`)) {
          free = false
          break
        }
      }
      if (free) return r.room_id
    }
    return ''
  }

  function scoreCandidate(m, day, startP) {
    // Greedy baseline places purely by first-fit + seeded jitter (no soft-objective lookahead)
    if (strategy === 'greedy') {
      return startP * 0.01 + rand() * 5
    }
    let score = 0
    const endP = startP + m.length - 1

    // S1 + S3 for groups
    for (const gid of m.group_ids) {
      const existing = groupDayPeriods.get(`${gid}|${day}`)
      const countAfter = (existing?.size || 0) + m.length
      if (wS3 > 0 && countAfter > 7) {
        score += wS3 * 20
      }
      if (wS1 > 0 && existing && existing.size > 0) {
        let minP = startP
        let maxP = endP
        for (const ep of existing) {
          if (ep < minP) minP = ep
          if (ep > maxP) maxP = ep
        }
        const gapsAfter = Math.max(0, maxP - minP + 1 - countAfter)
        const minBefore = Math.min(...existing)
        const maxBefore = Math.max(...existing)
        const gapsBefore = Math.max(0, maxBefore - minBefore + 1 - existing.size)
        score += (gapsAfter - gapsBefore) * wS1
      }
    }

    // S2: Teacher daily balance
    if (wS2 > 0) {
      const curDayLoad = teacherDayCount.get(`${m.teacher_id}|${day}`) || 0
      score += (curDayLoad + m.length) * (curDayLoad + m.length) * (wS2 * 0.25)
    }

    // Small seeded jitter so different seeds explore diverse schedules
    score += rand() * 0.35
    return score
  }

  function findBestCandidate(m) {
    const pin = pinnedMap.get(m.key)
    const windows = pin
      ? [{ day: pin.day, start_period: Number(pin.start_period) }]
      : windowsByLength.get(m.length) || []
    const forcedRoom = pin?.room_id || ''

    let best = null
    for (const w of windows) {
      const timeRes = checkTimeValidity(m, w.day, w.start_period)
      if (!timeRes.ok) continue
      const roomId = findFreeRoom(m, w.day, w.start_period, forcedRoom)
      if (!roomId) continue
      const score = scoreCandidate(m, w.day, w.start_period)
      if (!best || score < best.score) {
        best = { day: w.day, start_period: w.start_period, room_id: roomId, score }
      }
    }
    return best
  }

  // Order meetings: Pinned first, then MRV (fewer eligible rooms, longer blocks, multi-group, higher extra-student count)
  const orderedMeetings = [...ctx.meetings].sort((a, b) => {
    const pinA = pinnedMap.has(a.key) ? 0 : 1
    const pinB = pinnedMap.has(b.key) ? 0 : 1
    if (pinA !== pinB) return pinA - pinB

    if (b.length !== a.length) return b.length - a.length
    const rCountA = (eligibleRoomsByMeeting.get(a.key) || []).length
    const rCountB = (eligibleRoomsByMeeting.get(b.key) || []).length
    if (rCountA !== rCountB) return rCountA - rCountB
    if (b.group_ids.length !== a.group_ids.length) return b.group_ids.length - a.group_ids.length
    if (b.tracked_students.length !== a.tracked_students.length) return b.tracked_students.length - a.tracked_students.length
    return rand() - 0.5
  })

  const meetingMap = new Map(ctx.meetings.map((m) => [m.key, m]))

  // Step 3: Solve — Constructive + Targeted Repair (Kick & Reinsert)
  onProgress({
    step: 3,
    messageTh: `กำลังจัดวาง ${orderedMeetings.length} ช่วงเรียนตามลำดับความยาก (MRV + Repair)...`,
    messageEn: `Placing ${orderedMeetings.length} blocks via MRV + conflict repair...`,
  })

  const unplacedQueue = []
  for (let i = 0; i < orderedMeetings.length; i += 1) {
    if (i % 35 === 0) {
      await yieldToBrowser()
      if (shouldCancel()) {
        return { status: 'CANCELLED', entries: [], unplaced: [], durationMs: Math.round(performance.now() - startTime) }
      }
    }
    const m = orderedMeetings[i]
    const best = findBestCandidate(m)
    if (best) {
      placeMeeting(m, best.day, best.start_period, best.room_id)
    } else {
      unplacedQueue.push(m)
    }
  }

  // Repair phase for any unplaced meetings via single/double kick-and-reinsert
  // (Greedy baseline skips repair; CSP & Agentic perform conflict repair)
  let stillUnplaced = []
  let repairRound = 0
  let activeQueue = [...unplacedQueue]
  const maxRepairRounds = strategy === 'greedy' ? 0 : strategy === 'csp' ? 30 : 45
  pushTrace(
    'constructive',
    `รอบจัดวางเริ่มต้นสำเร็จ ${orderedMeetings.length - activeQueue.length}/${orderedMeetings.length} ช่วงเรียน (ค้าง ${activeQueue.length})`,
    `Initial placement covered ${orderedMeetings.length - activeQueue.length}/${orderedMeetings.length} blocks (${activeQueue.length} unplaced)`,
  )

  while (activeQueue.length > 0 && repairRound < maxRepairRounds && performance.now() - startTime < timeBudgetMs) {
    repairRound += 1
    const nextQueue = []

    for (const m of activeQueue) {
      if (shouldCancel()) {
        return { status: 'CANCELLED', entries: [], unplaced: [], durationMs: Math.round(performance.now() - startTime) }
      }
      if (performance.now() - startTime >= timeBudgetMs) {
        nextQueue.push(m)
        continue
      }

      // First retry directly
      const direct = findBestCandidate(m)
      if (direct) {
        placeMeeting(m, direct.day, direct.start_period, direct.room_id)
        continue
      }

      // Otherwise look for a window blocked by only 1 or 2 non-pinned meetings, kick & reinsert
      const pin = pinnedMap.get(m.key)
      const windows = pin
        ? [{ day: pin.day, start_period: Number(pin.start_period) }]
        : [...(windowsByLength.get(m.length) || [])].sort(() => rand() - 0.5)
      const eligibleRooms = pin?.room_id
        ? [ctx.roomMap.get(pin.room_id)].filter(Boolean)
        : eligibleRoomsByMeeting.get(m.key) || []

      let repaired = false
      for (const w of windows) {
        if (sectionUsedDays.get(m.section_id)?.has(w.day)) continue
        const tObj = ctx.teacherMap.get(m.teacher_id)
        if (tObj && (teacherWeekCount.get(m.teacher_id) || 0) + m.length > tObj.max_periods_per_week) continue

        // Skip if static hard unavail blocks this window
        let staticBlocked = false
        for (let p = w.start_period; p < w.start_period + m.length; p += 1) {
          if (ctx.teacherUnavailSet.has(`${m.teacher_id}|${w.day}|${p}`) || customTeacherBlock.has(`${m.teacher_id}|${w.day}|${p}`)) {
            staticBlocked = true
            break
          }
          for (const gid of m.group_ids) {
            if (customGroupBlock.has(`${gid}|${w.day}|${p}`)) {
              staticBlocked = true
              break
            }
          }
          if (staticBlocked) break
        }
        if (staticBlocked) continue

        for (const r of eligibleRooms) {
          const blockersSet = new Set()
          let cannotKick = false
          for (let p = w.start_period; p < w.start_period + m.length; p += 1) {
            const bT = teacherOcc.get(`${m.teacher_id}|${w.day}|${p}`)
            if (bT) blockersSet.add(bT)
            const bR = roomOcc.get(`${r.room_id}|${w.day}|${p}`)
            if (bR) blockersSet.add(bR)
            for (const gid of m.group_ids) {
              const bG = groupOcc.get(`${gid}|${w.day}|${p}`)
              if (bG) blockersSet.add(bG)
            }
            for (const sid of m.tracked_students) {
              const bS = studentOcc.get(`${sid}|${w.day}|${p}`)
              if (bS) blockersSet.add(bS)
            }
          }

          if (blockersSet.size === 0 || blockersSet.size > 2) continue
          const kickedMeetings = []
          for (const bk of blockersSet) {
            if (pinnedMap.has(bk)) {
              cannotKick = true
              break
            }
            const bm = meetingMap.get(bk)
            if (bm) kickedMeetings.push({ m: bm, prev: { ...placements.get(bk) } })
          }
          if (cannotKick) continue

          // Temporarily remove kicked blockers
          for (const km of kickedMeetings) removeMeeting(km.m)

          // Verify teacher daily cap after kicking
          const timeOk = checkTimeValidity(m, w.day, w.start_period).ok
          const roomFree = findFreeRoom(m, w.day, w.start_period, r.room_id)
          if (timeOk && roomFree) {
            placeMeeting(m, w.day, w.start_period, r.room_id)
            let allReinserted = true
            const newlyPlacedKicked = []
            for (const km of kickedMeetings) {
              const alt = findBestCandidate(km.m)
              if (alt) {
                placeMeeting(km.m, alt.day, alt.start_period, alt.room_id)
                newlyPlacedKicked.push(km.m)
              } else {
                allReinserted = false
                break
              }
            }
            if (allReinserted) {
              repaired = true
              break
            }
            // Rollback
            for (const nm of newlyPlacedKicked) removeMeeting(nm)
            removeMeeting(m)
          }
          for (const km of kickedMeetings) {
            placeMeeting(km.m, km.prev.day, km.prev.start_period, km.prev.room_id)
          }
        }
        if (repaired) break
      }

      if (!repaired) nextQueue.push(m)
    }

    activeQueue = nextQueue
    await yieldToBrowser()
  }
  stillUnplaced = activeQueue

  // Soft-constraint polish pass (S1, S2, S3) — Agentic AI performs multi-round optimization
  if (
    strategy === 'agentic' &&
    stillUnplaced.length === 0 &&
    (wS1 > 0 || wS2 > 0 || wS3 > 0) &&
    performance.now() - startTime < timeBudgetMs * 0.78
  ) {
    onProgress({
      step: 4,
      messageTh: `จัดครบทุกตอนเรียนแล้ว Agentic AI กำลังปรับสมดุลเงื่อนไขคุณภาพ S1–S3...`,
      messageEn: `All blocks placed! Agentic AI optimizing soft constraints S1–S3...`,
    })
    let improvedMoves = 0
    const movable = orderedMeetings.filter((m) => !pinnedMap.has(m.key))
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < Math.min(movable.length, 320); i += 1) {
        if (i % 40 === 0) {
          await yieldToBrowser()
          if (shouldCancel() || performance.now() - startTime >= timeBudgetMs * 0.85) break
        }
        const m = movable[i]
        const cur = placements.get(m.key)
        if (!cur) continue
        removeMeeting(m)
        const curScore = scoreCandidate(m, cur.day, cur.start_period)
        const best = findBestCandidate(m)
        if (best && best.score + 0.4 < curScore) {
          placeMeeting(m, best.day, best.start_period, best.room_id)
          improvedMoves += 1
        } else {
          placeMeeting(m, cur.day, cur.start_period, cur.room_id)
        }
      }
    }
    pushTrace(
      'optimize',
      `Agentic Local Search ปรับย้ายช่วงเรียนเพื่อลดคาบว่างและสร้างสมดุลครูสำเร็จ ${improvedMoves} ครั้ง`,
      `Agentic Local Search executed ${improvedMoves} improving moves for S1–S3`,
      { improvedMoves },
    )
  } else {
    onProgress({
      step: 4,
      messageTh: `กำลังตรวจสอบความถูกต้องตามเงื่อนไข H1–H12 ทั้งหมด...`,
      messageEn: `Auditing schedule against H1–H12 constraints...`,
    })
  }

  // Build detailed failure diagnostics for any unplaced meetings ("จัดตารางไม่ได้เพราะอะไร")
  const failureReasons = []
  for (const m of stillUnplaced) {
    const counts = { H1: 0, H2: 0, H3: 0, H4: 0, H7: 0, H10: 0, H11_day: 0, H11_week: 0, Custom_group: 0 }
    const windows = windowsByLength.get(m.length) || []
    for (const w of windows) {
      const check = checkTimeValidity(m, w.day, w.start_period)
      if (!check.ok) {
        counts[check.reason] = (counts[check.reason] || 0) + 1
      } else if (!findFreeRoom(m, w.day, w.start_period)) {
        counts.H2 += 1
      }
    }
    const partsTh = []
    const partsEn = []
    const conflictsWith = []
    if (counts.H2 > 0) {
      conflictsWith.push('H2')
      partsTh.push(`ห้องประเภท ${m.required_room_type} เต็ม ${counts.H2} ช่วง`)
      partsEn.push(`${m.required_room_type} rooms full in ${counts.H2} windows`)
    }
    if (counts.H1 > 0 || counts.H7 > 0) {
      if (counts.H1) conflictsWith.push('H1')
      if (counts.H7) conflictsWith.push('H7')
      partsTh.push(`ครู ${m.teacher_id} ติดสอน/ไม่สะดวก ${counts.H1 + counts.H7} ช่วง`)
      partsEn.push(`teacher ${m.teacher_id} busy/unavailable in ${counts.H1 + counts.H7} windows`)
    }
    if (counts.H3 > 0 || counts.Custom_group > 0) {
      conflictsWith.push('H3')
      partsTh.push(`กลุ่ม ${m.group_ids.join(';')} ติดเรียน/ถูกล็อก ${counts.H3 + counts.Custom_group} ช่วง`)
      partsEn.push(`group ${m.group_ids.join(';')} busy in ${counts.H3 + counts.Custom_group} windows`)
    }
    if (counts.H4 > 0) {
      conflictsWith.push('H4')
      partsTh.push(`ติด นศ. ข้ามกลุ่ม (H4) ${counts.H4} ช่วง`)
      partsEn.push(`cross-group student conflict (H4) in ${counts.H4} windows`)
    }
    if (counts.H11_day > 0 || counts.H11_week > 0) {
      conflictsWith.push('H11')
      partsTh.push(`เกินเพดานสอนครูต่อวัน/สัปดาห์ (H11) ${counts.H11_day + counts.H11_week} ช่วง`)
      partsEn.push(`teacher daily/weekly cap (H11) in ${counts.H11_day + counts.H11_week} windows`)
    }
    if (counts.H10 > 0) {
      conflictsWith.push('H10')
      partsTh.push(`วันซ้ำกับช่วงอื่นของตอนเรียนเดียวกัน (H10) ${counts.H10} ช่วง`)
      partsEn.push(`same-day block conflict (H10) in ${counts.H10} windows`)
    }

    failureReasons.push({
      section_id: m.section_id,
      meeting_no: m.meeting_no,
      conflictsWith: Array.from(new Set([...conflictsWith, 'H12'])),
      titleTh: `ไม่สามารถจัดลงตารางได้: ${m.section_id} ช่วงที่ ${m.meeting_no} (${m.subject_id} • ${m.length} คาบ ${m.required_room_type})`,
      titleEn: `Unplaced: ${m.section_id} meeting #${m.meeting_no} (${m.subject_id} • ${m.length}p ${m.required_room_type})`,
      detailTh: `ตรวจสอบครบ ${windows.length} ช่วงเวลาแล้วไม่ผ่านเพราะ: ${partsTh.join(', ') || 'ไม่มีช่วงเวลาที่เข้าเงื่อนไขครบทุกข้อ'}`,
      detailEn: `Tested all ${windows.length} windows; blocked by: ${partsEn.join(', ') || 'no feasible window'}`,
    })
  }

  // Finalize & Independent Audit (Step 5)
  const entries = Array.from(placements.values()).sort((a, b) => {
    if (a.section_id !== b.section_id) return a.section_id.localeCompare(b.section_id)
    return a.meeting_no - b.meeting_no
  })

  const audit = auditSchedule(tables, entries, enabledCustom, softConfig)
  const durationMs = Math.round(performance.now() - startTime)

  let status = 'FEASIBLE'
  if (stillUnplaced.length > 0 || audit.totalHardViolations > 0) {
    status = entries.length > 0 ? 'PARTIAL' : 'INFEASIBLE'
  } else if (audit.totalSoftPenalty === 0) {
    status = 'OPTIMAL'
  }

  onProgress({
    step: 5,
    messageTh: `เสร็จสิ้นใน ${(durationMs / 1000).toFixed(2)} วินาที • สถานะ ${status} (${entries.length}/${ctx.meetings.length} ช่วงเรียน)`,
    messageEn: `Finished in ${(durationMs / 1000).toFixed(2)}s • Status ${status} (${entries.length}/${ctx.meetings.length} blocks).`,
  })

  pushTrace(
    'audit',
    `ตรวจ H1–H12 ละเมิด ${audit.totalHardViolations} ข้อ • คะแนนปรับ S1–S3 = ${audit.totalSoftPenalty}`,
    `Audited H1–H12 (${audit.totalHardViolations} hard violations) • S1–S3 penalty = ${audit.totalSoftPenalty}`,
    { hardViolations: audit.totalHardViolations, softPenalty: audit.totalSoftPenalty },
  )

  return {
    status,
    strategy,
    entries,
    unplaced: stillUnplaced,
    diagnostics,
    failureReasons,
    audit,
    agentTrace,
    durationMs,
  }
}
