<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Download,
  Eye,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import ActionModal from '../components/ActionModal.vue'
import SavedLibraryBar from '../components/SavedLibraryBar.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { triggerDownloadBlob } from '../lib/csv'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMA_MAP, TABLE_SCHEMAS } from '../lib/schema'
import { formatBackupError, formatUploadError } from '../lib/uploadErrors'
import { SAMPLE_CATALOG } from '../mocks/sampleDataset'
import { useDatasetStore } from '../stores/dataset'

const dataset = useDatasetStore()

// File inputs & dialogs
const fileInputRef = ref(null)
const retryFileInputRef = ref(null)
const replaceInputRef = ref(null)
const backupInputRef = ref(null)
const modalRef = ref(null)
const previewDialogRef = ref(null)

// Dropzone interaction state (dragDepth avoids dragleave flicker across child nodes)
const dragDepth = ref(0)
const isDragging = computed(() => dragDepth.value > 0)
const ingesting = ref(false)
const processingTotal = ref(0)

// Contextual upload batch results (per-file feedback right in/below dropzone)
const uploadBatch = ref([]) // [{ id, fileName, status, importedTables, unresolvedItems, errorCode, errorMeta }]
const showAllBatchErrors = ref(false)
const retryTargetEntryId = ref('')

// Sample load inline note (shown calmly inside dropzone success state, never as a top banner)
const sampleNotice = ref(null) // { labelTh, labelEn, descTh, descEn, isDirty } | null

// Per-table replacement inline error & status (scoped directly to affected table row)
const replaceTargetKey = ref('')
const tableErrors = ref({}) // { [tableKey]: { fileName, errorCode, errorMeta } }
const tableNotices = ref({}) // { [tableKey]: { th, en } }

// Scoped JSON backup/restore inline feedback (kept strictly inside backup/utilities section)
const backupFeedback = ref({ type: '', text: '' })

// Collapsible completed-tables section (prioritize missing tables when incomplete)
const showLoadedTables = ref(false)
const showSamplesPanel = ref(false)

// Table preview dialog
const previewKey = ref('')
const previewSchema = computed(() => TABLE_SCHEMA_MAP[previewKey.value] || null)
const previewTable = computed(() => (previewKey.value ? dataset.tables[previewKey.value] : null))

// Missing vs loaded tables
const missingSchemas = computed(() =>
  TABLE_SCHEMAS.filter((s) => !dataset.tables[s.key]?.loaded),
)
const loadedSchemas = computed(() =>
  TABLE_SCHEMAS.filter((s) => Boolean(dataset.tables[s.key]?.loaded)),
)

const isLoadedSectionExpanded = computed(
  () => showLoadedTables.value || (missingSchemas.value.length === 0 && loadedSchemas.value.length > 0),
)

// Batch summary counts
const batchSuccessItems = computed(() => uploadBatch.value.filter((f) => f.status === 'success'))
const batchPartialItems = computed(() => uploadBatch.value.filter((f) => f.status === 'partial'))
const batchUnresolvedItems = computed(() => uploadBatch.value.filter((f) => f.status === 'unresolved'))
const batchErrorItems = computed(() => uploadBatch.value.filter((f) => f.status === 'error'))

const batchImportedTablesCount = computed(() =>
  uploadBatch.value.reduce((sum, f) => sum + (f.importedTables?.length || 0), 0),
)

const batchProblemCount = computed(
  () => batchErrorItems.value.length + batchUnresolvedItems.value.length + batchPartialItems.value.length,
)

const singleErrorItem = computed(() =>
  batchErrorItems.value.length === 1 &&
  batchSuccessItems.value.length === 0 &&
  batchPartialItems.value.length === 0 &&
  batchUnresolvedItems.value.length === 0
    ? batchErrorItems.value[0]
    : null,
)

const singleErrorCopy = computed(() => {
  if (!singleErrorItem.value) return null
  return formatUploadError(singleErrorItem.value.errorCode, singleErrorItem.value.errorMeta)
})

// Unified 6-state dropzone state machine:
// 'processing' | 'dragging' | 'error' | 'partial' | 'success' | 'idle'
const dropzoneState = computed(() => {
  if (ingesting.value) return 'processing'
  if (isDragging.value) return 'dragging'

  const totalFiles = uploadBatch.value.length
  if (totalFiles > 0) {
    const hasSuccess = batchSuccessItems.value.length > 0 || batchPartialItems.value.length > 0
    const hasError = batchErrorItems.value.length > 0
    const hasUnresolved = batchUnresolvedItems.value.length > 0 || batchPartialItems.value.length > 0

    if (!hasSuccess && !hasUnresolved && hasError) return 'error'
    if (hasError || hasUnresolved) return 'partial'
    if (hasSuccess) return 'success'
  }

  if (dataset.pendingSheets.length > 0) return 'partial'
  if (sampleNotice.value) return 'success'
  return 'idle'
})

// Show compact file feedback list below dropzone when:
// - Multiple files were uploaded and any failed/unresolved (partial or multi-error)
// - Or a single file had partial/unresolved sheets
// (Single-file complete failure is rendered inline inside the dropzone without duplication.)
const showFileFeedbackList = computed(() => {
  if (uploadBatch.value.length === 0) return false
  if (singleErrorItem.value) return false
  if (batchProblemCount.value > 0) return true
  if (uploadBatch.value.length > 1) return true
  return false
})

const shouldCollapseErrors = computed(
  () => batchErrorItems.value.length > 4 && !showAllBatchErrors.value,
)

const visibleFeedbackItems = computed(() => {
  if (!shouldCollapseErrors.value) return uploadBatch.value
  return uploadBatch.value.filter((item) => item.status !== 'error')
})

watch(
  () => dataset.allTablesLoaded,
  (done) => {
    if (done) showLoadedTables.value = true
  },
)

function getTableLabel(tableKey) {
  const s = TABLE_SCHEMA_MAP[tableKey]
  return s ? tr(s.labelTh, s.labelEn) : tableKey
}

function formatBatchItemMeta(item) {
  if (item.status === 'success') {
    const count = item.importedTables?.length || 0
    if (count === 1) {
      const t = item.importedTables[0]
      return tr(
        `${t.tableKey} · ${t.rowCount.toLocaleString()} แถว`,
        `${t.tableKey} · ${t.rowCount.toLocaleString()} rows`,
      )
    }
    return tr(`นำเข้า ${count} ตาราง`, `${count} tables imported`)
  }
  if (item.status === 'partial') {
    const imp = item.importedTables?.length || 0
    const unres = item.unresolvedItems?.length || 0
    return tr(
      `นำเข้าแล้ว ${imp} ตาราง · ต้องระบุประเภท ${unres} ชีต`,
      `${imp} imported · ${unres} sheet(s) need table type`,
    )
  }
  if (item.status === 'unresolved') {
    return formatUploadError('UNRECOGNIZED_TABLE').detail
  }
  return formatUploadError(item.errorCode, item.errorMeta).detail
}

function triggerFilePicker() {
  if (ingesting.value) return
  fileInputRef.value?.click()
}

function onDropzoneSurfaceClick(event) {
  if (ingesting.value) return
  if (event.target.closest('button, a, input, select, summary')) return
  triggerFilePicker()
}

function onDragEnter() {
  if (ingesting.value) return
  dragDepth.value += 1
}

function onDragLeave() {
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

function onDrop(event) {
  dragDepth.value = 0
  if (ingesting.value) return
  const files = event.dataTransfer?.files
  if (files?.length) processFiles(files)
}

function onFileChange(event) {
  const files = event.target?.files ? Array.from(event.target.files) : []
  if (event.target) event.target.value = ''
  if (files.length > 0 && !ingesting.value) {
    processFiles(files)
  }
}

async function processFiles(fileList) {
  const files = Array.from(fileList || [])
  if (files.length === 0 || ingesting.value) return

  ingesting.value = true
  processingTotal.value = files.length
  sampleNotice.value = null
  showAllBatchErrors.value = false
  backupFeedback.value = { type: '', text: '' }

  try {
    const res = await dataset.ingestFiles(files)
    uploadBatch.value = res.fileResults || []

    // Clear per-table errors for any tables that just imported successfully
    for (const imp of res.imported || []) {
      if (tableErrors.value[imp.tableKey]) {
        const nextErrs = { ...tableErrors.value }
        delete nextErrs[imp.tableKey]
        tableErrors.value = nextErrs
      }
    }
  } finally {
    ingesting.value = false
    processingTotal.value = 0
  }
}

// Replace a single failed file directly from the File Feedback List
function triggerRetryBatchFile(entryId) {
  if (ingesting.value) return
  retryTargetEntryId.value = entryId
  retryFileInputRef.value?.click()
}

async function onRetryBatchFileChange(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  const targetId = retryTargetEntryId.value
  retryTargetEntryId.value = ''
  if (!file || !targetId || ingesting.value) return

  ingesting.value = true
  processingTotal.value = 1
  try {
    const res = await dataset.ingestFiles([file])
    const replacement = res.fileResults?.[0]
    if (replacement) {
      const idx = uploadBatch.value.findIndex((i) => i.id === targetId)
      if (idx >= 0) {
        const next = [...uploadBatch.value]
        next.splice(idx, 1, replacement)
        uploadBatch.value = next
      } else {
        uploadBatch.value = [replacement, ...uploadBatch.value]
      }
    }
  } finally {
    ingesting.value = false
    processingTotal.value = 0
  }
}

function dismissBatchItem(entryId) {
  uploadBatch.value = uploadBatch.value.filter((item) => item.id !== entryId)
}

function clearBatchFeedback() {
  uploadBatch.value = []
  sampleNotice.value = null
  showAllBatchErrors.value = false
}

// Individual table select / replace (errors stay strictly inline on that table row)
function triggerReplaceTable(tableKey) {
  if (ingesting.value) return
  replaceTargetKey.value = tableKey
  replaceInputRef.value?.click()
}

async function onReplaceFileChange(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  const target = replaceTargetKey.value
  replaceTargetKey.value = ''
  if (!file || !target || ingesting.value) return

  ingesting.value = true
  processingTotal.value = 1
  try {
    const res = await dataset.ingestFiles([file])
    const fileRes = res.fileResults?.[0]

    if (res.failed.length > 0 || fileRes?.status === 'error') {
      // Keep previously imported valid data untouched and show error strictly on this row
      const errInfo = res.failed[0] || fileRes
      tableErrors.value = {
        ...tableErrors.value,
        [target]: {
          fileName: file.name,
          errorCode: errInfo?.code || errInfo?.errorCode || 'CORRUPTED_FILE',
          errorMeta: errInfo?.meta || errInfo?.errorMeta || {},
        },
      }
      const nextNotices = { ...tableNotices.value }
      delete nextNotices[target]
      tableNotices.value = nextNotices
      if (dataset.tables[target]?.loaded) {
        showLoadedTables.value = true
      }
      return
    }

    if (res.unresolved.length === 1 && res.imported.length === 0) {
      dataset.assignPendingSheet(res.unresolved[0].id, target)
    }

    // Clear row error & show brief inline confirmation on the table row
    const nextErrs = { ...tableErrors.value }
    delete nextErrs[target]
    tableErrors.value = nextErrs
    tableNotices.value = {
      ...tableNotices.value,
      [target]: {
        th: `อัปเดตจาก ${file.name} แล้ว`,
        en: `Updated from ${file.name}`,
      },
    }
  } finally {
    ingesting.value = false
    processingTotal.value = 0
  }
}

function dismissTableError(tableKey) {
  const next = { ...tableErrors.value }
  delete next[tableKey]
  tableErrors.value = next
}

function handleAssignPending(item) {
  if (!item.assignedType) return
  const ok = dataset.assignPendingSheet(item.id, item.assignedType)
  if (ok) {
    // Sync batch list so resolved items don't stay marked unresolved
    uploadBatch.value = uploadBatch.value.map((entry) => {
      if (!entry.unresolvedItems?.some((u) => u.id === item.id)) return entry
      const remaining = entry.unresolvedItems.filter((u) => u.id !== item.id)
      const updatedImported = [
        ...(entry.importedTables || []),
        { tableKey: item.assignedType, sheet: item.sheet, rowCount: item.rows.length },
      ]
      return {
        ...entry,
        importedTables: updatedImported,
        unresolvedItems: remaining,
        status: remaining.length === 0 ? 'success' : 'partial',
      }
    })
  }
}

function handleDismissPending(pendingId) {
  dataset.dismissPendingSheet(pendingId)
  uploadBatch.value = uploadBatch.value
    .map((entry) => {
      if (!entry.unresolvedItems?.some((u) => u.id === pendingId)) return entry
      const remaining = entry.unresolvedItems.filter((u) => u.id !== pendingId)
      if (remaining.length === 0 && (entry.importedTables?.length || 0) === 0) return null
      return {
        ...entry,
        unresolvedItems: remaining,
        status: remaining.length === 0 ? 'success' : 'partial',
      }
    })
    .filter(Boolean)
}

async function handleLoadSample(sampleId = 'small') {
  const sampleMeta = SAMPLE_CATALOG.find((s) => s.id === sampleId) || SAMPLE_CATALOG[0]
  if (dataset.hasAnyData) {
    const ok = await modalRef.value?.ask(
      tr(
        `ต้องการแทนที่ข้อมูลปัจจุบันด้วยชุดข้อมูลตัวอย่าง '${sampleMeta.labelTh}' ใช่หรือไม่?`,
        `Replace current workspace data with '${sampleMeta.labelEn}' sample?`,
      ),
      tr('โหลดชุดตัวอย่าง', 'Load Sample'),
      { title: tr('โหลดชุดข้อมูลตัวอย่าง', 'Load Sample Dataset'), tone: 'primary' },
    )
    if (!ok) return
  }
  ingesting.value = true
  try {
    await dataset.loadSampleById(sampleId)
    uploadBatch.value = []
    tableErrors.value = {}
    tableNotices.value = {}
    backupFeedback.value = { type: '', text: '' }
    showSamplesPanel.value = false
    sampleNotice.value = {
      labelTh: sampleMeta.labelTh,
      labelEn: sampleMeta.labelEn,
      descTh:
        sampleId === 'small_dirty'
          ? 'ชุดนี้มีจุดผิดพลาดตั้งใจใส่ไว้ ไปที่หน้าตรวจสอบข้อมูลเพื่อทดลอง Safe Auto-Clean ได้ทันที'
          : sampleMeta.descTh,
      descEn:
        sampleId === 'small_dirty'
          ? 'This sample contains intentional formatting issues — open Validate to try Safe Auto-Clean.'
          : sampleMeta.descEn,
      isDirty: sampleId === 'small_dirty',
    }
  } finally {
    ingesting.value = false
  }
}

async function handleClearAll() {
  const ok = await modalRef.value?.ask(
    tr('ต้องการล้างข้อมูลที่นำเข้าไว้ทั้งหมดในพื้นที่ทำงานปัจจุบันใช่หรือไม่?', 'Clear all imported tables from the current workspace?'),
    tr('ล้างข้อมูลทั้งหมด', 'Clear All'),
    { title: tr('ยืนยันการล้างพื้นที่ทำงาน', 'Confirm Clear Workspace'), tone: 'danger' },
  )
  if (!ok) return
  dataset.clearWorkspace()
  uploadBatch.value = []
  sampleNotice.value = null
  tableErrors.value = {}
  tableNotices.value = {}
  backupFeedback.value = { type: '', text: '' }
}

async function handleRemoveTable(tableKey) {
  const ok = await modalRef.value?.ask(
    tr(`ต้องการนำตาราง '${tableKey}' ออกจากชุดข้อมูลปัจจุบันใช่หรือไม่?`, `Remove table '${tableKey}' from the current workspace?`),
    tr('นำออก', 'Remove'),
    { title: tr('ยืนยันการนำตารางออก', 'Confirm Remove Table'), tone: 'danger' },
  )
  if (ok) {
    dataset.removeTable(tableKey)
    dismissTableError(tableKey)
  }
}

function openTablePreview(tableKey) {
  previewKey.value = tableKey
  const el = previewDialogRef.value
  if (el && !el.open) el.showModal()
}

function closeTablePreview() {
  const el = previewDialogRef.value
  if (el?.open) el.close()
}

function exportJsonBackup() {
  if (!dataset.hasAnyData) return
  const payload = dataset.buildInputBackupPayload()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  triggerDownloadBlob(blob, `vocational-input-backup-${new Date().toISOString().slice(0, 10)}.json`)
  backupFeedback.value = {
    type: 'success',
    text: tr('ส่งออกไฟล์สำรอง JSON เรียบร้อยแล้ว', 'JSON backup exported successfully.'),
  }
}

async function handleRestoreJson(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return

  const ok = await modalRef.value?.ask(
    tr(`ต้องการกู้คืนชุดข้อมูลนำเข้าจาก '${file.name}' ใช่หรือไม่?`, `Restore input dataset from '${file.name}'?`),
    tr('กู้คืนข้อมูล', 'Restore'),
    { title: tr('ยืนยันการกู้คืน JSON', 'Confirm JSON Restore'), tone: 'primary' },
  )
  if (!ok) return

  backupFeedback.value = { type: '', text: '' }
  try {
    const res = await dataset.restoreInputBackupFile(file)
    uploadBatch.value = []
    tableErrors.value = {}
    sampleNotice.value = null
    backupFeedback.value = {
      type: 'success',
      text: tr(
        `กู้คืนข้อมูลจาก ${file.name} สำเร็จ (${res.restoredTables} ตาราง)`,
        `Restored ${res.restoredTables} table(s) from ${file.name}.`,
      ),
    }
  } catch (err) {
    backupFeedback.value = {
      type: 'error',
      text: formatBackupError(err),
    }
  }
}

async function handleSaveSnapshot(name) {
  await dataset.saveCurrentSnapshot(name)
}

async function handleLoadSnapshot(item) {
  const ok = await dataset.loadSavedSnapshot(item)
  if (ok) {
    uploadBatch.value = []
    tableErrors.value = {}
    sampleNotice.value = null
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  dataset.refreshBackendDatasets()
})
</script>

<template>
  <div class="upload-page workspace mx-auto max-w-4xl space-y-5 pb-24">
    <!-- 1 & 2. Page Title, Short Description & Guide/Template Action -->
    <WorkflowHeader
      :title="tr('นำเข้าข้อมูลตารางสอน', 'Import Scheduling Data')"
      :description="
        tr(
          'อัปโหลดไฟล์ Excel (.xlsx, .xls), CSV หรือ ZIP ระบบจะจับคู่ข้อมูลทั้ง 9 ตารางให้อัตโนมัติ',
          'Upload Excel (.xlsx, .xls), CSV, or ZIP files. All 9 data tables are matched automatically.',
        )
      "
    >
      <RouterLink to="/guide" class="btn-ghost min-h-11 px-3.5 py-2 text-xs sm:text-sm">
        <BookOpen class="size-4" aria-hidden="true" />
        <span>{{ tr('คู่มือและเทมเพลต', 'Guide & Templates') }}</span>
      </RouterLink>
    </WorkflowHeader>

    <!-- 3. Upload Progress Summary (Always reserved — prevents layout jump above dropzone) -->
    <section aria-labelledby="upload-progress-heading" class="space-y-2">
      <div class="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <h2 id="upload-progress-heading" class="font-bold text-slate-900">
          {{
            tr(
              `นำเข้าแล้ว ${dataset.loadedCount} จาก ${TABLE_SCHEMAS.length} ตาราง`,
              `Imported ${dataset.loadedCount} of ${TABLE_SCHEMAS.length} tables`,
            )
          }}
        </h2>
        <p class="text-xs text-slate-600 tabular-nums">
          <template v-if="dataset.summaryCounts.sections > 0">
            {{
              tr(
                `${dataset.summaryCounts.sections.toLocaleString()} ตอนเรียน · ${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} คาบ/สัปดาห์`,
                `${dataset.summaryCounts.sections.toLocaleString()} sections · ${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} periods/week`,
              )
            }}
          </template>
          <template v-else-if="dataset.hasAnyData">
            {{
              missingSchemas.length === 0
                ? tr('ครบทั้ง 9 ตารางแล้ว', 'All 9 tables imported')
                : tr(`ยังขาดอีก ${missingSchemas.length} ตาราง`, `${missingSchemas.length} table(s) remaining`)
            }}
          </template>
          <template v-else>
            {{ tr('ยังไม่มีตารางที่นำเข้า', 'No tables imported yet') }}
          </template>
        </p>
      </div>
      <div
        class="h-2.5 overflow-hidden rounded-full bg-slate-200"
        role="progressbar"
        aria-valuemin="0"
        :aria-valuemax="TABLE_SCHEMAS.length"
        :aria-valuenow="dataset.loadedCount"
        :aria-label="tr('ความคืบหน้าการนำเข้าตารางข้อมูล', 'Table import progress')"
      >
        <div
          class="h-full rounded-full bg-primary-700 transition-all duration-300"
          :style="{ width: `${(dataset.loadedCount / TABLE_SCHEMAS.length) * 100}%` }"
        />
      </div>
    </section>

    <!-- 4. State-Driven Upload Dropzone (Stable container height — zero shift above) -->
    <section
      class="upload-dropzone flex min-h-[220px] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors"
      :class="[
        dropzoneState === 'error'
          ? 'is-error border-red-300 bg-red-50'
          : dropzoneState === 'dragging'
            ? 'is-dragging border-primary-600 bg-emerald-50'
            : dropzoneState === 'partial'
              ? 'is-partial border-amber-300 bg-amber-50'
              : dropzoneState === 'success'
                ? 'is-success border-emerald-300 bg-emerald-50'
                : 'border-slate-300 bg-white hover:border-primary-600',
        ingesting ? 'cursor-wait' : 'cursor-pointer',
      ]"
      role="region"
      :aria-label="tr('พื้นที่อัปโหลดไฟล์ข้อมูลตารางสอน', 'Timetable file upload area')"
      :aria-busy="ingesting"
      @click="onDropzoneSurfaceClick"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent
      @dragleave.prevent="onDragLeave"
      @drop.prevent="onDrop"
    >
      <!-- State C: Processing -->
      <div
        v-if="dropzoneState === 'processing'"
        role="status"
        aria-live="polite"
        class="flex max-w-md flex-col items-center gap-3"
      >
        <div class="inline-flex size-12 items-center justify-center rounded-xl bg-emerald-50 text-primary-700">
          <Loader2 class="size-6 animate-spin" aria-hidden="true" />
        </div>
        <div class="space-y-1">
          <p class="text-base font-bold text-slate-900">
            {{ tr('กำลังตรวจสอบไฟล์...', 'Checking files...') }}
          </p>
          <p v-if="processingTotal > 1" class="text-xs text-slate-600 tabular-nums">
            {{ tr(`กำลังประมวลผล ${processingTotal} ไฟล์`, `Processing ${processingTotal} files`) }}
          </p>
        </div>
      </div>

      <!-- State B: Dragging -->
      <div
        v-else-if="dropzoneState === 'dragging'"
        role="status"
        aria-live="polite"
        class="pointer-events-none flex max-w-md flex-col items-center gap-2.5"
      >
        <div class="file-fan" aria-hidden="true">
          <div class="file-card file-left"><FileSpreadsheet class="size-6" /><span>XLSX</span></div>
          <div class="file-card file-mid"><FileText class="size-6" /><span>CSV</span></div>
          <div class="file-card file-right"><FileArchive class="size-6" /><span>ZIP</span></div>
          <CheckCircle2 v-if="dataset.allTablesLoaded" class="fan-check size-6" />
        </div>
        <p class="mt-1 text-base font-bold text-primary-900">
          {{ tr('วางไฟล์เพื่ออัปโหลด', 'Drop files to upload') }}
        </p>
        <p class="text-xs text-slate-600">
          {{ tr('รองรับ Excel (.xlsx, .xls), CSV และ ZIP', 'Supports Excel (.xlsx, .xls), CSV, and ZIP') }}
        </p>
      </div>

      <!-- State D: Complete Failure / Invalid File (Inline error inside dropzone) -->
      <div
        v-else-if="dropzoneState === 'error'"
        role="alert"
        aria-live="assertive"
        class="flex w-full max-w-lg flex-col items-center gap-2.5"
      >
        <div class="inline-flex size-12 items-center justify-center rounded-xl bg-white text-red-600">
          <AlertTriangle class="size-6" aria-hidden="true" />
        </div>

        <template v-if="singleErrorItem && singleErrorCopy">
          <p id="dropzone-error-title" class="text-base font-bold text-red-900">
            {{ singleErrorCopy.title }}
          </p>
          <p
            class="max-w-full truncate rounded-lg border border-red-200 bg-white px-3 py-1 font-mono text-xs font-semibold text-slate-800"
            :title="singleErrorItem.fileName"
          >
            {{ singleErrorItem.fileName }}
          </p>
          <p id="dropzone-error-detail" class="text-sm text-red-800">
            {{ singleErrorCopy.detail }}
          </p>
        </template>

        <template v-else>
          <p id="dropzone-error-title" class="text-base font-bold text-red-900">
            {{
              tr(
                `ไม่สามารถนำเข้าไฟล์ได้ ${batchErrorItems.length} ไฟล์`,
                `Could not import ${batchErrorItems.length} files`,
              )
            }}
          </p>
          <p id="dropzone-error-detail" class="text-sm text-red-800">
            {{
              tr(
                'ตรวจสอบรายละเอียดของแต่ละไฟล์ด้านล่าง หรือเลือกไฟล์ Excel, CSV หรือ ZIP ใหม่',
                'Review the file details below, or choose valid Excel, CSV, or ZIP files.',
              )
            }}
          </p>
        </template>

        <div class="mt-2 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            class="btn min-h-11 px-5"
            aria-describedby="dropzone-error-title dropzone-error-detail"
            @click="triggerFilePicker"
          >
            <Upload class="size-4" aria-hidden="true" />
            <span>{{ tr('เลือกไฟล์ใหม่', 'Choose another file') }}</span>
          </button>
          <button
            type="button"
            class="btn-ghost min-h-11 px-3.5 text-xs"
            @click="clearBatchFeedback"
          >
            {{ tr('ปิดแจ้งเตือน', 'Dismiss') }}
          </button>
        </div>
      </div>

      <!-- State E: Partial Success / Needs Manual Table Mapping -->
      <div
        v-else-if="dropzoneState === 'partial'"
        role="status"
        aria-live="polite"
        class="flex w-full max-w-lg flex-col items-center gap-2.5"
      >
        <div class="inline-flex size-12 items-center justify-center rounded-xl bg-white text-amber-700">
          <AlertCircle class="size-6" aria-hidden="true" />
        </div>
        <p id="dropzone-partial-msg" class="text-base font-bold text-amber-900">
          <template v-if="batchSuccessItems.length > 0 || batchPartialItems.length > 0">
            {{
              tr(
                `นำเข้าสำเร็จ ${batchSuccessItems.length + batchPartialItems.length} ไฟล์ · ต้องแก้ไข ${batchErrorItems.length + batchUnresolvedItems.length + batchPartialItems.length} รายการ`,
                `Imported ${batchSuccessItems.length + batchPartialItems.length} file(s) · ${batchErrorItems.length + batchUnresolvedItems.length + batchPartialItems.length} item(s) need attention`,
              )
            }}
          </template>
          <template v-else>
            {{
              tr(
                `มี ${dataset.pendingSheets.length} ไฟล์/ชีตที่ต้องระบุประเภทตารางด้านล่าง`,
                `${dataset.pendingSheets.length} file(s)/sheet(s) need a table type below`,
              )
            }}
          </template>
        </p>
        <p class="text-xs text-slate-700">
          {{
            tr(
              'ข้อมูลที่นำเข้าสำเร็จถูกเก็บไว้แล้ว สามารถลากไฟล์เพิ่มเติมหรือแก้ไขรายการด้านล่างได้ทันที',
              'Successfully imported tables are preserved. Drop more files here or fix items below.',
            )
          }}
        </p>
        <button
          type="button"
          class="btn mt-1 min-h-11 px-5"
          aria-describedby="dropzone-partial-msg"
          @click="triggerFilePicker"
        >
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('เลือกไฟล์เพิ่มเติม', 'Choose more files') }}</span>
        </button>
      </div>

      <!-- State F: Success -->
      <div
        v-else-if="dropzoneState === 'success'"
        role="status"
        aria-live="polite"
        class="flex w-full max-w-lg flex-col items-center gap-2.5"
      >
        <div class="file-fan" aria-hidden="true">
          <div class="file-card file-left"><FileSpreadsheet class="size-6" /><span>XLSX</span></div>
          <div class="file-card file-mid"><FileText class="size-6" /><span>CSV</span></div>
          <div class="file-card file-right"><FileArchive class="size-6" /><span>ZIP</span></div>
          <CheckCircle2 class="fan-check size-6" />
        </div>

        <template v-if="sampleNotice">
          <p id="dropzone-success-msg" class="text-base font-bold text-primary-900">
            {{
              tr(
                `โหลดชุดข้อมูลตัวอย่าง '${sampleNotice.labelTh}' ครบ 9 ตารางแล้ว`,
                `Loaded '${sampleNotice.labelEn}' sample (9 tables)`,
              )
            }}
          </p>
          <p class="text-xs text-slate-700">
            {{ tr(sampleNotice.descTh, sampleNotice.descEn) }}
          </p>
        </template>

        <template v-else>
          <p id="dropzone-success-msg" class="text-base font-bold text-primary-900">
            {{
              tr(
                `นำเข้าสำเร็จ ${batchImportedTablesCount} ตาราง จาก ${batchSuccessItems.length} ไฟล์`,
                `Imported ${batchImportedTablesCount} table(s) from ${batchSuccessItems.length} file(s)`,
              )
            }}
          </p>
          <p class="text-xs text-slate-700">
            {{
              dataset.allTablesLoaded
                ? tr('ครบทั้ง 9 ตารางแล้ว พร้อมไปขั้นตอนตรวจสอบข้อมูล หรือวางไฟล์ใหม่เพื่ออัปเดตได้', 'All 9 tables are ready for validation, or drop new files anytime to update.')
                : tr(`ยังขาดอีก ${missingSchemas.length} ตาราง ลากไฟล์ที่เหลือมาวางที่นี่ได้เลย`, `${missingSchemas.length} table(s) remaining. Drop the rest here.`)
            }}
          </p>
        </template>

        <button
          type="button"
          class="btn-ghost mt-1 min-h-11 px-4"
          aria-describedby="dropzone-success-msg"
          @click="triggerFilePicker"
        >
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ dataset.allTablesLoaded ? tr('อัปโหลดไฟล์เพื่ออัปเดต', 'Upload files to update') : tr('เลือกไฟล์เพิ่มเติม', 'Choose more files') }}</span>
        </button>
      </div>

      <!-- State A: Idle -->
      <div v-else class="flex w-full max-w-md flex-col items-center gap-2.5">
        <div class="file-fan" aria-hidden="true">
          <div class="file-card file-left"><FileSpreadsheet class="size-6" /><span>XLSX</span></div>
          <div class="file-card file-mid"><FileText class="size-6" /><span>CSV</span></div>
          <div class="file-card file-right"><FileArchive class="size-6" /><span>ZIP</span></div>
          <CheckCircle2 v-if="dataset.allTablesLoaded" class="fan-check size-6" />
        </div>
        <p id="dropzone-idle-title" class="mt-1 text-base font-bold text-slate-900">
          {{
            dataset.allTablesLoaded
              ? tr('นำเข้าครบทุกตารางแล้ว ลากไฟล์ใหม่มาวางเพื่ออัปเดตได้', 'All tables imported. Drop new files to update.')
              : dataset.hasAnyData
                ? tr('ลากไฟล์ที่เหลือมาวางที่นี่', 'Drag remaining files here')
                : tr('ลากไฟล์มาวางที่นี่', 'Drag and drop files here')
          }}
        </p>
        <button
          type="button"
          class="btn mt-1 min-h-11 px-5"
          aria-describedby="dropzone-idle-title dropzone-formats"
          @click="triggerFilePicker"
        >
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('เลือกไฟล์', 'Choose files') }}</span>
        </button>
        <p id="dropzone-formats" class="text-xs text-slate-500">
          {{ tr('รองรับ Excel (.xlsx, .xls), CSV และ ZIP', 'Supports Excel (.xlsx, .xls), CSV, and ZIP') }}
        </p>
      </div>
    </section>

    <!-- Storage Quota Notice (App-wide non-blocking notice placed below dropzone) -->
    <div
      v-if="!dataset.draftNotice.ok && dataset.draftNotice.message"
      role="status"
      aria-live="polite"
      class="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
    >
      {{ dataset.draftNotice.message }}
    </div>

    <!-- 5. File-Specific Feedback & Error Recovery List (Directly BELOW Dropzone) -->
    <section
      v-if="showFileFeedbackList"
      :aria-label="tr('ผลการนำเข้าแยกรายไฟล์', 'Per-file import feedback')"
      class="card space-y-3"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p
          class="text-sm font-bold text-slate-900"
          :role="batchErrorItems.length > 0 ? 'alert' : 'status'"
          aria-live="polite"
        >
          <template v-if="batchSuccessItems.length + batchPartialItems.length > 0 && batchErrorItems.length > 0">
            {{
              tr(
                `นำเข้าสำเร็จ ${batchSuccessItems.length + batchPartialItems.length} ไฟล์ · มีปัญหา ${batchErrorItems.length} ไฟล์`,
                `Imported ${batchSuccessItems.length + batchPartialItems.length} file(s) · ${batchErrorItems.length} failed`,
              )
            }}
          </template>
          <template v-else-if="batchErrorItems.length > 0">
            {{ tr(`พบไฟล์ที่มีปัญหา ${batchErrorItems.length} ไฟล์`, `${batchErrorItems.length} file(s) could not be imported`) }}
          </template>
          <template v-else>
            {{ tr(`อัปโหลดแล้ว ${uploadBatch.length} ไฟล์`, `Processed ${uploadBatch.length} file(s)`) }}
          </template>
        </p>
        <button
          type="button"
          class="btn-ghost min-h-9 px-3 py-1 text-xs"
          @click="clearBatchFeedback"
        >
          {{ tr('ล้างรายการ', 'Clear list') }}
        </button>
      </div>

      <!-- Compact expandable summary when > 4 files fail -->
      <div
        v-if="shouldCollapseErrors"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs"
      >
        <div class="flex items-center gap-2 font-semibold text-red-900">
          <AlertTriangle class="size-4 shrink-0 text-red-600" aria-hidden="true" />
          <span>{{ tr(`พบไฟล์ที่มีปัญหา ${batchErrorItems.length} ไฟล์`, `${batchErrorItems.length} files failed to import`) }}</span>
        </div>
        <button
          type="button"
          class="btn-ghost min-h-9 border-red-200 px-3 py-1 text-xs text-red-700"
          @click="showAllBatchErrors = true"
        >
          {{ tr('ดูรายละเอียดทั้งหมด', 'View all details') }}
        </button>
      </div>

      <ul v-if="visibleFeedbackItems.length > 0" class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <li
          v-for="item in visibleFeedbackItems"
          :key="item.id"
          class="flex flex-col gap-2 px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
          :class="item.status === 'error' ? 'bg-red-50' : item.status === 'unresolved' || item.status === 'partial' ? 'bg-amber-50' : ''"
        >
          <div class="flex min-w-0 flex-1 items-start gap-2.5">
            <CheckCircle2
              v-if="item.status === 'success'"
              class="mt-0.5 size-4 shrink-0 text-primary-700"
              aria-hidden="true"
            />
            <AlertTriangle
              v-else-if="item.status === 'error'"
              class="mt-0.5 size-4 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <AlertCircle
              v-else
              class="mt-0.5 size-4 shrink-0 text-amber-700"
              aria-hidden="true"
            />

            <div class="min-w-0 flex-1">
              <p
                class="truncate font-semibold text-slate-900"
                :title="item.fileName"
              >
                {{ item.fileName }}
              </p>
              <p
                class="mt-0.5 break-words"
                :class="item.status === 'error' ? 'text-red-800' : item.status === 'success' ? 'text-slate-600' : 'text-amber-900'"
              >
                {{ formatBatchItemMeta(item) }}
              </p>
            </div>
          </div>

          <div class="flex shrink-0 flex-wrap items-center gap-1.5 pl-6 sm:pl-0">
            <span
              v-if="item.status === 'success'"
              class="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-primary-800"
            >
              {{ tr('สำเร็จ', 'Imported') }}
            </span>

            <button
              v-if="item.status === 'error'"
              type="button"
              class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
              @click="triggerRetryBatchFile(item.id)"
            >
              <RefreshCw class="size-3.5" aria-hidden="true" />
              <span>{{ tr('เปลี่ยนไฟล์', 'Replace file') }}</span>
            </button>

            <button
              v-if="item.status === 'error'"
              type="button"
              class="inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
              :aria-label="tr(`ปิดรายการผิดพลาด ${item.fileName}`, `Dismiss error for ${item.fileName}`)"
              @click="dismissBatchItem(item.id)"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>
        </li>
      </ul>

      <div v-if="batchErrorItems.length > 4 && showAllBatchErrors" class="flex justify-end">
        <button
          type="button"
          class="btn-ghost min-h-9 px-3 py-1 text-xs"
          @click="showAllBatchErrors = false"
        >
          {{ tr('ย่อรายการไฟล์ที่มีปัญหา', 'Collapse error list') }}
        </button>
      </div>
    </section>

    <!-- Manual Table Mapping for Unresolved Files/Sheets (Placed below dropzone) -->
    <section
      v-if="dataset.pendingSheets.length > 0"
      role="region"
      aria-labelledby="unresolved-heading"
      class="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4"
    >
      <div class="flex items-start gap-2.5">
        <AlertTriangle class="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div>
          <h2 id="unresolved-heading" class="text-sm font-bold text-amber-900">
            {{
              tr(
                `ไม่สามารถระบุประเภทตารางได้ (${dataset.pendingSheets.length} รายการ)`,
                `Unrecognized tables (${dataset.pendingSheets.length} item(s))`,
              )
            }}
          </h2>
          <p class="mt-0.5 text-xs text-amber-800">
            {{ tr('กรุณาเลือกประเภทตารางที่ตรงกับแต่ละไฟล์ หรือกดข้ามหากไม่ใช่ข้อมูลตารางสอน', 'Select the matching data table for each file, or skip if not needed.') }}
          </p>
        </div>
      </div>

      <div class="space-y-2">
        <div
          v-for="item in dataset.pendingSheets"
          :key="item.id"
          class="flex flex-col gap-3 rounded-xl border border-amber-200 bg-white p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="min-w-0 flex-1">
            <p class="truncate font-bold text-slate-900" :title="item.sheet ? `${item.sourceName} [${item.sheet}]` : item.sourceName">
              {{ item.sourceName }} <span v-if="item.sheet" class="font-normal text-slate-500">[{{ item.sheet }}]</span>
            </p>
            <p class="mt-0.5 break-words text-slate-600">
              {{
                tr(
                  `${item.rows.length} แถว · คอลัมน์: ${item.headers.slice(0, 6).join(', ')}${item.headers.length > 6 ? ' ...' : ''}`,
                  `${item.rows.length} rows · Columns: ${item.headers.slice(0, 6).join(', ')}${item.headers.length > 6 ? ' ...' : ''}`,
                )
              }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select
              v-model="item.assignedType"
              class="min-h-11 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 sm:flex-none"
              :aria-label="tr(`เลือกประเภทตารางสำหรับ ${item.sourceName}`, `Select table type for ${item.sourceName}`)"
            >
              <option value="">{{ tr('เลือกประเภทตาราง...', 'Select table type...') }}</option>
              <option v-for="s in TABLE_SCHEMAS" :key="s.key" :value="s.key">{{ tr(s.labelTh, s.labelEn) }}</option>
            </select>
            <button
              type="button"
              class="btn min-h-11 px-4 text-xs"
              :disabled="!item.assignedType"
              @click="handleAssignPending(item)"
            >
              {{ tr('กำหนด', 'Assign') }}
            </button>
            <button
              type="button"
              class="btn-ghost min-h-11 px-3 text-xs"
              @click="handleDismissPending(item.id)"
            >
              {{ tr('ข้าม', 'Skip') }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Saved Datasets & Sample/Backup Utilities (Directly below Upload Dropzone & Feedback) -->
    <SavedLibraryBar
      :title="tr('คลังชุดข้อมูลที่บันทึกไว้', 'Saved Datasets Library')"
      :placeholder="tr('ตั้งชื่อชุดข้อมูล เช่น เทอม 1/2569 (ชุดใหญ่)', 'Dataset name, e.g. Term 1/2026')"
      :items="dataset.savedDatasets"
      :active-id="dataset.activeSavedId"
      :can-save="dataset.hasAnyData"
      @save="handleSaveSnapshot"
      @load="handleLoadSnapshot"
      @delete="dataset.deleteSavedSnapshot"
    />

    <section class="card space-y-3" :aria-label="tr('เครื่องมือเสริมและชุดข้อมูลตัวอย่าง', 'Sample datasets and backup tools')">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-bold text-slate-900">
            {{ tr('ชุดข้อมูลตัวอย่างและการสำรองข้อมูล', 'Sample Datasets & JSON Backup') }}
          </h2>
          <p class="text-xs text-slate-500">
            {{ tr('ทดลองใช้งานด้วยชุดข้อมูลสำเร็จรูป หรือสำรอง/กู้คืนชุดข้อมูลทั้งหมดเป็นไฟล์ JSON', 'Try a built-in dataset or back up and restore your workspace as JSON.') }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="btn-ghost min-h-10 px-3.5 py-2 text-xs"
            :aria-expanded="showSamplesPanel"
            @click="showSamplesPanel = !showSamplesPanel"
          >
            <Sparkles class="size-4" aria-hidden="true" />
            <span>{{ tr('ชุดข้อมูลตัวอย่าง', 'Sample datasets') }}</span>
            <ChevronUp v-if="showSamplesPanel" class="size-3.5" aria-hidden="true" />
            <ChevronDown v-else class="size-3.5" aria-hidden="true" />
          </button>

          <button
            v-if="dataset.hasAnyData"
            type="button"
            class="btn-ghost min-h-10 px-3.5 py-2 text-xs"
            @click="exportJsonBackup"
          >
            <Download class="size-4" aria-hidden="true" />
            <span>{{ tr('สำรอง JSON', 'Export JSON') }}</span>
          </button>

          <button
            type="button"
            class="btn-ghost min-h-10 px-3.5 py-2 text-xs"
            @click="backupInputRef?.click()"
          >
            <FileJson class="size-4" aria-hidden="true" />
            <span>{{ tr('กู้คืน JSON', 'Restore JSON') }}</span>
          </button>

          <button
            v-if="dataset.hasAnyData"
            type="button"
            class="danger-btn inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700"
            @click="handleClearAll"
          >
            <Trash2 class="trash-icon size-4" aria-hidden="true" />
            <span>{{ tr('ล้างข้อมูลทั้งหมด', 'Clear all') }}</span>
          </button>
        </div>
      </div>

      <!-- Scoped JSON Backup/Restore Feedback (never placed above dropzone) -->
      <div
        v-if="backupFeedback.text"
        :role="backupFeedback.type === 'error' ? 'alert' : 'status'"
        aria-live="polite"
        class="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium"
        :class="
          backupFeedback.type === 'error'
            ? 'border-red-200 bg-red-50 text-red-800'
            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        "
      >
        <span>{{ backupFeedback.text }}</span>
        <button
          type="button"
          class="cursor-pointer rounded p-1 text-slate-500 hover:bg-white hover:text-slate-800"
          :aria-label="tr('ปิดข้อความแจ้งเตือนการสำรองข้อมูล', 'Dismiss backup notice')"
          @click="backupFeedback = { type: '', text: '' }"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <!-- Expandable Sample Dataset Picker -->
      <div v-if="showSamplesPanel" class="pop-panel grid gap-2.5 pt-1 sm:grid-cols-2">
        <button
          v-for="sample in SAMPLE_CATALOG"
          :key="sample.id"
          type="button"
          class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-left transition-colors hover:border-primary-600 hover:bg-emerald-50"
          :disabled="ingesting"
          @click="handleLoadSample(sample.id)"
        >
          <span class="block text-sm font-bold text-slate-900">{{ tr(sample.labelTh, sample.labelEn) }}</span>
          <span class="mt-0.5 block text-xs text-slate-600">{{ tr(sample.descTh, sample.descEn) }}</span>
        </button>
      </div>
    </section>

    <!-- Required Data Tables & Import Status (Missing prioritized over Completed) -->
    <section class="space-y-4" :aria-label="tr('สถานะตารางข้อมูลทั้ง 9 ตาราง', 'Status of all 9 required tables')">
      <!-- Missing Tables -->
      <div v-if="missingSchemas.length > 0" class="card space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-bold text-slate-900">
            {{ tr(`ข้อมูลที่ยังขาด (${missingSchemas.length})`, `Missing tables (${missingSchemas.length})`) }}
          </h2>
          <span class="text-xs text-slate-500">
            {{ tr('เลือกอัปโหลดทีละตาราง หรือวางไฟล์รวมด้านบน', 'Upload per table or drop a workbook above') }}
          </span>
        </div>

        <TransitionGroup tag="ul" name="row" class="relative divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          <li
            v-for="schema in missingSchemas"
            :key="schema.key"
            class="space-y-2 px-4 py-3"
          >
            <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex min-w-0 flex-1 items-start gap-2.5">
                <Circle class="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-semibold text-slate-900">{{ tr(schema.labelTh, schema.labelEn) }}</p>
                  <p class="text-xs text-slate-500">{{ tr('ยังไม่ได้นำเข้า', 'Not imported yet') }}</p>
                </div>
              </div>
              <button
                type="button"
                class="btn-ghost min-h-11 shrink-0 px-3.5 py-2 text-xs"
                :disabled="ingesting"
                @click="triggerReplaceTable(schema.key)"
              >
                <FileSpreadsheet class="size-4" aria-hidden="true" />
                <span>{{ tr('เลือกไฟล์', 'Select file') }}</span>
              </button>
            </div>

            <!-- Inline table-level error (scoped to this row) -->
            <div
              v-if="tableErrors[schema.key]"
              role="alert"
              class="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle class="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <p class="truncate font-semibold text-red-900" :title="tableErrors[schema.key].fileName">
                    {{ tableErrors[schema.key].fileName }}
                  </p>
                  <p class="text-red-800">
                    {{ formatUploadError(tableErrors[schema.key].errorCode, tableErrors[schema.key].errorMeta).detail }}
                  </p>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  class="btn-ghost min-h-9 px-2.5 py-1 text-xs"
                  @click="triggerReplaceTable(schema.key)"
                >
                  {{ tr('ลองใหม่', 'Retry') }}
                </button>
                <button
                  type="button"
                  class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600"
                  :aria-label="tr(`ปิดข้อผิดพลาดของ ${schema.labelTh}`, `Dismiss error for ${schema.labelEn}`)"
                  @click="dismissTableError(schema.key)"
                >
                  <X class="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </li>
        </TransitionGroup>
      </div>

      <!-- Imported / Completed Tables (Collapsible when missing tables exist) -->
      <div v-if="loadedSchemas.length > 0" class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <CheckCircle2 class="size-5 text-primary-700" aria-hidden="true" />
            <h2 class="text-sm font-bold text-slate-900">
              {{ tr(`นำเข้าแล้ว (${loadedSchemas.length})`, `Imported (${loadedSchemas.length})`) }}
            </h2>
          </div>

          <button
            v-if="missingSchemas.length > 0"
            type="button"
            class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
            :aria-expanded="isLoadedSectionExpanded"
            @click="showLoadedTables = !showLoadedTables"
          >
            <span>{{ isLoadedSectionExpanded ? tr('ซ่อน', 'Hide') : tr('แสดง', 'Show') }}</span>
            <ChevronUp v-if="isLoadedSectionExpanded" class="size-4" aria-hidden="true" />
            <ChevronDown v-else class="size-4" aria-hidden="true" />
          </button>
        </div>

        <TransitionGroup
          v-if="isLoadedSectionExpanded"
          tag="ul"
          name="row"
          class="relative divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white"
        >
          <li
            v-for="schema in loadedSchemas"
            :key="schema.key"
            class="space-y-2 px-4 py-3"
          >
            <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex min-w-0 flex-1 items-start gap-2.5">
                <CheckCircle2 class="mt-0.5 size-4 shrink-0 text-primary-700" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-semibold text-slate-900">{{ tr(schema.labelTh, schema.labelEn) }}</p>
                  <p
                    class="truncate text-xs text-slate-600"
                    :title="dataset.tables[schema.key].sourceName"
                  >
                    {{ dataset.tables[schema.key].sourceName }}<span v-if="dataset.tables[schema.key].sheet"> ({{ dataset.tables[schema.key].sheet }})</span>
                    · {{ dataset.tables[schema.key].rows.length.toLocaleString() }} {{ tr('แถว', 'rows') }}
                  </p>
                  <p v-if="tableNotices[schema.key]" class="mt-0.5 text-[11px] font-medium text-primary-700">
                    {{ tr(tableNotices[schema.key].th, tableNotices[schema.key].en) }}
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
                  @click="openTablePreview(schema.key)"
                >
                  <Eye class="size-3.5" aria-hidden="true" />
                  <span>{{ tr('ดูข้อมูล', 'Preview') }}</span>
                </button>
                <button
                  type="button"
                  class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
                  :disabled="ingesting"
                  @click="triggerReplaceTable(schema.key)"
                >
                  <RefreshCw class="size-3.5" aria-hidden="true" />
                  <span>{{ tr('เปลี่ยนไฟล์', 'Replace') }}</span>
                </button>
                <button
                  type="button"
                  class="danger-btn inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-white text-red-600"
                  :aria-label="tr(`นำตาราง ${schema.labelTh} ออก`, `Remove ${schema.labelEn}`)"
                  @click="handleRemoveTable(schema.key)"
                >
                  <Trash2 class="trash-icon size-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <!-- Inline replacement error (preserves existing valid table data!) -->
            <div
              v-if="tableErrors[schema.key]"
              role="alert"
              class="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div class="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle class="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <p class="truncate font-semibold text-red-900" :title="tableErrors[schema.key].fileName">
                    {{ tr(`เปลี่ยนไฟล์ไม่สำเร็จ: ${tableErrors[schema.key].fileName}`, `Replacement failed: ${tableErrors[schema.key].fileName}`) }}
                  </p>
                  <p class="text-red-800">
                    {{ formatUploadError(tableErrors[schema.key].errorCode, tableErrors[schema.key].errorMeta).detail }}
                    {{ tr(' (ข้อมูลเดิมยังคงอยู่ครบถ้วน)', ' (Previous valid data was preserved.)') }}
                  </p>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  class="btn-ghost min-h-9 px-2.5 py-1 text-xs"
                  @click="triggerReplaceTable(schema.key)"
                >
                  {{ tr('ลองใหม่', 'Retry') }}
                </button>
                <button
                  type="button"
                  class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600"
                  :aria-label="tr(`ปิดข้อผิดพลาดของ ${schema.labelTh}`, `Dismiss error for ${schema.labelEn}`)"
                  @click="dismissTableError(schema.key)"
                >
                  <X class="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </li>
        </TransitionGroup>
      </div>
    </section>

    <!-- Hidden File Inputs (all reset value on change so identical file re-upload always triggers) -->
    <input ref="fileInputRef" type="file" multiple accept=".xlsx,.xls,.csv,.zip" class="hidden" @change="onFileChange" />
    <input ref="retryFileInputRef" type="file" accept=".xlsx,.xls,.csv,.zip" class="hidden" @change="onRetryBatchFileChange" />
    <input ref="replaceInputRef" type="file" accept=".xlsx,.xls,.csv,.zip" class="hidden" @change="onReplaceFileChange" />
    <input ref="backupInputRef" type="file" accept=".json,application/json" class="hidden" @change="handleRestoreJson" />

    <!-- 8. Sticky Continue to Validation Action -->
    <section v-if="dataset.hasAnyData" class="action-bar sticky bottom-3 z-10 shadow-md">
      <p class="text-sm font-bold text-slate-900">
        {{
          dataset.allTablesLoaded
            ? tr('นำเข้าครบ 9 ตารางแล้ว พร้อมตรวจสอบข้อมูล', 'All 9 tables imported — ready to validate')
            : tr(`ยังขาดอีก ${missingSchemas.length} ตาราง (สามารถตรวจสอบข้อมูลที่มีก่อนได้)`, `${missingSchemas.length} table(s) remaining`)
        }}
      </p>
      <RouterLink to="/validate" class="btn min-h-11 px-5">
        <span>{{ tr('ตรวจสอบข้อมูล', 'Validate data') }}</span>
        <ArrowRight class="size-4" aria-hidden="true" />
      </RouterLink>
    </section>

    <!-- Table Preview Dialog -->
    <dialog
      ref="previewDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-5xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @click="(e) => e.target === previewDialogRef && closeTablePreview()"
    >
      <div v-if="previewSchema && previewTable" class="flex flex-col">
        <div class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div class="min-w-0">
            <h3 class="text-base font-bold">
              {{ tr(previewSchema.labelTh, previewSchema.labelEn) }} ({{ previewTable.rows.length.toLocaleString() }} {{ tr('แถว', 'rows') }})
            </h3>
            <p class="truncate text-xs text-slate-500" :title="previewTable.sourceName">
              {{ previewTable.sourceName }}<span v-if="previewTable.sheet"> ({{ previewTable.sheet }})</span>
              · {{ tr('แสดง 30 แถวแรก', 'Showing first 30 rows') }}
            </p>
          </div>
          <button
            type="button"
            class="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            :aria-label="tr('ปิดหน้าต่างดูข้อมูล', 'Close table preview')"
            @click="closeTablePreview"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>
        <div class="max-h-[65vh] overflow-auto p-5">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50">
                <th class="px-2.5 py-2 font-bold text-slate-500">#</th>
                <th v-for="col in previewTable.columns" :key="col" class="whitespace-nowrap px-3 py-2 font-mono font-bold text-slate-700">{{ col }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="(row, idx) in previewTable.rows.slice(0, 30)" :key="idx">
                <td class="px-2.5 py-2 tabular-nums text-slate-400">{{ idx + 1 }}</td>
                <td v-for="col in previewTable.columns" :key="col" class="whitespace-nowrap px-3 py-2 text-slate-700">{{ row[col] }}</td>
              </tr>
              <tr v-if="previewTable.rows.length === 0">
                <td :colspan="previewTable.columns.length + 1" class="py-8 text-center text-slate-500">
                  {{ tr('ตารางนี้ไม่มีแถวข้อมูล', 'This table has no data rows.') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </dialog>

    <ActionModal ref="modalRef" />
  </div>
</template>

<!-- Unscoped Upload Dropzone, File-Fan Cards, Animations & Dark Mode (AGENTS.md Rule 1 compliant) -->
<style>
.upload-page .upload-dropzone {
  transition: border-color 0.18s ease, background-color 0.18s ease, transform 0.2s ease, box-shadow 0.2s ease;
}

.upload-page .upload-dropzone:hover:not(.is-error) {
  transform: translateY(-2px);
  box-shadow: 0 8px 20px rgb(4 120 87 / 0.12);
}

.upload-page .upload-dropzone.is-dragging {
  transform: scale(1.015);
}

/* Signature 3-card XLSX / CSV / ZIP fan animation */
.upload-page .file-fan {
  position: relative;
  width: 9rem;
  height: 4.5rem;
  margin: 0 auto;
}

.upload-page .file-card {
  position: absolute;
  left: 50%;
  top: 0.25rem;
  width: 3rem;
  height: 3.75rem;
  margin-left: -1.5rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border: 1px solid #a7f3d0;
  border-radius: 0.5rem;
  background: #ecfdf5;
  color: #047857;
  font-size: 10px;
  font-weight: 700;
  box-shadow: 0 2px 6px rgb(6 78 59 / 0.12);
  transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.upload-page .file-left {
  transform: translateX(-1.5rem) rotate(-10deg);
}

.upload-page .file-mid {
  z-index: 1;
  background: #ffffff;
}

.upload-page .file-right {
  transform: translateX(1.5rem) rotate(10deg);
}

.upload-page .upload-dropzone:hover .file-left,
.upload-page .upload-dropzone.is-dragging .file-left {
  transform: translateX(-2.75rem) rotate(-18deg);
}

.upload-page .upload-dropzone:hover .file-mid,
.upload-page .upload-dropzone.is-dragging .file-mid {
  transform: translateY(-0.4rem);
}

.upload-page .upload-dropzone:hover .file-right,
.upload-page .upload-dropzone.is-dragging .file-right {
  transform: translateX(2.75rem) rotate(18deg);
}

.upload-page .fan-check {
  position: absolute;
  z-index: 2;
  right: 2.25rem;
  bottom: 0;
  border-radius: 9999px;
  background: #ffffff;
  color: #047857;
  animation: upload-pop 0.3s ease-out;
}

/* Danger button hover & trash-icon shake */
.upload-page .danger-btn {
  transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, transform 0.12s ease;
}

.upload-page .danger-btn:hover,
.upload-page .danger-btn:focus-visible {
  background-color: #dc2626;
  border-color: #dc2626;
  color: #ffffff;
}

.upload-page .danger-btn:active {
  transform: scale(0.95);
}

.upload-page .danger-btn:hover .trash-icon,
.upload-page .danger-btn:focus-visible .trash-icon {
  animation: upload-shake 0.4s ease-in-out 2;
}

.upload-page .pop-panel {
  animation: upload-pop 0.16s ease-out;
}

/* Smooth table row list transitions */
.upload-page .row-move,
.upload-page .row-enter-active {
  transition: transform 0.35s ease, opacity 0.35s ease;
}

.upload-page .row-enter-from {
  opacity: 0;
  transform: translateX(-12px);
}

@keyframes upload-shake {
  25% { transform: rotate(-15deg); }
  75% { transform: rotate(15deg); }
}

@keyframes upload-pop {
  from { opacity: 0; transform: translateY(-4px) scale(0.96); }
}

/* Dark Mode support for File-Fan Cards & Dropzone States */
:root[data-theme="dark"] .upload-page .file-card {
  border-color: rgba(52, 211, 153, 0.35);
  background: #102a23;
  color: #6ee7b7;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
}

:root[data-theme="dark"] .upload-page .file-mid {
  background: #15352c;
}

:root[data-theme="dark"] .upload-page .fan-check {
  background: #0d1f1b;
  color: #34d399;
}

:root[data-theme="dark"] .upload-page .upload-dropzone.is-dragging {
  border-color: #34d399;
  background-color: rgba(16, 185, 129, 0.18);
}

:root[data-theme="dark"] .upload-page .upload-dropzone.is-error {
  border-color: rgba(248, 113, 113, 0.65);
  background-color: rgba(239, 68, 68, 0.14);
}

:root[data-theme="dark"] .upload-page .upload-dropzone.is-partial {
  border-color: rgba(251, 191, 36, 0.55);
  background-color: rgba(245, 158, 11, 0.14);
}

:root[data-theme="dark"] .upload-page .upload-dropzone.is-success {
  border-color: rgba(52, 211, 153, 0.55);
  background-color: rgba(16, 185, 129, 0.14);
}

@media (prefers-reduced-motion: reduce) {
  .upload-page .upload-dropzone:hover,
  .upload-page .upload-dropzone.is-dragging,
  .upload-page .file-card,
  .upload-page .fan-check,
  .upload-page .pop-panel,
  .upload-page .danger-btn:hover .trash-icon,
  .upload-page .danger-btn:focus-visible .trash-icon,
  .upload-page .row-move,
  .upload-page .row-enter-active {
    animation: none !important;
    transition: none !important;
    transform: none !important;
  }
}
</style>
