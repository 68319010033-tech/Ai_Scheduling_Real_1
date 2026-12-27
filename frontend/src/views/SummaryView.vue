<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { onBeforeRouteLeave, RouterLink } from 'vue-router'
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Cpu,
  Database,
  Download,
  FileCheck2,
  GraduationCap,
  HardDrive,
  Layers,
  Pencil,
  Plus,
  Search,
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
const unsavedDialogRef = ref(null)
const downloadingZip = ref(false)
const actionNotice = ref({ type: '', text: '' })

// Track honest persistence status: 'clean' | 'workspace' | 'local' | 'cloud' | 'error'
const saveState = ref('clean')
const saveStateLabel = ref('')

// Stable object-reference identity map (immune to filtering, sorting, pagination, deletions, undo)
const rowUidMap = new WeakMap()
let nextRowUid = 1
function getRowUid(rowObj) {
  if (!rowObj || typeof rowObj !== 'object') return `row-fallback-${nextRowUid++}`
  const raw = toRaw(rowObj)
  let uid = rowUidMap.get(raw)
  if (!uid) {
    uid = `row-${nextRowUid++}`
    rowUidMap.set(raw, uid)
  }
  return uid
}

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

// Safe object-referenced editing state (NEVER relies on mutable array index!)
const editingRowRef = shallowRef(null)
const editingRowTableKey = ref('')
const editDraft = ref({})
const showAddForm = ref(false)
const addDraft = ref({})

// 3-way unsaved confirmation promise resolver ('continue' | 'discard' | 'save')
let pendingUnsavedResolve = null

const activeSchema = computed(() => TABLE_SCHEMA_MAP[activeTableKey.value])
const activeTable = computed(() => dataset.tables[activeTableKey.value] || { columns: [], headers: [], rows: [], loaded: false })
const activeColumns = computed(() => {
  if (activeTable.value.columns?.length) return activeTable.value.columns
  if (activeTable.value.headers?.length) return activeTable.value.headers
  return activeSchema.value?.columns || []
})

// Detect ACTUAL unsaved changes (never prompts if unchanged!)
const isEditDirty = computed(() => {
  const row = editingRowRef.value
  if (!row || !editingRowTableKey.value) return false
  const cols = activeTableKey.value === editingRowTableKey.value
    ? activeColumns.value
    : TABLE_SCHEMA_MAP[editingRowTableKey.value]?.columns || Object.keys(editDraft.value)
  return cols.some((col) => String(row[col] ?? '') !== String(editDraft.value[col] ?? ''))
})

const isAddDirty = computed(() => {
  if (!showAddForm.value) return false
  return activeColumns.value.some((col) => String(addDraft.value[col] ?? '').trim() !== '')
})

const hasUnsavedDraft = computed(() => isEditDirty.value || isAddDirty.value)

function resetAddDraft() {
  const obj = {}
  for (const col of activeColumns.value) {
    obj[col] = ''
  }
  addDraft.value = obj
}

watch(searchQuery, () => {
  currentPage.value = 1
})

// Keep row objects attached directly so edits/deletes always resolve live index safely
const allRows = computed(() =>
  (activeTable.value.rows || []).map((row) => ({
    uid: getRowUid(row),
    row,
  })),
)

const filteredRows = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return allRows.value
  return allRows.value.filter(({ row }) =>
    activeColumns.value.some((col) => String(row[col] ?? '').toLowerCase().includes(q)),
  )
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / PAGE_SIZE)))

const pagedRows = computed(() => {
  const safePage = Math.min(currentPage.value, totalPages.value)
  const start = (safePage - 1) * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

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
      `ลงข้ามกลุ่ม H4: ${distinctExtraStudentCount.value} คน`,
      `H4 retakes: ${distinctExtraStudentCount.value} student(s)`,
    ),
  },
  {
    key: 'teachers',
    icon: UserCheck,
    label: tr('ครูผู้สอน', 'Teachers'),
    value: dataset.summaryCounts.teachers.toLocaleString(),
    sub: tr(`คาบไม่สะดวก: ${unavailableCount.value} คาบ`, `Unavailable: ${unavailableCount.value}`),
  },
  {
    key: 'groups',
    icon: Users,
    label: tr('กลุ่มเรียน', 'Groups'),
    value: dataset.summaryCounts.groups.toLocaleString(),
    sub: tr(`รายวิชา: ${dataset.summaryCounts.subjects} วิชา`, `Subjects: ${dataset.summaryCounts.subjects}`),
  },
  {
    key: 'rooms',
    icon: Building2,
    label: tr('ห้องเรียน', 'Rooms'),
    value: dataset.summaryCounts.rooms.toLocaleString(),
    sub: tr(`แยก ${roomTypeCount.value} ประเภท`, `${roomTypeCount.value} types`),
  },
  {
    key: 'sections',
    icon: Layers,
    label: tr('ตอนเรียน', 'Sections'),
    value: dataset.summaryCounts.sections.toLocaleString(),
    sub: tr(`รวม ${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} คาบ/สัปดาห์`, `${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} periods/wk`),
  },
])

const workflowRecap = computed(() => {
  const valStatus = dataset.validationState?.status || 'unchecked'
  const valErrs = dataset.validationState?.errors?.length || 0
  const hasSched = schedule.hasValidResult
  const audit = schedule.activeSchedule?.audit
  const movedCount = schedule.activeSchedule?.movedKeys?.length || 0

  return [
    {
      step: '1',
      to: '/upload',
      icon: Upload,
      title: tr('นำเข้าข้อมูล', 'Import'),
      done: dataset.allTablesLoaded,
      warn: !dataset.allTablesLoaded && dataset.hasAnyData,
      statusText: dataset.allTablesLoaded
        ? tr('ครบ 9/9 ตาราง', '9/9 tables')
        : tr(`${dataset.loadedCount}/9 ตาราง`, `${dataset.loadedCount}/9 tables`),
    },
    {
      step: '2',
      to: '/validate',
      icon: FileCheck2,
      title: tr('ตรวจสอบข้อมูล', 'Validate'),
      done: valStatus === 'passed',
      warn: valStatus === 'issues',
      statusText:
        valStatus === 'passed'
          ? tr('ผ่านครบถ้วน', 'Passed')
          : valStatus === 'issues'
            ? tr(`พบ ${valErrs} ปัญหา`, `${valErrs} issue(s)`)
            : tr('รอตรวจสอบใหม่', 'Needs validation'),
    },
    {
      step: '3',
      to: '/generate',
      icon: Cpu,
      title: tr('จัดตารางสอน', 'Generate'),
      done: hasSched && !schedule.rulesChangedSinceRun,
      warn: hasSched && schedule.rulesChangedSinceRun,
      statusText: hasSched
        ? schedule.rulesChangedSinceRun
          ? tr('ข้อมูลเปลี่ยน — ควรจัดใหม่', 'Outdated — re-run')
          : tr(`สำเร็จ · ชน ${audit?.totalHardViolations ?? 0}`, `Done · ${audit?.totalHardViolations ?? 0} conflicts`)
        : tr('ยังไม่จัดตาราง', 'Not generated'),
    },
    {
      step: '4',
      to: '/timetable',
      icon: CalendarDays,
      title: tr('ดูและแก้ตาราง', 'Timetable'),
      done: hasSched,
      warn: false,
      statusText: hasSched
        ? tr(`${schedule.activeSchedule.entries.length} ช่วง (ย้าย ${movedCount})`, `${schedule.activeSchedule.entries.length} blocks (${movedCount} moved)`)
        : tr('รอผลตาราง', 'Waiting'),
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
          ? tr('พร้อมส่งมอบ', 'Ready')
          : tr('ตรวจข้อขัดแย้งก่อน', 'Review conflicts')
        : tr('รอจัดตาราง', 'Pending'),
    },
  ]
})

function showNotice(type, text) {
  actionNotice.value = { type, text }
}

// 3-Button Unsaved Draft Confirmation Modal ('continue' | 'discard' | 'save')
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

/**
 * Guard any state-changing action (tab switch, row edit switch, dataset load, route leave).
 * Returns true if safe to proceed, false if user chose "Continue editing" or save failed.
 */
async function confirmProceedWithDraft() {
  if (!hasUnsavedDraft.value) {
    // Discard clean/unchanged edit state silently without bothering user
    cancelEdit()
    showAddForm.value = false
    return true
  }

  const choice = await askUnsavedDecision()
  if (choice === 'continue') return false
  if (choice === 'discard') {
    cancelEdit()
    showAddForm.value = false
    resetAddDraft()
    return true
  }
  if (choice === 'save') {
    if (isEditDirty.value) {
      const ok = saveEditRow()
      if (!ok) return false // Never discard draft when save fails!
    }
    if (isAddDirty.value) {
      const ok = handleAddRow()
      if (!ok) return false
    }
    return true
  }
  return false
}

async function selectTableTab(nextKey) {
  if (nextKey === activeTableKey.value) return
  if (!(await confirmProceedWithDraft())) return
  activeTableKey.value = nextKey
  searchQuery.value = ''
  currentPage.value = 1
  resetAddDraft()
}

async function requestStartEditRow(rowObj) {
  if (editingRowRef.value === rowObj) return
  if (!(await confirmProceedWithDraft())) return
  editingRowRef.value = rowObj
  editingRowTableKey.value = activeTableKey.value
  const copy = {}
  for (const col of activeColumns.value) {
    copy[col] = rowObj[col] ?? ''
  }
  editDraft.value = copy
}

function cancelEdit() {
  editingRowRef.value = null
  editingRowTableKey.value = ''
  editDraft.value = {}
}

/**
 * Commit draft using live object reference resolution — NEVER overwrites another record!
 */
function saveEditRow() {
  const targetRow = editingRowRef.value
  const tableKey = editingRowTableKey.value || activeTableKey.value
  if (!targetRow || !tableKey) return false

  const rows = dataset.tables[tableKey]?.rows || []
  const rawTarget = toRaw(targetRow)
  const liveIndex = rows.findIndex((r) => toRaw(r) === rawTarget)

  if (liveIndex === -1) {
    // Target row disappeared (deleted or reverted by undo) — halt safely & keep draft visible
    saveState.value = 'error'
    showNotice(
      'error',
      tr(
        'ไม่สามารถบันทึกได้เนื่องจากแถวข้อมูลนี้ถูกลบหรือเปลี่ยนแปลงไปแล้ว ระบบยกเลิกการบันทึกเพื่อป้องกันการเขียนทับข้อมูลแถวอื่น',
        'Save stopped: the target record no longer exists. Your draft was kept to prevent overwriting another record.',
      ),
    )
    return false
  }

  const cols = TABLE_SCHEMA_MAP[tableKey]?.columns || Object.keys(editDraft.value)
  let changed = 0
  for (const col of cols) {
    if (dataset.updateCell(tableKey, liveIndex, col, editDraft.value[col] ?? '', 'summary-editor')) {
      changed += 1
    }
  }

  cancelEdit()
  if (changed > 0) {
    saveState.value = 'workspace'
    saveStateLabel.value = tr('อัปเดตในพื้นที่ทำงานแล้ว (ยังไม่บันทึกลงคลัง)', 'Applied to workspace (not saved to library)')
    showNotice(
      'success',
      tr(
        `อัปเดตข้อมูล ${changed} ช่องในพื้นที่ทำงานแล้ว — กด "ตรวจสอบข้อมูล" หรือบันทึกลงคลังด้านล่างได้ทันที`,
        `Applied ${changed} cell edit(s) to the workspace. Revalidate or save to your library below.`,
      ),
    )
  }
  return true
}

async function toggleAddForm() {
  if (showAddForm.value) {
    if (!(await confirmProceedWithDraft())) return
    showAddForm.value = false
    return
  }
  if (!(await confirmProceedWithDraft())) return
  resetAddDraft()
  showAddForm.value = true
}

function handleAddRow() {
  const hasAnyValue = activeColumns.value.some((col) => String(addDraft.value[col] ?? '').trim() !== '')
  if (!hasAnyValue) {
    showNotice('error', tr('กรุณากรอกข้อมูลอย่างน้อย 1 ช่องก่อนเพิ่มแถว', 'Enter at least one field before adding a row.'))
    return false
  }
  const ok = dataset.addRow(activeTableKey.value, addDraft.value, 'summary-editor')
  if (ok) {
    showAddForm.value = false
    resetAddDraft()
    currentPage.value = totalPages.value
    saveState.value = 'workspace'
    saveStateLabel.value = tr('อัปเดตในพื้นที่ทำงานแล้ว (ยังไม่บันทึกลงคลัง)', 'Applied to workspace (not saved to library)')
    showNotice(
      'success',
      tr(`เพิ่มแถวใหม่ในตาราง ${activeTableKey.value} เรียบร้อยแล้ว`, `Added a new row to ${activeTableKey.value}.`),
    )
    return true
  }
  return false
}

async function handleDeleteRow(rowObj) {
  const rows = activeTable.value.rows || []
  const rawTarget = toRaw(rowObj)
  const liveIndex = rows.findIndex((r) => toRaw(r) === rawTarget)
  if (liveIndex === -1) return

  // If deleting the row currently being edited, confirm clearly
  const confirmed = await modalRef.value?.ask(
    tr(
      `ต้องการลบแถวที่ ${liveIndex + 1} ออกจากตาราง ${activeTableKey.value} ใช่หรือไม่? (สามารถกดย้อนกลับได้ภายหลัง)`,
      `Remove row #${liveIndex + 1} from ${activeTableKey.value}? You can undo afterward.`,
    ),
    tr('ลบรายการ', 'Delete row'),
    {
      title: tr('ยืนยันการลบรายการ', 'Delete row?'),
      tone: 'danger',
      cancelLabel: tr('ยกเลิก', 'Cancel'),
    },
  )
  if (!confirmed) return

  // Re-resolve index after modal await to remain 100% safe
  const currentIdx = (dataset.tables[activeTableKey.value]?.rows || []).findIndex((r) => toRaw(r) === rawTarget)
  if (currentIdx === -1) return

  if (editingRowRef.value === rowObj) {
    cancelEdit()
  }
  dataset.deleteRow(activeTableKey.value, currentIdx, 'summary-editor')
  saveState.value = 'workspace'
  saveStateLabel.value = tr('อัปเดตในพื้นที่ทำงานแล้ว (ยังไม่บันทึกลงคลัง)', 'Applied to workspace (not saved to library)')
  showNotice('success', tr('ลบรายการเรียบร้อยแล้ว (กดปุ่มย้อนกลับเพื่อกู้คืนได้)', 'Row deleted (you can Undo anytime).'))
}

async function handleUndo() {
  if (!(await confirmProceedWithDraft())) return
  const ok = dataset.undoLastChange()
  if (ok) {
    saveState.value = 'workspace'
    saveStateLabel.value = tr('ย้อนกลับในพื้นที่ทำงานแล้ว', 'Reverted in workspace')
    showNotice('success', tr('ย้อนกลับการแก้ไขล่าสุดเรียบร้อยแล้ว', 'Undid the last change.'))
  }
}

async function handleDownloadZip() {
  if (!(await confirmProceedWithDraft())) return
  downloadingZip.value = true
  try {
    await downloadCleanedDataZip(dataset.tables, dataset.cleansingLog, 'updated-dataset.zip')
    showNotice('success', tr('ดาวน์โหลดไฟล์ชุดข้อมูลอัปเดตล่าสุด (.zip) เรียบร้อยแล้ว', 'Downloaded updated-dataset.zip.'))
  } finally {
    downloadingZip.value = false
  }
}

async function handleSaveDataset(name) {
  if (!(await confirmProceedWithDraft())) return
  try {
    const saved = await dataset.saveCurrentSnapshot(name)
    if (!saved) {
      saveState.value = 'error'
      saveStateLabel.value = tr('บันทึกไม่สำเร็จ', 'Save failed')
      showNotice('error', tr('ไม่สามารถบันทึกชุดข้อมูลได้ กรุณาลองอีกครั้ง', 'Failed to save dataset. Please try again.'))
      return
    }
    if (saved.backendId) {
      saveState.value = 'cloud'
      saveStateLabel.value = tr('บันทึกลงคลาวด์แล้ว', 'Synced to cloud')
      showNotice('success', tr(`บันทึกชุดข้อมูล '${saved.name}' ลงคลาวด์เรียบร้อยแล้ว`, `Saved and synced '${saved.name}' to cloud.`))
    } else {
      saveState.value = 'local'
      saveStateLabel.value = tr('บันทึกไว้ในเครื่อง (Local)', 'Saved locally on this device')
      showNotice('success', tr(`บันทึกชุดข้อมูล '${saved.name}' ไว้ในเบราว์เซอร์เครื่องนี้แล้ว (ไม่ได้ซิงก์คลาวด์)`, `Saved '${saved.name}' locally in this browser (offline/local only).`))
    }
  } catch {
    saveState.value = 'error'
    saveStateLabel.value = tr('บันทึกไม่สำเร็จ', 'Save failed')
    showNotice('error', tr('ไม่สามารถบันทึกชุดข้อมูลได้ กรุณาลองอีกครั้ง', 'Unable to save dataset. Please try again.'))
  }
}

async function handleLoadDataset(item) {
  if (!(await confirmProceedWithDraft())) return
  const ok = await dataset.loadSavedSnapshot(item)
  if (ok) {
    schedule.clearActiveSchedule()
    saveState.value = item.backendId ? 'cloud' : 'local'
    saveStateLabel.value = item.backendId ? tr('โหลดจากคลาวด์แล้ว', 'Loaded from cloud') : tr('โหลดจากเครื่องแล้ว', 'Loaded from local library')
    showNotice('success', tr(`โหลดชุดข้อมูล '${item.name}' แล้ว`, `Loaded dataset '${item.name}'.`))
  }
}

async function handleDeleteSavedDataset(item) {
  const ok = await modalRef.value?.ask(
    tr(`ต้องการลบ '${item.name}' ออกจากคลังชุดข้อมูลใช่หรือไม่?`, `Remove '${item.name}' from saved datasets?`),
    tr('ลบชุดข้อมูล', 'Delete'),
    {
      title: tr('ลบชุดข้อมูลที่บันทึกไว้?', 'Delete saved dataset?'),
      tone: 'danger',
      cancelLabel: tr('ยกเลิก', 'Cancel'),
    },
  )
  if (ok) {
    await dataset.deleteSavedSnapshot(item)
  }
}

// Protect against accidental page navigation via Vue Router
onBeforeRouteLeave(async () => {
  return await confirmProceedWithDraft()
})

// Protect against closing or refreshing browser tab with an unsaved draft
function handleBeforeUnload(event) {
  if (!hasUnsavedDraft.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  resetAddDraft()
  window.addEventListener('beforeunload', handleBeforeUnload)
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload)
  if (pendingUnsavedResolve) {
    pendingUnsavedResolve('continue')
    pendingUnsavedResolve = null
  }
})
</script>

<template>
  <div class="workspace space-y-6 pb-16">
    <WorkflowHeader
      :title="tr('สรุปและจัดการข้อมูลทั้งหมด', 'Data Hub & Summary')"
      :description="
        tr(
          'ตรวจสอบจำนวนนักศึกษา ครู ห้องเรียน กลุ่มเรียน รายวิชา และแก้ไขข้อมูลทั้ง 9 ตารางได้โดยไม่ต้องอัปโหลดไฟล์ใหม่',
          'Inspect all counts and edit all 9 tables inline without re-uploading files.',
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
        {{ tr('นำเข้าไฟล์ข้อมูลหรือโหลดชุดตัวอย่างก่อน แล้วจึงกลับมาเช็กและแก้ไขข้อมูลได้ที่หน้านี้', 'Import a dataset first, then inspect and edit all records here anytime.') }}
      </p>
      <div class="mt-5 flex justify-center">
        <RouterLink to="/upload" class="btn">
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Section 1: Master Data Counts -->
      <section class="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <button
          v-for="card in overviewCards"
          :key="card.key"
          type="button"
          class="summary-stat-card card flex cursor-pointer flex-col justify-between text-left"
          :class="activeTableKey === card.key ? 'border-primary-600 bg-emerald-50' : ''"
          @click="selectTableTab(card.key)"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-600">{{ card.label }}</span>
            <component :is="card.icon" class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
          </div>
          <p class="mt-2 text-2xl font-bold tabular-nums text-primary-900 sm:text-3xl">{{ card.value }}</p>
          <p class="mt-1 text-[11px] text-slate-500">{{ card.sub }}</p>
        </button>
      </section>

      <!-- Section 2: Compact End-to-End Workflow Recap -->
      <section class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-bold text-slate-900">{{ tr('สถานะทุกขั้นตอนการทำงาน', 'Workflow Status') }}</h2>
          <div class="flex flex-wrap items-center gap-2">
            <span
              v-if="hasUnsavedDraft"
              class="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900"
            >
              <AlertTriangle class="size-3.5" aria-hidden="true" />
              <span>{{ tr('มีการแก้ไขที่ยังไม่ได้บันทึก', 'Unsaved draft') }}</span>
            </span>
            <span
              v-else-if="saveState === 'cloud'"
              class="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800"
            >
              <Cloud class="size-3.5" aria-hidden="true" />
              <span>{{ saveStateLabel }}</span>
            </span>
            <span
              v-else-if="saveState === 'local'"
              class="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700"
            >
              <HardDrive class="size-3.5" aria-hidden="true" />
              <span>{{ saveStateLabel }}</span>
            </span>
            <span
              v-else-if="saveState === 'workspace'"
              class="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800"
            >
              <span>{{ saveStateLabel }}</span>
            </span>
          </div>
        </div>

        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <RouterLink
            v-for="item in workflowRecap"
            :key="item.step"
            :to="item.to"
            class="summary-step-link flex flex-col justify-between rounded-xl border p-3 text-xs"
            :class="
              item.done
                ? 'border-emerald-200 bg-emerald-50'
                : item.warn
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200 bg-slate-50'
            "
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-800">{{ item.step }}. {{ item.title }}</span>
              <CheckCircle2 v-if="item.done" class="size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            </div>
            <p class="mt-1.5 font-semibold text-primary-900">{{ item.statusText }}</p>
          </RouterLink>
        </div>

        <!-- Reminder when data changes require revalidation / regeneration -->
        <div
          v-if="saveState === 'workspace' && (dataset.validationState.status !== 'passed' || schedule.rulesChangedSinceRun)"
          role="status"
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          <span>
            {{
              tr(
                'มีการแก้ไขข้อมูลในพื้นที่ทำงาน — แนะนำให้ไปตรวจสอบข้อมูลหรือจัดตารางใหม่เพื่อให้ผลตารางอัปเดตตรงกัน',
                'Workspace data was modified — revalidate or regenerate to reflect your latest changes.',
              )
            }}
          </span>
          <div class="flex items-center gap-2">
            <RouterLink to="/validate" class="btn-ghost min-h-9 px-3 py-1 text-xs">
              {{ tr('ไปตรวจสอบข้อมูล', 'Validate') }}
            </RouterLink>
            <RouterLink to="/generate" class="btn min-h-9 px-3 py-1 text-xs">
              <span>{{ tr('จัดตารางใหม่', 'Regenerate') }}</span>
              <ArrowRight class="size-3.5" aria-hidden="true" />
            </RouterLink>
          </div>
        </div>
      </section>

      <!-- Section 3: Live 9-Table Data Explorer & Safe Inline Editor -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-bold text-slate-900">
              {{ tr('ตรวจสอบและแก้ไขข้อมูลทั้ง 9 ตาราง', 'Inspect & Edit All 9 Tables') }}
            </h2>
            <p class="text-xs text-slate-500">
              {{ tr('คลิกรูปดินสอเพื่อแก้ไขทีละแถว หรือเพิ่ม/ลบแถวได้ทันทีโดยไม่ต้องอัปโหลดไฟล์ใหม่', 'Click Edit on any row, or add and remove records without re-uploading.') }}
            </p>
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
              <span>{{ tr('ดาวน์โหลด .ZIP', 'Download .ZIP') }}</span>
            </button>
          </div>
        </div>

        <!-- Inline status / error notice -->
        <div
          v-if="actionNotice.text"
          :role="actionNotice.type === 'error' ? 'alert' : 'status'"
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

        <!-- 9-Table Tabs (Protected by Unsaved Change Guard!) -->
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
            @click="selectTableTab(tab.key)"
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

        <!-- Active Table Header + Search + Add Row -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 flex-1">
            <p class="text-sm font-bold text-primary-900">
              {{ tr(activeSchema?.labelTh || activeTableKey, activeSchema?.labelEn || activeTableKey) }}
              <span class="ml-1.5 text-xs font-normal text-slate-500">
                ({{ tr(`${filteredRows.length.toLocaleString()} แถว`, `${filteredRows.length.toLocaleString()} rows`) }})
              </span>
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="relative">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                v-model="searchQuery"
                type="search"
                :placeholder="tr('ค้นหารหัส ชื่อ แผนก...', 'Search ID, name, dept...')"
                :aria-label="tr('ค้นหาข้อมูลในตาราง', 'Search rows in table')"
                class="min-h-10 w-56 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900"
              />
            </div>

            <button type="button" class="btn min-h-10 px-3.5 py-2 text-xs" @click="toggleAddForm">
              <Plus class="size-4" aria-hidden="true" />
              <span>{{ showAddForm ? tr('ปิดฟอร์มเพิ่มแถว', 'Close add form') : tr('เพิ่มแถวใหม่', 'Add row') }}</span>
            </button>
          </div>
        </div>

        <!-- Inline Add-Row Form -->
        <div v-if="showAddForm" class="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-bold text-primary-900">
              {{ tr(`เพิ่มรายการใหม่ในตาราง ${activeTableKey}`, `Add new row to ${activeTableKey}`) }}
            </p>
            <button type="button" class="cursor-pointer rounded-lg p-1 text-slate-500 hover:bg-white" :aria-label="tr('ปิดฟอร์ม', 'Close')" @click="toggleAddForm">
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>
          <div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div v-for="col in activeColumns" :key="col">
              <label :for="`add-col-${col}`" class="mb-1 block font-mono text-[11px] font-semibold text-slate-700">{{ col }}</label>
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
            <button type="button" class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs" @click="toggleAddForm">{{ tr('ยกเลิก', 'Cancel') }}</button>
            <button type="button" class="btn min-h-9 px-4 py-1.5 text-xs" @click="handleAddRow">
              <Check class="size-4" aria-hidden="true" />
              <span>{{ tr('บันทึกแถวใหม่', 'Save new row') }}</span>
            </button>
          </div>
        </div>

        <!-- Data Table (Keyed by Stable Object UID!) -->
        <div class="overflow-x-auto rounded-xl border border-slate-200">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50">
              <tr class="border-b border-slate-200">
                <th class="w-12 px-3 py-2.5 text-center font-bold text-slate-500">#</th>
                <th v-for="col in activeColumns" :key="col" class="whitespace-nowrap px-3 py-2.5 font-mono font-bold text-slate-700">{{ col }}</th>
                <th class="w-28 whitespace-nowrap px-3 py-2.5 text-right font-bold text-slate-700">{{ tr('จัดการ', 'Actions') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-if="pagedRows.length === 0">
                <td :colspan="activeColumns.length + 2" class="px-4 py-8 text-center text-slate-500">
                  {{ searchQuery.trim() ? tr('ไม่พบรายการที่ตรงกับคำค้นหา', 'No rows match your search') : tr('ยังไม่มีข้อมูลในตารางนี้', 'No rows in this table yet') }}
                </td>
              </tr>
              <tr
                v-for="(item, pageOffset) in pagedRows"
                :key="item.uid"
                :class="editingRowRef === item.row ? 'bg-emerald-50' : 'hover:bg-slate-50'"
              >
                <td class="px-3 py-2 text-center font-mono text-[11px] tabular-nums text-slate-400">
                  {{ (currentPage - 1) * PAGE_SIZE + pageOffset + 1 }}
                </td>

                <!-- Editing Mode -->
                <template v-if="editingRowRef === item.row">
                  <td v-for="col in activeColumns" :key="col" class="px-2 py-1.5">
                    <input
                      v-model="editDraft[col]"
                      type="text"
                      :aria-label="tr(`แก้ไขคอลัมน์ ${col}`, `Edit ${col}`)"
                      class="min-h-8 w-full min-w-20 rounded-lg border border-primary-600 bg-white px-2 text-xs text-slate-900"
                      @keyup.enter="saveEditRow"
                      @keyup.esc="cancelEdit"
                    />
                  </td>
                  <td class="whitespace-nowrap px-3 py-1.5 text-right">
                    <div class="inline-flex items-center gap-1">
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg bg-primary-700 text-white hover:bg-primary-600"
                        :aria-label="tr('บันทึกการแก้ไขแถวนี้', 'Save row edits')"
                        @click="saveEditRow"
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

                <!-- Read Mode -->
                <template v-else>
                  <td
                    v-for="col in activeColumns"
                    :key="col"
                    class="max-w-56 truncate px-3 py-2 text-slate-800"
                    :title="String(item.row[col] ?? '')"
                    @dblclick="requestStartEditRow(item.row)"
                  >
                    {{ item.row[col] ?? '' }}
                  </td>
                  <td class="whitespace-nowrap px-3 py-1.5 text-right">
                    <div class="inline-flex items-center gap-1">
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-primary-600 hover:bg-emerald-50 hover:text-primary-800"
                        :aria-label="tr('แก้ไขแถวนี้', 'Edit row')"
                        @click="requestStartEditRow(item.row)"
                      >
                        <Pencil class="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600"
                        :aria-label="tr('ลบแถวนี้', 'Delete row')"
                        @click="handleDeleteRow(item.row)"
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
          <span class="tabular-nums">{{ tr(`หน้า ${currentPage} จาก ${totalPages}`, `Page ${currentPage} of ${totalPages}`) }}</span>
          <div class="flex items-center gap-1.5">
            <button type="button" class="btn-ghost min-h-9 px-3 py-1.5 text-xs" :disabled="currentPage <= 1" @click="currentPage = Math.max(1, currentPage - 1)">
              <ChevronLeft class="size-4" aria-hidden="true" />
              <span>{{ tr('ก่อนหน้า', 'Prev') }}</span>
            </button>
            <button type="button" class="btn-ghost min-h-9 px-3 py-1.5 text-xs" :disabled="currentPage >= totalPages" @click="currentPage = Math.min(totalPages, currentPage + 1)">
              <span>{{ tr('ถัดไป', 'Next') }}</span>
              <ChevronRight class="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <!-- Section 4: Save Updated Dataset to Library -->
      <SavedLibraryBar
        :title="tr('บันทึกชุดข้อมูลลงคลัง (ใช้ซ้ำได้ไม่ต้องอัปโหลดใหม่)', 'Save Dataset to Library')"
        :placeholder="tr('ตั้งชื่อชุดข้อมูล เช่น ข้อมูลจริง เทอม 1/2569', 'Dataset name e.g. Term 1/2569')"
        :items="dataset.savedDatasets"
        :active-id="dataset.activeSavedId"
        :can-save="dataset.hasAnyData"
        @save="handleSaveDataset"
        @load="handleLoadDataset"
        @delete="handleDeleteSavedDataset"
      />
    </template>

    <!-- 3-Way Unsaved Changes Confirmation Dialog (Section 9.1) -->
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
            <h2 class="text-base font-bold text-slate-900">
              {{ tr('มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก', 'Unsaved changes') }}
            </h2>
            <p class="mt-1 text-sm text-slate-600">
              {{ tr('ต้องการบันทึกก่อนดำเนินการต่อหรือไม่?', 'Do you want to save your changes before continuing?') }}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap justify-end gap-2 pt-2">
          <button type="button" class="btn-ghost min-h-10 px-3.5 text-xs" @click="finishUnsavedDecision('continue')">
            {{ tr('แก้ไขต่อ', 'Continue editing') }}
          </button>
          <button
            type="button"
            class="inline-flex min-h-10 cursor-pointer items-center rounded-xl border border-red-200 bg-white px-3.5 text-xs font-semibold text-red-700"
            @click="finishUnsavedDecision('discard')"
          >
            {{ tr('ไม่บันทึก', 'Discard') }}
          </button>
          <button type="button" class="btn min-h-10 px-4 text-xs" @click="finishUnsavedDecision('save')">
            {{ tr('บันทึก', 'Save') }}
          </button>
        </div>
      </div>
    </dialog>

    <ActionModal ref="modalRef" />
  </div>
</template>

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
