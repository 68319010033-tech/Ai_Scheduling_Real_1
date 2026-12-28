<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { toPng } from 'html-to-image'
import {
  ArrowRight,
  Building2,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Combine,
  Cpu,
  Download,
  GraduationCap,
  Move,
  Palette,
  Printer,
  Scissors,
  Search,
  SlidersHorizontal,
  Undo2,
  UserCheck,
  Users,
  X,
} from 'lucide-vue-next'
import ActionModal from '../components/ActionModal.vue'
import SavedLibraryBar from '../components/SavedLibraryBar.vue'
import TimetableGrid from '../components/TimetableGrid.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { buildSchedulingContext } from '../lib/diagnostics'
import { tr } from '../lib/preferences'
import {
  buildEntitySubjectSummary,
  enrichScheduleEntries,
  evaluateMoveTarget,
  filterEntriesForEntity,
  findEligibleMergeBoundaries,
  findMergeablePartner,
  getDisplayPeriods,
  getEntryKey,
  isBlockSplittable,
  mergeSplitBlocks,
  mergeTwoBlocks,
  splitBlockAtBoundary,
} from '../lib/timetableEdit'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const viewMode = ref('group') // 'group' | 'teacher' | 'room' | 'student'
const displayMode = ref('colorful') // 'colorful' | 'formal'
const editMode = ref('normal') // 'normal' | 'split' | 'merge' (transient — never persisted!)
const showMoreOptions = ref(false)
const selectedEntityId = ref('')
const entitySearch = ref('')
const onlyExtraStudents = ref(true)
const highlightFilter = ref({ kind: 'all', customConstraint: null })

const movingEntry = ref(null)
const detailEntry = ref(null)
const detailDialogRef = ref(null)
const detailCloseBtnRef = ref(null)
const detailRoomChoice = ref('')

// Accessible Touch / Narrow-Cell Split Position Selector Dialog
const splitPickerEntry = ref(null)
const splitPickerOffset = ref(1)
const splitPickerDialogRef = ref(null)

const gridCaptureRef = ref(null)
const capturingPng = ref(false)
const editNotice = ref({ type: '', th: '', en: '', showUndo: false })
const modalRef = ref(null)

const ctx = computed(() => buildSchedulingContext(dataset.tables))
const displayPeriods = computed(() => getDisplayPeriods(ctx.value.periods))

const enrichedEntries = computed(() => {
  if (!schedule.hasValidResult) return []
  return enrichScheduleEntries(dataset.tables, schedule.activeSchedule.entries)
})

const extraStudentCount = computed(() => ctx.value.extraStudentSections.size)

const entityList = computed(() => {
  const q = entitySearch.value.trim().toLowerCase()
  let items = []

  if (viewMode.value === 'group') {
    items = ctx.value.groups.map((g) => ({
      id: g.group_id,
      label: `${g.group_id} — ${g.group_name}`,
      sub: `${g.department} • ${g.size} คน`,
    }))
  } else if (viewMode.value === 'teacher') {
    items = ctx.value.teachers.map((t) => ({
      id: t.teacher_id,
      label: `${t.teacher_id} — ${t.teacher_name}`,
      sub: `${t.department} (สูงสุด ${t.max_periods_per_day}/วัน, ${t.max_periods_per_week}/สัปดาห์)`,
    }))
  } else if (viewMode.value === 'room') {
    items = ctx.value.rooms.map((r) => ({
      id: r.room_id,
      label: `${r.room_id} — ${r.room_name}`,
      sub: `${r.room_type} • จุ ${r.capacity} • ${r.building}`,
    }))
  } else if (viewMode.value === 'student') {
    const extraIds = ctx.value.extraStudentSections
    const base = onlyExtraStudents.value
      ? ctx.value.students.filter((s) => extraIds.has(s.student_id))
      : ctx.value.students
    items = base.map((s) => {
      const extras = Array.from(extraIds.get(s.student_id) || [])
      return {
        id: s.student_id,
        label: `${s.student_id} — ${s.student_name} (${s.group_id})`,
        sub:
          extras.length > 0
            ? tr(`กลุ่มหลัก ${s.group_id} + ข้ามกลุ่ม ${extras.join(', ')}`, `Group ${s.group_id} + Extra ${extras.join(', ')}`)
            : tr(`กลุ่มหลัก ${s.group_id}`, `Group ${s.group_id}`),
        hasExtra: extras.length > 0,
      }
    })
  }

  if (!q) return items
  return items.filter(
    (item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q),
  )
})

const currentEntityMeta = computed(() =>
  entityList.value.find((i) => i.id === selectedEntityId.value) || null,
)

const currentEntityIndex = computed(() =>
  entityList.value.findIndex((i) => i.id === selectedEntityId.value),
)

watch(
  [viewMode, onlyExtraStudents, () => entityList.value.length],
  () => {
    movingEntry.value = null
    if (!entityList.value.some((i) => i.id === selectedEntityId.value)) {
      selectedEntityId.value = entityList.value[0]?.id || ''
    }
  },
  { immediate: true },
)

const visibleEntries = computed(() =>
  filterEntriesForEntity(dataset.tables, enrichedEntries.value, viewMode.value, selectedEntityId.value),
)

const subjectSummary = computed(() => buildEntitySubjectSummary(visibleEntries.value))
const totalEntityPeriods = computed(() => visibleEntries.value.reduce((sum, e) => sum + e.length, 0))

const hasActiveSecondaryFilter = computed(
  () => highlightFilter.value.kind !== 'all' || Boolean(entitySearch.value.trim()),
)

const activeCustomConstraints = computed(() =>
  (schedule.activeSchedule?.customConstraintsSnapshot || schedule.customConstraints || []).filter(
    (c) => c.enabled !== false,
  ),
)

// Splittable blocks & eligible merge boundaries in the CURRENT view
const splittableKeys = computed(() => {
  const set = new Set()
  for (const e of visibleEntries.value) {
    if (isBlockSplittable(e, { tables: dataset.tables, customConstraints: activeCustomConstraints.value })) {
      set.add(e.key)
    }
  }
  return set
})

const eligibleMergeBoundaries = computed(() => {
  if (!schedule.activeSchedule) return []
  return findEligibleMergeBoundaries(visibleEntries.value, {
    tables: dataset.tables,
    allEntries: schedule.activeSchedule.entries,
    customConstraints: activeCustomConstraints.value,
  })
})

const splitPickerOptions = computed(() => {
  const len = Number(splitPickerEntry.value?.length) || 0
  if (len <= 1) return []
  return Array.from({ length: len - 1 }, (_, i) => {
    const left = i + 1
    const right = len - left
    return { offset: left, left, right }
  })
})

// Evaluate every (day, period) when user is moving a block in normal mode
const moveSlotEvaluations = computed(() => {
  if (editMode.value !== 'normal' || !movingEntry.value || !schedule.activeSchedule) return null
  const map = new Map()
  for (const day of ctx.value.days) {
    for (const period of displayPeriods.value) {
      const res = evaluateMoveTarget({
        tables: dataset.tables,
        allEntries: schedule.activeSchedule.entries,
        movingEntry: movingEntry.value,
        targetDay: day,
        targetStartPeriod: period,
        customConstraints: activeCustomConstraints.value,
      })
      map.set(`${day}|${period}`, res)
    }
  }
  return map
})

const detailMergePartner = computed(() => {
  if (!detailEntry.value || !schedule.activeSchedule) return null
  return findMergeablePartner(schedule.activeSchedule.entries, detailEntry.value, { requireSameLineage: true })
})

const detailAvailableRooms = computed(() => {
  if (!detailEntry.value || !schedule.activeSchedule) return []
  const evalRes = evaluateMoveTarget({
    tables: dataset.tables,
    allEntries: schedule.activeSchedule.entries,
    movingEntry: detailEntry.value,
    targetDay: detailEntry.value.day,
    targetStartPeriod: detailEntry.value.start_period,
    customConstraints: activeCustomConstraints.value,
  })
  return evalRes.valid ? evalRes.availableRooms : []
})

function setNotice(type, th, en, showUndo = false) {
  editNotice.value = { type, th, en, showUndo }
}

function setEditMode(nextMode) {
  const target = editMode.value === nextMode ? 'normal' : nextMode
  editMode.value = target
  if (target !== 'normal') {
    movingEntry.value = null
    closeEntryDetail()
    closeSplitPicker()
  }
}

function exitEditMode() {
  editMode.value = 'normal'
  closeSplitPicker()
}

function stepEntity(delta) {
  if (entityList.value.length === 0) return
  const nextIdx = (currentEntityIndex.value + delta + entityList.value.length) % entityList.value.length
  selectedEntityId.value = entityList.value[nextIdx].id
  movingEntry.value = null
}

function openEntryDetail(entry) {
  if (editMode.value !== 'normal') return
  if (movingEntry.value) {
    movingEntry.value = null
  }
  detailEntry.value = entry
  detailRoomChoice.value = entry.room_id
  nextTick(() => {
    const el = detailDialogRef.value
    if (el && !el.open) el.showModal()
    detailCloseBtnRef.value?.focus()
  })
}

function closeEntryDetail() {
  const el = detailDialogRef.value
  if (el?.open) el.close()
  detailEntry.value = null
}

function openSplitPicker(entry) {
  if (!entry || Number(entry.length) <= 1) return
  splitPickerEntry.value = entry
  splitPickerOffset.value = Math.max(1, Math.floor(Number(entry.length) / 2))
  nextTick(() => {
    const el = splitPickerDialogRef.value
    if (el && !el.open) el.showModal()
  })
}

function closeSplitPicker() {
  const el = splitPickerDialogRef.value
  if (el?.open) el.close()
  splitPickerEntry.value = null
}

async function confirmSplitPicker() {
  if (!splitPickerEntry.value) return
  const entry = splitPickerEntry.value
  const offset = splitPickerOffset.value
  closeSplitPicker()
  await handleSplitAtBoundary({ entry, splitOffset: offset })
}

function beginMoveEntry(entry) {
  if (editMode.value !== 'normal') return
  closeEntryDetail()
  movingEntry.value = entry
  setNotice(
    'info',
    `กำลังย้าย ${entry.section_id} (${entry.subject_id} • ${entry.length} คาบ): คลิกหรือวางลงช่องสีเขียวที่ว่างเพื่อย้าย`,
    `Moving ${entry.section_id} (${entry.subject_id} • ${entry.length}p): Click or drop on any green valid slot.`,
    false,
  )
}

function cancelMoveEntry() {
  movingEntry.value = null
}

async function handleDropSlot({ day, period }) {
  if (!movingEntry.value || !schedule.activeSchedule) return
  const evalRes = moveSlotEvaluations.value?.get(`${day}|${period}`)
  if (!evalRes?.valid) {
    setNotice(
      'error',
      evalRes?.reasonTh || 'ไม่สามารถย้ายลงช่องนี้ได้',
      evalRes?.reasonEn || 'Cannot move to this slot.',
      false,
    )
    return
  }

  const targetEntry = movingEntry.value
  const movingKey = getEntryKey(targetEntry)
  const nextEntries = schedule.activeSchedule.entries.map((e) => {
    if (getEntryKey(e) !== movingKey) return { ...e }
    return {
      ...e,
      day,
      start_period: period,
      room_id: evalRes.preferredRoomId,
    }
  })

  try {
    await schedule.commitEntryMove({
      section_id: targetEntry.section_id,
      meeting_no: targetEntry.meeting_no,
      day,
      start_period: period,
      room_id: evalRes.preferredRoomId,
      nextEntries,
      movedKey: movingKey,
    })
    setNotice(
      'success',
      `ย้าย ${targetEntry.section_id} ไปวัน${day} คาบ ${period}–${period + targetEntry.length - 1} ห้อง ${evalRes.preferredRoomId} เรียบร้อยแล้ว`,
      `Moved ${targetEntry.section_id} to ${day} P${period}–P${period + targetEntry.length - 1} [${evalRes.preferredRoomId}].`,
      true,
    )
    movingEntry.value = null
  } catch (err) {
    setNotice(
      'error',
      'ไม่สามารถบันทึกการย้ายคาบบนเซิร์ฟเวอร์ได้ กรุณาลองอีกครั้ง',
      err?.message || 'Server rejected move due to conflict or connection error.',
      false,
    )
  }
}

async function handleChangeRoom() {
  if (!detailEntry.value || !detailRoomChoice.value || detailRoomChoice.value === detailEntry.value.room_id) return
  const target = detailEntry.value
  const key = getEntryKey(target)
  const nextEntries = schedule.activeSchedule.entries.map((e) =>
    getEntryKey(e) === key ? { ...e, room_id: detailRoomChoice.value } : { ...e },
  )
  try {
    await schedule.commitEntryMove({
      section_id: target.section_id,
      meeting_no: target.meeting_no,
      day: target.day,
      start_period: target.start_period,
      room_id: detailRoomChoice.value,
      nextEntries,
      movedKey: key,
    })
    setNotice(
      'success',
      `เปลี่ยนห้องของ ${target.section_id} เป็น ${detailRoomChoice.value} แล้ว`,
      `Changed room for ${target.section_id} to ${detailRoomChoice.value}.`,
      true,
    )
    closeEntryDetail()
  } catch {
    setNotice('error', 'ไม่สามารถเปลี่ยนห้องได้ กรุณาลองอีกครั้ง', 'Unable to change room. Please retry.', false)
  }
}

/**
 * Interactive Split at ANY valid internal boundary (1 <= splitOffset < length).
 * Keeps split mode active so users can perform multiple splits consecutively.
 */
async function handleSplitAtBoundary({ entry, splitOffset }) {
  if (!entry || !schedule.activeSchedule) return
  const res = splitBlockAtBoundary(schedule.activeSchedule.entries, entry, splitOffset, {
    tables: dataset.tables,
    customConstraints: activeCustomConstraints.value,
  })
  if (!res.ok) {
    setNotice('error', res.reasonTh, res.reasonEn, false)
    return
  }

  try {
    await schedule.commitEntriesOperation({
      operation: 'split',
      payload: {
        section_id: entry.section_id,
        meeting_no: Number(entry.meeting_no),
        split_offset: Number(splitOffset),
      },
      nextEntries: res.entries,
      movedKey: getEntryKey(res.firstBlock),
    })
    const leftLen = res.firstBlock.length
    const rightLen = res.secondBlock.length
    setNotice(
      'success',
      `แบ่งคาบสำเร็จ จาก ${res.originalLength} คาบเป็น ${leftLen} + ${rightLen} คาบ`,
      `Split ${res.originalLength} periods into ${leftLen} + ${rightLen} periods.`,
      true,
    )
  } catch {
    setNotice(
      'error',
      'ไม่สามารถบันทึกการตัดแบ่งคาบบนเซิร์ฟเวอร์ได้ ตารางเดิมยังคงอยู่ครบถ้วน',
      'Unable to persist split to server. Original schedule was preserved.',
      false,
    )
  }
}

async function handleSplitByOne() {
  if (!detailEntry.value || !schedule.activeSchedule) return
  const target = detailEntry.value
  const offset = Number(target.length) - 1
  if (offset < 1) return
  closeEntryDetail()
  await handleSplitAtBoundary({ entry: target, splitOffset: offset })
}

/**
 * Interactive Merge of two adjacent split siblings sharing the same lineage.
 * Keeps merge mode active for multiple consecutive merges.
 */
async function handleMergeSplitPair({ leftEntry, rightEntry }) {
  if (!leftEntry || !rightEntry || !schedule.activeSchedule) return
  const res = mergeSplitBlocks(schedule.activeSchedule.entries, leftEntry, rightEntry, {
    tables: dataset.tables,
    customConstraints: activeCustomConstraints.value,
  })
  if (!res.ok) {
    setNotice('error', res.reasonTh, res.reasonEn, false)
    return
  }

  try {
    await schedule.commitEntriesOperation({
      operation: 'merge',
      payload: {
        section_id: leftEntry.section_id,
        left_meeting_no: Number(leftEntry.meeting_no),
        right_meeting_no: Number(rightEntry.meeting_no),
      },
      nextEntries: res.entries,
      movedKey: getEntryKey(res.mergedBlock),
    })
    setNotice(
      'success',
      `รวมคาบสำเร็จ จาก ${res.leftLength} + ${res.rightLength} คาบเป็น ${res.mergedLength} คาบ`,
      `Merged ${res.leftLength} + ${res.rightLength} periods into ${res.mergedLength} periods.`,
      true,
    )
  } catch {
    setNotice(
      'error',
      'ไม่สามารถบันทึกการรวมคาบบนเซิร์ฟเวอร์ได้ ตารางเดิมยังคงอยู่ครบถ้วน',
      'Unable to persist merge to server. Original schedule was preserved.',
      false,
    )
  }
}

async function handleMergeAdjacent() {
  if (!detailEntry.value || !detailMergePartner.value || !schedule.activeSchedule) return
  const a = detailEntry.value
  const b = detailMergePartner.value
  closeEntryDetail()
  if (a.splitGroupId && b.splitGroupId && a.splitGroupId === b.splitGroupId) {
    await handleMergeSplitPair({ leftEntry: a, rightEntry: b })
    return
  }
  const nextEntries = mergeTwoBlocks(schedule.activeSchedule.entries, a, b)
  schedule.applyScheduleEntriesMutation(nextEntries, getEntryKey(a))
  setNotice(
    'success',
    `รวมคาบติดกันของ ${a.section_id} กลับเป็นช่วงเดียวเรียบร้อยแล้ว`,
    `Merged adjacent blocks for ${a.section_id}.`,
    true,
  )
}

async function handleUndo() {
  try {
    const ok = await schedule.undoScheduleEdit()
    if (ok) {
      setNotice('info', 'ย้อนกลับการแก้ไขตารางล่าสุดเรียบร้อยแล้ว', 'Undid last timetable edit.', false)
    }
  } catch {
    setNotice(
      'error',
      'ไม่สามารถย้อนกลับการแก้ไขบนเซิร์ฟเวอร์ได้ กรุณาลองอีกครั้ง',
      'Unable to undo edit on server. Please try again.',
      false,
    )
  }
}

function jumpToCustomConstraint(c) {
  highlightFilter.value = { kind: 'custom', customConstraint: c }
  if (c.type === 'pin_section') {
    const sec = ctx.value.sectionMap.get(c.section_id)
    if (sec?.group_ids?.[0]) {
      viewMode.value = 'group'
      nextTick(() => {
        selectedEntityId.value = sec.group_ids[0]
      })
    }
  } else if (c.type === 'block_teacher' && c.teacher_id) {
    viewMode.value = 'teacher'
    nextTick(() => {
      selectedEntityId.value = c.teacher_id
    })
  } else if (c.type === 'block_group' && c.group_id) {
    viewMode.value = 'group'
    nextTick(() => {
      selectedEntityId.value = c.group_id
    })
  }
}

async function downloadGridPng() {
  if (!gridCaptureRef.value || capturingPng.value) return
  movingEntry.value = null
  editMode.value = 'normal'
  capturingPng.value = true
  await nextTick()

  let stage = null
  try {
    const tableEl = gridCaptureRef.value.querySelector('table')
    if (!tableEl) throw new Error('Timetable table not found')

    stage = document.createElement('div')
    stage.style.position = 'fixed'
    stage.style.left = '-99999px'
    stage.style.top = '0'
    stage.style.zIndex = '-1'
    stage.style.pointerEvents = 'none'

    const captureBox = document.createElement('div')
    captureBox.className = 'capturing-png paper-surface'
    captureBox.style.background = '#ffffff'
    captureBox.style.color = '#111111'
    captureBox.style.padding = '16px'
    captureBox.style.boxSizing = 'border-box'
    captureBox.style.overflow = 'visible'

    const clonedTable = tableEl.cloneNode(true)
    const captureWidth = Math.max(1220, tableEl.scrollWidth || 1220)
    clonedTable.style.width = `${captureWidth}px`
    clonedTable.style.minWidth = `${captureWidth}px`
    clonedTable.style.maxWidth = `${captureWidth}px`
    clonedTable.style.margin = '0'
    captureBox.style.width = `${captureWidth + 32}px`
    captureBox.appendChild(clonedTable)
    stage.appendChild(captureBox)
    document.body.appendChild(stage)

    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

    const width = captureBox.offsetWidth
    const height = captureBox.offsetHeight
    const dataUrl = await toPng(captureBox, {
      backgroundColor: '#ffffff',
      pixelRatio: 2,
      width,
      height,
      cacheBust: true,
    })

    const a = document.createElement('a')
    a.href = dataUrl
    a.download = `timetable-${viewMode.value}-${selectedEntityId.value || 'view'}-${displayMode.value}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setNotice('success', 'ดาวน์โหลดภาพตารางสอน (PNG) เรียบร้อยแล้ว', 'Downloaded timetable PNG image.', false)
  } catch {
    setNotice('error', 'ไม่สามารถสร้างไฟล์ภาพ PNG ได้ กรุณาลองใหม่อีกครั้ง', 'Unable to capture PNG image.', false)
  } finally {
    if (stage?.parentNode) stage.parentNode.removeChild(stage)
    capturingPng.value = false
  }
}

function handleSaveSchedule(name) {
  schedule.saveScheduleSnapshot(name)
}

async function handleLoadSchedule(item) {
  exitEditMode()
  movingEntry.value = null
  if (await schedule.loadSavedSchedule(item)) {
    setNotice('success', `เปิดตารางที่บันทึกไว้ '${item.name}' เรียบร้อยแล้ว`, `Opened saved schedule '${item.name}'.`, false)
  }
}

function handleGlobalKeydown(event) {
  if (event.key !== 'Escape') return
  if (splitPickerDialogRef.value?.open) {
    closeSplitPicker()
    return
  }
  if (detailDialogRef.value?.open) {
    closeEntryDetail()
    return
  }
  if (editMode.value !== 'normal') {
    exitEditMode()
    return
  }
  if (movingEntry.value) {
    movingEntry.value = null
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  schedule.refreshBackendSchedules()
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  editMode.value = 'normal'
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <div class="workspace space-y-5">
    <WorkflowHeader
      :title="tr('4. ดูและปรับแก้ตารางสอนแบบโต้ตอบ', '4. Interactive Timetable Viewer & Editor')"
      :description="tr('เลือกมุมมองกลุ่มเรียน ครู ห้องเรียน หรือนักศึกษาข้ามกลุ่ม (H4) สลับโหมดสี/ทางการ ตัดแบ่งหรือรวมคาบ ลากย้าย และส่งออกภาพ PNG', 'Switch between Group, Teacher, Room, and Student (H4) views, toggle Colorful/Formal modes, split/merge/drag blocks, and export crisp PNGs.')"
    >
      <button
        v-if="schedule.scheduleUndoStack.length > 0"
        type="button"
        class="btn-ghost"
        @click="handleUndo"
      >
        <Undo2 class="size-4" aria-hidden="true" />
        <span>{{ tr(`ย้อนกลับ (${schedule.scheduleUndoStack.length})`, `Undo (${schedule.scheduleUndoStack.length})`) }}</span>
      </button>
      <button
        v-if="schedule.hasValidResult"
        type="button"
        class="btn-ghost"
        :disabled="capturingPng"
        @click="downloadGridPng"
      >
        <Camera class="size-4" aria-hidden="true" />
        <span>{{ capturingPng ? tr('กำลังบันทึก PNG...', 'Capturing PNG...') : tr('โหลดภาพ PNG', 'Save PNG') }}</span>
      </button>
      <RouterLink v-if="schedule.hasValidResult" to="/export" class="btn">
        <Download class="size-4" aria-hidden="true" />
        <span>{{ tr('ส่งออกเอกสาร', 'Export') }}</span>
        <ArrowRight class="size-4" aria-hidden="true" />
      </RouterLink>
    </WorkflowHeader>

    <!-- Orphan-Result Guarded Empty State -->
    <section v-if="!schedule.hasValidResult" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Cpu class="size-6" aria-hidden="true" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ยังไม่มีผลตารางสอนสำหรับแสดงผล', 'No generated timetable available yet') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณาไปที่หน้าจัดตารางสอนเพื่อสร้างตารางใหม่ หรือเลือกเปิดตารางที่บันทึกไว้จากคลังด้านล่าง', 'Run the schedule generator first, or reopen a previously saved timetable below.') }}
      </p>
      <div class="mt-5 flex justify-center gap-2">
        <RouterLink to="/generate" class="btn">
          <Cpu class="size-4" aria-hidden="true" />
          <span>{{ tr('ไปหน้าจัดตารางสอน', 'Go to Generate') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Compact Primary Timetable Control Bar -->
      <section class="card space-y-3 p-4">
        <div class="flex flex-wrap items-center gap-2">
          <!-- Mobile Compact View Mode Select -->
          <select
            v-model="viewMode"
            class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold leading-snug text-slate-900 md:hidden"
            :aria-label="tr('เลือกมุมมองตาราง', 'Select timetable view')"
          >
            <option value="group">{{ tr(`กลุ่มเรียน (${ctx.groups.length})`, `Groups (${ctx.groups.length})`) }}</option>
            <option value="teacher">{{ tr(`ครูผู้สอน (${ctx.teachers.length})`, `Teachers (${ctx.teachers.length})`) }}</option>
            <option value="room">{{ tr(`ห้องเรียน (${ctx.rooms.length})`, `Rooms (${ctx.rooms.length})`) }}</option>
            <option value="student">{{ tr(`นักศึกษา H4 (${extraStudentCount})`, `Students H4 (${extraStudentCount})`) }}</option>
          </select>

          <!-- Desktop Segmented View Mode Tabs -->
          <div class="hidden flex-wrap gap-1.5 md:flex">
            <button
              type="button"
              class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="viewMode === 'group' ? 'bg-primary-700 text-white' : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
              @click="viewMode = 'group'"
            >
              <Users class="size-3.5" aria-hidden="true" />
              <span>{{ tr(`กลุ่มเรียน (${ctx.groups.length})`, `Groups (${ctx.groups.length})`) }}</span>
            </button>
            <button
              type="button"
              class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="viewMode === 'teacher' ? 'bg-primary-700 text-white' : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
              @click="viewMode = 'teacher'"
            >
              <UserCheck class="size-3.5" aria-hidden="true" />
              <span>{{ tr(`ครู (${ctx.teachers.length})`, `Teachers (${ctx.teachers.length})`) }}</span>
            </button>
            <button
              type="button"
              class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="viewMode === 'room' ? 'bg-primary-700 text-white' : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
              @click="viewMode = 'room'"
            >
              <Building2 class="size-3.5" aria-hidden="true" />
              <span>{{ tr(`ห้อง (${ctx.rooms.length})`, `Rooms (${ctx.rooms.length})`) }}</span>
            </button>
            <button
              type="button"
              class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              :class="viewMode === 'student' ? 'bg-primary-700 text-white' : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
              @click="viewMode = 'student'"
            >
              <GraduationCap class="size-3.5" aria-hidden="true" />
              <span>{{ tr(`นักศึกษา (${extraStudentCount})`, `Students (${extraStudentCount})`) }}</span>
            </button>
          </div>

          <!-- Entity Selector + Step Controls -->
          <div class="flex min-w-[200px] flex-1 items-center gap-1.5">
            <select
              v-model="selectedEntityId"
              class="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold leading-snug text-slate-900"
              :aria-label="tr('เลือกรายการตารางที่ต้องการดู', 'Select entity timetable')"
            >
              <option v-for="item in entityList" :key="item.id" :value="item.id">
                {{ item.label }}
              </option>
            </select>
            <button
              type="button"
              class="btn-ghost min-h-11 px-2.5 py-1.5"
              :disabled="entityList.length <= 1"
              :aria-label="tr('รายการก่อนหน้า', 'Previous entity')"
              @click="stepEntity(-1)"
            >
              <ChevronLeft class="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="btn-ghost min-h-11 px-2.5 py-1.5"
              :disabled="entityList.length <= 1"
              :aria-label="tr('รายการถัดไป', 'Next entity')"
              @click="stepEntity(1)"
            >
              <ChevronRight class="size-4" aria-hidden="true" />
            </button>
          </div>

          <!-- Display Mode + Split Periods + Merge Periods + Options -->
          <div class="flex flex-wrap items-center gap-1.5">
            <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 transition-colors"
                :class="displayMode === 'colorful' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:text-slate-900'"
                @click="displayMode = 'colorful'"
              >
                <Palette class="size-3.5" aria-hidden="true" />
                <span>{{ tr('โหมดสี', 'Color Mode') }}</span>
              </button>
              <button
                type="button"
                class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 transition-colors"
                :class="displayMode === 'formal' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:text-slate-900'"
                @click="displayMode = 'formal'"
              >
                <Printer class="size-3.5" aria-hidden="true" />
                <span>{{ tr('ขาวดำทางการ', 'Formal') }}</span>
              </button>
            </div>

            <!-- Interactive Split Periods Toggle -->
            <button
              type="button"
              class="tt-mode-btn inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all"
              :class="editMode === 'split' ? 'tt-mode-split-active' : 'btn-ghost'"
              :aria-pressed="editMode === 'split'"
              @click="setEditMode('split')"
            >
              <Scissors class="size-4" aria-hidden="true" />
              <span>
                {{
                  editMode === 'split'
                    ? tr('ตัดแบ่งคาบ: เปิด', 'Split Periods: On')
                    : tr('ตัดแบ่งคาบ', 'Split Periods')
                }}
              </span>
            </button>

            <!-- Interactive Merge Periods Toggle + Live Eligible Boundary Badge -->
            <button
              type="button"
              class="tt-mode-btn inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all"
              :class="editMode === 'merge' ? 'tt-mode-merge-active' : 'btn-ghost'"
              :aria-pressed="editMode === 'merge'"
              @click="setEditMode('merge')"
            >
              <Combine class="size-4" aria-hidden="true" />
              <span>
                {{
                  editMode === 'merge'
                    ? tr('รวมคาบ: เปิด', 'Merge Periods: On')
                    : tr('รวมคาบ', 'Merge Periods')
                }}
              </span>
              <span
                v-if="eligibleMergeBoundaries.length > 0"
                class="inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none"
                :class="
                  editMode === 'merge'
                    ? 'bg-white text-emerald-800'
                    : 'bg-emerald-100 text-emerald-900'
                "
              >
                {{ eligibleMergeBoundaries.length }}
              </span>
            </button>

            <button
              type="button"
              class="btn-ghost min-h-11 px-3 py-1.5 text-xs"
              :class="showMoreOptions || hasActiveSecondaryFilter ? 'border-primary-600 bg-emerald-50 text-primary-800' : ''"
              :aria-expanded="showMoreOptions"
              @click="showMoreOptions = !showMoreOptions"
            >
              <SlidersHorizontal class="size-4" aria-hidden="true" />
              <span class="hidden sm:inline">{{ tr('ตัวกรอง', 'Options') }}</span>
            </button>
          </div>
        </div>

        <!-- Collapsible Secondary Options (Search, Highlight Filters, Student H4 toggle) -->
        <div v-if="showMoreOptions" class="space-y-3 border-t border-slate-200 pt-3">
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="relative min-w-[200px] max-w-xs flex-1">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                v-model="entitySearch"
                type="text"
                :placeholder="tr('ค้นหารหัสหรือชื่อ...', 'Filter by ID or name...')"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-8 text-xs text-slate-900"
              />
              <button
                v-if="entitySearch"
                type="button"
                class="absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-1 text-slate-400 hover:text-slate-700"
                :aria-label="tr('ล้างคำค้นหา', 'Clear search')"
                @click="entitySearch = ''"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </div>

            <label
              v-if="viewMode === 'student'"
              class="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-primary-900"
            >
              <input v-model="onlyExtraStudents" type="checkbox" />
              <span>{{ tr(`เฉพาะ นศ. ลงข้ามกลุ่ม (${extraStudentCount})`, `Cross-group only (${extraStudentCount})`) }}</span>
            </label>
          </div>

          <!-- Highlight Filters -->
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class="font-semibold text-slate-500">{{ tr('เน้นดู:', 'Highlight:') }}</span>
            <button
              v-for="chip in [
                { kind: 'all', label: tr('ทั้งหมด', 'All') },
                { kind: 'multi_group', label: tr('เรียนรวมหลายกลุ่ม', 'Multi-group') },
                { kind: 'multi_meeting', label: tr('หลายช่วง (2+2)', 'Multi-day') },
                { kind: 'extra', label: tr('นศ. ข้ามกลุ่ม (H4)', 'Cross-group H4') },
                { kind: 'moved', label: tr(`ย้ายด้วยมือ (${schedule.activeSchedule.movedKeys?.length || 0})`, `Moved (${schedule.activeSchedule.movedKeys?.length || 0})`) },
              ]"
              :key="chip.kind"
              type="button"
              class="cursor-pointer rounded-full border px-3 py-1 font-medium transition-colors"
              :class="
                highlightFilter.kind === chip.kind
                  ? 'border-primary-700 bg-primary-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="highlightFilter = { kind: chip.kind, customConstraint: null }"
            >
              {{ chip.label }}
            </button>
          </div>

          <div v-if="activeCustomConstraints.length > 0" class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class="font-semibold text-slate-500">{{ tr('เงื่อนไขกำหนดเอง:', 'Custom rules:') }}</span>
            <button
              v-for="c in activeCustomConstraints"
              :key="c.id"
              type="button"
              class="cursor-pointer rounded-full border px-3 py-1 font-medium transition-colors"
              :class="
                highlightFilter.kind === 'custom' && highlightFilter.customConstraint?.id === c.id
                  ? 'border-primary-700 bg-primary-700 text-white'
                  : 'border-emerald-200 bg-emerald-50 text-primary-900 hover:bg-emerald-100'
              "
              @click="jumpToCustomConstraint(c)"
            >
              {{ c.label }}
            </button>
          </div>
        </div>
      </section>

      <!-- Floating Move Mode Banner (normal mode only) -->
      <div
        v-if="editMode === 'normal' && movingEntry"
        role="status"
        aria-live="polite"
        class="fixed bottom-5 left-1/2 z-40 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-600 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-primary-900 shadow-xl"
      >
        <div class="flex items-center gap-2">
          <Move class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
          <span>
            {{
              tr(
                `กำลังย้าย ${movingEntry.section_id} (${movingEntry.subject_id} • ${movingEntry.length} คาบ) — ปล่อยหรือคลิกลงช่องสีเขียวเพื่อย้ายทันที`,
                `Moving ${movingEntry.section_id} (${movingEntry.subject_id} • ${movingEntry.length}p) — Release or click any green slot`,
              )
            }}
          </span>
        </div>
        <button type="button" class="btn-ghost min-h-8 px-3 py-1 text-xs" @click="movingEntry = null">
          {{ tr('ยกเลิก', 'Cancel') }}
        </button>
      </div>

      <!-- Contextual Feedback Toast with Convenient 1-Click Undo -->
      <div
        v-if="editNotice.th && !movingEntry"
        :role="editNotice.type === 'error' ? 'alert' : 'status'"
        aria-live="polite"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-medium"
        :class="
          editNotice.type === 'error'
            ? 'border-red-200 bg-red-50 text-red-800'
            : editNotice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-sky-200 bg-sky-50 text-sky-900'
        "
      >
        <span>{{ tr(editNotice.th, editNotice.en) }}</span>
        <div class="flex items-center gap-2">
          <button
            v-if="editNotice.showUndo && schedule.scheduleUndoStack.length > 0"
            type="button"
            class="btn-ghost min-h-8 px-2.5 py-1 text-xs"
            @click="handleUndo"
          >
            <Undo2 class="size-3.5" aria-hidden="true" />
            <span>{{ tr('ย้อนกลับ', 'Undo') }}</span>
          </button>
          <button
            type="button"
            class="cursor-pointer rounded p-1 text-slate-500 hover:bg-white"
            :aria-label="tr('ปิดข้อความ', 'Dismiss')"
            @click="editNotice = { type: '', th: '', en: '', showUndo: false }"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <!-- SPLIT MODE INSTRUCTION BAR (Compact Orange Bar Above Timetable) -->
      <div
        v-if="editMode === 'split'"
        role="status"
        aria-live="polite"
        class="tt-banner-split flex flex-col gap-2.5 rounded-2xl border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex items-start gap-2.5">
          <Scissors class="mt-0.5 size-4 shrink-0 text-orange-600" aria-hidden="true" />
          <div class="space-y-0.5">
            <p class="font-semibold">
              {{
                tr(
                  'โหมดตัดแบ่งคาบ: คลิกที่กรรไกรตรงรอยต่อระหว่างคาบ เพื่อแบ่งช่วงเรียน เช่น 3 คาบ แบ่งเป็น 1+2 หรือ 2+1 คาบ',
                  'Split mode: Select a scissors icon between periods to divide a lesson block.',
                )
              }}
            </p>
            <p v-if="splittableKeys.size === 0" class="font-medium opacity-85">
              {{ tr('ไม่มีคาบเรียนที่สามารถแบ่งได้ในมุมมองนี้', 'No splittable multi-period lessons in this view.') }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="tt-banner-done-btn min-h-9 shrink-0 cursor-pointer rounded-xl px-4 py-1.5 text-xs font-bold"
          @click="exitEditMode"
        >
          {{ tr('เสร็จสิ้น', 'Done') }}
        </button>
      </div>

      <!-- MERGE MODE INSTRUCTION BAR (Compact Emerald Bar Above Timetable) -->
      <div
        v-else-if="editMode === 'merge'"
        role="status"
        aria-live="polite"
        class="tt-banner-merge flex flex-col gap-2.5 rounded-2xl border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex items-start gap-2.5">
          <Combine class="mt-0.5 size-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <div class="space-y-0.5">
            <p class="font-semibold">
              {{
                tr(
                  'โหมดรวมคาบ: คลิกที่รอยต่อสีเขียวเพื่อรวมคาบที่เคยแบ่งไว้กลับเป็นช่วงเดียวกัน',
                  'Merge mode: Select a green boundary to combine previously split lesson blocks.',
                )
              }}
            </p>
            <p v-if="eligibleMergeBoundaries.length === 0" class="font-medium opacity-85">
              {{
                tr(
                  'ไม่มีคาบที่สามารถรวมได้ในขณะนี้ — คาบที่เคยแบ่งไว้ต้องอยู่ติดกัน วันเดียวกัน ห้องเดียวกัน และไม่ข้ามพักกลางวัน',
                  'No eligible merge boundaries right now — previously split blocks must be adjacent, on the same day, in the same room, and not cross lunch.',
                )
              }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="tt-banner-done-btn min-h-9 shrink-0 cursor-pointer rounded-xl px-4 py-1.5 text-xs font-bold"
          @click="exitEditMode"
        >
          {{ tr('เสร็จสิ้น', 'Done') }}
        </button>
      </div>

      <!-- Entity Header + Full-Width Timetable Grid -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-bold text-primary-900">
              {{ currentEntityMeta?.label || selectedEntityId }}
            </h2>
            <p class="text-xs text-slate-600">
              {{ currentEntityMeta?.sub }} •
              {{ tr(`รวม ${visibleEntries.length} ช่วงเรียน (${totalEntityPeriods} คาบ/สัปดาห์)`, `${visibleEntries.length} blocks (${totalEntityPeriods} periods/wk)`) }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="status-chip bg-emerald-50 text-primary-700">
              <CheckCircle2 class="size-3.5" aria-hidden="true" />
              <span>{{ tr(`Hard ชน ${schedule.activeSchedule.audit?.totalHardViolations ?? 0} ข้อ`, `${schedule.activeSchedule.audit?.totalHardViolations ?? 0} Hard Conflicts`) }}</span>
            </span>
            <span v-if="editMode === 'normal'" class="text-slate-500">
              {{ tr('คลิกคาบเพื่อดูรายละเอียด หรือลากเพื่อย้ายคาบ', 'Click any block for details, or drag to move') }}
            </span>
          </div>
        </div>

        <!-- Full-Width Timetable Grid -->
        <div ref="gridCaptureRef">
          <TimetableGrid
            :days="ctx.days"
            :periods="displayPeriods"
            :slot-map="ctx.slotMap"
            :entries="visibleEntries"
            :view-mode="viewMode"
            :display-mode="displayMode"
            :edit-mode="editMode"
            :splittable-keys="splittableKeys"
            :merge-boundaries="eligibleMergeBoundaries"
            :interactive="!capturingPng"
            :moving-entry="movingEntry"
            :move-slot-evaluations="moveSlotEvaluations"
            :highlight-filter="highlightFilter"
            :moved-keys="schedule.activeSchedule.movedKeys || []"
            :capturing-png="capturingPng"
            @select-entry="openEntryDetail"
            @start-move="beginMoveEntry"
            @drop-slot="handleDropSlot"
            @cancel-move="cancelMoveEntry"
            @split-entry="handleSplitAtBoundary"
            @open-split-picker="openSplitPicker"
            @merge-entries="handleMergeSplitPair"
          />
        </div>

        <!-- Subject Summary Table below Grid -->
        <div v-if="subjectSummary.length > 0" class="border-t border-slate-200 pt-4">
          <h3 class="mb-2 text-sm font-bold text-primary-900">
            {{ tr('สรุปรายวิชาในตารางนี้', 'Subjects Summary in This View') }}
          </h3>
          <div class="overflow-x-auto rounded-xl border border-slate-200">
            <table class="font-table w-full border-collapse text-left text-xs">
              <thead class="bg-slate-50">
                <tr class="border-b border-slate-200">
                  <th class="px-3 py-2 font-bold">{{ tr('รหัสวิชา', 'Code') }}</th>
                  <th class="px-3 py-2 font-bold">{{ tr('ชื่อรายวิชา', 'Subject Name') }}</th>
                  <th class="px-3 py-2 text-center font-bold">{{ tr('ท-ป-น', 'T-P-C') }}</th>
                  <th class="px-3 py-2 text-center font-bold">{{ tr('รวมคาบ', 'Periods') }}</th>
                  <th class="px-3 py-2 font-bold">{{ tr('ผู้สอน', 'Teacher(s)') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="row in subjectSummary" :key="row.subject_id">
                  <td class="whitespace-nowrap px-3 py-2 font-mono font-bold">{{ row.subject_id }}</td>
                  <td class="px-3 py-2">{{ row.subject_name }}</td>
                  <td class="whitespace-nowrap px-3 py-2 text-center tabular-nums">{{ row.theory }}-{{ row.practice }}-{{ row.credits }}</td>
                  <td class="px-3 py-2 text-center font-bold tabular-nums">{{ row.total_periods }}</td>
                  <td class="px-3 py-2 text-slate-600">{{ row.teachersText }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </template>

    <!-- Scalable Saved Schedules Library Bar -->
    <SavedLibraryBar
      :title="tr('คลังตารางสอนที่บันทึกไว้', 'Saved Timetables Library')"
      :placeholder="tr('ตั้งชื่อตาราง เช่น ตารางสอนจริง เทอม 1/2569', 'Timetable name, e.g. Term 1/2026 v1')"
      :items="schedule.savedSchedules"
      :active-id="schedule.activeSavedScheduleId"
      :can-save="schedule.hasValidResult"
      @save="handleSaveSchedule"
      @load="handleLoadSchedule"
      @delete="schedule.deleteSavedSchedule"
    />

    <!-- Accessible Touch / Narrow-Cell Split Position Selector Dialog -->
    <dialog
      ref="splitPickerDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @cancel.prevent="closeSplitPicker"
      @click="(e) => e.target === splitPickerDialogRef && closeSplitPicker()"
    >
      <div v-if="splitPickerEntry" class="space-y-4 p-5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-slate-900">{{ tr('ตัดแบ่งคาบเรียน', 'Split Lesson Block') }}</h3>
            <p class="mt-0.5 text-xs text-slate-600">
              {{ splitPickerEntry.subject_id }} {{ splitPickerEntry.subject_name }} ({{ tr(`${splitPickerEntry.length} คาบ`, `${splitPickerEntry.length} periods`) }})
            </p>
          </div>
          <button
            type="button"
            class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            :aria-label="tr('ปิดหน้าต่าง', 'Close')"
            @click="closeSplitPicker"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>

        <fieldset class="space-y-2">
          <legend class="sr-only">{{ tr('เลือกตำแหน่งการตัดแบ่งคาบ', 'Select split position') }}</legend>
          <label
            v-for="opt in splitPickerOptions"
            :key="opt.offset"
            class="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors"
            :class="
              splitPickerOffset === opt.offset
                ? 'border-orange-500 bg-orange-50 text-orange-950'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            "
          >
            <input
              v-model="splitPickerOffset"
              type="radio"
              name="split-offset-choice"
              :value="opt.offset"
              class="accent-orange-600"
            />
            <span>{{ tr(`${opt.left} + ${opt.right} คาบ`, `${opt.left} + ${opt.right} periods`) }}</span>
          </label>
        </fieldset>

        <div class="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <button type="button" class="btn-ghost min-h-10 px-4 text-xs" @click="closeSplitPicker">
            {{ tr('ยกเลิก', 'Cancel') }}
          </button>
          <button
            type="button"
            class="tt-mode-split-active inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border px-4 text-xs font-semibold"
            @click="confirmSplitPicker"
          >
            <Scissors class="size-3.5" aria-hidden="true" />
            <span>{{ tr('ยืนยันการแบ่ง', 'Confirm Split') }}</span>
          </button>
        </div>
      </div>
    </dialog>

    <!-- Lesson Detail, Move, Split, Merge & Room Change Dialog (Normal Mode) -->
    <dialog
      ref="detailDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @cancel.prevent="closeEntryDetail"
      @click="(e) => e.target === detailDialogRef && closeEntryDetail()"
    >
      <div v-if="detailEntry" class="space-y-4 p-6">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="font-mono text-xs font-bold text-primary-700">
              {{ detailEntry.section_id }} • {{ detailEntry.subject_id }}
            </p>
            <h3 class="mt-0.5 text-lg font-bold">{{ detailEntry.subject_name }}</h3>
          </div>
          <button
            ref="detailCloseBtnRef"
            type="button"
            class="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            :aria-label="tr('ปิดรายละเอียดคาบเรียน', 'Close lesson details')"
            @click="closeEntryDetail"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>

        <dl class="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div>
            <dt class="text-slate-500">{{ tr('วันและคาบเรียน', 'Day & Periods') }}</dt>
            <dd class="mt-0.5 font-bold text-slate-800">
              {{ tr(`วัน${detailEntry.day} คาบ ${detailEntry.start_period}–${detailEntry.end_period} (${detailEntry.length} คาบ)`, `${detailEntry.day} P${detailEntry.start_period}–P${detailEntry.end_period} (${detailEntry.length}p)`) }}
            </dd>
            <dd v-if="detailEntry.timeRange" class="text-[11px] text-slate-500">{{ detailEntry.timeRange }}</dd>
          </div>
          <div>
            <dt class="text-slate-500">{{ tr('ห้องเรียน', 'Room') }}</dt>
            <dd class="mt-0.5 font-bold text-slate-800">{{ detailEntry.room_id }} — {{ detailEntry.room_name }}</dd>
            <dd class="text-[11px] text-slate-500">{{ detailEntry.room_type }} ({{ tr(`จุ ${detailEntry.room_capacity}`, `cap ${detailEntry.room_capacity}`) }})</dd>
          </div>
          <div>
            <dt class="text-slate-500">{{ tr('ครูผู้สอน', 'Teacher') }}</dt>
            <dd class="mt-0.5 font-bold text-slate-800">{{ detailEntry.teacher_id }} — {{ detailEntry.teacher_name }}</dd>
          </div>
          <div>
            <dt class="text-slate-500">{{ tr('กลุ่มเรียนที่เข้าเรียน', 'Participating Groups') }}</dt>
            <dd class="mt-0.5 font-bold text-slate-800">{{ detailEntry.group_ids.join(', ') }} ({{ detailEntry.total_students }} {{ tr('คน', 'students') }})</dd>
          </div>
          <div v-if="detailEntry.extraStudents.length > 0" class="col-span-2 border-t border-slate-200 pt-2">
            <dt class="font-semibold text-amber-800">{{ tr('นักศึกษาลงทะเบียนข้ามกลุ่ม (H4)', 'Cross-Group Students (H4)') }}</dt>
            <dd class="mt-0.5 font-mono text-slate-700">{{ detailEntry.extraStudents.join(', ') }}</dd>
          </div>
        </dl>

        <!-- Quick Room Switcher -->
        <div v-if="detailAvailableRooms.length > 1" class="flex items-end gap-2 text-xs">
          <div class="flex-1">
            <label for="detail-room-select" class="mb-1 block font-semibold text-slate-700">
              {{ tr('สลับห้องเรียนที่ว่างและตรงประเภท (H2/H5/H6)', 'Switch to another free valid room') }}
            </label>
            <select
              id="detail-room-select"
              v-model="detailRoomChoice"
              class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs leading-snug"
            >
              <option v-for="rm in detailAvailableRooms" :key="rm.room_id" :value="rm.room_id">
                {{ rm.room_id }} — {{ rm.room_name }} ({{ tr(`จุ ${rm.capacity}`, `cap ${rm.capacity}`) }})
              </option>
            </select>
          </div>
          <button
            type="button"
            class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
            :disabled="detailRoomChoice === detailEntry.room_id"
            @click="handleChangeRoom"
          >
            {{ tr('เปลี่ยนห้อง', 'Apply Room') }}
          </button>
        </div>

        <!-- Edit Controls: Move / Split -1 / Merge -->
        <div class="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" class="btn min-h-9 px-3.5 py-1.5 text-xs" @click="beginMoveEntry(detailEntry)">
            <Move class="size-3.5" aria-hidden="true" />
            <span>{{ tr('ย้ายวัน/คาบ', 'Move Slot') }}</span>
          </button>
          <button
            v-if="detailEntry.length > 1 && splittableKeys.has(detailEntry.key)"
            type="button"
            class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs"
            @click="handleSplitByOne"
          >
            <Scissors class="size-3.5" aria-hidden="true" />
            <span>{{ tr('แยก 1 คาบ', 'Split 1 Period') }}</span>
          </button>
          <button
            v-if="detailMergePartner"
            type="button"
            class="btn-ghost min-h-9 border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs text-primary-900"
            @click="handleMergeAdjacent"
          >
            <Combine class="size-3.5" aria-hidden="true" />
            <span>{{ tr('รวมคาบติดกัน', 'Merge Adjacent') }}</span>
          </button>
          <button type="button" class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs" @click="closeEntryDetail">
            {{ tr('ปิด', 'Close') }}
          </button>
        </div>
      </div>
    </dialog>

    <ActionModal ref="modalRef" />
  </div>
</template>

<!-- Unscoped Split/Merge toolbar & banner styles (AGENTS.md Rule 1 compliant) -->
<style>
.tt-mode-split-active,
:root[data-theme="dark"] .tt-mode-split-active {
  background-color: #f97316 !important;
  border-color: #ea580c !important;
  color: #ffffff !important;
  box-shadow: 0 4px 12px rgba(234, 88, 12, 0.34);
}

.tt-mode-split-active:hover,
:root[data-theme="dark"] .tt-mode-split-active:hover {
  background-color: #ea580c !important;
  border-color: #c2410c !important;
  color: #ffffff !important;
}

.tt-mode-merge-active,
:root[data-theme="dark"] .tt-mode-merge-active {
  background-color: #059669 !important;
  border-color: #047857 !important;
  color: #ffffff !important;
  box-shadow: 0 4px 12px rgba(4, 120, 87, 0.34);
}

.tt-mode-merge-active:hover,
:root[data-theme="dark"] .tt-mode-merge-active:hover {
  background-color: #047857 !important;
  border-color: #065f46 !important;
  color: #ffffff !important;
}

.tt-banner-split {
  background-color: #fff7ed;
  border-color: #fdba74;
  color: #7c2d12;
}

:root[data-theme="dark"] .tt-banner-split {
  background-color: rgba(234, 88, 12, 0.16);
  border-color: rgba(251, 146, 60, 0.45);
  color: #ffedd5;
}

.tt-banner-merge {
  background-color: #ecfdf5;
  border-color: #6ee7b7;
  color: #064e3b;
}

:root[data-theme="dark"] .tt-banner-merge {
  background-color: rgba(16, 185, 129, 0.16);
  border-color: rgba(52, 211, 153, 0.45);
  color: #d1fae5;
}

.tt-banner-done-btn {
  background-color: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.14);
  color: #0f172a;
  transition: background-color 0.15s ease, transform 0.15s ease;
}

.tt-banner-done-btn:hover {
  background-color: #f8fafc;
}

:root[data-theme="dark"] .tt-banner-done-btn {
  background-color: #13201d;
  border-color: #36544c;
  color: #f1f5f9;
}

:root[data-theme="dark"] .tt-banner-done-btn:hover {
  background-color: #1c312b;
}
</style>
