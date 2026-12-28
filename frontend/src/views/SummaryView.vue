<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-vue-next'
import RecordDetailsDrawer from '../components/RecordDetailsDrawer.vue'
import { isEn, tr } from '../lib/preferences'
import { TABLE_SCHEMA_MAP } from '../lib/schema'
import {
  buildLookupMaps,
  computeDatasetSummaryCounts,
  computeReadOnlyRecordDetails,
  describeRecord,
  formatCellDisplay,
  getContextualFilterDefs,
  getFieldLabel,
  getSearchPlaceholder,
  getTableFriendlyLabel,
  NUMERIC_COLUMNS,
  PRIMARY_TABLE_KEYS,
  searchAcrossAllTables,
  SECONDARY_TABLE_KEYS,
  TABLE_GROUPS,
  TABLE_PRIMARY_COLUMNS,
} from '../lib/summaryUtils'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const PAGE_SIZE = 20

const dataset = useDatasetStore()
const schedule = useScheduleStore()

// =============================================================================
// ISOLATED READ-ONLY VIEWING STATE (Never mutates active dataset or schedule!)
// =============================================================================
const selectedViewDatasetId = ref('')
const viewedDataset = shallowRef(null) // { id, datasetId, name, semester, updatedAt, version, isActiveWorkspace, tables }
const loadingDataset = ref(false)
const loadError = ref({ th: '', en: '' })
const pendingRetryId = ref('')

let loadRequestSeq = 0
let activeAbortController = null

// Table browsing state (strictly read-only derived views)
const activeTableKey = ref('students')
const moreMenuOpen = ref(false)
const moreMenuRef = ref(null)
const searchScope = ref('table') // 'table' | 'all'
const searchInput = ref('')
const debouncedSearch = ref('')
let searchDebounceTimer = null
const activeFilters = ref({}) // { [filterId]: value }
const sortColumn = ref('')
const sortDir = ref('asc') // 'asc' | 'desc'
const currentPage = ref(1)

// Read-only Record Details Drawer state
const detailsOpen = ref(false)
const selectedRecordTableKey = ref('students')
const selectedRecordRef = shallowRef(null)
let drawerReturnFocusEl = null

// Stable WeakMap UID per raw row object (no mutation of row data)
const rowUidMap = new WeakMap()
let nextRowUid = 1
function getRowUid(rowObj) {
  if (!rowObj || typeof rowObj !== 'object') return `row-${nextRowUid++}`
  const raw = toRaw(rowObj)
  let uid = rowUidMap.get(raw)
  if (!uid) {
    uid = `ro-${nextRowUid++}`
    rowUidMap.set(raw, uid)
  }
  return uid
}

// Available dataset choices for the read-only selector
const savedDatasetOptions = computed(() => dataset.savedDatasets || [])
const hasSavedDatasets = computed(() => savedDatasetOptions.value.length > 0)
const hasViewedData = computed(() => {
  if (!viewedDataset.value?.tables) return false
  return computeDatasetSummaryCounts(viewedDataset.value.tables).loadedTables > 0
})

const selectorOptions = computed(() => {
  const opts = []
  if (dataset.hasAnyData) {
    const activeName = dataset.datasetName || dataset.workspaceLabel || tr('ชุดข้อมูลปัจจุบัน', 'Current Workspace')
    opts.push({
      id: '__active__',
      label: dataset.activeSavedId
        ? `${activeName} (${tr('กำลังใช้งาน', 'Active')})`
        : `${activeName} (${tr('ชุดปัจจุบัน', 'Current')})`,
    })
  }
  for (const item of savedDatasetOptions.value) {
    // Avoid duplicating an option whose exact snapshot is already the active workspace entry
    if (dataset.hasAnyData && dataset.activeSavedId && item.id === dataset.activeSavedId) continue
    const suffix = item.archived ? ` (${tr('จัดเก็บแล้ว', 'Archived')})` : ''
    opts.push({
      id: item.id,
      label: `${item.name}${suffix}`,
    })
  }
  return opts
})

const viewedDatasetMetadata = computed(() => {
  const ds = viewedDataset.value
  if (!ds) return null
  const updatedDate = ds.updatedAt ? new Date(ds.updatedAt) : null
  const validDate = updatedDate && !Number.isNaN(updatedDate.getTime()) ? updatedDate : null
  const updatedText = validDate
    ? validDate.toLocaleString(isEn.value ? 'en-GB' : 'th-TH', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''
  return {
    name: ds.name || ds.semester || tr('ชุดข้อมูล', 'Dataset'),
    semester: ds.semester || '',
    updatedText,
    isActiveWorkspace: Boolean(ds.isActiveWorkspace),
    isHistorical: Boolean(!ds.isActiveWorkspace && dataset.hasAnyData),
  }
})

// Cached counts & lookups computed once per viewedDataset change
const viewedCounts = computed(() => computeDatasetSummaryCounts(viewedDataset.value?.tables))
const viewedLookups = computed(() => buildLookupMaps(viewedDataset.value?.tables))

// Ensure related schedule belongs strictly to the currently viewed dataset + matching version!
const matchingScheduleForViewed = computed(() => {
  const ds = viewedDataset.value
  if (!ds) return null

  const active = schedule.activeSchedule
  if (ds.isActiveWorkspace && schedule.hasValidResult && active?.entries?.length) {
    return active
  }

  if (
    active?.entries?.length &&
    ds.datasetId &&
    active.datasetId === ds.datasetId &&
    (!ds.version || !active.datasetVersion || Number(active.datasetVersion) === Number(ds.version))
  ) {
    return active
  }

  const savedList = schedule.savedSchedules || []
  const matchedSaved = savedList.find(
    (s) =>
      s?.entries?.length &&
      ds.datasetId &&
      s.datasetId === ds.datasetId &&
      (!ds.version || !s.datasetVersion || Number(s.datasetVersion) === Number(ds.version)),
  )
  return matchedSaved || null
})

// Compact 5-column academic overview statistics strip (clickable -> switches table view only)
const overviewMetrics = computed(() => [
  { key: 'students', label: tr('นักศึกษา', 'Students'), value: viewedCounts.value.students },
  { key: 'teachers', label: tr('ครูผู้สอน', 'Teachers'), value: viewedCounts.value.teachers },
  { key: 'rooms', label: tr('ห้องเรียน', 'Rooms'), value: viewedCounts.value.rooms },
  { key: 'subjects', label: tr('รายวิชา', 'Subjects'), value: viewedCounts.value.subjects },
  { key: 'groups', label: tr('กลุ่มเรียน', 'Groups'), value: viewedCounts.value.groups },
])

const isSecondaryTableActive = computed(() => SECONDARY_TABLE_KEYS.includes(activeTableKey.value))

// Active viewed table columns & derived rows (NEVER mutates source arrays!)
const activeTable = computed(
  () => viewedDataset.value?.tables?.[activeTableKey.value] || { loaded: false, columns: [], rows: [] },
)

const visibleColumns = computed(() => {
  const preferred = TABLE_PRIMARY_COLUMNS[activeTableKey.value]
  if (preferred?.length) return preferred
  return TABLE_SCHEMA_MAP[activeTableKey.value]?.columns || activeTable.value.columns || []
})

const contextualFilterDefs = computed(() =>
  getContextualFilterDefs(activeTableKey.value, viewedDataset.value?.tables, viewedLookups.value),
)

const activeFilterCount = computed(() =>
  Object.values(activeFilters.value).filter((v) => String(v || '').trim() !== '').length,
)

const hasAnyActiveFilter = computed(
  () => Boolean(searchInput.value.trim()) || activeFilterCount.value > 0 || Boolean(sortColumn.value),
)

const rawTableRows = computed(() =>
  (activeTable.value.rows || []).map((row) => ({
    uid: getRowUid(row),
    row,
  })),
)

const filteredAndSortedRows = computed(() => {
  const tableKey = activeTableKey.value
  const lookups = viewedLookups.value
  const allCols = TABLE_SCHEMA_MAP[tableKey]?.columns || visibleColumns.value
  const defs = contextualFilterDefs.value
  const filters = activeFilters.value
  const q = searchScope.value === 'table' ? debouncedSearch.value.trim().toLowerCase() : ''

  // Always derive a fresh array — never sort in place on store/viewed arrays
  let result = rawTableRows.value.filter(({ row }) => {
    for (const def of defs) {
      const selected = filters[def.id]
      if (selected && !def.match(row, selected)) return false
    }
    if (!q) return true
    if (allCols.some((col) => String(row?.[col] ?? '').toLowerCase().includes(q))) return true
    return visibleColumns.value.some((col) =>
      formatCellDisplay(tableKey, col, row, lookups).toLowerCase().includes(q),
    )
  })

  if (sortColumn.value) {
    const col = sortColumn.value
    const dir = sortDir.value === 'asc' ? 1 : -1
    const isNumeric = NUMERIC_COLUMNS.has(col)
    result = [...result].sort((a, b) => {
      if (isNumeric) {
        const an = Number(a.row?.[col])
        const bn = Number(b.row?.[col])
        if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * dir
      }
      const av = formatCellDisplay(tableKey, col, a.row, lookups)
      const bv = formatCellDisplay(tableKey, col, b.row, lookups)
      return av.localeCompare(bv, 'th') * dir
    })
  }
  return result
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredAndSortedRows.value.length / PAGE_SIZE)))

const safeCurrentPage = computed(() => Math.min(Math.max(1, currentPage.value), totalPages.value))

const pagedRows = computed(() => {
  const start = (safeCurrentPage.value - 1) * PAGE_SIZE
  return filteredAndSortedRows.value.slice(start, start + PAGE_SIZE)
})

const pageRangeInfo = computed(() => {
  const total = filteredAndSortedRows.value.length
  if (total === 0) return { start: 0, end: 0, total: 0 }
  const start = (safeCurrentPage.value - 1) * PAGE_SIZE + 1
  const end = Math.min(total, safeCurrentPage.value * PAGE_SIZE)
  return { start, end, total }
})

// Compact page number list (e.g. [1, 2, 3, '...', 12])
const paginationItems = computed(() => {
  const total = totalPages.value
  const cur = safeCurrentPage.value
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1)
  }
  const pages = [1]
  if (cur > 3) pages.push('ellipsis-left')
  const start = Math.max(2, cur - 1)
  const end = Math.min(total - 1, cur + 1)
  for (let p = start; p <= end; p += 1) pages.push(p)
  if (cur < total - 2) pages.push('ellipsis-right')
  pages.push(total)
  return pages
})

// Global cross-table search results (active only when scope === 'all')
const globalSearchResults = computed(() => {
  if (searchScope.value !== 'all') return { totalMatches: 0, groups: [] }
  return searchAcrossAllTables(viewedDataset.value?.tables, debouncedSearch.value, 6, viewedLookups.value)
})

// Computed read-only details payload for RecordDetailsDrawer
const selectedRecordDetails = computed(() => {
  if (!detailsOpen.value || !selectedRecordRef.value || !viewedDataset.value?.tables) return null
  return computeReadOnlyRecordDetails(
    selectedRecordTableKey.value,
    selectedRecordRef.value,
    viewedDataset.value.tables,
    matchingScheduleForViewed.value,
    viewedLookups.value,
  )
})

// Screen-reader polite status announcement
const searchAnnouncement = computed(() => {
  if (!hasViewedData.value) return ''
  if (searchScope.value === 'all' && debouncedSearch.value.trim()) {
    return tr(
      `พบผลการค้นหาทั้งหมด ${globalSearchResults.value.totalMatches.toLocaleString()} รายการในทั้ง 9 ตาราง`,
      `Found ${globalSearchResults.value.totalMatches.toLocaleString()} matches across all 9 tables`,
    )
  }
  return tr(
    `แสดง ${getTableFriendlyLabel(activeTableKey.value)} ${filteredAndSortedRows.value.length.toLocaleString()} รายการ`,
    `Showing ${filteredAndSortedRows.value.length.toLocaleString()} records in ${getTableFriendlyLabel(activeTableKey.value)}`,
  )
})

// =============================================================================
// READ-ONLY DATASET RETRIEVAL (Race-safe, preserves existing view on error!)
// =============================================================================
async function loadDatasetForViewing(targetId) {
  if (!targetId) {
    viewedDataset.value = null
    selectedViewDatasetId.value = ''
    loadError.value = { th: '', en: '' }
    return
  }

  if (activeAbortController) {
    activeAbortController.abort()
  }
  activeAbortController = new AbortController()
  const requestId = ++loadRequestSeq

  loadingDataset.value = true
  loadError.value = { th: '', en: '' }
  pendingRetryId.value = targetId

  try {
    const result = await dataset.fetchDatasetForReadOnlyView(targetId, {
      signal: activeAbortController.signal,
    })
    // Ignore stale async responses if user selected another dataset in the meantime
    if (requestId !== loadRequestSeq) return

    viewedDataset.value = result
    selectedViewDatasetId.value = targetId
    pendingRetryId.value = ''
    closeDetailsDrawer(false)
    currentPage.value = 1
    // If current table is empty in this dataset, land on the first populated table so real data appears immediately
    if ((result.tables?.[activeTableKey.value]?.rows?.length || 0) === 0) {
      const firstPopulated = [...PRIMARY_TABLE_KEYS, ...SECONDARY_TABLE_KEYS].find(
        (k) => (result.tables?.[k]?.rows?.length || 0) > 0,
      )
      if (firstPopulated) {
        activeTableKey.value = firstPopulated
        activeFilters.value = {}
        sortColumn.value = ''
      }
    }
  } catch (err) {
    if (requestId !== loadRequestSeq) return
    if (err?.code === 'TIMEOUT' && activeAbortController?.signal?.aborted) return
    // Preserve previously displayed valid viewedDataset on retrieval failure!
    loadError.value = {
      th: 'ไม่สามารถโหลดข้อมูลได้ในขณะนี้ กรุณาลองอีกครั้ง',
      en: 'Unable to load this dataset right now. Please try again.',
    }
  } finally {
    if (requestId === loadRequestSeq) {
      loadingDataset.value = false
    }
  }
}

function handleDatasetSelectChange(event) {
  const nextId = event.target?.value || ''
  if (!nextId || nextId === selectedViewDatasetId.value) return
  loadDatasetForViewing(nextId)
}

function handleRetryLoad() {
  const idToTry = pendingRetryId.value || selectedViewDatasetId.value || (dataset.hasAnyData ? '__active__' : '')
  if (idToTry) loadDatasetForViewing(idToTry)
}

function selectTable(tableKey) {
  moreMenuOpen.value = false
  if (activeTableKey.value === tableKey) return
  activeTableKey.value = tableKey
  activeFilters.value = {}
  sortColumn.value = ''
  sortDir.value = 'asc'
  currentPage.value = 1
}

function handleMobileTableSelect(event) {
  const key = event.target?.value
  if (key) selectTable(key)
}

function setFilterValue(filterId, value) {
  activeFilters.value = {
    ...activeFilters.value,
    [filterId]: value,
  }
  currentPage.value = 1
}

function clearAllFilters() {
  searchInput.value = ''
  debouncedSearch.value = ''
  activeFilters.value = {}
  sortColumn.value = ''
  sortDir.value = 'asc'
  currentPage.value = 1
}

function toggleSort(col) {
  if (sortColumn.value === col) {
    if (sortDir.value === 'asc') {
      sortDir.value = 'desc'
    } else {
      sortColumn.value = ''
      sortDir.value = 'asc'
    }
  } else {
    sortColumn.value = col
    sortDir.value = 'asc'
  }
  currentPage.value = 1
}

function getAriaSort(col) {
  if (sortColumn.value !== col) return 'none'
  return sortDir.value === 'asc' ? 'ascending' : 'descending'
}

function openRecordDetails(tableKey, rowObj, event) {
  drawerReturnFocusEl = event?.currentTarget || document.activeElement || null
  selectedRecordTableKey.value = tableKey
  selectedRecordRef.value = rowObj
  detailsOpen.value = true
}

function openGlobalMatchDetails(match, event) {
  openRecordDetails(match.tableKey, match.rowRef, event)
}

function closeDetailsDrawer(restoreFocus = true) {
  detailsOpen.value = false
  selectedRecordRef.value = null
  if (restoreFocus && drawerReturnFocusEl && document.contains(drawerReturnFocusEl)) {
    nextTick(() => drawerReturnFocusEl?.focus?.())
  }
  drawerReturnFocusEl = null
}

function getRowSummary(row) {
  return describeRecord(activeTableKey.value, row, viewedLookups.value)
}

function getTableRowCount(tableKey) {
  return viewedDataset.value?.tables?.[tableKey]?.rows?.length || 0
}

function handleDocumentPointerDown(event) {
  if (!moreMenuOpen.value) return
  if (moreMenuRef.value?.contains(event.target)) return
  moreMenuOpen.value = false
}

function handleDocumentKeydown(event) {
  if (event.key === 'Escape' && moreMenuOpen.value) {
    moreMenuOpen.value = false
  }
}

// Debounce search input cleanly (150ms)
watch(searchInput, (val) => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(() => {
    debouncedSearch.value = val
    currentPage.value = 1
  }, 150)
})

watch(searchScope, () => {
  currentPage.value = 1
})

// Keep read-only snapshot fresh if user returns after editing active workspace elsewhere
watch(
  () => dataset.datasetVersion,
  () => {
    if (selectedViewDatasetId.value === '__active__' && dataset.hasAnyData) {
      loadDatasetForViewing('__active__')
    }
  },
)

onMounted(async () => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  document.addEventListener('pointerdown', handleDocumentPointerDown)
  document.addEventListener('keydown', handleDocumentKeydown)

  // Refresh saved dataset catalog (read-only GET /datasets) without touching active workspace
  await dataset.refreshBackendDatasets()

  if (dataset.hasAnyData) {
    await loadDatasetForViewing('__active__')
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
  document.removeEventListener('keydown', handleDocumentKeydown)
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  if (activeAbortController) activeAbortController.abort()
})
</script>

<template>
  <div class="workspace mx-auto max-w-6xl space-y-6 pb-12">
    <!-- =====================================================================
         1. PAGE HEADER + DATASET SELECTOR + SUBTLE METADATA
         ===================================================================== -->
    <header class="space-y-3">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div class="min-w-0 space-y-1">
          <h1 class="text-2xl font-bold tracking-tight text-primary-900 sm:text-3xl">
            {{ tr('สรุปข้อมูล', 'Data Summary') }}
          </h1>
          <p class="text-sm text-slate-600">
            {{ tr('ดูและค้นหาข้อมูลทั้งหมดของภาคเรียนที่เลือก', 'Browse and search academic data for the selected semester.') }}
          </p>
        </div>

        <!-- Compact Dataset / Semester Selector -->
        <div v-if="selectorOptions.length > 0" class="w-full sm:w-auto sm:min-w-[260px]">
          <label for="summary-dataset-select" class="sr-only">
            {{ tr('เลือกชุดข้อมูลหรือภาคเรียน', 'Select dataset or semester') }}
          </label>
          <select
            id="summary-dataset-select"
            :value="selectedViewDatasetId"
            :disabled="loadingDataset"
            class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold leading-snug text-slate-900"
            @change="handleDatasetSelectChange"
          >
            <option v-if="!selectedViewDatasetId" value="" disabled>
              {{ tr('เลือกภาคเรียน / ชุดข้อมูล...', 'Select semester / dataset...') }}
            </option>
            <option v-for="opt in selectorOptions" :key="opt.id" :value="opt.id">
              {{ opt.label }}
            </option>
          </select>
        </div>
      </div>

      <!-- Compact Metadata Line (Last updated + Subtle Read-only Badge) -->
      <div
        v-if="viewedDatasetMetadata"
        class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500"
      >
        <span v-if="viewedDatasetMetadata.semester && viewedDatasetMetadata.semester !== viewedDatasetMetadata.name" class="font-medium text-slate-700">
          {{ viewedDatasetMetadata.semester }}
        </span>
        <span v-if="viewedDatasetMetadata.updatedText">
          {{ tr(`อัปเดตล่าสุด ${viewedDatasetMetadata.updatedText}`, `Last updated ${viewedDatasetMetadata.updatedText}`) }}
        </span>
        <span class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
          <Eye class="size-3" aria-hidden="true" />
          <span>{{ tr('ดูอย่างเดียว', 'Read-only') }}</span>
        </span>
        <span
          v-if="viewedDatasetMetadata.isHistorical"
          class="inline-flex items-center gap-2 text-slate-600"
        >
          <span>· {{ tr('กำลังดูข้อมูลย้อนหลัง (ข้อมูลปัจจุบันไม่เปลี่ยนแปลง)', 'Viewing saved dataset (active workspace unchanged)') }}</span>
          <button
            type="button"
            class="cursor-pointer font-semibold text-primary-700 hover:underline"
            @click="loadDatasetForViewing('__active__')"
          >
            {{ tr('กลับไปดูชุดปัจจุบัน', 'Back to current') }}
          </button>
        </span>
      </div>
    </header>

    <!-- =====================================================================
         LOADING FAILURE ALERT (Never wipes previously displayed valid data!)
         ===================================================================== -->
    <div
      v-if="loadError.th"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      <div class="flex items-center gap-2.5">
        <AlertCircle class="size-4 shrink-0" aria-hidden="true" />
        <span>{{ tr(loadError.th, loadError.en) }}</span>
      </div>
      <button
        type="button"
        class="btn-ghost min-h-9 border-red-200 bg-white px-3.5 py-1.5 text-xs text-red-800"
        @click="handleRetryLoad"
      >
        <RefreshCw class="size-3.5" aria-hidden="true" />
        <span>{{ tr('ลองอีกครั้ง', 'Try again') }}</span>
      </button>
    </div>

    <!-- =====================================================================
         LOADING INDICATOR (Only shown cleanly when no data is visible yet)
         ===================================================================== -->
    <section
      v-if="loadingDataset && !hasViewedData"
      class="card flex flex-col items-center justify-center gap-3 py-16 text-center text-sm text-slate-500"
      role="status"
      aria-live="polite"
    >
      <Loader2 class="size-6 animate-spin text-primary-700" aria-hidden="true" />
      <p>{{ tr('กำลังโหลดข้อมูล...', 'Loading academic data...') }}</p>
    </section>

    <!-- =====================================================================
         EMPTY STATE A: No active data AND no saved datasets
         ===================================================================== -->
    <section
      v-else-if="!hasViewedData && !hasSavedDatasets"
      class="empty-state py-14"
    >
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Database class="size-6" aria-hidden="true" />
      </div>
      <h2 class="text-lg font-bold text-slate-900">{{ tr('ยังไม่มีข้อมูล', 'No data available') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณานำเข้าข้อมูลก่อนเพื่อดูรายละเอียด', 'Import academic data first to browse records here.') }}
      </p>
      <div class="mt-5 flex justify-center">
        <RouterLink to="/upload" class="btn min-h-11 px-5 text-sm">
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data') }}</span>
        </RouterLink>
      </div>
    </section>

    <!-- =====================================================================
         EMPTY STATE B: Active workspace is empty, BUT saved datasets exist
         ===================================================================== -->
    <section
      v-else-if="!hasViewedData && hasSavedDatasets"
      class="card mx-auto max-w-xl space-y-4 p-6 text-center sm:p-8"
    >
      <div class="space-y-1">
        <h2 class="text-lg font-bold text-slate-900">
          {{ tr('เลือกชุดข้อมูลที่ต้องการดู', 'Select a dataset to view') }}
        </h2>
        <p class="text-sm text-slate-600">
          {{
            tr(
              `พบชุดข้อมูลที่บันทึกไว้ ${savedDatasetOptions.length} ชุด คุณสามารถเลือกดูข้อมูลย้อนหลังได้ทันทีโดยไม่ต้องอัปโหลดใหม่`,
              `Found ${savedDatasetOptions.length} saved dataset(s). Choose one to inspect in read-only mode.`,
            )
          }}
        </p>
      </div>

      <div class="mx-auto max-w-sm">
        <label for="empty-saved-dataset-select" class="sr-only">
          {{ tr('เลือกภาคเรียน', 'Select semester') }}
        </label>
        <select
          id="empty-saved-dataset-select"
          :value="selectedViewDatasetId"
          class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold leading-snug text-slate-900"
          @change="handleDatasetSelectChange"
        >
          <option value="" disabled>{{ tr('เลือกภาคเรียน / ชุดข้อมูล...', 'Select semester...') }}</option>
          <option v-for="item in savedDatasetOptions" :key="item.id" :value="item.id">
            {{ item.name }}{{ item.archived ? ` (${tr('จัดเก็บแล้ว', 'Archived')})` : '' }}
          </option>
        </select>
      </div>

      <p class="text-xs text-slate-500">
        {{ tr('หรือ', 'Or') }}
        <RouterLink to="/upload" class="font-semibold text-primary-700 hover:underline">
          {{ tr('ไปยังหน้านำเข้าข้อมูล', 'go to Import Data') }}
        </RouterLink>
      </p>
    </section>

    <!-- =====================================================================
         MAIN DATA-FIRST DIRECTORY VIEW (STRICTLY READ-ONLY)
         ===================================================================== -->
    <template v-else>
      <!-- 2. COMPACT ACADEMIC OVERVIEW STATISTICS STRIP -->
      <section :aria-label="tr('สถิติข้อมูลภาพรวม', 'Overview statistics')" class="space-y-2">
        <div class="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 sm:grid-cols-5">
          <button
            v-for="(m, idx) in overviewMetrics"
            :key="m.key"
            type="button"
            class="cursor-pointer bg-white px-4 py-3.5 text-left transition-colors hover:bg-emerald-50"
            :class="[
              activeTableKey === m.key ? 'border-b-2 border-primary-700 bg-emerald-50' : '',
              idx === overviewMetrics.length - 1 ? 'col-span-2 sm:col-span-1' : '',
            ]"
            @click="selectTable(m.key)"
          >
            <span class="block text-xs font-medium text-slate-500">{{ m.label }}</span>
            <span class="mt-0.5 block text-2xl font-bold tracking-tight tabular-nums text-primary-900">
              {{ m.value.toLocaleString() }}
            </span>
          </button>
        </div>

        <p class="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-slate-500 tabular-nums">
          <span>{{ tr(`ตอนเรียน ${viewedCounts.sections.toLocaleString()} ตอน`, `${viewedCounts.sections.toLocaleString()} sections`) }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ tr(`คาบเรียนรวม ${viewedCounts.totalWeeklyPeriods.toLocaleString()} คาบ/สัปดาห์`, `${viewedCounts.totalWeeklyPeriods.toLocaleString()} weekly periods`) }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ tr(`มีข้อมูล ${viewedCounts.loadedTables}/${viewedCounts.totalTables} ตาราง`, `${viewedCounts.loadedTables}/${viewedCounts.totalTables} tables loaded`) }}</span>
          <span v-if="loadingDataset" class="inline-flex items-center gap-1 font-medium text-primary-700">
            <Loader2 class="size-3 animate-spin" aria-hidden="true" />
            <span>{{ tr('กำลังสลับชุดข้อมูล...', 'Switching dataset...') }}</span>
          </span>
        </p>
      </section>

      <!-- 3. DATA DIRECTORY PANEL (TABLE NAVIGATION + SEARCH/FILTERS + TABLE + PAGINATION) -->
      <section class="card space-y-4 p-4 sm:p-5">
        <!-- Table Navigation: Mobile Select (< md) -->
        <div class="md:hidden">
          <label for="mobile-table-selector" class="sr-only">
            {{ tr('เลือกตารางข้อมูล', 'Select table') }}
          </label>
          <select
            id="mobile-table-selector"
            :value="activeTableKey"
            class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold leading-snug text-slate-900"
            @change="handleMobileTableSelect"
          >
            <optgroup v-for="grp in TABLE_GROUPS" :key="grp.id" :label="tr(grp.titleTh, grp.titleEn)">
              <option v-for="key in grp.keys" :key="key" :value="key">
                {{ getTableFriendlyLabel(key) }} ({{ getTableRowCount(key).toLocaleString() }})
              </option>
            </optgroup>
          </select>
        </div>

        <!-- Table Navigation: Compact Desktop Tabs + Accessible More Dropdown (md+) -->
        <div class="hidden items-center justify-between gap-3 border-b border-slate-200 pb-3 md:flex">
          <nav class="flex flex-wrap items-center gap-1.5" :aria-label="tr('เลือกตารางข้อมูล', 'Data tables')">
            <button
              v-for="key in PRIMARY_TABLE_KEYS"
              :key="key"
              type="button"
              class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                activeTableKey === key
                  ? 'bg-primary-700 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-primary-800'
              "
              :aria-current="activeTableKey === key ? 'true' : undefined"
              @click="selectTable(key)"
            >
              <span>{{ getTableFriendlyLabel(key) }}</span>
              <span
                class="text-[11px] tabular-nums"
                :class="activeTableKey === key ? 'text-emerald-100' : 'text-slate-500'"
              >
                {{ getTableRowCount(key).toLocaleString() }}
              </span>
            </button>

            <!-- Accessible "More" Dropdown for the 4 Scheduling Tables -->
            <div ref="moreMenuRef" class="relative">
              <button
                type="button"
                class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
                :class="
                  isSecondaryTableActive
                    ? 'bg-primary-700 text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-primary-800'
                "
                aria-haspopup="menu"
                :aria-expanded="moreMenuOpen"
                @click="moreMenuOpen = !moreMenuOpen"
              >
                <span>
                  {{ isSecondaryTableActive ? getTableFriendlyLabel(activeTableKey) : tr('อื่นๆ', 'More') }}
                </span>
                <span
                  v-if="isSecondaryTableActive"
                  class="text-[11px] tabular-nums text-emerald-100"
                >
                  {{ getTableRowCount(activeTableKey).toLocaleString() }}
                </span>
                <ChevronDown
                  class="size-3.5 transition-transform duration-150"
                  :class="{ 'rotate-180': moreMenuOpen }"
                  aria-hidden="true"
                />
              </button>

              <div
                v-if="moreMenuOpen"
                role="menu"
                :aria-label="tr('ตารางข้อมูลการจัดตารางเพิ่มเติม', 'Additional scheduling tables')"
                class="absolute left-0 top-full z-20 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
              >
                <button
                  v-for="key in SECONDARY_TABLE_KEYS"
                  :key="key"
                  type="button"
                  role="menuitem"
                  class="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors"
                  :class="
                    activeTableKey === key
                      ? 'bg-emerald-50 font-semibold text-primary-800'
                      : 'text-slate-700 hover:bg-slate-50'
                  "
                  @click="selectTable(key)"
                >
                  <span class="truncate">{{ getTableFriendlyLabel(key) }}</span>
                  <span class="shrink-0 text-[11px] tabular-nums text-slate-500">
                    {{ getTableRowCount(key).toLocaleString() }}
                  </span>
                </button>
              </div>
            </div>
          </nav>

          <p class="shrink-0 text-xs font-medium tabular-nums text-slate-500">
            {{
              tr(
                `${filteredAndSortedRows.length.toLocaleString()} รายการ`,
                `${filteredAndSortedRows.length.toLocaleString()} records`,
              )
            }}
          </p>
        </div>

        <!-- Unified Search & Contextual Filters Row (Single search bar — never two competing bars) -->
        <div class="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div class="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <!-- Scope selector -->
            <label for="summary-search-scope" class="sr-only">
              {{ tr('ขอบเขตการค้นหา', 'Search scope') }}
            </label>
            <select
              id="summary-search-scope"
              v-model="searchScope"
              class="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold leading-snug text-slate-800 sm:w-44"
            >
              <option value="table">{{ tr('ค้นหาในตารางนี้', 'In this table') }}</option>
              <option value="all">{{ tr('ค้นหาทั้ง 9 ตาราง', 'Across all 9 tables') }}</option>
            </select>

            <!-- Single Search Input (type="text" + explicit clear × button) -->
            <div class="relative flex-1">
              <Search
                class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                v-model="searchInput"
                type="text"
                :aria-label="
                  searchScope === 'all'
                    ? tr('ค้นหาข้อมูลทั้ง 9 ตาราง', 'Search across all 9 tables')
                    : getSearchPlaceholder(activeTableKey)
                "
                :placeholder="
                  searchScope === 'all'
                    ? tr('ค้นหานักศึกษา ครู ห้องเรียน หรือรหัสวิชา...', 'Search students, teachers, rooms, or subjects...')
                    : getSearchPlaceholder(activeTableKey)
                "
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-9 text-sm text-slate-900"
              />
              <button
                v-if="searchInput"
                type="button"
                class="absolute right-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                :aria-label="tr('ล้างคำค้นหา', 'Clear search')"
                @click="searchInput = ''; debouncedSearch = ''"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <!-- Contextual Table Filters (Shown in table scope when real filter options exist) -->
          <div v-if="searchScope === 'table'" class="flex flex-wrap items-center gap-2">
            <template v-for="def in contextualFilterDefs" :key="def.id">
              <label :for="`filter-${activeTableKey}-${def.id}`" class="sr-only">
                {{ def.label }}
              </label>
              <select
                :id="`filter-${activeTableKey}-${def.id}`"
                :value="activeFilters[def.id] || ''"
                class="max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-medium leading-snug text-slate-800 sm:max-w-[190px]"
                @change="setFilterValue(def.id, $event.target.value)"
              >
                <option value="">{{ tr(`${def.label}: ทั้งหมด`, `${def.label}: All`) }}</option>
                <option v-for="opt in def.options" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
            </template>

            <button
              v-if="hasAnyActiveFilter"
              type="button"
              class="btn-ghost min-h-10 px-3 py-2 text-xs"
              @click="clearAllFilters"
            >
              <Filter class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ล้างตัวกรอง', 'Reset filters') }}</span>
            </button>
          </div>
        </div>

        <!-- Screen-Reader Live Announcement -->
        <p class="sr-only" role="status" aria-live="polite">{{ searchAnnouncement }}</p>

        <!-- =================================================================
             GLOBAL SEARCH RESULTS VIEW (When scope === 'all' & query entered)
             ================================================================= -->
        <div v-if="searchScope === 'all' && debouncedSearch.trim()" class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <p class="font-semibold text-slate-800">
              {{
                tr(
                  `ผลการค้นหา '${debouncedSearch.trim()}' (${globalSearchResults.totalMatches.toLocaleString()} รายการ)`,
                  `Search results for '${debouncedSearch.trim()}' (${globalSearchResults.totalMatches.toLocaleString()})`,
                )
              }}
            </p>
            <button
              type="button"
              class="cursor-pointer font-semibold text-primary-700 hover:underline"
              @click="searchScope = 'table'"
            >
              {{ tr('กลับไปดูแบบตาราง', 'Back to table view') }}
            </button>
          </div>

          <div
            v-if="globalSearchResults.groups.length === 0"
            class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500"
          >
            <p>{{ tr('ไม่พบข้อมูลที่ตรงกับคำค้นหา', 'No records match your search.') }}</p>
            <button
              type="button"
              class="btn-ghost mt-3 min-h-9 px-3.5 text-xs"
              @click="clearAllFilters"
            >
              {{ tr('ล้างตัวกรอง', 'Clear search') }}
            </button>
          </div>

          <div v-else class="grid gap-3 md:grid-cols-2">
            <section
              v-for="grp in globalSearchResults.groups"
              :key="grp.tableKey"
              class="overflow-hidden rounded-xl border border-slate-200 bg-white"
            >
              <div class="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2">
                <h2 class="text-xs font-bold text-primary-900">
                  {{ getTableFriendlyLabel(grp.tableKey) }}
                </h2>
                <span class="text-[11px] font-semibold tabular-nums text-slate-500">
                  {{ tr(`${grp.total.toLocaleString()} รายการ`, `${grp.total.toLocaleString()} found`) }}
                </span>
              </div>
              <ul class="divide-y divide-slate-100">
                <li v-for="(m, idx) in grp.items" :key="idx">
                  <button
                    type="button"
                    class="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-emerald-50"
                    @click="openGlobalMatchDetails(m, $event)"
                  >
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-semibold text-slate-900">{{ m.primary }}</p>
                      <p v-if="m.secondary" class="truncate text-xs text-slate-500">{{ m.secondary }}</p>
                    </div>
                    <ChevronRight class="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                  </button>
                </li>
              </ul>
            </section>
          </div>
        </div>

        <!-- =================================================================
             READ-ONLY TABLE & MOBILE LIST (Default Directory View)
             ================================================================= -->
        <template v-else>
          <!-- Empty Table / Empty Filtered Results -->
          <div
            v-if="filteredAndSortedRows.length === 0"
            class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-12 text-center"
          >
            <template v-if="hasAnyActiveFilter && rawTableRows.length > 0">
              <p class="text-sm font-semibold text-slate-700">
                {{ tr('ไม่พบข้อมูลที่ตรงกับคำค้นหา', 'No records match your search or filters.') }}
              </p>
              <button
                type="button"
                class="btn-ghost mt-3 min-h-10 px-4 text-xs"
                @click="clearAllFilters"
              >
                {{ tr('ล้างตัวกรอง', 'Clear filters') }}
              </button>
            </template>
            <template v-else>
              <p class="text-sm font-medium text-slate-600">
                {{
                  tr(
                    `ยังไม่มีข้อมูล${getTableFriendlyLabel(activeTableKey)}ในชุดข้อมูลนี้`,
                    `No ${getTableFriendlyLabel(activeTableKey).toLowerCase()} records in this dataset.`,
                  )
                }}
              </p>
            </template>
          </div>

          <template v-else>
            <!-- MOBILE COMPACT RECORD LIST (< md) -->
            <ul class="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white md:hidden">
              <li v-for="item in pagedRows" :key="item.uid">
                <button
                  type="button"
                  class="flex min-h-[58px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-emerald-50"
                  @click="openRecordDetails(activeTableKey, item.row, $event)"
                >
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-semibold text-slate-900">
                      {{ getRowSummary(item.row).primary }}
                    </p>
                    <p v-if="getRowSummary(item.row).secondary" class="mt-0.5 truncate text-xs text-slate-500">
                      {{ getRowSummary(item.row).secondary }}
                    </p>
                  </div>
                  <ChevronRight class="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                </button>
              </li>
            </ul>

            <!-- DESKTOP CLEAN READ-ONLY DATA TABLE (md+) -->
            <div class="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
              <table class="font-table w-full border-collapse text-left text-sm">
                <thead class="sticky top-0 z-10 bg-slate-50">
                  <tr class="border-b border-slate-200">
                    <th scope="col" class="w-14 px-3.5 py-3 text-center text-xs font-semibold text-slate-500">
                      {{ tr('ลำดับ', '#') }}
                    </th>
                    <th
                      v-for="col in visibleColumns"
                      :key="col"
                      scope="col"
                      :aria-sort="getAriaSort(col)"
                      class="whitespace-nowrap px-3.5 py-3"
                    >
                      <button
                        type="button"
                        class="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-slate-700 hover:text-primary-800"
                        @click="toggleSort(col)"
                      >
                        <span>{{ getFieldLabel(col) }}</span>
                        <ArrowUp v-if="sortColumn === col && sortDir === 'asc'" class="size-3.5 text-primary-700" aria-hidden="true" />
                        <ArrowDown v-else-if="sortColumn === col && sortDir === 'desc'" class="size-3.5 text-primary-700" aria-hidden="true" />
                        <ArrowUpDown v-else class="size-3 opacity-35" aria-hidden="true" />
                      </button>
                    </th>
                    <th scope="col" class="w-12 px-3 py-3 text-right">
                      <span class="sr-only">{{ tr('รายละเอียด', 'Details') }}</span>
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 bg-white">
                  <tr
                    v-for="(item, offset) in pagedRows"
                    :key="item.uid"
                    class="cursor-pointer transition-colors hover:bg-emerald-50"
                    @click="openRecordDetails(activeTableKey, item.row, $event)"
                  >
                    <td class="px-3.5 py-3 text-center text-xs tabular-nums text-slate-500">
                      {{ (safeCurrentPage - 1) * PAGE_SIZE + offset + 1 }}
                    </td>
                    <td
                      v-for="(col, colIdx) in visibleColumns"
                      :key="col"
                      class="max-w-[260px] truncate px-3.5 py-3 text-sm"
                      :class="[
                        colIdx === 0 ? 'font-medium text-slate-900' : 'text-slate-700',
                        NUMERIC_COLUMNS.has(col) ? 'tabular-nums' : '',
                      ]"
                      :title="formatCellDisplay(activeTableKey, col, item.row, viewedLookups)"
                    >
                      {{ formatCellDisplay(activeTableKey, col, item.row, viewedLookups) }}
                    </td>
                    <td class="px-3 py-2 text-right">
                      <button
                        type="button"
                        class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white hover:text-primary-700"
                        :aria-label="tr(`ดูรายละเอียด ${getRowSummary(item.row).primary}`, `View details for ${getRowSummary(item.row).primary}`)"
                        @click.stop="openRecordDetails(activeTableKey, item.row, $event)"
                      >
                        <ChevronRight class="size-4" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- PAGINATION -->
            <div class="flex flex-col items-center justify-between gap-3 pt-1 text-xs text-slate-600 sm:flex-row">
              <p class="tabular-nums">
                {{
                  tr(
                    `แสดง ${pageRangeInfo.start.toLocaleString()}–${pageRangeInfo.end.toLocaleString()} จาก ${pageRangeInfo.total.toLocaleString()} รายการ`,
                    `Showing ${pageRangeInfo.start.toLocaleString()}–${pageRangeInfo.end.toLocaleString()} of ${pageRangeInfo.total.toLocaleString()} records`,
                  )
                }}
              </p>

              <nav
                v-if="totalPages > 1"
                class="flex items-center gap-1"
                :aria-label="tr('เปลี่ยนหน้าตาราง', 'Table pagination')"
              >
                <button
                  type="button"
                  class="btn-ghost min-h-9 min-w-9 px-2.5 py-1"
                  :disabled="safeCurrentPage <= 1"
                  :aria-label="tr('หน้าก่อนหน้า', 'Previous page')"
                  @click="currentPage = Math.max(1, safeCurrentPage - 1)"
                >
                  <ChevronLeft class="size-4" aria-hidden="true" />
                </button>

                <template v-for="p in paginationItems" :key="p">
                  <span v-if="typeof p !== 'number'" class="px-1.5 text-slate-400" aria-hidden="true">…</span>
                  <button
                    v-else
                    type="button"
                    class="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-lg px-2.5 text-xs font-semibold tabular-nums transition-colors"
                    :class="
                      p === safeCurrentPage
                        ? 'bg-primary-700 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-primary-800'
                    "
                    :aria-current="p === safeCurrentPage ? 'page' : undefined"
                    @click="currentPage = p"
                  >
                    {{ p }}
                  </button>
                </template>

                <button
                  type="button"
                  class="btn-ghost min-h-9 min-w-9 px-2.5 py-1"
                  :disabled="safeCurrentPage >= totalPages"
                  :aria-label="tr('หน้าถัดไป', 'Next page')"
                  @click="currentPage = Math.min(totalPages, safeCurrentPage + 1)"
                >
                  <ChevronRight class="size-4" aria-hidden="true" />
                </button>
              </nav>
            </div>
          </template>
        </template>
      </section>
    </template>

    <!-- DEDICATED STRICTLY READ-ONLY RECORD DETAILS DRAWER -->
    <RecordDetailsDrawer
      :open="detailsOpen"
      :details="selectedRecordDetails"
      @close="closeDetailsDrawer(true)"
    />
  </div>
</template>
