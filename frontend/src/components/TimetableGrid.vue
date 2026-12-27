<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { tr } from '../lib/preferences'
import { getDisplayPeriods, getFallbackPeriodTime } from '../lib/timetableEdit'

const props = defineProps({
  days: {
    type: Array,
    default: () => ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'],
  },
  periods: {
    type: Array,
    default: () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  },
  slotMap: {
    type: Object, // Map<`${day}|${period}`, timeslot>
    required: true,
  },
  entries: {
    type: Array,
    default: () => [],
  },
  viewMode: {
    type: String,
    default: 'group', // 'group' | 'teacher' | 'room' | 'student'
  },
  displayMode: {
    type: String,
    default: 'colorful', // 'colorful' | 'formal'
  },
  interactive: {
    type: Boolean,
    default: true,
  },
  movingEntry: {
    type: Object,
    default: null,
  },
  moveSlotEvaluations: {
    type: Object, // Map<`${day}|${period}`, { valid, shortTh, shortEn, reasonTh, reasonEn }>
    default: null,
  },
  highlightFilter: {
    type: Object, // { kind: 'all' | 'multi_group' | 'multi_meeting' | 'extra' | 'moved' | 'custom', customConstraint?: object }
    default: () => ({ kind: 'all' }),
  },
  movedKeys: {
    type: Array,
    default: () => [],
  },
  capturingPng: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['select-entry', 'start-move', 'drop-slot', 'cancel-move'])

// Pointer-based press-hold & drag state (reliable across mouse, trackpad, touch & zero HTML5 drag cancellation)
const isPointerDragging = ref(false)
const pointerGhost = ref(null) // { x, y, entry }
const hoveredDropSlot = ref(null) // { day, period }

let pendingPointer = null // { pointerId, startX, startY, entry, holdTimer }
let suppressNextClick = false

const effectivePeriods = computed(() => getDisplayPeriods(props.periods))
const morningPeriods = computed(() => effectivePeriods.value.filter((p) => p <= 4))
const afternoonPeriods = computed(() => effectivePeriods.value.filter((p) => p >= 5))

function getPeriodTime(period) {
  for (const d of props.days) {
    const ts = props.slotMap.get(`${d}|${period}`)
    if (ts?.time) return ts.time
  }
  return getFallbackPeriodTime(period)
}

function isSlotInHoveredPreview(day, period) {
  if (!props.movingEntry || !hoveredDropSlot.value) return false
  if (hoveredDropSlot.value.day !== day) return false
  const evalInfo = props.moveSlotEvaluations?.get(`${day}|${hoveredDropSlot.value.period}`)
  if (!evalInfo?.valid) return false
  const start = hoveredDropSlot.value.period
  const len = Number(props.movingEntry.length) || 1
  return period >= start && period <= start + len - 1
}

/**
 * Build cell sequences for a given day and half-day period slice (1..4 or 5..12).
 * When movingEntry is active (via press-hold drag OR click-move), split the moving
 * entry's own cells into individual drop-target cells so the user can shift a block
 * even by +1/-1 period seamlessly.
 */
function buildHalfDayCells(day, periodSlice) {
  const dayEntries = props.entries
    .filter((e) => e.day === day)
    .sort((a, b) => a.start_period - b.start_period)

  const movingKey = props.movingEntry
    ? `${props.movingEntry.section_id}#${props.movingEntry.meeting_no}`
    : ''

  const cells = []
  let idx = 0
  while (idx < periodSlice.length) {
    const p = periodSlice[idx]
    const starting = dayEntries.filter((e) => e.start_period === p)
    const covering = dayEntries.filter((e) => e.start_period < p && e.end_period >= p)

    if (starting.length > 0) {
      const candidates = props.movingEntry
        ? starting.filter((e) => e.key !== movingKey)
        : starting

      if (candidates.length > 0) {
        const primary = candidates[0]
        const maxSpan = periodSlice.length - idx
        const span = Math.min(primary.length, maxSpan)
        cells.push({
          type: 'entry',
          day,
          period: p,
          span,
          entry: primary,
          overlapCount: candidates.length,
          evalInfo: props.moveSlotEvaluations?.get(`${day}|${p}`) || null,
        })
        idx += span
        continue
      }
    }

    if (covering.length > 0) {
      const activeCover = props.movingEntry
        ? covering.filter((e) => e.key !== movingKey)
        : covering
      if (activeCover.length > 0) {
        idx += 1
        continue
      }
    }

    const ts = props.slotMap.get(`${day}|${p}`)
    cells.push({
      type: ts && !ts.isAvailable ? 'blocked' : 'empty',
      day,
      period: p,
      span: 1,
      note: ts?.note || '',
      evalInfo: props.moveSlotEvaluations?.get(`${day}|${p}`) || null,
    })
    idx += 1
  }
  return cells
}

function isEntryHighlighted(entry) {
  const f = props.highlightFilter
  if (!f || f.kind === 'all') return true
  if (f.kind === 'multi_group') return entry.isMultiGroup
  if (f.kind === 'multi_meeting') return entry.isMultiMeeting
  if (f.kind === 'extra') return entry.hasExtraStudents || entry.isExtraEnrollment
  if (f.kind === 'moved') return props.movedKeys.includes(entry.key)
  if (f.kind === 'custom' && f.customConstraint) {
    const c = f.customConstraint
    if (c.type === 'pin_section') {
      return entry.section_id === c.section_id && Number(entry.meeting_no) === Number(c.meeting_no || 1)
    }
    if (c.type === 'block_teacher') return entry.teacher_id === c.teacher_id
    if (c.type === 'block_group') return entry.group_ids.includes(c.group_id)
  }
  return true
}

function isCustomBlockedSlot(day, period) {
  const f = props.highlightFilter
  if (f?.kind !== 'custom' || !f.customConstraint) return false
  const c = f.customConstraint
  return (c.type === 'block_teacher' || c.type === 'block_group') && c.day === day && Number(c.period) === period
}

function entryLine3(entry) {
  if (props.viewMode === 'teacher') {
    return `${entry.group_ids.join(', ')} [${entry.room_id}]`
  }
  if (props.viewMode === 'room') {
    return `${entry.teacher_name} • ${entry.group_ids.join(', ')}`
  }
  return `${entry.teacher_name} [${entry.room_id}]`
}

function resolveSlotUnderPoint(clientX, clientY) {
  if (typeof document === 'undefined') return null
  const el = document.elementFromPoint(clientX, clientY)
  const cell = el?.closest?.('[data-slot-day][data-slot-period]')
  if (!cell) return null
  const day = cell.getAttribute('data-slot-day')
  const period = Number(cell.getAttribute('data-slot-period'))
  if (!day || !Number.isFinite(period)) return null
  return { day, period }
}

function activatePointerDrag(entry, clientX, clientY) {
  if (isPointerDragging.value) return
  isPointerDragging.value = true
  suppressNextClick = true
  pointerGhost.value = { x: clientX, y: clientY, entry }
  emit('start-move', entry)
  hoveredDropSlot.value = resolveSlotUnderPoint(clientX, clientY)
}

function cleanupPointerListeners() {
  if (pendingPointer?.holdTimer) {
    clearTimeout(pendingPointer.holdTimer)
  }
  pendingPointer = null
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerCancel)
}

function onEntryPointerDown(event, entry) {
  if (!props.interactive || props.capturingPng) return
  if (event.button !== 0) return // Primary mouse button / touch only

  cleanupPointerListeners()
  const startX = event.clientX
  const startY = event.clientY

  // Press-and-hold (200ms) OR dragging > 6px activates drag immediately
  const holdTimer = window.setTimeout(() => {
    if (pendingPointer) {
      activatePointerDrag(entry, pendingPointer.lastX, pendingPointer.lastY)
    }
  }, 200)

  pendingPointer = {
    pointerId: event.pointerId,
    startX,
    startY,
    lastX: startX,
    lastY: startY,
    entry,
    holdTimer,
  }

  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerCancel)
}

function onWindowPointerMove(event) {
  if (!pendingPointer) return
  pendingPointer.lastX = event.clientX
  pendingPointer.lastY = event.clientY

  if (!isPointerDragging.value) {
    const dx = event.clientX - pendingPointer.startX
    const dy = event.clientY - pendingPointer.startY
    if (Math.hypot(dx, dy) >= 6) {
      if (pendingPointer.holdTimer) {
        clearTimeout(pendingPointer.holdTimer)
        pendingPointer.holdTimer = null
      }
      activatePointerDrag(pendingPointer.entry, event.clientX, event.clientY)
    }
    return
  }

  // Update floating ghost & hovered green target slot
  if (pointerGhost.value) {
    pointerGhost.value = {
      ...pointerGhost.value,
      x: event.clientX,
      y: event.clientY,
    }
  }
  hoveredDropSlot.value = resolveSlotUnderPoint(event.clientX, event.clientY)
}

function onWindowPointerUp(event) {
  const wasDragging = isPointerDragging.value
  const hit = wasDragging ? resolveSlotUnderPoint(event.clientX, event.clientY) : null

  cleanupPointerListeners()
  isPointerDragging.value = false
  pointerGhost.value = null
  hoveredDropSlot.value = null

  if (!wasDragging) return

  // Clear click suppression right after the browser finishes the click microtask
  window.setTimeout(() => {
    suppressNextClick = false
  }, 60)

  if (hit && props.moveSlotEvaluations?.get(`${hit.day}|${hit.period}`)?.valid) {
    emit('drop-slot', hit)
  } else {
    emit('cancel-move')
  }
}

function onWindowPointerCancel() {
  const wasDragging = isPointerDragging.value
  cleanupPointerListeners()
  isPointerDragging.value = false
  pointerGhost.value = null
  hoveredDropSlot.value = null
  suppressNextClick = false
  if (wasDragging) {
    emit('cancel-move')
  }
}

function onEntryClick(entry) {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  emit('select-entry', entry)
}

function onClickSlot(day, period) {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if (!props.interactive || !props.movingEntry) return
  hoveredDropSlot.value = null
  emit('drop-slot', { day, period })
}

onBeforeUnmount(() => {
  cleanupPointerListeners()
})
</script>

<template>
  <div
    class="overflow-x-auto"
    :class="{
      'timetable-formal paper-surface': displayMode === 'formal',
      'select-none': isPointerDragging,
    }"
  >
    <table
      class="font-table w-full min-w-[1120px] table-fixed border-collapse text-center text-xs"
      :class="displayMode === 'formal' || capturingPng ? 'border border-black text-black' : 'border border-slate-300'"
    >
      <thead>
        <tr :class="displayMode === 'formal' || capturingPng ? 'bg-slate-100 text-black' : 'bg-slate-50 text-slate-800'">
          <th
            class="w-[82px] border px-2 py-2 font-bold"
            :class="[
              displayMode === 'formal' || capturingPng ? 'border-black bg-slate-100' : 'border-slate-300 bg-slate-50',
              !capturingPng ? 'sticky left-0 z-10' : '',
            ]"
          >
            <div>{{ tr('วัน / คาบ', 'Day / P') }}</div>
            <div class="text-[10px] font-normal opacity-75">{{ tr('เวลา', 'Time') }}</div>
          </th>

          <!-- Morning Periods 1..4 -->
          <th
            v-for="p in morningPeriods"
            :key="`h-${p}`"
            class="border px-1 py-1.5 font-bold"
            :class="displayMode === 'formal' || capturingPng ? 'border-black' : 'border-slate-300'"
          >
            <div>{{ tr(`คาบ ${p}`, `P${p}`) }}</div>
            <div class="text-[10px] font-normal tabular-nums opacity-75">{{ getPeriodTime(p) }}</div>
          </th>

          <!-- Lunch Break Column (12:00-13:00 between P4 and P5) -->
          <th
            class="w-[34px] border px-0.5 py-1.5 text-[10px] font-bold"
            :class="displayMode === 'formal' || capturingPng ? 'border-black bg-slate-200 text-black' : 'border-slate-300 bg-amber-50 text-amber-900'"
          >
            <div>{{ tr('พัก', 'L') }}</div>
            <div class="text-[9px] font-normal">12-13</div>
          </th>

          <!-- Afternoon / Evening Periods 5..12 -->
          <th
            v-for="p in afternoonPeriods"
            :key="`h-${p}`"
            class="border px-1 py-1.5 font-bold"
            :class="displayMode === 'formal' || capturingPng ? 'border-black' : 'border-slate-300'"
          >
            <div>{{ tr(`คาบ ${p}`, `P${p}`) }}</div>
            <div class="text-[10px] font-normal tabular-nums opacity-75">{{ getPeriodTime(p) }}</div>
          </th>
        </tr>
      </thead>

      <tbody>
        <tr v-for="(day, dIdx) in days" :key="day">
          <!-- Day Header (Sticky on horizontal scroll when interactive) -->
          <th
            scope="row"
            class="border px-2 py-3 text-center font-bold"
            :class="[
              displayMode === 'formal' || capturingPng ? 'border-black bg-white text-black' : 'border-slate-300 bg-slate-50 text-primary-900',
              !capturingPng ? 'sticky left-0 z-10' : '',
            ]"
          >
            {{ day }}
          </th>

          <!-- Morning Cells (1..4) -->
          <template v-for="(cell, cIdx) in buildHalfDayCells(day, morningPeriods)" :key="`m-${day}-${cIdx}`">
            <td
              v-if="cell.type === 'entry'"
              :colspan="cell.span"
              class="h-[74px] border p-1 align-middle transition-opacity"
              :class="[
                displayMode === 'formal' || capturingPng ? 'border-black bg-white text-black' : 'border-slate-300',
                interactive && !capturingPng ? 'cursor-grab select-none active:cursor-grabbing' : '',
                highlightFilter.kind !== 'all' && !isEntryHighlighted(cell.entry) ? 'opacity-25' : 'opacity-100',
              ]"
              :data-entry-key="cell.entry.key"
              @pointerdown="onEntryPointerDown($event, cell.entry)"
              @click="onEntryClick(cell.entry)"
            >
              <div
                class="flex h-full min-h-[62px] flex-col items-center justify-center px-1.5 py-1 leading-snug"
                :style="
                  displayMode === 'colorful' && !capturingPng
                    ? {
                        backgroundColor: cell.entry.palette.backgroundColor,
                        color: cell.entry.palette.color,
                        border: `2px solid ${cell.entry.palette.borderColor}`,
                      }
                    : displayMode === 'colorful' && capturingPng
                      ? {
                          backgroundColor: cell.entry.palette.backgroundColor,
                          color: cell.entry.palette.color,
                          border: `1.5px solid ${cell.entry.palette.borderColor}`,
                        }
                      : {}
                "
                :class="[
                  highlightFilter.kind !== 'all' && isEntryHighlighted(cell.entry) && !capturingPng ? 'ring-2 ring-primary-700 ring-offset-1' : '',
                ]"
              >
                <div class="w-full truncate font-bold">{{ cell.entry.subject_id }}</div>
                <div v-if="displayMode === 'colorful'" class="w-full truncate text-[11px] font-semibold">
                  {{ cell.entry.subject_name }}
                </div>
                <div class="w-full truncate text-[10px]">
                  {{ entryLine3(cell.entry) }}
                </div>
                <div
                  v-if="!capturingPng && (cell.entry.isExtraEnrollment || movedKeys.includes(cell.entry.key))"
                  class="mt-0.5 flex flex-wrap justify-center gap-1 text-[9px] font-bold"
                >
                  <span v-if="cell.entry.isExtraEnrollment" class="bg-amber-200 px-1 text-amber-950">
                    {{ tr('ข้ามกลุ่ม H4', 'Extra H4') }}
                  </span>
                  <span v-if="movedKeys.includes(cell.entry.key)" class="bg-emerald-700 px-1 text-white">
                    {{ tr('ปรับแล้ว', 'Moved') }}
                  </span>
                </div>
              </div>
            </td>

            <td
              v-else-if="cell.type === 'blocked'"
              class="h-[74px] border p-1 align-middle text-[10px] font-semibold"
              :class="[
                !capturingPng && movingEntry && cell.evalInfo && !cell.evalInfo.valid
                  ? 'tt-drop-invalid border-red-300 bg-red-50 text-red-700'
                  : displayMode === 'formal' || capturingPng
                    ? 'border-black bg-slate-100 text-black'
                    : 'border-slate-300 bg-slate-100 text-slate-600',
              ]"
            >
              <div>{{ cell.note || tr('งดสอน', 'Blocked') }}</div>
            </td>

            <td
              v-else
              :data-slot-day="day"
              :data-slot-period="cell.period"
              :data-slot-valid="movingEntry && cell.evalInfo?.valid ? 'true' : 'false'"
              class="h-[74px] border p-1 align-middle transition-colors"
              :class="[
                !capturingPng && movingEntry && isSlotInHoveredPreview(day, cell.period)
                  ? 'tt-drop-hover cursor-pointer border-2 border-emerald-700 bg-emerald-300 text-emerald-950 ring-2 ring-emerald-500 ring-inset'
                  : !capturingPng && movingEntry && cell.evalInfo?.valid
                    ? 'tt-drop-valid cursor-pointer border-2 border-emerald-500 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                    : !capturingPng && movingEntry && cell.evalInfo && !cell.evalInfo.valid
                      ? 'tt-drop-invalid border-red-300 bg-red-50 text-red-700'
                      : displayMode === 'formal' || capturingPng
                        ? 'border-black bg-white'
                        : isCustomBlockedSlot(day, cell.period)
                          ? 'border-red-400 bg-red-50 text-red-700'
                          : 'border-slate-300 bg-white',
              ]"
              :title="movingEntry && cell.evalInfo && !cell.evalInfo.valid ? tr(cell.evalInfo.reasonTh, cell.evalInfo.reasonEn) : ''"
              @click="onClickSlot(day, cell.period)"
            >
              <template v-if="movingEntry && cell.evalInfo">
                <span v-if="cell.evalInfo.valid" class="text-[11px] font-bold">
                  {{ isSlotInHoveredPreview(day, cell.period) ? tr('ปล่อยเพื่อวาง', 'Release') : tr('วางได้', 'Drop here') }}
                </span>
                <span v-else class="block text-[10px] font-semibold leading-tight">
                  {{ tr(cell.evalInfo.shortTh, cell.evalInfo.shortEn) }}
                </span>
              </template>
              <template v-else-if="isCustomBlockedSlot(day, cell.period) && !capturingPng">
                <span class="text-[10px] font-bold">{{ tr('ล็อก (Custom)', 'Locked') }}</span>
              </template>
            </td>
          </template>

          <!-- Lunch Column Merged Vertically on Row 0 -->
          <td
            v-if="dIdx === 0"
            :rowspan="days.length"
            class="border px-1 py-2 text-center text-[11px] font-bold"
            :class="displayMode === 'formal' || capturingPng ? 'border-black bg-slate-100 text-black' : 'border-slate-300 bg-amber-50 text-amber-900'"
          >
            <div class="mx-auto leading-relaxed [writing-mode:vertical-rl]">
              {{ tr('พักกลางวัน 12:00–13:00', 'LUNCH 12:00–13:00') }}
            </div>
          </td>

          <!-- Afternoon / Evening Cells (5..12) -->
          <template v-for="(cell, cIdx) in buildHalfDayCells(day, afternoonPeriods)" :key="`a-${day}-${cIdx}`">
            <td
              v-if="cell.type === 'entry'"
              :colspan="cell.span"
              class="h-[74px] border p-1 align-middle transition-opacity"
              :class="[
                displayMode === 'formal' || capturingPng ? 'border-black bg-white text-black' : 'border-slate-300',
                interactive && !capturingPng ? 'cursor-grab select-none active:cursor-grabbing' : '',
                highlightFilter.kind !== 'all' && !isEntryHighlighted(cell.entry) ? 'opacity-25' : 'opacity-100',
              ]"
              :data-entry-key="cell.entry.key"
              @pointerdown="onEntryPointerDown($event, cell.entry)"
              @click="onEntryClick(cell.entry)"
            >
              <div
                class="flex h-full min-h-[62px] flex-col items-center justify-center px-1.5 py-1 leading-snug"
                :style="
                  displayMode === 'colorful' && !capturingPng
                    ? {
                        backgroundColor: cell.entry.palette.backgroundColor,
                        color: cell.entry.palette.color,
                        border: `2px solid ${cell.entry.palette.borderColor}`,
                      }
                    : displayMode === 'colorful' && capturingPng
                      ? {
                          backgroundColor: cell.entry.palette.backgroundColor,
                          color: cell.entry.palette.color,
                          border: `1.5px solid ${cell.entry.palette.borderColor}`,
                        }
                      : {}
                "
                :class="[
                  highlightFilter.kind !== 'all' && isEntryHighlighted(cell.entry) && !capturingPng ? 'ring-2 ring-primary-700 ring-offset-1' : '',
                ]"
              >
                <div class="w-full truncate font-bold">{{ cell.entry.subject_id }}</div>
                <div v-if="displayMode === 'colorful'" class="w-full truncate text-[11px] font-semibold">
                  {{ cell.entry.subject_name }}
                </div>
                <div class="w-full truncate text-[10px]">
                  {{ entryLine3(cell.entry) }}
                </div>
                <div
                  v-if="!capturingPng && (cell.entry.isExtraEnrollment || movedKeys.includes(cell.entry.key))"
                  class="mt-0.5 flex flex-wrap justify-center gap-1 text-[9px] font-bold"
                >
                  <span v-if="cell.entry.isExtraEnrollment" class="bg-amber-200 px-1 text-amber-950">
                    {{ tr('ข้ามกลุ่ม H4', 'Extra H4') }}
                  </span>
                  <span v-if="movedKeys.includes(cell.entry.key)" class="bg-emerald-700 px-1 text-white">
                    {{ tr('ปรับแล้ว', 'Moved') }}
                  </span>
                </div>
              </div>
            </td>

            <td
              v-else-if="cell.type === 'blocked'"
              class="h-[74px] border p-1 align-middle text-[10px] font-semibold"
              :class="[
                !capturingPng && movingEntry && cell.evalInfo && !cell.evalInfo.valid
                  ? 'tt-drop-invalid border-red-300 bg-red-50 text-red-700'
                  : displayMode === 'formal' || capturingPng
                    ? 'border-black bg-slate-100 text-black'
                    : 'border-slate-300 bg-slate-100 text-slate-600',
              ]"
            >
              <div>{{ cell.note || tr('งดสอน', 'Blocked') }}</div>
            </td>

            <td
              v-else
              :data-slot-day="day"
              :data-slot-period="cell.period"
              :data-slot-valid="movingEntry && cell.evalInfo?.valid ? 'true' : 'false'"
              class="h-[74px] border p-1 align-middle transition-colors"
              :class="[
                !capturingPng && movingEntry && isSlotInHoveredPreview(day, cell.period)
                  ? 'tt-drop-hover cursor-pointer border-2 border-emerald-700 bg-emerald-300 text-emerald-950 ring-2 ring-emerald-500 ring-inset'
                  : !capturingPng && movingEntry && cell.evalInfo?.valid
                    ? 'tt-drop-valid cursor-pointer border-2 border-emerald-500 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                    : !capturingPng && movingEntry && cell.evalInfo && !cell.evalInfo.valid
                      ? 'tt-drop-invalid border-red-300 bg-red-50 text-red-700'
                      : displayMode === 'formal' || capturingPng
                        ? 'border-black bg-white'
                        : isCustomBlockedSlot(day, cell.period)
                          ? 'border-red-400 bg-red-50 text-red-700'
                          : 'border-slate-300 bg-white',
              ]"
              :title="movingEntry && cell.evalInfo && !cell.evalInfo.valid ? tr(cell.evalInfo.reasonTh, cell.evalInfo.reasonEn) : ''"
              @click="onClickSlot(day, cell.period)"
            >
              <template v-if="movingEntry && cell.evalInfo">
                <span v-if="cell.evalInfo.valid" class="text-[11px] font-bold">
                  {{ isSlotInHoveredPreview(day, cell.period) ? tr('ปล่อยเพื่อวาง', 'Release') : tr('วางได้', 'Drop here') }}
                </span>
                <span v-else class="block text-[10px] font-semibold leading-tight">
                  {{ tr(cell.evalInfo.shortTh, cell.evalInfo.shortEn) }}
                </span>
              </template>
              <template v-else-if="isCustomBlockedSlot(day, cell.period) && !capturingPng">
                <span class="text-[10px] font-bold">{{ tr('ล็อก (Custom)', 'Locked') }}</span>
              </template>
            </td>
          </template>
        </tr>
      </tbody>
    </table>

    <!-- Floating Drag Ghost Card (follows cursor without shifting table layout) -->
    <div
      v-if="isPointerDragging && pointerGhost"
      class="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 rounded-xl border-2 border-emerald-700 bg-white px-3 py-2 text-center shadow-xl"
      :style="{
        left: `${pointerGhost.x}px`,
        top: `${pointerGhost.y}px`,
        backgroundColor: pointerGhost.entry.palette?.backgroundColor || '#ecfdf5',
        color: pointerGhost.entry.palette?.color || '#064e3b',
      }"
    >
      <div class="text-xs font-bold leading-tight">{{ pointerGhost.entry.subject_id }}</div>
      <div class="max-w-[160px] truncate text-[11px] font-semibold">{{ pointerGhost.entry.subject_name }}</div>
      <div class="text-[10px] font-semibold opacity-80">
        {{ tr(`${pointerGhost.entry.length} คาบ • ปล่อยบนช่องสีเขียว`, `${pointerGhost.entry.length}p • Drop on green`) }}
      </div>
    </div>
  </div>
</template>

<style>
.timetable-formal .tt-drop-valid {
  background-color: #d1fae5 !important;
  border-color: #10b981 !important;
  color: #064e3b !important;
}

.timetable-formal .tt-drop-hover {
  background-color: #6ee7b7 !important;
  border-color: #047857 !important;
  color: #022c22 !important;
}

.timetable-formal .tt-drop-invalid {
  background-color: #fef2f2 !important;
  border-color: #fca5a5 !important;
  color: #b91c1c !important;
}

:root[data-theme="dark"] .tt-drop-valid {
  background-color: rgba(16, 185, 129, 0.24) !important;
  border-color: #34d399 !important;
  color: #d1fae5 !important;
}

:root[data-theme="dark"] .tt-drop-hover {
  background-color: rgba(16, 185, 129, 0.45) !important;
  border-color: #6ee7b7 !important;
  color: #ecfdf5 !important;
}

:root[data-theme="dark"] .tt-drop-invalid {
  background-color: rgba(239, 68, 68, 0.16) !important;
  border-color: rgba(248, 113, 113, 0.45) !important;
  color: #fca5a5 !important;
}

:root[data-theme="dark"] .timetable-formal td.tt-drop-valid {
  background-color: #d1fae5 !important;
  border-color: #10b981 !important;
  color: #064e3b !important;
}

:root[data-theme="dark"] .timetable-formal td.tt-drop-hover {
  background-color: #6ee7b7 !important;
  border-color: #047857 !important;
  color: #022c22 !important;
}

:root[data-theme="dark"] .timetable-formal td.tt-drop-invalid {
  background-color: #fef2f2 !important;
  border-color: #fca5a5 !important;
  color: #b91c1c !important;
}
</style>
