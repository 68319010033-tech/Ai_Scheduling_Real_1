import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(String(k)),
    clear: () => map.clear(),
  }
}

globalThis.localStorage = createMemoryStorage()
globalThis.sessionStorage = createMemoryStorage()

const __dirname = dirname(fileURLToPath(import.meta.url))
const frontendRoot = resolve(__dirname, '..')
const repoRoot = resolve(frontendRoot, '..')

const {
  evaluateMergePair,
  evaluateMoveTarget,
  findEligibleMergeBoundaries,
  getEntryKey,
  isBlockSplittable,
  mergeSplitBlocks,
  splitBlockAtBoundary,
} = await import('../src/lib/timetableEdit.js')
const { auditSchedule } = await import('../src/lib/scheduleValidator.js')
const { runLocalScheduleSolver } = await import('../src/lib/localSolver.js')
const { useAuth } = await import('../src/stores/auth.js')
const { useDatasetStore } = await import('../src/stores/dataset.js')
const { useScheduleStore } = await import('../src/stores/schedule.js')

async function buildFreshFixture() {
  localStorage.clear()
  sessionStorage.clear()
  setActivePinia(createPinia())

  const auth = useAuth()
  auth.user = { id: 'tt-test-user', email: 'scheduler@college.ac.th', displayName: 'Scheduler' }
  auth.backendOnline = false

  const dataset = useDatasetStore()
  const schedule = useScheduleStore()
  dataset.hydrateForAccount(true)
  schedule.hydrateForAccount(true)

  await dataset.loadSampleById('small')
  const solved = await runLocalScheduleSolver({
    tables: dataset.tables,
    customConstraints: [],
    softConfig: schedule.softConfig,
    strategy: 'agentic',
    seed: 2026,
    timeBudgetMs: 5000,
  })
  assert.ok(solved.entries.length > 0)
  assert.equal(solved.audit.totalHardViolations, 0)

  schedule.activeSchedule = {
    id: 'test-sched-1',
    name: 'Test Schedule',
    datasetId: dataset.datasetId,
    datasetVersion: dataset.datasetVersion,
    status: solved.status,
    entries: solved.entries,
    audit: solved.audit,
    movedKeys: [],
  }
  schedule.jobStatus = 'succeeded'

  return { dataset, schedule, entries: solved.entries }
}

function sumSectionPeriods(entries, sectionId) {
  return entries
    .filter((e) => e.section_id === sectionId)
    .reduce((sum, e) => sum + Number(e.length), 0)
}

test('Split tests: 2p (1+1), 3p (1+2, 2+1), 4p (1+3, 2+2, 3+1), repeated split, and invalid/locked guards', async () => {
  const { dataset, entries } = await buildFreshFixture()

  // 1. Split 2 periods -> 1 + 1
  const block2 = entries.find((e) => Number(e.length) === 2)
  assert.ok(block2, 'Fixture must contain a 2-period block')
  const res2 = splitBlockAtBoundary(entries, block2, 1, { tables: dataset.tables })
  assert.equal(res2.ok, true)
  assert.equal(res2.firstBlock.length, 1)
  assert.equal(res2.secondBlock.length, 1)
  assert.equal(res2.originalLength, res2.firstBlock.length + res2.secondBlock.length)
  assert.equal(res2.firstBlock.splitGroupId, res2.secondBlock.splitGroupId)
  assert.equal(sumSectionPeriods(res2.entries, block2.section_id), sumSectionPeriods(entries, block2.section_id))
  assert.equal(auditSchedule(dataset.tables, res2.entries).totalHardViolations, 0)

  // 2. Split 3 periods -> 1 + 2 AND 2 + 1
  const block3 = entries.find((e) => Number(e.length) === 3)
  assert.ok(block3, 'Fixture must contain a 3-period block')
  for (const [offset, expL, expR] of [
    [1, 1, 2],
    [2, 2, 1],
  ]) {
    const r = splitBlockAtBoundary(entries, block3, offset, { tables: dataset.tables })
    assert.equal(r.ok, true)
    assert.equal(r.firstBlock.length, expL)
    assert.equal(r.secondBlock.length, expR)
    assert.equal(r.secondBlock.start_period, Number(block3.start_period) + offset)
    assert.equal(auditSchedule(dataset.tables, r.entries).totalHardViolations, 0)
  }

  // 3. Split 4 periods -> 1+3, 2+2, 3+1
  const block4 = entries.find((e) => Number(e.length) === 4)
  assert.ok(block4, 'Fixture must contain a 4-period block')
  for (const [offset, expL, expR] of [
    [1, 1, 3],
    [2, 2, 2],
    [3, 3, 1],
  ]) {
    const r = splitBlockAtBoundary(entries, block4, offset, { tables: dataset.tables })
    assert.equal(r.ok, true)
    assert.equal(r.firstBlock.length, expL)
    assert.equal(r.secondBlock.length, expR)
    assert.equal(sumSectionPeriods(r.entries, block4.section_id), sumSectionPeriods(entries, block4.section_id))
    assert.equal(auditSchedule(dataset.tables, r.entries).totalHardViolations, 0)
  }

  // 4. Repeated split on previously split block (4 -> 2 + 2 -> 1 + 1 + 2) preserves identical lineage!
  const firstSplit = splitBlockAtBoundary(entries, block4, 2, { tables: dataset.tables })
  const secondSplit = splitBlockAtBoundary(firstSplit.entries, firstSplit.firstBlock, 1, { tables: dataset.tables })
  assert.equal(secondSplit.ok, true)
  const allThreePieces = secondSplit.entries.filter((e) => e.section_id === block4.section_id && e.splitGroupId)
  assert.equal(allThreePieces.length, 3)
  assert.equal(new Set(allThreePieces.map((p) => p.originalBlockId)).size, 1)
  assert.equal(new Set(allThreePieces.map((p) => p.splitGroupId)).size, 1)
  assert.equal(new Set(allThreePieces.map((p) => p.meeting_no)).size, 3) // collision-free meeting_no
  assert.equal(
    allThreePieces.reduce((s, p) => s + p.length, 0),
    4,
  )
  assert.equal(auditSchedule(dataset.tables, secondSplit.entries).totalHardViolations, 0)

  // 5. Reject single-period split
  const singleRes = splitBlockAtBoundary(res2.entries, res2.firstBlock, 1, { tables: dataset.tables })
  assert.equal(singleRes.ok, false)
  assert.equal(singleRes.reasonCode, 'SINGLE_PERIOD')

  // 6. Reject locked / pinned block
  const pinRule = [
    {
      id: 'pin-1',
      type: 'pin_section',
      section_id: block4.section_id,
      meeting_no: block4.meeting_no,
      day: block4.day,
      start_period: block4.start_period,
      enabled: true,
    },
  ]
  assert.equal(isBlockSplittable(block4, { tables: dataset.tables, customConstraints: pinRule }), false)
  const lockedRes = splitBlockAtBoundary(entries, block4, 2, { tables: dataset.tables, customConstraints: pinRule })
  assert.equal(lockedRes.ok, false)
  assert.equal(lockedRes.reasonCode, 'LOCKED_OR_PROTECTED')

  // 7. Reject out-of-range offset
  const badOffset = splitBlockAtBoundary(entries, block4, 4, { tables: dataset.tables })
  assert.equal(badOffset.ok, false)
  assert.equal(badOffset.reasonCode, 'INVALID_OFFSET')
})

test('Merge tests: 1+1, 1+2, 2+2, repeated merge, badge count, and all invalid merge rejections', async () => {
  const { dataset, entries } = await buildFreshFixture()

  // 1+1 -> 2
  const b2 = entries.find((e) => Number(e.length) === 2)
  const s2 = splitBlockAtBoundary(entries, b2, 1, { tables: dataset.tables })
  const m2 = mergeSplitBlocks(s2.entries, s2.firstBlock, s2.secondBlock, { tables: dataset.tables })
  assert.equal(m2.ok, true)
  assert.equal(m2.mergedBlock.length, 2)
  assert.equal(m2.mergedBlock.start_period, b2.start_period)
  assert.equal(m2.mergedBlock.splitGroupId, undefined) // cleaned once fully reunited
  assert.equal(auditSchedule(dataset.tables, m2.entries).totalHardViolations, 0)

  // 1+2 -> 3
  const b3 = entries.find((e) => Number(e.length) === 3)
  const s3 = splitBlockAtBoundary(entries, b3, 1, { tables: dataset.tables })
  const m3 = mergeSplitBlocks(s3.entries, s3.firstBlock, s3.secondBlock, { tables: dataset.tables })
  assert.equal(m3.ok, true)
  assert.equal(m3.mergedBlock.length, 3)

  // 4 -> 2+2 -> 1+1+2, badge count = 2, then merge back step-by-step
  const b4 = entries.find((e) => Number(e.length) === 4)
  const s4a = splitBlockAtBoundary(entries, b4, 2, { tables: dataset.tables })
  const s4b = splitBlockAtBoundary(s4a.entries, s4a.firstBlock, 1, { tables: dataset.tables })

  const secEntries = s4b.entries.filter((e) => e.section_id === b4.section_id)
  const boundariesBefore = findEligibleMergeBoundaries(secEntries, {
    tables: dataset.tables,
    allEntries: s4b.entries,
  })
  assert.equal(boundariesBefore.length, 2, '1 + 1 + 2 adjacent split siblings must have exactly 2 merge boundaries')

  // Merge first two (1 + 1 -> 2)
  const mStep1 = mergeSplitBlocks(s4b.entries, boundariesBefore[0].leftEntry, boundariesBefore[0].rightEntry, {
    tables: dataset.tables,
  })
  assert.equal(mStep1.ok, true)
  assert.equal(mStep1.mergedBlock.length, 2)
  assert.ok(mStep1.mergedBlock.splitGroupId, 'Remaining split sibling must keep splitGroupId active')

  // Now 2 + 2 -> 1 boundary -> merge back to 4
  const boundariesMid = findEligibleMergeBoundaries(
    mStep1.entries.filter((e) => e.section_id === b4.section_id),
    { tables: dataset.tables, allEntries: mStep1.entries },
  )
  assert.equal(boundariesMid.length, 1)
  const mStep2 = mergeSplitBlocks(mStep1.entries, boundariesMid[0].leftEntry, boundariesMid[0].rightEntry, {
    tables: dataset.tables,
  })
  assert.equal(mStep2.ok, true)
  assert.equal(mStep2.mergedBlock.length, 4)
  assert.equal(auditSchedule(dataset.tables, mStep2.entries).totalHardViolations, 0)

  // Reject unrelated blocks (no splitGroupId or different splitGroupId)
  const unrelatedA = { section_id: 'S001', meeting_no: 1, day: 'จันทร์', start_period: 1, length: 2, room_id: 'R1' }
  const unrelatedB = { section_id: 'S001', meeting_no: 2, day: 'จันทร์', start_period: 3, length: 2, room_id: 'R1' }
  assert.equal(evaluateMergePair(unrelatedA, unrelatedB, { requireSameLineage: true }).reasonCode, 'DIFFERENT_LINEAGE')

  // Reject different rooms
  const diffRoomA = { ...unrelatedA, splitGroupId: 'S001#1', room_id: 'R1' }
  const diffRoomB = { ...unrelatedB, splitGroupId: 'S001#1', room_id: 'R2' }
  assert.equal(evaluateMergePair(diffRoomA, diffRoomB, { requireSameLineage: true }).reasonCode, 'DIFFERENT_ROOM')

  // Reject different days
  const diffDayB = { ...unrelatedB, splitGroupId: 'S001#1', day: 'อังคาร' }
  assert.equal(evaluateMergePair(diffRoomA, diffDayB, { requireSameLineage: true }).reasonCode, 'DIFFERENT_DAY')

  // Reject across lunch (P4 -> P5)
  const lunchLeft = { section_id: 'S001', meeting_no: 1, day: 'จันทร์', start_period: 3, length: 2, room_id: 'R1', splitGroupId: 'S001#1' }
  const lunchRight = { section_id: 'S001', meeting_no: 2, day: 'จันทร์', start_period: 5, length: 2, room_id: 'R1', splitGroupId: 'S001#1' }
  assert.equal(evaluateMergePair(lunchLeft, lunchRight, { requireSameLineage: true }).reasonCode, 'LUNCH_BREAK')

  // Reject non-adjacent blocks (gap at P3)
  const nonAdjLeft = { section_id: 'S001', meeting_no: 1, day: 'จันทร์', start_period: 1, length: 1, room_id: 'R1', splitGroupId: 'S001#1' }
  const nonAdjRight = { section_id: 'S001', meeting_no: 2, day: 'จันทร์', start_period: 3, length: 1, room_id: 'R1', splitGroupId: 'S001#1' }
  assert.equal(evaluateMergePair(nonAdjLeft, nonAdjRight, { requireSameLineage: true }).reasonCode, 'NOT_ADJACENT')
})

test('Move split block independently to another day, move back & merge, undo, save & reopen', async () => {
  const { dataset, schedule, entries } = await buildFreshFixture()
  const b4 = entries.find((e) => Number(e.length) === 4)
  assert.ok(b4)

  // 1. Split 4 -> 2 + 2 via store
  const splitRes = splitBlockAtBoundary(schedule.activeSchedule.entries, b4, 2, { tables: dataset.tables })
  assert.equal(splitRes.ok, true)
  schedule.applyScheduleEntriesMutation(splitRes.entries, getEntryKey(splitRes.firstBlock))
  assert.equal(schedule.scheduleUndoStack.length, 1)

  // 2. Find a valid slot on ANOTHER day for the second half and move it independently
  const secondHalf = schedule.activeSchedule.entries.find((e) => getEntryKey(e) === getEntryKey(splitRes.secondBlock))
  let targetSlot = null
  for (const day of ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์']) {
    if (day === secondHalf.day) continue
    for (const p of [1, 2, 3, 5, 6, 7]) {
      const ev = evaluateMoveTarget({
        tables: dataset.tables,
        allEntries: schedule.activeSchedule.entries,
        movingEntry: secondHalf,
        targetDay: day,
        targetStartPeriod: p,
      })
      if (ev.valid) {
        targetSlot = { day, period: p, roomId: ev.preferredRoomId }
        break
      }
    }
    if (targetSlot) break
  }
  assert.ok(targetSlot, 'Split half must be independently movable to a valid slot on another day')

  const movedEntries = schedule.activeSchedule.entries.map((e) =>
    getEntryKey(e) === getEntryKey(secondHalf)
      ? { ...e, day: targetSlot.day, start_period: targetSlot.period, room_id: targetSlot.roomId }
      : { ...e },
  )
  schedule.applyScheduleEntriesMutation(movedEntries, getEntryKey(secondHalf))
  assert.equal(schedule.activeSchedule.audit.totalHardViolations, 0)

  // While on different days, 0 eligible merges for this section
  const movedSecEntries = schedule.activeSchedule.entries.filter((e) => e.section_id === b4.section_id)
  assert.equal(findEligibleMergeBoundaries(movedSecEntries, { tables: dataset.tables }).length, 0)

  // 3. Save & reopen split+moved schedule -> lineage must survive serialization!
  const snap = schedule.saveScheduleSnapshot('Split Schedule Test')
  assert.ok(snap?.id)
  await schedule.loadSavedSchedule(snap)
  const reopenedPieces = schedule.activeSchedule.entries.filter((e) => e.section_id === b4.section_id && e.splitGroupId)
  assert.equal(reopenedPieces.length, 2)
  assert.equal(reopenedPieces[0].splitGroupId, reopenedPieces[1].splitGroupId)

  // 4. Move the split piece back adjacent to its original sibling and merge!
  const movedPiece = reopenedPieces.find((e) => e.day === targetSlot.day)
  const stayPiece = reopenedPieces.find((e) => e.day === b4.day)
  const moveBackEval = evaluateMoveTarget({
    tables: dataset.tables,
    allEntries: schedule.activeSchedule.entries,
    movingEntry: movedPiece,
    targetDay: stayPiece.day,
    targetStartPeriod: stayPiece.start_period + stayPiece.length,
  })
  assert.equal(moveBackEval.valid, true)

  const backEntries = schedule.activeSchedule.entries.map((e) =>
    getEntryKey(e) === getEntryKey(movedPiece)
      ? { ...e, day: stayPiece.day, start_period: stayPiece.start_period + stayPiece.length, room_id: stayPiece.room_id }
      : { ...e },
  )
  schedule.applyScheduleEntriesMutation(backEntries, getEntryKey(movedPiece))

  const backLeft = schedule.activeSchedule.entries.find((e) => getEntryKey(e) === getEntryKey(stayPiece))
  const backRight = schedule.activeSchedule.entries.find((e) => getEntryKey(e) === getEntryKey(movedPiece))
  const mergedBack = mergeSplitBlocks(schedule.activeSchedule.entries, backLeft, backRight, { tables: dataset.tables })
  assert.equal(mergedBack.ok, true)
  schedule.applyScheduleEntriesMutation(mergedBack.entries, getEntryKey(mergedBack.mergedBlock))
  assert.equal(schedule.activeSchedule.audit.totalHardViolations, 0)
  assert.equal(
    schedule.activeSchedule.entries.filter((e) => e.section_id === b4.section_id && e.day === b4.day)[0].length,
    4,
  )

  // 5. Undo merge restores both split pieces & lineage!
  const undone = await schedule.undoScheduleEdit()
  assert.equal(undone, true)
  const afterUndoPieces = schedule.activeSchedule.entries.filter((e) => e.section_id === b4.section_id && e.splitGroupId)
  assert.equal(afterUndoPieces.length, 2)
  assert.equal(schedule.activeSchedule.audit.totalHardViolations, 0)
})

test('Validation SavedLibraryBar standardization & Summary RecordDetailsDrawer polish audit', async () => {
  const validateSource = readFileSync(resolve(frontendRoot, 'src/views/ValidateView.vue'), 'utf8')
  assert.equal(validateSource.includes('SavedLibraryBar'), true, 'ValidateView must use shared SavedLibraryBar')
  assert.equal(validateSource.includes('saved-ds-select'), false, 'Legacy dropdown must be removed from ValidateView')
  assert.equal(validateSource.includes('คลังชุดข้อมูลที่ผ่านการตรวจสอบ'), true)

  const drawerSource = readFileSync(resolve(frontendRoot, 'src/components/RecordDetailsDrawer.vue'), 'utf8')
  assert.equal(drawerSource.includes('<footer'), false, 'Bottom Close footer must be removed from RecordDetailsDrawer')
  assert.equal(drawerSource.includes('record-drawer-close-btn'), true, 'Prominent red close button must exist')

  // Verify dataset store distinguishes validated vs unvalidated snapshots accurately
  const { dataset } = await buildFreshFixture()
  const uncheckedSnap = await dataset.saveCurrentSnapshot('Unchecked Snap')
  assert.equal(uncheckedSnap.validated, false)

  dataset.setValidationResult({ errors: [], warnings: [], suggestions: [] })
  const validatedSnap = await dataset.saveCurrentSnapshot('Validated Snap')
  assert.equal(validatedSnap.validated, true)
})
