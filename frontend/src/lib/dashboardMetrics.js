import { buildSchedulingContext } from './diagnostics.js'
import { TABLE_SCHEMAS } from './schema.js'

const DAY_LABELS_EN = {
  จันทร์: 'Mon',
  อังคาร: 'Tue',
  พุธ: 'Wed',
  พฤหัสบดี: 'Thu',
  ศุกร์: 'Fri',
}

const DAY_FULL_EN = {
  จันทร์: 'Monday',
  อังคาร: 'Tuesday',
  พุธ: 'Wednesday',
  พฤหัสบดี: 'Thursday',
  ศุกร์: 'Friday',
}

const SOLVER_STEP_LABELS = [
  { th: 'เตรียมข้อมูลและตรวจสอบเงื่อนไขตั้งต้น', en: 'Preparing dataset and constraints' },
  { th: 'ซิงก์ข้อมูลเข้าสู่ระบบประมวลผล', en: 'Syncing dataset to solver' },
  { th: 'ส่งงานให้ตัวจัดตารางอัตโนมัติ (Agentic AI)', en: 'Running Agentic AI scheduler' },
  { th: 'กำลังค้นหาตารางสอนที่เหมาะสมที่สุด', en: 'Optimizing conflict-free timetable' },
  { th: 'กำลังตรวจสอบความถูกต้องของผลลัพธ์', en: 'Validating generated schedule' },
  { th: 'จัดทำผลลัพธ์เสร็จสมบูรณ์', en: 'Finalizing timetable' },
]

/**
 * Count actual scheduled teaching periods (sum of entry.length),
 * NEVER confusing lesson blocks (entries.length) or section records with periods.
 */
export function countScheduledPeriods(entries) {
  if (!Array.isArray(entries)) return 0
  return entries.reduce((sum, entry) => {
    const len = Number(entry?.length)
    return sum + (Number.isFinite(len) && len > 0 ? len : 0)
  }, 0)
}

/**
 * Compute real room utilization overall and per weekday using actual timetable entries,
 * room roster, and timeslot availability (respecting lunch breaks and is_available = 0 slots).
 *
 * Returns { hasData: false, ... } whenever required data is unavailable instead of fabricating percentages.
 */
export function computeRoomUtilization(tables, entries) {
  if (!tables || !Array.isArray(entries) || entries.length === 0) {
    return {
      hasData: false,
      overallPercent: null,
      roomCount: tables?.rooms?.rows?.length || 0,
      totalUsedPeriods: 0,
      totalCapacityPeriods: 0,
      busiestDay: null,
      days: [],
    }
  }

  const ctx = buildSchedulingContext(tables)
  const roomCount = ctx.rooms.length
  const roomIds = new Set(ctx.rooms.map((r) => r.room_id).filter(Boolean))

  if (roomCount === 0 || ctx.timeslots.length === 0) {
    return {
      hasData: false,
      overallPercent: null,
      roomCount,
      totalUsedPeriods: 0,
      totalCapacityPeriods: 0,
      busiestDay: null,
      days: [],
    }
  }

  // Group available periods per day directly from timeslots (is_available === '1')
  const availablePeriodsByDay = new Map()
  for (const day of ctx.days) {
    availablePeriodsByDay.set(day, new Set())
  }
  for (const ts of ctx.timeslots) {
    if (ts.day && ts.period > 0 && ts.isAvailable) {
      if (!availablePeriodsByDay.has(ts.day)) {
        availablePeriodsByDay.set(ts.day, new Set())
      }
      availablePeriodsByDay.get(ts.day).add(ts.period)
    }
  }

  // Track unique occupied (room_id, period) pairs per day so overlapping conflicts never inflate utilization
  const occupiedByDay = new Map()
  for (const day of ctx.days) {
    occupiedByDay.set(day, new Set())
  }

  for (const entry of entries) {
    const day = String(entry?.day || '').trim()
    const roomId = String(entry?.room_id || '').trim()
    const startPeriod = Number(entry?.start_period) || 0
    const length = Number(entry?.length) || 0
    if (!day || !roomId || startPeriod <= 0 || length <= 0) continue
    if (roomIds.size > 0 && !roomIds.has(roomId)) continue

    const availSet = availablePeriodsByDay.get(day)
    if (!availSet || availSet.size === 0) continue

    const dayOccupied = occupiedByDay.get(day)
    if (!dayOccupied) continue

    for (let offset = 0; offset < length; offset += 1) {
      const period = startPeriod + offset
      if (availSet.has(period)) {
        dayOccupied.add(`${roomId}|${period}`)
      }
    }
  }

  let totalUsedPeriods = 0
  let totalCapacityPeriods = 0

  const rawDays = ctx.days.map((day) => {
    const availableCount = availablePeriodsByDay.get(day)?.size || 0
    const capacityPeriods = roomCount * availableCount
    const usedPeriods = occupiedByDay.get(day)?.size || 0
    totalUsedPeriods += usedPeriods
    totalCapacityPeriods += capacityPeriods

    const percent =
      capacityPeriods > 0 ? Math.round((usedPeriods / capacityPeriods) * 1000) / 10 : null

    return {
      day,
      labelTh: day,
      labelEn: DAY_LABELS_EN[day] || day,
      fullLabelEn: DAY_FULL_EN[day] || day,
      availablePeriods: availableCount,
      usedPeriods,
      capacityPeriods,
      percent,
      isBusiest: false,
    }
  })

  if (totalCapacityPeriods === 0) {
    return {
      hasData: false,
      overallPercent: null,
      roomCount,
      totalUsedPeriods: 0,
      totalCapacityPeriods: 0,
      busiestDay: null,
      days: [],
    }
  }

  const maxPercent = rawDays.reduce(
    (max, item) => (typeof item.percent === 'number' && item.percent > max ? item.percent : max),
    -1,
  )

  let busiestDay = null
  const days = rawDays.map((item) => {
    const isBusiest = maxPercent > 0 && item.percent === maxPercent
    if (isBusiest && !busiestDay) busiestDay = item.day
    return { ...item, isBusiest }
  })

  const overallPercent = Math.round((totalUsedPeriods / totalCapacityPeriods) * 1000) / 10

  return {
    hasData: true,
    overallPercent,
    roomCount,
    totalUsedPeriods,
    totalCapacityPeriods,
    busiestDay,
    days,
  }
}

/**
 * Extract version, section count, and clean metadata from a saved dataset record (cloud or local).
 */
export function normalizeSavedDatasetItem(item) {
  if (!item || typeof item !== 'object') return null

  const version = Number(item.version || item.datasetVersion || 1)
  let sectionCount = null
  if (typeof item.counts?.sections === 'number') {
    sectionCount = item.counts.sections
  } else if (Array.isArray(item.tables?.sections?.rows)) {
    sectionCount = item.tables.sections.rows.length
  } else if (typeof item.meta === 'string') {
    const match = item.meta.match(/(\d+)\s*(?:ตอนเรียน|sections?)/i)
    if (match) sectionCount = Number(match[1])
  }

  const loadedTablesCount =
    item.tables && typeof item.tables === 'object'
      ? Object.values(item.tables).filter((t) => t?.loaded).length
      : null

  return {
    raw: item,
    id: item.id,
    backendId: item.backendId || '',
    name: item.name || item.semester || item.workspaceLabel || 'ชุดข้อมูลที่บันทึกไว้',
    semester: item.semester || item.workspaceLabel || '',
    version: Number.isFinite(version) && version > 0 ? version : 1,
    sectionCount,
    loadedTablesCount,
    savedAt: item.savedAt || '',
    updatedAtIso: item.updatedAtIso || '',
    isCloud: Boolean(item.backendId),
    archived: Boolean(item.archived),
  }
}

/**
 * Sort saved datasets by most recently updated first (preserving original order when timestamps match).
 */
export function sortSavedDatasetsRecent(list) {
  if (!Array.isArray(list)) return []
  return list
    .map((item, idx) => ({ item, idx, norm: normalizeSavedDatasetItem(item) }))
    .filter((entry) => entry.norm && !entry.norm.archived)
    .sort((a, b) => {
      const ta = a.norm.updatedAtIso ? Date.parse(a.norm.updatedAtIso) : 0
      const tb = b.norm.updatedAtIso ? Date.parse(b.norm.updatedAtIso) : 0
      if (Number.isFinite(tb) && Number.isFinite(ta) && tb !== ta) return tb - ta
      return a.idx - b.idx
    })
    .map((entry) => entry.norm)
}

/**
 * Compute all 4 required Dashboard statistics cards strictly from real store state.
 */
export function computeDashboardCards({
  dataset,
  schedule,
  totalRequiredTables = TABLE_SCHEMAS.length,
}) {
  const totalTables = Number(totalRequiredTables) || TABLE_SCHEMAS.length
  const loadedTables = Number(dataset?.loadedCount || 0)
  const missingTablesCount = Array.isArray(dataset?.missingTables)
    ? dataset.missingTables.length
    : Math.max(0, totalTables - loadedTables)
  const hasAnyData = Boolean(dataset?.hasAnyData || loadedTables > 0)
  const importPercent = totalTables > 0 ? Math.round((loadedTables / totalTables) * 100) : 0

  const counts = dataset?.summaryCounts || {}
  const requiredPeriods = Number(counts.totalWeeklyPeriods || 0)

  // Card 2: Data Quality (honest 4-state model: unchecked | error | warning | passed)
  const valState = dataset?.validationState || { status: 'unchecked', errors: [], warnings: [] }
  const errorCount = Array.isArray(valState.errors) ? valState.errors.length : 0
  const warningCount = Array.isArray(valState.warnings) ? valState.warnings.length : 0
  const cleansingLog = Array.isArray(dataset?.cleansingLog) ? dataset.cleansingLog : []

  const autoCleanedCount = cleansingLog.filter((entry) => {
    const actor = String(entry?.actor || '').toLowerCase()
    return actor.includes('auto') || actor.startsWith('backend-')
  }).length
  const totalCleansingCount = cleansingLog.length

  let qualityStatus = 'unchecked'
  if (hasAnyData && valState.status !== 'unchecked') {
    if (errorCount > 0 || valState.status === 'issues') {
      qualityStatus = errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'passed'
    } else if (warningCount > 0) {
      qualityStatus = 'warning'
    } else if (valState.status === 'passed') {
      qualityStatus = 'passed'
    }
  }

  // Card 3: Academic Resources
  const groups = Number(counts.groups || 0)
  const teachers = Number(counts.teachers || 0)
  const rooms = Number(counts.rooms || 0)
  const sections = Number(counts.sections || 0)
  const subjects = Number(counts.subjects || 0)
  const students = Number(counts.students || 0)
  const extraEnrollments = Number(counts.extraEnrollments || 0)

  // Card 4: Scheduling Results & Room Utilization
  const entries = schedule?.activeSchedule?.entries || []
  const hasSchedule = Boolean(schedule?.hasValidResult && entries.length > 0)
  const scheduledPeriods = hasSchedule ? countScheduledPeriods(entries) : 0
  const scheduledBlocks = hasSchedule ? entries.length : 0
  const conflicts = hasSchedule
    ? Number(schedule?.activeSchedule?.audit?.totalHardViolations ?? 0)
    : 0
  const unplacedBlocks =
    hasSchedule && Array.isArray(schedule?.activeSchedule?.unplaced)
      ? schedule.activeSchedule.unplaced.length
      : 0
  const unscheduledPeriods = hasSchedule ? Math.max(0, requiredPeriods - scheduledPeriods) : 0
  const utilization = hasSchedule
    ? computeRoomUtilization(dataset?.tables, entries)
    : computeRoomUtilization(null, [])

  return {
    importProgress: {
      loadedTables,
      totalTables,
      missingTablesCount,
      percent: importPercent,
      requiredPeriods,
      hasAnyData,
    },
    dataQuality: {
      status: qualityStatus, // 'unchecked' | 'error' | 'warning' | 'passed'
      errorCount,
      warningCount,
      autoCleanedCount,
      totalCleansingCount,
      hasAnyData,
      lastCheckedAt: valState.lastCheckedAt || '',
    },
    academicResources: {
      groups,
      teachers,
      rooms,
      sections,
      subjects,
      students,
      extraEnrollments,
      hasAnyData,
    },
    schedulingResults: {
      hasSchedule,
      jobStatus: schedule?.jobStatus || 'idle',
      scheduledPeriods,
      scheduledBlocks,
      requiredPeriods,
      conflicts,
      unplacedBlocks,
      unscheduledPeriods,
      roomUtilizationPercent: utilization.overallPercent,
      outdated: Boolean(
        hasSchedule &&
          (schedule?.rulesChangedSinceRun || dataset?.scheduleImpact?.affectsSchedule),
      ),
    },
    roomUtilization: utilization,
  }
}

/**
 * Determine the exact Dashboard Status Banner state (A through H) strictly from live state.
 */
export function computeDashboardStatus({
  dataset,
  schedule,
  cards,
  totalRequiredTables = TABLE_SCHEMAS.length,
}) {
  const computedCards =
    cards || computeDashboardCards({ dataset, schedule, totalRequiredTables })

  const activeSavedList = sortSavedDatasetsRecent(dataset?.savedDatasets || [])
  const hasAnyData = computedCards.importProgress.hasAnyData
  const allTablesLoaded =
    computedCards.importProgress.loadedTables >= computedCards.importProgress.totalTables
  const missingCount = computedCards.importProgress.missingTablesCount
  const datasetTitle =
    String(dataset?.datasetName || schedule?.activeSchedule?.name || '').trim()
  const activeVersion =
    Number(dataset?.backendDatasetVersion || dataset?.datasetVersion || 1) || 1
  const contextLine = datasetTitle ? `${datasetTitle} · v${activeVersion}` : ''

  // STATE F — Scheduling currently running
  if (schedule?.jobStatus === 'running') {
    const stepIdx = Number(schedule?.currentStep ?? -1)
    const stepInfo =
      stepIdx >= 0 && stepIdx < SOLVER_STEP_LABELS.length
        ? SOLVER_STEP_LABELS[stepIdx]
        : null
    const latestFeed = Array.isArray(schedule?.activityFeed) ? schedule.activityFeed[0] : null
    const elapsedSec =
      Number(schedule?.elapsedMs) > 0 ? (Number(schedule.elapsedMs) / 1000).toFixed(1) : ''

    const descTh = latestFeed?.messageTh
      ? elapsedSec
        ? `${latestFeed.messageTh} (${elapsedSec} วินาที)`
        : latestFeed.messageTh
      : stepInfo
        ? elapsedSec
          ? `${stepInfo.th} (${elapsedSec} วินาที)`
          : stepInfo.th
        : 'ระบบกำลังคำนวณและจัดวางคาบเรียนตามเงื่อนไขทั้งหมด'

    const descEn = latestFeed?.messageEn
      ? elapsedSec
        ? `${latestFeed.messageEn} (${elapsedSec}s)`
        : latestFeed.messageEn
      : stepInfo
        ? elapsedSec
          ? `${stepInfo.en} (${elapsedSec}s)`
          : stepInfo.en
        : 'The scheduler is computing your timetable based on active constraints.'

    return {
      state: 'F',
      tone: 'emerald',
      isRunning: true,
      highlightSavedDatasets: false,
      contextLine,
      titleTh: 'กำลังจัดตารางสอน',
      titleEn: 'Generating timetable',
      descTh,
      descEn,
      primaryAction: {
        labelTh: 'ดูความคืบหน้า',
        labelEn: 'View progress',
        to: '/generate',
        kind: 'route',
      },
      secondaryActions: [],
    }
  }

  // STATE A & STATE B — No active dataset loaded in workspace
  if (!hasAnyData) {
    if (activeSavedList.length > 0) {
      return {
        state: 'B',
        tone: 'emerald',
        isRunning: false,
        highlightSavedDatasets: true,
        contextLine: '',
        titleTh: 'เลือกชุดข้อมูลเพื่อทำงานต่อ',
        titleEn: 'Select a dataset to continue',
        descTh: 'เปิดชุดข้อมูลที่บันทึกไว้ หรือเริ่มต้นด้วยข้อมูลใหม่',
        descEn: 'Open a saved dataset from your library or start with new files.',
        primaryAction: {
          labelTh: 'เลือกชุดข้อมูล',
          labelEn: 'Select dataset',
          action: 'focus-datasets',
          kind: 'action',
        },
        secondaryActions: [
          {
            labelTh: 'นำเข้าข้อมูลใหม่',
            labelEn: 'Import new data',
            to: '/upload',
            kind: 'route',
          },
        ],
      }
    }

    return {
      state: 'A',
      tone: 'emerald',
      isRunning: false,
      highlightSavedDatasets: false,
      contextLine: '',
      titleTh: 'เริ่มต้นจัดตารางเรียนตารางสอน',
      titleEn: 'Start building your timetable',
      descTh: 'นำเข้าข้อมูลเพื่อเริ่มตรวจสอบและจัดตารางสอน',
      descEn: 'Import your academic data to validate and generate a conflict-free timetable.',
      primaryAction: {
        labelTh: 'นำเข้าข้อมูล',
        labelEn: 'Import data',
        to: '/upload',
        kind: 'route',
      },
      secondaryActions: [
        {
          labelTh: 'ดาวน์โหลดเทมเพลตและคู่มือ',
          labelEn: 'Templates & guide',
          to: '/guide',
          kind: 'route',
        },
        {
          labelTh: 'ทดลองด้วยข้อมูลตัวอย่าง',
          labelEn: 'Try sample data',
          action: 'toggle-samples',
          kind: 'action',
        },
      ],
    }
  }

  // STATE C — Incomplete imported data
  if (!allTablesLoaded) {
    return {
      state: 'C',
      tone: 'emerald',
      isRunning: false,
      highlightSavedDatasets: false,
      contextLine,
      titleTh: `ยังขาดข้อมูลอีก ${missingCount} ตาราง`,
      titleEn: `${missingCount} required table(s) still missing`,
      descTh: 'นำเข้าข้อมูลที่เหลือเพื่อตรวจสอบความพร้อม',
      descEn: 'Import the remaining required tables to verify scheduling readiness.',
      primaryAction: {
        labelTh: 'นำเข้าข้อมูลเพิ่มเติม',
        labelEn: 'Import remaining data',
        to: '/upload',
        kind: 'route',
      },
      secondaryActions: [
        {
          labelTh: 'ดูข้อมูลที่นำเข้าแล้ว',
          labelEn: 'Inspect loaded data',
          to: '/summary',
          kind: 'route',
        },
      ],
    }
  }

  // STATE D — Validation blocking errors
  if (computedCards.dataQuality.status === 'error') {
    const errCount = computedCards.dataQuality.errorCount
    return {
      state: 'D',
      tone: 'amber',
      isRunning: false,
      highlightSavedDatasets: false,
      contextLine,
      titleTh: `พบข้อมูลที่ต้องแก้ไข ${errCount} รายการ`,
      titleEn: `${errCount} validation issue(s) need attention`,
      descTh: 'ตรวจสอบและแก้ไขข้อมูลก่อนเริ่มจัดตาราง',
      descEn: 'Review and resolve data issues before starting automated scheduling.',
      primaryAction: {
        labelTh: 'ตรวจสอบข้อผิดพลาด',
        labelEn: 'Review errors',
        to: '/validate',
        kind: 'route',
      },
      secondaryActions: [],
    }
  }

  // STATE H — Scheduling failure, conflicts, unscheduled periods, or outdated results
  const sched = computedCards.schedulingResults
  if (schedule?.jobStatus === 'failed') {
    const firstReason = Array.isArray(schedule?.lastFailureReasons)
      ? schedule.lastFailureReasons[0]
      : null
    return {
      state: 'H',
      tone: 'red',
      isRunning: false,
      highlightSavedDatasets: false,
      contextLine,
      titleTh: 'การจัดตารางสอนไม่สำเร็จ',
      titleEn: 'Timetable generation failed',
      descTh:
        firstReason?.titleTh ||
        'พบเงื่อนไขที่ขัดแย้งกันหรือไม่สามารถจัดลงตารางได้ กรุณาตรวจสอบและปรับเงื่อนไขแล้วลองอีกครั้ง',
      descEn:
        firstReason?.titleEn ||
        'Conflicting constraints prevented schedule generation. Review constraints and try again.',
      primaryAction: {
        labelTh: 'ตรวจสอบและจัดตารางใหม่',
        labelEn: 'Review & retry',
        to: '/generate',
        kind: 'route',
      },
      secondaryActions: [
        {
          labelTh: 'ตรวจสอบข้อมูล',
          labelEn: 'Check data',
          to: '/validate',
          kind: 'route',
        },
      ],
    }
  }

  if (sched.hasSchedule) {
    const hasConflicts = sched.conflicts > 0
    const hasUnscheduled = sched.unscheduledPeriods > 0 || sched.unplacedBlocks > 0
    const isOutdated = sched.outdated

    if (hasConflicts || hasUnscheduled || isOutdated) {
      let titleTh = 'ตารางสอนต้องได้รับการตรวจสอบ'
      let titleEn = 'Timetable needs attention'
      let descTh = ''
      let descEn = ''
      let primaryTo = '/timetable'
      let primaryTh = 'ตรวจสอบตารางสอน'
      let primaryEn = 'Inspect timetable'

      if (isOutdated && !hasConflicts && !hasUnscheduled) {
        titleTh = 'ตารางสอนอาจล้าสมัยหลังแก้ไขข้อมูล'
        titleEn = 'Timetable is outdated'
        descTh = 'มีการเปลี่ยนแปลงข้อมูลต้นทางหรือเงื่อนไขหลังจัดตารางครั้งล่าสุด แนะนำให้จัดตารางใหม่'
        descEn = 'Source data or scheduling rules changed since the last run. Regenerate to keep results aligned.'
        primaryTo = '/generate'
        primaryTh = 'จัดตารางใหม่'
        primaryEn = 'Regenerate schedule'
      } else if (hasConflicts) {
        titleTh = `พบคาบเรียนซ้อนกัน ${sched.conflicts} รายการ`
        titleEn = `${sched.conflicts} scheduling conflict(s) detected`
        descTh = hasUnscheduled
          ? `จัดได้ ${sched.scheduledPeriods.toLocaleString()} จาก ${sched.requiredPeriods.toLocaleString()} คาบ และพบคาบซ้อนกัน กรุณาแก้ไขก่อนใช้งาน`
          : `จัดลงตารางแล้ว ${sched.scheduledPeriods.toLocaleString()} คาบ แต่ยังมีข้อขัดแย้งที่ต้องแก้ไขก่อนส่งออก`
        descEn = hasUnscheduled
          ? `${sched.scheduledPeriods.toLocaleString()} of ${sched.requiredPeriods.toLocaleString()} periods placed with conflicts. Resolve before publishing.`
          : `${sched.scheduledPeriods.toLocaleString()} periods placed, but conflicts remain unresolved.`
      } else {
        titleTh = `ยังจัดตารางไม่ครบ (ขาด ${sched.unscheduledPeriods.toLocaleString()} คาบ)`
        titleEn = `Incomplete timetable (${sched.unscheduledPeriods.toLocaleString()} period(s) unscheduled)`
        descTh = `จัดลงตารางแล้ว ${sched.scheduledPeriods.toLocaleString()} จาก ${sched.requiredPeriods.toLocaleString()} คาบ กรุณาปรับเงื่อนไขแล้วจัดใหม่`
        descEn = `${sched.scheduledPeriods.toLocaleString()} of ${sched.requiredPeriods.toLocaleString()} periods scheduled. Adjust constraints and regenerate.`
        primaryTo = '/generate'
        primaryTh = 'ปรับเงื่อนไขและจัดใหม่'
        primaryEn = 'Adjust & regenerate'
      }

      return {
        state: 'H',
        tone: 'amber',
        isRunning: false,
        highlightSavedDatasets: false,
        contextLine,
        titleTh,
        titleEn,
        descTh,
        descEn,
        primaryAction: {
          labelTh: primaryTh,
          labelEn: primaryEn,
          to: primaryTo,
          kind: 'route',
        },
        secondaryActions: [
          primaryTo === '/generate'
            ? {
                labelTh: 'ดูตารางปัจจุบัน',
                labelEn: 'View current timetable',
                to: '/timetable',
                kind: 'route',
              }
            : {
                labelTh: 'จัดตารางใหม่',
                labelEn: 'Regenerate',
                to: '/generate',
                kind: 'route',
              },
        ],
      }
    }

    // STATE G — Timetable generated successfully (valid, complete, 0 conflicts, up to date)
    return {
      state: 'G',
      tone: 'emerald',
      isRunning: false,
      highlightSavedDatasets: false,
      contextLine: contextLine || `v${activeVersion}`,
      titleTh: 'ตารางสอนพร้อมใช้งาน',
      titleEn: 'Timetable ready to use',
      descTh: `จัดครบทั้ง ${sched.scheduledPeriods.toLocaleString()} คาบแล้ว ไม่พบคาบเรียนซ้อนกัน`,
      descEn: `All ${sched.scheduledPeriods.toLocaleString()} teaching periods scheduled with zero conflicts.`,
      primaryAction: {
        labelTh: 'ดูตารางสอน',
        labelEn: 'View timetable',
        to: '/timetable',
        kind: 'route',
      },
      secondaryActions: [
        {
          labelTh: 'ส่งออกเอกสาร',
          labelEn: 'Export documents',
          to: '/export',
          kind: 'route',
        },
      ],
    }
  }

  // STATE E — All tables loaded, ready for validation or scheduling
  if (computedCards.dataQuality.status === 'unchecked') {
    return {
      state: 'E',
      subState: 'needs-validation',
      tone: 'emerald',
      isRunning: false,
      highlightSavedDatasets: false,
      contextLine,
      titleTh: 'นำเข้าข้อมูลครบแล้ว พร้อมตรวจสอบความถูกต้อง',
      titleEn: 'All tables imported — ready to validate',
      descTh: 'ตรวจสอบความถูกต้องของข้อมูลก่อนเริ่มจัดตารางสอนอัตโนมัติ',
      descEn: 'Run data validation to ensure all tables are clean before generating your timetable.',
      primaryAction: {
        labelTh: 'ตรวจสอบข้อมูล',
        labelEn: 'Validate data',
        to: '/validate',
        kind: 'route',
      },
      secondaryActions: [
        {
          labelTh: 'เริ่มจัดตาราง',
          labelEn: 'Start scheduling',
          to: '/generate',
          kind: 'route',
        },
      ],
    }
  }

  return {
    state: 'E',
    subState: 'validated',
    tone: 'emerald',
    isRunning: false,
    highlightSavedDatasets: false,
    contextLine,
    titleTh: 'ข้อมูลพร้อมสำหรับจัดตาราง',
    titleEn: 'Data ready for scheduling',
    descTh: 'ตรวจสอบข้อมูลเรียบร้อยแล้ว สามารถเริ่มจัดตารางได้',
    descEn: 'Validation passed. You can now start generating the timetable.',
    primaryAction: {
      labelTh: 'เริ่มจัดตาราง',
      labelEn: 'Start scheduling',
      to: '/generate',
      kind: 'route',
    },
    secondaryActions: [
      {
        labelTh: 'ดูข้อมูลทั้งหมด',
        labelEn: 'Inspect data',
        to: '/summary',
        kind: 'route',
      },
    ],
  }
}
