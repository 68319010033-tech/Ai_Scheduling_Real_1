import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  computeDashboardCards,
  computeDashboardStatus,
  computeRoomUtilization,
  countScheduledPeriods,
  sortSavedDatasetsRecent,
} from '../src/lib/dashboardMetrics.js'
import { TABLE_SCHEMAS } from '../src/lib/schema.js'

function createMinimalTables({ rooms = 2, includeWedBlocked = true } = {}) {
  const days = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์']
  const timeslots = []
  days.forEach((day, dIdx) => {
    for (let period = 1; period <= 8; period += 1) {
      const blocked = includeWedBlocked && day === 'พุธ' && (period === 7 || period === 8)
      timeslots.push({
        day,
        day_order: String(dIdx + 1),
        period: String(period),
        time: `${period}`,
        is_available: blocked ? '0' : '1',
        note: blocked ? 'กิจกรรม' : '',
      })
    }
  })

  const roomRows = Array.from({ length: rooms }, (_, i) => ({
    room_id: `R0${i + 1}`,
    room_name: `Room ${i + 1}`,
    room_type: 'lecture',
    capacity: '40',
    building: 'B1',
  }))

  return {
    timeslots: { loaded: true, rows: timeslots },
    teachers: { loaded: true, rows: [{ teacher_id: 'T1', teacher_name: 'ครูหนึ่ง', max_periods_per_day: '6', max_periods_per_week: '20' }] },
    teacher_unavailability: { loaded: true, rows: [] },
    rooms: { loaded: true, rows: roomRows },
    subjects: { loaded: true, rows: [{ subject_id: 'SUB1', subject_name: 'วิชาทดสอบ', periods_per_week: '4', block_pattern: '2+2', room_type: 'lecture' }] },
    groups: { loaded: true, rows: [{ group_id: 'G1', group_name: 'กลุ่ม 1', size: '30' }] },
    sections: { loaded: true, rows: [{ section_id: 'SEC1', subject_id: 'SUB1', teacher_id: 'T1', group_ids: 'G1', total_students: '30', periods_per_week: '10', block_pattern: '4+3+3', required_room_type: 'lecture' }] },
    students: { loaded: true, rows: [{ student_id: 'ST1', student_name: 'นศ. 1', group_id: 'G1' }] },
    extra_enrollments: { loaded: true, rows: [] },
  }
}

function makeBaseDataset(overrides = {}) {
  const tables = overrides.tables ?? createMinimalTables()
  return {
    hasAnyData: true,
    loadedCount: TABLE_SCHEMAS.length,
    missingTables: [],
    allTablesLoaded: true,
    datasetName: 'ตารางสอนหลัก',
    datasetVersion: 4,
    backendDatasetVersion: 4,
    workspaceLabel: 'ภาคเรียนที่ 1 ปีการศึกษา 2569',
    tables,
    savedDatasets: [],
    cleansingLog: [],
    validationState: { status: 'passed', errors: [], warnings: [], lastCheckedAt: '2026-12-28T00:00:00Z' },
    scheduleImpact: null,
    summaryCounts: {
      groups: 12,
      teachers: 28,
      rooms: 14,
      sections: 132,
      subjects: 24,
      students: 420,
      extraEnrollments: 18,
      totalWeeklyPeriods: 10,
    },
    ...overrides,
  }
}

function makeBaseSchedule(overrides = {}) {
  return {
    jobStatus: 'idle',
    currentStep: -1,
    elapsedMs: 0,
    activityFeed: [],
    hasValidResult: false,
    rulesChangedSinceRun: false,
    activeSchedule: null,
    lastFailureReasons: [],
    ...overrides,
  }
}

describe('Dashboard period counting & room utilization', () => {
  it('counts actual teaching periods (sum of entry.length), not block count', () => {
    const entries = [
      { section_id: 'S1', day: 'จันทร์', start_period: 1, length: 4, room_id: 'R01' },
      { section_id: 'S2', day: 'อังคาร', start_period: 5, length: 3, room_id: 'R01' },
      { section_id: 'S3', day: 'พุธ', start_period: 1, length: 3, room_id: 'R02' },
    ]
    assert.equal(entries.length, 3)
    assert.equal(countScheduledPeriods(entries), 10)
  })

  it('calculates real weekday & overall room utilization respecting unavailable Wed P7-8 slots', () => {
    const tables = createMinimalTables({ rooms: 2, includeWedBlocked: true })
    // Total available slots across 5 days: Mon(8) + Tue(8) + Wed(6) + Thu(8) + Fri(8) = 38 slots
    // With 2 rooms -> total capacity = 76 room-periods; Mon capacity = 16; Wed capacity = 12
    const entries = [
      // Monday: 8 room-periods used out of 16 -> 50.0%
      { section_id: 'S1', day: 'จันทร์', start_period: 1, length: 4, room_id: 'R01' },
      { section_id: 'S2', day: 'จันทร์', start_period: 5, length: 4, room_id: 'R02' },
      // Wednesday: 9 room-periods used out of 12 (P7-8 blocked so NOT counted in capacity) -> 75.0% (busiest!)
      { section_id: 'S3', day: 'พุธ', start_period: 1, length: 4, room_id: 'R01' },
      { section_id: 'S4', day: 'พุธ', start_period: 5, length: 2, room_id: 'R01' },
      { section_id: 'S5', day: 'พุธ', start_period: 1, length: 3, room_id: 'R02' },
    ]

    const util = computeRoomUtilization(tables, entries)
    assert.equal(util.hasData, true)
    assert.equal(util.roomCount, 2)
    assert.equal(util.totalCapacityPeriods, 76)
    assert.equal(util.totalUsedPeriods, 17)
    // 17 / 76 = 22.368% -> 22.4%
    assert.equal(util.overallPercent, 22.4)
    assert.equal(util.busiestDay, 'พุธ')

    const mon = util.days.find((d) => d.day === 'จันทร์')
    const wed = util.days.find((d) => d.day === 'พุธ')
    const fri = util.days.find((d) => d.day === 'ศุกร์')
    assert.equal(mon.percent, 50.0)
    assert.equal(mon.isBusiest, false)
    assert.equal(wed.availablePeriods, 6)
    assert.equal(wed.percent, 75.0)
    assert.equal(wed.isBusiest, true)
    assert.equal(fri.percent, 0.0)
  })

  it('returns hasData=false instead of fabricating percentages when schedule or rooms are missing', () => {
    const tables = createMinimalTables({ rooms: 2 })
    assert.equal(computeRoomUtilization(tables, []).hasData, false)
    assert.equal(computeRoomUtilization(tables, []).overallPercent, null)

    const noRooms = createMinimalTables({ rooms: 0 })
    assert.equal(
      computeRoomUtilization(noRooms, [{ day: 'จันทร์', start_period: 1, length: 2, room_id: 'R01' }]).hasData,
      false,
    )
  })
})

describe('Dashboard cards & 8-state banner transitions (A through H)', () => {
  it('State A: new user with no active data and no saved datasets', () => {
    const dataset = makeBaseDataset({
      hasAnyData: false,
      loadedCount: 0,
      allTablesLoaded: false,
      missingTables: TABLE_SCHEMAS,
      savedDatasets: [],
      validationState: { status: 'unchecked', errors: [], warnings: [] },
    })
    const schedule = makeBaseSchedule()
    const cards = computeDashboardCards({ dataset, schedule })
    const status = computeDashboardStatus({ dataset, schedule, cards })

    assert.equal(status.state, 'A')
    assert.equal(cards.dataQuality.status, 'unchecked')
    assert.equal(cards.schedulingResults.hasSchedule, false)
    assert.equal(cards.importProgress.totalTables, TABLE_SCHEMAS.length)
  })

  it('State B: saved datasets exist while active workspace is empty, highlighting saved datasets', () => {
    const dataset = makeBaseDataset({
      hasAnyData: false,
      loadedCount: 0,
      allTablesLoaded: false,
      savedDatasets: [{ id: 'ds-1', name: 'เทอม 1/2569', version: 2, updatedAtIso: '2026-12-28T10:00:00Z' }],
    })
    const status = computeDashboardStatus({ dataset, schedule: makeBaseSchedule() })

    assert.equal(status.state, 'B')
    assert.equal(status.highlightSavedDatasets, true)
    assert.equal(status.primaryAction.action, 'focus-datasets')
  })

  it('State C: incomplete imported data shows dynamic missing table count', () => {
    const dataset = makeBaseDataset({
      loadedCount: 7,
      allTablesLoaded: false,
      missingTables: TABLE_SCHEMAS.slice(7),
    })
    const status = computeDashboardStatus({ dataset, schedule: makeBaseSchedule() })

    assert.equal(status.state, 'C')
    assert.ok(status.titleTh.includes('2 ตาราง'))
  })

  it('State D: validation blocking errors use amber warning theme', () => {
    const dataset = makeBaseDataset({
      validationState: {
        status: 'issues',
        errors: [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }],
        warnings: [{ id: 'w1' }],
      },
    })
    const cards = computeDashboardCards({ dataset, schedule: makeBaseSchedule() })
    const status = computeDashboardStatus({ dataset, schedule: makeBaseSchedule(), cards })

    assert.equal(cards.dataQuality.status, 'error')
    assert.equal(status.state, 'D')
    assert.equal(status.tone, 'amber')
    assert.ok(status.titleTh.includes('3 รายการ'))
  })

  it('State E: distinguishes unchecked validation from passed validation', () => {
    const uncheckedDataset = makeBaseDataset({
      validationState: { status: 'unchecked', errors: [], warnings: [] },
    })
    const uncheckedCards = computeDashboardCards({ dataset: uncheckedDataset, schedule: makeBaseSchedule() })
    const uncheckedStatus = computeDashboardStatus({ dataset: uncheckedDataset, schedule: makeBaseSchedule(), cards: uncheckedCards })
    assert.equal(uncheckedCards.dataQuality.status, 'unchecked')
    assert.equal(uncheckedStatus.state, 'E')
    assert.equal(uncheckedStatus.primaryAction.to, '/validate')

    const passedDataset = makeBaseDataset({
      validationState: { status: 'passed', errors: [], warnings: [] },
    })
    const passedStatus = computeDashboardStatus({ dataset: passedDataset, schedule: makeBaseSchedule() })
    assert.equal(passedStatus.state, 'E')
    assert.equal(passedStatus.primaryAction.to, '/generate')
  })

  it('State F: active scheduling job reports live step without fabricating percentages', () => {
    const dataset = makeBaseDataset()
    const schedule = makeBaseSchedule({
      jobStatus: 'running',
      currentStep: 2,
      elapsedMs: 4200,
    })
    const status = computeDashboardStatus({ dataset, schedule })
    assert.equal(status.state, 'F')
    assert.equal(status.isRunning, true)
    assert.equal(status.primaryAction.to, '/generate')
    assert.equal(status.descTh.includes('%'), false)
  })

  it('State G: valid completed schedule shows dataset name, version, and real period sum', () => {
    const dataset = makeBaseDataset()
    const entries = [
      { section_id: 'SEC1', day: 'จันทร์', start_period: 1, length: 4, room_id: 'R01' },
      { section_id: 'SEC1', day: 'อังคาร', start_period: 1, length: 3, room_id: 'R01' },
      { section_id: 'SEC1', day: 'พุธ', start_period: 1, length: 3, room_id: 'R02' },
    ]
    const schedule = makeBaseSchedule({
      jobStatus: 'succeeded',
      hasValidResult: true,
      activeSchedule: {
        entries,
        unplaced: [],
        audit: { totalHardViolations: 0 },
      },
    })
    const cards = computeDashboardCards({ dataset, schedule })
    const status = computeDashboardStatus({ dataset, schedule, cards })

    assert.equal(status.state, 'G')
    assert.equal(status.contextLine, 'ตารางสอนหลัก · v4')
    assert.equal(cards.schedulingResults.scheduledPeriods, 10)
    assert.ok(status.descTh.includes('10 คาบ'))
    assert.equal(status.primaryAction.to, '/timetable')
  })

  it('State H: flags conflicts, unscheduled periods, outdated schedules, or failed runs instead of showing State G', () => {
    const dataset = makeBaseDataset()
    const fullEntries = [
      { section_id: 'SEC1', day: 'จันทร์', start_period: 1, length: 4, room_id: 'R01' },
      { section_id: 'SEC1', day: 'อังคาร', start_period: 1, length: 3, room_id: 'R01' },
      { section_id: 'SEC1', day: 'พุธ', start_period: 1, length: 3, room_id: 'R02' },
    ]

    // 1) Conflicts
    const conflictStatus = computeDashboardStatus({
      dataset,
      schedule: makeBaseSchedule({
        jobStatus: 'succeeded',
        hasValidResult: true,
        activeSchedule: { entries: fullEntries, unplaced: [], audit: { totalHardViolations: 2 } },
      }),
    })
    assert.equal(conflictStatus.state, 'H')
    assert.equal(conflictStatus.tone, 'amber')

    // 2) Outdated after data/rule edits
    const outdatedStatus = computeDashboardStatus({
      dataset,
      schedule: makeBaseSchedule({
        jobStatus: 'succeeded',
        hasValidResult: true,
        rulesChangedSinceRun: true,
        activeSchedule: { entries: fullEntries, unplaced: [], audit: { totalHardViolations: 0 } },
      }),
    })
    assert.equal(outdatedStatus.state, 'H')
    assert.equal(outdatedStatus.primaryAction.to, '/generate')

    // 3) Unscheduled periods
    const partialStatus = computeDashboardStatus({
      dataset,
      schedule: makeBaseSchedule({
        jobStatus: 'succeeded',
        hasValidResult: true,
        activeSchedule: { entries: fullEntries.slice(0, 2), unplaced: [], audit: { totalHardViolations: 0 } },
      }),
    })
    assert.equal(partialStatus.state, 'H')
    assert.ok(partialStatus.titleTh.includes('3 คาบ'))

    // 4) Failed job
    const failedStatus = computeDashboardStatus({
      dataset,
      schedule: makeBaseSchedule({ jobStatus: 'failed' }),
    })
    assert.equal(failedStatus.state, 'H')
    assert.equal(failedStatus.tone, 'red')
  })

  it('sorts non-archived saved datasets by most recently updated first', () => {
    const sorted = sortSavedDatasetsRecent([
      { id: 'old', name: 'Old', version: 1, updatedAtIso: '2026-12-20T10:00:00Z' },
      { id: 'arch', name: 'Archived', version: 5, archived: true, updatedAtIso: '2026-12-29T10:00:00Z' },
      { id: 'new', name: 'Newest', version: 3, updatedAtIso: '2026-12-28T15:00:00Z', counts: { sections: 376 } },
    ])
    assert.equal(sorted.length, 2)
    assert.equal(sorted[0].id, 'new')
    assert.equal(sorted[0].sectionCount, 376)
    assert.equal(sorted[1].id, 'old')
  })
})
