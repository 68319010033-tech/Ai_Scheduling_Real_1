<script setup>
import { computed, nextTick, onMounted, ref, toRaw, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  Filter,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-vue-next'
import ActionModal from '../components/ActionModal.vue'
import SavedLibraryBar from '../components/SavedLibraryBar.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { applySelectedAutoFixes, applySingleAutoFix } from '../lib/autoCorrect'
import { downloadCsvFile } from '../lib/csv'
import { tr } from '../lib/preferences'
import { CANONICAL_DAYS, CANONICAL_ROOM_TYPES, TABLE_SCHEMA_MAP, TABLE_SCHEMAS } from '../lib/schema'
import { validateDatasetTables } from '../lib/validate'
import { useAuth } from '../stores/auth'
import { useDatasetStore } from '../stores/dataset'

const PAGE_SIZE = 100
const ISSUE_BATCH_LIMIT = 15

const auth = useAuth()
const dataset = useDatasetStore()
const backendCleaning = ref(false)
const backendNotice = ref({ type: '', text: '' })

const activeTableKey = ref('sections')
const issueTab = ref('auto') // 'auto' | 'manual' | 'warnings'
const visibleIssueLimit = ref(ISSUE_BATCH_LIMIT)

// Stable selection tracking: preserves explicit deselections and never silently selects new issues
const selectedIssueKeys = ref([])
const deselectedIssueKeys = ref(new Set())
const selectionInitialized = ref(false)

const searchQuery = ref('')
const errorsOnly = ref(false)
const currentPage = ref(1)
const focusedCellKey = ref('')
const showCleansingLog = ref(false)
const showTableEditor = ref(false)
const libraryBusy = ref(false)
const libraryNotice = ref({ tone: '', th: '', en: '' })
const modalRef = ref(null)

const validation = ref({
  errors: [],
  warnings: [],
  autoFixableCount: 0,
  manualCount: 0,
  passed: false,
})

// Stable object-reference UID per row (never mutates when cells are edited or other rows are deleted!)
const rowUidMap = new WeakMap()
let nextRowUid = 1
function getRowUid(rowObj, fallback) {
  if (!rowObj || typeof rowObj !== 'object') return `row-${fallback}`
  const raw = toRaw(rowObj)
  let uid = rowUidMap.get(raw)
  if (!uid) {
    uid = `r-${nextRowUid++}`
    rowUidMap.set(raw, uid)
  }
  return uid
}

function getStableIssueKey(issue) {
  const row =
    issue.rowIndex !== null && issue.rowIndex !== undefined
      ? dataset.tables[issue.tableKey]?.rows?.[issue.rowIndex]
      : null
  const rowAnchor = row ? getRowUid(row, issue.rowIndex) : String(issue.rowIndex ?? 'table')
  return [
    issue.tableKey || '',
    rowAnchor,
    issue.column || '',
    issue.code || issue.titleEn || '',
    String(issue.suggestedValue ?? ''),
  ].join('::')
}

function getFriendlyTableName(tableKey) {
  const s = TABLE_SCHEMA_MAP[tableKey]
  if (!s) return tableKey
  const full = tr(s.labelTh, s.labelEn)
  return full.replace(/\s*\([^)]+\)\s*$/, '').trim() || full
}

function runValidation(resetSelection = false) {
  const result = validateDatasetTables(dataset.tables)
  validation.value = result
  dataset.setValidationResult(result)

  const currentAutoKeys = result.errors.filter((e) => e.autoFixable).map(getStableIssueKey)
  const currentKeySet = new Set(currentAutoKeys)

  if (resetSelection || !selectionInitialized.value) {
    deselectedIssueKeys.value = new Set()
    selectedIssueKeys.value = [...currentAutoKeys]
    selectionInitialized.value = true
  } else {
    // Preserve valid existing selections, drop resolved items, never re-select deselected or brand-new items
    selectedIssueKeys.value = selectedIssueKeys.value.filter(
      (k) => currentKeySet.has(k) && !deselectedIssueKeys.value.has(k),
    )
    // Prune resolved keys from deselected set
    const nextDeselected = new Set()
    for (const k of deselectedIssueKeys.value) {
      if (currentKeySet.has(k)) nextDeselected.add(k)
    }
    deselectedIssueKeys.value = nextDeselected
  }

  if (issueTab.value === 'auto' && result.autoFixableCount === 0) {
    if (result.manualCount > 0) issueTab.value = 'manual'
    else if (result.warnings.length > 0) issueTab.value = 'warnings'
  } else if (issueTab.value === 'manual' && result.manualCount === 0 && result.autoFixableCount > 0) {
    issueTab.value = 'auto'
  }
}

const autoFixIssues = computed(() =>
  validation.value.errors
    .filter((e) => e.autoFixable)
    .map((issue) => ({ ...issue, stableKey: getStableIssueKey(issue) })),
)

const manualIssues = computed(() =>
  validation.value.errors
    .filter((e) => !e.autoFixable)
    .map((issue) => ({ ...issue, stableKey: getStableIssueKey(issue) })),
)

const selectedAutoIssues = computed(() => {
  const sel = new Set(selectedIssueKeys.value)
  return autoFixIssues.value.filter((i) => sel.has(i.stableKey))
})

const allAutoSelected = computed(
  () => autoFixIssues.value.length > 0 && selectedAutoIssues.value.length === autoFixIssues.value.length,
)

const someAutoSelected = computed(
  () => selectedAutoIssues.value.length > 0 && selectedAutoIssues.value.length < autoFixIssues.value.length,
)

const visibleAutoIssues = computed(() => autoFixIssues.value.slice(0, visibleIssueLimit.value))
const visibleManualIssues = computed(() => manualIssues.value.slice(0, visibleIssueLimit.value))
const visibleWarnings = computed(() => validation.value.warnings.slice(0, visibleIssueLimit.value))

watch(issueTab, () => {
  visibleIssueLimit.value = ISSUE_BATCH_LIMIT
})

function toggleSingleSuggestion(stableKey, checked) {
  const nextSet = new Set(selectedIssueKeys.value)
  const nextDeselected = new Set(deselectedIssueKeys.value)
  if (checked) {
    nextSet.add(stableKey)
    nextDeselected.delete(stableKey)
  } else {
    nextSet.delete(stableKey)
    nextDeselected.add(stableKey)
  }
  selectedIssueKeys.value = Array.from(nextSet)
  deselectedIssueKeys.value = nextDeselected
}

function toggleSelectAllSuggestions(checked) {
  if (checked) {
    selectedIssueKeys.value = autoFixIssues.value.map((i) => i.stableKey)
    deselectedIssueKeys.value = new Set()
  } else {
    selectedIssueKeys.value = []
    deselectedIssueKeys.value = new Set(autoFixIssues.value.map((i) => i.stableKey))
  }
}

const errorCountByTable = computed(() => {
  const counts = {}
  for (const s of TABLE_SCHEMAS) counts[s.key] = 0
  for (const err of validation.value.errors) {
    if (counts[err.tableKey] !== undefined) counts[err.tableKey] += 1
  }
  return counts
})

const cellErrorMap = computed(() => {
  const map = new Map()
  for (const err of validation.value.errors) {
    if (err.rowIndex === null || err.rowIndex === undefined) continue
    const k = `${err.tableKey}::${err.rowIndex}::${err.column}`
    if (!map.has(k)) map.set(k, err)
  }
  return map
})

const errorRowSetForActiveTable = computed(() => {
  const set = new Set()
  for (const err of validation.value.errors) {
    if (err.tableKey === activeTableKey.value && err.rowIndex !== null && err.rowIndex !== undefined) {
      set.add(err.rowIndex)
    }
  }
  return set
})

const activeSchema = computed(() => TABLE_SCHEMAS.find((s) => s.key === activeTableKey.value) || TABLE_SCHEMAS[0])
const activeTable = computed(() => dataset.tables[activeTableKey.value])

const teacherOptions = computed(() =>
  (dataset.tables.teachers?.rows || [])
    .map((r) => ({ id: String(r.teacher_id || '').trim(), name: String(r.teacher_name || '').trim() }))
    .filter((t) => t.id),
)

const filteredRowIndices = computed(() => {
  const rows = activeTable.value?.rows || []
  const q = searchQuery.value.trim().toLowerCase()
  const errRows = errorRowSetForActiveTable.value
  const cols = activeSchema.value.columns
  const out = []

  for (let i = 0; i < rows.length; i += 1) {
    if (errorsOnly.value && !errRows.has(i)) continue
    if (q) {
      const matched = cols.some((c) => String(rows[i]?.[c] ?? '').toLowerCase().includes(q))
      if (!matched) continue
    }
    out.push(i)
  }
  return out
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredRowIndices.value.length / PAGE_SIZE)))

const pagedRowIndices = computed(() => {
  const safePage = Math.min(currentPage.value, totalPages.value)
  const start = (safePage - 1) * PAGE_SIZE
  return filteredRowIndices.value.slice(start, start + PAGE_SIZE)
})

watch([activeTableKey, searchQuery, errorsOnly], () => {
  currentPage.value = 1
})

function cellInputId(tableKey, rowIndex, col) {
  return `cell-${tableKey}-${rowIndex}-${col}`
}

function goToIssue(issue) {
  if (!issue.tableKey) return
  showTableEditor.value = true
  activeTableKey.value = issue.tableKey
  searchQuery.value = ''
  errorsOnly.value = false
  if (issue.rowIndex === null || issue.rowIndex === undefined) return

  const targetPage = Math.floor(issue.rowIndex / PAGE_SIZE) + 1
  currentPage.value = targetPage
  const col = issue.column || activeSchema.value.columns[0]
  focusedCellKey.value = `${issue.tableKey}::${issue.rowIndex}::${col}`

  nextTick(() => {
    const el = document.getElementById(cellInputId(issue.tableKey, issue.rowIndex, col))
    if (el) {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center', inline: 'center' })
      el.focus()
    }
  })
}

function handleCellEdit(rowIndex, col, value) {
  const changed = dataset.updateCell(activeTableKey.value, rowIndex, col, value, 'manual')
  if (changed) {
    runValidation(false)
  }
}

async function handleDeleteRow(rowIndex) {
  const ok = await modalRef.value?.ask(
    tr(`ต้องการลบแถวที่ ${rowIndex + 2} ออกจากตาราง ${getFriendlyTableName(activeTableKey.value)} ใช่หรือไม่?`, `Delete row ${rowIndex + 2} from ${activeTableKey.value}?`),
    tr('ลบแถว', 'Delete row'),
    { title: tr('ยืนยันการลบแถว', 'Confirm row deletion'), tone: 'danger' },
  )
  if (!ok) return
  dataset.deleteRow(activeTableKey.value, rowIndex, 'manual')
  runValidation(false)
}

function handleFixSingle(issue) {
  if (applySingleAutoFix(dataset, issue)) {
    runValidation(false)
  }
}

function handleFixSelected() {
  const chosen = selectedAutoIssues.value
  if (chosen.length === 0) return
  const res = applySelectedAutoFixes(dataset, chosen)
  if (res.applied > 0) {
    runValidation(false)
  }
}

function handleUndo() {
  if (dataset.undoLastChange()) {
    runValidation(false)
  }
}

function downloadCleansingLogCsv() {
  const columns = ['timestamp', 'table', 'sourceFile', 'row', 'column', 'previousValue', 'newValue', 'actor']
  downloadCsvFile('CLEANSING_LOG.csv', columns, dataset.cleansingLog)
}

async function handleBackendAutoClean() {
  if (!auth.backendOnline || backendCleaning.value) return
  backendCleaning.value = true
  backendNotice.value = { type: '', text: '' }
  try {
    const res = await dataset.runBackendAutoClean()
    runValidation(false)
    const count = res?.summary?.totalFixesApplied ?? 0
    backendNotice.value = {
      type: 'success',
      text: tr(`เซิร์ฟเวอร์แก้ไขข้อมูลเพิ่มเติมสำเร็จ ${count} รายการ`, `Server repair applied ${count} fix(es).`),
    }
  } catch {
    backendNotice.value = {
      type: 'error',
      text: tr('ไม่สามารถเชื่อมต่อระบบช่วยแก้ไขอัตโนมัติได้ กรุณาลองใหม่หรือแก้ไขด้วยตนเอง', 'Server auto-repair is temporarily unavailable. Please retry or edit manually.'),
    }
  } finally {
    backendCleaning.value = false
  }
}

const validatedLibraryItems = computed(() =>
  (dataset.savedDatasets || []).map((item) => {
    const isValidated = Boolean(item.validated === true || (item.backendId && item.status === 'clean' && !item.isDraft))
    return {
      ...item,
      badgeTh: isValidated ? 'ผ่านตรวจสอบแล้ว' : 'ยังไม่ตรวจสอบ',
      badgeEn: isValidated ? 'Validated' : 'Unvalidated',
      badgeTone: isValidated ? 'emerald' : 'amber',
    }
  }),
)

async function handleSaveCleanedDataset(name) {
  const cleanName = String(name || '').trim()
  if (!cleanName || libraryBusy.value) return
  libraryBusy.value = true
  libraryNotice.value = { tone: '', th: '', en: '' }
  try {
    const saved = await dataset.saveCurrentSnapshot(cleanName)
    if (saved) {
      libraryNotice.value = {
        tone: 'success',
        th: `บันทึกชุดข้อมูล '${saved.name}' ลงคลังเรียบร้อยแล้ว`,
        en: `Saved validated dataset '${saved.name}' to library.`,
      }
    } else {
      libraryNotice.value = {
        tone: 'error',
        th: 'ไม่สามารถบันทึกชุดข้อมูลได้ กรุณาลองอีกครั้ง',
        en: 'Could not save dataset snapshot. Please try again.',
      }
    }
  } catch {
    libraryNotice.value = {
      tone: 'error',
      th: 'เกิดข้อผิดพลาดระหว่างบันทึกชุดข้อมูล กรุณาลองอีกครั้ง',
      en: 'An error occurred while saving the dataset.',
    }
  } finally {
    libraryBusy.value = false
  }
}

async function handleLoadSavedDataset(item) {
  if (!item || libraryBusy.value) return
  libraryBusy.value = true
  libraryNotice.value = { tone: '', th: '', en: '' }
  try {
    const ok = await dataset.loadSavedSnapshot(item)
    if (!ok) {
      libraryNotice.value = {
        tone: 'error',
        th: `ไม่สามารถโหลดชุดข้อมูล '${item.name}' ได้ ชุดข้อมูลปัจจุบันยังคงอยู่ครบถ้วน`,
        en: `Unable to load '${item.name}'. Your current dataset was preserved.`,
      }
      return
    }
    runValidation(true)
    libraryNotice.value = {
      tone: 'success',
      th: `โหลดชุดข้อมูล '${item.name}' และตรวจสอบข้อมูลซ้ำเรียบร้อยแล้ว`,
      en: `Loaded '${item.name}' and re-ran validation.`,
    }
  } catch {
    libraryNotice.value = {
      tone: 'error',
      th: `ไม่สามารถโหลดชุดข้อมูล '${item.name}' ได้ กรุณาลองอีกครั้ง`,
      en: `Failed to load '${item.name}'. Please try again.`,
    }
  } finally {
    libraryBusy.value = false
  }
}

async function handleDeleteSavedDataset(item) {
  if (!item || libraryBusy.value) return
  libraryBusy.value = true
  try {
    await dataset.deleteSavedSnapshot(item)
    libraryNotice.value = {
      tone: 'info',
      th: `ลบ '${item.name}' ออกจากคลังแล้ว`,
      en: `Deleted '${item.name}' from library.`,
    }
  } finally {
    libraryBusy.value = false
  }
}

function getColumnOptions(tableKey, col) {
  if (col === 'room_type' || col === 'required_room_type') {
    return CANONICAL_ROOM_TYPES.map((v) => ({ value: v, label: v }))
  }
  if (col === 'day') {
    return CANONICAL_DAYS.map((v) => ({ value: v, label: v }))
  }
  if (col === 'teacher_id' && tableKey !== 'teachers' && teacherOptions.value.length > 0) {
    return teacherOptions.value.map((t) => ({ value: t.id, label: `${t.id} — ${t.name}` }))
  }
  return null
}

onMounted(() => {
  dataset.hydrateForAccount()
  dataset.refreshBackendDatasets().catch(() => {})
  if (dataset.hasAnyData) {
    runValidation(true)
    if (validation.value.manualCount > 0) {
      showTableEditor.value = true
    }
  }
})
</script>

<template>
  <div class="workspace mx-auto max-w-5xl space-y-5 pb-16">
    <WorkflowHeader
      :title="tr('ตรวจสอบและแก้ไขข้อมูล', 'Validate & Clean Data')"
      :description="
        tr(
          'ตรวจสอบความครบถ้วนของทั้ง 9 ตาราง เลือกรายการที่ต้องการแก้อัตโนมัติ หรือเข้าไปแก้ไขข้อมูลต้นทางได้โดยตรง',
          'Check all 9 tables for errors, review and apply safe fixes, or edit source rows directly.',
        )
      "
    >
      <button
        v-if="dataset.undoStack.length > 0"
        type="button"
        class="btn-ghost min-h-11 px-3.5 text-xs"
        @click="handleUndo"
      >
        <Undo2 class="size-4" aria-hidden="true" />
        <span>{{ tr(`ย้อนกลับ (${dataset.undoStack.length})`, `Undo (${dataset.undoStack.length})`) }}</span>
      </button>
      <button v-if="dataset.hasAnyData" type="button" class="btn-ghost min-h-11 px-3.5 text-xs" @click="runValidation(false)">
        <RefreshCw class="size-4" aria-hidden="true" />
        <span>{{ tr('ตรวจซ้ำ', 'Revalidate') }}</span>
      </button>
    </WorkflowHeader>

    <!-- Empty State Guard -->
    <section v-if="!dataset.hasAnyData" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Upload class="size-6" aria-hidden="true" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ยังไม่มีข้อมูลสำหรับตรวจสอบ', 'No dataset loaded to validate') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณานำเข้าไฟล์ข้อมูล 9 ตารางก่อนเริ่มตรวจสอบ', 'Import your 9 data tables before running validation.') }}
      </p>
      <div class="mt-5">
        <RouterLink to="/upload" class="btn">
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Passed Validation Primary Banner (Section 7.4) -->
      <section
        v-if="validation.passed && dataset.allTablesLoaded"
        role="status"
        aria-live="polite"
        class="card flex flex-col gap-4 border-emerald-300 bg-emerald-50 p-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex items-start gap-3">
          <div class="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-700 text-white">
            <CheckCircle2 class="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 class="text-base font-bold text-primary-900">
              {{ tr('ตรวจสอบข้อมูลเรียบร้อยแล้ว', 'Validation complete') }}
            </h2>
            <p class="mt-0.5 text-sm text-slate-700">
              {{ tr('ข้อมูลทั้ง 9 ตารางพร้อมจัดตารางสอนแล้ว', 'All 9 tables are ready for schedule generation.') }}
            </p>
          </div>
        </div>
        <RouterLink to="/generate" class="btn min-h-11 shrink-0 px-5">
          <span>{{ tr('จัดตารางอัตโนมัติ', 'Generate schedule') }}</span>
          <ArrowRight class="size-4" aria-hidden="true" />
        </RouterLink>
      </section>

      <!-- Missing Tables Notice -->
      <section
        v-else-if="!dataset.allTablesLoaded"
        role="status"
        class="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex items-start gap-2.5 text-sm text-amber-900">
          <AlertTriangle class="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
          <p class="font-semibold">
            {{
              tr(
                `นำเข้าแล้ว ${dataset.loadedCount} จาก 9 ตาราง (ยังขาดอีก ${dataset.missingTables.length} ตารางก่อนจัดตารางสอน)`,
                `${dataset.loadedCount} of 9 tables loaded (${dataset.missingTables.length} still missing).`,
              )
            }}
          </p>
        </div>
        <RouterLink to="/upload" class="btn-ghost min-h-10 shrink-0 px-3.5 text-xs">
          <span>{{ tr('นำเข้าตารางที่ขาด', 'Import missing tables') }}</span>
        </RouterLink>
      </section>

      <!-- Compact Single-Row Summary Bar (Mobile-friendly height) -->
      <section class="card flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span class="font-bold text-slate-900">
            {{ tr(`ตารางพร้อมใช้ ${dataset.loadedCount}/9`, `Tables ${dataset.loadedCount}/9`) }}
          </span>
          <span class="text-slate-600 tabular-nums">
            {{ tr(`${dataset.summaryCounts.sections} ตอนเรียน · ${dataset.summaryCounts.totalWeeklyPeriods} คาบ/สัปดาห์`, `${dataset.summaryCounts.sections} sections · ${dataset.summaryCounts.totalWeeklyPeriods} periods/wk`) }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-2 tabular-nums">
          <span
            class="rounded-full px-2.5 py-1 font-bold"
            :class="validation.errors.length === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'"
          >
            {{ tr(`ปัญหา ${validation.errors.length} รายการ`, `${validation.errors.length} error(s)`) }}
          </span>
          <span
            v-if="validation.warnings.length > 0"
            class="rounded-full bg-amber-50 px-2.5 py-1 font-bold text-amber-800"
          >
            {{ tr(`คำเตือน ${validation.warnings.length}`, `${validation.warnings.length} warning(s)`) }}
          </span>
        </div>
      </section>

      <!-- Storage Feedback -->
      <div
        v-if="!dataset.draftNotice.ok && dataset.draftNotice.message"
        role="status"
        aria-live="polite"
        class="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900"
      >
        {{ dataset.draftNotice.message }}
      </div>

      <!-- ===================================================================
           ISSUES & SELECTION-DRIVEN BULK ACTION (Section 7.1, 7.2, 7.3)
           =================================================================== -->
      <section v-if="validation.errors.length > 0 || validation.warnings.length > 0" class="card space-y-4">
        <!-- Issue Header & Category Tabs -->
        <div class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-base font-bold text-slate-900">
              {{
                validation.errors.length > 0
                  ? tr(`พบปัญหา ${validation.errors.length} รายการ`, `Found ${validation.errors.length} issue(s)`)
                  : tr(`คำเตือนเพิ่มเติม ${validation.warnings.length} รายการ`, `${validation.warnings.length} warning(s)`)
              }}
            </h2>

            <button
              v-if="auth.backendOnline && manualIssues.length > 0"
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              :disabled="backendCleaning"
              @click="handleBackendAutoClean"
            >
              <span>{{ backendCleaning ? tr('กำลังซ่อมแซม...', 'Repairing...') : tr('ให้เซิร์ฟเวอร์ช่วยซ่อมแซม', 'Server repair') }}</span>
            </button>
          </div>

          <p
            v-if="backendNotice.text"
            :role="backendNotice.type === 'error' ? 'alert' : 'status'"
            aria-live="polite"
            class="rounded-xl border px-3 py-2 text-xs font-medium"
            :class="backendNotice.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
          >
            {{ backendNotice.text }}
          </p>

          <!-- Tabs: Auto-fixable vs Manual Review vs Warnings -->
          <div class="flex flex-wrap gap-2" role="tablist">
            <button
              type="button"
              role="tab"
              :aria-selected="issueTab === 'auto'"
              class="min-h-10 cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                issueTab === 'auto'
                  ? 'bg-primary-700 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="issueTab = 'auto'"
            >
              {{ tr(`แก้อัตโนมัติได้ ${autoFixIssues.length}`, `Auto-fixable ${autoFixIssues.length}`) }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="issueTab === 'manual'"
              class="min-h-10 cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                issueTab === 'manual'
                  ? 'bg-red-600 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="issueTab = 'manual'"
            >
              {{ tr(`ต้องแก้เอง ${manualIssues.length}`, `Manual fix ${manualIssues.length}`) }}
            </button>
            <button
              v-if="validation.warnings.length > 0"
              type="button"
              role="tab"
              :aria-selected="issueTab === 'warnings'"
              class="min-h-10 cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                issueTab === 'warnings'
                  ? 'bg-amber-600 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="issueTab = 'warnings'"
            >
              {{ tr(`คำเตือน ${validation.warnings.length}`, `Warnings ${validation.warnings.length}`) }}
            </button>
          </div>
        </div>

        <!-- TAB 1: Safe Auto-Fixable Issues (Single Selection-Driven Primary Action!) -->
        <div v-if="issueTab === 'auto'" class="space-y-3">
          <div v-if="autoFixIssues.length === 0" class="rounded-xl bg-emerald-50 p-4 text-center text-xs font-medium text-emerald-800">
            {{ tr('ไม่มีรายการที่ต้องแก้อัตโนมัติแล้ว', 'No remaining auto-fixable issues.') }}
          </div>

          <template v-else>
            <!-- Selection Bar + Single Primary Bulk Action -->
            <div class="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex flex-wrap items-center justify-between gap-3 sm:justify-start">
                <label class="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    class="size-4"
                    :checked="allAutoSelected"
                    :indeterminate="someAutoSelected"
                    @change="toggleSelectAllSuggestions($event.target.checked)"
                  />
                  <span>{{ tr('เลือกทั้งหมด', 'Select all') }}</span>
                </label>
                <span class="text-xs font-medium text-slate-600 tabular-nums">
                  {{ tr(`เลือกแล้ว ${selectedAutoIssues.length} รายการ`, `${selectedAutoIssues.length} selected`) }}
                </span>
              </div>

              <button
                type="button"
                class="btn min-h-11 w-full px-4 text-xs sm:w-auto"
                :disabled="selectedAutoIssues.length === 0"
                @click="handleFixSelected"
              >
                <Wand2 class="size-4" aria-hidden="true" />
                <span>
                  {{
                    selectedAutoIssues.length > 0
                      ? tr(`แก้ไข ${selectedAutoIssues.length} รายการที่เลือก`, `Fix ${selectedAutoIssues.length} selected`)
                      : tr('เลือกรายการเพื่อแก้ไข', 'Select issues to fix')
                  }}
                </span>
              </button>
            </div>

            <!-- Mobile-Friendly Full-Width Issue Cards (No Nested Scroll Box!) -->
            <ul class="space-y-2.5">
              <li
                v-for="issue in visibleAutoIssues"
                :key="issue.stableKey"
                class="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs"
              >
                <div class="flex items-start gap-3">
                  <input
                    type="checkbox"
                    class="mt-0.5 size-4 shrink-0"
                    :checked="selectedIssueKeys.includes(issue.stableKey)"
                    :aria-label="tr(`เลือกแก้ ${getFriendlyTableName(issue.tableKey)} แถว ${issue.rowIndex + 2}`, `Select fix for ${issue.tableKey} row ${issue.rowIndex + 2}`)"
                    @change="toggleSingleSuggestion(issue.stableKey, $event.target.checked)"
                  />
                  <div class="min-w-0 flex-1 space-y-2">
                    <div class="flex flex-wrap items-center gap-1.5 text-slate-600">
                      <span class="font-bold text-slate-900">{{ getFriendlyTableName(issue.tableKey) }}</span>
                      <span v-if="issue.rowIndex !== null" aria-hidden="true">•</span>
                      <span v-if="issue.rowIndex !== null" class="tabular-nums">
                        {{ tr(`แถว ${issue.rowIndex + 2}`, `Row ${issue.rowIndex + 2}`) }}
                      </span>
                      <span v-if="issue.column" aria-hidden="true">•</span>
                      <span v-if="issue.column" class="font-mono text-[11px]">{{ issue.column }}</span>
                    </div>

                    <p class="text-sm font-semibold text-slate-900">{{ tr(issue.titleTh, issue.titleEn) }}</p>
                    <p class="break-words text-slate-600">{{ tr(issue.reasonTh, issue.reasonEn) }}</p>

                    <!-- Clear Original vs Proposed Value Rows -->
                    <dl class="grid gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs sm:grid-cols-[auto_1fr] sm:items-baseline sm:gap-x-4">
                      <dt class="font-semibold text-slate-500">{{ tr('ค่าเดิม', 'Original') }}</dt>
                      <dd class="break-all font-mono text-red-700 line-through">"{{ issue.originalValue }}"</dd>
                      <dt class="font-semibold text-slate-500">{{ tr('ค่าใหม่', 'Proposed') }}</dt>
                      <dd class="break-all font-mono font-bold text-emerald-800">"{{ issue.suggestedValue }}"</dd>
                    </dl>
                  </div>
                </div>

                <!-- Stacked Actions Below Content on Mobile, Right-Aligned on Desktop -->
                <div class="flex flex-col gap-2 border-t border-slate-100 pt-2.5 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    class="btn-ghost min-h-10 w-full px-3 py-1.5 text-xs sm:w-auto"
                    @click="goToIssue(issue)"
                  >
                    <ExternalLink class="size-3.5" aria-hidden="true" />
                    <span>{{ tr('ดูข้อมูลต้นทาง', 'Inspect row') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn-ghost min-h-10 w-full border-emerald-300 px-3.5 py-1.5 text-xs text-primary-800 sm:w-auto"
                    @click="handleFixSingle(issue)"
                  >
                    <span>{{ tr('แก้รายการนี้', 'Fix this item') }}</span>
                  </button>
                </div>
              </li>
            </ul>

            <div v-if="autoFixIssues.length > visibleIssueLimit" class="flex justify-center pt-1">
              <button
                type="button"
                class="btn-ghost min-h-10 px-4 text-xs"
                @click="visibleIssueLimit += ISSUE_BATCH_LIMIT"
              >
                {{ tr(`แสดงเพิ่มเติม (เหลืออีก ${autoFixIssues.length - visibleIssueLimit} รายการ)`, `Show more (${autoFixIssues.length - visibleIssueLimit} remaining)`) }}
              </button>
            </div>
          </template>
        </div>

        <!-- TAB 2: Manual Review Issues -->
        <div v-else-if="issueTab === 'manual'" class="space-y-3">
          <div v-if="manualIssues.length === 0" class="rounded-xl bg-emerald-50 p-4 text-center text-xs font-medium text-emerald-800">
            {{ tr('ไม่มีรายการที่ต้องแก้ไขด้วยตนเองแล้ว', 'No manual-review issues remaining.') }}
          </div>

          <template v-else>
            <ul class="space-y-2.5">
              <li
                v-for="issue in visibleManualIssues"
                :key="issue.stableKey"
                class="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs"
              >
                <div class="flex items-start gap-2.5">
                  <AlertCircle class="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
                  <div class="min-w-0 flex-1 space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5 text-slate-700">
                      <span class="font-bold text-red-900">{{ getFriendlyTableName(issue.tableKey) }}</span>
                      <span v-if="issue.rowIndex !== null" aria-hidden="true">•</span>
                      <span v-if="issue.rowIndex !== null" class="tabular-nums">
                        {{ tr(`แถว ${issue.rowIndex + 2}`, `Row ${issue.rowIndex + 2}`) }}
                      </span>
                      <span v-if="issue.column" aria-hidden="true">•</span>
                      <span v-if="issue.column" class="font-mono text-[11px]">{{ issue.column }}</span>
                    </div>
                    <p class="text-sm font-semibold text-red-900">{{ tr(issue.titleTh, issue.titleEn) }}</p>
                    <p class="break-words text-slate-700">{{ tr(issue.reasonTh, issue.reasonEn) }}</p>
                  </div>
                </div>

                <div class="flex flex-col gap-2 sm:flex-row sm:justify-end">
                  <button
                    v-if="issue.rowIndex !== null"
                    type="button"
                    class="btn-ghost min-h-10 w-full px-3.5 py-1.5 text-xs sm:w-auto"
                    @click="goToIssue(issue)"
                  >
                    <ExternalLink class="size-3.5" aria-hidden="true" />
                    <span>{{ tr('ไปยังแถวข้อมูลนี้', 'Go to row') }}</span>
                  </button>
                  <RouterLink v-else to="/upload" class="btn-ghost min-h-10 w-full px-3.5 py-1.5 text-xs sm:w-auto">
                    <span>{{ tr('อัปโหลดไฟล์ที่ขาด', 'Upload missing file') }}</span>
                  </RouterLink>
                </div>
              </li>
            </ul>

            <div v-if="manualIssues.length > visibleIssueLimit" class="flex justify-center pt-1">
              <button
                type="button"
                class="btn-ghost min-h-10 px-4 text-xs"
                @click="visibleIssueLimit += ISSUE_BATCH_LIMIT"
              >
                {{ tr(`แสดงเพิ่มเติม (เหลืออีก ${manualIssues.length - visibleIssueLimit} รายการ)`, `Show more (${manualIssues.length - visibleIssueLimit} remaining)`) }}
              </button>
            </div>
          </template>
        </div>

        <!-- TAB 3: Warnings -->
        <div v-else class="space-y-3">
          <ul class="space-y-2.5">
            <li
              v-for="warn in visibleWarnings"
              :key="warn.id"
              class="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs"
            >
              <div class="flex items-start gap-2.5">
                <AlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex flex-wrap items-center gap-1.5 text-slate-700">
                    <span class="font-bold text-amber-900">{{ getFriendlyTableName(warn.tableKey) }}</span>
                    <span v-if="warn.rowIndex !== null" aria-hidden="true">•</span>
                    <span v-if="warn.rowIndex !== null" class="tabular-nums">{{ tr(`แถว ${warn.rowIndex + 2}`, `Row ${warn.rowIndex + 2}`) }}</span>
                  </div>
                  <p class="text-sm font-semibold text-amber-900">{{ tr(warn.titleTh, warn.titleEn) }}</p>
                  <p class="break-words text-slate-700">{{ tr(warn.reasonTh, warn.reasonEn) }}</p>
                </div>
              </div>
              <div v-if="warn.rowIndex !== null" class="flex justify-end">
                <button type="button" class="btn-ghost min-h-10 w-full px-3.5 py-1.5 text-xs sm:w-auto" @click="goToIssue(warn)">
                  <ExternalLink class="size-3.5" aria-hidden="true" />
                  <span>{{ tr('ดูข้อมูลต้นทาง', 'Inspect row') }}</span>
                </button>
              </div>
            </li>
          </ul>
        </div>
      </section>

      <!-- Standardized Validated Dataset Library (matches Upload & Timetable SavedLibraryBar) -->
      <SavedLibraryBar
        v-if="validation.passed && dataset.allTablesLoaded"
        :title="tr('คลังชุดข้อมูลที่ผ่านการตรวจสอบ', 'Validated Dataset Library')"
        :placeholder="tr('ตั้งชื่อชุดข้อมูล เช่น เทอม 1/2569', 'Dataset name, e.g. Term 1/2026')"
        :items="validatedLibraryItems"
        :active-id="dataset.activeSavedId"
        :can-save="validation.passed && dataset.allTablesLoaded"
        :external-feedback="true"
        :status-notice="libraryNotice"
        :busy="libraryBusy"
        @save="handleSaveCleanedDataset"
        @load="handleLoadSavedDataset"
        @delete="handleDeleteSavedDataset"
      />

      <!-- Collapsible Inline 9-Table Data Editor (Auto-opens on "Go to row" or manual errors) -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-bold text-slate-900">
              {{ tr('แก้ไขข้อมูลต้นทางทั้ง 9 ตาราง', 'Source Data Editor (9 Tables)') }}
            </h2>
            <p class="text-xs text-slate-500">
              {{ tr('แก้ไขค่าในแต่ละช่องหรือลบแถวที่มีปัญหา ระบบจะตรวจสอบซ้ำทันที', 'Edit individual cells or delete invalid rows; validation updates automatically.') }}
            </p>
          </div>
          <button
            type="button"
            class="btn-ghost min-h-10 px-3.5 py-1.5 text-xs"
            :aria-expanded="showTableEditor"
            @click="showTableEditor = !showTableEditor"
          >
            <span>{{ showTableEditor ? tr('ซ่อนตารางข้อมูล', 'Hide data table') : tr('เปิดตารางแก้ไขข้อมูล', 'Open data editor') }}</span>
            <ChevronUp v-if="showTableEditor" class="size-4" aria-hidden="true" />
            <ChevronDown v-else class="size-4" aria-hidden="true" />
          </button>
        </div>

        <template v-if="showTableEditor">
          <!-- Per-Table Tabs with Error Counts -->
          <div class="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
            <button
              v-for="schema in TABLE_SCHEMAS"
              :key="schema.key"
              type="button"
              class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="
                activeTableKey === schema.key
                  ? 'bg-primary-700 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="activeTableKey = schema.key"
            >
              <span>{{ getFriendlyTableName(schema.key) }}</span>
              <span
                class="rounded-full px-1.5 py-0.5 text-[10px] tabular-nums"
                :class="
                  errorCountByTable[schema.key] > 0
                    ? 'bg-red-600 text-white'
                    : activeTableKey === schema.key
                      ? 'bg-white text-primary-900'
                      : 'bg-slate-200 text-slate-600'
                "
              >
                {{ errorCountByTable[schema.key] > 0 ? `${errorCountByTable[schema.key]}!` : dataset.tables[schema.key]?.rows?.length || 0 }}
              </span>
            </button>
          </div>

          <!-- Search, Errors-Only Filter & Pagination Controls -->
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-1 flex-wrap items-center gap-2">
              <div class="relative min-w-[200px] flex-1 max-w-sm">
                <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  v-model="searchQuery"
                  type="search"
                  :placeholder="tr(`ค้นหาใน ${getFriendlyTableName(activeTableKey)}...`, `Search in ${activeTableKey}...`)"
                  class="min-h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900"
                />
              </div>
              <label class="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
                <input v-model="errorsOnly" type="checkbox" />
                <Filter class="size-3.5 text-slate-500" aria-hidden="true" />
                <span>{{ tr('เฉพาะแถวที่มีปัญหา', 'Errors only') }}</span>
              </label>
            </div>

            <div class="flex items-center gap-2 text-xs text-slate-600">
              <span class="tabular-nums">
                {{ tr(`หน้า ${currentPage}/${totalPages} (${filteredRowIndices.length} แถว)`, `Page ${currentPage}/${totalPages} (${filteredRowIndices.length} rows)`) }}
              </span>
              <button
                type="button"
                class="btn-ghost min-h-9 px-2 py-1"
                :disabled="currentPage <= 1"
                :aria-label="tr('หน้าก่อนหน้า', 'Previous page')"
                @click="currentPage = Math.max(1, currentPage - 1)"
              >
                <ChevronLeft class="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="btn-ghost min-h-9 px-2 py-1"
                :disabled="currentPage >= totalPages"
                :aria-label="tr('หน้าถัดไป', 'Next page')"
                @click="currentPage = Math.min(totalPages, currentPage + 1)"
              >
                <ChevronRight class="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <!-- Table Grid -->
          <div v-if="!activeTable?.loaded" class="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            {{ tr(`ยังไม่ได้นำเข้าตาราง ${getFriendlyTableName(activeTableKey)}`, `Table ${activeTableKey} is not imported yet.`) }}
          </div>

          <div v-else class="max-h-[520px] overflow-auto rounded-xl border border-slate-200">
            <table class="font-table w-full border-collapse text-left text-xs">
              <thead class="sticky top-0 z-10 bg-slate-50">
                <tr class="border-b border-slate-200">
                  <th class="w-12 px-2.5 py-2.5 font-bold text-slate-500">#</th>
                  <th
                    v-for="col in activeSchema.columns"
                    :key="col"
                    class="whitespace-nowrap px-2.5 py-2.5 font-mono font-bold text-slate-700"
                  >
                    {{ col }}
                  </th>
                  <th class="w-12 px-2 py-2.5 text-center font-bold text-slate-500">{{ tr('ลบ', 'Del') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr
                  v-for="rowIndex in pagedRowIndices"
                  :key="rowIndex"
                  :class="errorRowSetForActiveTable.has(rowIndex) ? 'bg-red-50' : ''"
                >
                  <td class="px-2.5 py-1.5 font-semibold tabular-nums text-slate-500">{{ rowIndex + 2 }}</td>
                  <td
                    v-for="col in activeSchema.columns"
                    :key="col"
                    class="min-w-[120px] px-1.5 py-1.5"
                  >
                    <template v-if="getColumnOptions(activeTableKey, col)">
                      <select
                        :id="cellInputId(activeTableKey, rowIndex, col)"
                        :value="activeTable.rows[rowIndex]?.[col] ?? ''"
                        class="min-h-8 w-full rounded-lg border bg-white px-2 text-xs text-slate-900"
                        :class="
                          cellErrorMap.has(`${activeTableKey}::${rowIndex}::${col}`)
                            ? 'border-red-500 ring-1 ring-red-400'
                            : focusedCellKey === `${activeTableKey}::${rowIndex}::${col}`
                              ? 'border-primary-600 ring-2 ring-emerald-200'
                              : 'border-slate-200'
                        "
                        :title="
                          cellErrorMap.get(`${activeTableKey}::${rowIndex}::${col}`)
                            ? tr(
                                cellErrorMap.get(`${activeTableKey}::${rowIndex}::${col}`).titleTh,
                                cellErrorMap.get(`${activeTableKey}::${rowIndex}::${col}`).titleEn,
                              )
                            : col
                        "
                        @change="handleCellEdit(rowIndex, col, $event.target.value)"
                      >
                        <option
                          v-if="
                            activeTable.rows[rowIndex]?.[col] &&
                            !getColumnOptions(activeTableKey, col).some((o) => o.value === activeTable.rows[rowIndex]?.[col])
                          "
                          :value="activeTable.rows[rowIndex]?.[col]"
                        >
                          {{ activeTable.rows[rowIndex]?.[col] }} ({{ tr('ค่าเดิมไม่ตรงรายการ', 'Invalid value') }})
                        </option>
                        <option value="">{{ tr('-- เลือก --', '-- Select --') }}</option>
                        <option
                          v-for="opt in getColumnOptions(activeTableKey, col)"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </option>
                      </select>
                    </template>
                    <template v-else>
                      <input
                        :id="cellInputId(activeTableKey, rowIndex, col)"
                        type="text"
                        :value="activeTable.rows[rowIndex]?.[col] ?? ''"
                        class="min-h-8 w-full rounded-lg border bg-white px-2 text-xs text-slate-900"
                        :class="
                          cellErrorMap.has(`${activeTableKey}::${rowIndex}::${col}`)
                            ? 'border-red-500 ring-1 ring-red-400'
                            : focusedCellKey === `${activeTableKey}::${rowIndex}::${col}`
                              ? 'border-primary-600 ring-2 ring-emerald-200'
                              : 'border-slate-200'
                        "
                        :title="
                          cellErrorMap.get(`${activeTableKey}::${rowIndex}::${col}`)
                            ? tr(
                                cellErrorMap.get(`${activeTableKey}::${rowIndex}::${col}`).titleTh,
                                cellErrorMap.get(`${activeTableKey}::${rowIndex}::${col}`).titleEn,
                              )
                            : col
                        "
                        @change="handleCellEdit(rowIndex, col, $event.target.value)"
                      />
                    </template>
                  </td>
                  <td class="px-2 py-1.5 text-center">
                    <button
                      type="button"
                      class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-red-100 hover:text-red-600"
                      :aria-label="tr(`ลบแถว ${rowIndex + 2}`, `Delete row ${rowIndex + 2}`)"
                      @click="handleDeleteRow(rowIndex)"
                    >
                      <Trash2 class="size-3.5" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
                <tr v-if="pagedRowIndices.length === 0">
                  <td :colspan="activeSchema.columns.length + 2" class="py-8 text-center text-slate-500">
                    {{ tr('ไม่พบแถวที่ตรงตามเงื่อนไขการค้นหา', 'No rows match your filter.') }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>

      <!-- Collapsible Cleansing Audit Log -->
      <section class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-2 text-left text-xs font-bold text-slate-700"
            :aria-expanded="showCleansingLog"
            @click="showCleansingLog = !showCleansingLog"
          >
            <ChevronUp v-if="showCleansingLog" class="size-4" aria-hidden="true" />
            <ChevronDown v-else class="size-4" aria-hidden="true" />
            <span>{{ tr(`ประวัติการแก้ไขข้อมูล (${dataset.cleansingLog.length} รายการ)`, `Edit history (${dataset.cleansingLog.length} edits)`) }}</span>
          </button>
          <button
            v-if="dataset.cleansingLog.length > 0"
            type="button"
            class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
            @click="downloadCleansingLogCsv"
          >
            <Download class="size-3.5" aria-hidden="true" />
            <span>{{ tr('ดาวน์โหลดประวัติ (.CSV)', 'Download log (.CSV)') }}</span>
          </button>
        </div>

        <div v-if="showCleansingLog" class="max-h-60 overflow-auto rounded-xl border border-slate-200">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50">
              <tr class="border-b border-slate-200">
                <th class="px-3 py-2 font-bold">{{ tr('ตาราง', 'Table') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('แถว', 'Row') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('ช่องข้อมูล', 'Column') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('ค่าเดิม → ค่าใหม่', 'Original → New') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('วิธีแก้', 'Method') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="(log, idx) in dataset.cleansingLog.slice(0, 100)" :key="idx">
                <td class="whitespace-nowrap px-3 py-2 font-mono">{{ log.table }}</td>
                <td class="px-3 py-2 tabular-nums">{{ log.row }}</td>
                <td class="whitespace-nowrap px-3 py-2 font-mono">{{ log.column }}</td>
                <td class="px-3 py-2">
                  <span class="text-red-700 line-through">{{ log.previousValue }}</span>
                  <span class="mx-1 text-slate-400">→</span>
                  <span class="font-semibold text-emerald-800">{{ log.newValue }}</span>
                </td>
                <td class="whitespace-nowrap px-3 py-2">
                  <span
                    class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                    :class="log.actor === 'auto-fix' ? 'bg-emerald-50 text-primary-700' : 'bg-slate-100 text-slate-700'"
                  >
                    {{ log.actor === 'auto-fix' ? tr('อัตโนมัติ', 'Auto-fix') : tr('แก้ไขเอง', 'Manual') }}
                  </span>
                </td>
              </tr>
              <tr v-if="dataset.cleansingLog.length === 0">
                <td colspan="5" class="py-6 text-center text-slate-500">
                  {{ tr('ยังไม่มีประวัติการแก้ไขข้อมูล', 'No edits recorded yet.') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <ActionModal ref="modalRef" />
  </div>
</template>
