<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Archive,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Download,
  FileCheck2,
  GraduationCap,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-vue-next'
import ActionModal from '../components/ActionModal.vue'
import SavedLibraryBar from '../components/SavedLibraryBar.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { downloadCleanedDataZip } from '../lib/exportPackage'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMA_MAP } from '../lib/schema'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const modalRef = ref(null)
const downloadingZip = ref(false)
const actionNotice = ref({ type: '', text: '' })

// Preferred display order for quick master-data inspection
const ORDERED_TABS = [
  { key: 'students', shortTh: 'นักศึกษา', shortEn: 'Students' },
  { key: 'teachers', shortTh: 'ครูผู้สอน', shortEn: 'Teachers' },
  { key: 'groups', shortTh: 'กลุ่มเรียน', shortEn: 'Groups' },
  { key: 'rooms', shortTh: 'ห้องเรียน', shortEn: 'Rooms' },
  { key: 'subjects', shortTh: 'รายวิชา', shortEn: 'Subjects' },
  { key: 'sections', shortTh: 'ตอนเรียน', shortEn: 'Sections' },
  { key: 'extra_enrollments', shortTh: 'นศ. ข้ามกลุ่ม', shortEn: 'Retakes (H4)' },
  { key: 'teacher_unavailability', shortTh: 'ครูไม่ว่าง', shortEn: 'Unavailable' },
  { key: 'timeslots', shortTh: 'ช่วงเวลา', shortEn: 'Timeslots' },
]

const activeTableKey = ref('students')
const searchQuery = ref('')
const currentPage = ref(1)
const PAGE_SIZE = 20

// Inline edit & add-row state
const editingRowIndex = ref(null)
const editDraft = ref({})
const showAddForm = ref(false)
const addDraft = ref({})

const activeSchema = computed(() => TABLE_SCHEMA_MAP[activeTableKey.value])
const activeTable = computed(() => dataset.tables[activeTableKey.value] || { headers: [], rows: [], loaded: false })
const activeColumns = computed(() => {
  if (activeTable.value.headers?.length) return activeTable.value.headers
  return activeSchema.value?.columns || []
})

// Reset paging and edit state on tab/search change
watch(activeTableKey, () => {
  searchQuery.value = ''
  currentPage.value = 1
  cancelEdit()
  showAddForm.value = false
  resetAddDraft()
})

watch(searchQuery, () => {
  currentPage.value = 1
})

function resetAddDraft() {
  const obj = {}
  for (const col of activeColumns.value) {
    obj[col] = ''
  }
  addDraft.value = obj
}

const indexedRows = computed(() =>
  (activeTable.value.rows || []).map((row, idx) => ({ row, idx })),
)

const filteredRows = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return indexedRows.value
  return indexedRows.value.filter(({ row }) =>
    activeColumns.value.some((col) => String(row[col] ?? '').toLowerCase().includes(q)),
  )
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / PAGE_SIZE)))

const pagedRows = computed(() => {
  const safePage = Math.min(currentPage.value, totalPages.value)
  const start = (safePage - 1) * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

// High-level master counts
const roomTypeCount = computed(() => {
  const types = new Set(
    (dataset.tables.rooms?.rows || [])
      .map((r) => String(r.room_type || '').trim())
      .filter(Boolean),
  )
  return types.size
})

const unavailableCount = computed(() => dataset.tables.teacher_unavailability?.rows?.length || 0)

const distinctExtraStudentCount = computed(() => {
  const ids = new Set(
    (dataset.tables.extra_enrollments?.rows || [])
      .map((r) => String(r.student_id || '').trim())
      .filter(Boolean),
  )
  return ids.size
})

const overviewCards = computed(() => [
  {
    key: 'students',
    icon: GraduationCap,
    label: tr('นักศึกษาทั้งหมด', 'Total Students'),
    value: dataset.summaryCounts.students.toLocaleString(),
    sub: tr(
      `ลงข้ามกลุ่ม H4: ${distinctExtraStudentCount.value} คน (${dataset.summaryCounts.extraEnrollments} รายการ)`,
      `H4 retakes: ${distinctExtraStudentCount.value} students (${dataset.summaryCounts.extraEnrollments} rows)`,
    ),
  },
  {
    key: 'teachers',
    icon: UserCheck,
    label: tr('ครูผู้สอน', 'Teachers'),
    value: dataset.summaryCounts.teachers.toLocaleString(),
    sub: tr(`คาบไม่สะดวกสอน: ${unavailableCount.value} คาบ`, `Unavailable slots: ${unavailableCount.value}`),
  },
  {
    key: 'groups',
    icon: Users,
    label: tr('กลุ่มเรียน', 'Student Groups'),
    value: dataset.summaryCounts.groups.toLocaleString(),
    sub: tr(`รายวิชาทั้งหมด: ${dataset.summaryCounts.subjects} วิชา`, `Total subjects: ${dataset.summaryCounts.subjects}`),
  },
  {
    key: 'rooms',
    icon: Building2,
    label: tr('ห้องเรียน / ปฏิบัติการ', 'Rooms & Labs'),
    value: dataset.summaryCounts.rooms.toLocaleString(),
    sub: tr(`แยก ${roomTypeCount.value} ประเภทห้อง`, `${roomTypeCount.value} room types`),
  },
  {
    key: 'sections',
    icon: Layers,
    label: tr('ตอนเรียนที่ต้องจัด', 'Sections'),
    value: dataset.summaryCounts.sections.toLocaleString(),
    sub: tr(`รวม ${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} คาบ/สัปดาห์`, `${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} periods/week`),
  },
])

// End-to-end 5-step workflow recap
const workflowRecap = computed(() => {
  const valStatus = dataset.validationState?.status || 'unchecked'
  const valErrs = dataset.validationState?.errors?.length || 0
  const hasSched = schedule.hasValidResult
  const audit = schedule.activeSchedule?.audit
  const movedCount = schedule.activeSchedule?.movedKeys?.length || 0
  const customActive = schedule.customConstraints.filter((c) => c.enabled !== false).length

  return [
    {
      step: '1',
      to: '/upload',
      icon: Upload,
      title: tr('นำเข้าข้อมูล', 'Import Data'),
      done: dataset.allTablesLoaded,
      warn: !dataset.allTablesLoaded && dataset.hasAnyData,
      statusText: dataset.allTablesLoaded
        ? tr('ครบ 9/9 ตาราง', '9/9 tables loaded')
        : tr(`นำเข้าแล้ว ${dataset.loadedCount}/9 ตาราง`, `${dataset.loadedCount}/9 tables`),
      detail: dataset.datasetName || dataset.workspaceLabel,
    },
    {
      step: '2',
      to: '/validate',
      icon: FileCheck2,
      title: tr('ตรวจสอบข้อมูล', 'Validate Data'),
      done: valStatus === 'passed',
      warn: valStatus === 'issues',
      statusText:
        valStatus === 'passed'
          ? tr('ผ่านครบถ้วน', 'Passed')
          : valStatus === 'issues'
            ? tr(`พบ ${valErrs} ข้อผิดพลาด`, `${valErrs} issue(s)`)
            : tr('รอตรวจสอบ', 'Not checked yet'),
      detail: tr(
        `ประวัติแก้ไข/Auto-Clean: ${dataset.cleansingLog.length} รายการ`,
        `Edits / Auto-Clean log: ${dataset.cleansingLog.length}`,
      ),
    },
    {
      step: '3',
      to: '/generate',
      icon: Cpu,
      title: tr('จัดตารางอัตโนมัติ', 'AI Schedule'),
      done: hasSched && !schedule.rulesChangedSinceRun,
      warn: hasSched && schedule.rulesChangedSinceRun,
      statusText: hasSched
        ? schedule.rulesChangedSinceRun
          ? tr('ข้อมูลเปลี่ยน — ควรจัดใหม่', 'Outdated — re-run')
          : `${schedule.activeSchedule.status} • Hard ${audit?.totalHardViolations ?? 0}`
        : tr('ยังไม่จัดตาราง', 'Not generated'),
      detail: hasSched
        ? tr(
            `Seed ${schedule.activeSchedule.seed} • เงื่อนไขพิเศษ ${customActive} ข้อ`,
            `Seed ${schedule.activeSchedule.seed} • ${customActive} custom rule(s)`,
          )
        : tr(`เงื่อนไขกำหนดเองที่เปิดใช้: ${customActive} ข้อ`, `Active custom rules: ${customActive}`),
    },
    {
      step: '4',
      to: '/timetable',
      icon: CalendarDays,
      title: tr('ดูและแก้ตาราง', 'View & Edit'),
      done: hasSched,
      warn: false,
      statusText: hasSched
        ? tr(`${schedule.activeSchedule.entries.length} ช่วงเรียน`, `${schedule.activeSchedule.entries.length} blocks`)
        : tr('รอผลตาราง', 'Waiting'),
      detail: hasSched
        ? tr(
            `ย้ายมือ ${movedCount} ครั้ง • คาบว่าง S1: ${audit?.metrics?.s1Gaps ?? 0}`,
            `${movedCount} manual move(s) • S1 gaps: ${audit?.metrics?.s1Gaps ?? 0}`,
          )
        : tr('ยังไม่มีตารางให้ปรับแก้', 'No timetable yet'),
    },
    {
      step: '5',
      to: '/export',
      icon: Download,
      title: tr('ส่งออกเอกสาร', 'Export'),
      done: hasSched && Boolean(audit?.valid),
      warn: hasSched && audit?.valid === false,
      statusText: hasSched
        ? audit?.valid
          ? tr('พร้อมส่งมอบ', 'Ready to export')
          : tr('มีข้อควรตรวจก่อนส่งออก', 'Review conflicts first')
        : tr('รอจัดตาราง', 'Pending'),
      detail: tr('CSV, Excel, PDF ขาวดำ, รายงาน', 'CSV, Excel, Formal PDF, Reports'),
    },
  ]
})

function showNotice(type, text) {
  actionNotice.value = { type, text }
}

function selectTabFromCard(key) {
  if (ORDERED_TABS.some((t) => t.key === key)) {
    activeTableKey.value = key
  }
}

function startEditRow(rowIndex, row) {
  editingRowIndex.value = rowIndex
  const copy = {}
  for (const col of activeColumns.value) {
    copy[col] = row[col] ?? ''
  }
  editDraft.value = copy
}

function cancelEdit() {
  editingRowIndex.value = null
  editDraft.value = {}
}

function saveEditRow(rowIndex) {
  let changed = 0
  for (const col of activeColumns.value) {
    if (dataset.updateCell(activeTableKey.value, rowIndex, col, editDraft.value[col] ?? '', 'summary-editor')) {
      changed += 1
    }
  }
  cancelEdit()
  if (changed > 0) {
    showNotice(
      'success',
      tr(
        `บันทึกการแก้ไข ${changed} ช่องเรียบร้อยแล้ว (ไม่ต้องอัปโหลดไฟล์ใหม่ — กดตรวจสอบหรือจัดตารางใหม่ได้เลย)`,
        `Saved ${changed} edited cell(s) directly (no re-upload needed).`,
      ),
    )
  }
}

function openAddForm() {
  resetAddDraft()
  showAddForm.value = true
}

function handleAddRow() {
  const hasAnyValue = activeColumns.value.some((col) => String(addDraft.value[col] ?? '').trim() !== '')
  if (!hasAnyValue) {
    showNotice('error', tr('กรุณากรอกข้อมูลอย่างน้อย 1 ช่องก่อนเพิ่มแถว', 'Enter at least one field before adding a row.'))
    return
  }
  const ok = dataset.addRow(activeTableKey.value, addDraft.value, 'summary-editor')
  if (ok) {
    showAddForm.value = false
    resetAddDraft()
    currentPage.value = totalPages.value
    showNotice(
      'success',
      tr(
        `เพิ่มแถวใหม่ในตาราง ${activeTableKey.value} เรียบร้อยแล้ว`,
        `Added a new row to ${activeTableKey.value}.`,
      ),
    )
  }
}

async function handleDeleteRow(rowIndex) {
  const confirmed = await modalRef.value?.ask({
    tone: 'danger',
    title: tr('ยืนยันการลบรายการนี้?', 'Delete this row?'),
    message: tr(
      `ต้องการลบแถวที่ ${rowIndex + 1} ออกจากตาราง ${activeTableKey.value} ใช่หรือไม่? (สามารถกดย้อนกลับได้ภายหลัง)`,
      `Remove row #${rowIndex + 1} from ${activeTableKey.value}? You can still undo afterward.`,
    ),
    confirmText: tr('ลบรายการ', 'Delete row'),
    cancelText: tr('ยกเลิก', 'Cancel'),
  })
  if (!confirmed) return
  if (editingRowIndex.value === rowIndex) cancelEdit()
  dataset.deleteRow(activeTableKey.value, rowIndex, 'summary-editor')
  showNotice('success', tr('ลบรายการเรียบร้อยแล้ว (กดปุ่มย้อนกลับเพื่อกู้คืนได้)', 'Row deleted (you can Undo anytime).'))
}

function handleUndo() {
  const ok = dataset.undoLastChange()
  if (ok) {
    cancelEdit()
    showNotice('success', tr('ย้อนกลับการแก้ไขล่าสุดเรียบร้อยแล้ว', 'Undid the last data change.'))
  }
}

async function handleDownloadZip() {
  downloadingZip.value = true
  try {
    await downloadCleanedDataZip(dataset.tables, dataset.cleansingLog, 'updated-dataset.zip')
    showNotice(
      'success',
      tr('ดาวน์โหลดไฟล์ชุดข้อมูลอัปเดตล่าสุด (updated-dataset.zip) เรียบร้อยแล้ว', 'Downloaded updated-dataset.zip.'),
    )
  } finally {
    downloadingZip.value = false
  }
}

async function handleSaveDataset(name) {
  await dataset.saveCurrentSnapshot(name)
  showNotice('success', tr(`บันทึกชุดข้อมูล "${name}" ลงคลังเรียบร้อยแล้ว`, `Saved dataset "${name}" to library.`))
}

async function handleLoadDataset(item) {
  await dataset.loadSavedSnapshot(item)
  schedule.clearActiveSchedule()
  cancelEdit()
  showNotice('success', tr(`โหลดชุดข้อมูล "${item.name}" แล้ว`, `Loaded dataset "${item.name}".`))
}

async function handleDeleteSavedDataset(item) {
  const ok = await modalRef.value?.ask({
    tone: 'danger',
    title: tr('ลบชุดข้อมูลที่บันทึกไว้?', 'Delete saved dataset?'),
    message: tr(`ต้องการลบ "${item.name}" ออกจากคลังชุดข้อมูลใช่หรือไม่?`, `Remove "${item.name}" from saved datasets?`),
    confirmText: tr('ลบชุดข้อมูล', 'Delete'),
    cancelText: tr('ยกเลิก', 'Cancel'),
  })
  if (ok) {
    await dataset.deleteSavedSnapshot(item)
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  resetAddDraft()
})
</script>

<template>
  <div class="workspace space-y-6">
    <WorkflowHeader
      :title="tr('สรุปและจัดการข้อมูลทั้งหมด', 'Data Hub & Workflow Summary')"
      :description="
        tr(
          'ตรวจสอบจำนวนนักศึกษา ครู ห้องเรียน กลุ่มเรียน รายวิชา และสรุปผลทุกขั้นตอน พร้อมแก้ไขข้อมูลทั้ง 9 ตารางได้ทันทีโดยไม่ต้องอัปโหลดไฟล์ใหม่',
          'Inspect all student, teacher, room, group, and subject counts, review all workflow stages, and edit all 9 tables inline without re-uploading.',
        )
      "
    />

    <!-- Empty State Guard -->
    <section v-if="!dataset.hasAnyData" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Database class="size-6" aria-hidden="true" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ยังไม่มีข้อมูลในระบบ', 'No dataset loaded yet') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{
          tr(
            'เริ่มต้นด้วยการนำเข้าไฟล์ Excel/CSV หรือเลือกชุดข้อมูลตัวอย่าง จากนั้นสามารถกลับมาเช็กและแก้ไขข้อมูลทั้งหมดได้ที่หน้านี้ตลอดเวลา',
            'Import an Excel/CSV workbook or load a sample dataset first. Afterward you can inspect and edit everything right here.',
          )
        }}
      </p>
      <div class="mt-5 flex justify-center gap-2">
        <RouterLink to="/upload" class="btn">
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- ===================================================================
           SECTION 1: MASTER DATA COUNTS (Students, Teachers, Groups, Rooms, Sections)
           =================================================================== -->
      <section class="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <button
          v-for="card in overviewCards"
          :key="card.key"
          type="button"
          class="summary-stat-card card flex cursor-pointer flex-col justify-between text-left"
          :class="activeTableKey === card.key ? 'border-primary-600 bg-emerald-50' : ''"
          @click="selectTabFromCard(card.key)"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-600">{{ card.label }}</span>
            <span class="inline-flex size-8 items-center justify-center rounded-lg bg-emerald-50 text-primary-700">
              <component :is="card.icon" class="size-4" aria-hidden="true" />
            </span>
          </div>
          <p class="mt-2 text-3xl font-bold tabular-nums text-primary-900">{{ card.value }}</p>
          <p class="mt-1 text-[11px] text-slate-500">{{ card.sub }}</p>
        </button>
      </section>

      <!-- ===================================================================
           SECTION 2: END-TO-END WORKFLOW RECAP (Step 1 -> 5)
           =================================================================== -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="icon-tile">
              <Sparkles class="size-5" aria-hidden="true" />
            </div>
            <div>
              <h2 class="text-base font-bold">{{ tr('สรุปภาพรวมทุกขั้นตอนที่ดำเนินการมา', 'End-to-End Workflow Progress') }}</h2>
              <p class="text-xs text-slate-500">
                {{ tr('คลิกที่แต่ละขั้นตอนเพื่อกลับไปดูหรือปรับแก้ได้ทันที', 'Click any step to jump straight to that screen') }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <RouterLink
              v-if="dataset.validationState.status !== 'passed'"
              to="/validate"
              class="btn-ghost min-h-10 px-3.5 py-2 text-xs"
            >
              <FileCheck2 class="size-4" aria-hidden="true" />
              <span>{{ tr('ไปตรวจสอบข้อมูล', 'Validate Now') }}</span>
            </RouterLink>
            <RouterLink
              :to="schedule.hasValidResult && !schedule.rulesChangedSinceRun ? '/timetable' : '/generate'"
              class="btn min-h-10 px-4 py-2 text-xs"
            >
              <CalendarDays v-if="schedule.hasValidResult && !schedule.rulesChangedSinceRun" class="size-4" aria-hidden="true" />
              <Cpu v-else class="size-4" aria-hidden="true" />
              <span>
                {{
                  schedule.hasValidResult && !schedule.rulesChangedSinceRun
                    ? tr('เปิดดูตารางสอน', 'Open Timetable')
                    : tr('จัดตารางสอนอัตโนมัติ', 'Generate Schedule')
                }}
              </span>
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
          </div>
        </div>

        <div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <RouterLink
            v-for="item in workflowRecap"
            :key="item.step"
            :to="item.to"
            class="summary-step-link flex flex-col justify-between rounded-xl border p-3.5 text-xs transition-all"
            :class="
              item.done
                ? 'border-emerald-200 bg-emerald-50'
                : item.warn
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200 bg-slate-50'
            "
          >
            <div class="flex items-center justify-between gap-2">
              <span class="inline-flex items-center gap-1.5 font-bold text-slate-800">
                <component :is="item.icon" class="size-3.5 text-primary-700" aria-hidden="true" />
                <span>{{ item.step }}. {{ item.title }}</span>
              </span>
              <CheckCircle2 v-if="item.done" class="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
            </div>
            <p class="mt-2 font-bold text-primary-900">{{ item.statusText }}</p>
            <p class="mt-0.5 truncate text-[11px] text-slate-600">{{ item.detail }}</p>
          </RouterLink>
        </div>
      </section>

      <!-- ===================================================================
           SECTION 3: LIVE 9-TABLE DATA EXPLORER & INLINE EDITOR
           =================================================================== -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div class="icon-tile">
              <Database class="size-5" aria-hidden="true" />
            </div>
            <div>
              <h2 class="text-base font-bold">
                {{ tr('ตรวจสอบและแก้ไขข้อมูลทั้ง 9 ตารางแบบสดๆ (ไม่ต้องอัปโหลดใหม่)', 'Inspect & Edit All 9 Tables Inline (No Re-Upload Needed)') }}
              </h2>
              <p class="text-xs text-slate-500">
                {{
                  tr(
                    'คลิกปุ่มแก้ไข (รูปดินสอ) หรือเพิ่มแถวใหม่ได้ทันที ข้อมูลที่แก้จะอัปเดตเข้าสู่ระบบอัตโนมัติพร้อมนำไปจัดตารางต่อ',
                    'Click Edit or Add Row anytime. Changes persist immediately for validation and scheduling.',
                  )
                }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="btn-ghost min-h-10 px-3 py-2 text-xs"
              :disabled="dataset.undoStack.length === 0"
              @click="handleUndo"
            >
              <Undo2 class="size-4" aria-hidden="true" />
              <span>{{ tr(`ย้อนกลับ (${dataset.undoStack.length})`, `Undo (${dataset.undoStack.length})`) }}</span>
            </button>
            <button
              type="button"
              class="btn-ghost min-h-10 px-3 py-2 text-xs"
              :disabled="downloadingZip"
              @click="handleDownloadZip"
            >
              <Archive class="size-4" aria-hidden="true" />
              <span>{{ tr('ดาวน์โหลดชุดข้อมูลนี้ (.ZIP)', 'Download Updated .ZIP') }}</span>
            </button>
          </div>
        </div>

        <!-- Inline feedback notice -->
        <div
          v-if="actionNotice.text"
          role="status"
          aria-live="polite"
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium"
          :class="
            actionNotice.type === 'error'
              ? 'border-red-300 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          "
        >
          <span>{{ actionNotice.text }}</span>
          <button
            type="button"
            class="cursor-pointer rounded p-1 text-slate-500 hover:bg-white hover:text-slate-800"
            :aria-label="tr('ปิดข้อความแจ้งเตือน', 'Dismiss notice')"
            @click="actionNotice = { type: '', text: '' }"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <!-- 9-Table Tabs -->
        <div class="flex flex-wrap gap-2 border-b border-slate-200 pb-3" role="tablist" :aria-label="tr('เลือกตารางข้อมูล', 'Select dataset table')">
          <button
            v-for="tab in ORDERED_TABS"
            :key="tab.key"
            type="button"
            role="tab"
            :aria-selected="activeTableKey === tab.key"
            class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all"
            :class="
              activeTableKey === tab.key
                ? 'border-primary-700 bg-primary-700 text-white shadow-sm'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-primary-600 hover:bg-emerald-50 hover:text-primary-800'
            "
            @click="activeTableKey = tab.key"
          >
            <span>{{ tr(tab.shortTh, tab.shortEn) }}</span>
            <span
              class="rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums"
              :class="activeTableKey === tab.key ? 'bg-white text-primary-900' : 'bg-white text-slate-600'"
            >
              {{ (dataset.tables[tab.key]?.rows?.length || 0).toLocaleString() }}
            </span>
          </button>
        </div>

        <!-- Active Table Description + Search + Add Row -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 flex-1">
            <p class="text-sm font-bold text-primary-900">
              {{ tr(activeSchema?.labelTh || activeTableKey, activeSchema?.labelEn || activeTableKey) }}
              <span class="ml-1.5 text-xs font-normal text-slate-500">
                ({{ tr(`แสดง ${filteredRows.length.toLocaleString()} จาก ${(activeTable.rows?.length || 0).toLocaleString()} แถว`, `Showing ${filteredRows.length.toLocaleString()} of ${(activeTable.rows?.length || 0).toLocaleString()} rows`) }})
              </span>
            </p>
            <p class="text-xs text-slate-500">{{ tr(activeSchema?.descTh || '', activeSchema?.descEn || '') }}</p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="relative">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                v-model="searchQuery"
                type="search"
                :placeholder="tr('ค้นหารหัส ชื่อ แผนก...', 'Search ID, name, department...')"
                :aria-label="tr('ค้นหาข้อมูลในตาราง', 'Search rows in table')"
                class="min-h-10 w-60 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900"
              />
            </div>

            <button
              type="button"
              class="btn min-h-10 px-3.5 py-2 text-xs"
              @click="showAddForm ? (showAddForm = false) : openAddForm()"
            >
              <Plus class="size-4" aria-hidden="true" />
              <span>{{ showAddForm ? tr('ปิดฟอร์มเพิ่มแถว', 'Close Add Form') : tr('เพิ่มแถวใหม่', 'Add Row') }}</span>
            </button>
          </div>
        </div>

        <!-- Inline Add-Row Form -->
        <div v-if="showAddForm" class="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-bold text-primary-900">
              {{ tr(`เพิ่มรายการใหม่ในตาราง ${activeTableKey}`, `Add new row to ${activeTableKey}`) }}
            </p>
            <button
              type="button"
              class="cursor-pointer rounded-lg p-1 text-slate-500 hover:bg-white hover:text-slate-800"
              :aria-label="tr('ปิดฟอร์มเพิ่มแถว', 'Close form')"
              @click="showAddForm = false"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>

          <div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div v-for="col in activeColumns" :key="col">
              <label :for="`add-col-${col}`" class="mb-1 block font-mono text-[11px] font-semibold text-slate-700">
                {{ col }}
              </label>
              <input
                :id="`add-col-${col}`"
                v-model="addDraft[col]"
                type="text"
                :placeholder="col"
                class="min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                @keyup.enter="handleAddRow"
              />
            </div>
          </div>

          <div class="flex flex-wrap justify-end gap-2">
            <button type="button" class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs" @click="showAddForm = false">
              {{ tr('ยกเลิก', 'Cancel') }}
            </button>
            <button type="button" class="btn min-h-9 px-4 py-1.5 text-xs" @click="handleAddRow">
              <Check class="size-4" aria-hidden="true" />
              <span>{{ tr('บันทึกแถวใหม่', 'Save New Row') }}</span>
            </button>
          </div>
        </div>

        <!-- Data Table -->
        <div class="overflow-x-auto rounded-xl border border-slate-200">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50">
              <tr class="border-b border-slate-200">
                <th class="w-12 px-3 py-2.5 text-center font-bold text-slate-500">#</th>
                <th v-for="col in activeColumns" :key="col" class="whitespace-nowrap px-3 py-2.5 font-mono font-bold text-slate-700">
                  {{ col }}
                </th>
                <th class="w-28 whitespace-nowrap px-3 py-2.5 text-right font-bold text-slate-700">
                  {{ tr('จัดการ', 'Actions') }}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-if="pagedRows.length === 0">
                <td :colspan="activeColumns.length + 2" class="px-4 py-8 text-center text-slate-500">
                  {{
                    searchQuery.trim()
                      ? tr('ไม่พบรายการที่ตรงกับคำค้นหา', 'No rows match your search')
                      : tr('ยังไม่มีข้อมูลในตารางนี้ — กด "เพิ่มแถวใหม่" ด้านบนเพื่อเพิ่มข้อมูลได้ทันที', 'No rows in this table yet — click Add Row above to create one.')
                  }}
                </td>
              </tr>
              <tr
                v-for="{ row, idx } in pagedRows"
                :key="idx"
                :class="editingRowIndex === idx ? 'bg-emerald-50' : 'hover:bg-slate-50'"
              >
                <td class="px-3 py-2 text-center font-mono text-[11px] tabular-nums text-slate-400">
                  {{ idx + 1 }}
                </td>

                <!-- Editing Mode -->
                <template v-if="editingRowIndex === idx">
                  <td v-for="col in activeColumns" :key="col" class="px-2 py-1.5">
                    <input
                      v-model="editDraft[col]"
                      type="text"
                      :aria-label="tr(`แก้ไขคอลัมน์ ${col}`, `Edit column ${col}`)"
                      class="min-h-8 w-full min-w-20 rounded-lg border border-primary-600 bg-white px-2 text-xs text-slate-900"
                      @keyup.enter="saveEditRow(idx)"
                      @keyup.esc="cancelEdit"
                    />
                  </td>
                  <td class="whitespace-nowrap px-3 py-1.5 text-right">
                    <div class="inline-flex items-center gap-1">
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg bg-primary-700 text-white hover:bg-primary-600"
                        :aria-label="tr('บันทึกการแก้ไขแถวนี้', 'Save row edits')"
                        @click="saveEditRow(idx)"
                      >
                        <Check class="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                        :aria-label="tr('ยกเลิกการแก้ไข', 'Cancel editing')"
                        @click="cancelEdit"
                      >
                        <X class="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </template>

                <!-- Read Mode (Double-click row or click Pencil to edit) -->
                <template v-else>
                  <td
                    v-for="col in activeColumns"
                    :key="col"
                    class="max-w-56 truncate px-3 py-2 text-slate-800"
                    :title="String(row[col] ?? '')"
                    @dblclick="startEditRow(idx, row)"
                  >
                    {{ row[col] ?? '' }}
                  </td>
                  <td class="whitespace-nowrap px-3 py-1.5 text-right">
                    <div class="inline-flex items-center gap-1">
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-primary-600 hover:bg-emerald-50 hover:text-primary-800"
                        :aria-label="tr(`แก้ไขแถวที่ ${idx + 1}`, `Edit row ${idx + 1}`)"
                        @click="startEditRow(idx, row)"
                      >
                        <Pencil class="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                        :aria-label="tr(`ลบแถวที่ ${idx + 1}`, `Delete row ${idx + 1}`)"
                        @click="handleDeleteRow(idx)"
                      >
                        <Trash2 class="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Pagination Bar -->
        <div v-if="totalPages > 1" class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span class="tabular-nums">
            {{ tr(`หน้า ${currentPage} จาก ${totalPages}`, `Page ${currentPage} of ${totalPages}`) }}
          </span>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              :disabled="currentPage <= 1"
              @click="currentPage = Math.max(1, currentPage - 1)"
            >
              <ChevronLeft class="size-4" aria-hidden="true" />
              <span>{{ tr('ก่อนหน้า', 'Prev') }}</span>
            </button>
            <button
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              :disabled="currentPage >= totalPages"
              @click="currentPage = Math.min(totalPages, currentPage + 1)"
            >
              <span>{{ tr('ถัดไป', 'Next') }}</span>
              <ChevronRight class="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <!-- ===================================================================
           SECTION 4: SAVE UPDATED DATASET DIRECTLY TO LIBRARY
           =================================================================== -->
      <SavedLibraryBar
        :title="tr('บันทึกชุดข้อมูลที่แก้ไขลงคลัง (เก็บไว้ใช้ซ้ำไม่ต้องอัปโหลดใหม่)', 'Save Updated Dataset to Library (Reuse Without Re-Uploading)')"
        :placeholder="tr('ตั้งชื่อชุดข้อมูล เช่น ข้อมูลจริง เทอม 1/2569 (อัปเดต)', 'Name dataset e.g. Term 1/2569 Updated')"
        :items="dataset.savedDatasets"
        :active-id="dataset.activeSavedId"
        :can-save="dataset.hasAnyData"
        :empty-text="tr('ยังไม่มีชุดข้อมูลที่บันทึกไว้ — กดบันทึกเพื่อเก็บชุดข้อมูลที่แก้ไขไว้เรียกใช้ได้ทุกเมื่อ', 'No saved datasets yet — save your edits here to reuse anytime.')"
        @save="handleSaveDataset"
        @load="handleLoadDataset"
        @delete="handleDeleteSavedDataset"
      />
    </template>

    <ActionModal ref="modalRef" />
  </div>
</template>

<!-- Unscoped interactive hover styling (AGENTS.md Rule 1 compliant) -->
<style>
.summary-stat-card {
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease, transform 0.14s ease;
}

.summary-stat-card:hover {
  border-color: #059669;
  box-shadow: 0 6px 16px rgba(5, 150, 105, 0.14);
  transform: translateY(-2px);
}

.summary-step-link:hover {
  border-color: #059669;
  box-shadow: 0 4px 12px rgba(5, 150, 105, 0.14);
  transform: translateY(-1px);
}

:root[data-theme="dark"] .summary-stat-card:hover,
:root[data-theme="dark"] .summary-step-link:hover {
  border-color: #34d399;
  box-shadow: 0 6px 18px rgba(52, 211, 153, 0.2);
}
</style>
