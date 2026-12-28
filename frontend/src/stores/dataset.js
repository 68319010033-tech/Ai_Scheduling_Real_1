import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { apiRequest } from '../lib/api'
import { normalizeTableRows, parseUploadedFile } from '../lib/csv'
import { TABLE_KEYS, TABLE_SCHEMA_MAP, TABLE_SCHEMAS } from '../lib/schema'
import { createSampleById, createSampleDataset, SAMPLE_CATALOG } from '../mocks/sampleDataset'
import { useAuth } from './auth'

const MAX_SAVED_DATASETS = 20
const MAX_BACKUP_BYTES = 20 * 1024 * 1024 // 20 MB per CLAUDE-frontend.md

function createEmptyTables() {
  const map = {}
  for (const schema of TABLE_SCHEMAS) {
    map[schema.key] = {
      loaded: false,
      sourceName: '',
      sheet: '',
      columns: [...schema.columns],
      rows: [],
      updatedAt: '',
    }
  }
  return map
}

function safeWriteLocal(key, items) {
  const list = items.slice(0, MAX_SAVED_DATASETS)
  while (list.length > 0) {
    try {
      localStorage.setItem(key, JSON.stringify(list))
      return list
    } catch {
      list.pop()
    }
  }
  try {
    localStorage.setItem(key, '[]')
  } catch {
    /* ignore */
  }
  return []
}

function readJsonStorage(storage, key, fallback) {
  try {
    const raw = storage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

export const useDatasetStore = defineStore('dataset', () => {
  const auth = useAuth()

  const workspaceLabel = ref('ภาคเรียนที่ 1 ปีการศึกษา 2569')
  const datasetId = ref('')
  const backendDatasetId = ref('')
  const backendDatasetVersion = ref(0)
  const datasetVersion = ref(1)
  const datasetName = ref('')
  const activeSampleId = ref('')
  const tables = ref(createEmptyTables())
  const pendingSheets = ref([]) // Sheets/files whose table type couldn't be auto-detected
  const cleansingLog = ref([])
  const undoStack = ref([])
  const validationState = ref({
    status: 'unchecked', // 'unchecked' | 'issues' | 'passed'
    errors: [],
    warnings: [],
    suggestions: [],
    lastCheckedAt: '',
  })
  const draftNotice = ref({ ok: true, message: '' })
  const savedDatasets = ref([])
  const activeSavedId = ref('')
  const hydratedAccountKey = ref('')

  // Durable sync & version history state (Phase 1 & 4)
  const syncStatus = ref('idle') // 'idle' | 'saving' | 'saved_cloud' | 'saved_local' | 'unsaved' | 'offline' | 'error'
  const lastSavedAt = ref('')
  const syncError = ref('')
  const isArchived = ref(false)
  const activityHistory = ref([]) // [{ id, timestamp, action, table, summaryTh, summaryEn, previousValue, newValue, version, actor }]
  const versionSnapshots = ref([]) // Local + Cloud revision metadata
  const scheduleImpact = ref(null) // { affectsSchedule, affectedSections, summaryTh, summaryEn, detectedAt }

  let autoSyncTimer = null
  let syncSeq = 0

  function accountScope() {
    return auth.user?.id || 'guest'
  }

  function sessionKey() {
    return `vais-dataset-active-${accountScope()}`
  }

  function savedKey() {
    return `vais-dataset-saved-${accountScope()}`
  }

  function lastIdKey() {
    return `vais-dataset-last-id-${accountScope()}`
  }

  function recordHistory({
    action = 'edit',
    table = '',
    summaryTh = '',
    summaryEn = '',
    previousValue = '',
    newValue = '',
    actor = 'user',
  }) {
    activityHistory.value.unshift({
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      action,
      table,
      summaryTh: summaryTh || summaryEn,
      summaryEn: summaryEn || summaryTh,
      previousValue: String(previousValue ?? ''),
      newValue: String(newValue ?? ''),
      version: backendDatasetVersion.value || datasetVersion.value || 1,
      actor: actor === 'user' ? (auth.user?.email || auth.user?.name || 'user') : actor,
    })
    if (activityHistory.value.length > 100) {
      activityHistory.value.length = 100
    }
  }

  function pushLocalRevisionSnapshot(note = '') {
    if (!hasAnyData.value) return
    const counts = {}
    for (const k of TABLE_KEYS) counts[k] = tables.value[k]?.rows?.length || 0
    versionSnapshots.value.unshift({
      id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      version: backendDatasetVersion.value || datasetVersion.value || 1,
      savedAt: new Date().toISOString(),
      note: note || `v${backendDatasetVersion.value || datasetVersion.value || 1}`,
      source: backendDatasetId.value ? 'cloud' : 'local',
      counts,
      tables: JSON.parse(JSON.stringify(tables.value)),
    })
    if (versionSnapshots.value.length > 8) {
      versionSnapshots.value.length = 8
    }
  }

  function persistLastDatasetRef(id) {
    try {
      if (id) localStorage.setItem(lastIdKey(), String(id))
      else localStorage.removeItem(lastIdKey())
    } catch {
      /* storage unavailable */
    }
  }

  function readLastDatasetRef() {
    try {
      return localStorage.getItem(lastIdKey()) || ''
    } catch {
      return ''
    }
  }

  function scheduleAutoSync(historyNote = '', historyAction = 'dataset_updated') {
    if (!hasAnyData.value) return
    if (autoSyncTimer) clearTimeout(autoSyncTimer)

    // If linked to an authenticated cloud dataset, debounce PUT sync
    if (auth.backendOnline && auth.user && auth.authStatus === 'authenticated' && backendDatasetId.value && backendDatasetVersion.value > 0) {
      syncStatus.value = 'unsaved'
      autoSyncTimer = setTimeout(() => {
        autoSyncTimer = null
        syncActiveToServer({ historyNote, historyAction })
      }, 900)
      return
    }

    // If linked to a local saved snapshot, update it quietly so changes persist across browser close!
    if (activeSavedId.value) {
      const localIdx = savedDatasets.value.findIndex((s) => !s.backendId && s.id === activeSavedId.value)
      if (localIdx >= 0) {
        const existing = savedDatasets.value[localIdx]
        const updatedSnap = {
          ...existing,
          name: datasetName.value || existing.name,
          workspaceLabel: workspaceLabel.value,
          datasetVersion: datasetVersion.value,
          meta: `${loadedCount.value}/9 ตาราง • ${summaryCounts.value.sections} ตอนเรียน`,
          savedAt: new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }),
          updatedAtIso: new Date().toISOString(),
          tables: JSON.parse(JSON.stringify(tables.value)),
          cleansingLog: JSON.parse(JSON.stringify(cleansingLog.value)),
          activityHistory: JSON.parse(JSON.stringify(activityHistory.value.slice(0, 50))),
        }
        const localOnly = savedDatasets.value.filter((s) => !s.backendId && s.id !== existing.id)
        const persisted = safeWriteLocal(savedKey(), [updatedSnap, ...localOnly])
        const apiItems = savedDatasets.value.filter((s) => s.backendId)
        savedDatasets.value = [...apiItems, ...persisted]
        syncStatus.value = 'saved_local'
        lastSavedAt.value = new Date().toISOString()
        persistLastDatasetRef(updatedSnap.id)
        return
      }
    }

    syncStatus.value = auth.backendOnline ? 'unsaved' : 'offline'
  }

  async function syncActiveToServer({ historyNote = '', historyAction = 'dataset_updated' } = {}) {
    if (!hasAnyData.value) return null
    if (!auth.backendOnline || !auth.user || auth.authStatus !== 'authenticated') {
      syncStatus.value = 'offline'
      return null
    }
    const reqSeq = ++syncSeq
    syncStatus.value = 'saving'
    syncError.value = ''

    const plainTables = buildPlainTablesPayload()
    const displayName = (datasetName.value || workspaceLabel.value || 'Uploaded Dataset').trim()

    try {
      if (backendDatasetId.value && backendDatasetVersion.value > 0) {
        const putRes = await apiRequest(`/datasets/${backendDatasetId.value}`, {
          method: 'PUT',
          body: {
            expectedVersion: backendDatasetVersion.value,
            name: displayName,
            semester: workspaceLabel.value,
            archived: isArchived.value,
            allowDraft: true,
            autoClean: false,
            tables: plainTables,
            historyNote,
            historyAction,
          },
          timeoutMs: 15000,
        })
        if (reqSeq !== syncSeq) return null // Ignore stale response
        if (putRes?.dataset?.id) {
          backendDatasetId.value = putRes.dataset.id
          backendDatasetVersion.value = Number(putRes.dataset.version || backendDatasetVersion.value + 1)
          datasetVersion.value = backendDatasetVersion.value
          activeSavedId.value = putRes.dataset.id
          syncStatus.value = 'saved_cloud'
          lastSavedAt.value = putRes.dataset.updatedAt || new Date().toISOString()
          if (Array.isArray(putRes.revisions)) {
            const localRevs = versionSnapshots.value.filter((r) => r.source === 'local')
            const cloudRevs = putRes.revisions.map((r) => ({ ...r, id: `cloud-v${r.version}`, source: 'cloud' }))
            versionSnapshots.value = [...cloudRevs, ...localRevs].slice(0, 10)
          }
          persistLastDatasetRef(putRes.dataset.id)
          persistActive()
          refreshBackendDatasets().catch(() => {})
          return putRes.dataset
        }
      } else {
        const postRes = await apiRequest('/datasets/upload', {
          method: 'POST',
          body: {
            mode: 'commit',
            allowDraft: true,
            autoClean: false,
            name: displayName,
            semester: workspaceLabel.value,
            tables: plainTables,
            historyNote: historyNote || `Saved "${displayName}"`,
          },
          timeoutMs: 15000,
        })
        if (reqSeq !== syncSeq) return null
        if (postRes?.dataset?.id) {
          backendDatasetId.value = postRes.dataset.id
          backendDatasetVersion.value = Number(postRes.dataset.version || 1)
          datasetId.value = postRes.dataset.id
          datasetVersion.value = backendDatasetVersion.value
          activeSavedId.value = postRes.dataset.id
          syncStatus.value = 'saved_cloud'
          lastSavedAt.value = postRes.dataset.updatedAt || new Date().toISOString()
          persistLastDatasetRef(postRes.dataset.id)
          persistActive()
          refreshBackendDatasets().catch(() => {})
          return postRes.dataset
        }
      }
      throw new Error('Server did not confirm save')
    } catch (err) {
      if (reqSeq !== syncSeq) return null
      syncStatus.value = 'error'
      syncError.value =
        err?.status === 409
          ? 'พบเวอร์ชันใหม่กว่าบนเซิร์ฟเวอร์ กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง'
          : 'ไม่สามารถบันทึกไปยังเซิร์ฟเวอร์ได้ กรุณาลองอีกครั้ง'
      return null
    }
  }

  function hydrateForAccount(force = false) {
    const scope = accountScope()
    if (hydratedAccountKey.value === scope && !force) return
    hydratedAccountKey.value = scope

    const saved = readJsonStorage(localStorage, savedKey(), [])
    savedDatasets.value = Array.isArray(saved) ? saved : []

    const active = readJsonStorage(sessionStorage, sessionKey(), null)
    if (active && active.tables) {
      workspaceLabel.value = active.workspaceLabel || 'ภาคเรียนที่ 1 ปีการศึกษา 2569'
      datasetId.value = active.datasetId || ''
      backendDatasetId.value = active.backendDatasetId || ''
      backendDatasetVersion.value = Number(active.backendDatasetVersion || 0)
      datasetVersion.value = Number(active.datasetVersion || 1)
      datasetName.value = active.datasetName || ''
      activeSampleId.value = active.activeSampleId || ''
      activeSavedId.value = active.activeSavedId || ''
      cleansingLog.value = Array.isArray(active.cleansingLog) ? active.cleansingLog : []
      activityHistory.value = Array.isArray(active.activityHistory) ? active.activityHistory : []
      lastSavedAt.value = active.lastSavedAt || ''
      syncStatus.value = active.syncStatus || (active.backendDatasetId ? 'saved_cloud' : active.activeSavedId ? 'saved_local' : 'idle')
      isArchived.value = Boolean(active.isArchived)
      validationState.value = active.validationState || {
        status: 'unchecked',
        errors: [],
        warnings: [],
        suggestions: [],
        lastCheckedAt: '',
      }
      const nextTables = createEmptyTables()
      for (const key of TABLE_KEYS) {
        if (active.tables[key]) {
          nextTables[key] = {
            ...nextTables[key],
            ...active.tables[key],
            rows: Array.isArray(active.tables[key].rows) ? active.tables[key].rows : [],
          }
        }
      }
      tables.value = nextTables
    } else {
      tables.value = createEmptyTables()
      datasetId.value = ''
      backendDatasetId.value = ''
      backendDatasetVersion.value = 0
      datasetVersion.value = 1
      datasetName.value = ''
      activeSampleId.value = ''
      activeSavedId.value = ''
      cleansingLog.value = []
      validationState.value = {
        status: 'unchecked',
        errors: [],
        warnings: [],
        suggestions: [],
        lastCheckedAt: '',
      }
    }
  }

  function persistActive() {
    const payload = {
      workspaceLabel: workspaceLabel.value,
      datasetId: datasetId.value,
      backendDatasetId: backendDatasetId.value,
      backendDatasetVersion: backendDatasetVersion.value,
      datasetVersion: datasetVersion.value,
      datasetName: datasetName.value,
      activeSampleId: activeSampleId.value,
      activeSavedId: activeSavedId.value,
      tables: tables.value,
      cleansingLog: cleansingLog.value,
      activityHistory: activityHistory.value.slice(0, 80),
      lastSavedAt: lastSavedAt.value,
      syncStatus: syncStatus.value,
      isArchived: isArchived.value,
      validationState: validationState.value,
    }
    try {
      sessionStorage.setItem(sessionKey(), JSON.stringify(payload))
      draftNotice.value = { ok: true, message: '' }
    } catch {
      draftNotice.value = {
        ok: false,
        message: 'ชุดข้อมูลมีขนาดใหญ่เกินพื้นที่ sessionStorage ของเบราว์เซอร์ (ข้อมูลยังอยู่ในหน่วยความจำ กรุณาส่งออก JSON Backup เก็บไว้)',
      }
    }
  }

  const loadedCount = computed(() => TABLE_KEYS.filter((k) => tables.value[k]?.loaded).length)
  const missingTables = computed(() => TABLE_SCHEMAS.filter((s) => !tables.value[s.key]?.loaded))
  const allTablesLoaded = computed(() => loadedCount.value === TABLE_KEYS.length)
  const hasAnyData = computed(() => loadedCount.value > 0)

  const isCoreInputReady = computed(
    () =>
      allTablesLoaded.value &&
      tables.value.timeslots.rows.length > 0 &&
      tables.value.teachers.rows.length > 0 &&
      tables.value.rooms.rows.length > 0 &&
      tables.value.subjects.rows.length > 0 &&
      tables.value.groups.rows.length > 0 &&
      tables.value.sections.rows.length > 0,
  )

  const summaryCounts = computed(() => {
    const sections = tables.value.sections?.rows || []
    const totalWeeklyPeriods = sections.reduce((sum, r) => sum + (Number(r.periods_per_week) || 0), 0)
    return {
      loadedTables: loadedCount.value,
      totalTables: TABLE_KEYS.length,
      timeslots: tables.value.timeslots?.rows?.length || 0,
      teachers: tables.value.teachers?.rows?.length || 0,
      unavailability: tables.value.teacher_unavailability?.rows?.length || 0,
      rooms: tables.value.rooms?.rows?.length || 0,
      subjects: tables.value.subjects?.rows?.length || 0,
      groups: tables.value.groups?.rows?.length || 0,
      sections: sections.length,
      students: tables.value.students?.rows?.length || 0,
      extraEnrollments: tables.value.extra_enrollments?.rows?.length || 0,
      totalWeeklyPeriods,
    }
  })

  function markUnchecked() {
    validationState.value = {
      ...validationState.value,
      status: 'unchecked',
    }
    datasetVersion.value += 1
  }

  function setTableData(tableKey, { sourceName = '', sheet = '', headers = [], rows = [] }) {
    if (!tables.value[tableKey]) return
    const { columns, rows: normalizedRows } = normalizeTableRows(tableKey, headers, rows)
    tables.value[tableKey] = {
      loaded: true,
      sourceName,
      sheet,
      columns,
      rows: normalizedRows,
      updatedAt: new Date().toISOString(),
    }
    if (!datasetId.value) {
      datasetId.value = `ds-${Date.now()}`
    }
    markUnchecked()
    persistActive()
  }

  function removeTable(tableKey) {
    const schema = TABLE_SCHEMAS.find((t) => t.key === tableKey)
    if (!schema) return
    tables.value[tableKey] = {
      loaded: false,
      sourceName: '',
      sheet: '',
      columns: [...schema.columns],
      rows: [],
      updatedAt: '',
    }
    markUnchecked()
    persistActive()
  }

  /**
   * Instant multi-file ingestion for .xlsx (single 9-sheet workbook), .zip, or multiple .csv files.
   * Returns both aggregate arrays (imported, unresolved, skipped, failed) and per-file fileResults.
   */
  async function ingestFiles(fileList) {
    hydrateForAccount()
    const imported = []
    const unresolved = []
    const skipped = []
    const failed = []
    const fileResults = []

    for (const file of Array.from(fileList || [])) {
      const fileImported = []
      const fileUnresolved = []
      const fileId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

      try {
        const entries = await parseUploadedFile(file)
        for (const entry of entries) {
          if (entry.isReadme) {
            skipped.push({ sourceName: entry.sourceName, sheet: entry.sheet, reason: 'README' })
            continue
          }
          if (entry.suggestedType && tables.value[entry.suggestedType]) {
            setTableData(entry.suggestedType, {
              sourceName: entry.sourceName,
              sheet: entry.sheet,
              headers: entry.headers,
              rows: entry.rows,
            })
            const imp = {
              tableKey: entry.suggestedType,
              sourceName: entry.sourceName,
              sheet: entry.sheet,
              rowCount: entry.rows.length,
            }
            imported.push(imp)
            fileImported.push(imp)
          } else {
            const pendingItem = {
              id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              sourceName: entry.sourceName,
              sheet: entry.sheet,
              headers: entry.headers,
              rows: entry.rows,
              assignedType: '',
            }
            unresolved.push(pendingItem)
            fileUnresolved.push(pendingItem)
            pendingSheets.value.push(pendingItem)
          }
        }

        if (fileImported.length > 0 && fileUnresolved.length === 0) {
          fileResults.push({
            id: fileId,
            fileName: file.name,
            status: 'success',
            importedTables: fileImported,
            unresolvedItems: [],
            errorCode: '',
            errorMeta: {},
          })
        } else if (fileImported.length > 0 && fileUnresolved.length > 0) {
          fileResults.push({
            id: fileId,
            fileName: file.name,
            status: 'partial',
            importedTables: fileImported,
            unresolvedItems: fileUnresolved,
            errorCode: 'UNRECOGNIZED_TABLE',
            errorMeta: {},
          })
        } else if (fileUnresolved.length > 0) {
          fileResults.push({
            id: fileId,
            fileName: file.name,
            status: 'unresolved',
            importedTables: [],
            unresolvedItems: fileUnresolved,
            errorCode: 'UNRECOGNIZED_TABLE',
            errorMeta: {},
          })
        } else {
          const emptyErr = {
            sourceName: file.name,
            code: 'EMPTY_FILE',
            meta: {},
            message: 'Empty file',
          }
          failed.push(emptyErr)
          fileResults.push({
            id: fileId,
            fileName: file.name,
            status: 'error',
            importedTables: [],
            unresolvedItems: [],
            errorCode: 'EMPTY_FILE',
            errorMeta: {},
          })
        }
      } catch (err) {
        const code = err?.code || 'CORRUPTED_FILE'
        const meta = err?.meta || {}
        failed.push({
          sourceName: file.name,
          code,
          meta,
          message: err?.message || 'Unable to read file',
        })
        fileResults.push({
          id: fileId,
          fileName: file.name,
          status: 'error',
          importedTables: [],
          unresolvedItems: [],
          errorCode: code,
          errorMeta: meta,
        })
      }
    }

    return { imported, unresolved, skipped, failed, fileResults }
  }

  function assignPendingSheet(pendingId, tableKey) {
    const idx = pendingSheets.value.findIndex((p) => p.id === pendingId)
    if (idx === -1 || !tables.value[tableKey]) return false
    const item = pendingSheets.value[idx]
    setTableData(tableKey, {
      sourceName: item.sourceName,
      sheet: item.sheet,
      headers: item.headers,
      rows: item.rows,
    })
    pendingSheets.value.splice(idx, 1)
    return true
  }

  function dismissPendingSheet(pendingId) {
    pendingSheets.value = pendingSheets.value.filter((p) => p.id !== pendingId)
  }

  function loadSampleDataset() {
    return loadSampleById('small')
  }

  async function loadSampleById(sampleId = 'small') {
    hydrateForAccount()
    const meta = SAMPLE_CATALOG.find((s) => s.id === sampleId) || SAMPLE_CATALOG[0]
    let sampleTables = null
    let sourceLabel = `sample_${sampleId}.xlsx`

    // Try Backend GET /api/datasets/samples/:sampleId?autoClean=false&includeTables=true first when online
    if (auth.backendOnline) {
      try {
        const res = await apiRequest(`/datasets/samples/${sampleId}?autoClean=false&includeTables=true`, { timeoutMs: 8000 })
        const apiTables = res?.tables || res?.dataset?.tables || res?.data?.tables
        if (apiTables && typeof apiTables === 'object') {
          sampleTables = apiTables
          sourceLabel = res?.sample?.filename || `api_sample_${sampleId}.xlsx`
        }
      } catch {
        /* fallback smoothly to built-in local sample generator */
      }
    }

    if (!sampleTables) {
      sampleTables = createSampleById(sampleId)
    }

    const now = new Date().toISOString()
    for (const schema of TABLE_SCHEMAS) {
      const rawRows = Array.isArray(sampleTables[schema.key])
        ? sampleTables[schema.key]
        : Array.isArray(sampleTables[schema.key]?.rows)
          ? sampleTables[schema.key].rows
          : []
      tables.value[schema.key] = {
        loaded: true,
        sourceName: sourceLabel,
        sheet: schema.key,
        columns: [...schema.columns],
        rows: rawRows.map((r) => {
          const obj = {}
          for (const col of schema.columns) {
            obj[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
          }
          return obj
        }),
        updatedAt: now,
      }
    }
    datasetId.value = `ds-sample-${sampleId}-${Date.now()}`
    backendDatasetId.value = ''
    backendDatasetVersion.value = 0
    activeSampleId.value = sampleId
    datasetName.value = `ชุดตัวอย่าง ${meta.labelTh}`
    activeSavedId.value = ''
    cleansingLog.value = []
    undoStack.value = []
    pendingSheets.value = []
    markUnchecked()
    persistActive()
    return { sampleId, source: sourceLabel }
  }

  /**
   * Build plain { timeslots: [...], ... } object for Backend /api/datasets/* endpoints.
   */
  function buildPlainTablesPayload(extraTeacherUnavailability = []) {
    const plain = {}
    for (const key of TABLE_KEYS) {
      plain[key] = (tables.value[key]?.rows || []).map((r) => ({ ...r }))
    }
    if (extraTeacherUnavailability.length > 0) {
      plain.teacher_unavailability = [...plain.teacher_unavailability, ...extraTeacherUnavailability]
    }
    return plain
  }

  /**
   * Commit or update current 9-table dataset on the Backend so /api/jobs and /api/benchmarks/compare
   * execute against the real Python AI solver + independent JS validator.
   */
  async function syncToBackend({ autoClean = false, name = '', extraTeacherUnavailability = [] } = {}) {
    if (!auth.backendOnline) return null
    const plainTables = buildPlainTablesPayload(extraTeacherUnavailability)
    const displayName = (name || datasetName.value || workspaceLabel.value || 'Uploaded Dataset').trim()

    // Try updating existing backend dataset if no extra transient teacher blocks are injected
    if (backendDatasetId.value && backendDatasetVersion.value > 0 && extraTeacherUnavailability.length === 0) {
      try {
        const putRes = await apiRequest(`/datasets/${backendDatasetId.value}`, {
          method: 'PUT',
          body: {
            expectedVersion: backendDatasetVersion.value,
            name: displayName,
            autoClean,
            tables: plainTables,
          },
          timeoutMs: 15000,
        })
        if (putRes?.dataset?.id) {
          backendDatasetId.value = putRes.dataset.id
          backendDatasetVersion.value = Number(putRes.dataset.version || backendDatasetVersion.value + 1)
          persistActive()
          return putRes
        }
      } catch (err) {
        if (err?.status === 422) throw err
        // On 404 or 409 fall through to fresh commit
      }
    }

    const res = await apiRequest('/datasets/upload', {
      method: 'POST',
      body: {
        mode: 'commit',
        autoClean,
        name: displayName,
        tables: plainTables,
      },
      timeoutMs: 15000,
    })

    if (res?.dataset?.id) {
      backendDatasetId.value = res.dataset.id
      backendDatasetVersion.value = Number(res.dataset.version || 1)
      datasetId.value = res.dataset.id
      persistActive()
      refreshBackendDatasets().catch(() => {})
    }
    return res
  }

  /**
   * Run Backend's full Auto-Clean preview (exact + inferred + estimated fixes) and apply to workspace.
   */
  async function runBackendAutoClean() {
    if (!auth.backendOnline) return null
    const res = await apiRequest('/datasets/upload', {
      method: 'POST',
      body: {
        mode: 'preview',
        autoClean: true,
        includeTables: true,
        tables: buildPlainTablesPayload(),
      },
      timeoutMs: 15000,
    })

    if (res?.tables) {
      pushBatchUndoSnapshot('backend-auto-clean')
      const now = new Date().toISOString()
      for (const schema of TABLE_SCHEMAS) {
        const rows = Array.isArray(res.tables[schema.key]) ? res.tables[schema.key] : []
        tables.value[schema.key] = {
          loaded: true,
          sourceName: tables.value[schema.key]?.sourceName || `${schema.key}.csv`,
          sheet: schema.key,
          columns: [...schema.columns],
          rows: rows.map((r) => {
            const obj = {}
            for (const col of schema.columns) {
              obj[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
            }
            return obj
          }),
          updatedAt: now,
        }
      }

      const apiLogs = Array.isArray(res.cleansingLog) ? res.cleansingLog : []
      for (const entry of apiLogs) {
        cleansingLog.value.unshift({
          timestamp: now,
          table: entry.sheet || entry.table || '',
          sourceFile: entry.sheet || 'backend-auto-clean',
          row: entry.row ?? '-',
          column: entry.field || entry.column || '(แถว)',
          previousValue: String(entry.before ?? entry.original ?? ''),
          newValue: String(entry.after ?? entry.fixed ?? ''),
          actor: `backend-${entry.confidence || 'exact'}`,
        })
      }

      backendDatasetId.value = ''
      backendDatasetVersion.value = 0
      markUnchecked()
      persistActive()
    }
    return res
  }

  async function refreshBackendDatasets() {
    if (!auth.backendOnline || !auth.user) return
    try {
      const res = await apiRequest('/datasets', { timeoutMs: 5000 })
      const apiList = Array.isArray(res?.datasets) ? res.datasets : []
      const mappedApi = apiList.map((d) => ({
        id: d.id,
        backendId: d.id,
        name: d.name,
        semester: d.semester || '',
        archived: Boolean(d.archived),
        isDraft: Boolean(d.isDraft),
        version: Number(d.version || 1),
        status: d.status || 'clean',
        counts: d.summary?.counts || null,
        meta: `v${d.version} · ${d.summary?.counts?.sections ?? 0} ตอนเรียน`,
        updatedAtIso: d.updatedAt || '',
        savedAt: d.updatedAt ? new Date(d.updatedAt).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '',
      }))
      const localOnly = savedDatasets.value.filter((s) => !s.backendId)
      savedDatasets.value = [...mappedApi, ...localOnly]
    } catch {
      /* keep local list */
    }
  }

  /**
   * Resume last saved dataset safely on returning visit (only when workspace is currently empty).
   */
  async function resumeLastDatasetIfEmpty() {
    hydrateForAccount()
    await refreshBackendDatasets()
    if (hasAnyData.value) return false
    const preferredId = readLastDatasetRef()
    const target =
      (preferredId ? savedDatasets.value.find((s) => s.id === preferredId && !s.archived) : null) ||
      savedDatasets.value.find((s) => !s.archived) ||
      null
    if (!target) return false
    return await loadSavedSnapshot(target)
  }

  function clearWorkspace() {
    tables.value = createEmptyTables()
    pendingSheets.value = []
    datasetId.value = ''
    datasetVersion.value = 1
    datasetName.value = ''
    activeSavedId.value = ''
    cleansingLog.value = []
    undoStack.value = []
    validationState.value = {
      status: 'unchecked',
      errors: [],
      warnings: [],
      suggestions: [],
      lastCheckedAt: '',
    }
    persistActive()
  }

  function setWorkspaceLabel(label) {
    workspaceLabel.value = String(label || '').trim() || 'ภาคเรียนที่ 1 ปีการศึกษา 2569'
    persistActive()
  }

  async function saveCurrentSnapshot(name) {
    hydrateForAccount()
    const cleanName = String(name || '').trim()
    if (!cleanName || !hasAnyData.value) return null

    if (auth.backendOnline && auth.user && auth.authStatus === 'authenticated') {
      try {
        syncStatus.value = 'saving'
        syncError.value = ''
        const postRes = await apiRequest('/datasets/upload', {
          method: 'POST',
          body: {
            mode: 'commit',
            allowDraft: true,
            autoClean: false,
            name: cleanName,
            semester: workspaceLabel.value,
            tables: buildPlainTablesPayload(),
            historyNote: `Saved "${cleanName}"`,
          },
          timeoutMs: 15000,
        })
        if (postRes?.dataset?.id) {
          backendDatasetId.value = postRes.dataset.id
          backendDatasetVersion.value = Number(postRes.dataset.version || 1)
          datasetId.value = postRes.dataset.id
          datasetVersion.value = backendDatasetVersion.value
          activeSavedId.value = postRes.dataset.id
          datasetName.value = cleanName
          syncStatus.value = 'saved_cloud'
          lastSavedAt.value = postRes.dataset.updatedAt || new Date().toISOString()
          recordHistory({
            action: 'dataset_saved',
            summaryTh: `บันทึกชุดข้อมูล "${cleanName}" ลงคลาวด์ (v${backendDatasetVersion.value})`,
            summaryEn: `Saved "${cleanName}" to cloud (v${backendDatasetVersion.value})`,
          })
          persistLastDatasetRef(postRes.dataset.id)
          persistActive()
          refreshBackendDatasets().catch(() => {})
          return {
            id: postRes.dataset.id,
            backendId: postRes.dataset.id,
            name: cleanName,
            semester: workspaceLabel.value,
            version: backendDatasetVersion.value,
            meta: `v${postRes.dataset.version} · Cloud`,
          }
        }
      } catch {
        syncStatus.value = 'error'
        /* fall back transparently to local save — caller sees !saved.backendId */
      }
    }

    const nowIso = new Date().toISOString()
    const isValidatedSnapshot = Boolean(validationState.value?.status === 'passed' && allTablesLoaded.value)
    const snapshot = {
      id: `snap-${Date.now()}`,
      name: cleanName,
      semester: workspaceLabel.value,
      archived: false,
      validated: isValidatedSnapshot,
      status: isValidatedSnapshot ? 'clean' : 'unchecked',
      version: datasetVersion.value,
      meta: `${loadedCount.value}/9 ตาราง • ${summaryCounts.value.sections} ตอนเรียน`,
      updatedAtIso: nowIso,
      savedAt: new Date(nowIso).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }),
      workspaceLabel: workspaceLabel.value,
      datasetId: datasetId.value || `ds-${Date.now()}`,
      datasetVersion: datasetVersion.value,
      tables: JSON.parse(JSON.stringify(tables.value)),
      cleansingLog: JSON.parse(JSON.stringify(cleansingLog.value)),
      activityHistory: JSON.parse(JSON.stringify(activityHistory.value.slice(0, 50))),
    }
    const localOnly = savedDatasets.value.filter((i) => !i.backendId && i.name !== cleanName)
    const savedLocal = safeWriteLocal(savedKey(), [snapshot, ...localOnly])
    const apiItems = savedDatasets.value.filter((i) => i.backendId)
    savedDatasets.value = [...apiItems, ...savedLocal]
    activeSavedId.value = snapshot.id
    datasetName.value = cleanName
    syncStatus.value = 'saved_local'
    lastSavedAt.value = nowIso
    recordHistory({
      action: 'dataset_saved_local',
      summaryTh: `บันทึกชุดข้อมูล "${cleanName}" ไว้ในเครื่อง`,
      summaryEn: `Saved "${cleanName}" locally`,
    })
    persistLastDatasetRef(snapshot.id)
    persistActive()
    return snapshot
  }

  async function loadSavedSnapshot(item) {
    hydrateForAccount()
    if (item?.backendId && auth.backendOnline) {
      try {
        const res = await apiRequest(`/datasets/${item.backendId}`, { timeoutMs: 8000 })
        const rec = res?.dataset
        if (rec?.tables) {
          const nextTables = createEmptyTables()
          const now = new Date().toISOString()
          for (const schema of TABLE_SCHEMAS) {
            const rows = Array.isArray(rec.tables[schema.key]) ? rec.tables[schema.key] : []
            nextTables[schema.key] = {
              loaded: rows.length > 0 || !rec.isDraft || schema.allowEmpty,
              sourceName: `${rec.name} (${schema.key})`,
              sheet: schema.key,
              columns: [...schema.columns],
              rows: rows.map((r) => {
                const obj = {}
                for (const col of schema.columns) {
                  obj[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
                }
                return obj
              }),
              updatedAt: now,
            }
          }
          tables.value = nextTables
          backendDatasetId.value = rec.id
          backendDatasetVersion.value = Number(rec.version || 1)
          datasetId.value = rec.id
          datasetVersion.value = backendDatasetVersion.value
          datasetName.value = rec.name
          if (rec.semester) workspaceLabel.value = rec.semester
          isArchived.value = Boolean(rec.archived)
          activeSavedId.value = rec.id
          syncStatus.value = 'saved_cloud'
          lastSavedAt.value = rec.updatedAt || now
          syncError.value = ''
          scheduleImpact.value = null
          undoStack.value = []
          pendingSheets.value = []
          if (Array.isArray(rec.history)) {
            activityHistory.value = rec.history.map((h) => ({
              ...h,
              summaryTh: h.summaryTh || h.summary || '',
              summaryEn: h.summaryEn || h.summary || '',
            }))
          }
          if (Array.isArray(rec.revisions)) {
            versionSnapshots.value = rec.revisions.map((r) => ({
              ...r,
              id: `cloud-v${r.version}`,
              source: 'cloud',
            }))
          }
          markUnchecked()
          persistLastDatasetRef(rec.id)
          persistActive()
          return true
        }
      } catch {
        return false
      }
    }

    const found = savedDatasets.value.find((s) => s.id === item.id)
    if (!found || !found.tables) return false
    const nextTables = createEmptyTables()
    for (const key of TABLE_KEYS) {
      if (found.tables[key]) {
        nextTables[key] = JSON.parse(JSON.stringify(found.tables[key]))
      }
    }
    tables.value = nextTables
    workspaceLabel.value = found.semester || found.workspaceLabel || workspaceLabel.value
    datasetId.value = found.datasetId || `ds-${Date.now()}`
    backendDatasetId.value = ''
    backendDatasetVersion.value = 0
    datasetVersion.value = Number(found.version || found.datasetVersion || 1)
    datasetName.value = found.name
    isArchived.value = Boolean(found.archived)
    activeSavedId.value = found.id
    syncStatus.value = 'saved_local'
    lastSavedAt.value = found.updatedAtIso || ''
    syncError.value = ''
    scheduleImpact.value = null
    cleansingLog.value = Array.isArray(found.cleansingLog) ? JSON.parse(JSON.stringify(found.cleansingLog)) : []
    activityHistory.value = Array.isArray(found.activityHistory) ? JSON.parse(JSON.stringify(found.activityHistory)) : []
    undoStack.value = []
    pendingSheets.value = []
    markUnchecked()
    persistLastDatasetRef(found.id)
    persistActive()
    return true
  }

  async function renameSavedDataset(item, newName) {
    const clean = String(newName || '').trim()
    if (!clean || !item) return false
    if (item.backendId && auth.backendOnline) {
      try {
        const res = await apiRequest(`/datasets/${item.backendId}`, {
          method: 'PUT',
          body: {
            expectedVersion: Number(item.version || 1),
            name: clean,
            historyAction: 'dataset_renamed',
            historyNote: `Renamed to "${clean}"`,
          },
        })
        if (res?.dataset?.id) {
          if (backendDatasetId.value === item.backendId) {
            datasetName.value = clean
            backendDatasetVersion.value = Number(res.dataset.version || backendDatasetVersion.value + 1)
            persistActive()
          }
          await refreshBackendDatasets()
          return true
        }
      } catch {
        return false
      }
    }
    const localOnly = savedDatasets.value
      .filter((s) => !s.backendId)
      .map((s) => (s.id === item.id ? { ...s, name: clean, updatedAtIso: new Date().toISOString() } : s))
    const persisted = safeWriteLocal(savedKey(), localOnly)
    savedDatasets.value = [...savedDatasets.value.filter((s) => s.backendId), ...persisted]
    if (activeSavedId.value === item.id) {
      datasetName.value = clean
      persistActive()
    }
    return true
  }

  async function toggleArchiveSavedDataset(item) {
    if (!item) return false
    const nextArchived = !item.archived
    if (item.backendId && auth.backendOnline) {
      try {
        const res = await apiRequest(`/datasets/${item.backendId}`, {
          method: 'PUT',
          body: {
            expectedVersion: Number(item.version || 1),
            archived: nextArchived,
            historyAction: nextArchived ? 'dataset_archived' : 'dataset_unarchived',
            historyNote: nextArchived ? 'Archived dataset' : 'Unarchived dataset',
          },
        })
        if (res?.dataset?.id) {
          if (backendDatasetId.value === item.backendId) {
            isArchived.value = nextArchived
            backendDatasetVersion.value = Number(res.dataset.version || backendDatasetVersion.value + 1)
            persistActive()
          }
          await refreshBackendDatasets()
          return true
        }
      } catch {
        return false
      }
    }
    const localOnly = savedDatasets.value
      .filter((s) => !s.backendId)
      .map((s) => (s.id === item.id ? { ...s, archived: nextArchived } : s))
    const persisted = safeWriteLocal(savedKey(), localOnly)
    savedDatasets.value = [...savedDatasets.value.filter((s) => s.backendId), ...persisted]
    if (activeSavedId.value === item.id) {
      isArchived.value = nextArchived
      persistActive()
    }
    return true
  }

  /**
   * Strictly READ-ONLY retrieval for inspecting the active workspace or any saved/historical dataset.
   * NEVER mutates active tables, activeSavedId, datasetId, datasetVersion, validationState,
   * workspaceLabel, sessionStorage, or localStorage.
   */
  async function fetchDatasetForReadOnlyView(sourceId, { signal } = {}) {
    if (!sourceId || sourceId === '__active__') {
      const clonedTables = createEmptyTables()
      for (const schema of TABLE_SCHEMAS) {
        const src = tables.value[schema.key]
        if (src) {
          clonedTables[schema.key] = {
            loaded: Boolean(src.loaded),
            sourceName: String(src.sourceName || ''),
            sheet: String(src.sheet || schema.key),
            columns: Array.isArray(src.columns) ? [...src.columns] : [...schema.columns],
            rows: Array.isArray(src.rows) ? src.rows.map((r) => ({ ...r })) : [],
            updatedAt: String(src.updatedAt || ''),
          }
        }
      }
      const latestTableUpdate = TABLE_KEYS.reduce((latest, k) => {
        const t = clonedTables[k]?.updatedAt || ''
        return t && t > latest ? t : latest
      }, '')
      return {
        id: '__active__',
        datasetId: backendDatasetId.value || datasetId.value || '__active__',
        name: datasetName.value || workspaceLabel.value || 'ชุดข้อมูลปัจจุบัน',
        semester: workspaceLabel.value || '',
        updatedAt: lastSavedAt.value || latestTableUpdate || '',
        version: backendDatasetVersion.value || datasetVersion.value || 1,
        isActiveWorkspace: true,
        tables: clonedTables,
      }
    }

    const found = savedDatasets.value.find((s) => s.id === sourceId || s.backendId === sourceId)
    if (!found) {
      throw new Error('DATASET_NOT_FOUND')
    }

    if (found.backendId && auth.backendOnline) {
      const res = await apiRequest(`/datasets/${found.backendId}`, {
        method: 'GET',
        timeoutMs: 10000,
        signal,
      })
      const rec = res?.dataset
      if (!rec?.tables) {
        throw new Error('DATASET_EMPTY_RESPONSE')
      }
      const detachedTables = createEmptyTables()
      for (const schema of TABLE_SCHEMAS) {
        const rows = Array.isArray(rec.tables[schema.key]) ? rec.tables[schema.key] : []
        detachedTables[schema.key] = {
          loaded: rows.length > 0 || !rec.isDraft || schema.allowEmpty,
          sourceName: `${rec.name || ''} (${schema.key})`,
          sheet: schema.key,
          columns: [...schema.columns],
          rows: rows.map((r) => {
            const obj = {}
            for (const col of schema.columns) {
              obj[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
            }
            return obj
          }),
          updatedAt: rec.updatedAt || '',
        }
      }
      return {
        id: found.id,
        datasetId: rec.id,
        name: rec.name || found.name,
        semester: rec.semester || found.semester || '',
        updatedAt: rec.updatedAt || found.updatedAtIso || '',
        version: Number(rec.version || found.version || 1),
        isActiveWorkspace: Boolean(
          (backendDatasetId.value && backendDatasetId.value === rec.id) ||
            (activeSavedId.value && activeSavedId.value === found.id),
        ),
        tables: detachedTables,
      }
    }

    if (!found.tables || typeof found.tables !== 'object') {
      throw new Error('DATASET_UNAVAILABLE_OFFLINE')
    }

    const detachedTables = createEmptyTables()
    for (const schema of TABLE_SCHEMAS) {
      const src = found.tables[schema.key]
      if (src) {
        detachedTables[schema.key] = {
          loaded: Boolean(src.loaded),
          sourceName: String(src.sourceName || ''),
          sheet: String(src.sheet || schema.key),
          columns: Array.isArray(src.columns) ? [...src.columns] : [...schema.columns],
          rows: Array.isArray(src.rows) ? src.rows.map((r) => ({ ...r })) : [],
          updatedAt: String(src.updatedAt || ''),
        }
      }
    }

    return {
      id: found.id,
      datasetId: found.datasetId || found.id,
      name: found.name,
      semester: found.semester || found.workspaceLabel || '',
      updatedAt: found.updatedAtIso || '',
      version: Number(found.version || found.datasetVersion || 1),
      isActiveWorkspace: Boolean(activeSavedId.value && activeSavedId.value === found.id),
      tables: detachedTables,
    }
  }

  async function fetchTablesForSource(sourceId) {
    if (sourceId === '__current__') {
      return JSON.parse(JSON.stringify(tables.value))
    }
    const found = savedDatasets.value.find((s) => s.id === sourceId)
    if (!found) return null
    if (found.backendId && auth.backendOnline) {
      const res = await apiRequest(`/datasets/${found.backendId}`, { timeoutMs: 8000 })
      const rec = res?.dataset
      if (!rec?.tables) return null
      const wrapped = createEmptyTables()
      const now = new Date().toISOString()
      for (const schema of TABLE_SCHEMAS) {
        const rows = Array.isArray(rec.tables[schema.key]) ? rec.tables[schema.key] : []
        wrapped[schema.key] = {
          loaded: rows.length > 0,
          sourceName: `${rec.name} (${schema.key})`,
          sheet: schema.key,
          columns: [...schema.columns],
          rows: rows.map((r) => {
            const obj = {}
            for (const col of schema.columns) obj[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
            return obj
          }),
          updatedAt: now,
        }
      }
      return wrapped
    }
    return found.tables ? JSON.parse(JSON.stringify(found.tables)) : null
  }

  /**
   * Create a brand-new independent semester dataset by selectively copying chosen tables.
   * Original semester is NEVER mutated; validation & schedules are NOT copied.
   */
  async function createSemesterFromDataset({ name, semester, sourceId = '__current__', selectedTableKeys = [] }) {
    hydrateForAccount()
    const cleanName = String(name || '').trim()
    const cleanSemester = String(semester || cleanName).trim()
    if (!cleanName) return null

    const sourceTables = await fetchTablesForSource(sourceId)
    if (!sourceTables) return null

    const selectedSet = new Set(selectedTableKeys)
    const nextTables = createEmptyTables()
    const now = new Date().toISOString()

    for (const schema of TABLE_SCHEMAS) {
      if (selectedSet.has(schema.key) && sourceTables[schema.key]) {
        const clonedRows = JSON.parse(JSON.stringify(sourceTables[schema.key].rows || []))
        nextTables[schema.key] = {
          loaded: clonedRows.length > 0 || Boolean(sourceTables[schema.key].loaded),
          sourceName: `คัดลอกจาก ${sourceTables[schema.key].sourceName || schema.key}`,
          sheet: schema.key,
          columns: [...schema.columns],
          rows: clonedRows,
          updatedAt: now,
        }
      }
    }

    // Switch active workspace to the brand-new independent dataset (original untouched!)
    tables.value = nextTables
    workspaceLabel.value = cleanSemester
    datasetName.value = cleanName
    datasetId.value = `ds-sem-${Date.now()}`
    backendDatasetId.value = ''
    backendDatasetVersion.value = 0
    datasetVersion.value = 1
    activeSavedId.value = ''
    isArchived.value = false
    scheduleImpact.value = null
    cleansingLog.value = []
    undoStack.value = []
    pendingSheets.value = []
    activityHistory.value = []
    versionSnapshots.value = []
    markUnchecked()

    recordHistory({
      action: 'semester_created',
      summaryTh: `สร้างภาคเรียนใหม่ "${cleanName}" (คัดลอก ${selectedSet.size} ตาราง)`,
      summaryEn: `Created new semester "${cleanName}" (copied ${selectedSet.size} table(s))`,
    })

    const saved = await saveCurrentSnapshot(cleanName)
    return saved
  }

  async function duplicateSavedDataset(item, newName) {
    if (!item) return null
    const targetName = String(newName || `${item.name} (สำเนา)`).trim()
    return await createSemesterFromDataset({
      name: targetName,
      semester: item.semester || item.workspaceLabel || workspaceLabel.value,
      sourceId: item.id,
      selectedTableKeys: [...TABLE_KEYS],
    })
  }

  async function restoreVersionSnapshot(rev) {
    if (!rev) return false
    // Preserve current version safely before restoring
    pushLocalRevisionSnapshot(`สำรองก่อนกู้คืน v${rev.version}`)

    if (rev.source === 'cloud' && backendDatasetId.value && auth.backendOnline) {
      try {
        const res = await apiRequest(`/datasets/${backendDatasetId.value}/restore`, {
          method: 'POST',
          body: { version: Number(rev.version) },
          timeoutMs: 12000,
        })
        const rec = res?.dataset
        if (rec?.tables) {
          const nextTables = createEmptyTables()
          const now = new Date().toISOString()
          for (const schema of TABLE_SCHEMAS) {
            const rows = Array.isArray(rec.tables[schema.key]) ? rec.tables[schema.key] : []
            nextTables[schema.key] = {
              loaded: rows.length > 0 || !rec.isDraft || schema.allowEmpty,
              sourceName: `${rec.name} (${schema.key})`,
              sheet: schema.key,
              columns: [...schema.columns],
              rows: rows.map((r) => {
                const obj = {}
                for (const col of schema.columns) obj[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
                return obj
              }),
              updatedAt: now,
            }
          }
          tables.value = nextTables
          backendDatasetVersion.value = Number(rec.version || backendDatasetVersion.value + 1)
          datasetVersion.value = backendDatasetVersion.value
          syncStatus.value = 'saved_cloud'
          lastSavedAt.value = rec.updatedAt || now
          if (Array.isArray(rec.history)) {
            activityHistory.value = rec.history.map((h) => ({
              ...h,
              summaryTh: h.summaryTh || h.summary || '',
              summaryEn: h.summaryEn || h.summary || '',
            }))
          }
          if (Array.isArray(rec.revisions)) {
            versionSnapshots.value = rec.revisions.map((r) => ({ ...r, id: `cloud-v${r.version}`, source: 'cloud' }))
          }
          markUnchecked()
          persistActive()
          refreshBackendDatasets().catch(() => {})
          return true
        }
      } catch {
        return false
      }
    }

    if (rev.tables) {
      tables.value = JSON.parse(JSON.stringify(rev.tables))
      datasetVersion.value += 1
      recordHistory({
        action: 'version_restored',
        summaryTh: `กู้คืนข้อมูลจากเวอร์ชัน v${rev.version}`,
        summaryEn: `Restored data from v${rev.version}`,
      })
      markUnchecked()
      persistActive()
      scheduleAutoSync(`Restored v${rev.version}`, 'version_restored')
      return true
    }
    return false
  }

  async function deleteSavedSnapshot(item) {
    hydrateForAccount()
    if (item?.backendId && auth.backendOnline) {
      try {
        await apiRequest(`/datasets/${item.backendId}`, { method: 'DELETE' })
      } catch {
        /* ignore */
      }
      savedDatasets.value = savedDatasets.value.filter((s) => s.id !== item.id)
      if (backendDatasetId.value === item.backendId) {
        backendDatasetId.value = ''
        backendDatasetVersion.value = 0
      }
    } else {
      const localOnly = savedDatasets.value.filter((s) => !s.backendId && s.id !== item.id)
      const persisted = safeWriteLocal(savedKey(), localOnly)
      const apiItems = savedDatasets.value.filter((s) => s.backendId)
      savedDatasets.value = [...apiItems, ...persisted]
    }
    if (activeSavedId.value === item.id) {
      activeSavedId.value = ''
      persistActive()
    }
  }

  /**
   * Build Input JSON Backup (kept separate from generated schedules per CLAUDE-frontend.md).
   */
  function buildInputBackupPayload() {
    return {
      format: 'vais-input-backup',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      workspaceLabel: workspaceLabel.value,
      datasetName: datasetName.value || 'ชุดข้อมูลนำเข้า',
      tables: JSON.parse(JSON.stringify(tables.value)),
      cleansingLog: JSON.parse(JSON.stringify(cleansingLog.value)),
    }
  }

  /**
   * Restore Input JSON Backup safely (<= 20 MB; corrupt files leave existing data intact).
   */
  async function restoreInputBackupFile(file) {
    if (!file) throw new Error('กรุณาเลือกไฟล์สำรองข้อมูล (.json)')
    if (file.size > MAX_BACKUP_BYTES) {
      throw new Error('ไฟล์สำรองข้อมูลมีขนาดเกิน 20 MB')
    }
    const text = await file.text()
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error('ไฟล์ JSON เสียหายหรือไม่ถูกต้อง ข้อมูลเดิมยังคงอยู่ครบถ้วน')
    }

    if (!parsed || parsed.format !== 'vais-input-backup' || typeof parsed.tables !== 'object') {
      throw new Error('โครงสร้างไฟล์ไม่ตรงกับรูปแบบสำรองชุดข้อมูลนำเข้า (vais-input-backup)')
    }

    // Validate all tables before mutating active state
    const candidateTables = createEmptyTables()
    let validTableCount = 0
    for (const schema of TABLE_SCHEMAS) {
      const incoming = parsed.tables[schema.key]
      if (!incoming || typeof incoming !== 'object') continue
      if (incoming.rows !== undefined && !Array.isArray(incoming.rows)) {
        throw new Error(`ตาราง ${schema.key} ในไฟล์สำรองเสียหาย ข้อมูลเดิมยังคงอยู่ครบถ้วน`)
      }
      if (incoming.loaded) {
        validTableCount += 1
        candidateTables[schema.key] = {
          loaded: true,
          sourceName: String(incoming.sourceName || file.name),
          sheet: String(incoming.sheet || schema.key),
          columns: [...schema.columns],
          rows: (incoming.rows || []).map((r) => {
            const cleanRow = {}
            for (const col of schema.columns) {
              cleanRow[col] = r?.[col] === undefined || r?.[col] === null ? '' : String(r[col])
            }
            return cleanRow
          }),
          updatedAt: incoming.updatedAt || new Date().toISOString(),
        }
      }
    }

    if (validTableCount === 0) {
      throw new Error('ไม่พบตารางข้อมูลที่พร้อมใช้งานในไฟล์สำรอง ข้อมูลเดิมยังคงอยู่ครบถ้วน')
    }

    // Commit atomically after validation succeeds
    tables.value = candidateTables
    workspaceLabel.value = String(parsed.workspaceLabel || workspaceLabel.value)
    datasetName.value = String(parsed.datasetName || file.name.replace(/\.json$/i, ''))
    datasetId.value = `ds-restored-${Date.now()}`
    activeSavedId.value = ''
    cleansingLog.value = Array.isArray(parsed.cleansingLog) ? parsed.cleansingLog : []
    undoStack.value = []
    pendingSheets.value = []
    markUnchecked()
    persistActive()
    return { restoredTables: validTableCount }
  }

  function updateCell(tableKey, rowIndex, column, newValue, actor = 'manual') {
    const table = tables.value[tableKey]
    if (!table || !table.rows[rowIndex]) return false
    const oldValue = table.rows[rowIndex][column] ?? ''
    if (String(oldValue) === String(newValue)) return false

    undoStack.value.push({
      type: 'cell',
      tableKey,
      rowIndex,
      column,
      oldValue,
      newValue: String(newValue),
    })
    table.rows[rowIndex][column] = String(newValue)
    cleansingLog.value.unshift({
      timestamp: new Date().toISOString(),
      table: tableKey,
      sourceFile: table.sourceName || tableKey,
      row: rowIndex + 2,
      column,
      previousValue: String(oldValue),
      newValue: String(newValue),
      actor,
    })
    markUnchecked()
    recordHistory({
      action: 'record_edited',
      table: tableKey,
      summaryTh: `แก้ไข ${tableKey} แถว ${rowIndex + 1} (${column})`,
      summaryEn: `Edited ${tableKey} row ${rowIndex + 1} (${column})`,
      previousValue: oldValue,
      newValue,
      actor,
    })
    persistActive()
    scheduleAutoSync(`Edited ${tableKey}.${column}`, 'record_edited')
    return true
  }

  function addRow(tableKey, rowValues = {}, actor = 'manual') {
    const schema = TABLE_SCHEMA_MAP[tableKey]
    const table = tables.value[tableKey]
    if (!table || !schema) return false
    const columns = table.columns?.length ? table.columns : [...schema.columns]
    if (!table.columns?.length) table.columns = [...columns]
    const newRow = {}
    for (const col of columns) {
      newRow[col] = rowValues[col] !== undefined && rowValues[col] !== null ? String(rowValues[col]) : ''
    }
    const rowIndex = table.rows.length
    table.rows.push(newRow)
    if (!table.loaded) {
      table.loaded = true
      table.sourceName = table.sourceName || 'manual-entry'
    }
    undoStack.value.push({
      type: 'addRow',
      tableKey,
      rowIndex,
    })
    cleansingLog.value.unshift({
      timestamp: new Date().toISOString(),
      table: tableKey,
      sourceFile: table.sourceName || tableKey,
      row: rowIndex + 2,
      column: '(เพิ่มแถว)',
      previousValue: '',
      newValue: JSON.stringify(newRow),
      actor,
    })
    markUnchecked()
    recordHistory({
      action: 'record_added',
      table: tableKey,
      summaryTh: `เพิ่มรายการใหม่ในตาราง ${tableKey}`,
      summaryEn: `Added a new record to ${tableKey}`,
      newValue: Object.values(newRow).filter(Boolean).slice(0, 2).join(' · '),
      actor,
    })
    persistActive()
    scheduleAutoSync(`Added row to ${tableKey}`, 'record_added')
    return true
  }

  function deleteRow(tableKey, rowIndex, actor = 'manual') {
    const table = tables.value[tableKey]
    if (!table || !table.rows[rowIndex]) return false
    const removed = { ...table.rows[rowIndex] }
    undoStack.value.push({
      type: 'deleteRow',
      tableKey,
      rowIndex,
      removedRow: removed,
    })
    table.rows.splice(rowIndex, 1)
    cleansingLog.value.unshift({
      timestamp: new Date().toISOString(),
      table: tableKey,
      sourceFile: table.sourceName || tableKey,
      row: rowIndex + 2,
      column: '(ทั้งแถว)',
      previousValue: JSON.stringify(removed),
      newValue: '(ลบแถว)',
      actor,
    })
    markUnchecked()
    recordHistory({
      action: 'record_deleted',
      table: tableKey,
      summaryTh: `ลบรายการแถวที่ ${rowIndex + 1} ในตาราง ${tableKey}`,
      summaryEn: `Deleted row ${rowIndex + 1} in ${tableKey}`,
      previousValue: Object.values(removed).filter(Boolean).slice(0, 2).join(' · '),
      actor,
    })
    persistActive()
    scheduleAutoSync(`Deleted row in ${tableKey}`, 'record_deleted')
    return true
  }

  function pushBatchUndoSnapshot(description = 'batch') {
    undoStack.value.push({
      type: 'snapshot',
      description,
      tables: JSON.parse(JSON.stringify(tables.value)),
      cleansingLogLength: cleansingLog.value.length,
    })
  }

  function undoLastChange() {
    const op = undoStack.value.pop()
    if (!op) return false
    if (op.type === 'cell') {
      const table = tables.value[op.tableKey]
      if (table?.rows[op.rowIndex]) {
        table.rows[op.rowIndex][op.column] = op.oldValue
      }
      cleansingLog.value.shift()
    } else if (op.type === 'addRow') {
      const table = tables.value[op.tableKey]
      if (table?.rows[op.rowIndex]) {
        table.rows.splice(op.rowIndex, 1)
      }
      cleansingLog.value.shift()
    } else if (op.type === 'deleteRow') {
      const table = tables.value[op.tableKey]
      if (table) {
        table.rows.splice(op.rowIndex, 0, op.removedRow)
      }
      cleansingLog.value.shift()
    } else if (op.type === 'snapshot') {
      tables.value = op.tables
      cleansingLog.value = cleansingLog.value.slice(cleansingLog.value.length - op.cleansingLogLength)
    }
    markUnchecked()
    persistActive()
    return true
  }

  function setValidationResult(result) {
    validationState.value = {
      status: result.errors.length === 0 ? 'passed' : 'issues',
      errors: result.errors,
      warnings: result.warnings,
      suggestions: result.suggestions || [],
      lastCheckedAt: new Date().toISOString(),
    }
    persistActive()
  }

  return {
    workspaceLabel,
    datasetId,
    backendDatasetId,
    backendDatasetVersion,
    datasetVersion,
    datasetName,
    activeSampleId,
    tables,
    pendingSheets,
    cleansingLog,
    undoStack,
    validationState,
    draftNotice,
    savedDatasets,
    activeSavedId,
    syncStatus,
    lastSavedAt,
    syncError,
    isArchived,
    activityHistory,
    versionSnapshots,
    scheduleImpact,
    loadedCount,
    missingTables,
    allTablesLoaded,
    hasAnyData,
    isCoreInputReady,
    summaryCounts,
    hydrateForAccount,
    persistActive,
    recordHistory,
    pushLocalRevisionSnapshot,
    syncActiveToServer,
    scheduleAutoSync,
    resumeLastDatasetIfEmpty,
    setTableData,
    removeTable,
    ingestFiles,
    assignPendingSheet,
    dismissPendingSheet,
    loadSampleDataset,
    loadSampleById,
    buildPlainTablesPayload,
    syncToBackend,
    runBackendAutoClean,
    refreshBackendDatasets,
    clearWorkspace,
    setWorkspaceLabel,
    saveCurrentSnapshot,
    loadSavedSnapshot,
    deleteSavedSnapshot,
    renameSavedDataset,
    toggleArchiveSavedDataset,
    duplicateSavedDataset,
    createSemesterFromDataset,
    restoreVersionSnapshot,
    fetchDatasetForReadOnlyView,
    fetchTablesForSource,
    buildInputBackupPayload,
    restoreInputBackupFile,
    updateCell,
    addRow,
    deleteRow,
    pushBatchUndoSnapshot,
    undoLastChange,
    setValidationResult,
  }
})
