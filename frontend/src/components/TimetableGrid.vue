<script setup>
import { computed } from 'vue'
import { tr } from '../lib/preferences'

const props = defineProps({
  days: {
    type: Array,
    default: () => ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์'],
  },
  periods: {
    type: Array,
    default: () => [1, 2, 3, 4, 5, 6, 7, 8],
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

const emit = defineEmits(['select-entry', 'start-move', 'drop-slot'])

const morningPeriods = computed(() => props.periods.filter((p) => p <= 4))
const afternoonPeriods = computed(() => props.periods.filter((p) => p >= 5))

function getPeriodTime(period) {
  for (const d of props.days) {
    const ts = props.slotMap.get(`${d}|${period}`)
    if (ts?.time) return ts.time
  }
  return ''
}

/**
 * Build cell sequences for a given day and half-day period slice (1..4 or 5..8),
 * merging consecutive spans cleanly and handling overlapping anomalies gracefully.
 */
function buildHalfDayCells(day, periodSlice) {
  const dayEntries = props.entries
    .filter((e) => e.day === day)
    .sort((a, b) => a.start_period - b.start_period)

  const cells = []
  let idx = 0
  while (idx < periodSlice.length) {
    const p = periodSlice[idx]
    const starting = dayEntries.filter((e) => e.start_period === p)
    const covering = dayEntries.filter((e) => e.start_period < p && e.end_period >= p)

    if (starting.length > 0 && !props.movingEntry) {
      // Normal mode: merge span cleanly up to half-day boundary
      const primary = starting[0]
      const maxSpan = periodSlice.length - idx
      const span = Math.min(primary.length, maxSpan)
      cells.push({
        type: 'entry',
        day,
        period: p,
        span,
        entry: primary,
        overlapCount: starting.length,
      })
      idx += span
      continue
    }

    if (starting.length > 0 && props.movingEntry) {
      // During move mode: keep non-moving entries rendered, while the moving entry's own slots show target overlays
      const movingKey = `${props.movingEntry.section_id}#${props.movingEntry.meeting_no}`
      const nonMoving = starting.filter((e) => e.key !== movingKey)
      if (nonMoving.length > 0) {
        const primary = nonMoving[0]
        const maxSpan = periodSlice.length - idx
        const span = Math.min(primary.length, maxSpan)
        cells.push({
          type: 'entry',
          day,
          period: p,
          span,
          entry: primary,
          overlapCount: nonMoving.length,
          evalInfo: props.moveSlotEvaluations?.get(`${day}|${p}`) || null,
        })
        idx += span
        continue
      }
    }

    if (covering.length > 0 && !props.movingEntry) {
      idx += 1
      continue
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

function onDragStart(event, entry) {
  if (!props.interactive || props.capturingPng) return
  event.dataTransfer?.setData('text/plain', entry.key)
  emit('start-move', entry)
}

function onDropSlot(day, period) {
  if (!props.interactive || !props.movingEntry) return
  emit('drop-slot', { day, period })
}

function onClickSlot(day, period) {
  if (!props.interactive || !props.movingEntry) return
  emit('drop-slot', { day, period })
}
</script>

<template>
  <div
    class="overflow-x-auto"
    :class="{
      'timetable-formal paper-surface': displayMode === 'formal' || capturingPng,
      'capturing-png p-3': capturingPng,
    }"
  >
    <table
      class="font-table w-full min-w-[780px] table-fixed border-collapse text-center text-xs"
      :class="displayMode === 'formal' || capturingPng ? 'border border-black text-black' : 'border border-slate-300'"
    >
      <thead>
        <tr :class="displayMode === 'formal' || capturingPng ? 'bg-slate-100 text-black' : 'bg-slate-50 text-slate-800'">
          <th
            class="w-[82px] border px-2 py-2 font-bold"
            :class="displayMode === 'formal' || capturingPng ? 'border-black' : 'border-slate-300'"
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

          <!-- Afternoon Periods 5..8 -->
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
          <!-- Day Header -->
          <th
            scope="row"
            class="border px-2 py-3 text-center font-bold"
            :class="displayMode === 'formal' || capturingPng ? 'border-black bg-white text-black' : 'border-slate-300 bg-slate-50 text-primary-900'"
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
                interactive && !capturingPng ? 'cursor-pointer' : '',
                highlightFilter.kind !== 'all' && !isEntryHighlighted(cell.entry) ? 'opacity-25' : 'opacity-100',
              ]"
              :draggable="interactive && !capturingPng"
              @dragstart="onDragStart($event, cell.entry)"
              @click="emit('select-entry', cell.entry)"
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
                displayMode === 'formal' || capturingPng
                  ? 'border-black bg-slate-100 text-black'
                  : movingEntry && cell.evalInfo && !cell.evalInfo.valid
                    ? 'border-red-300 bg-red-50 text-red-700'
                    : 'border-slate-300 bg-slate-100 text-slate-600',
              ]"
            >
              <div>{{ cell.note || tr('งดสอน', 'Blocked') }}</div>
            </td>

            <td
              v-else
              class="h-[74px] border p-1 align-middle transition-colors"
              :class="[
                displayMode === 'formal' || capturingPng
                  ? 'border-black bg-white'
                  : movingEntry && cell.evalInfo?.valid
                    ? 'cursor-pointer border-2 border-emerald-500 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                    : movingEntry && cell.evalInfo && !cell.evalInfo.valid
                      ? 'border-red-300 bg-red-50 text-red-700'
                      : isCustomBlockedSlot(day, cell.period)
                        ? 'border-red-400 bg-red-50 text-red-700'
                        : 'border-slate-300 bg-white',
              ]"
              :title="movingEntry && cell.evalInfo && !cell.evalInfo.valid ? tr(cell.evalInfo.reasonTh, cell.evalInfo.reasonEn) : ''"
              @dragover.prevent
              @drop.prevent="onDropSlot(day, cell.period)"
              @click="onClickSlot(day, cell.period)"
            >
              <template v-if="movingEntry && cell.evalInfo">
                <span v-if="cell.evalInfo.valid" class="text-[11px] font-bold">
                  {{ tr('วางได้', 'Drop here') }}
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

          <!-- Afternoon Cells (5..8) -->
          <template v-for="(cell, cIdx) in buildHalfDayCells(day, afternoonPeriods)" :key="`a-${day}-${cIdx}`">
            <td
              v-if="cell.type === 'entry'"
              :colspan="cell.span"
              class="h-[74px] border p-1 align-middle transition-opacity"
              :class="[
                displayMode === 'formal' || capturingPng ? 'border-black bg-white text-black' : 'border-slate-300',
                interactive && !capturingPng ? 'cursor-pointer' : '',
                highlightFilter.kind !== 'all' && !isEntryHighlighted(cell.entry) ? 'opacity-25' : 'opacity-100',
              ]"
              :draggable="interactive && !capturingPng"
              @dragstart="onDragStart($event, cell.entry)"
              @click="emit('select-entry', cell.entry)"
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
                displayMode === 'formal' || capturingPng
                  ? 'border-black bg-slate-100 text-black'
                  : movingEntry && cell.evalInfo && !cell.evalInfo.valid
                    ? 'border-red-300 bg-red-50 text-red-700'
                    : 'border-slate-300 bg-slate-100 text-slate-600',
              ]"
            >
              <div>{{ cell.note || tr('งดสอน', 'Blocked') }}</div>
            </td>

            <td
              v-else
              class="h-[74px] border p-1 align-middle transition-colors"
              :class="[
                displayMode === 'formal' || capturingPng
                  ? 'border-black bg-white'
                  : movingEntry && cell.evalInfo?.valid
                    ? 'cursor-pointer border-2 border-emerald-500 bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                    : movingEntry && cell.evalInfo && !cell.evalInfo.valid
                      ? 'border-red-300 bg-red-50 text-red-700'
                      : isCustomBlockedSlot(day, cell.period)
                        ? 'border-red-400 bg-red-50 text-red-700'
                        : 'border-slate-300 bg-white',
              ]"
              :title="movingEntry && cell.evalInfo && !cell.evalInfo.valid ? tr(cell.evalInfo.reasonTh, cell.evalInfo.reasonEn) : ''"
              @dragover.prevent
              @drop.prevent="onDropSlot(day, cell.period)"
              @click="onClickSlot(day, cell.period)"
            >
              <template v-if="movingEntry && cell.evalInfo">
                <span v-if="cell.evalInfo.valid" class="text-[11px] font-bold">
                  {{ tr('วางได้', 'Drop here') }}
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
  </div>
</template>
