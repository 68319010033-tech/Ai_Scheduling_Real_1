import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { apiRequest } from '../lib/api'
import { normalizeTableRows, parseUploadedFile } from '../lib/csv'
import { TABLE_KEYS, TABLE_SCHEMAS } from '../lib/schema'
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
  const datasetVersion = ref(1)
  const datasetName = ref('')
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

  function accountScope() {
    return auth.user?.id || 'guest'
  }

  function sessionKey() {
    return `vais-dataset-active-${accountScope()}`
  }

  function savedKey() {
    return `vais-dataset-saved-${accountScope()}`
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
      datasetVersion.value = Number(active.datasetVersion || 1)
      datasetName.value = active.datasetName || ''
      activeSavedId.value = active.activeSavedId || ''
      cleansingLog.value = Array.isArray(active.cleansingLog) ? active.cleansingLog : []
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
      datasetVersion.value = 1
      datasetName.value = ''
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
      datasetVersion: datasetVersion.value,
      datasetName: datasetName.value,
      activeSavedId: activeSavedId.value,
      tables: tables.value,
      cleansingLog: cleansingLog.value,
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
   * Instant multi-file ingestion for .xlsx (single 9-sheet workbook) or multiple .csv files.
   */
  async function ingestFiles(fileList) {
    hydrateForAccount()
    const imported = []
    const unresolved = []
    const skipped = []
    const failed = []

    for (const file of Array.from(fileList || [])) {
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
            imported.push({
              tableKey: entry.suggestedType,
              sourceName: entry.sourceName,
              sheet: entry.sheet,
              rowCount: entry.rows.length,
            })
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
            pendingSheets.value.push(pendingItem)
          }
        }
      } catch (err) {
        failed.push({
          sourceName: file.name,
          message: err?.message || 'ไม่สามารถอ่านไฟล์ได้',
        })
      }
    }

    return { imported, unresolved, skipped, failed }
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

    // Try Backend GET /api/datasets/samples/:sampleId?autoClean=false first when online
    if (auth.backendOnline) {
      try {
        const res = await apiRequest(`/datasets/samples/${sampleId}?autoClean=false`, { timeoutMs: 6000 })
        const apiTables = res?.tables || res?.dataset?.tables || res?.data?.tables
        if (apiTables && typeof apiTables === 'object') {
          sampleTables = apiTables
          sourceLabel = `api_sample_${sampleId}.xlsx`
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
    datasetName.value = `ชุดตัวอย่าง ${meta.labelTh}`
    activeSavedId.value = ''
    cleansingLog.value = []
    undoStack.value = []
    pendingSheets.value = []
    markUnchecked()
    persistActive()
    return { sampleId, source: sourceLabel }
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

  function saveCurrentSnapshot(name) {
    hydrateForAccount()
    const cleanName = String(name || '').trim()
    if (!cleanName || !hasAnyData.value) return null
    const snapshot = {
      id: `snap-${Date.now()}`,
      name: cleanName,
      meta: `${loadedCount.value}/9 ตาราง • ${summaryCounts.value.sections} ตอนเรียน`,
      savedAt: new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }),
      workspaceLabel: workspaceLabel.value,
      datasetId: datasetId.value || `ds-${Date.now()}`,
      datasetVersion: datasetVersion.value,
      tables: JSON.parse(JSON.stringify(tables.value)),
      cleansingLog: JSON.parse(JSON.stringify(cleansingLog.value)),
    }
    const nextList = [snapshot, ...savedDatasets.value.filter((i) => i.name !== cleanName)]
    savedDatasets.value = safeWriteLocal(savedKey(), nextList)
    activeSavedId.value = snapshot.id
    datasetName.value = cleanName
    persistActive()
    return snapshot
  }

  function loadSavedSnapshot(item) {
    hydrateForAccount()
    const found = savedDatasets.value.find((s) => s.id === item.id)
    if (!found || !found.tables) return false
    const nextTables = createEmptyTables()
    for (const key of TABLE_KEYS) {
      if (found.tables[key]) {
        nextTables[key] = JSON.parse(JSON.stringify(found.tables[key]))
      }
    }
    tables.value = nextTables
    workspaceLabel.value = found.workspaceLabel || workspaceLabel.value
    datasetId.value = found.datasetId || `ds-${Date.now()}`
    datasetVersion.value = Number(found.datasetVersion || 1)
    datasetName.value = found.name
    activeSavedId.value = found.id
    cleansingLog.value = Array.isArray(found.cleansingLog) ? JSON.parse(JSON.stringify(found.cleansingLog)) : []
    undoStack.value = []
    pendingSheets.value = []
    markUnchecked()
    persistActive()
    return true
  }

  function deleteSavedSnapshot(item) {
    hydrateForAccount()
    const nextList = savedDatasets.value.filter((s) => s.id !== item.id)
    savedDatasets.value = safeWriteLocal(savedKey(), nextList)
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
    persistActive()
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
    persistActive()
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
    datasetVersion,
    datasetName,
    tables,
    pendingSheets,
    cleansingLog,
    undoStack,
    validationState,
    draftNotice,
    savedDatasets,
    activeSavedId,
    loadedCount,
    missingTables,
    allTablesLoaded,
    hasAnyData,
    isCoreInputReady,
    summaryCounts,
    hydrateForAccount,
    persistActive,
    setTableData,
    removeTable,
    ingestFiles,
    assignPendingSheet,
    dismissPendingSheet,
    loadSampleDataset,
    loadSampleById,
    clearWorkspace,
    setWorkspaceLabel,
    saveCurrentSnapshot,
    loadSavedSnapshot,
    deleteSavedSnapshot,
    buildInputBackupPayload,
    restoreInputBackupFile,
    updateCell,
    deleteRow,
    pushBatchUndoSnapshot,
    undoLastChange,
    setValidationResult,
  }
})
