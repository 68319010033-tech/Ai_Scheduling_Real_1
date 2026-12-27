<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { onBeforeRouteLeave, RouterLink, useRouter } from 'vue-router'
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Cloud,
  Copy,
  Database,
  Download,
  FileJson,
  FolderArchive,
  HardDrive,
  History,
  LayoutGrid,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Table2,
  Trash2,
  Undo2,
  Upload,
  WifiOff,
  X,
} from 'lucide-vue-next'
import ActionModal from '../components/ActionModal.vue'
import NewSemesterModal from '../components/NewSemesterModal.vue'
import RecordEditDrawer from '../components/RecordEditDrawer.vue'
import { downloadCsvFile, triggerDownloadBlob } from '../lib/csv'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMA_MAP, TABLE_SCHEMAS } from '../lib/schema'
import {
  analyzeScheduleImpact,
  getTableFriendlyLabel,
  searchAcrossAllTables,
  TABLE_GROUPS,
} from '../lib/summaryUtils'
import { formatBackupError } from '../lib/uploadErrors'
import { useAuth } from '../stores/auth'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const router = useRouter()
const auth = useAuth()
const dataset = useDatasetStore()
const schedule = useScheduleStore()

// Primary 4-tab IA: 'overview' | 'data' | 'history' | 'library'
const activeTab = ref('overview')

// Modals, drawer & file refs
const modalRef = ref(null)
const unsavedDialogRef = ref(null)
const renameDialogRef = ref(null)
const drawerRef = ref(null)
const backupInputRef = ref(null)
const newSemesterOpen = ref(false)

// Rename modal state
const renameTarget = ref(null)
const renameInput = ref('')

// Library inline save state
const showSaveBox = ref(false)
const saveNameInput = ref('')
const showArchived = ref(false)
const loadingDatasetId = ref('')
const loadingSample = ref(false)

// Inline page notice (contextual, bilingual-reactive)
const pageNotice = ref({ type: '', th: '', en: '' })

// Stable WeakMap UID per raw row object
const rowUidMap = new WeakMap()
let nextRowUid = 1
function getRowUid(rowObj) {
  if (!rowObj || typeof rowObj !== 'object') return `row-fallback-${nextRowUid++}`
  const raw = toRaw(rowObj)
  let uid = rowUidMap.get(raw)
  if (!uid) {
    uid = `r-${nextRowUid++}`
    rowUidMap.set(raw, uid)
  }
  return uid
}

// All Data tab state
const activeTableKey = ref('students')
const tableSearch = ref('')
const sortColumn = ref('')
const sortDir = ref('asc') // 'asc' | 'desc'
const currentPage = ref(1)
const PAGE_SIZE = 20
const highlightedRowUid = ref('')

// Global cross-table search (debounced)
const globalQuery = ref('')
const debouncedGlobalQuery = ref('')
const globalSearchOpen = ref(false)
let globalSearchTimer = null

// Record Drawer state
const drawerOpen = ref(false)
const drawerMode = ref('edit') // 'add' | 'edit'
const drawerRecord = shallowRef(null)
const drawerDirty = ref(false)
let drawerReturnFocusEl = null

// 3-way unsaved confirmation resolver ('continue' | 'discard' | 'save')
let pendingUnsavedResolve = null

// Sync status display (honest — distinguishes cloud, local, offline, error, unsaved)
const syncStatusInfo = computed(() => {
  if (drawerDirty.value) {
    return {
      tone: 'amber',
      icon: AlertTriangle,
      text: tr('มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก', 'Unsaved changes'),
      canRetry: false,
    }
  }
  const timeStr = dataset.lastSavedAt
    ? new Date(dataset.lastSavedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
    : ''
  switch (dataset.syncStatus) {
    case 'saving':
      return { tone: 'sky', icon: Loader2, spin: true, text: tr('กำลังบันทึก...', 'Saving...'), canRetry: false }
    case 'saved_cloud':
      return {
        tone: 'emerald',
        icon: Cloud,
        text: timeStr ? tr(`บันทึกแล้ว ${timeStr}`, `Saved ${timeStr}`) : tr('บันทึกลงคลาวด์แล้ว', 'Saved to cloud'),
        canRetry: false,
      }
    case 'saved_local':
      return {
        tone: 'slate',
        icon: HardDrive,
        text: timeStr ? tr(`บันทึกไว้ในเครื่องเท่านั้น (${timeStr})`, `Saved locally only (${timeStr})`) : tr('บันทึกไว้ในเครื่องเท่านั้น', 'Saved locally only'),
        canRetry: auth.backendOnline && auth.authStatus === 'authenticated',
      }
    case 'error':
      return {
        tone: 'red',
        icon: AlertTriangle,
        text: tr('บันทึกไม่สำเร็จ', 'Save failed'),
        canRetry: true,
      }
    case 'offline':
      return {
        tone: 'slate',
        icon: WifiOff,
        text: tr('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์', 'Offline mode'),
        canRetry: false,
      }
    case 'unsaved':
      return {
        tone: 'amber',
        icon: Clock,
        text: tr('มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก', 'Unsaved workspace changes'),
        canRetry: auth.backendOnline && auth.authStatus === 'authenticated',
      }
    default:
      return {
        tone: 'slate',
        icon: HardDrive,
        text: dataset.hasAnyData ? tr('ยังไม่ได้บันทึกลงคลัง', 'Not saved to library') : '',
        canRetry: false,
      }
  }
})

// Returning user check (no active workspace, but has saved datasets in library!)
const hasSavedDatasets = computed(() => (dataset.savedDatasets?.length || 0) > 0)
const latestSavedDataset = computed(() =>
  (dataset.savedDatasets || []).find((s) => !s.archived) || dataset.savedDatasets?.[0] || null,
)
const activeDatasetVersion = computed(() => dataset.backendDatasetVersion || dataset.datasetVersion || 1)

// Dataset selector value in header
const headerSelectedDatasetId = computed(() => dataset.activeSavedId || '__workspace__')

// Overview Tab — compact interactive metrics
const overviewMetrics = computed(() => [
  { key: 'students', label: tr('นักศึกษา', 'Students'), value: dataset.summaryCounts.students.toLocaleString() },
  { key: 'teachers', label: tr('ครูผู้สอน', 'Teachers'), value: dataset.summaryCounts.teachers.toLocaleString() },
  { key: 'groups', label: tr('กลุ่มเรียน', 'Groups'), value: dataset.summaryCounts.groups.toLocaleString() },
  { key: 'rooms', label: tr('ห้องเรียน', 'Rooms'), value: dataset.summaryCounts.rooms.toLocaleString() },
  { key: 'subjects', label: tr('รายวิชา', 'Subjects'), value: dataset.summaryCounts.subjects.toLocaleString() },
  { key: 'sections', label: tr('ตอนเรียน', 'Sections'), value: dataset.summaryCounts.sections.toLocaleString() },
  { key: 'sections', label: tr('คาบ/สัปดาห์', 'Periods/wk'), value: dataset.summaryCounts.totalWeeklyPeriods.toLocaleString() },
])

// Overview Tab — honest 5-row workflow status
const workflowRows = computed(() => {
  const valSt = dataset.validationState?.status || 'unchecked'
  const valErrs = dataset.validationState?.errors?.length || 0
  const hasSched = schedule.hasValidResult
  const audit = schedule.activeSchedule?.audit
  const isStale = Boolean(hasSched && (schedule.rulesChangedSinceRun || dataset.scheduleImpact?.affectsSchedule))

  return [
    {
      id: 'upload',
      title: tr('นำเข้าข้อมูล', 'Import data'),
      state: dataset.allTablesLoaded ? 'done' : dataset.hasAnyData ? 'warn' : 'idle',
      summary: dataset.allTablesLoaded
        ? tr('ครบ 9 ตาราง', 'All 9 tables')
        : tr(`${dataset.loadedCount} จาก 9 ตาราง`, `${dataset.loadedCount} of 9 tables`),
      actionLabel: dataset.allTablesLoaded ? tr('ดูข้อมูล', 'Inspect') : tr('เพิ่มข้อมูล', 'Import'),
      to: '/upload',
    },
    {
      id: 'validate',
      title: tr('ตรวจสอบข้อมูล', 'Validate data'),
      state: valSt === 'passed' ? 'done' : valSt === 'issues' ? 'error' : dataset.hasAnyData ? 'warn' : 'idle',
      summary:
        valSt === 'passed'
          ? tr('ผ่านทั้งหมด', 'All checks passed')
          : valSt === 'issues'
            ? tr(`พบปัญหา ${valErrs} รายการ`, `${valErrs} issue(s) found`)
            : dataset.hasAnyData
              ? tr('ต้องตรวจสอบอีกครั้ง', 'Needs validation')
              : tr('ยังไม่เริ่ม', 'Not started'),
      actionLabel: valSt === 'issues' ? tr('แก้ไข', 'Fix') : tr('ดูผล', 'Review'),
      to: '/validate',
    },
    {
      id: 'generate',
      title: tr('จัดตาราง', 'Generate schedule'),
      state: isStale ? 'warn' : hasSched ? 'done' : 'idle',
      summary: isStale
        ? tr('ข้อมูลเปลี่ยนหลังจัดตาราง', 'Outdated results')
        : hasSched
          ? tr(`${schedule.activeSchedule.entries.length} ช่วงเรียน`, `${schedule.activeSchedule.entries.length} blocks`)
          : tr('ยังไม่จัดตาราง', 'Not generated'),
      actionLabel: isStale ? tr('จัดใหม่', 'Regenerate') : tr('ดูผล', 'Open'),
      to: '/generate',
    },
    {
      id: 'timetable',
      title: tr('ตารางสอน', 'Timetable'),
      state: !hasSched ? 'idle' : isStale ? 'warn' : audit?.totalHardViolations === 0 ? 'done' : 'error',
      summary: !hasSched
        ? tr('รอผลจัดตาราง', 'Waiting')
        : isStale
          ? tr('ควรตรวจสอบอีกครั้ง', 'Needs review')
          : audit?.totalHardViolations === 0
            ? tr('ไม่มีคาบชนกัน', '0 conflicts')
            : tr(`พบคาบชน ${audit?.totalHardViolations} ข้อ`, `${audit?.totalHardViolations} conflict(s)`),
      actionLabel: tr('เปิดตาราง', 'Open'),
      to: '/timetable',
    },
    {
      id: 'export',
      title: tr('ส่งออกเอกสาร', 'Export documents'),
      // Never assume export is completed merely because a schedule exists!
      state: hasSched && !isStale && audit?.valid ? 'ready' : 'idle',
      summary: !hasSched
        ? tr('ยังไม่พร้อม', 'Not ready')
        : isStale
          ? tr('รอตรวจสอบข้อมูลล่าสุด', 'Outdated — revalidate first')
          : audit?.valid
            ? tr('พร้อมส่งออก CSV / Excel / PDF', 'Ready to export')
            : tr('ยังมีข้อขัดแย้ง', 'Has conflicts'),
      actionLabel: tr('ส่งออก', 'Export'),
      to: '/export',
    },
  ]
})

// Single Contextual Primary Action (Section 5.3)
const primaryNextAction = computed(() => {
  if (!dataset.hasAnyData) {
    return { label: tr('นำเข้าข้อมูล', 'Import data'), to: '/upload' }
  }
  if (!dataset.allTablesLoaded) {
    return { label: tr('เพิ่มข้อมูลที่เหลือ', 'Import missing tables'), to: '/upload' }
  }
  if (dataset.validationState?.status === 'issues') {
    const count = dataset.validationState.errors?.length || 0
    return { label: tr(`ตรวจสอบและแก้ไข ${count} รายการ`, `Review & fix ${count} issue(s)`), to: '/validate' }
  }
  if (schedule.hasValidResult && (schedule.rulesChangedSinceRun || dataset.scheduleImpact?.affectsSchedule)) {
    return { label: tr('ตรวจสอบข้อมูลอีกครั้ง', 'Revalidate data'), to: '/validate' }
  }
  if (dataset.validationState?.status !== 'passed') {
    return { label: tr('ตรวจสอบข้อมูล', 'Validate data'), to: '/validate' }
  }
  if (!schedule.hasValidResult) {
    return { label: tr('จัดตารางอัตโนมัติ', 'Generate schedule'), to: '/generate' }
  }
  return { label: tr('เปิดดูตารางสอน', 'Open timetable'), to: '/timetable' }
})

// Real recent activity (3-5 latest entries from store)
const recentActivities = computed(() => (dataset.activityHistory || []).slice(0, 5))

// History grouped by date ('วันนี้' vs earlier dates)
const groupedHistory = computed(() => {
  const todayStr = new Date().toDateString()
  const groups = new Map()
  for (const item of dataset.activityHistory || []) {
    const d = item.timestamp ? new Date(item.timestamp) : null
    const label =
      d && !Number.isNaN(d.getTime())
        ? d.toDateString() === todayStr
          ? tr('วันนี้', 'Today')
          : d.toLocaleDateString('th-TH', { dateStyle: 'medium' })
        : tr('ก่อนหน้านี้', 'Earlier')
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(item)
  }
  return Array.from(groups.entries()).map(([dateLabel, items]) => ({ dateLabel, items }))
})

// All Data Tab — table rows, sorting, searching, pagination
const activeSchema = computed(() => TABLE_SCHEMA_MAP[activeTableKey.value] || TABLE_SCHEMAS[0])
const activeTable = computed(() => dataset.tables[activeTableKey.value] || { columns: [], rows: [], loaded: false })
const activeColumns = computed(() =>
  activeTable.value.columns?.length ? activeTable.value.columns : activeSchema.value?.columns || [],
)

const allTableRows = computed(() =>
  (activeTable.value.rows || []).map((row) => ({
    uid: getRowUid(row),
    row,
  })),
)

const filteredAndSortedRows = computed(() => {
  const q = tableSearch.value.trim().toLowerCase()
  let list = q
    ? allTableRows.value.filter(({ row }) =>
        activeColumns.value.some((col) => String(row?.[col] ?? '').toLowerCase().includes(q)),
      )
    : [...allTableRows.value]

  if (sortColumn.value) {
    const col = sortColumn.value
    const dir = sortDir.value === 'asc' ? 1 : -1
    list.sort((a, b) => {
      const av = String(a.row?.[col] ?? '')
      const bv = String(b.row?.[col] ?? '')
      const an = Number(av)
      const bn = Number(bv)
      if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
        return (an - bn) * dir
      }
      return av.localeCompare(bv, 'th') * dir
    })
  }
  return list
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredAndSortedRows.value.length / PAGE_SIZE)))

const pagedRows = computed(() => {
  const safePage = Math.min(currentPage.value, totalPages.value)
  const start = (safePage - 1) * PAGE_SIZE
  return filteredAndSortedRows.value.slice(start, start + PAGE_SIZE)
})

watch([activeTableKey, tableSearch, sortColumn, sortDir], () => {
  currentPage.value = 1
})

// Debounced global cross-table search
watch(globalQuery, (val) => {
  if (globalSearchTimer) clearTimeout(globalSearchTimer)
  globalSearchTimer = setTimeout(() => {
    debouncedGlobalQuery.value = val
    globalSearchOpen.value = Boolean(val.trim())
  }, 180)
})

const globalSearchResults = computed(() =>
  searchAcrossAllTables(dataset.tables, debouncedGlobalQuery.value, 5),
)

// Visible datasets in Library tab
const visibleLibraryDatasets = computed(() => {
  const list = dataset.savedDatasets || []
  return showArchived.value ? list : list.filter((d) => !d.archived)
})

const archivedCount = computed(() => (dataset.savedDatasets || []).filter((d) => d.archived).length)

// Helpers
function formatTimeShort(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
}

function showNotice(type, th, en = '') {
  pageNotice.value = { type, th: String(th || ''), en: String(en || th || '') }
}

function formatSavedMeta(item) {
  if (!item) return ''
  const raw = String(item.meta || '')
  if (!raw) return ''
  const translatedEn = raw
    .replace(/ตาราง/g, 'tables')
    .replace(/ตอนเรียน/g, 'sections')
  return tr(raw, translatedEn)
}

function toggleSort(col) {
  if (sortColumn.value === col) {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortColumn.value = col
    sortDir.value = 'asc'
  }
}

// 3-Button Unsaved Changes Dialog ('continue' | 'discard' | 'save')
function askUnsavedDecision() {
  return new Promise((resolve) => {
    if (pendingUnsavedResolve) pendingUnsavedResolve('continue')
    pendingUnsavedResolve = resolve
    nextTick(() => {
      const el = unsavedDialogRef.value
      if (el && !el.open) el.showModal()
    })
  })
}

function finishUnsavedDecision(choice) {
  const el = unsavedDialogRef.value
  if (el?.open) el.close()
  if (pendingUnsavedResolve) {
    const res = pendingUnsavedResolve
    pendingUnsavedResolve = null
    res(choice)
  }
}

async function guardUnsavedDrawer() {
  if (!drawerOpen.value || !drawerDirty.value) {
    closeDrawerImmediate()
    return true
  }
  const choice = await askUnsavedDecision()
  if (choice === 'continue') return false
  if (choice === 'discard') {
    closeDrawerImmediate()
    return true
  }
  if (choice === 'save') {
    drawerRef.value?.submitForm?.()
    // If validation failed inside drawer, drawer stays open & dirty -> block transition!
    return !drawerOpen.value
  }
  return false
}

function closeDrawerImmediate() {
  drawerOpen.value = false
  drawerRecord.value = null
  drawerDirty.value = false
  if (drawerReturnFocusEl && document.contains(drawerReturnFocusEl)) {
    nextTick(() => drawerReturnFocusEl?.focus?.())
  }
  drawerReturnFocusEl = null
}

async function requestCloseDrawer() {
  await guardUnsavedDrawer()
}

async function switchMainTab(nextTab) {
  if (nextTab === activeTab.value) return
  if (!(await guardUnsavedDrawer())) return
  activeTab.value = nextTab
}

async function jumpToTable(tableKey) {
  if (!(await guardUnsavedDrawer())) return
  activeTableKey.value = tableKey
  tableSearch.value = ''
  sortColumn.value = ''
  activeTab.value = 'data'
}

async function jumpToGlobalMatch(match) {
  if (!(await guardUnsavedDrawer())) return
  globalSearchOpen.value = false
  activeTableKey.value = match.tableKey
  tableSearch.value = ''
  sortColumn.value = ''
  activeTab.value = 'data'

  const rows = dataset.tables[match.tableKey]?.rows || []
  const idx = rows.findIndex((r) => toRaw(r) === match.rowRef)
  if (idx >= 0) {
    currentPage.value = Math.floor(idx / PAGE_SIZE) + 1
    highlightedRowUid.value = getRowUid(rows[idx])
    await nextTick()
    openEditDrawer(rows[idx])
  }
}

async function openAddDrawer(event) {
  if (!(await guardUnsavedDrawer())) return
  drawerReturnFocusEl = event?.currentTarget || null
  drawerMode.value = 'add'
  drawerRecord.value = null
  drawerDirty.value = false
  drawerOpen.value = true
}

async function openEditDrawer(rowObj, event) {
  if (drawerOpen.value && drawerRecord.value === rowObj) return
  if (!(await guardUnsavedDrawer())) return
  drawerReturnFocusEl = event?.currentTarget || null
  drawerMode.value = 'edit'
  drawerRecord.value = rowObj
  drawerDirty.value = false
  drawerOpen.value = true
}

function handleDrawerSave({ mode, tableKey, record, values }) {
  if (mode === 'add') {
    const ok = dataset.addRow(tableKey, values, 'summary-drawer')
    if (!ok) {
      showNotice('error', 'ไม่สามารถเพิ่มรายการได้ กรุณาลองอีกครั้ง', 'Could not add record.')
      return
    }
    const impact = analyzeScheduleImpact(dataset.tables, schedule.activeSchedule, {
      tableKey,
      action: 'add',
      afterRow: values,
    })
    if (impact.affectsSchedule) {
      dataset.scheduleImpact = { ...impact, detectedAt: new Date().toISOString() }
    }
    closeDrawerImmediate()
    currentPage.value = totalPages.value
    showNotice(
      'success',
      `เพิ่มข้อมูลใน${TABLE_SCHEMA_MAP[tableKey]?.labelTh || tableKey}เรียบร้อยแล้ว`,
      `Added record to ${TABLE_SCHEMA_MAP[tableKey]?.labelEn || tableKey}.`,
    )
    return
  }

  // Edit mode: resolve exact target row by raw object reference (immune to sort/filter/delete!)
  const rows = dataset.tables[tableKey]?.rows || []
  const rawTarget = toRaw(record)
  const liveIndex = rows.findIndex((r) => toRaw(r) === rawTarget)
  if (liveIndex === -1) {
    showNotice(
      'error',
      'ไม่สามารถบันทึกได้เนื่องจากรายการนี้ถูกลบหรือเปลี่ยนแปลงไปแล้ว ระบบหยุดการบันทึกเพื่อป้องกันการเขียนทับข้อมูลแถวอื่น',
      'Save stopped: the target record no longer exists. Draft preserved to avoid overwriting another record.',
    )
    return
  }

  const beforeRow = { ...rows[liveIndex] }
  const changedColumns = []
  dataset.pushLocalRevisionSnapshot(`ก่อนแก้ไข ${getTableFriendlyLabel(tableKey)}`)
  for (const [col, val] of Object.entries(values)) {
    if (dataset.updateCell(tableKey, liveIndex, col, val, 'summary-drawer')) {
      changedColumns.push(col)
    }
  }

  closeDrawerImmediate()
  if (changedColumns.length > 0) {
    const impact = analyzeScheduleImpact(dataset.tables, schedule.activeSchedule, {
      tableKey,
      action: 'edit',
      changedColumns,
      beforeRow,
      afterRow: values,
    })
    if (impact.affectsSchedule) {
      dataset.scheduleImpact = { ...impact, detectedAt: new Date().toISOString() }
    }
    showNotice(
      'success',
      `บันทึกการแก้ไข ${changedColumns.length} ช่องเรียบร้อยแล้ว`,
      `Saved ${changedColumns.length} edited field(s).`,
    )
  }
}

async function handleDeleteRecord(rowObj) {
  const rows = activeTable.value.rows || []
  const rawTarget = toRaw(rowObj)
  const liveIndex = rows.findIndex((r) => toRaw(r) === rawTarget)
  if (liveIndex === -1) return

  const ok = await modalRef.value?.ask(
    tr(
      `ต้องการลบรายการแถวที่ ${liveIndex + 1} ออกจาก${getTableFriendlyLabel(activeTableKey.value)}ใช่หรือไม่? (สามารถกดย้อนกลับได้)`,
      `Delete row #${liveIndex + 1} from ${getTableFriendlyLabel(activeTableKey.value)}? You can undo afterward.`,
    ),
    tr('ลบรายการ', 'Delete'),
    { title: tr('ยืนยันการลบรายการ', 'Delete record?'), tone: 'danger' },
  )
  if (!ok) return

  const currentIdx = (dataset.tables[activeTableKey.value]?.rows || []).findIndex((r) => toRaw(r) === rawTarget)
  if (currentIdx === -1) return

  const beforeRow = { ...dataset.tables[activeTableKey.value].rows[currentIdx] }
  if (drawerOpen.value && toRaw(drawerRecord.value) === rawTarget) {
    closeDrawerImmediate()
  }
  dataset.deleteRow(activeTableKey.value, currentIdx, 'summary-drawer')

  const impact = analyzeScheduleImpact(dataset.tables, schedule.activeSchedule, {
    tableKey: activeTableKey.value,
    action: 'delete',
    beforeRow,
  })
  if (impact.affectsSchedule) {
    dataset.scheduleImpact = { ...impact, detectedAt: new Date().toISOString() }
  }
  showNotice('success', 'ลบรายการเรียบร้อยแล้ว (กดปุ่มย้อนกลับเพื่อกู้คืนได้)', 'Record deleted (Undo available).')
}

async function handleUndo() {
  if (!(await guardUnsavedDrawer())) return
  if (dataset.undoLastChange()) {
    showNotice('success', 'ย้อนกลับการแก้ไขล่าสุดเรียบร้อยแล้ว', 'Undid the last edit.')
  }
}

function handleExportCurrentTableCsv() {
  const rows = activeTable.value.rows || []
  downloadCsvFile(`${activeTableKey.value}.csv`, activeColumns.value, rows)
  showNotice('success', `ดาวน์โหลดตาราง ${activeTableKey.value}.csv เรียบร้อยแล้ว`, `Exported ${activeTableKey.value}.csv.`)
}

// Header Dataset Switcher + Library Operations
async function handleHeaderDatasetChange(event) {
  const val = event.target?.value
  if (!val || val === headerSelectedDatasetId.value) return
  if (val === '__new_semester__') {
    event.target.value = headerSelectedDatasetId.value
    if (await guardUnsavedDrawer()) newSemesterOpen.value = true
    return
  }
  const target = dataset.savedDatasets.find((s) => s.id === val)
  if (target) {
    const ok = await handleOpenDataset(target)
    if (!ok) event.target.value = headerSelectedDatasetId.value
  }
}

async function handleOpenDataset(item) {
  if (!item) return false
  if (!(await guardUnsavedDrawer())) return false
  loadingDatasetId.value = item.id
  try {
    const ok = await dataset.loadSavedSnapshot(item)
    if (!ok) {
      // Preserve active dataset & schedule on load failure!
      showNotice(
        'error',
        `ไม่สามารถเปิดชุดข้อมูล '${item.name}' ได้ ชุดข้อมูลเดิมยังคงอยู่ครบถ้วน`,
        `Failed to load '${item.name}'. Your current dataset was preserved.`,
      )
      return false
    }
    // Only clear displayed schedule AFTER a successful dataset switch
    schedule.clearActiveSchedule()
    activeTab.value = 'overview'
    showNotice('success', `เปิดชุดข้อมูล '${item.name}' เรียบร้อยแล้ว`, `Opened dataset '${item.name}'.`)
    return true
  } finally {
    loadingDatasetId.value = ''
  }
}

async function handleResumeLatest() {
  if (!latestSavedDataset.value) return
  await handleOpenDataset(latestSavedDataset.value)
}

async function handleLoadSampleQuick() {
  loadingSample.value = true
  try {
    await dataset.loadSampleById('small')
    schedule.clearActiveSchedule()
    showNotice('success', 'โหลดชุดข้อมูลตัวอย่างเรียบร้อยแล้ว', 'Loaded sample dataset.')
  } finally {
    loadingSample.value = false
  }
}

async function handleSaveNewSnapshot() {
  const clean = saveNameInput.value.trim()
  if (!clean) return
  if (!(await guardUnsavedDrawer())) return
  const saved = await dataset.saveCurrentSnapshot(clean)
  if (!saved) {
    showNotice('error', 'ไม่สามารถบันทึกชุดข้อมูลได้ กรุณาลองอีกครั้ง', 'Failed to save dataset.')
    return
  }
  saveNameInput.value = ''
  showSaveBox.value = false
  if (saved.backendId) {
    showNotice('success', `บันทึก '${saved.name}' ลงคลาวด์เรียบร้อยแล้ว`, `Saved '${saved.name}' to cloud.`)
  } else {
    showNotice('success', `บันทึก '${saved.name}' ไว้ในเครื่องนี้แล้ว (โหมดออฟไลน์/ท้องถิ่น)`, `Saved '${saved.name}' locally on this device.`)
  }
}

function openRenameModal(item) {
  renameTarget.value = item
  renameInput.value = item.name
  const el = renameDialogRef.value
  if (el && !el.open) el.showModal()
}

function closeRenameModal() {
  const el = renameDialogRef.value
  if (el?.open) el.close()
  renameTarget.value = null
}

async function confirmRename() {
  if (!renameTarget.value || !renameInput.value.trim()) return
  const ok = await dataset.renameSavedDataset(renameTarget.value, renameInput.value.trim())
  closeRenameModal()
  if (ok) {
    showNotice('success', 'เปลี่ยนชื่อชุดข้อมูลเรียบร้อยแล้ว', 'Dataset renamed.')
  } else {
    showNotice('error', 'ไม่สามารถเปลี่ยนชื่อชุดข้อมูลได้ กรุณาลองใหม่', 'Unable to rename dataset.')
  }
}

async function handleDuplicateDataset(item) {
  if (!(await guardUnsavedDrawer())) return
  const created = await dataset.duplicateSavedDataset(item, `${item.name} (${tr('สำเนา', 'Copy')})`)
  if (created) {
    schedule.clearActiveSchedule()
    showNotice('success', `คัดลอกชุดข้อมูล '${created.name}' เรียบร้อยแล้ว`, `Duplicated '${created.name}'.`)
  } else {
    showNotice('error', 'ไม่สามารถทำสำเนาชุดข้อมูลได้', 'Failed to duplicate dataset.')
  }
}

async function handleToggleArchive(item) {
  const wasArchived = Boolean(item.archived)
  const ok = await dataset.toggleArchiveSavedDataset(item)
  if (ok) {
    showNotice(
      'success',
      wasArchived ? `นำ '${item.name}' กลับมาใช้งานแล้ว` : `จัดเก็บ '${item.name}' แล้ว`,
      wasArchived ? `Unarchived '${item.name}'.` : `Archived '${item.name}'.`,
    )
  }
}

async function handleDeleteSaved(item) {
  const ok = await modalRef.value?.ask(
    tr(`ต้องการลบชุดข้อมูล '${item.name}' ออกจากคลังใช่หรือไม่? การลบไม่สามารถย้อนคืนได้`, `Permanently delete '${item.name}' from Data Library?`),
    tr('ลบชุดข้อมูล', 'Delete'),
    { title: tr('ยืนยันการลบชุดข้อมูล', 'Delete dataset?'), tone: 'danger' },
  )
  if (ok) {
    await dataset.deleteSavedSnapshot(item)
    showNotice('success', `ลบชุดข้อมูล '${item.name}' แล้ว`, `Deleted '${item.name}'.`)
  }
}

function handleExportJsonBackup() {
  if (!dataset.hasAnyData) return
  const payload = dataset.buildInputBackupPayload()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  triggerDownloadBlob(blob, `dataset-backup-${new Date().toISOString().slice(0, 10)}.json`)
  showNotice('success', 'ดาวน์โหลดไฟล์สำรองข้อมูล (.json) เรียบร้อยแล้ว', 'Downloaded JSON backup.')
}

async function handleRestoreJsonBackup(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return
  if (!(await guardUnsavedDrawer())) return

  const ok = await modalRef.value?.ask(
    tr(`ต้องการกู้คืนข้อมูลจาก '${file.name}' ใช่หรือไม่?`, `Restore dataset from '${file.name}'?`),
    tr('กู้คืนข้อมูล', 'Restore'),
    { title: tr('ยืนยันการกู้คืนข้อมูล', 'Restore JSON backup'), tone: 'primary' },
  )
  if (!ok) return

  try {
    const res = await dataset.restoreInputBackupFile(file)
    schedule.clearActiveSchedule()
    activeTab.value = 'overview'
    showNotice('success', `กู้คืนข้อมูลสำเร็จ ${res.restoredTables} ตาราง`, `Restored ${res.restoredTables} table(s).`)
  } catch (err) {
    showNotice('error', formatBackupError(err))
  }
}

async function handleRestoreRevision(rev) {
  if (!(await guardUnsavedDrawer())) return
  const ok = await modalRef.value?.ask(
    tr(
      `ต้องการกู้คืนข้อมูลกลับไปเป็นเวอร์ชัน v${rev.version} ใช่หรือไม่? ระบบจะสำรองเวอร์ชันปัจจุบันเก็บไว้ให้ก่อน และต้องตรวจสอบข้อมูลใหม่หลังกู้คืน`,
      `Restore data to v${rev.version}? Your current version will be backed up first, and data will require revalidation.`,
    ),
    tr('กู้คืนเวอร์ชันนี้', 'Restore version'),
    { title: tr(`ยืนยันการกู้คืนเวอร์ชัน v${rev.version}`, `Restore v${rev.version}?`), tone: 'primary' },
  )
  if (!ok) return
  const restored = await dataset.restoreVersionSnapshot(rev)
  if (restored) {
    showNotice('success', `กู้คืนข้อมูลจาก v${rev.version} เรียบร้อยแล้ว กรุณาตรวจสอบข้อมูลอีกครั้ง`, `Restored v${rev.version}. Please revalidate.`)
  } else {
    showNotice('error', 'ไม่สามารถกู้คืนเวอร์ชันนี้ได้ กรุณาลองอีกครั้ง', 'Unable to restore this version.')
  }
}

function handleSemesterCreated(created) {
  schedule.clearActiveSchedule()
  activeTab.value = 'overview'
  showNotice(
    'success',
    `สร้างภาคเรียนใหม่ '${created.name}' เรียบร้อยแล้ว (ภาคเรียนเดิมยังคงอยู่ครบถ้วน)`,
    `Created new semester '${created.name}'. Original semester was preserved.`,
  )
}

async function handleRetrySync() {
  const res = await dataset.syncActiveToServer({ historyNote: 'Manual sync retry' })
  if (res) {
    showNotice('success', 'ซิงก์ข้อมูลขึ้นเซิร์ฟเวอร์เรียบร้อยแล้ว', 'Synced dataset to server.')
  }
}

// Protect against accidental route leave or tab close with unsaved drawer edits
onBeforeRouteLeave(async () => {
  return await guardUnsavedDrawer()
})

function handleBeforeUnload(event) {
  if (!drawerDirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(async () => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  await dataset.refreshBackendDatasets()
  window.addEventListener('beforeunload', handleBeforeUnload)
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload)
  if (globalSearchTimer) clearTimeout(globalSearchTimer)
  if (pendingUnsavedResolve) {
    pendingUnsavedResolve('continue')
    pendingUnsavedResolve = null
  }
})
</script>

<template>
  <div class="workspace mx-auto max-w-6xl space-y-5 pb-16">
    <!-- =====================================================================
         PERSISTENT HEADER: Dataset Context + Live Sync Status + 4-Tab Bar
         (Always visible — Data Library remains accessible even with 0 active data!)
         ===================================================================== -->
    <header class="card space-y-4 p-5">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0 space-y-1">
          <h1 class="text-xl font-bold tracking-tight text-primary-900 sm:text-2xl">
            {{ tr('สรุปและจัดการข้อมูล', 'Summary & Data') }}
          </h1>
          <div class="flex flex-wrap items-center gap-2">
            <!-- Active Dataset / Semester Switcher -->
            <select
              :value="headerSelectedDatasetId"
              :aria-label="tr('เลือกชุดข้อมูลหรือภาคเรียน', 'Select active dataset or semester')"
              class="max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold leading-snug text-slate-900 sm:max-w-xs"
              @change="handleHeaderDatasetChange"
            >
              <option v-if="dataset.hasAnyData && !dataset.activeSavedId" value="__workspace__">
                {{ dataset.datasetName || dataset.workspaceLabel }} ({{ tr('ยังไม่บันทึก', 'Unsaved') }})
              </option>
              <option v-if="!dataset.hasAnyData" value="__workspace__">
                {{ tr('ยังไม่ได้เลือกชุดข้อมูล', 'No active dataset') }}
              </option>
              <option v-for="s in dataset.savedDatasets" :key="s.id" :value="s.id">
                {{ s.name }}{{ s.archived ? ` (${tr('จัดเก็บแล้ว', 'Archived')})` : '' }}
              </option>
              <option value="__new_semester__">+ {{ tr('สร้างภาคเรียนใหม่...', 'Create new semester...') }}</option>
            </select>

            <span v-if="dataset.hasAnyData" class="rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
              v{{ activeDatasetVersion }}
            </span>
          </div>
        </div>

        <!-- Honest Live Sync Status Indicator -->
        <div v-if="syncStatusInfo.text" class="flex flex-wrap items-center gap-2" role="status" aria-live="polite">
          <span
            class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold"
            :class="
              syncStatusInfo.tone === 'emerald'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : syncStatusInfo.tone === 'amber'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : syncStatusInfo.tone === 'red'
                    ? 'border-red-300 bg-red-50 text-red-800'
                    : syncStatusInfo.tone === 'sky'
                      ? 'border-sky-200 bg-sky-50 text-sky-800'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
            "
          >
            <component :is="syncStatusInfo.icon" class="size-3.5 shrink-0" :class="{ 'animate-spin': syncStatusInfo.spin }" aria-hidden="true" />
            <span>{{ syncStatusInfo.text }}</span>
          </span>

          <button
            v-if="syncStatusInfo.canRetry"
            type="button"
            class="btn-ghost min-h-9 px-3 py-1 text-xs"
            @click="handleRetrySync"
          >
            <RefreshCw class="size-3.5" aria-hidden="true" />
            <span>{{ tr('ลองอีกครั้ง', 'Retry') }}</span>
          </button>
        </div>
      </div>

      <!-- Accessible 4-Tab Navigation Bar -->
      <nav class="flex flex-wrap gap-1.5 border-t border-slate-200 pt-3" role="tablist" :aria-label="tr('หมวดหมู่การจัดการข้อมูล', 'Summary sections')">
        <button
          v-for="tab in [
            { id: 'overview', icon: LayoutGrid, label: tr('ภาพรวม', 'Overview') },
            { id: 'data', icon: Table2, label: tr('ข้อมูลทั้งหมด', 'All Data') },
            { id: 'history', icon: History, label: tr('ประวัติการแก้ไข', 'History'), count: dataset.activityHistory.length },
            { id: 'library', icon: FolderArchive, label: tr('คลังข้อมูล', 'Data Library'), count: dataset.savedDatasets.length },
          ]"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.id"
          class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
          :class="
            activeTab === tab.id
              ? 'bg-primary-700 text-white'
              : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-primary-600 hover:bg-emerald-50 hover:text-primary-800'
          "
          @click="switchMainTab(tab.id)"
        >
          <component :is="tab.icon" class="size-4" aria-hidden="true" />
          <span>{{ tab.label }}</span>
          <span
            v-if="tab.count > 0"
            class="rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums"
            :class="activeTab === tab.id ? 'bg-white text-primary-900' : 'bg-white text-slate-600'"
          >
            {{ tab.count }}
          </span>
        </button>
      </nav>
    </header>

    <!-- Contextual Action Notice -->
    <div
      v-if="pageNotice.th"
      :role="pageNotice.type === 'error' ? 'alert' : 'status'"
      aria-live="polite"
      class="flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-medium"
      :class="pageNotice.type === 'error' ? 'border-red-300 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
    >
      <span>{{ tr(pageNotice.th, pageNotice.en) }}</span>
      <button type="button" class="cursor-pointer rounded p-1 text-slate-500 hover:bg-white" :aria-label="tr('ปิดข้อความ', 'Dismiss')" @click="pageNotice = { type: '', th: '', en: '' }">
        <X class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- =====================================================================
         DEDICATED EMPTY STATES (When no active dataset on Overview/Data/History)
         ===================================================================== -->
    <template v-if="!dataset.hasAnyData && activeTab !== 'library'">
      <!-- Returning User With Saved Datasets -->
      <section v-if="hasSavedDatasets && latestSavedDataset" class="card space-y-4 p-6 sm:p-8">
        <div class="space-y-1">
          <h2 class="text-xl font-bold text-slate-900">{{ tr('ยินดีต้อนรับกลับ', 'Welcome back') }}</h2>
          <p class="text-sm text-slate-600">
            {{ tr(`พบชุดข้อมูลที่บันทึกไว้ ${dataset.savedDatasets.length} ชุด คุณสามารถเปิดใช้งานต่อได้ทันทีโดยไม่ต้องอัปโหลดใหม่`, `Found ${dataset.savedDatasets.length} saved dataset(s). Resume your previous work without re-uploading.`) }}
          </p>
        </div>

        <div class="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <p class="text-sm font-bold text-primary-900">{{ latestSavedDataset.name }}</p>
          <p class="mt-0.5 text-xs text-slate-600">
            {{ formatSavedMeta(latestSavedDataset) }}
            <span v-if="latestSavedDataset.savedAt"> · {{ tr('แก้ไขล่าสุด', 'Updated') }} {{ latestSavedDataset.savedAt }}</span>
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            class="btn min-h-11 px-5"
            :disabled="Boolean(loadingDatasetId)"
            @click="handleResumeLatest"
          >
            <span>{{ loadingDatasetId ? tr('กำลังโหลด...', 'Loading...') : tr('ใช้ข้อมูลเดิมต่อ', 'Resume dataset') }}</span>
            <ArrowRight class="size-4" aria-hidden="true" />
          </button>
          <button type="button" class="btn-ghost min-h-11 px-4" @click="activeTab = 'library'">
            <FolderArchive class="size-4" aria-hidden="true" />
            <span>{{ tr('ดูคลังข้อมูลทั้งหมด', 'Open Data Library') }}</span>
          </button>
        </div>
      </section>

      <!-- First-Time User With No Datasets -->
      <section v-else class="empty-state">
        <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
          <Database class="size-6" aria-hidden="true" />
        </div>
        <h2 class="text-lg font-bold text-slate-900">{{ tr('ยังไม่มีข้อมูล', 'No datasets yet') }}</h2>
        <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
          {{ tr('เริ่มต้นด้วยการนำเข้าข้อมูลตารางเรียน หรือทดลองใช้งานด้วยชุดข้อมูลตัวอย่าง', 'Start by importing your scheduling tables or try a built-in sample dataset.') }}
        </p>
        <div class="mt-5 flex flex-wrap justify-center gap-2.5">
          <RouterLink to="/upload" class="btn min-h-11 px-5">
            <Upload class="size-4" aria-hidden="true" />
            <span>{{ tr('นำเข้าข้อมูล', 'Import data') }}</span>
          </RouterLink>
          <button type="button" class="btn-ghost min-h-11 px-4" :disabled="loadingSample" @click="handleLoadSampleQuick">
            <span>{{ loadingSample ? tr('กำลังโหลด...', 'Loading...') : tr('ทดลองข้อมูลตัวอย่าง', 'Try sample data') }}</span>
          </button>
        </div>
      </section>
    </template>

    <!-- =====================================================================
         TAB 1: ภาพรวม (OVERVIEW)
         ===================================================================== -->
    <template v-else-if="activeTab === 'overview'">
      <!-- Real Schedule Impact Warning (Section 11 — Only shown when real constraints changed after solve!) -->
      <section
        v-if="dataset.scheduleImpact?.affectsSchedule && schedule.hasValidResult"
        role="alert"
        class="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4"
      >
        <div class="flex items-start gap-2.5">
          <AlertTriangle class="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
          <div class="space-y-1 text-xs">
            <h2 class="text-sm font-bold text-amber-900">
              {{ tr('ข้อมูลมีการเปลี่ยนแปลงหลังจัดตาราง', 'Data changed after schedule generation') }}
            </h2>
            <p class="text-amber-900">{{ tr(dataset.scheduleImpact.summaryTh, dataset.scheduleImpact.summaryEn) }}</p>
            <p v-if="dataset.scheduleImpact.affectedSections?.length > 0" class="font-semibold text-amber-900">
              {{
                tr(
                  `มี ${dataset.scheduleImpact.affectedSections.length} ตอนเรียนที่อาจได้รับผลกระทบ: ${dataset.scheduleImpact.affectedSections.slice(0, 6).join(', ')}`,
                  `${dataset.scheduleImpact.affectedSections.length} scheduled section(s) may be affected: ${dataset.scheduleImpact.affectedSections.slice(0, 6).join(', ')}`,
                )
              }}
            </p>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn-ghost min-h-9 border-amber-300 bg-white px-3 text-xs text-amber-900" @click="jumpToTable('sections')">
            {{ tr('ดูรายการตอนเรียน', 'Inspect sections') }}
          </button>
          <RouterLink to="/validate" class="btn min-h-9 px-3.5 text-xs">
            {{ tr('ตรวจสอบข้อมูลอีกครั้ง', 'Revalidate data') }}
          </RouterLink>
        </div>
      </section>

      <!-- Incomplete Dataset Callout -->
      <section
        v-if="!dataset.allTablesLoaded"
        class="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="space-y-1 text-xs">
          <p class="text-sm font-bold text-amber-900">
            {{ tr(`นำเข้าแล้ว ${dataset.loadedCount} จาก 9 ตาราง`, `Imported ${dataset.loadedCount} of 9 tables`) }}
          </p>
          <p class="text-amber-900">
            {{ tr('ข้อมูลที่ยังขาด:', 'Missing tables:') }}
            {{ dataset.missingTables.map((m) => getTableFriendlyLabel(m.key)).join(', ') }}
          </p>
        </div>
        <RouterLink to="/upload" class="btn min-h-10 shrink-0 px-4 text-xs">
          {{ tr('เพิ่มข้อมูลที่เหลือ', 'Import missing tables') }}
        </RouterLink>
      </section>

      <!-- 5.1 Compact Interactive Data Overview Strip -->
      <section class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-bold text-slate-900">{{ tr('ภาพรวมข้อมูล', 'Data Overview') }}</h2>
          <span class="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold tabular-nums text-primary-800">
            {{ tr(`ครบ ${dataset.loadedCount}/9 ตาราง`, `${dataset.loadedCount}/9 tables`) }}
          </span>
        </div>

        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          <button
            v-for="m in overviewMetrics"
            :key="m.label"
            type="button"
            class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 p-3 text-left transition-colors hover:border-primary-600 hover:bg-emerald-50"
            @click="jumpToTable(m.key)"
          >
            <p class="text-[11px] font-medium text-slate-500">{{ m.label }}</p>
            <p class="mt-1 text-xl font-bold tabular-nums text-primary-900">{{ m.value }}</p>
          </button>
        </div>
      </section>

      <!-- 5.2 & 5.3 Workflow Summary + Single Contextual Primary Action -->
      <div class="grid gap-5 lg:grid-cols-12">
        <section class="card space-y-3 lg:col-span-7">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-slate-900">{{ tr('สถานะการดำเนินงาน', 'Workflow Summary') }}</h2>
            <RouterLink :to="primaryNextAction.to" class="btn min-h-10 px-4 text-xs">
              <span>{{ primaryNextAction.label }}</span>
              <ArrowRight class="size-3.5" aria-hidden="true" />
            </RouterLink>
          </div>

          <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            <li
              v-for="row in workflowRows"
              :key="row.id"
              class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
            >
              <div class="flex min-w-0 flex-1 items-center gap-2.5">
                <CheckCircle2 v-if="row.state === 'done'" class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
                <AlertTriangle v-else-if="row.state === 'warn' || row.state === 'error'" class="size-4 shrink-0" :class="row.state === 'error' ? 'text-red-600' : 'text-amber-600'" aria-hidden="true" />
                <Circle v-else class="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span class="font-semibold text-slate-900">{{ row.title }}</span>
                <span class="truncate text-slate-500">{{ row.summary }}</span>
              </div>
              <RouterLink :to="row.to" class="btn-ghost min-h-9 shrink-0 px-3 py-1 text-xs">
                {{ row.actionLabel }}
              </RouterLink>
            </li>
          </ul>
        </section>

        <!-- 5.4 Recent Activity -->
        <section class="card space-y-3 lg:col-span-5">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-slate-900">{{ tr('กิจกรรมล่าสุด', 'Recent Activity') }}</h2>
            <button
              v-if="dataset.activityHistory.length > 0"
              type="button"
              class="cursor-pointer text-xs font-semibold text-primary-700 hover:underline"
              @click="switchMainTab('history')"
            >
              {{ tr('ดูทั้งหมด', 'View all') }}
            </button>
          </div>

          <ul v-if="recentActivities.length > 0" class="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-xs">
            <li v-for="act in recentActivities" :key="act.id" class="flex items-start gap-2.5 px-3.5 py-2.5">
              <span class="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">{{ formatTimeShort(act.timestamp) }}</span>
              <span class="min-w-0 flex-1 text-slate-700">{{ tr(act.summaryTh, act.summaryEn) }}</span>
            </li>
          </ul>
          <p v-else class="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
            {{ tr('ยังไม่มีประวัติการแก้ไขในชุดข้อมูลนี้', 'No activity recorded yet.') }}
          </p>
        </section>
      </div>
    </template>

    <!-- =====================================================================
         TAB 2: ข้อมูลทั้งหมด (ALL DATA — 9 Tables + Global Search + Side Drawer)
         ===================================================================== -->
    <template v-else-if="activeTab === 'data'">
      <!-- 6.3 Global Cross-Table Search -->
      <section class="card relative space-y-2 p-4">
        <div class="relative">
          <Search class="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            v-model="globalQuery"
            type="text"
            :aria-label="tr('ค้นหาข้อมูลข้ามทั้ง 9 ตาราง', 'Search across all 9 tables')"
            :placeholder="tr('ค้นหานักศึกษา ครู ห้องเรียน หรือรหัสวิชา...', 'Search students, teachers, rooms, or subject codes...')"
            class="min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-10 text-sm text-slate-900"
            @focus="globalSearchOpen = Boolean(debouncedGlobalQuery.trim())"
          />
          <button
            v-if="globalQuery"
            type="button"
            class="absolute right-2 top-1/2 inline-flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            :aria-label="tr('ล้างคำค้นหา', 'Clear search')"
            @click="globalQuery = ''; debouncedGlobalQuery = ''; globalSearchOpen = false"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>

        <!-- Grouped Global Search Results -->
        <div v-if="globalSearchOpen && debouncedGlobalQuery.trim()" class="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <div class="flex items-center justify-between gap-2">
            <p class="font-bold text-slate-800">
              {{ tr(`ผลการค้นหา "${debouncedGlobalQuery.trim()}" (${globalSearchResults.totalMatches} รายการ)`, `Results for "${debouncedGlobalQuery.trim()}" (${globalSearchResults.totalMatches})`) }}
            </p>
            <button type="button" class="cursor-pointer text-xs text-slate-500 hover:underline" @click="globalSearchOpen = false">
              {{ tr('ปิด', 'Close') }}
            </button>
          </div>

          <div v-if="globalSearchResults.groups.length === 0" class="py-3 text-center text-slate-500">
            {{ tr('ไม่พบข้อมูลที่ตรงกับคำค้นหาในทั้ง 9 ตาราง', 'No matching records found across all 9 tables.') }}
          </div>

          <div v-else class="grid gap-2.5 sm:grid-cols-2">
            <div v-for="grp in globalSearchResults.groups" :key="grp.tableKey" class="rounded-xl border border-slate-200 bg-white p-2.5">
              <p class="mb-1.5 font-bold text-primary-900">
                {{ getTableFriendlyLabel(grp.tableKey) }} ({{ grp.total }})
              </p>
              <ul class="divide-y divide-slate-100">
                <li v-for="(m, idx) in grp.items" :key="idx">
                  <button
                    type="button"
                    class="flex w-full cursor-pointer items-center justify-between gap-2 py-1.5 text-left hover:text-primary-700"
                    @click="jumpToGlobalMatch(m)"
                  >
                    <span class="truncate font-semibold text-slate-800">{{ m.primary }}</span>
                    <span class="shrink-0 truncate text-[11px] text-slate-500">{{ m.secondary }}</span>
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <!-- Main Table Workspace: Grouped Table Selector + Paginated Sortable Table -->
      <div class="grid gap-4 lg:grid-cols-[216px_minmax(0,1fr)]">
        <!-- Mobile Table Selector (< lg) -->
        <div class="lg:hidden">
          <label for="mobile-table-select" class="mb-1 block text-xs font-semibold text-slate-600">
            {{ tr('เลือกตารางข้อมูล', 'Select data table') }}
          </label>
          <select
            id="mobile-table-select"
            v-model="activeTableKey"
            class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold leading-snug text-slate-900"
          >
            <optgroup v-for="grp in TABLE_GROUPS" :key="grp.id" :label="tr(grp.titleTh, grp.titleEn)">
              <option v-for="k in grp.keys" :key="k" :value="k">
                {{ getTableFriendlyLabel(k) }} ({{ (dataset.tables[k]?.rows?.length || 0).toLocaleString() }})
              </option>
            </optgroup>
          </select>
        </div>

        <!-- Desktop Compact Grouped Table List (lg+) -->
        <aside class="card hidden h-fit space-y-4 p-3.5 lg:block" :aria-label="tr('รายการตารางข้อมูล', 'Data tables')">
          <div v-for="grp in TABLE_GROUPS" :key="grp.id" class="space-y-1">
            <p class="px-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              {{ tr(grp.titleTh, grp.titleEn) }}
            </p>
            <ul class="space-y-0.5">
              <li v-for="k in grp.keys" :key="k">
                <button
                  type="button"
                  class="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors"
                  :class="activeTableKey === k ? 'bg-primary-700 font-semibold text-white' : 'text-slate-700 hover:bg-emerald-50 hover:text-primary-800'"
                  @click="activeTableKey = k"
                >
                  <span class="truncate">{{ getTableFriendlyLabel(k) }}</span>
                  <span
                    class="shrink-0 font-mono text-[11px] tabular-nums"
                    :class="activeTableKey === k ? 'text-emerald-100' : 'text-slate-500'"
                  >
                    {{ (dataset.tables[k]?.rows?.length || 0).toLocaleString() }}
                  </span>
                </button>
              </li>
            </ul>
          </div>
        </aside>

        <!-- Active Table Content -->
        <section class="card min-w-0 space-y-4">
          <!-- Table Toolbar -->
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <h2 class="text-base font-bold text-slate-900">
                {{ getTableFriendlyLabel(activeTableKey) }}
                <span class="ml-1.5 text-xs font-normal tabular-nums text-slate-500">
                  ({{ tr(`${filteredAndSortedRows.length.toLocaleString()} รายการ`, `${filteredAndSortedRows.length.toLocaleString()} records`) }})
                </span>
              </h2>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                v-if="dataset.undoStack.length > 0"
                type="button"
                class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
                @click="handleUndo"
              >
                <Undo2 class="size-3.5" aria-hidden="true" />
                <span>{{ tr(`ย้อนกลับ (${dataset.undoStack.length})`, `Undo (${dataset.undoStack.length})`) }}</span>
              </button>
              <button type="button" class="btn-ghost min-h-10 px-3 py-1.5 text-xs" @click="handleExportCurrentTableCsv">
                <Download class="size-3.5" aria-hidden="true" />
                <span>{{ tr('ส่งออก .CSV', 'Export .CSV') }}</span>
              </button>
              <button type="button" class="btn min-h-10 px-3.5 py-1.5 text-xs" @click="openAddDrawer($event)">
                <Plus class="size-4" aria-hidden="true" />
                <span>{{ tr('เพิ่มรายการ', 'Add record') }}</span>
              </button>
            </div>
          </div>

          <!-- Table Local Search -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="relative min-w-[200px] flex-1 max-w-sm">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                v-model="tableSearch"
                type="text"
                :placeholder="tr(`กรองข้อมูลใน${getTableFriendlyLabel(activeTableKey)}...`, `Filter ${getTableFriendlyLabel(activeTableKey)}...`)"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900"
              />
            </div>
            <button
              v-if="tableSearch || sortColumn"
              type="button"
              class="btn-ghost min-h-9 px-3 py-1 text-xs"
              @click="tableSearch = ''; sortColumn = ''"
            >
              {{ tr('ล้างตัวกรอง', 'Clear filters') }}
            </button>
          </div>

          <!-- Paginated Sortable Table -->
          <div class="overflow-x-auto rounded-xl border border-slate-200">
            <table class="font-table w-full border-collapse text-left text-xs">
              <thead class="bg-slate-50">
                <tr class="border-b border-slate-200">
                  <th class="w-11 px-3 py-2.5 text-center font-bold text-slate-500">#</th>
                  <th v-for="col in activeColumns" :key="col" class="whitespace-nowrap px-3 py-2.5">
                    <button
                      type="button"
                      class="inline-flex cursor-pointer items-center gap-1 font-mono font-bold text-slate-700 hover:text-primary-800"
                      @click="toggleSort(col)"
                    >
                      <span>{{ col }}</span>
                      <ArrowUp v-if="sortColumn === col && sortDir === 'asc'" class="size-3" aria-hidden="true" />
                      <ArrowDown v-else-if="sortColumn === col && sortDir === 'desc'" class="size-3" aria-hidden="true" />
                      <ArrowUpDown v-else class="size-3 opacity-35" aria-hidden="true" />
                    </button>
                  </th>
                  <th class="w-24 whitespace-nowrap px-3 py-2.5 text-right font-bold text-slate-700">{{ tr('จัดการ', 'Actions') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-if="pagedRows.length === 0">
                  <td :colspan="activeColumns.length + 2" class="px-4 py-10 text-center text-slate-500">
                    <template v-if="tableSearch">
                      <p>{{ tr('ไม่พบข้อมูลที่ตรงกับคำค้นหา', 'No records match your filter.') }}</p>
                      <button type="button" class="btn-ghost mt-2 min-h-9 px-3 text-xs" @click="tableSearch = ''">
                        {{ tr('ล้างตัวกรอง', 'Clear filter') }}
                      </button>
                    </template>
                    <template v-else>
                      <p>{{ tr('ยังไม่มีข้อมูลในตารางนี้', 'No records in this table yet.') }}</p>
                    </template>
                  </td>
                </tr>
                <tr
                  v-for="(item, offset) in pagedRows"
                  :key="item.uid"
                  :class="highlightedRowUid === item.uid ? 'bg-emerald-50' : 'hover:bg-slate-50'"
                >
                  <td class="px-3 py-2 text-center font-mono text-[11px] tabular-nums text-slate-400">
                    {{ (currentPage - 1) * PAGE_SIZE + offset + 1 }}
                  </td>
                  <td
                    v-for="col in activeColumns"
                    :key="col"
                    class="max-w-52 truncate px-3 py-2 text-slate-800"
                    :title="String(item.row[col] ?? '')"
                  >
                    {{ item.row[col] ?? '' }}
                  </td>
                  <td class="whitespace-nowrap px-3 py-1.5 text-right">
                    <div class="inline-flex items-center gap-1">
                      <button
                        type="button"
                        class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-primary-600 hover:bg-emerald-50 hover:text-primary-800"
                        :aria-label="tr(`แก้ไขแถวที่ ${(currentPage - 1) * PAGE_SIZE + offset + 1}`, `Edit row ${(currentPage - 1) * PAGE_SIZE + offset + 1}`)"
                        @click="openEditDrawer(item.row, $event)"
                      >
                        <Pencil class="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600"
                        :aria-label="tr(`ลบแถวที่ ${(currentPage - 1) * PAGE_SIZE + offset + 1}`, `Delete row ${(currentPage - 1) * PAGE_SIZE + offset + 1}`)"
                        @click="handleDeleteRecord(item.row)"
                      >
                        <Trash2 class="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Pagination -->
          <div v-if="totalPages > 1" class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span class="tabular-nums">{{ tr(`หน้า ${currentPage} จาก ${totalPages}`, `Page ${currentPage} of ${totalPages}`) }}</span>
            <div class="flex items-center gap-1.5">
              <button type="button" class="btn-ghost min-h-9 px-3 py-1" :disabled="currentPage <= 1" @click="currentPage = Math.max(1, currentPage - 1)">
                <ChevronLeft class="size-4" aria-hidden="true" />
                <span>{{ tr('ก่อนหน้า', 'Prev') }}</span>
              </button>
              <button type="button" class="btn-ghost min-h-9 px-3 py-1" :disabled="currentPage >= totalPages" @click="currentPage = Math.min(totalPages, currentPage + 1)">
                <span>{{ tr('ถัดไป', 'Next') }}</span>
                <ChevronRight class="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </template>

    <!-- =====================================================================
         TAB 3: ประวัติการแก้ไขและการกู้คืนเวอร์ชัน (HISTORY & RECOVERY)
         ===================================================================== -->
    <template v-else-if="activeTab === 'history'">
      <div class="grid gap-5 lg:grid-cols-12">
        <!-- Activity Timeline -->
        <section class="card space-y-4 lg:col-span-7">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-slate-900">{{ tr('ประวัติการแก้ไข', 'Activity History') }}</h2>
            <span class="text-xs text-slate-500 tabular-nums">
              {{ tr(`${dataset.activityHistory.length} รายการ`, `${dataset.activityHistory.length} entries`) }}
            </span>
          </div>

          <div v-if="groupedHistory.length === 0" class="rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-500">
            {{ tr('ยังไม่มีประวัติการเปลี่ยนแปลงในชุดข้อมูลนี้', 'No history entries recorded yet.') }}
          </div>

          <div v-else class="space-y-4">
            <div v-for="grp in groupedHistory" :key="grp.dateLabel" class="space-y-2">
              <p class="text-xs font-bold text-slate-500">{{ grp.dateLabel }}</p>
              <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white text-xs">
                <li v-for="item in grp.items" :key="item.id" class="space-y-1 px-3.5 py-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <span class="font-mono text-[11px] tabular-nums text-slate-400">{{ formatTimeShort(item.timestamp) }}</span>
                      <span class="font-semibold text-slate-900">{{ tr(item.summaryTh, item.summaryEn) }}</span>
                    </div>
                    <span v-if="item.version" class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      v{{ item.version }}
                    </span>
                  </div>
                  <p v-if="item.previousValue || item.newValue" class="pl-12 font-mono text-[11px] text-slate-600">
                    <span v-if="item.previousValue" class="text-red-700 line-through">{{ item.previousValue }}</span>
                    <span v-if="item.previousValue && item.newValue" class="mx-1 text-slate-400">→</span>
                    <span v-if="item.newValue" class="font-semibold text-emerald-800">{{ item.newValue }}</span>
                  </p>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <!-- Version Snapshots & Recovery -->
        <section class="card space-y-4 lg:col-span-5">
          <div>
            <h2 class="text-sm font-bold text-slate-900">{{ tr('เวอร์ชันที่สามารถกู้คืนได้', 'Recoverable Versions') }}</h2>
            <p class="mt-0.5 text-xs text-slate-500">
              {{ tr('ก่อนกู้คืน ระบบจะสำรองเวอร์ชันปัจจุบันไว้ให้เสมอเพื่อป้องกันข้อมูลสูญหาย', 'Your current version is preserved automatically before any restore.') }}
            </p>
          </div>

          <ul v-if="dataset.versionSnapshots.length > 0" class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white text-xs">
            <li v-for="rev in dataset.versionSnapshots" :key="rev.id" class="flex items-center justify-between gap-2 px-3.5 py-3">
              <div class="min-w-0 flex-1">
                <p class="font-bold text-slate-900">
                  v{{ rev.version }}
                  <span class="ml-1 font-normal text-slate-500">· {{ rev.note }}</span>
                </p>
                <p class="text-[11px] text-slate-500">
                  {{ rev.savedAt ? new Date(rev.savedAt).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '' }}
                  <span v-if="rev.counts?.sections !== undefined"> · {{ rev.counts.sections }} {{ tr('ตอนเรียน', 'sections') }}</span>
                </p>
              </div>
              <button type="button" class="btn-ghost min-h-9 shrink-0 px-3 py-1 text-xs" @click="handleRestoreRevision(rev)">
                <RotateCcw class="size-3.5" aria-hidden="true" />
                <span>{{ tr('กู้คืน', 'Restore') }}</span>
              </button>
            </li>
          </ul>
          <p v-else class="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
            {{ tr('ยังไม่มีเวอร์ชันก่อนหน้า เมื่อมีการแก้ไขหรือบันทึกซ้ำ เวอร์ชันเดิมจะถูกเก็บไว้ที่นี่', 'No previous versions yet. Snapshots are created automatically as you edit and save.') }}
          </p>
        </section>
      </div>
    </template>

    <!-- =====================================================================
         TAB 4: คลังข้อมูลและจัดการภาคเรียน (DATA LIBRARY — Always accessible!)
         ===================================================================== -->
    <template v-else>
      <section class="card space-y-4">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 class="text-base font-bold text-slate-900">{{ tr('คลังข้อมูลและภาคเรียน', 'Data Library & Semesters') }}</h2>
            <p class="text-xs text-slate-500">
              {{ tr('เปิดใช้งาน เปลี่ยนชื่อ ทำสำเนา สร้างภาคเรียนใหม่จากข้อมูลเดิม หรือสำรองเป็นไฟล์ JSON', 'Open, rename, duplicate, create new semesters from previous data, or export JSON backups.') }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              v-if="dataset.hasAnyData"
              type="button"
              class="btn-ghost min-h-10 px-3.5 py-2 text-xs"
              @click="showSaveBox = !showSaveBox; saveNameInput = dataset.datasetName || dataset.workspaceLabel"
            >
              <Save class="size-4" aria-hidden="true" />
              <span>{{ tr('บันทึกชุดปัจจุบัน', 'Save current') }}</span>
            </button>

            <button
              type="button"
              class="btn min-h-10 px-4 py-2 text-xs"
              :disabled="!dataset.hasAnyData && !hasSavedDatasets"
              @click="newSemesterOpen = true"
            >
              <CalendarPlus class="size-4" aria-hidden="true" />
              <span>{{ tr('สร้างภาคเรียนใหม่', 'New semester') }}</span>
            </button>
          </div>
        </div>

        <!-- Inline Save Current Dataset Form -->
        <form v-if="showSaveBox && dataset.hasAnyData" class="flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 sm:flex-row sm:items-center" @submit.prevent="handleSaveNewSnapshot">
          <input
            v-model="saveNameInput"
            type="text"
            :placeholder="tr('ตั้งชื่อชุดข้อมูล เช่น ภาคเรียนที่ 1/2569', 'Dataset name e.g. Semester 1/2026')"
            class="min-h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
          />
          <div class="flex items-center gap-2">
            <button type="submit" class="btn min-h-10 px-4 text-xs" :disabled="!saveNameInput.trim()">
              {{ tr('บันทึก', 'Save') }}
            </button>
            <button type="button" class="btn-ghost min-h-10 px-3 text-xs" @click="showSaveBox = false">
              {{ tr('ยกเลิก', 'Cancel') }}
            </button>
          </div>
        </form>

        <!-- Library Filter & Backup Actions -->
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2">
            <label v-if="archivedCount > 0" class="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-600">
              <input v-model="showArchived" type="checkbox" />
              <span>{{ tr(`แสดงที่จัดเก็บแล้ว (${archivedCount})`, `Show archived (${archivedCount})`) }}</span>
            </label>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button v-if="dataset.hasAnyData" type="button" class="btn-ghost min-h-9 px-3 py-1 text-xs" @click="handleExportJsonBackup">
              <Download class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ดาวน์โหลดสำรอง (.JSON)', 'Download backup') }}</span>
            </button>
            <button type="button" class="btn-ghost min-h-9 px-3 py-1 text-xs" @click="backupInputRef?.click()">
              <FileJson class="size-3.5" aria-hidden="true" />
              <span>{{ tr('กู้คืนจากไฟล์สำรอง', 'Restore backup') }}</span>
            </button>
            <input ref="backupInputRef" type="file" accept=".json,application/json" class="hidden" @change="handleRestoreJsonBackup" />
          </div>
        </div>

        <!-- Saved Datasets List -->
        <div v-if="visibleLibraryDatasets.length === 0" class="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-500">
          {{ tr('ยังไม่มีชุดข้อมูลที่บันทึกไว้ในคลัง — กด "บันทึกชุดปัจจุบัน" ด้านบนเพื่อเก็บไว้ใช้ในครั้งถัดไป', 'No saved datasets yet. Save your active dataset above to reuse it anytime.') }}
        </div>

        <ul v-else class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          <li
            v-for="item in visibleLibraryDatasets"
            :key="item.id"
            class="flex flex-col gap-3 px-4 py-3.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            :class="dataset.activeSavedId === item.id ? 'bg-emerald-50' : ''"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <p class="truncate text-sm font-bold text-slate-900">{{ item.name }}</p>
                <span
                  v-if="dataset.activeSavedId === item.id"
                  class="rounded-full bg-primary-700 px-2 py-0.5 text-[10px] font-bold text-white"
                >
                  {{ tr('ใช้งานอยู่', 'Active') }}
                </span>
                <span
                  v-if="item.archived"
                  class="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                >
                  {{ tr('จัดเก็บแล้ว', 'Archived') }}
                </span>
                <span
                  class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  :class="item.backendId ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'"
                >
                  <Cloud v-if="item.backendId" class="size-3" aria-hidden="true" />
                  <HardDrive v-else class="size-3" aria-hidden="true" />
                  <span>{{ item.backendId ? 'Cloud' : tr('ในเครื่อง', 'Local') }}</span>
                </span>
              </div>
              <p class="text-slate-600">
                <span v-if="item.semester">{{ item.semester }} · </span>
                {{ formatSavedMeta(item) }}
                <span v-if="item.savedAt"> · {{ item.savedAt }}</span>
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                class="min-h-9 px-3.5 py-1.5 text-xs"
                :class="dataset.activeSavedId === item.id ? 'btn-ghost' : 'btn'"
                :disabled="loadingDatasetId === item.id"
                @click="handleOpenDataset(item)"
              >
                {{ loadingDatasetId === item.id ? tr('กำลังเปิด...', 'Opening...') : tr('เปิด', 'Open') }}
              </button>
              <button
                type="button"
                class="btn-ghost min-h-9 px-2.5 py-1.5 text-xs"
                :aria-label="tr(`เปลี่ยนชื่อ ${item.name}`, `Rename ${item.name}`)"
                @click="openRenameModal(item)"
              >
                <Pencil class="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="btn-ghost min-h-9 px-2.5 py-1.5 text-xs"
                :aria-label="tr(`ทำสำเนา ${item.name}`, `Duplicate ${item.name}`)"
                @click="handleDuplicateDataset(item)"
              >
                <Copy class="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="btn-ghost min-h-9 px-2.5 py-1.5 text-xs"
                :aria-label="item.archived ? tr(`เลิกจัดเก็บ ${item.name}`, `Unarchive ${item.name}`) : tr(`จัดเก็บ ${item.name}`, `Archive ${item.name}`)"
                @click="handleToggleArchive(item)"
              >
                <Archive class="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600"
                :aria-label="tr(`ลบ ${item.name}`, `Delete ${item.name}`)"
                @click="handleDeleteSaved(item)"
              >
                <Trash2 class="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </li>
        </ul>
      </section>
    </template>

    <!-- Accessible Side Drawer for Record Editing + Related Data -->
    <RecordEditDrawer
      ref="drawerRef"
      :open="drawerOpen"
      :mode="drawerMode"
      :table-key="activeTableKey"
      :record="drawerRecord"
      :tables="dataset.tables"
      :active-schedule="schedule.activeSchedule"
      @close="requestCloseDrawer"
      @save="handleDrawerSave"
      @dirty-change="(val) => (drawerDirty = val)"
    />

    <!-- Selective Copy New Semester Modal -->
    <NewSemesterModal
      :open="newSemesterOpen"
      @close="newSemesterOpen = false"
      @created="handleSemesterCreated"
    />

    <!-- Rename Dataset Modal -->
    <dialog
      ref="renameDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @cancel.prevent="closeRenameModal"
      @click="(e) => e.target === renameDialogRef && closeRenameModal()"
    >
      <form class="space-y-4 p-6" @submit.prevent="confirmRename">
        <h2 class="text-base font-bold text-slate-900">{{ tr('เปลี่ยนชื่อชุดข้อมูล', 'Rename dataset') }}</h2>
        <input
          v-model="renameInput"
          type="text"
          :aria-label="tr('ชื่อชุดข้อมูลใหม่', 'New dataset name')"
          class="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
        />
        <div class="flex justify-end gap-2">
          <button type="button" class="btn-ghost min-h-10 px-4 text-xs" @click="closeRenameModal">{{ tr('ยกเลิก', 'Cancel') }}</button>
          <button type="submit" class="btn min-h-10 px-4 text-xs" :disabled="!renameInput.trim()">{{ tr('บันทึกชื่อ', 'Save name') }}</button>
        </div>
      </form>
    </dialog>

    <!-- 3-Way Unsaved Changes Confirmation Dialog -->
    <dialog
      ref="unsavedDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @cancel.prevent="finishUnsavedDecision('continue')"
      @click="(e) => e.target === unsavedDialogRef && finishUnsavedDecision('continue')"
    >
      <div class="space-y-4 p-6">
        <div class="flex items-start gap-3">
          <div class="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
            <AlertTriangle class="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 class="text-base font-bold text-slate-900">{{ tr('มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก', 'Unsaved changes') }}</h2>
            <p class="mt-1 text-sm text-slate-600">{{ tr('ต้องการบันทึกก่อนดำเนินการต่อหรือไม่?', 'Do you want to save before continuing?') }}</p>
          </div>
        </div>
        <div class="flex flex-wrap justify-end gap-2 pt-2">
          <button type="button" class="btn-ghost min-h-10 px-3.5 text-xs" @click="finishUnsavedDecision('continue')">{{ tr('แก้ไขต่อ', 'Continue editing') }}</button>
          <button type="button" class="inline-flex min-h-10 cursor-pointer items-center rounded-xl border border-red-200 bg-white px-3.5 text-xs font-semibold text-red-700" @click="finishUnsavedDecision('discard')">{{ tr('ไม่บันทึก', 'Discard') }}</button>
          <button type="button" class="btn min-h-10 px-4 text-xs" @click="finishUnsavedDecision('save')">{{ tr('บันทึก', 'Save') }}</button>
        </div>
      </div>
    </dialog>

    <ActionModal ref="modalRef" />
  </div>
</template>
