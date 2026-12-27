<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { toPng } from 'html-to-image'
import {
  ArrowRight,
  Building2,
  Calendar,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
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
  findMergeablePartner,
  getDisplayPeriods,
  getEntryKey,
  getFallbackPeriodTime,
  mergeTwoBlocks,
  splitBlockByOne,
} from '../lib/timetableEdit'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const viewMode = ref('group') // 'group' | 'teacher' | 'room' | 'student'
const displayMode = ref('colorful') // 'colorful' | 'formal'
const layoutMode = ref(typeof window !== 'undefined' && window.innerWidth < 768 ? 'daily' : 'weekly') // 'daily' | 'weekly'
const selectedDay = ref('จันทร์')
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
const gridCaptureRef = ref(null)
const capturingPng = ref(false)
const editNotice = ref({ type: '', text: '' })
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

const SHORT_DAY_LABELS = {
  'จันทร์': { th: 'จ.', en: 'Mon' },
  'อังคาร': { th: 'อ.', en: 'Tue' },
  'พุธ': { th: 'พ.', en: 'Wed' },
  'พฤหัสบดี': { th: 'พฤ.', en: 'Thu' },
  'ศุกร์': { th: 'ศ.', en: 'Fri' },
}

const FULL_DAY_LABELS = {
  'จันทร์': { th: 'วันจันทร์', en: 'Monday' },
  'อังคาร': { th: 'วันอังคาร', en: 'Tuesday' },
  'พุธ': { th: 'วันพุธ', en: 'Wednesday' },
  'พฤหัสบดี': { th: 'วันพฤหัสบดี', en: 'Thursday' },
  'ศุกร์': { th: 'วันศุกร์', en: 'Friday' },
}

function getPeriodTimeRange(startPeriod, length = 1) {
  const getRange = (p) => {
    for (const d of ctx.value.days) {
      const ts = ctx.value.slotMap.get(`${d}|${p}`)
      if (ts?.time) return ts.time
    }
    return getFallbackPeriodTime(p)
  }
  const first = String(getRange(startPeriod) || '').split(/[-–]/)[0]?.trim() || ''
  const lastRaw = String(getRange(startPeriod + length - 1) || '').split(/[-–]/)
  const last = (lastRaw[1] || lastRaw[0] || '').trim()
  return first && last ? `${first} – ${last}` : getRange(startPeriod)
}

const dayEntryCounts = computed(() => {
  const counts = {}
  for (const d of ctx.value.days) counts[d] = 0
  for (const e of visibleEntries.value) {
    if (counts[e.day] !== undefined) counts[e.day] += 1
  }
  return counts
})

const selectedDayTimeline = computed(() => {
  const day = selectedDay.value
  const entries = visibleEntries.value
    .filter((e) => e.day === day)
    .sort((a, b) => a.start_period - b.start_period)

  const morning = []
  const afternoon = []
  for (const entry of entries) {
    const item = {
      kind: 'entry',
      key: entry.key,
      startPeriod: entry.start_period,
      endPeriod: entry.start_period + entry.length - 1,
      timeRange: getPeriodTimeRange(entry.start_period, entry.length),
      entry,
    }
    if (entry.start_period <= 4) morning.push(item)
    else afternoon.push(item)
  }

  // Include blocked institutional activities (e.g. Wednesday P7-P8) cleanly
  const blockedNotes = []
  for (const p of displayPeriods.value) {
    const ts = ctx.value.slotMap.get(`${day}|${p}`)
    if (ts && !ts.isAvailable && ts.note) {
      const prev = blockedNotes[blockedNotes.length - 1]
      if (prev && prev.note === ts.note && prev.endPeriod === p - 1) {
        prev.endPeriod = p
      } else {
        blockedNotes.push({ startPeriod: p, endPeriod: p, note: ts.note })
      }
    }
  }
  for (const b of blockedNotes) {
    const item = {
      kind: 'blocked',
      key: `blocked-${day}-${b.startPeriod}`,
      startPeriod: b.startPeriod,
      endPeriod: b.endPeriod,
      timeRange: getPeriodTimeRange(b.startPeriod, b.endPeriod - b.startPeriod + 1),
      note: b.note,
    }
    if (b.startPeriod <= 4) morning.push(item)
    else afternoon.push(item)
  }

  morning.sort((a, b) => a.startPeriod - b.startPeriod)
  afternoon.sort((a, b) => a.startPeriod - b.startPeriod)
  return { morning, afternoon }
})

const hasActiveSecondaryFilter = computed(
  () => highlightFilter.value.kind !== 'all' || Boolean(entitySearch.value.trim()),
)

const activeCustomConstraints = computed(() =>
  (schedule.activeSchedule?.customConstraintsSnapshot || schedule.customConstraints || []).filter(
    (c) => c.enabled !== false,
  ),
)

// Evaluate every (day, period) when user is moving a block
const moveSlotEvaluations = computed(() => {
  if (!movingEntry.value || !schedule.activeSchedule) return null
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
  return findMergeablePartner(schedule.activeSchedule.entries, detailEntry.value)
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

function stepEntity(delta) {
  if (entityList.value.length === 0) return
  const nextIdx = (currentEntityIndex.value + delta + entityList.value.length) % entityList.value.length
  selectedEntityId.value = entityList.value[nextIdx].id
  movingEntry.value = null
}

function openEntryDetail(entry) {
  if (movingEntry.value) {
    // Clicking the same entry cancels move; clicking another switches detail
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

function beginMoveEntry(entry) {
  closeEntryDetail()
  if (layoutMode.value === 'daily') {
    layoutMode.value = 'weekly'
  }
  movingEntry.value = entry
  editNotice.value = {
    type: 'info',
    text: tr(
      `กำลังย้าย ${entry.section_id} (${entry.subject_id} • ${entry.length} คาบ): คลิกหรือวางลงช่องสีเขียวที่ว่างเพื่อย้าย (กด Esc หรือปุ่มยกเลิกเพื่อออก)`,
      `Moving ${entry.section_id} (${entry.subject_id} • ${entry.length}p): Click or drop on any green valid slot.`,
    ),
  }
}

function cancelMoveEntry() {
  movingEntry.value = null
}

async function handleDropSlot({ day, period }) {
  if (!movingEntry.value || !schedule.activeSchedule) return
  const evalRes = moveSlotEvaluations.value?.get(`${day}|${period}`)
  if (!evalRes?.valid) {
    editNotice.value = {
      type: 'error',
      text: tr(evalRes?.reasonTh || 'ไม่สามารถย้ายลงช่องนี้ได้', evalRes?.reasonEn || 'Cannot move to this slot'),
    }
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
    editNotice.value = {
      type: 'success',
      text: tr(
        `ย้าย ${targetEntry.section_id} ไปวัน${day} คาบ ${period}–${period + targetEntry.length - 1} ห้อง ${evalRes.preferredRoomId} เรียบร้อยแล้ว`,
        `Moved ${targetEntry.section_id} to ${day} P${period}–P${period + targetEntry.length - 1} [${evalRes.preferredRoomId}].`,
      ),
    }
    movingEntry.value = null
  } catch (err) {
    editNotice.value = {
      type: 'error',
      text: err?.message || tr('เซิร์ฟเวอร์ปฏิเสธการย้ายคาบเนื่องจากพบการชน', 'Server rejected move due to conflict.'),
    }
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
    editNotice.value = {
      type: 'success',
      text: tr(`เปลี่ยนห้องของ ${target.section_id} เป็น ${detailRoomChoice.value} แล้ว`, `Changed room for ${target.section_id} to ${detailRoomChoice.value}.`),
    }
    closeEntryDetail()
  } catch (err) {
    editNotice.value = {
      type: 'error',
      text: err?.message || tr('ไม่สามารถเปลี่ยนห้องได้', 'Unable to change room.'),
    }
  }
}

function handleSplitByOne() {
  if (!detailEntry.value || !schedule.activeSchedule) return
  const nextEntries = splitBlockByOne(schedule.activeSchedule.entries, detailEntry.value)
  if (!nextEntries) return
  schedule.applyScheduleEntriesMutation(nextEntries, getEntryKey(detailEntry.value))
  editNotice.value = {
    type: 'success',
    text: tr(`แยก 1 คาบออกจาก ${detailEntry.value.section_id} เรียบร้อยแล้ว สามารถลากย้ายคาบที่แยกออกได้ทันที`, `Split 1 period off ${detailEntry.value.section_id}.`),
  }
  closeEntryDetail()
}

function handleMergeAdjacent() {
  if (!detailEntry.value || !detailMergePartner.value || !schedule.activeSchedule) return
  const nextEntries = mergeTwoBlocks(schedule.activeSchedule.entries, detailEntry.value, detailMergePartner.value)
  schedule.applyScheduleEntriesMutation(nextEntries, getEntryKey(detailEntry.value))
  editNotice.value = {
    type: 'success',
    text: tr(`รวมคาบติดกันของ ${detailEntry.value.section_id} กลับเป็นช่วงเดียวเรียบร้อยแล้ว`, `Merged adjacent blocks for ${detailEntry.value.section_id}.`),
  }
  closeEntryDetail()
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
  capturingPng.value = true
  await nextTick()

  let stage = null
  try {
    const tableEl = gridCaptureRef.value.querySelector('table')
    if (!tableEl) throw new Error('Timetable table not found')

    // Outer off-screen wrapper keeps the DOM hidden; inner captureBox has static 0,0 layout
    // so html-to-image SVG foreignObject renders the full 12-period table cleanly (never offset!)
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
    editNotice.value = {
      type: 'success',
      text: tr('ดาวน์โหลดภาพตารางสอน (PNG) เรียบร้อยแล้ว', 'Downloaded timetable PNG image.'),
    }
  } catch {
    editNotice.value = {
      type: 'error',
      text: tr('ไม่สามารถสร้างไฟล์ภาพ PNG ได้ กรุณาลองใหม่อีกครั้ง', 'Unable to capture PNG image.'),
    }
  } finally {
    if (stage?.parentNode) stage.parentNode.removeChild(stage)
    capturingPng.value = false
  }
}

function handleSaveSchedule(name) {
  schedule.saveScheduleSnapshot(name)
}

async function handleLoadSchedule(item) {
  if (await schedule.loadSavedSchedule(item)) {
    editNotice.value = {
      type: 'success',
      text: tr(`เปิดตารางที่บันทึกไว้ '${item.name}' เรียบร้อยแล้ว`, `Opened saved schedule '${item.name}'.`),
    }
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  schedule.refreshBackendSchedules()
})
</script>

<template>
  <div class="workspace space-y-5">
    <WorkflowHeader
      :title="tr('4. ดูและปรับแก้ตารางสอนแบบโต้ตอบ', '4. Interactive Timetable Viewer & Editor')"
      :description="tr('เลือกมุมมองกลุ่มเรียน ครู ห้องเรียน หรือนักศึกษาข้ามกลุ่ม (H4) สลับโหมดสี/ทางการ ลากย้าย-แยก-รวมคาบ และส่งออกภาพ PNG', 'Switch between Group, Teacher, Room, and Student (H4) views, toggle Colorful/Formal modes, drag/split/merge blocks, and export crisp PNGs.')"
    >
      <button
        v-if="schedule.scheduleUndoStack.length > 0"
        type="button"
        class="btn-ghost"
        @click="schedule.undoScheduleEdit()"
      >
        <Undo2 class="size-4" />
        <span>{{ tr(`ย้อนกลับ (${schedule.scheduleUndoStack.length})`, `Undo (${schedule.scheduleUndoStack.length})`) }}</span>
      </button>
      <button
        v-if="schedule.hasValidResult"
        type="button"
        class="btn-ghost"
        :disabled="capturingPng"
        @click="downloadGridPng"
      >
        <Camera class="size-4" />
        <span>{{ capturingPng ? tr('กำลังบันทึก PNG...', 'Capturing PNG...') : tr('โหลดภาพ PNG', 'Save PNG') }}</span>
      </button>
      <RouterLink v-if="schedule.hasValidResult" to="/export" class="btn">
        <Download class="size-4" />
        <span>{{ tr('ส่งออกเอกสาร', 'Export') }}</span>
        <ArrowRight class="size-4" />
      </RouterLink>
    </WorkflowHeader>

    <!-- Orphan-Result Guarded Empty State -->
    <section v-if="!schedule.hasValidResult" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Cpu class="size-6" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ยังไม่มีผลตารางสอนสำหรับแสดงผล', 'No generated timetable available yet') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณาไปที่หน้าจัดตารางสอนเพื่อสร้างตารางใหม่ หรือเลือกเปิดตารางที่บันทึกไว้จากคลังด้านล่าง', 'Run the schedule generator first, or reopen a previously saved timetable below.') }}
      </p>
      <div class="mt-5 flex justify-center gap-2">
        <RouterLink to="/generate" class="btn">
          <Cpu class="size-4" />
          <span>{{ tr('ไปหน้าจัดตารางสอน', 'Go to Generate') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Compact Primary Timetable Control Bar (Mobile-first, progressive disclosure) -->
      <section class="card space-y-3 p-4">
        <div class="flex flex-wrap items-center gap-2">
          <!-- Mobile Compact View Mode Select -->
          <select
            v-model="viewMode"
            class="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 md:hidden"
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
              class="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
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

          <!-- Daily / Weekly Switch + More Options Toggle -->
          <div class="flex items-center gap-1.5">
            <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                class="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 transition-colors"
                :class="layoutMode === 'daily' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:text-slate-900'"
                @click="layoutMode = 'daily'"
              >
                <Calendar class="size-3.5" aria-hidden="true" />
                <span>{{ tr('รายวัน', 'Daily') }}</span>
              </button>
              <button
                type="button"
                class="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 transition-colors"
                :class="layoutMode === 'weekly' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:text-slate-900'"
                @click="layoutMode = 'weekly'"
              >
                <CalendarDays class="size-3.5" aria-hidden="true" />
                <span>{{ tr('รายสัปดาห์', 'Weekly') }}</span>
              </button>
            </div>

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

        <!-- Collapsible Secondary Options (Search, Color/Formal Mode, Highlight Filters, Student H4 toggle) -->
        <div v-if="showMoreOptions" class="space-y-3 border-t border-slate-200 pt-3">
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="relative min-w-[200px] max-w-xs flex-1">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                v-model="entitySearch"
                type="search"
                :placeholder="tr('ค้นหารหัสหรือชื่อ...', 'Filter by ID or name...')"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900"
              />
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <label
                v-if="viewMode === 'student'"
                class="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-primary-900"
              >
                <input v-model="onlyExtraStudents" type="checkbox" />
                <span>{{ tr(`เฉพาะ นศ. ลงข้ามกลุ่ม (${extraStudentCount})`, `Cross-group only (${extraStudentCount})`) }}</span>
              </label>

              <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors"
                  :class="displayMode === 'colorful' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:text-slate-900'"
                  @click="displayMode = 'colorful'"
                >
                  <Palette class="size-3.5" aria-hidden="true" />
                  <span>{{ tr('โหมดสี', 'Colorful') }}</span>
                </button>
                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors"
                  :class="displayMode === 'formal' ? 'bg-primary-700 text-white' : 'text-slate-600 hover:text-slate-900'"
                  @click="displayMode = 'formal'"
                >
                  <Printer class="size-3.5" aria-hidden="true" />
                  <span>{{ tr('ขาวดำทางการ', 'Formal') }}</span>
                </button>
              </div>
            </div>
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

      <!-- Floating Move Mode Banner (fixed bottom so starting a drag never shifts the timetable!) -->
      <div
        v-if="movingEntry"
        role="status"
        aria-live="polite"
        class="fixed bottom-5 left-1/2 z-40 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-600 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-primary-900 shadow-xl"
      >
        <div class="flex items-center gap-2">
          <Move class="size-4 shrink-0 text-primary-700" />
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

      <div
        v-if="editNotice.text && !movingEntry"
        :role="editNotice.type === 'error' ? 'alert' : 'status'"
        aria-live="polite"
        class="rounded-2xl border px-4 py-3 text-xs font-medium"
        :class="
          editNotice.type === 'error'
            ? 'border-red-200 bg-red-50 text-red-800'
            : editNotice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-sky-200 bg-sky-50 text-sky-900'
        "
      >
        {{ editNotice.text }}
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
              <CheckCircle2 class="size-3.5" />
              <span>{{ tr(`Hard ชน ${schedule.activeSchedule.audit?.totalHardViolations ?? 0} ข้อ`, `${schedule.activeSchedule.audit?.totalHardViolations ?? 0} Hard Conflicts`) }}</span>
            </span>
            <span class="text-slate-500">
              {{ tr('คลิกคาบเพื่อดูรายละเอียด/แยก/รวม หรือลากเพื่อย้ายคาบ', 'Click any block for details/split/merge, or drag to move') }}
            </span>
          </div>
        </div>

        <!-- Dedicated Daily Timetable View (Default on Mobile; switchable anytime) -->
        <div v-if="layoutMode === 'daily'" class="space-y-4">
          <!-- 5-Day Selector Pills -->
          <div class="grid grid-cols-5 gap-1.5" role="tablist" :aria-label="tr('เลือกวันในสัปดาห์', 'Select day of week')">
            <button
              v-for="d in ctx.days"
              :key="d"
              type="button"
              role="tab"
              :aria-selected="selectedDay === d"
              class="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl border px-1.5 py-1.5 text-xs font-bold transition-colors"
              :class="
                selectedDay === d
                  ? 'border-primary-700 bg-primary-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              "
              @click="selectedDay = d"
            >
              <span>{{ tr(SHORT_DAY_LABELS[d]?.th || d, SHORT_DAY_LABELS[d]?.en || d) }}</span>
              <span
                class="text-[10px] font-medium tabular-nums"
                :class="selectedDay === d ? 'text-emerald-100' : 'text-slate-500'"
              >
                {{ dayEntryCounts[d] || 0 }}
              </span>
            </button>
          </div>

          <h3 class="text-sm font-bold text-slate-900">
            {{ tr(FULL_DAY_LABELS[selectedDay]?.th || selectedDay, FULL_DAY_LABELS[selectedDay]?.en || selectedDay) }}
          </h3>

          <div
            v-if="selectedDayTimeline.morning.length === 0 && selectedDayTimeline.afternoon.length === 0"
            class="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500"
          >
            {{ tr('ไม่มีคาบเรียนในวันนี้', 'No classes scheduled on this day.') }}
          </div>

          <div v-else class="space-y-2.5">
            <!-- Morning Sessions (P1–P4) -->
            <template v-for="item in selectedDayTimeline.morning" :key="item.key">
              <button
                v-if="item.kind === 'entry'"
                type="button"
                class="flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-primary-600 hover:bg-emerald-50"
                @click="openEntryDetail(item.entry)"
              >
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span class="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-primary-800">
                    <Clock class="size-3.5" aria-hidden="true" />
                    <span>{{ item.timeRange }}</span>
                  </span>
                  <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
                    {{
                      item.startPeriod === item.endPeriod
                        ? tr(`คาบ ${item.startPeriod}`, `P${item.startPeriod}`)
                        : tr(`คาบ ${item.startPeriod}–${item.endPeriod}`, `P${item.startPeriod}–P${item.endPeriod}`)
                    }}
                  </span>
                </div>
                <p class="text-sm font-bold text-slate-900">
                  {{ item.entry.subject_id }} {{ item.entry.subject_name }}
                </p>
                <p class="text-xs text-slate-600">
                  <template v-if="viewMode === 'teacher'">
                    {{ item.entry.group_label }} · {{ tr('ห้อง', 'Room') }} {{ item.entry.room_id }}
                  </template>
                  <template v-else-if="viewMode === 'room'">
                    {{ item.entry.teacher_name }} · {{ item.entry.group_label }}
                  </template>
                  <template v-else>
                    {{ item.entry.teacher_name }} · {{ tr('ห้อง', 'Room') }} {{ item.entry.room_id }}
                  </template>
                </p>
              </button>

              <div
                v-else
                class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600"
              >
                <span class="font-mono font-semibold tabular-nums">{{ item.timeRange }}</span>
                <span class="font-medium">{{ item.note }}</span>
              </div>
            </template>

            <!-- Lunch Break Divider -->
            <div class="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900">
              <span class="font-mono tabular-nums">12:00 – 13:00</span>
              <span>{{ tr('พักกลางวัน', 'Lunch break') }}</span>
            </div>

            <!-- Afternoon / Evening Sessions (P5–P12) -->
            <template v-for="item in selectedDayTimeline.afternoon" :key="item.key">
              <button
                v-if="item.kind === 'entry'"
                type="button"
                class="flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-primary-600 hover:bg-emerald-50"
                @click="openEntryDetail(item.entry)"
              >
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span class="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-primary-800">
                    <Clock class="size-3.5" aria-hidden="true" />
                    <span>{{ item.timeRange }}</span>
                  </span>
                  <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
                    {{
                      item.startPeriod === item.endPeriod
                        ? tr(`คาบ ${item.startPeriod}`, `P${item.startPeriod}`)
                        : tr(`คาบ ${item.startPeriod}–${item.endPeriod}`, `P${item.startPeriod}–P${item.endPeriod}`)
                    }}
                  </span>
                </div>
                <p class="text-sm font-bold text-slate-900">
                  {{ item.entry.subject_id }} {{ item.entry.subject_name }}
                </p>
                <p class="text-xs text-slate-600">
                  <template v-if="viewMode === 'teacher'">
                    {{ item.entry.group_label }} · {{ tr('ห้อง', 'Room') }} {{ item.entry.room_id }}
                  </template>
                  <template v-else-if="viewMode === 'room'">
                    {{ item.entry.teacher_name }} · {{ item.entry.group_label }}
                  </template>
                  <template v-else>
                    {{ item.entry.teacher_name }} · {{ tr('ห้อง', 'Room') }} {{ item.entry.room_id }}
                  </template>
                </p>
              </button>

              <div
                v-else
                class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600"
              >
                <span class="font-mono font-semibold tabular-nums">{{ item.timeRange }}</span>
                <span class="font-medium">{{ item.note }}</span>
              </div>
            </template>
          </div>
        </div>

        <!-- Weekly Grid (Always mounted via v-show so PNG capture works from either view!) -->
        <div v-show="layoutMode === 'weekly'" ref="gridCaptureRef">
          <TimetableGrid
            :days="ctx.days"
            :periods="displayPeriods"
            :slot-map="ctx.slotMap"
            :entries="visibleEntries"
            :view-mode="viewMode"
            :display-mode="displayMode"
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

    <!-- Lesson Detail, Move, Split, Merge & Room Change Dialog -->
    <dialog
      ref="detailDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @cancel.prevent="closeEntryDetail"
      @click="(e) => e.target === detailDialogRef && closeEntryDetail()"
    >
      <div v-if="detailEntry" class="p-6 space-y-4">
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
            <X class="size-4" />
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
            <dt class="text-amber-800 font-semibold">{{ tr('นักศึกษาลงทะเบียนข้ามกลุ่ม (H4)', 'Cross-Group Students (H4)') }}</dt>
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
              class="min-h-9 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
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
            <Move class="size-3.5" />
            <span>{{ tr('ย้ายวัน/คาบ', 'Move Slot') }}</span>
          </button>
          <button
            v-if="detailEntry.length > 1"
            type="button"
            class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs"
            @click="handleSplitByOne"
          >
            <Scissors class="size-3.5" />
            <span>{{ tr('แยก 1 คาบ', 'Split 1 Period') }}</span>
          </button>
          <button
            v-if="detailMergePartner"
            type="button"
            class="btn-ghost min-h-9 border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs text-primary-900"
            @click="handleMergeAdjacent"
          >
            <Combine class="size-3.5" />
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
