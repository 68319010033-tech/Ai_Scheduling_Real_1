<script setup>
import { computed } from 'vue'
import {
  AlertCircle,
  AlertTriangle,
  CalendarCheck2,
  ClipboardCheck,
  Layers,
  ShieldCheck,
  Users,
} from 'lucide-vue-next'
import { tr } from '../../lib/preferences'

const props = defineProps({
  cards: {
    type: Object,
    required: true,
  },
  loading: {
    type: Boolean,
    default: false,
  },
})

const qualityVisual = computed(() => {
  const q = props.cards?.dataQuality || {}
  if (q.status === 'passed') {
    return {
      icon: ShieldCheck,
      tileClass: 'bg-emerald-50 text-primary-700',
      valueClass: 'text-[#102F2C]',
      badgeClass: 'text-primary-700',
    }
  }
  if (q.status === 'warning') {
    return {
      icon: AlertTriangle,
      tileClass: 'bg-amber-50 text-amber-700',
      valueClass: 'text-amber-800',
      badgeClass: 'text-amber-700',
    }
  }
  if (q.status === 'error') {
    return {
      icon: AlertCircle,
      tileClass: 'bg-red-50 text-red-700',
      valueClass: 'text-red-700',
      badgeClass: 'text-red-700',
    }
  }
  return {
    icon: ClipboardCheck,
    tileClass: 'bg-slate-100 text-slate-600',
    valueClass: 'text-slate-600',
    badgeClass: 'text-slate-500',
  }
})

const scheduleVisual = computed(() => {
  const s = props.cards?.schedulingResults || {}
  if (!s.hasSchedule) {
    return {
      tileClass: 'bg-slate-100 text-slate-500',
      valueClass: 'text-slate-600',
    }
  }
  if (s.conflicts > 0 || s.unscheduledPeriods > 0 || s.outdated) {
    return {
      tileClass: 'bg-amber-50 text-amber-700',
      valueClass: 'text-amber-800',
    }
  }
  return {
    tileClass: 'bg-emerald-50 text-primary-700',
    valueClass: 'text-[#102F2C]',
  }
})
</script>

<template>
  <section
    :aria-label="tr('สถิติภาพรวมการจัดตาราง', 'Scheduling summary metrics')"
    class="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4"
  >
    <!-- Loading Skeletons -->
    <template v-if="loading">
      <div
        v-for="idx in 4"
        :key="idx"
        class="dash-metric-card flex flex-col justify-between rounded-2xl border border-[#DEE8E5] bg-white p-5"
        aria-busy="true"
      >
        <div class="flex items-center justify-between">
          <div class="h-4 w-28 animate-pulse rounded bg-slate-100" />
          <div class="size-10 animate-pulse rounded-xl bg-slate-100" />
        </div>
        <div class="mt-4 space-y-2">
          <div class="h-8 w-24 animate-pulse rounded bg-slate-100" />
          <div class="h-3.5 w-36 animate-pulse rounded bg-slate-100" />
        </div>
      </div>
    </template>

    <template v-else>
      <!-- CARD 1 — Import Progress -->
      <article class="dash-metric-card flex h-full flex-col justify-between rounded-2xl border border-[#DEE8E5] bg-white p-5">
        <div class="flex items-start justify-between gap-3">
          <p class="text-[13px] font-semibold text-[#526865]">
            {{ tr('ตารางที่นำเข้าแล้ว', 'Tables Imported') }}
          </p>
          <span class="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-primary-700">
            <Layers class="size-5" aria-hidden="true" />
          </span>
        </div>

        <div class="mt-3 space-y-2.5">
          <div class="flex items-baseline gap-1.5">
            <span class="text-[28px] font-bold leading-none tabular-nums tracking-tight text-[#102F2C] sm:text-[30px]">
              {{ cards.importProgress.loadedTables }} / {{ cards.importProgress.totalTables }}
            </span>
            <span class="text-sm font-semibold text-[#526865]">{{ tr('ตาราง', 'tables') }}</span>
          </div>

          <!-- Thin emerald progress bar -->
          <div
            class="dash-bar-track h-1.5 w-full overflow-hidden rounded-full"
            role="progressbar"
            aria-valuemin="0"
            :aria-valuemax="cards.importProgress.totalTables"
            :aria-valuenow="cards.importProgress.loadedTables"
            :aria-label="tr('ความคืบหน้าการนำเข้าตาราง', 'Table import progress')"
          >
            <div
              class="h-full rounded-full bg-[#00775D] transition-all duration-300"
              :style="{ width: `${cards.importProgress.percent}%` }"
            />
          </div>

          <p class="text-xs text-[#526865]">
            <template v-if="cards.importProgress.hasAnyData">
              {{
                tr(
                  `พร้อม ${cards.importProgress.percent}% · ต้องจัด ${cards.importProgress.requiredPeriods.toLocaleString()} คาบ`,
                  `${cards.importProgress.percent}% ready · ${cards.importProgress.requiredPeriods.toLocaleString()} periods`,
                )
              }}
            </template>
            <template v-else>
              {{ tr('ยังไม่ได้นำเข้าข้อมูล', 'No tables imported yet') }}
            </template>
          </p>
        </div>
      </article>

      <!-- CARD 2 — Data Quality -->
      <article class="dash-metric-card flex h-full flex-col justify-between rounded-2xl border border-[#DEE8E5] bg-white p-5">
        <div class="flex items-start justify-between gap-3">
          <p class="text-[13px] font-semibold text-[#526865]">
            {{ tr('คุณภาพข้อมูล', 'Data Quality') }}
          </p>
          <span
            class="inline-flex size-10 shrink-0 items-center justify-center rounded-xl"
            :class="qualityVisual.tileClass"
          >
            <component :is="qualityVisual.icon" class="size-5" aria-hidden="true" />
          </span>
        </div>

        <div class="mt-3 space-y-2">
          <!-- Never show 0 errors as green success before validation has actually run -->
          <template v-if="cards.dataQuality.status === 'unchecked'">
            <p class="text-[22px] font-bold leading-snug tracking-tight text-slate-600 sm:text-[24px]">
              {{ tr('รอตรวจสอบ', 'Not validated') }}
            </p>
            <p class="text-xs text-[#526865]">
              {{
                cards.dataQuality.hasAnyData
                  ? tr(
                      `ตัดช่องว่าง/ซ้ำ ${cards.dataQuality.autoCleanedCount} · รายงาน ${cards.dataQuality.totalCleansingCount}`,
                      `Auto-cleaned ${cards.dataQuality.autoCleanedCount} · Log ${cards.dataQuality.totalCleansingCount}`,
                    )
                  : tr('นำเข้าข้อมูลก่อนตรวจสอบความถูกต้อง', 'Import data before running validation')
              }}
            </p>
          </template>

          <template v-else>
            <div class="flex items-baseline gap-1.5">
              <span
                class="text-[28px] font-bold leading-none tabular-nums tracking-tight sm:text-[30px]"
                :class="qualityVisual.valueClass"
              >
                {{ cards.dataQuality.errorCount.toLocaleString() }}
              </span>
              <span class="text-sm font-semibold" :class="qualityVisual.badgeClass">
                {{ tr('ข้อผิดพลาด', cards.dataQuality.errorCount === 1 ? 'error' : 'errors') }}
              </span>
            </div>
            <p class="text-xs text-[#526865]">
              {{
                tr(
                  `ตัดช่องว่าง/ซ้ำ ${cards.dataQuality.autoCleanedCount} · รายงาน ${cards.dataQuality.warningCount}`,
                  `Auto-cleaned ${cards.dataQuality.autoCleanedCount} · Warnings ${cards.dataQuality.warningCount}`,
                )
              }}
            </p>
          </template>
        </div>
      </article>

      <!-- CARD 3 — Academic Resources (Three clearly separated labeled numeric values + subtle purple accent) -->
      <article class="dash-metric-card flex h-full flex-col justify-between rounded-2xl border border-[#DEE8E5] bg-white p-5">
        <div class="flex items-start justify-between gap-3">
          <p class="text-[13px] font-semibold text-[#526865]">
            {{ tr('ข้อมูลการสอน', 'Academic Resources') }}
          </p>
          <span class="dash-purple-tile inline-flex size-10 shrink-0 items-center justify-center rounded-xl">
            <Users class="size-5" aria-hidden="true" />
          </span>
        </div>

        <div class="mt-3 space-y-2.5">
          <template v-if="cards.academicResources.hasAnyData">
            <div class="grid grid-cols-3 gap-2">
              <div>
                <p class="text-[22px] font-bold leading-none tabular-nums tracking-tight text-[#102F2C] sm:text-[24px]">
                  {{ cards.academicResources.groups.toLocaleString() }}
                </p>
                <p class="mt-1 text-xs font-medium text-[#526865]">{{ tr('กลุ่ม', 'Groups') }}</p>
              </div>
              <div class="border-l border-[#DEE8E5] pl-2.5">
                <p class="text-[22px] font-bold leading-none tabular-nums tracking-tight text-[#102F2C] sm:text-[24px]">
                  {{ cards.academicResources.teachers.toLocaleString() }}
                </p>
                <p class="mt-1 text-xs font-medium text-[#526865]">{{ tr('ครู', 'Teachers') }}</p>
              </div>
              <div class="border-l border-[#DEE8E5] pl-2.5">
                <p class="text-[22px] font-bold leading-none tabular-nums tracking-tight text-[#102F2C] sm:text-[24px]">
                  {{ cards.academicResources.rooms.toLocaleString() }}
                </p>
                <p class="mt-1 text-xs font-medium text-[#526865]">{{ tr('ห้อง', 'Rooms') }}</p>
              </div>
            </div>

            <p class="text-xs text-[#526865]">
              {{
                tr(
                  `ลงทะเบียน ${cards.academicResources.sections.toLocaleString()} ตอนเรียน · ${cards.academicResources.subjects.toLocaleString()} วิชา`,
                  `${cards.academicResources.sections.toLocaleString()} sections · ${cards.academicResources.subjects.toLocaleString()} subjects`,
                )
              }}
            </p>
          </template>

          <template v-else>
            <p class="text-[20px] font-bold leading-snug text-slate-500">
              {{ tr('ยังไม่มีข้อมูล', 'No data yet') }}
            </p>
            <p class="text-xs text-[#526865]">
              {{ tr('แสดงจำนวนกลุ่มเรียน ครู และห้องเรียนหลังนำเข้า', 'Shows groups, teachers, and rooms after import') }}
            </p>
          </template>
        </div>
      </article>

      <!-- CARD 4 — Scheduling Results (Actual teaching periods, NOT blocks; honest empty state) -->
      <article class="dash-metric-card flex h-full flex-col justify-between rounded-2xl border border-[#DEE8E5] bg-white p-5">
        <div class="flex items-start justify-between gap-3">
          <p class="text-[13px] font-semibold text-[#526865]">
            {{ tr('ผลจัดตาราง', 'Scheduling Results') }}
          </p>
          <span
            class="inline-flex size-10 shrink-0 items-center justify-center rounded-xl"
            :class="scheduleVisual.tileClass"
          >
            <CalendarCheck2 class="size-5" aria-hidden="true" />
          </span>
        </div>

        <div class="mt-3 space-y-2">
          <template v-if="cards.schedulingResults.hasSchedule">
            <div class="flex items-baseline gap-1.5">
              <span
                class="text-[28px] font-bold leading-none tabular-nums tracking-tight sm:text-[30px]"
                :class="scheduleVisual.valueClass"
              >
                {{ cards.schedulingResults.scheduledPeriods.toLocaleString() }}
              </span>
              <span class="text-sm font-semibold text-[#526865]">{{ tr('คาบ', 'periods') }}</span>
            </div>

            <p class="text-xs text-[#526865]">
              <template v-if="cards.schedulingResults.roomUtilizationPercent !== null">
                {{
                  tr(
                    `ใช้ห้อง ${cards.schedulingResults.roomUtilizationPercent.toFixed(1)}% · ขัดแย้ง ${cards.schedulingResults.conflicts}`,
                    `Rooms ${cards.schedulingResults.roomUtilizationPercent.toFixed(1)}% · Conflicts ${cards.schedulingResults.conflicts}`,
                  )
                }}
              </template>
              <template v-else>
                {{
                  tr(
                    `${cards.schedulingResults.scheduledBlocks} ช่วงเรียน · ขัดแย้ง ${cards.schedulingResults.conflicts}`,
                    `${cards.schedulingResults.scheduledBlocks} blocks · Conflicts ${cards.schedulingResults.conflicts}`,
                  )
                }}
              </template>
            </p>
          </template>

          <template v-else>
            <p class="text-[20px] font-bold leading-snug tracking-tight text-slate-600 sm:text-[22px]">
              {{
                cards.schedulingResults.jobStatus === 'running'
                  ? tr('กำลังจัดตาราง...', 'Generating...')
                  : tr('ยังไม่ได้จัดตาราง', 'Not scheduled yet')
              }}
            </p>
            <p class="text-xs text-[#526865]">
              {{
                cards.schedulingResults.jobStatus === 'failed'
                  ? tr('การจัดตารางครั้งล่าสุดไม่สำเร็จ', 'Latest scheduling run did not succeed')
                  : tr('แสดงจำนวนคาบและอัตราใช้ห้องหลังจัดตาราง', 'Shows scheduled periods and utilization once generated')
              }}
            </p>
          </template>
        </div>
      </article>
    </template>
  </section>
</template>

<style>
.dash-metric-card {
  box-shadow: 0 1px 3px rgba(16, 47, 44, 0.04);
}

.dash-bar-track {
  background-color: #e6efec;
}

.dash-purple-tile {
  background-color: #f3e8ff;
  color: #6d28d9;
}

:root[data-theme="dark"] .dash-metric-card {
  background-color: #13201d;
  border-color: #273c37;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

:root[data-theme="dark"] .dash-metric-card .text-\[\#102F2C\] {
  color: #f1f5f9;
}

:root[data-theme="dark"] .dash-metric-card .text-\[\#526865\] {
  color: #94a3b8;
}

:root[data-theme="dark"] .dash-metric-card .border-\[\#DEE8E5\] {
  border-color: #273c37;
}

:root[data-theme="dark"] .dash-bar-track {
  background-color: #213530;
}

:root[data-theme="dark"] .dash-purple-tile {
  background-color: rgba(139, 92, 246, 0.18);
  color: #c4b5fd;
}
</style>
