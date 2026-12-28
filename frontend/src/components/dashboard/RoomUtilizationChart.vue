<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Circle,
  ClipboardList,
} from 'lucide-vue-next'
import { tr } from '../../lib/preferences'

const props = defineProps({
  utilization: {
    type: Object,
    required: true,
  },
  cards: {
    type: Object,
    required: true,
  },
  loading: {
    type: Boolean,
    default: false,
  },
})

const readinessChecklist = computed(() => {
  const imp = props.cards?.importProgress || {}
  const qual = props.cards?.dataQuality || {}
  const sched = props.cards?.schedulingResults || {}

  const importDone = imp.loadedTables >= imp.totalTables && imp.totalTables > 0
  const importStatus = importDone ? 'done' : imp.hasAnyData ? 'progress' : 'pending'

  const validateStatus =
    qual.status === 'passed'
      ? 'done'
      : qual.status === 'warning'
        ? 'done'
        : qual.status === 'error'
          ? 'error'
          : 'pending'

  const scheduleStatus = sched.hasSchedule
    ? sched.conflicts > 0 || sched.unscheduledPeriods > 0 || sched.outdated
      ? 'error'
      : 'done'
    : sched.jobStatus === 'running'
      ? 'progress'
      : 'pending'

  let nextRoute = '/upload'
  let nextLabelTh = 'นำเข้าข้อมูล'
  let nextLabelEn = 'Import data'
  if (importDone && qual.status === 'error') {
    nextRoute = '/validate'
    nextLabelTh = 'ตรวจสอบและแก้ไขข้อผิดพลาด'
    nextLabelEn = 'Review validation errors'
  } else if (importDone && qual.status === 'unchecked') {
    nextRoute = '/validate'
    nextLabelTh = 'ตรวจสอบความถูกต้องของข้อมูล'
    nextLabelEn = 'Validate dataset'
  } else if (importDone && !sched.hasSchedule) {
    nextRoute = '/generate'
    nextLabelTh = 'เริ่มจัดตารางสอนอัตโนมัติ'
    nextLabelEn = 'Start automated scheduling'
  }

  return {
    items: [
      {
        key: 'import',
        status: importStatus,
        titleTh: 'นำเข้าข้อมูลตารางสอน',
        titleEn: 'Import scheduling tables',
        detailTh: imp.hasAnyData
          ? `นำเข้าแล้ว ${imp.loadedTables} จาก ${imp.totalTables} ตาราง (${imp.percent}%)`
          : `ต้องนำเข้าทั้งหมด ${imp.totalTables} ตาราง`,
        detailEn: imp.hasAnyData
          ? `${imp.loadedTables} of ${imp.totalTables} tables imported (${imp.percent}%)`
          : `${imp.totalTables} required tables`,
        to: '/upload',
      },
      {
        key: 'validate',
        status: validateStatus,
        titleTh: 'ตรวจสอบคุณภาพข้อมูล',
        titleEn: 'Validate data quality',
        detailTh:
          qual.status === 'passed'
            ? 'ผ่านการตรวจสอบเรียบร้อย ไม่มีข้อผิดพลาด'
            : qual.status === 'warning'
              ? `ผ่านข้อบังคับหลัก (มีคำเตือน ${qual.warningCount} รายการ)`
              : qual.status === 'error'
                ? `พบข้อผิดพลาด ${qual.errorCount} รายการที่ต้องแก้ไข`
                : 'ยังไม่ได้ตรวจสอบความถูกต้อง',
        detailEn:
          qual.status === 'passed'
            ? 'Passed with zero errors'
            : qual.status === 'warning'
              ? `Core checks passed (${qual.warningCount} warning(s))`
              : qual.status === 'error'
                ? `${qual.errorCount} blocking issue(s) to fix`
                : 'Waiting for validation',
        to: '/validate',
      },
      {
        key: 'generate',
        status: scheduleStatus,
        titleTh: 'จัดตารางสอนอัตโนมัติ',
        titleEn: 'Generate timetable',
        detailTh:
          sched.jobStatus === 'running'
            ? 'กำลังประมวลผลจัดตารางสอน...'
            : sched.jobStatus === 'failed'
              ? 'ครั้งล่าสุดจัดตารางไม่สำเร็จ'
              : 'ยังไม่ได้จัดตารางสอนสำหรับชุดข้อมูลนี้',
        detailEn:
          sched.jobStatus === 'running'
            ? 'Generating timetable...'
            : sched.jobStatus === 'failed'
              ? 'Last generation attempt failed'
              : 'No schedule generated for this dataset yet',
        to: '/generate',
      },
    ],
    nextRoute,
    nextLabelTh,
    nextLabelEn,
  }
})
</script>

<template>
  <section class="dash-panel flex h-full flex-col justify-between rounded-2xl border border-[#DEE8E5] bg-white p-5 sm:p-6">
    <!-- Loading Skeleton -->
    <template v-if="loading">
      <div class="space-y-4" aria-busy="true">
        <div class="h-5 w-40 animate-pulse rounded bg-slate-100" />
        <div class="h-10 w-32 animate-pulse rounded bg-slate-100" />
        <div class="space-y-3 pt-2">
          <div v-for="i in 5" :key="i" class="flex items-center gap-3">
            <div class="h-4 w-16 animate-pulse rounded bg-slate-100" />
            <div class="h-2.5 flex-1 animate-pulse rounded-full bg-slate-100" />
            <div class="h-4 w-10 animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      </div>
    </template>

    <!-- REAL ROOM UTILIZATION CHART (Shown only when valid timetable + room + timeslot data exist) -->
    <template v-else-if="utilization.hasData">
      <div>
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <BarChart3 class="size-4.5 text-primary-700" aria-hidden="true" />
            <h3 class="text-base font-bold text-[#102F2C]">
              {{ tr('อัตราใช้ห้องเรียน', 'Room Utilization') }}
            </h3>
          </div>
          <span
            v-if="utilization.totalCapacityPeriods > 0"
            class="text-xs font-medium tabular-nums text-[#526865]"
          >
            {{ utilization.totalUsedPeriods.toLocaleString() }} / {{ utilization.totalCapacityPeriods.toLocaleString() }} {{ tr('คาบห้อง', 'slots') }}
          </span>
        </div>

        <!-- Hero Weekly Average -->
        <div class="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p class="text-[32px] font-bold leading-none tabular-nums tracking-tight text-[#102F2C] sm:text-[36px]">
            {{ utilization.overallPercent.toFixed(1) }}%
          </p>
          <p class="text-sm font-medium text-[#526865]">
            {{
              tr(
                `เฉลี่ยทั้งสัปดาห์ · ${utilization.roomCount} ห้อง`,
                `Weekly average · ${utilization.roomCount} rooms`,
              )
            }}
          </p>
        </div>

        <!-- Weekday Horizontal Bar Chart (Pure CSS, Zero External Charting Bloat) -->
        <div class="mt-6 space-y-3.5" role="list" :aria-label="tr('อัตราใช้ห้องเรียนรายวัน', 'Daily room utilization')">
          <div
            v-for="row in utilization.days"
            :key="row.day"
            role="listitem"
            class="flex items-center gap-3"
          >
            <span
              class="w-18 shrink-0 text-sm sm:w-20"
              :class="row.isBusiest ? 'font-bold text-[#102F2C]' : 'font-medium text-[#526865]'"
            >
              {{ tr(row.labelTh, row.fullLabelEn) }}
            </span>

            <div
              class="dash-bar-track relative h-3 flex-1 overflow-hidden rounded-full"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="row.percent ?? 0"
              :aria-label="tr(`${row.labelTh} ใช้ห้อง ${row.percent?.toFixed(1) ?? 0}%`, `${row.fullLabelEn} room utilization ${row.percent?.toFixed(1) ?? 0}%`)"
              :title="
                tr(
                  `${row.labelTh}: ใช้ ${row.usedPeriods} จาก ${row.capacityPeriods} คาบห้อง (${row.availablePeriods} คาบเปิดสอน × ${utilization.roomCount} ห้อง)`,
                  `${row.fullLabelEn}: ${row.usedPeriods} / ${row.capacityPeriods} room-periods (${row.availablePeriods} open periods × ${utilization.roomCount} rooms)`,
                )
              "
            >
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="row.isBusiest ? 'dash-bar-fill-peak' : 'dash-bar-fill-normal'"
                :style="{ width: `${Math.min(100, Math.max(0, row.percent ?? 0))}%` }"
              />
            </div>

            <span
              class="w-13 shrink-0 text-right text-sm tabular-nums"
              :class="row.isBusiest ? 'font-bold text-[#00775D] dash-peak-text' : 'font-semibold text-[#526865]'"
            >
              {{ row.percent !== null ? `${row.percent.toFixed(1)}%` : '—' }}
            </span>
          </div>
        </div>
      </div>

      <p class="mt-5 border-t border-[#DEE8E5] pt-3 text-xs text-[#526865]">
        {{
          tr(
            'คำนวณจากคาบเรียนที่จัดจริงเทียบคาบที่เปิดสอนได้ทั้งหมด (ไม่รวมพักกลางวันและคาบปิดใช้งาน)',
            'Calculated from scheduled periods divided by available room-periods (excluding lunch and blocked slots).',
          )
        }}
      </p>
    </template>

    <!-- FALLBACK: WORKFLOW READINESS (Never fabricate fake room utilization percentages!) -->
    <template v-else>
      <div>
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <ClipboardList class="size-4.5 text-primary-700" aria-hidden="true" />
            <h3 class="text-base font-bold text-[#102F2C]">
              {{ tr('ความพร้อมก่อนจัดตาราง', 'Workflow Readiness') }}
            </h3>
          </div>
          <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#526865]">
            {{ tr('ยังไม่มีผลตารางสอน', 'No schedule yet') }}
          </span>
        </div>

        <p class="mt-1.5 text-xs text-[#526865]">
          {{
            tr(
              'กราฟอัตราใช้ห้องเรียนรายวันจะแสดงโดยอัตโนมัติเมื่อจัดตารางสอนเรียบร้อยแล้ว',
              'Daily room utilization will appear automatically once a timetable is generated.',
            )
          }}
        </p>

        <ol class="mt-4 divide-y divide-[#DEE8E5] rounded-xl border border-[#DEE8E5] bg-slate-50">
          <li
            v-for="item in readinessChecklist.items"
            :key="item.key"
            class="flex items-center justify-between gap-3 px-3.5 py-3"
          >
            <div class="flex min-w-0 items-start gap-2.5">
              <CheckCircle2
                v-if="item.status === 'done'"
                class="mt-0.5 size-4.5 shrink-0 text-primary-700"
                aria-hidden="true"
              />
              <AlertTriangle
                v-else-if="item.status === 'error'"
                class="mt-0.5 size-4.5 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <Circle
                v-else
                class="mt-0.5 size-4.5 shrink-0 text-slate-400"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="text-sm font-semibold text-[#102F2C]">{{ tr(item.titleTh, item.titleEn) }}</p>
                <p class="text-xs text-[#526865]">{{ tr(item.detailTh, item.detailEn) }}</p>
              </div>
            </div>
            <RouterLink
              :to="item.to"
              class="shrink-0 text-xs font-semibold text-primary-700 hover:underline"
            >
              {{ tr('เปิด', 'Open') }}
            </RouterLink>
          </li>
        </ol>
      </div>

      <div class="mt-5 flex items-center justify-between gap-3 border-t border-[#DEE8E5] pt-3.5">
        <span class="text-xs font-medium text-[#526865]">{{ tr('ขั้นตอนถัดไปที่แนะนำ', 'Recommended next step') }}</span>
        <RouterLink
          :to="readinessChecklist.nextRoute"
          class="inline-flex items-center gap-1.5 text-xs font-bold text-primary-700 hover:underline"
        >
          <span>{{ tr(readinessChecklist.nextLabelTh, readinessChecklist.nextLabelEn) }}</span>
          <ArrowRight class="size-3.5" aria-hidden="true" />
        </RouterLink>
      </div>
    </template>
  </section>
</template>

<style>
.dash-panel {
  box-shadow: 0 1px 3px rgba(16, 47, 44, 0.04);
}

.dash-bar-fill-peak {
  background-color: #00775d;
}

.dash-bar-fill-normal {
  background-color: #4db89e;
}

:root[data-theme="dark"] .dash-panel {
  background-color: #13201d;
  border-color: #273c37;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

:root[data-theme="dark"] .dash-panel .text-\[\#102F2C\] {
  color: #f1f5f9;
}

:root[data-theme="dark"] .dash-panel .text-\[\#526865\] {
  color: #94a3b8;
}

:root[data-theme="dark"] .dash-panel .border-\[\#DEE8E5\] {
  border-color: #273c37;
}

:root[data-theme="dark"] .dash-panel .divide-\[\#DEE8E5\] > :not([hidden]) ~ :not([hidden]) {
  border-color: #273c37;
}

:root[data-theme="dark"] .dash-bar-fill-peak {
  background-color: #34d399;
}

:root[data-theme="dark"] .dash-bar-fill-normal {
  background-color: #059669;
}

:root[data-theme="dark"] .dash-peak-text {
  color: #6ee7b7;
}
</style>
