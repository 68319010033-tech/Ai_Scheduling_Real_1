<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bot,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Download,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Trophy,
  Upload,
  Zap,
} from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { buildSchedulingContext, runProactiveDiagnostics } from '../lib/diagnostics'
import { tr } from '../lib/preferences'
import { CANONICAL_DAYS, HARD_RULES, SOFT_RULES } from '../lib/schema'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const showSeedPopover = ref(false)
const showAllHardRules = ref(false)

// Custom Constraint Builder state
const ccType = ref('pin_section') // 'pin_section' | 'block_teacher' | 'block_group'
const ccLabel = ref('')
const ccSectionId = ref('')
const ccMeetingNo = ref(1)
const ccTeacherId = ref('')
const ccGroupId = ref('')
const ccDay = ref('จันทร์')
const ccPeriod = ref(1)
const ccRoomId = ref('')

const ctx = computed(() => buildSchedulingContext(dataset.tables))

const selectedSectionObj = computed(() => ctx.value.sectionMap.get(ccSectionId.value) || null)

const selectedSectionMeetingsCount = computed(() =>
  Math.max(1, selectedSectionObj.value?.blocks?.length || 1),
)

watch(ccSectionId, () => {
  ccMeetingNo.value = 1
  ccRoomId.value = ''
})

// Proactive diagnostics for currently enabled constraints
const diagnostics = computed(() => {
  if (!dataset.isCoreInputReady) return null
  return runProactiveDiagnostics(dataset.tables, schedule.customConstraints, schedule.softConfig)
})

// Live draft pre-check BEFORE adding a custom constraint ("ถ้าเพิ่มเงื่อนไขนี้ จะขัดกับอะไร")
const draftConstraint = computed(() => {
  const id = '__draft__'
  if (ccType.value === 'pin_section') {
    if (!ccSectionId.value) return null
    const sec = selectedSectionObj.value
    return {
      id,
      enabled: true,
      type: 'pin_section',
      label: ccLabel.value.trim() || tr(`ปักหมุด ${ccSectionId.value}`, `Pin ${ccSectionId.value}`),
      section_id: ccSectionId.value,
      meeting_no: Number(ccMeetingNo.value) || 1,
      day: ccDay.value,
      start_period: Number(ccPeriod.value) || 1,
      room_id: ccRoomId.value || '',
      length: sec?.blocks?.[(Number(ccMeetingNo.value) || 1) - 1] || 1,
    }
  }
  if (ccType.value === 'block_teacher') {
    if (!ccTeacherId.value) return null
    return {
      id,
      enabled: true,
      type: 'block_teacher',
      label: ccLabel.value.trim() || tr(`ล็อกครู ${ccTeacherId.value}`, `Block ${ccTeacherId.value}`),
      teacher_id: ccTeacherId.value,
      day: ccDay.value,
      period: Number(ccPeriod.value) || 1,
    }
  }
  if (ccType.value === 'block_group') {
    if (!ccGroupId.value) return null
    return {
      id,
      enabled: true,
      type: 'block_group',
      label: ccLabel.value.trim() || tr(`ล็อกกลุ่ม ${ccGroupId.value}`, `Block ${ccGroupId.value}`),
      group_id: ccGroupId.value,
      day: ccDay.value,
      period: Number(ccPeriod.value) || 1,
    }
  }
  return null
})

const draftCheck = computed(() => {
  if (!dataset.isCoreInputReady || !draftConstraint.value) return null
  const res = runProactiveDiagnostics(
    dataset.tables,
    [...schedule.customConstraints, draftConstraint.value],
    schedule.softConfig,
  )
  return res.customBadges.__draft__ || null
})

function handleAddCustomConstraint() {
  if (!draftConstraint.value) return
  const payload = { ...draftConstraint.value }
  delete payload.id
  schedule.addCustomConstraint(payload)
  ccLabel.value = ''
}

function describeCustomConstraint(c) {
  if (c.type === 'pin_section') {
    const roomPart = c.room_id ? ` • ห้อง ${c.room_id}` : ''
    return tr(
      `ปักหมุด ${c.section_id} ช่วงที่ ${c.meeting_no || 1} → วัน${c.day} เริ่มคาบ ${c.start_period}${roomPart}`,
      `Pin ${c.section_id} #${c.meeting_no || 1} → ${c.day} P${c.start_period}${roomPart}`,
    )
  }
  if (c.type === 'block_teacher') {
    return tr(
      `ห้ามครู ${c.teacher_id} สอนวัน${c.day} คาบ ${c.period}`,
      `Block teacher ${c.teacher_id} on ${c.day} P${c.period}`,
    )
  }
  return tr(
    `ห้ามกลุ่ม ${c.group_id} เรียนวัน${c.day} คาบ ${c.period}`,
    `Block group ${c.group_id} on ${c.day} P${c.period}`,
  )
}

const liveSteps = computed(() => [
  { idx: 0, label: tr('1. โหลดและตรวจสอบข้อมูล', '1. Load & Check') },
  { idx: 1, label: tr('2. ใช้เงื่อนไข H1–H12 & Custom', '2. Apply Rules') },
  { idx: 2, label: tr('3. สร้างโมเดลช่วงเวลาและห้อง', '3. Build Model') },
  { idx: 3, label: tr('4. จัดวางและปรับแก้การชน', '4. Solve & Repair') },
  { idx: 4, label: tr('5. ตรวจสอบกฎทั้งหมด (Audit)', '5. Audit Results') },
  { idx: 5, label: tr('6. สรุปผลพร้อมเปิดดูตาราง', '6. Finalize') },
])

const formattedClock = computed(() => {
  const sec = schedule.elapsedMs / 1000
  const mins = Math.floor(sec / 60)
  const rem = (sec % 60).toFixed(1).padStart(4, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
})

const solverStatusInfo = computed(() => {
  if (schedule.jobStatus === 'running') {
    return { code: 'RUNNING', tone: 'bg-sky-50 text-sky-700 border-sky-200', titleTh: 'กำลังจัดตารางสอน...', titleEn: 'Solving...' }
  }
  if (schedule.jobStatus === 'cancelled') {
    return { code: 'CANCELLED', tone: 'bg-slate-100 text-slate-700 border-slate-200', titleTh: 'ยกเลิกการทำงานแล้ว', titleEn: 'Cancelled' }
  }
  if (schedule.lastEngineError === 'TIMEOUT') {
    return { code: 'TIMEOUT', tone: 'bg-amber-50 text-amber-800 border-amber-200', titleTh: 'เซิร์ฟเวอร์เกินเวลาที่กำหนด — กดใช้ตัวจัดตารางบนเบราว์เซอร์ได้ทันที', titleEn: 'Server timed out — try Fast Browser Fallback' }
  }
  const st = schedule.activeSchedule?.status || (schedule.jobStatus === 'failed' ? 'INFEASIBLE' : '')
  if (st === 'OPTIMAL') {
    return { code: 'OPTIMAL', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200', titleTh: 'สมบูรณ์แบบ — 0 ข้อขัดแย้งและคะแนนปรับ S1–S3 เป็น 0', titleEn: 'Optimal — 0 hard conflicts & 0 soft penalty' }
  }
  if (st === 'FEASIBLE') {
    return { code: 'FEASIBLE', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200', titleTh: 'สำเร็จ 100% — ผ่านข้อบังคับ H1–H12 ครบทุกข้อโดยไม่มีคาบชน', titleEn: 'Feasible — 100% conflict-free under H1–H12' }
  }
  if (st === 'PARTIAL') {
    return { code: 'PARTIAL', tone: 'bg-amber-50 text-amber-900 border-amber-200', titleTh: 'จัดได้บางส่วน — มีบางตอนเรียนที่ยังไม่สามารถวางลงตารางได้ (ดูสาเหตุด้านล่าง)', titleEn: 'Partial — some sections could not be placed (see causes below)' }
  }
  if (st === 'INFEASIBLE') {
    return { code: 'INFEASIBLE', tone: 'bg-red-50 text-red-800 border-red-200', titleTh: 'จัดตารางไม่ได้ — เงื่อนไขขัดแย้งกันในเชิงคณิตศาสตร์ (ดูสาเหตุและวิธีแก้ด้านล่าง)', titleEn: 'Infeasible — conflicting constraints detected (see root causes below)' }
  }
  return null
})

const strategyOptions = computed(() => [
  {
    id: 'agentic',
    name: 'Agentic AI',
    desc: tr('MRV + แก้การชน + ปรับสมดุล S1–S3 หลายรอบ (แนะนำ)', 'MRV + repair + multi-pass S1–S3 optimization (Recommended)'),
  },
  {
    id: 'csp',
    name: 'CSP Solver',
    desc: tr('เน้นผ่านกฎ Hard H1–H12 ด้วยการสลับแก้การชน (MRV + Repair)', 'Constraint satisfaction focused on 0 hard conflicts'),
  },
  {
    id: 'greedy',
    name: 'Greedy Baseline',
    desc: tr('วางแบบเร็วพื้นฐาน ไม่ปรับแก้การชน/ไม่ปรับ S1–S3 (ไว้เทียบผล)', 'Fast baseline without repair or soft optimization'),
  },
])

function formatStrategyLabel(id) {
  if (id === 'agentic') return 'Agentic AI'
  if (id === 'csp') return 'CSP Solver'
  return 'Greedy Baseline'
}

function ruleBadgeStyle(status) {
  if (status === 'conflict') return 'bg-red-50 text-red-700 border border-red-200'
  if (status === 'tight') return 'bg-amber-50 text-amber-800 border border-amber-200'
  return 'bg-emerald-50 text-primary-700 border border-emerald-200'
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  if (ctx.value.sections.length > 0 && !ccSectionId.value) {
    ccSectionId.value = ctx.value.sections[0].section_id
  }
  if (ctx.value.teachers.length > 0 && !ccTeacherId.value) {
    ccTeacherId.value = ctx.value.teachers[0].teacher_id
  }
  if (ctx.value.groups.length > 0 && !ccGroupId.value) {
    ccGroupId.value = ctx.value.groups[0].group_id
  }
})
</script>

<template>
  <div class="workspace space-y-5">
    <WorkflowHeader
      :title="tr('3. จัดตารางสอนอัตโนมัติ (H1–H12, S1–S3 & เงื่อนไขกำหนดเอง)', '3. Automated Schedule Generator (H1–H12, S1–S3 & Custom Rules)')"
      :description="tr('ตรวจสอบความขัดแย้งระหว่างเงื่อนไขล่วงหน้า เพิ่มเงื่อนไขกำหนดเอง ปรับน้ำหนักคะแนน S1–S3 และติดตามการทำงานสด 6 ขั้นตอน', 'Check rule compatibility proactively, add custom constraints, tune S1–S3 weights, and monitor live 6-step execution.')"
    />

    <!-- Empty State Guard -->
    <section v-if="!dataset.isCoreInputReady" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Upload class="size-6" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ชุดข้อมูล 9 ตารางยังไม่พร้อมจัดตาราง', '9-table dataset is not ready yet') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณานำเข้าและตรวจสอบข้อมูลทั้ง 9 ตารางให้เรียบร้อยก่อนเริ่มจัดตารางสอน', 'Please import and validate all 9 tables before running schedule generation.') }}
      </p>
      <div class="mt-5 flex justify-center gap-2">
        <RouterLink to="/upload" class="btn">
          <Upload class="size-4" />
          <span>{{ tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Proactive Pre-Check Diagnostics Alert Banner -->
      <section
        v-if="diagnostics"
        role="status"
        aria-live="polite"
        class="card space-y-3"
        :class="
          diagnostics.overallStatus === 'conflict'
            ? 'border-red-300 bg-red-50'
            : diagnostics.overallStatus === 'tight'
              ? 'border-amber-300 bg-amber-50'
              : 'border-emerald-200 bg-emerald-50'
        "
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <ShieldAlert v-if="diagnostics.overallStatus === 'conflict'" class="mt-0.5 size-6 shrink-0 text-red-600" />
            <AlertTriangle v-else-if="diagnostics.overallStatus === 'tight'" class="mt-0.5 size-6 shrink-0 text-amber-700" />
            <ShieldCheck v-else class="mt-0.5 size-6 shrink-0 text-primary-700" />
            <div>
              <h2
                class="text-base font-bold"
                :class="
                  diagnostics.overallStatus === 'conflict'
                    ? 'text-red-900'
                    : diagnostics.overallStatus === 'tight'
                      ? 'text-amber-900'
                      : 'text-primary-900'
                "
              >
                {{
                  diagnostics.overallStatus === 'conflict'
                    ? tr(`ตรวจพบข้อขัดแย้งล่วงหน้า ${diagnostics.blockers.length} ข้อ — จัดตารางไม่ได้จนกว่าจะแก้ไข`, `${diagnostics.blockers.length} proactive conflict(s) detected — cannot solve until resolved`)
                    : diagnostics.overallStatus === 'tight'
                      ? tr(`ตรวจพบจุดแน่นล่วงหน้า ${diagnostics.warnings.length} ข้อ — สามารถจัดได้แต่ทรัพยากรตึงตัว`, `${diagnostics.warnings.length} tight capacity warning(s) detected`)
                      : tr('ตรวจความพร้อมล่วงหน้าผ่าน 100% — เงื่อนไข H1–H12, S1–S3 และเงื่อนไขกำหนดเองสอดคล้องกันทั้งหมด', 'Proactive pre-check passed 100% — H1–H12, S1–S3, and custom constraints are compatible')
                }}
              </h2>
              <p class="mt-0.5 text-xs text-slate-700">
                {{
                  tr(
                    `รวม ${diagnostics.stats.totalSections} ตอนเรียน (${diagnostics.stats.totalMeetings} ช่วงเรียน • ${diagnostics.stats.totalWeeklyPeriods} คาบ/สัปดาห์) • นศ. ข้ามกลุ่มที่ต้องตรวจ H4: ${diagnostics.stats.trackedExtraStudents} คน`,
                    `${diagnostics.stats.totalSections} sections (${diagnostics.stats.totalMeetings} blocks • ${diagnostics.stats.totalWeeklyPeriods} periods/wk) • H4 tracked retake students: ${diagnostics.stats.trackedExtraStudents}`,
                  )
                }}
              </p>
            </div>
          </div>
        </div>

        <!-- Proactive Blocker Details with Exact Conflicting Rule Chips & 1-Click Fix -->
        <div v-if="diagnostics.blockers.length > 0" class="space-y-2">
          <div
            v-for="(b, idx) in diagnostics.blockers"
            :key="idx"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-white p-3 text-xs"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  v-for="rId in b.conflictsWith"
                  :key="rId"
                  class="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
                >
                  {{ tr(`ขัดกับ ${rId}`, `Conflicts ${rId}`) }}
                </span>
                <span class="font-bold text-red-900">{{ tr(b.titleTh, b.titleEn) }}</span>
              </div>
              <p class="mt-1 text-slate-700">{{ tr(b.detailTh, b.detailEn) }}</p>
            </div>
            <button
              v-if="b.constraintId"
              type="button"
              class="btn-ghost min-h-8 shrink-0 border-red-200 px-3 py-1 text-xs text-red-700 hover:bg-red-50"
              @click="schedule.toggleCustomConstraint(b.constraintId)"
            >
              {{ tr('ปิดเงื่อนไขกำหนดเองนี้', 'Disable Custom Rule') }}
            </button>
          </div>
        </div>

        <!-- Proactive Warnings -->
        <div v-if="diagnostics.warnings.length > 0" class="space-y-1.5">
          <div
            v-for="(w, idx) in diagnostics.warnings"
            :key="idx"
            class="rounded-xl border border-amber-200 bg-white p-2.5 text-xs"
          >
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-for="rId in w.conflictsWith"
                :key="rId"
                class="rounded bg-amber-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
              >
                {{ rId }}
              </span>
              <span class="font-bold text-amber-900">{{ tr(w.titleTh, w.titleEn) }}</span>
            </div>
            <p class="mt-0.5 text-slate-700">{{ tr(w.detailTh, w.detailEn) }}</p>
          </div>
        </div>

        <!-- Room Type Utilization Bars -->
        <div v-if="diagnostics.roomUtilization.length > 0" class="grid gap-2 pt-1 sm:grid-cols-2 lg:grid-cols-5">
          <div
            v-for="ru in diagnostics.roomUtilization"
            :key="ru.roomType"
            class="rounded-xl border border-slate-200 bg-white p-2.5 text-xs"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="truncate font-mono font-bold text-slate-800">{{ ru.roomType }}</span>
              <span
                class="tabular-nums font-bold"
                :class="ru.percent > 100 ? 'text-red-600' : ru.percent >= 85 ? 'text-amber-700' : 'text-primary-700'"
              >
                {{ ru.percent > 900 ? 'N/A' : `${ru.percent}%` }}
              </span>
            </div>
            <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div
                class="h-full rounded-full transition-all"
                :class="ru.percent > 100 ? 'bg-red-600' : ru.percent >= 85 ? 'bg-amber-500' : 'bg-primary-600'"
                :style="{ width: `${Math.min(100, ru.percent)}%` }"
              />
            </div>
            <p class="mt-1 text-[11px] tabular-nums text-slate-500">
              {{ tr(`${ru.requiredPeriods}/${ru.capacityPeriods} คาบ (${ru.roomsCount} ห้อง)`, `${ru.requiredPeriods}/${ru.capacityPeriods}p (${ru.roomsCount} rooms)`) }}
            </p>
          </div>
        </div>
      </section>

      <!-- Unified Full-Width Command & Live Execution Console -->
      <section class="card space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="icon-tile">
              <Cpu class="size-5" />
            </div>
            <div>
              <p class="section-label">{{ tr('LIVE EXECUTION CONSOLE', 'LIVE EXECUTION CONSOLE') }}</p>
              <h2 class="text-lg font-bold">{{ tr('แผงควบคุมและติดตามการจัดตารางสอนสด', 'Command & Live Solver Monitor') }}</h2>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <!-- Collapsible Seed Popover Toggle -->
            <button
              type="button"
              class="btn-ghost min-h-10 px-3 py-2 text-xs"
              @click="showSeedPopover = !showSeedPopover"
            >
              <Settings2 class="size-4" />
              <span>Seed: {{ schedule.seedValue }} ({{ schedule.seedMode }})</span>
            </button>

            <button
              v-if="schedule.jobStatus === 'running'"
              type="button"
              class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700"
              @click="schedule.cancelActiveJob()"
            >
              <Square class="size-4" />
              <span>{{ tr('ยกเลิกการจัดตาราง', 'Cancel Job') }}</span>
            </button>

            <button
              v-else
              type="button"
              class="btn min-h-11 px-5"
              @click="schedule.runGeneration()"
            >
              <Play class="size-4" />
              <span>{{ schedule.activeSchedule ? tr('จัดตารางใหม่อีกครั้ง', 'Regenerate Schedule') : tr('เริ่มจัดตารางสอน', 'Generate Schedule') }}</span>
            </button>
          </div>
        </div>

        <!-- Strategy Selector (Agentic / CSP / Greedy) + Time Limit -->
        <div class="grid gap-2.5 sm:grid-cols-3">
          <button
            v-for="opt in strategyOptions"
            :key="opt.id"
            type="button"
            class="cursor-pointer rounded-xl border p-3 text-left transition-colors"
            :class="
              schedule.strategy === opt.id
                ? 'border-primary-700 bg-emerald-50 text-primary-900'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            "
            @click="schedule.strategy = opt.id; schedule.persistConfig()"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold">{{ opt.name }}</span>
              <span
                v-if="schedule.strategy === opt.id"
                class="rounded-full bg-primary-700 px-2 py-0.5 text-[10px] font-bold text-white"
              >
                {{ tr('เลือกอยู่', 'Active') }}
              </span>
            </div>
            <p class="mt-1 text-[11px] opacity-85">{{ opt.desc }}</p>
          </button>
        </div>

        <!-- Collapsible Seed / Time Limit Controls -->
        <div v-if="showSeedPopover" class="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
          <div>
            <label for="seed-mode" class="mb-1 block font-semibold text-slate-700">{{ tr('โหมด Seed', 'Seed Mode') }}</label>
            <select
              id="seed-mode"
              v-model="schedule.seedMode"
              class="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              @change="schedule.persistConfig()"
            >
              <option value="fixed">{{ tr('Fixed (คงที่ ซ้ำผลเดิมได้)', 'Fixed (Reproducible)') }}</option>
              <option value="roll">{{ tr('Roll (+1 ทุกรอบที่รัน)', 'Roll (+1 each run)') }}</option>
              <option value="random">{{ tr('Random (สุ่มใหม่ทุกรอบ)', 'Random (New each run)') }}</option>
            </select>
          </div>
          <div>
            <label for="seed-val" class="mb-1 block font-semibold text-slate-700">{{ tr('ค่า Seed (ค่าเริ่มต้น 2026)', 'Seed Value (Default 2026)') }}</label>
            <input
              id="seed-val"
              v-model.number="schedule.seedValue"
              type="number"
              class="min-h-9 w-32 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
              @change="schedule.persistConfig()"
            />
          </div>
          <div>
            <label for="time-limit" class="mb-1 block font-semibold text-slate-700">{{ tr('จำกัดเวลา (วินาที)', 'Time Limit (sec)') }}</label>
            <input
              id="time-limit"
              v-model.number="schedule.timeLimitSec"
              type="number"
              min="3"
              max="60"
              class="min-h-9 w-24 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
              @change="schedule.persistConfig()"
            />
          </div>
          <p class="text-slate-600">
            {{ tr('รองรับ POST /api/jobs (Backend :4000) และ Browser Fallback อัตโนมัติ', 'Supports POST /api/jobs (Backend :4000) and fast Browser Fallback.') }}
          </p>
        </div>

        <!-- Stale Rules Change Notice -->
        <div
          v-if="schedule.rulesChangedSinceRun && schedule.hasValidResult"
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
        >
          <span>{{ tr('มีการปรับเงื่อนไขหรือแก้ไขข้อมูลหลังจากจัดตารางล่าสุด ผลตารางเดิมอาจยังใช้เงื่อนไขชุดก่อนหน้า', 'Rules or data changed since the last run — displayed schedule still reflects earlier rules.') }}</span>
          <button type="button" class="btn min-h-8 px-3 py-1 text-xs" @click="schedule.runGeneration()">
            <RefreshCw class="size-3.5" />
            <span>{{ tr('รันใหม่ด้วยเงื่อนไขล่าสุด', 'Re-run with Latest Rules') }}</span>
          </button>
        </div>

        <!-- 6-Step Live Stepper + Elapsed Clock -->
        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="solverStatusInfo"
                class="status-chip border"
                :class="solverStatusInfo.tone"
              >
                <span class="font-mono font-bold">{{ solverStatusInfo.code }}</span>
                <span>• {{ tr(solverStatusInfo.titleTh, solverStatusInfo.titleEn) }}</span>
              </span>
              <span v-else class="status-chip bg-slate-100 text-slate-600">
                {{ tr('พร้อมเริ่มทำงาน — กดปุ่ม "เริ่มจัดตารางสอน" ด้านบน', 'Idle — click Generate Schedule above') }}
              </span>
            </div>

            <div class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-bold tabular-nums text-primary-900">
              <Clock class="size-3.5 text-primary-700" />
              <span>{{ formattedClock }}</span>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <div
              v-for="st in liveSteps"
              :key="st.idx"
              class="rounded-xl border px-3 py-2 text-xs font-semibold transition-colors"
              :class="
                schedule.currentStep > st.idx || (schedule.currentStep === st.idx && schedule.jobStatus === 'succeeded')
                  ? 'border-emerald-300 bg-emerald-50 text-primary-900'
                  : schedule.currentStep === st.idx && schedule.jobStatus === 'running'
                    ? 'border-primary-600 bg-primary-700 text-white'
                    : 'border-slate-200 bg-white text-slate-500'
              "
            >
              {{ st.label }}
            </div>
          </div>

          <!-- Live Activity Feed -->
          <div v-if="schedule.activityFeed.length > 0" class="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-xs">
            <div v-for="(item, idx) in schedule.activityFeed" :key="idx" class="flex items-start gap-2">
              <span class="shrink-0 font-mono text-[11px] text-slate-400">{{ item.time }}</span>
              <span class="text-slate-700">{{ tr(item.messageTh, item.messageEn) }}</span>
            </div>
          </div>

          <!-- Agent Reasoning Trace (agentTrace) -->
          <div
            v-if="(schedule.agentTrace?.length || schedule.activeSchedule?.agentTrace?.length) > 0"
            class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs space-y-1.5"
          >
            <div class="flex items-center gap-1.5 font-bold text-primary-900">
              <Bot class="size-4 text-primary-700" />
              <span>{{ tr('ลำดับการตัดสินใจของตัวจัดตาราง (Agent Trace)', 'Solver Reasoning Trace (agentTrace)') }}</span>
            </div>
            <ol class="space-y-1">
              <li
                v-for="(step, idx) in schedule.agentTrace.length ? schedule.agentTrace : schedule.activeSchedule.agentTrace"
                :key="idx"
                class="flex flex-wrap items-baseline gap-2 text-slate-700"
              >
                <span class="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-primary-700">
                  {{ step.phase || `step-${idx + 1}` }}
                </span>
                <span v-if="step.elapsedMs !== undefined" class="font-mono text-[10px] text-slate-500">
                  {{ step.elapsedMs }}ms
                </span>
                <span>{{ tr(step.actionTh || step.message || JSON.stringify(step), step.actionEn || step.message || JSON.stringify(step)) }}</span>
              </li>
            </ol>
          </div>
        </div>

        <!-- Timeout 1-Click Local Browser Fallback CTA -->
        <div
          v-if="schedule.lastEngineError === 'TIMEOUT'"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs"
        >
          <div>
            <p class="font-bold text-amber-900">
              {{ tr('เซิร์ฟเวอร์ใช้เวลาเกินกำหนด (TIMEOUT)', 'Server solver timed out (TIMEOUT)') }}
            </p>
            <p class="mt-0.5 text-amber-800">
              {{ tr('สามารถกดใช้ตัวจัดตารางด่วนบนเบราว์เซอร์ (Browser Fallback) เพื่อสร้างตารางได้ทันที', 'Run the fast in-browser solver immediately as a fallback.') }}
            </p>
          </div>
          <button type="button" class="btn min-h-9 px-4 py-1.5 text-xs" @click="schedule.runGeneration({ forceLocal: true })">
            <Zap class="size-4" />
            <span>{{ tr('จัดตารางด่วนในเบราว์เซอร์', 'Run Fast Browser Fallback') }}</span>
          </button>
        </div>

        <!-- Root-Cause Failure Panel ("จัดตารางไม่ได้เพราะอะไร") -->
        <div
          v-if="schedule.lastFailureReasons.length > 0"
          role="alert"
          class="space-y-3 rounded-2xl border border-red-300 bg-red-50 p-4"
        >
          <div class="flex items-center gap-2">
            <AlertCircle class="size-5 shrink-0 text-red-600" />
            <div>
              <h3 class="text-sm font-bold text-red-900">
                {{ tr(`วิเคราะห์สาเหตุที่จัดตารางไม่ได้ (${schedule.lastFailureReasons.length} รายการ)`, `Root-Cause Failure Diagnosis (${schedule.lastFailureReasons.length} item(s))`) }}
              </h3>
              <p class="text-xs text-red-800">
                {{ tr('ตรวจสอบเงื่อนไขที่ขัดแย้งหรือคอขวดด้านล่าง จากนั้นปิดเงื่อนไขที่ชนกันหรือปรับข้อมูลแล้วกดจัดตารางใหม่', 'Review the conflicting rules or bottlenecks below, disable conflicting custom rules or adjust data, then retry.') }}
              </p>
            </div>
          </div>

          <div class="max-h-64 space-y-2 overflow-y-auto pr-1">
            <div
              v-for="(reason, idx) in schedule.lastFailureReasons"
              :key="idx"
              class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-white p-3 text-xs"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-for="rId in reason.conflictsWith || []"
                    :key="rId"
                    class="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
                  >
                    {{ rId }}
                  </span>
                  <span class="font-bold text-red-900">{{ tr(reason.titleTh, reason.titleEn) }}</span>
                </div>
                <p class="mt-1 text-slate-700">{{ tr(reason.detailTh, reason.detailEn) }}</p>
              </div>
              <button
                v-if="reason.constraintId"
                type="button"
                class="btn-ghost min-h-8 shrink-0 border-red-200 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50"
                @click="schedule.toggleCustomConstraint(reason.constraintId)"
              >
                {{ tr('ปิดเงื่อนไขนี้', 'Disable Rule') }}
              </button>
            </div>
          </div>
        </div>

        <!-- Result KPI Strip & CTAs (STRICTLY hidden while running, failed, or cancelled!) -->
        <div
          v-if="schedule.hasValidResult"
          class="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-300 bg-emerald-50 p-4"
        >
          <div class="flex flex-wrap items-center gap-4 text-xs">
            <div>
              <p class="text-slate-500">{{ tr('จัดลงตารางได้', 'Placed Blocks') }}</p>
              <p class="text-lg font-bold tabular-nums text-primary-900">
                {{ schedule.activeSchedule.entries.length }} / {{ diagnostics?.stats.totalMeetings }}
              </p>
            </div>
            <div>
              <p class="text-slate-500">{{ tr('ละเมิด Hard (H1–H12)', 'Hard Violations') }}</p>
              <p
                class="text-lg font-bold tabular-nums"
                :class="schedule.activeSchedule.audit.totalHardViolations === 0 ? 'text-emerald-700' : 'text-red-600'"
              >
                {{ schedule.activeSchedule.audit.totalHardViolations }}
              </p>
            </div>
            <div>
              <p class="text-slate-500">{{ tr('คาบว่างคั่น (S1)', 'Group Gaps (S1)') }}</p>
              <p class="text-lg font-bold tabular-nums text-primary-900">
                {{ schedule.activeSchedule.audit.metrics.s1Gaps }}
              </p>
            </div>
            <div>
              <p class="text-slate-500">{{ tr('สมดุลครู (S2) • เกิน 7 คาบ (S3)', 'Teacher S2 • Over-7 S3') }}</p>
              <p class="text-lg font-bold tabular-nums text-primary-900">
                {{ schedule.activeSchedule.audit.metrics.s2Imbalance }} • {{ schedule.activeSchedule.audit.metrics.s3Over7Days }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <RouterLink to="/timetable" class="btn">
              <CalendarRange class="size-4" />
              <span>{{ tr('เปิดดูและปรับแก้ตารางสอน', 'Open Timetable') }}</span>
              <ArrowRight class="size-4" />
            </RouterLink>
            <RouterLink to="/export" class="btn-ghost">
              <Download class="size-4" />
              <span>{{ tr('ส่งออกเอกสาร', 'Export') }}</span>
            </RouterLink>
          </div>
        </div>
      </section>

      <!-- Benchmark Compare Panel (AI Agentic vs CSP vs Greedy for Judges) -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="icon-tile">
              <BarChart3 class="size-5" />
            </div>
            <div>
              <p class="section-label">{{ tr('BENCHMARK COMPARE • สำหรับนำเสนอกรรมการ', 'BENCHMARK COMPARE • AI VS BASELINE') }}</p>
              <h2 class="text-base font-bold">{{ tr('เทียบประสิทธิภาพ AI (Agentic) vs CSP vs Greedy Baseline', 'Compare Agentic AI vs CSP vs Greedy Baseline') }}</h2>
            </div>
          </div>
          <button
            type="button"
            class="btn-ghost min-h-10 px-4 py-2 text-xs"
            :disabled="schedule.benchmarkRunning || schedule.jobStatus === 'running'"
            @click="schedule.runBenchmarkCompare()"
          >
            <Loader2 v-if="schedule.benchmarkRunning" class="size-4 animate-spin" />
            <BarChart3 v-else class="size-4" />
            <span>
              {{
                schedule.benchmarkRunning
                  ? tr('กำลังรันเทียบทั้ง 3 กลยุทธ์...', 'Running 3-strategy benchmark...')
                  : tr('เริ่มเทียบผล 3 กลยุทธ์ (Seed เดียวกัน)', 'Run 3-Strategy Benchmark')
              }}
            </span>
          </button>
        </div>

        <div
          v-if="schedule.benchmarkResult?.comparison"
          class="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-primary-900"
        >
          <Trophy class="size-4 text-amber-600" />
          <span>
            {{
              tr(
                `Agentic AI เทียบ Greedy: คะแนนคุณภาพ +${schedule.benchmarkResult.comparison.qualityScoreGain} • ลดคาบว่าง S1 ลง ${schedule.benchmarkResult.comparison.s1GapReduction} คาบ • ลดการกระจายครู S2 ลง ${schedule.benchmarkResult.comparison.s2SpreadReduction}`,
                `Agentic vs Greedy: Quality +${schedule.benchmarkResult.comparison.qualityScoreGain} • S1 Gaps -${schedule.benchmarkResult.comparison.s1GapReduction} • S2 Spread -${schedule.benchmarkResult.comparison.s2SpreadReduction}`,
              )
            }}
          </span>
        </div>

        <div v-if="schedule.benchmarkResult?.runs?.length" class="overflow-x-auto rounded-xl border border-slate-200">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50">
              <tr class="border-b border-slate-200">
                <th class="px-3 py-2.5 font-bold">{{ tr('กลยุทธ์', 'Strategy') }}</th>
                <th class="px-3 py-2.5 font-bold">{{ tr('สถานะ', 'Status') }}</th>
                <th class="px-3 py-2.5 text-center font-bold">{{ tr('Hard ชน', 'Hard') }}</th>
                <th class="px-3 py-2.5 text-center font-bold">{{ tr('คาบว่าง S1', 'S1 Gaps') }}</th>
                <th class="px-3 py-2.5 text-center font-bold">{{ tr('สมดุลครู S2', 'S2 Load') }}</th>
                <th class="px-3 py-2.5 text-center font-bold">{{ tr('เกิน 7 คาบ S3', 'S3 >7') }}</th>
                <th class="px-3 py-2.5 text-center font-bold">{{ tr('คะแนนปรับ / คุณภาพ', 'Penalty / Quality') }}</th>
                <th class="px-3 py-2.5 text-right font-bold">{{ tr('เวลา (ms)', 'Time (ms)') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr
                v-for="row in schedule.benchmarkResult.runs"
                :key="row.strategy"
                :class="row.strategy === schedule.benchmarkResult.winnerStrategy ? 'bg-emerald-50 font-semibold' : ''"
              >
                <td class="whitespace-nowrap px-3 py-2.5">
                  <div class="inline-flex items-center gap-1.5 font-bold text-primary-900">
                    <Trophy
                      v-if="row.strategy === schedule.benchmarkResult.winnerStrategy"
                      class="size-3.5 text-amber-600"
                    />
                    <span>{{ formatStrategyLabel(row.strategy) }}</span>
                  </div>
                </td>
                <td class="px-3 py-2.5 font-mono text-[11px]">{{ row.status }}</td>
                <td
                  class="px-3 py-2.5 text-center font-bold tabular-nums"
                  :class="row.hardViolations === 0 ? 'text-emerald-700' : 'text-red-600'"
                >
                  {{ row.hardViolations }}
                </td>
                <td class="px-3 py-2.5 text-center tabular-nums">{{ row.s1Gaps }}</td>
                <td class="px-3 py-2.5 text-center tabular-nums">{{ row.s2Imbalance }}</td>
                <td class="px-3 py-2.5 text-center tabular-nums">{{ row.s3Over7Days }}</td>
                <td class="px-3 py-2.5 text-center font-bold tabular-nums text-primary-900">
                  {{ row.softPenalty }}
                  <span v-if="row.qualityScore !== null && row.qualityScore !== undefined" class="ml-1 text-emerald-700">({{ row.qualityScore }}/100)</span>
                </td>
                <td class="px-3 py-2.5 text-right tabular-nums text-slate-600">{{ row.durationMs }} ms</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="text-xs text-slate-500">
          {{ tr('กดปุ่มด้านบนเพื่อเปรียบเทียบคุณภาพและเวลาประมวลผลระหว่าง Greedy, CSP และ Agentic AI ด้วย Seed เดียวกัน', 'Click above to benchmark Greedy, CSP, and Agentic AI side by side on the same seed.') }}
        </p>
      </section>

      <!-- Custom Constraints Section (with Live Pre-Add Conflict Detection!) -->
      <section class="card space-y-4">
        <div>
          <p class="section-label">{{ tr('เงื่อนไขกำหนดเอง (CUSTOM CONSTRAINTS)', 'CUSTOM CONSTRAINTS') }}</p>
          <h2 class="mt-0.5 text-lg font-bold">{{ tr('เพิ่มเงื่อนไขพิเศษพร้อมตรวจการขัดแย้งแบบเรียลไทม์', 'Add Custom Rules with Live Conflict Detection') }}</h2>
          <p class="text-xs text-slate-600">
            {{ tr('ระบบจะตรวจสอบทันทีขณะเลือกค่าว่าเงื่อนไขใหม่ขัดกับ H1–H12 หรือเงื่อนไขกำหนดเองข้ออื่นหรือไม่', 'Instant feedback shows whether a new rule conflicts with H1–H12 or existing custom rules before adding.') }}
          </p>
        </div>

        <!-- Add Custom Constraint Form -->
        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label for="cc-type" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ประเภทเงื่อนไข', 'Constraint Type') }}</label>
              <select id="cc-type" v-model="ccType" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option value="pin_section">{{ tr('ปักหมุดตอนเรียน (วัน/คาบ/ห้อง)', 'Pin Section to Day/Period/Room') }}</option>
                <option value="block_teacher">{{ tr('ล็อกเวลาครูไม่ว่างเพิ่มเติม', 'Block Extra Teacher Slot') }}</option>
                <option value="block_group">{{ tr('ล็อกเวลากลุ่มเรียนเพิ่มเติม', 'Block Extra Group Slot') }}</option>
              </select>
            </div>

            <!-- Target Entity -->
            <div v-if="ccType === 'pin_section'" class="sm:col-span-2">
              <label for="cc-sec" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกตอนเรียน (section_id)', 'Select Section') }}</label>
              <select id="cc-sec" v-model="ccSectionId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option v-for="sec in ctx.sections" :key="sec.section_id" :value="sec.section_id">
                  {{ sec.section_id }} — {{ sec.subject_id }} {{ sec.subject_name }} ({{ sec.teacher_id }} • {{ sec.group_ids.join(';') }} • {{ sec.block_pattern }})
                </option>
              </select>
            </div>

            <div v-else-if="ccType === 'block_teacher'" class="sm:col-span-2">
              <label for="cc-teacher" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกครูผู้สอน', 'Select Teacher') }}</label>
              <select id="cc-teacher" v-model="ccTeacherId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option v-for="t in ctx.teachers" :key="t.teacher_id" :value="t.teacher_id">
                  {{ t.teacher_id }} — {{ t.teacher_name }} ({{ t.department }})
                </option>
              </select>
            </div>

            <div v-else class="sm:col-span-2">
              <label for="cc-group" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกกลุ่มเรียน', 'Select Student Group') }}</label>
              <select id="cc-group" v-model="ccGroupId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option v-for="g in ctx.groups" :key="g.group_id" :value="g.group_id">
                  {{ g.group_id }} — {{ g.group_name }}
                </option>
              </select>
            </div>

            <div>
              <label for="cc-label" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ชื่อ/หมายเหตุเงื่อนไข', 'Rule Name / Note') }}</label>
              <input
                id="cc-label"
                v-model="ccLabel"
                type="text"
                :placeholder="tr('เช่น ประชุมแผนก / ล็อกวิชาหลักเช้าจันทร์', 'e.g. Dept meeting / Morning lab')"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
              />
            </div>
          </div>

          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div v-if="ccType === 'pin_section'">
              <label for="cc-meeting" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ช่วงที่ (meeting_no)', 'Meeting #') }}</label>
              <select id="cc-meeting" v-model.number="ccMeetingNo" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option v-for="n in selectedSectionMeetingsCount" :key="n" :value="n">
                  {{ tr(`ช่วงที่ ${n} (${selectedSectionObj?.blocks?.[n - 1] || 1} คาบ)`, `Meeting #${n} (${selectedSectionObj?.blocks?.[n - 1] || 1}p)`) }}
                </option>
              </select>
            </div>

            <div>
              <label for="cc-day" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('วัน', 'Day') }}</label>
              <select id="cc-day" v-model="ccDay" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option v-for="d in CANONICAL_DAYS" :key="d" :value="d">{{ d }}</option>
              </select>
            </div>

            <div>
              <label for="cc-period" class="mb-1 block text-xs font-semibold text-slate-700">
                {{ ccType === 'pin_section' ? tr('คาบเริ่มต้น (1–8)', 'Start Period (1–8)') : tr('คาบที่ต้องการล็อก (1–8)', 'Period to Block (1–8)') }}
              </label>
              <select id="cc-period" v-model.number="ccPeriod" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option v-for="p in ctx.periods" :key="p" :value="p">
                  {{ tr(`คาบ ${p}`, `Period ${p}`) }}
                </option>
              </select>
            </div>

            <div v-if="ccType === 'pin_section'">
              <label for="cc-room" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ระบุห้อง (ไม่บังคับ)', 'Room (Optional)') }}</label>
              <select id="cc-room" v-model="ccRoomId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs">
                <option value="">{{ tr('ให้ระบบเลือกห้องอัตโนมัติ', 'Auto-assign valid room') }}</option>
                <option v-for="rm in ctx.rooms" :key="rm.room_id" :value="rm.room_id">
                  {{ rm.room_id }} ({{ rm.room_type }} • {{ tr(`จุ ${rm.capacity}`, `cap ${rm.capacity}`) }})
                </option>
              </select>
            </div>

            <div class="flex items-end">
              <button
                type="button"
                class="btn min-h-10 w-full text-xs"
                :disabled="!draftConstraint"
                @click="handleAddCustomConstraint"
              >
                <Plus class="size-4" />
                <span>{{ tr('เพิ่มเงื่อนไขนี้', 'Add Custom Rule') }}</span>
              </button>
            </div>
          </div>

          <!-- Instant Live Conflict Preview BEFORE clicking Add -->
          <div
            v-if="draftCheck"
            role="status"
            aria-live="polite"
            class="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs"
            :class="
              draftCheck.status === 'conflict'
                ? 'border-red-300 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            "
          >
            <AlertCircle v-if="draftCheck.status === 'conflict'" class="size-4 shrink-0 text-red-600" />
            <CheckCircle2 v-else class="size-4 shrink-0 text-emerald-600" />
            <div class="min-w-0 flex-1">
              <span class="font-bold">
                {{
                  draftCheck.status === 'conflict'
                    ? tr(`คำเตือนก่อนเพิ่ม: เงื่อนไขนี้ขัดกับ ${draftCheck.conflictsWith.join(', ')} — `, `Pre-add Conflict (${draftCheck.conflictsWith.join(', ')}): `)
                    : tr('ตรวจสอบเบื้องต้นผ่าน: ', 'Pre-add Check OK: ')
                }}
              </span>
              <span>{{ tr(draftCheck.messageTh, draftCheck.messageEn) }}</span>
            </div>
          </div>
        </div>

        <!-- Added Custom Constraints List -->
        <div v-if="schedule.customConstraints.length > 0" class="space-y-2">
          <div
            v-for="c in schedule.customConstraints"
            :key="c.id"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs"
            :class="
              c.enabled === false
                ? 'border-slate-200 bg-slate-50 opacity-65'
                : diagnostics?.customBadges?.[c.id]?.status === 'conflict'
                  ? 'border-red-300 bg-red-50'
                  : 'border-emerald-200 bg-white'
            "
          >
            <div class="flex min-w-0 flex-1 items-start gap-2.5">
              <input
                type="checkbox"
                :checked="c.enabled !== false"
                class="mt-1"
                :aria-label="tr(`เปิดหรือปิดเงื่อนไข ${c.label}`, `Toggle custom rule ${c.label}`)"
                @change="schedule.toggleCustomConstraint(c.id)"
              />
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-bold text-slate-800">{{ c.label }}</span>
                  <span
                    v-if="c.enabled !== false && diagnostics?.customBadges?.[c.id]"
                    class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    :class="ruleBadgeStyle(diagnostics.customBadges[c.id].status)"
                  >
                    {{
                      diagnostics.customBadges[c.id].status === 'conflict'
                        ? tr(`จัดไม่ได้ • ขัดกับ ${diagnostics.customBadges[c.id].conflictsWith.join(', ')}`, `Conflict: ${diagnostics.customBadges[c.id].conflictsWith.join(', ')}`)
                        : tr('พร้อมจัด', 'Compatible')
                    }}
                  </span>
                  <span v-else class="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                    {{ tr('ปิดใช้งานชั่วคราว', 'Disabled') }}
                  </span>
                </div>
                <p class="mt-0.5 text-slate-600">{{ describeCustomConstraint(c) }}</p>
                <p
                  v-if="c.enabled !== false && diagnostics?.customBadges?.[c.id]?.status === 'conflict'"
                  class="mt-1 font-medium text-red-700"
                >
                  {{ tr(diagnostics.customBadges[c.id].messageTh, diagnostics.customBadges[c.id].messageEn) }}
                </p>
              </div>
            </div>
            <button
              type="button"
              class="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
              :aria-label="tr(`ลบเงื่อนไข ${c.label}`, `Delete ${c.label}`)"
              @click="schedule.removeCustomConstraint(c.id)"
            >
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>
      </section>

      <!-- Soft Constraints (S1-S3) & Hard Constraints (H1-H12) with Proactive Badges -->
      <section class="grid gap-5 xl:grid-cols-2">
        <!-- Soft Constraints S1-S3 -->
        <article class="card space-y-3">
          <div class="flex items-center gap-2">
            <Sparkles class="size-5 text-primary-700" />
            <div>
              <p class="section-label">{{ tr('เงื่อนไขคุณภาพ (SOFT CONSTRAINTS)', 'SOFT CONSTRAINTS (S1–S3)') }}</p>
              <h2 class="text-base font-bold">{{ tr('เปิด/ปิดและปรับน้ำหนักคะแนน S1–S3', 'Toggle & Tune Soft Objectives S1–S3') }}</h2>
            </div>
          </div>

          <div class="space-y-2.5">
            <div
              v-for="rule in SOFT_RULES"
              :key="rule.id"
              class="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="inline-flex cursor-pointer items-center gap-2 font-bold text-slate-800">
                  <input
                    type="checkbox"
                    :checked="schedule.softConfig[rule.id]?.enabled !== false"
                    @change="schedule.updateSoftRule(rule.id, { enabled: $event.target.checked })"
                  />
                  <span class="rounded bg-primary-600 px-1.5 py-0.5 font-mono text-white">{{ rule.id }}</span>
                  <span>{{ tr(rule.titleTh, rule.titleEn) }}</span>
                </label>

                <span
                  v-if="diagnostics?.ruleBadges?.[rule.id]"
                  class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                  :class="ruleBadgeStyle(diagnostics.ruleBadges[rule.id].status)"
                >
                  {{ tr(diagnostics.ruleBadges[rule.id].shortTh, diagnostics.ruleBadges[rule.id].shortEn) }}
                </span>
              </div>
              <p class="mt-1 text-slate-600">{{ tr(rule.descTh, rule.descEn) }}</p>
              <div class="mt-2.5 flex items-center gap-3">
                <span class="text-slate-500">{{ tr('น้ำหนักความสำคัญ:', 'Weight:') }}</span>
                <input
                  type="range"
                  min="1"
                  max="20"
                  :disabled="schedule.softConfig[rule.id]?.enabled === false"
                  :value="schedule.softConfig[rule.id]?.weight ?? rule.defaultWeight"
                  class="flex-1 accent-emerald-700"
                  @input="schedule.updateSoftRule(rule.id, { weight: Number($event.target.value) })"
                />
                <span class="w-8 text-right font-mono font-bold tabular-nums text-primary-900">
                  {{ schedule.softConfig[rule.id]?.weight ?? rule.defaultWeight }}
                </span>
              </div>
            </div>
          </div>
        </article>

        <!-- Hard Constraints H1-H12 with Proactive Compatibility Badges -->
        <article class="card space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <ShieldCheck class="size-5 text-primary-700" />
              <div>
                <p class="section-label">{{ tr('ข้อบังคับหลัก (HARD CONSTRAINTS)', 'HARD CONSTRAINTS (H1–H12)') }}</p>
                <h2 class="text-base font-bold">{{ tr('สถานะความพร้อมกฎ H1–H12 (บังคับเปิดทุกข้อ)', 'H1–H12 Compatibility Status (Always Enforced)') }}</h2>
              </div>
            </div>
            <button
              type="button"
              class="btn-ghost min-h-8 px-2.5 py-1 text-xs"
              @click="showAllHardRules = !showAllHardRules"
            >
              <ChevronUp v-if="showAllHardRules" class="size-3.5" />
              <ChevronDown v-else class="size-3.5" />
              <span>{{ showAllHardRules ? tr('ย่อรายการ', 'Compact') : tr('ดูคำอธิบายครบ 12 ข้อ', 'Expand All 12') }}</span>
            </button>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <div
              v-for="rule in HARD_RULES"
              :key="rule.id"
              class="rounded-xl border p-2.5 text-xs"
              :class="
                diagnostics?.ruleBadges?.[rule.id]?.status === 'conflict'
                  ? 'border-red-300 bg-red-50'
                  : diagnostics?.ruleBadges?.[rule.id]?.status === 'tight'
                    ? 'border-amber-300 bg-amber-50'
                    : 'border-slate-200 bg-slate-50'
              "
            >
              <div class="flex items-center justify-between gap-1.5">
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class="rounded bg-primary-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">{{ rule.id }}</span>
                  <span class="truncate font-bold text-slate-800">{{ tr(rule.titleTh, rule.titleEn) }}</span>
                </div>
                <span
                  v-if="diagnostics?.ruleBadges?.[rule.id]"
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
                  :class="ruleBadgeStyle(diagnostics.ruleBadges[rule.id].status)"
                >
                  {{ tr(diagnostics.ruleBadges[rule.id].shortTh, diagnostics.ruleBadges[rule.id].shortEn) }}
                </span>
              </div>
              <p v-if="showAllHardRules" class="mt-1 text-[11px] text-slate-600">
                {{ tr(rule.descTh, rule.descEn) }}
              </p>
              <p
                v-if="diagnostics?.ruleBadges?.[rule.id]?.details?.length"
                class="mt-1 text-[11px] font-medium text-red-700"
              >
                {{ diagnostics.ruleBadges[rule.id].details[0] }}
              </p>
            </div>
          </div>
        </article>
      </section>
    </template>
  </div>
</template>
