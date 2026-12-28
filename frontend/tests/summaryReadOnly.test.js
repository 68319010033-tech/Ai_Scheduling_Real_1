import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'

// Minimal in-memory Web Storage polyfill for Node test execution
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

const {
  buildLookupMaps,
  computeDatasetSummaryCounts,
  computeReadOnlyRecordDetails,
  describeRecord,
  formatCellDisplay,
  getContextualFilterDefs,
  PRIMARY_TABLE_KEYS,
  searchAcrossAllTables,
  SECONDARY_TABLE_KEYS,
} = await import('../src/lib/summaryUtils.js')
const { createSampleById } = await import('../src/mocks/sampleDataset.js')
const { TABLE_KEYS, TABLE_SCHEMAS } = await import('../src/lib/schema.js')
const { useAuth } = await import('../src/stores/auth.js')
const { useDatasetStore } = await import('../src/stores/dataset.js')
const { useScheduleStore } = await import('../src/stores/schedule.js')

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj
  Object.freeze(obj)
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key])
  }
  return obj
}

function wrapSampleTables(sampleRaw) {
  const wrapped = {}
  for (const schema of TABLE_SCHEMAS) {
    const rows = Array.isArray(sampleRaw[schema.key]) ? sampleRaw[schema.key] : []
    wrapped[schema.key] = {
      loaded: true,
      sourceName: `sample.${schema.key}.csv`,
      sheet: schema.key,
      columns: [...schema.columns],
      rows: rows.map((r) => {
        const clean = {}
        for (const col of schema.columns) {
          clean[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
        }
        return clean
      }),
      updatedAt: '2026-12-25T07:32:00.000Z',
    }
  }
  return wrapped
}

test('Static audit: SummaryView.vue and RecordDetailsDrawer.vue contain zero editing or mutation controls', () => {
  const summarySource = readFileSync(resolve(frontendRoot, 'src/views/SummaryView.vue'), 'utf8')
  const drawerSource = readFileSync(resolve(frontendRoot, 'src/components/RecordDetailsDrawer.vue'), 'utf8')

  const forbiddenInSummary = [
    'RecordEditDrawer',
    'NewSemesterModal',
    'ActionModal',
    'updateCell',
    'addRow',
    'deleteRow',
    'undoLastChange',
    'saveCurrentSnapshot',
    'loadSavedSnapshot',
    'deleteSavedSnapshot',
    'renameSavedDataset',
    'toggleArchiveSavedDataset',
    'duplicateSavedDataset',
    'createSemesterFromDataset',
    'restoreVersionSnapshot',
    'restoreInputBackupFile',
    'loadSampleById',
    'syncActiveToServer',
    'clearActiveSchedule',
    'downloadCsvFile',
    'triggerDownloadBlob',
    "method: 'POST'",
    "method: 'PUT'",
    "method: 'PATCH'",
    "method: 'DELETE'",
    'type="search"',
    'window.alert',
    'window.confirm',
    'window.prompt',
  ]

  for (const token of forbiddenInSummary) {
    assert.equal(
      summarySource.includes(token),
      false,
      `SummaryView.vue must not contain forbidden mutation/editing token: ${token}`,
    )
  }

  const forbiddenInDrawer = ['<input', '<select', '<textarea', 'updateCell', 'deleteRow', 'addRow', 'emit(\'save\'']
  for (const token of forbiddenInDrawer) {
    assert.equal(
      drawerSource.includes(token),
      false,
      `RecordDetailsDrawer.vue must be strictly read-only and not contain: ${token}`,
    )
  }
})

test('Read-only utilities work across all 9 tables on deeply frozen data without any mutation', () => {
  const frozenTables = deepFreeze(wrapSampleTables(createSampleById('small')))
  const allTableKeys = [...PRIMARY_TABLE_KEYS, ...SECONDARY_TABLE_KEYS]
  assert.equal(allTableKeys.length, 9)
  assert.deepEqual([...allTableKeys].sort(), [...TABLE_KEYS].sort())

  const counts = computeDatasetSummaryCounts(frozenTables)
  assert.equal(counts.loadedTables, 9)
  assert.ok(counts.students > 0)
  assert.ok(counts.teachers > 0)
  assert.ok(counts.rooms > 0)
  assert.ok(counts.subjects > 0)
  assert.ok(counts.groups > 0)
  assert.ok(counts.sections > 0)
  assert.ok(counts.totalWeeklyPeriods > 0)

  const lookups = buildLookupMaps(frozenTables)

  // Verify contextual filters, cell display, describeRecord, and related details for all 9 tables
  for (const key of allTableKeys) {
    const rows = frozenTables[key].rows
    const filterDefs = getContextualFilterDefs(key, frozenTables, lookups)
    assert.ok(Array.isArray(filterDefs))

    if (rows.length > 0) {
      const firstRow = rows[0]
      const desc = describeRecord(key, firstRow, lookups)
      assert.ok(desc.primary.length > 0)

      for (const col of frozenTables[key].columns) {
        const formatted = formatCellDisplay(key, col, firstRow, lookups)
        assert.equal(typeof formatted, 'string')
      }

      // Details with NO schedule (e.g. historical dataset without matching schedule)
      const detailsWithoutSchedule = computeReadOnlyRecordDetails(key, firstRow, frozenTables, null, lookups)
      assert.ok(detailsWithoutSchedule)
      assert.ok(detailsWithoutSchedule.generalFields.length > 0)
      for (const list of detailsWithoutSchedule.relatedLists) {
        if (list.title.includes('ตาราง') || list.title.includes('Scheduled')) {
          assert.equal(list.items.length, 0)
        }
      }
    }
  }

  // Global cross-table search across frozen tables
  const firstTeacher = frozenTables.teachers.rows[0]
  const searchRes = searchAcrossAllTables(frozenTables, firstTeacher.teacher_id, 5, lookups)
  assert.ok(searchRes.totalMatches >= 1)
  assert.ok(searchRes.groups.some((g) => g.tableKey === 'teachers'))
})

test('Historical dataset viewing is completely isolated from active workspace, validation, and schedule', async () => {
  localStorage.clear()
  sessionStorage.clear()
  setActivePinia(createPinia())

  const auth = useAuth()
  auth.user = { id: 'test-user-1', email: 'teacher@college.ac.th', displayName: 'Teacher A' }
  auth.backendOnline = false

  const dataset = useDatasetStore()
  const schedule = useScheduleStore()
  dataset.hydrateForAccount(true)
  schedule.hydrateForAccount(true)

  // 1. Create and save a historical semester dataset first
  await dataset.loadSampleById('small')
  dataset.setWorkspaceLabel('ภาคเรียนที่ 2 ปีการศึกษา 2568')
  const histSnap = await dataset.saveCurrentSnapshot('ภาคเรียนที่ 2/2568 (ย้อนหลัง)')
  assert.ok(histSnap?.id)
  const histStudentCount = dataset.tables.students.rows.length

  // 2. Replace active workspace with a DIFFERENT active dataset + validation + active schedule
  await dataset.loadSampleById('medium')
  dataset.setWorkspaceLabel('ภาคเรียนที่ 1 ปีการศึกษา 2569')
  dataset.datasetName = 'ภาคเรียนที่ 1/2569 (ชุดปัจจุบัน)'
  dataset.setValidationResult({ errors: [], warnings: [{ id: 'w1' }], suggestions: [] })

  const sentinelSchedule = {
    id: 'sched-active-1',
    datasetId: dataset.datasetId,
    datasetVersion: dataset.datasetVersion,
    entries: [{ section_id: 'S001', meeting_no: 1, day: 'จันทร์', start_period: 1, length: 2, room_id: 'R101' }],
    audit: { valid: true, totalHardViolations: 0 },
  }
  schedule.activeSchedule = sentinelSchedule
  schedule.jobStatus = 'succeeded'

  const activeBefore = {
    datasetId: dataset.datasetId,
    datasetName: dataset.datasetName,
    datasetVersion: dataset.datasetVersion,
    workspaceLabel: dataset.workspaceLabel,
    activeSavedId: dataset.activeSavedId,
    validationStatus: dataset.validationState.status,
    validationWarnings: dataset.validationState.warnings.length,
    studentCount: dataset.tables.students.rows.length,
    firstStudentId: dataset.tables.students.rows[0]?.student_id,
    scheduleId: schedule.activeSchedule?.id,
    scheduleEntries: schedule.activeSchedule?.entries?.length,
    historyLength: dataset.activityHistory.length,
  }

  assert.notEqual(activeBefore.studentCount, histStudentCount)

  // 3. View historical dataset in isolated read-only mode
  const viewedHistorical = await dataset.fetchDatasetForReadOnlyView(histSnap.id)
  assert.equal(viewedHistorical.id, histSnap.id)
  assert.equal(viewedHistorical.isActiveWorkspace, false)
  assert.equal(viewedHistorical.tables.students.rows.length, histStudentCount)

  // Mutating the returned detached object must NEVER bleed into active OR saved store!
  viewedHistorical.tables.students.rows.pop()

  // 4. Confirm active workspace, validation, schedule, and saved snapshot are 100% untouched!
  assert.equal(dataset.datasetId, activeBefore.datasetId)
  assert.equal(dataset.datasetName, activeBefore.datasetName)
  assert.equal(dataset.datasetVersion, activeBefore.datasetVersion)
  assert.equal(dataset.workspaceLabel, activeBefore.workspaceLabel)
  assert.equal(dataset.activeSavedId, activeBefore.activeSavedId)
  assert.equal(dataset.validationState.status, activeBefore.validationStatus)
  assert.equal(dataset.validationState.warnings.length, activeBefore.validationWarnings)
  assert.equal(dataset.tables.students.rows.length, activeBefore.studentCount)
  assert.equal(dataset.tables.students.rows[0]?.student_id, activeBefore.firstStudentId)
  assert.equal(schedule.activeSchedule?.id, activeBefore.scheduleId)
  assert.equal(schedule.activeSchedule?.entries?.length, activeBefore.scheduleEntries)
  assert.equal(dataset.activityHistory.length, activeBefore.historyLength)

  // Re-fetching historical snapshot proves saved snapshot itself was never mutated
  const viewedHistoricalAgain = await dataset.fetchDatasetForReadOnlyView(histSnap.id)
  assert.equal(viewedHistoricalAgain.tables.students.rows.length, histStudentCount)

  // 5. Return to viewing active workspace cleanly
  const viewedActive = await dataset.fetchDatasetForReadOnlyView('__active__')
  assert.equal(viewedActive.isActiveWorkspace, true)
  assert.equal(viewedActive.tables.students.rows.length, activeBefore.studentCount)

  // 6. Failed retrieval throws cleanly and preserves active state
  await assert.rejects(() => dataset.fetchDatasetForReadOnlyView('missing-dataset-id'), /DATASET_NOT_FOUND/)
  assert.equal(dataset.tables.students.rows.length, activeBefore.studentCount)
  assert.equal(schedule.activeSchedule?.id, activeBefore.scheduleId)
})

test('Backend historical dataset retrieval issues strictly GET request and never mutates active state', async () => {
  localStorage.clear()
  sessionStorage.clear()
  setActivePinia(createPinia())

  const auth = useAuth()
  auth.user = { id: 'cloud-user-1', email: 'admin@college.ac.th', displayName: 'Admin' }
  auth.backendOnline = true
  auth.authStatus = 'authenticated'

  const dataset = useDatasetStore()
  dataset.hydrateForAccount(true)
  await dataset.loadSampleById('small')
  const activeDatasetIdBefore = dataset.datasetId

  // Register a cloud dataset entry in savedDatasets
  dataset.savedDatasets = [
    {
      id: 'cloud-ds-2568',
      backendId: 'cloud-ds-2568',
      name: 'ภาคเรียนที่ 2/2568 (Cloud)',
      semester: 'ภาคเรียนที่ 2 ปีการศึกษา 2568',
      version: 3,
      updatedAtIso: '2026-05-01T10:00:00.000Z',
    },
  ]

  const fetchCalls = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: String(init.method || 'GET').toUpperCase() })
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        dataset: {
          id: 'cloud-ds-2568',
          name: 'ภาคเรียนที่ 2/2568 (Cloud)',
          semester: 'ภาคเรียนที่ 2 ปีการศึกษา 2568',
          version: 3,
          updatedAt: '2026-05-01T10:00:00.000Z',
          tables: {
            students: [{ student_id: '67001', student_name: 'สมชาย ย้อนหลัง', group_id: 'G1' }],
            teachers: [{ teacher_id: 'T01', teacher_name: 'ครูสมศรี', department: 'คอมพิวเตอร์', max_periods_per_day: '6', max_periods_per_week: '20' }],
            groups: [{ group_id: 'G1', group_name: 'ปวส.1/1', department: 'คอมพิวเตอร์', level: 'ปวส.1', size: '30' }],
            rooms: [],
            subjects: [],
            sections: [],
            extra_enrollments: [],
            teacher_unavailability: [],
            timeslots: [],
          },
        },
      }),
    }
  }

  try {
    const viewed = await dataset.fetchDatasetForReadOnlyView('cloud-ds-2568')
    assert.equal(fetchCalls.length, 1)
    assert.equal(fetchCalls[0].method, 'GET')
    assert.equal(fetchCalls[0].url, '/api/datasets/cloud-ds-2568')
    assert.equal(viewed.tables.students.rows.length, 1)
    assert.equal(viewed.tables.students.rows[0].student_name, 'สมชาย ย้อนหลัง')
    assert.equal(viewed.isActiveWorkspace, false)

    // Active dataset remains completely unchanged
    assert.equal(dataset.datasetId, activeDatasetIdBefore)
    assert.equal(dataset.backendDatasetId, '')
  } finally {
    globalThis.fetch = origFetch
  }
})
