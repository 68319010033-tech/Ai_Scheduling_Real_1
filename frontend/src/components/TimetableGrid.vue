<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Combine, Scissors } from 'lucide-vue-next'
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
  editMode: {
    type: String,
    default: 'normal', // 'normal' | 'split' | 'merge'
  },
  splittableKeys: {
    type: Object, // Set<entryKey>
    default: () => new Set(),
  },
  mergeBoundaries: {
    type: Array, // [{ id, leftKey, rightKey, leftEntry, rightEntry, leftLength, rightLength, mergedLength }]
    default: () => [],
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
    type: Object,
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

const emit = defineEmits([
  'select-entry',
  'start-move',
  'drop-slot',
  'cancel-move',
  'split-entry',
  'open-split-picker',
  'merge-entries',
])

const tableRef = ref(null)
const periodWidths = ref({}) // { [periodNumber]: renderedPxWidth }

// Active hover/focus preview state for split & merge handles
const hoveredSplit = ref(null) // { entryKey, offset }
const hoveredMergeId = ref('')

// Pointer-based press-hold & drag state (normal mode only)
const isPointerDragging = ref(false)
const pointerGhost = ref(null) // { x, y, entry }
const hoveredDropSlot = ref(null) // { day, period }

let pendingPointer = null
let suppressNextClick = false
let resizeObserver = null

const isEditingOverlayActive = computed(
  () => props.interactive && !props.capturingPng && props.editMode !== 'normal',
)
const isSplitMode = computed(() => isEditingOverlayActive.value && props.editMode === 'split')
const isMergeMode = computed(() => isEditingOverlayActive.value && props.editMode === 'merge')

const effectivePeriods = computed(() => getDisplayPeriods(props.periods))
const morningPeriods = computed(() => effectivePeriods.value.filter((p) => p <= 4))
const afternoonPeriods = computed(() => effectivePeriods.value.filter((p) => p >= 5))

// Fast O(1) lookup maps for Merge Mode
const mergeBoundaryByLeftKey = computed(() => {
  const map = new Map()
  for (const b of props.mergeBoundaries || []) {
    if (b?.leftKey) map.set(b.leftKey, b)
  }
  return map
})

const mergeParticipantKeys = computed(() => {
  const set = new Set()
  for (const b of props.mergeBoundaries || []) {
    if (b?.leftKey) set.add(b.leftKey)
    if (b?.rightKey) set.add(b.rightKey)
  }
  return set
})

const hoveredMergeBoundary = computed(() => {
  if (!hoveredMergeId.value) return null
  return (props.mergeBoundaries || []).find((b) => b.id === hoveredMergeId.value) || null
})

function measurePeriodColumns() {
  const tableEl = tableRef.value
  if (!tableEl) return
  const headers = tableEl.querySelectorAll('th[data-period-col]')
  if (!headers.length) return
  const next = {}
  headers.forEach((th) => {
    const p = Number(th.getAttribute('data-period-col'))
    const rect = th.getBoundingClientRect()
    if (Number.isFinite(p) && rect.width > 0) {
      next[p] = rect.width
    }
  })
  periodWidths.value = next
}

/**
 * Exact internal split boundary percentage computed from actual rendered column geometry
 * (falls back to equal-width ratio `(offset / span) * 100` before first measurement).
 */
function getSplitBoundaryPercent(entry, offset, span) {
  const startP = Number(entry.start_period) || 1
  const widths = periodWidths.value
  let leftSum = 0
  let totalSum = 0
  let allMeasured = true
  for (let i = 0; i < span; i += 1) {
    const w = widths[startP + i]
    if (!w || w <= 0) {
      allMeasured = false
      break
    }
    totalSum += w
    if (i < offset) leftSum += w
  }
  if (allMeasured && totalSum > 0) {
    return (leftSum / totalSum) * 100
  }
  return (offset / span) * 100
}

function getSplitOffsets(span) {
  const count = Math.max(0, Number(span) - 1)
  return Array.from({ length: count }, (_, i) => i + 1)
}

function isEntrySplittable(entry) {
  return Boolean(entry && props.splittableKeys?.has?.(entry.key) && Number(entry.length) > 1)
}

function isEntryMergeHighlighted(entry) {
  const b = hoveredMergeBoundary.value
  if (!b || !entry) return false
  return b.leftKey === entry.key || b.rightKey === entry.key
}

function isEntryDeemphasized(entry) {
  if (props.capturingPng) return false
  if (isSplitMode.value) return !isEntrySplittable(entry)
  if (isMergeMode.value) return !mergeParticipantKeys.value.has(entry.key)
  return props.highlightFilter.kind !== 'all' && !isEntryHighlighted(entry)
}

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

function buildHalfDayCells(day, periodSlice) {
  const dayEntries = props.entries
    .filter((e) => e.day === day)
    .sort((a, b) => a.start_period - b.start_period)

  const movingKey =
    props.editMode === 'normal' && props.movingEntry
      ? `${props.movingEntry.section_id}#${props.movingEntry.meeting_no}`
      : ''

  const cells = []
  let idx = 0
  while (idx < periodSlice.length) {
    const p = periodSlice[idx]
    const starting = dayEntries.filter((e) => e.start_period === p)
    const covering = dayEntries.filter((e) => e.start_period < p && e.end_period >= p)

    if (starting.length > 0) {
      const candidates = movingKey ? starting.filter((e) => e.key !== movingKey) : starting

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
      const activeCover = movingKey ? covering.filter((e) => e.key !== movingKey) : covering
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
  // Disable drag-and-drop completely during split or merge editing modes!
  if (!props.interactive || props.capturingPng || props.editMode !== 'normal') return
  if (event.button !== 0) return

  cleanupPointerListeners()
  const startX = event.clientX
  const startY = event.clientY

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
  if (!props.interactive || props.capturingPng) return

  if (props.editMode === 'split') {
    // Clicking an eligible block body in Split Mode opens the accessible Split Position Picker (ideal for touch/narrow cells!)
    if (isEntrySplittable(entry)) {
      emit('open-split-picker', entry)
    }
    return
  }

  if (props.editMode === 'merge') {
    // Normal lesson details are disabled in Merge Mode; merging requires activating the green merge handle
    return
  }

  emit('select-entry', entry)
}

function onClickSlot(day, period) {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if (!props.interactive || props.editMode !== 'normal' || !props.movingEntry) return
  hoveredDropSlot.value = null
  emit('drop-slot', { day, period })
}

function onSplitHandleActivate(entry, offset) {
  hoveredSplit.value = null
  emit('split-entry', { entry, splitOffset: offset })
}

function onMergeHandleActivate(boundary) {
  hoveredMergeId.value = ''
  emit('merge-entries', { leftEntry: boundary.leftEntry, rightEntry: boundary.rightEntry })
}

function getSplitPreviewText(offset, length) {
  const rightLen = Number(length) - Number(offset)
  return tr(`แบ่งเป็น ${offset} + ${rightLen} คาบ`, `Split into ${offset} + ${rightLen} periods`)
}

function getMergePreviewText(boundary) {
  return tr(
    `รวม ${boundary.leftLength} + ${boundary.rightLength} เป็น ${boundary.mergedLength} คาบ`,
    `Merge ${boundary.leftLength} + ${boundary.rightLength} into ${boundary.mergedLength} periods`,
  )
}

watch(
  () => [props.editMode, props.entries, props.periods],
  () => {
    hoveredSplit.value = null
    hoveredMergeId.value = ''
    if (props.editMode !== 'normal') {
      cleanupPointerListeners()
      isPointerDragging.value = false
      pointerGhost.value = null
      hoveredDropSlot.value = null
    }
    nextTick(() => measurePeriodColumns())
  },
)

onMounted(() => {
  nextTick(() => {
    measurePeriodColumns()
    if (typeof ResizeObserver !== 'undefined' && tableRef.value) {
      resizeObserver = new ResizeObserver(() => measurePeriodColumns())
      resizeObserver.observe(tableRef.value)
    }
  })
  window.addEventListener('resize', measurePeriodColumns)
})

onBeforeUnmount(() => {
  cleanupPointerListeners()
  resizeObserver?.disconnect?.()
  window.removeEventListener('resize', measurePeriodColumns)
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
      ref="tableRef"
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
            :data-period-col="p"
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
            :data-period-col="p"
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
          <!-- Day Header -->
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

          <!-- Morning Cells (1..4) AND Afternoon Cells (5..12) rendered via identical cell structure -->
          <template v-for="(half, hIdx) in [morningPeriods, afternoonPeriods]" :key="`half-${day}-${hIdx}`">
            <!-- Lunch Column between Morning (hIdx===0) and Afternoon (hIdx===1) -->
            <td
              v-if="hIdx === 1 && dIdx === 0"
              :rowspan="days.length"
              class="border px-1 py-2 text-center text-[11px] font-bold"
              :class="displayMode === 'formal' || capturingPng ? 'border-black bg-slate-100 text-black' : 'border-slate-300 bg-amber-50 text-amber-900'"
            >
              <div class="mx-auto leading-relaxed [writing-mode:vertical-rl]">
                {{ tr('พักกลางวัน 12:00–13:00', 'LUNCH 12:00–13:00') }}
              </div>
            </td>

            <template v-for="(cell, cIdx) in buildHalfDayCells(day, half)" :key="`c-${hIdx}-${day}-${cIdx}`">
              <!-- LESSON BLOCK CELL -->
              <td
                v-if="cell.type === 'entry'"
                :colspan="cell.span"
                class="relative h-[76px] border p-1 align-middle transition-opacity"
                :class="[
                  displayMode === 'formal' || capturingPng ? 'border-black bg-white text-black' : 'border-slate-300',
                  interactive && !capturingPng && editMode === 'normal' ? 'cursor-grab select-none active:cursor-grabbing' : '',
                  isSplitMode && isEntrySplittable(cell.entry) ? 'cursor-pointer select-none' : '',
                  isMergeMode && mergeBoundaryByLeftKey.has(cell.entry.key) ? 'overflow-visible' : '',
                  isEntryDeemphasized(cell.entry) ? 'opacity-30' : 'opacity-100',
                ]"
                :data-entry-key="cell.entry.key"
                @pointerdown="onEntryPointerDown($event, cell.entry)"
                @click="onEntryClick(cell.entry)"
              >
                <div
                  class="relative flex h-full min-h-[64px] flex-col items-center justify-center px-1.5 py-1 leading-snug transition-shadow"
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
                    !capturingPng && editMode === 'normal' && highlightFilter.kind !== 'all' && isEntryHighlighted(cell.entry)
                      ? 'ring-2 ring-primary-700 ring-offset-1'
                      : '',
                    isSplitMode && isEntrySplittable(cell.entry) ? 'tt-split-eligible' : '',
                    isMergeMode && mergeParticipantKeys.has(cell.entry.key) ? 'tt-merge-eligible' : '',
                    isMergeMode && isEntryMergeHighlighted(cell.entry) ? 'tt-merge-preview' : '',
                  ]"
                >
                  <!-- Split Preview Half Overlays (shown on hover/focus of a scissors handle) -->
                  <template
                    v-if="
                      isSplitMode &&
                      hoveredSplit &&
                      hoveredSplit.entryKey === cell.entry.key &&
                      cell.span > 1
                    "
                  >
                    <span
                      class="tt-split-preview-left pointer-events-none absolute inset-y-0 left-0"
                      :style="{ width: `${getSplitBoundaryPercent(cell.entry, hoveredSplit.offset, cell.span)}%` }"
                      aria-hidden="true"
                    />
                    <span
                      class="tt-split-preview-right pointer-events-none absolute inset-y-0 right-0"
                      :style="{ width: `${100 - getSplitBoundaryPercent(cell.entry, hoveredSplit.offset, cell.span)}%` }"
                      aria-hidden="true"
                    />
                  </template>

                  <!-- Subject Info -->
                  <div class="relative z-[1] w-full truncate font-bold">{{ cell.entry.subject_id }}</div>
                  <div v-if="displayMode === 'colorful'" class="relative z-[1] w-full truncate text-[11px] font-semibold">
                    {{ cell.entry.subject_name }}
                  </div>
                  <div class="relative z-[1] w-full truncate text-[10px]">
                    {{ entryLine3(cell.entry) }}
                  </div>
                  <div
                    v-if="!capturingPng && editMode === 'normal' && (cell.entry.isExtraEnrollment || movedKeys.includes(cell.entry.key))"
                    class="relative z-[1] mt-0.5 flex flex-wrap justify-center gap-1 text-[9px] font-bold"
                  >
                    <span v-if="cell.entry.isExtraEnrollment" class="bg-amber-200 px-1 text-amber-950">
                      {{ tr('ข้ามกลุ่ม H4', 'Extra H4') }}
                    </span>
                    <span v-if="movedKeys.includes(cell.entry.key)" class="bg-emerald-700 px-1 text-white">
                      {{ tr('ปรับแล้ว', 'Moved') }}
                    </span>
                  </div>

                  <!-- SPLIT MODE INTERACTIVE SCISSORS AT EVERY INTERNAL BOUNDARY -->
                  <template v-if="isSplitMode && isEntrySplittable(cell.entry) && cell.span > 1">
                    <div
                      v-for="offset in getSplitOffsets(cell.span)"
                      :key="`split-${cell.entry.key}-${offset}`"
                      class="tt-split-boundary"
                      :style="{ left: `${getSplitBoundaryPercent(cell.entry, offset, cell.span)}%` }"
                    >
                      <span class="tt-split-line" aria-hidden="true" />
                      <button
                        type="button"
                        class="tt-scissors-btn"
                        :data-split-entry="cell.entry.key"
                        :data-split-offset="offset"
                        :aria-label="
                          tr(
                            `ตัดแบ่ง ${cell.entry.subject_id} (${cell.entry.section_id}) เป็น ${offset} + ${cell.span - offset} คาบ`,
                            `Split ${cell.entry.subject_id} (${cell.entry.section_id}) into ${offset} + ${cell.span - offset} periods`,
                          )
                        "
                        :title="getSplitPreviewText(offset, cell.span)"
                        @pointerdown.stop
                        @mouseenter="hoveredSplit = { entryKey: cell.entry.key, offset }"
                        @mouseleave="hoveredSplit = null"
                        @focus="hoveredSplit = { entryKey: cell.entry.key, offset }"
                        @blur="hoveredSplit = null"
                        @click.stop="onSplitHandleActivate(cell.entry, offset)"
                      >
                        <Scissors class="size-3.5" aria-hidden="true" />
                      </button>

                      <!-- Split Preview Tooltip -->
                      <span
                        v-if="hoveredSplit && hoveredSplit.entryKey === cell.entry.key && hoveredSplit.offset === offset"
                        role="tooltip"
                        class="tt-edit-tooltip tt-edit-tooltip-orange"
                      >
                        {{ getSplitPreviewText(offset, cell.span) }}
                      </span>
                    </div>
                  </template>
                </div>

                <!-- MERGE MODE INTERACTIVE BOUNDARY HANDLE ON RIGHT EDGE OF LEFT SIBLING -->
                <div
                  v-if="isMergeMode && mergeBoundaryByLeftKey.has(cell.entry.key)"
                  class="tt-merge-boundary"
                >
                  <span class="tt-merge-line" aria-hidden="true" />
                  <button
                    type="button"
                    class="tt-merge-btn"
                    :data-merge-id="mergeBoundaryByLeftKey.get(cell.entry.key).id"
                    :aria-label="
                      tr(
                        `รวม ${cell.entry.subject_id} จาก ${mergeBoundaryByLeftKey.get(cell.entry.key).leftLength} + ${mergeBoundaryByLeftKey.get(cell.entry.key).rightLength} เป็น ${mergeBoundaryByLeftKey.get(cell.entry.key).mergedLength} คาบ`,
                        `Merge ${cell.entry.subject_id} from ${mergeBoundaryByLeftKey.get(cell.entry.key).leftLength} + ${mergeBoundaryByLeftKey.get(cell.entry.key).rightLength} into ${mergeBoundaryByLeftKey.get(cell.entry.key).mergedLength} periods`,
                      )
                    "
                    :title="getMergePreviewText(mergeBoundaryByLeftKey.get(cell.entry.key))"
                    @pointerdown.stop
                    @mouseenter="hoveredMergeId = mergeBoundaryByLeftKey.get(cell.entry.key).id"
                    @mouseleave="hoveredMergeId = ''"
                    @focus="hoveredMergeId = mergeBoundaryByLeftKey.get(cell.entry.key).id"
                    @blur="hoveredMergeId = ''"
                    @click.stop="onMergeHandleActivate(mergeBoundaryByLeftKey.get(cell.entry.key))"
                  >
                    <Combine class="size-3.5" aria-hidden="true" />
                  </button>

                  <!-- Merge Preview Tooltip -->
                  <span
                    v-if="hoveredMergeId === mergeBoundaryByLeftKey.get(cell.entry.key).id"
                    role="tooltip"
                    class="tt-edit-tooltip tt-edit-tooltip-emerald"
                  >
                    {{ getMergePreviewText(mergeBoundaryByLeftKey.get(cell.entry.key)) }}
                  </span>
                </div>
              </td>

              <!-- BLOCKED / UNAVAILABLE CELL -->
              <td
                v-else-if="cell.type === 'blocked'"
                class="h-[76px] border p-1 align-middle text-[10px] font-semibold"
                :class="[
                  !capturingPng && editMode === 'normal' && movingEntry && cell.evalInfo && !cell.evalInfo.valid
                    ? 'tt-drop-invalid border-red-300 bg-red-50 text-red-700'
                    : displayMode === 'formal' || capturingPng
                      ? 'border-black bg-slate-100 text-black'
                      : 'border-slate-300 bg-slate-100 text-slate-600',
                  isEditingOverlayActive ? 'opacity-45' : '',
                ]"
              >
                <div>{{ cell.note || tr('งดสอน', 'Blocked') }}</div>
              </td>

              <!-- EMPTY SLOT CELL -->
              <td
                v-else
                :data-slot-day="day"
                :data-slot-period="cell.period"
                :data-slot-valid="editMode === 'normal' && movingEntry && cell.evalInfo?.valid ? 'true' : 'false'"
                class="h-[76px] border p-1 align-middle transition-colors"
                :class="[
                  !capturingPng && editMode === 'normal' && movingEntry && isSlotInHoveredPreview(day, cell.period)
                    ? 'tt-drop-hover cursor-pointer border-2 border-emerald-700 bg-emerald-300 text-emerald-950 ring-2 ring-emerald-500 ring-inset'
                    : !capturingPng && editMode === 'normal' && movingEntry && cell.evalInfo?.valid
                      ? 'tt-drop-valid cursor-pointer border-2 border-emerald-500 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                      : !capturingPng && editMode === 'normal' && movingEntry && cell.evalInfo && !cell.evalInfo.valid
                        ? 'tt-drop-invalid border-red-300 bg-red-50 text-red-700'
                        : displayMode === 'formal' || capturingPng
                          ? 'border-black bg-white'
                          : isCustomBlockedSlot(day, cell.period)
                            ? 'border-red-400 bg-red-50 text-red-700'
                            : 'border-slate-300 bg-white',
                ]"
                :title="editMode === 'normal' && movingEntry && cell.evalInfo && !cell.evalInfo.valid ? tr(cell.evalInfo.reasonTh, cell.evalInfo.reasonEn) : ''"
                @click="onClickSlot(day, cell.period)"
              >
                <template v-if="editMode === 'normal' && movingEntry && cell.evalInfo">
                  <span v-if="cell.evalInfo.valid" class="text-[11px] font-bold">
                    {{ isSlotInHoveredPreview(day, cell.period) ? tr('ปล่อยเพื่อวาง', 'Release') : tr('วางได้', 'Drop here') }}
                  </span>
                  <span v-else class="block text-[10px] font-semibold leading-tight">
                    {{ tr(cell.evalInfo.shortTh, cell.evalInfo.shortEn) }}
                  </span>
                </template>
                <template v-else-if="isCustomBlockedSlot(day, cell.period) && !capturingPng && editMode === 'normal'">
                  <span class="text-[10px] font-bold">{{ tr('ล็อก (Custom)', 'Locked') }}</span>
                </template>
              </td>
            </template>
          </template>
        </tr>
      </tbody>
    </table>

    <!-- Floating Drag Ghost Card (normal mode only) -->
    <div
      v-if="editMode === 'normal' && isPointerDragging && pointerGhost"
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

<!-- Unscoped styles for Dark Mode + Formal Paper compatibility (AGENTS.md Rule 1) -->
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

/* ============================================================================
   INTERACTIVE SPLIT MODE OVERLAYS (Orange)
   ============================================================================ */
.tt-split-eligible {
  outline: 2px dashed #f97316 !important;
  outline-offset: -2px;
}

.tt-split-preview-left {
  background: rgba(249, 115, 22, 0.16);
  border-right: 2px solid #ea580c;
}

.tt-split-preview-right {
  background: rgba(251, 146, 60, 0.1);
}

.tt-split-boundary {
  position: absolute;
  top: -2px;
  bottom: -2px;
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.tt-split-line {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  border-left: 2px dashed #ea580c;
  pointer-events: none;
}

.tt-scissors-btn {
  position: relative;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  border: 2px solid #ffffff !important;
  background-color: #f97316 !important;
  color: #ffffff !important;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(234, 88, 12, 0.42);
  transition: transform 0.14s ease, background-color 0.14s ease, box-shadow 0.14s ease;
}

/* Expanded 44px accessible hit target without visually obscuring subject text */
.tt-scissors-btn::before,
.tt-merge-btn::before {
  content: "";
  position: absolute;
  inset: -8px;
}

.tt-scissors-btn:hover,
.tt-scissors-btn:focus-visible {
  background-color: #ea580c !important;
  transform: scale(1.12);
  box-shadow: 0 4px 12px rgba(234, 88, 12, 0.55);
  outline: 2px solid #9a3412;
  outline-offset: 2px;
}

/* ============================================================================
   INTERACTIVE MERGE MODE OVERLAYS (Emerald)
   ============================================================================ */
.tt-merge-eligible {
  outline: 2px dashed #059669 !important;
  outline-offset: -2px;
}

.tt-merge-preview {
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.45) !important;
  outline: 2px solid #047857 !important;
  outline-offset: -2px;
}

.tt-merge-boundary {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 100%;
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.tt-merge-line {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  border-left: 2px dashed #059669;
  pointer-events: none;
}

.tt-merge-btn {
  position: relative;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  border: 2px solid #ffffff !important;
  background-color: #059669 !important;
  color: #ffffff !important;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(4, 120, 87, 0.42);
  transition: transform 0.14s ease, background-color 0.14s ease, box-shadow 0.14s ease;
}

.tt-merge-btn:hover,
.tt-merge-btn:focus-visible {
  background-color: #047857 !important;
  transform: scale(1.12);
  box-shadow: 0 4px 12px rgba(4, 120, 87, 0.55);
  outline: 2px solid #064e3b;
  outline-offset: 2px;
}

/* Preview Tooltips above Split / Merge Handles */
.tt-edit-tooltip {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  padding: 4px 9px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.25;
  pointer-events: none;
  z-index: 40;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
}

.tt-edit-tooltip-orange {
  background-color: #c2410c !important;
  color: #ffffff !important;
}

.tt-edit-tooltip-emerald {
  background-color: #047857 !important;
  color: #ffffff !important;
}

@media (prefers-reduced-motion: reduce) {
  .tt-scissors-btn,
  .tt-merge-btn {
    transition: none !important;
    transform: none !important;
  }
}
</style>
