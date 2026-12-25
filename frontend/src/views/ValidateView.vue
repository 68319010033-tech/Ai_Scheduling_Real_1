<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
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
  Save,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { applySelectedAutoFixes, applySingleAutoFix, runSafeAutoFixAll } from '../lib/autoCorrect'
import { downloadCsvFile } from '../lib/csv'
import { tr } from '../lib/preferences'
import { CANONICAL_DAYS, CANONICAL_ROOM_TYPES, TABLE_SCHEMAS } from '../lib/schema'
import { validateDatasetTables } from '../lib/validate'
import { useAuth } from '../stores/auth'
import { useDatasetStore } from '../stores/dataset'

const PAGE_SIZE = 100
const auth = useAuth()
const dataset = useDatasetStore()
const backendCleaning = ref(false)

const activeTableKey = ref('sections')
const issueTab = ref('auto') // 'auto' | 'manual' | 'warnings'
const selectedSuggestionIds = ref([])
const searchQuery = ref('')
const errorsOnly = ref(false)
const currentPage = ref(1)
const focusedCellKey = ref('')
const showCleansingLog = ref(false)
const saveCleanName = ref('')
const modalRef = ref(null)
const actionBarRef = ref(null)

const validation = ref({
  errors: [],
  warnings: [],
  autoFixableCount: 0,
  manualCount: 0,
  passed: false,
})

function runValidation(scrollOnPass = false) {
  const result = validateDatasetTables(dataset.tables)
  validation.value = result
  dataset.setValidationResult(result)
  selectedSuggestionIds.value = result.errors.filter((e) => e.autoFixable).map((e) => e.id)

  if (result.autoFixableCount > 0) issueTab.value = 'auto'
  else if (result.manualCount > 0) issueTab.value = 'manual'
  else if (result.warnings.length > 0) issueTab.value = 'warnings'

  if (scrollOnPass && result.passed && dataset.allTablesLoaded) {
    nextTick(() => {
      actionBarRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }
}

const autoFixIssues = computed(() => validation.value.errors.filter((e) => e.autoFixable))
const manualIssues = computed(() => validation.value.errors.filter((e) => !e.autoFixable))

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
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })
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
    tr(`ต้องการลบแถวที่ ${rowIndex + 2} ออกจากตาราง ${activeTableKey.value} ใช่หรือไม่?`, `Delete row ${rowIndex + 2} from ${activeTableKey.value}?`),
    tr('ลบแถว', 'Delete Row'),
    { title: tr('ยืนยันการลบแถว', 'Confirm Row Deletion'), tone: 'danger' },
  )
  if (!ok) return
  dataset.deleteRow(activeTableKey.value, rowIndex, 'manual')
  runValidation(true)
}

function handleFixSingle(issue) {
  if (applySingleAutoFix(dataset, issue)) {
    runValidation(true)
  }
}

function handleFixSelected() {
  const chosen = autoFixIssues.value.filter((i) => selectedSuggestionIds.value.includes(i.id))
  if (chosen.length === 0) return
  const res = applySelectedAutoFixes(dataset, chosen)
  if (res.applied > 0) {
    runValidation(true)
  }
}

function handleAutoFixAll() {
  const { applied, validation: nextVal } = runSafeAutoFixAll(dataset)
  validation.value = nextVal
  selectedSuggestionIds.value = nextVal.errors.filter((e) => e.autoFixable).map((e) => e.id)
  if (applied > 0) {
    if (nextVal.passed && dataset.allTablesLoaded) {
      nextTick(() => actionBarRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    }
  }
}

function handleUndo() {
  if (dataset.undoLastChange()) {
    runValidation(false)
  }
}

function toggleSelectAllSuggestions(checked) {
  selectedSuggestionIds.value = checked ? autoFixIssues.value.map((i) => i.id) : []
}

function downloadCleansingLogCsv() {
  const columns = ['timestamp', 'table', 'sourceFile', 'row', 'column', 'previousValue', 'newValue', 'actor']
  downloadCsvFile('CLEANSING_LOG.csv', columns, dataset.cleansingLog)
}

async function handleBackendAutoClean() {
  if (!auth.backendOnline || backendCleaning.value) return
  backendCleaning.value = true
  try {
    const res = await dataset.runBackendAutoClean()
    runValidation(true)
    const count = res?.summary?.totalFixesApplied ?? 0
    await modalRef.value?.notify(
      tr(
        `Backend Auto-Clean แก้ไขข้อมูลสำเร็จ ${count} รายการ (exact: ${res?.summary?.fixesByConfidence?.exact ?? 0}, inferred: ${res?.summary?.fixesByConfidence?.inferred ?? 0}, estimated: ${res?.summary?.fixesByConfidence?.estimated ?? 0})`,
        `Backend Auto-Clean applied ${count} fix(es) (exact: ${res?.summary?.fixesByConfidence?.exact ?? 0}, inferred: ${res?.summary?.fixesByConfidence?.inferred ?? 0}, estimated: ${res?.summary?.fixesByConfidence?.estimated ?? 0}).`,
      ),
      { title: tr('ทำความสะอาดข้อมูลเสร็จสิ้น', 'Auto-Clean Completed'), tone: 'primary' },
    )
  } catch (err) {
    await modalRef.value?.notify(
      err?.message || tr('ไม่สามารถเรียก Backend Auto-Clean ได้', 'Backend Auto-Clean failed.'),
      { title: tr('เกิดข้อผิดพลาด', 'Error'), tone: 'error' },
    )
  } finally {
    backendCleaning.value = false
  }
}

async function handleSaveCleanedDataset() {
  const name = saveCleanName.value.trim()
  if (!name) return
  const saved = await dataset.saveCurrentSnapshot(name)
  if (saved) {
    saveCleanName.value = ''
    modalRef.value?.notify(
      tr(`บันทึกชุดข้อมูลสะอาด '${saved.name}' เรียบร้อยแล้ว`, `Saved cleaned dataset '${saved.name}'.`),
      { title: tr('บันทึกสำเร็จ', 'Saved'), tone: 'primary' },
    )
  }
}

async function handleLoadSavedDataset(event) {
  const id = event.target?.value
  if (!id) return
  const found = dataset.savedDatasets.find((s) => s.id === id)
  if (found && (await dataset.loadSavedSnapshot(found))) {
    runValidation(false)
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
  if (dataset.hasAnyData) {
    runValidation(false)
  }
})
</script>

<template>
  <div class="workspace space-y-5">
    <WorkflowHeader
      :title="tr('2. ตรวจสอบและแก้ไขข้อมูล (9 ตาราง)', '2. Validate & Clean Data (9 Tables)')"
      :description="tr('ตรวจสอบความถูกต้อง ความเชื่อมโยงข้ามตาราง และเงื่อนไขความเป็นไปได้ H1–H12 แยกชัดเจนระหว่างแก้อัตโนมัติแบบปลอดภัย vs แก้ด้วยตนเอง', 'Verify schema integrity, cross-table foreign keys, and H1–H12 feasibility with strict Safe Auto-Fix vs Manual Review separation.')"
    >
      <button
        v-if="dataset.undoStack.length > 0"
        type="button"
        class="btn-ghost"
        @click="handleUndo"
      >
        <Undo2 class="size-4" />
        <span>{{ tr(`ย้อนกลับ (${dataset.undoStack.length})`, `Undo (${dataset.undoStack.length})`) }}</span>
      </button>
      <button v-if="dataset.hasAnyData" type="button" class="btn-ghost" @click="runValidation(false)">
        <RefreshCw class="size-4" />
        <span>{{ tr('ตรวจซ้ำ', 'Revalidate') }}</span>
      </button>
    </WorkflowHeader>

    <!-- Empty State Guard -->
    <section v-if="!dataset.hasAnyData" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Upload class="size-6" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ยังไม่มีข้อมูลสำหรับตรวจสอบ', 'No dataset loaded to validate') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณานำเข้าไฟล์ Excel 9 ชีต หรือ CSV 9 ไฟล์ในขั้นตอนที่ 1 ก่อน', 'Please import your 9-sheet Excel or 9 CSV files in Step 1 first.') }}
      </p>
      <div class="mt-5">
        <RouterLink to="/upload" class="btn">
          <Upload class="size-4" />
          <span>{{ tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Summary KPI Grid (2 cols mobile, 4 cols desktop) -->
      <section class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <article class="metric">
          <p class="text-xs font-semibold text-slate-500">{{ tr('ตารางพร้อมใช้', 'Ready Tables') }}</p>
          <p class="metric-value text-primary-900">{{ dataset.loadedCount }}/9</p>
          <p class="mt-1 text-xs text-slate-500">
            {{ dataset.allTablesLoaded ? tr('ครบทั้ง 9 ตาราง', 'All 9 loaded') : tr(`ขาด ${dataset.missingTables.length} ตาราง`, `${dataset.missingTables.length} missing`) }}
          </p>
        </article>

        <article class="metric">
          <p class="text-xs font-semibold text-slate-500">{{ tr('ตอนเรียนและคาบรวม', 'Sections & Periods') }}</p>
          <p class="metric-value text-primary-900">{{ dataset.summaryCounts.sections }}</p>
          <p class="mt-1 text-xs text-slate-500">
            {{ tr(`${dataset.summaryCounts.totalWeeklyPeriods} คาบ/สัปดาห์`, `${dataset.summaryCounts.totalWeeklyPeriods} periods/week`) }}
          </p>
        </article>

        <article class="metric">
          <p class="text-xs font-semibold text-slate-500">{{ tr('ข้อผิดพลาด (Errors)', 'Errors') }}</p>
          <p
            class="metric-value"
            :class="validation.errors.length === 0 ? 'text-emerald-700' : 'text-red-700'"
          >
            {{ validation.errors.length }}
          </p>
          <p class="mt-1 text-xs text-slate-500">
            {{ tr(`แก้อัตโนมัติได้ ${validation.autoFixableCount} • แก้เอง ${validation.manualCount}`, `Auto-fix ${validation.autoFixableCount} • Manual ${validation.manualCount}`) }}
          </p>
        </article>

        <article class="metric">
          <p class="text-xs font-semibold text-slate-500">{{ tr('คำเตือน (Warnings)', 'Warnings') }}</p>
          <p
            class="metric-value"
            :class="validation.warnings.length === 0 ? 'text-primary-900' : 'text-amber-700'"
          >
            {{ validation.warnings.length }}
          </p>
          <p class="mt-1 text-xs text-slate-500">
            {{
              dataset.validationState.status === 'passed'
                ? tr('สถานะ: ผ่านการตรวจสอบ', 'Status: Passed')
                : dataset.validationState.status === 'issues'
                  ? tr('สถานะ: พบประเด็นต้องแก้ไข', 'Status: Issues Found')
                  : tr('สถานะ: ยังไม่ตรวจ', 'Status: Unchecked')
            }}
          </p>
        </article>
      </section>

      <!-- Storage Feedback Banner -->
      <div
        v-if="!dataset.draftNotice.ok && dataset.draftNotice.message"
        role="status"
        aria-live="polite"
        class="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900"
      >
        {{ dataset.draftNotice.message }}
      </div>

      <!-- Issue List ABOVE Editor (CLAUDE-frontend.md + Safe Auto-Fix Boundary) -->
      <section v-if="validation.errors.length > 0 || validation.warnings.length > 0" class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                issueTab === 'auto'
                  ? 'bg-primary-700 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="issueTab = 'auto'"
            >
              {{ tr(`แก้อัตโนมัติได้ปลอดภัย (${autoFixIssues.length})`, `Safe Auto-Fixable (${autoFixIssues.length})`) }}
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                issueTab === 'manual'
                  ? 'bg-red-600 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="issueTab = 'manual'"
            >
              {{ tr(`ต้องแก้ไขด้วยตนเอง (${manualIssues.length})`, `Manual Review (${manualIssues.length})`) }}
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :class="
                issueTab === 'warnings'
                  ? 'bg-amber-600 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="issueTab = 'warnings'"
            >
              {{ tr(`คำเตือน (${validation.warnings.length})`, `Warnings (${validation.warnings.length})`) }}
            </button>
          </div>

          <div v-if="autoFixIssues.length > 0 || (auth.backendOnline && validation.errors.length > 0)" class="flex flex-wrap items-center gap-2">
            <button
              v-if="autoFixIssues.length > 0"
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              :disabled="selectedSuggestionIds.length === 0"
              @click="handleFixSelected"
            >
              <span>{{ tr(`ยืนยันแก้เฉพาะที่เลือก (${selectedSuggestionIds.length})`, `Apply Selected (${selectedSuggestionIds.length})`) }}</span>
            </button>
            <button
              v-if="autoFixIssues.length > 0"
              type="button"
              class="btn min-h-9 px-3.5 py-1.5 text-xs"
              @click="handleAutoFixAll"
            >
              <Wand2 class="size-3.5" />
              <span>{{ tr(`แก้อัตโนมัติทั้งหมด (${autoFixIssues.length})`, `Auto-Fix All (${autoFixIssues.length})`) }}</span>
            </button>
            <button
              v-if="auth.backendOnline && validation.errors.length > 0"
              type="button"
              class="btn-ghost min-h-9 border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs text-primary-900"
              :disabled="backendCleaning"
              @click="handleBackendAutoClean"
            >
              <Sparkles class="size-3.5 text-primary-700" />
              <span>{{ backendCleaning ? tr('กำลังทำ Backend Auto-Clean...', 'Running Backend Auto-Clean...') : tr('Backend Auto-Clean (รวมแก้ FK/ความจุ)', 'Backend Auto-Clean (Full Repair)') }}</span>
            </button>
          </div>
        </div>

        <!-- Auto-Fixable Preview List (Ask Before Cleaning) -->
        <div v-if="issueTab === 'auto'" class="space-y-2">
          <div v-if="autoFixIssues.length > 0" class="flex items-center justify-between border-b border-slate-100 pb-2 text-xs text-slate-600">
            <label class="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                :checked="selectedSuggestionIds.length === autoFixIssues.length"
                @change="toggleSelectAllSuggestions($event.target.checked)"
              />
              <span>{{ tr('เลือกข้อเสนอทั้งหมด (ตรวจก่อนกดยืนยัน — การแก้ช่องอื่นจะไม่แอบรับข้อเสนอนี้)', 'Select all suggestions (preview before apply — manual edits never auto-accept unrelated suggestions)') }}</span>
            </label>
          </div>

          <div v-if="autoFixIssues.length === 0" class="rounded-xl bg-emerald-50 p-4 text-center text-xs font-medium text-emerald-800">
            {{ tr('ไม่พบประเด็นที่ต้องแก้อัตโนมัติแล้ว', 'No remaining auto-fixable issues.') }}
          </div>

          <div v-else class="max-h-72 space-y-2 overflow-y-auto pr-1">
            <div
              v-for="issue in autoFixIssues"
              :key="issue.id"
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs"
            >
              <div class="flex min-w-0 flex-1 items-start gap-2.5">
                <input
                  v-model="selectedSuggestionIds"
                  type="checkbox"
                  :value="issue.id"
                  class="mt-1"
                  :aria-label="tr(`เลือกข้อเสนอ ${issue.tableKey}`, `Select suggestion for ${issue.tableKey}`)"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-primary-900">{{ issue.tableKey }}</span>
                    <span v-if="issue.rowIndex !== null" class="text-slate-600">
                      {{ tr(`แถว ${issue.rowIndex + 2} • ${issue.column}`, `Row ${issue.rowIndex + 2} • ${issue.column}`) }}
                    </span>
                    <span class="font-bold text-slate-800">{{ tr(issue.titleTh, issue.titleEn) }}</span>
                  </div>
                  <div class="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span class="rounded bg-red-50 px-1.5 py-0.5 text-red-700 line-through">{{ issue.originalValue }}</span>
                    <span class="text-slate-400">→</span>
                    <span class="rounded bg-white px-1.5 py-0.5 font-bold text-emerald-800">{{ issue.suggestedValue }}</span>
                  </div>
                  <p class="mt-0.5 text-slate-600">{{ tr(issue.reasonTh, issue.reasonEn) }}</p>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  class="btn-ghost min-h-8 px-2.5 py-1 text-xs"
                  @click="goToIssue(issue)"
                >
                  <ExternalLink class="size-3.5" />
                  <span>{{ tr('ไปที่แถว', 'Go to Row') }}</span>
                </button>
                <button
                  type="button"
                  class="btn min-h-8 px-2.5 py-1 text-xs"
                  @click="handleFixSingle(issue)"
                >
                  {{ tr('แก้รายการนี้', 'Fix') }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Manual Review Only List -->
        <div v-else-if="issueTab === 'manual'" class="space-y-2">
          <div v-if="manualIssues.length === 0" class="rounded-xl bg-emerald-50 p-4 text-center text-xs font-medium text-emerald-800">
            {{ tr('ไม่พบข้อผิดพลาดที่ต้องแก้ไขด้วยตนเองแล้ว', 'No manual-review errors remaining.') }}
          </div>
          <div v-else class="max-h-72 space-y-2 overflow-y-auto pr-1">
            <div
              v-for="issue in manualIssues"
              :key="issue.id"
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs"
            >
              <div class="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertCircle class="mt-0.5 size-4 shrink-0 text-red-600" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-red-800">{{ issue.tableKey }}</span>
                    <span v-if="issue.rowIndex !== null" class="text-slate-600">
                      {{ tr(`แถว ${issue.rowIndex + 2} • ${issue.column}`, `Row ${issue.rowIndex + 2} • ${issue.column}`) }}
                    </span>
                    <span class="font-bold text-red-900">{{ tr(issue.titleTh, issue.titleEn) }}</span>
                  </div>
                  <p class="mt-0.5 text-slate-700">{{ tr(issue.reasonTh, issue.reasonEn) }}</p>
                </div>
              </div>
              <button
                v-if="issue.rowIndex !== null"
                type="button"
                class="btn-ghost min-h-8 shrink-0 px-2.5 py-1 text-xs"
                @click="goToIssue(issue)"
              >
                <ExternalLink class="size-3.5" />
                <span>{{ tr('ไปยังแถวนี้', 'Go to Row') }}</span>
              </button>
              <RouterLink v-else to="/upload" class="btn-ghost min-h-8 shrink-0 px-2.5 py-1 text-xs">
                <span>{{ tr('อัปโหลดไฟล์', 'Upload') }}</span>
              </RouterLink>
            </div>
          </div>
        </div>

        <!-- Warnings List -->
        <div v-else class="space-y-2">
          <div v-if="validation.warnings.length === 0" class="rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-600">
            {{ tr('ไม่มีคำเตือนเพิ่มเติม', 'No warnings.') }}
          </div>
          <div v-else class="max-h-72 space-y-2 overflow-y-auto pr-1">
            <div
              v-for="warn in validation.warnings"
              :key="warn.id"
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs"
            >
              <div class="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-700" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-amber-900">{{ warn.tableKey }}</span>
                    <span v-if="warn.rowIndex !== null" class="text-slate-600">
                      {{ tr(`แถว ${warn.rowIndex + 2} • ${warn.column}`, `Row ${warn.rowIndex + 2} • ${warn.column}`) }}
                    </span>
                    <span class="font-bold text-amber-900">{{ tr(warn.titleTh, warn.titleEn) }}</span>
                  </div>
                  <p class="mt-0.5 text-slate-700">{{ tr(warn.reasonTh, warn.reasonEn) }}</p>
                </div>
              </div>
              <button
                v-if="warn.rowIndex !== null"
                type="button"
                class="btn-ghost min-h-8 shrink-0 px-2.5 py-1 text-xs"
                @click="goToIssue(warn)"
              >
                <ExternalLink class="size-3.5" />
                <span>{{ tr('ไปที่แถว', 'Go to Row') }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Passed State & Optional Save Cleaned Dataset Card -->
      <section
        v-if="validation.passed && dataset.allTablesLoaded"
        class="card space-y-4 border-emerald-300 bg-emerald-50"
      >
        <div class="flex flex-wrap items-center gap-3">
          <div class="inline-flex size-10 items-center justify-center rounded-xl bg-primary-700 text-white">
            <CheckCircle2 class="size-5" />
          </div>
          <div>
            <h2 class="text-base font-bold text-primary-900">
              {{ tr('ข้อมูลครบทั้ง 9 ตารางและผ่านการตรวจสอบ 0 ข้อผิดพลาดแล้ว!', 'All 9 tables passed validation with 0 errors!') }}
            </h2>
            <p class="text-xs text-slate-700">
              {{ tr('สามารถบันทึกชุดข้อมูลที่ทำความสะอาดแล้วลงคลัง (ไม่บังคับ) หรือไปจัดตารางสอนได้ทันที', 'Optionally save this cleaned dataset snapshot, or proceed directly to schedule generation.') }}
            </p>
          </div>
        </div>

        <form class="flex flex-wrap items-center gap-2" @submit.prevent="handleSaveCleanedDataset">
          <input
            v-model="saveCleanName"
            type="text"
            :placeholder="tr('ตั้งชื่อชุดข้อมูลสะอาด เช่น ชุดข้อมูลผ่านตรวจ เทอม 1/2569', 'Name cleaned dataset, e.g. Clean Term 1/2026')"
            class="min-h-10 min-w-[240px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
          />
          <button type="submit" class="btn min-h-10 px-4 py-2 text-xs" :disabled="!saveCleanName.trim()">
            <Save class="size-4" />
            <span>{{ tr('บันทึกชุดข้อมูลสะอาด', 'Save Cleaned Dataset') }}</span>
          </button>
        </form>

        <!-- Saved-dataset selector placed below name only when saved datasets exist -->
        <div v-if="dataset.savedDatasets.length > 0" class="flex flex-wrap items-center gap-2 border-t border-emerald-200 pt-3 text-xs">
          <label for="saved-ds-select" class="font-semibold text-slate-700">
            {{ tr('หรือสลับไปเปิดชุดข้อมูลที่บันทึกไว้:', 'Or switch to a saved dataset:') }}
          </label>
          <select
            id="saved-ds-select"
            :value="dataset.activeSavedId"
            class="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
            @change="handleLoadSavedDataset"
          >
            <option value="">{{ tr('-- เลือกชุดข้อมูลที่บันทึกไว้ --', '-- Select Saved Dataset --') }}</option>
            <option v-for="item in dataset.savedDatasets" :key="item.id" :value="item.id">
              {{ item.name }} ({{ item.meta }})
            </option>
          </select>
        </div>
      </section>

      <!-- Inline 9-Table Data Editor -->
      <section class="card space-y-4">
        <!-- Per-Table Tabs with Error Counts -->
        <div class="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
          <button
            v-for="schema in TABLE_SCHEMAS"
            :key="schema.key"
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors"
            :class="
              activeTableKey === schema.key
                ? 'bg-primary-700 text-white'
                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            "
            @click="activeTableKey = schema.key"
          >
            <span>{{ schema.key }}</span>
            <span
              class="rounded-full px-1.5 py-0.5 text-[10px] tabular-nums"
              :class="
                errorCountByTable[schema.key] > 0
                  ? 'bg-red-600 text-white'
                  : activeTableKey === schema.key
                    ? 'bg-white/20 text-white'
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
            <div class="relative min-w-[220px] flex-1 max-w-sm">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                v-model="searchQuery"
                type="search"
                :placeholder="tr(`ค้นหาในตาราง ${activeTableKey}...`, `Search in ${activeTableKey}...`)"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs"
              />
            </div>
            <label class="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
              <input v-model="errorsOnly" type="checkbox" />
              <Filter class="size-3.5 text-slate-500" />
              <span>{{ tr('เฉพาะแถวที่มีปัญหา', 'Errors Only') }}</span>
            </label>
          </div>

          <div class="flex items-center gap-2 text-xs text-slate-600">
            <span class="tabular-nums">
              {{ tr(`แสดง ${pagedRowIndices.length} จาก ${filteredRowIndices.length} แถว (หน้า ${currentPage}/${totalPages})`, `Showing ${pagedRowIndices.length} of ${filteredRowIndices.length} rows (Page ${currentPage}/${totalPages})`) }}
            </span>
            <button
              type="button"
              class="btn-ghost min-h-9 px-2 py-1"
              :disabled="currentPage <= 1"
              :aria-label="tr('หน้าก่อนหน้า', 'Previous page')"
              @click="currentPage = Math.max(1, currentPage - 1)"
            >
              <ChevronLeft class="size-4" />
            </button>
            <button
              type="button"
              class="btn-ghost min-h-9 px-2 py-1"
              :disabled="currentPage >= totalPages"
              :aria-label="tr('หน้าถัดไป', 'Next page')"
              @click="currentPage = Math.min(totalPages, currentPage + 1)"
            >
              <ChevronRight class="size-4" />
            </button>
          </div>
        </div>

        <!-- Table Grid -->
        <div v-if="!activeTable?.loaded" class="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          {{ tr(`ยังไม่ได้นำเข้าตาราง ${activeTableKey}`, `Table ${activeTableKey} is not imported yet.`) }}
        </div>

        <div v-else class="max-h-[520px] overflow-auto rounded-xl border border-slate-200">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead class="sticky top-0 z-10 bg-slate-50">
              <tr class="border-b border-slate-200">
                <th class="w-12 px-2.5 py-2.5 font-bold text-slate-500">#</th>
                <th
                  v-for="col in activeSchema.columns"
                  :key="col"
                  class="whitespace-nowrap px-2.5 py-2.5 font-bold text-slate-700"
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
                <td class="px-2.5 py-1.5 tabular-nums font-semibold text-slate-500">{{ rowIndex + 2 }}</td>
                <td
                  v-for="col in activeSchema.columns"
                  :key="col"
                  class="min-w-[120px] px-1.5 py-1.5"
                >
                  <template v-if="getColumnOptions(activeTableKey, col)">
                    <select
                      :id="cellInputId(activeTableKey, rowIndex, col)"
                      :value="activeTable.rows[rowIndex]?.[col] ?? ''"
                      class="min-h-8 w-full rounded-lg border bg-white px-2 text-xs"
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
                        {{ activeTable.rows[rowIndex]?.[col] }} ({{ tr('ค่าเดิมไม่ตรงรายการ', 'Invalid current value') }})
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
                      class="min-h-8 w-full rounded-lg border bg-white px-2 text-xs"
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
                    class="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-red-100 hover:text-red-600"
                    :aria-label="tr(`ลบแถว ${rowIndex + 2}`, `Delete row ${rowIndex + 2}`)"
                    @click="handleDeleteRow(rowIndex)"
                  >
                    <Trash2 class="size-3.5" />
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
      </section>

      <!-- Collapsible Cleansing Audit Report -->
      <section class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-2 text-left text-sm font-bold text-primary-900"
            @click="showCleansingLog = !showCleansingLog"
          >
            <ChevronUp v-if="showCleansingLog" class="size-4" />
            <ChevronDown v-else class="size-4" />
            <span>{{ tr(`บันทึกการทำความสะอาดข้อมูล (CLEANSING_LOG • ${dataset.cleansingLog.length} รายการ)`, `Cleansing Audit Log (${dataset.cleansingLog.length} edits)`) }}</span>
          </button>
          <button
            v-if="dataset.cleansingLog.length > 0"
            type="button"
            class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
            @click="downloadCleansingLogCsv"
          >
            <Download class="size-3.5" />
            <span>{{ tr('ดาวน์โหลด CLEANSING_LOG.csv', 'Download CLEANSING_LOG.csv') }}</span>
          </button>
        </div>

        <div v-if="showCleansingLog" class="max-h-60 overflow-auto rounded-xl border border-slate-200">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50">
              <tr class="border-b border-slate-200">
                <th class="px-3 py-2 font-bold">{{ tr('ตาราง / ไฟล์', 'Table / File') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('แถว', 'Row') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('คอลัมน์', 'Column') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('ค่าเดิม → ค่าใหม่', 'Previous → New') }}</th>
                <th class="px-3 py-2 font-bold">{{ tr('ผู้แก้ไข', 'Actor') }}</th>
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
                    {{ log.actor === 'auto-fix' ? tr('อัตโนมัติ', 'Auto-Fix') : tr('แก้ไขเอง', 'Manual') }}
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

      <!-- Sticky Next-Step Action Bar -->
      <section ref="actionBarRef" class="action-bar">
        <div class="flex items-center gap-2.5 text-sm">
          <Sparkles v-if="validation.passed && dataset.allTablesLoaded" class="size-5 text-primary-700" />
          <AlertCircle v-else class="size-5 text-red-600" />
          <p class="font-bold text-slate-800">
            {{
              validation.passed && dataset.allTablesLoaded
                ? tr('ข้อมูลพร้อม 100% สามารถเข้าสู่ขั้นตอนจัดตารางสอนอัตโนมัติได้ทันที', 'Dataset is 100% valid — ready to generate schedule!')
                : tr(`ยังมีข้อผิดพลาด ${validation.errors.length} รายการ กรุณาแก้ไขก่อนจัดตารางสอน`, `${validation.errors.length} error(s) remaining before generation.`)
            }}
          </p>
        </div>
        <RouterLink
          to="/generate"
          class="btn"
          :class="{ 'pointer-events-none opacity-40': !validation.passed || !dataset.allTablesLoaded }"
        >
          <span>{{ tr('ถัดไป: จัดตารางสอนอัตโนมัติ', 'Next: Generate Schedule') }}</span>
          <ArrowRight class="size-4" />
        </RouterLink>
      </section>
    </template>

    <ActionModal ref="modalRef" />
  </div>
</template>
