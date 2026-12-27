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
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Trophy,
  Upload,
  Zap,
} from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { buildSchedulingContext, runProactiveDiagnostics } from '../lib/diagnostics'
import { formatAgentTraceStep } from '../lib/formatAgentTrace'
import { tr } from '../lib/preferences'
import { CANONICAL_DAYS, HARD_RULES, SOFT_RULES } from '../lib/schema'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const showSeedPopover = ref(false)
const showActivityLog = ref(false)
const showReferencePanel = ref(false)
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

const hardRulesReadyCount = computed(() => {
  if (!diagnostics.value?.ruleBadges) return HARD_RULES.length
  return HARD_RULES.filter((r) => diagnostics.value.ruleBadges[r.id]?.status !== 'conflict').length
})

const hasReferenceAttention = computed(
  () => diagnostics.value?.overallStatus === 'conflict' || diagnostics.value?.overallStatus === 'tight',
)

const isReferenceOpen = computed(() => showReferencePanel.value || hasReferenceAttention.value)

const isActivityLogVisible = computed(() => schedule.jobStatus === 'running' || showActivityLog.value)

// Live draft pre-check BEFORE adding a custom constraint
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

const formattedAgentTrace = computed(() => {
  const raw = schedule.agentTrace?.length ? schedule.agentTrace : schedule.activeSchedule?.agentTrace || []
  return raw.map((step, idx) => formatAgentTraceStep(step, idx))
})

const enabledCustomCount = computed(
  () => schedule.customConstraints.filter((c) => c.enabled !== false).length,
)

function handleAddCustomConstraint() {
  if (!draftConstraint.value) return
  const payload = { ...draftConstraint.value }
  delete payload.id
  schedule.addCustomConstraint(payload)
  ccLabel.value = ''
}

function describeCustomConstraint(c) {
  if (c.type === 'pin_section') {
    const roomPart = c.room_id ? ` • ${tr(`ห้อง ${c.room_id}`, `Room ${c.room_id}`)}` : ''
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
  { idx: 0, label: tr('1. โหลดข้อมูล', '1. Load Data') },
  { idx: 1, label: tr('2. ตรวจเงื่อนไข', '2. Check Rules') },
  { idx: 2, label: tr('3. สร้างโมเดล', '3. Build Model') },
  { idx: 3, label: tr('4. จัดวางคาบ', '4. Solve & Repair') },
  { idx: 4, label: tr('5. ตรวจกฎซ้ำ', '5. Audit Rules') },
  { idx: 5, label: tr('6. พร้อมใช้งาน', '6. Ready') },
])

const formattedClock = computed(() => {
  const sec = schedule.elapsedMs / 1000
  const mins = Math.floor(sec / 60)
  const rem = (sec % 60).toFixed(1).padStart(4, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
})

const solverStatusInfo = computed(() => {
  if (schedule.jobStatus === 'running') {
    return {
      code: 'RUNNING',
      tone: 'bg-sky-50 text-sky-700 border-sky-200',
      titleTh: 'กำลังจัดตารางสอน...',
      titleEn: 'Generating schedule...',
    }
  }
  if (schedule.jobStatus === 'cancelled') {
    return {
      code: 'CANCELLED',
      tone: 'bg-slate-100 text-slate-700 border-slate-200',
      titleTh: 'ยกเลิกการจัดตารางแล้ว',
      titleEn: 'Schedule generation cancelled',
    }
  }
  if (schedule.lastEngineError === 'TIMEOUT') {
    return {
      code: 'TIMEOUT',
      tone: 'bg-amber-50 text-amber-800 border-amber-200',
      titleTh: 'เซิร์ฟเวอร์ใช้เวลาเกินกำหนด — กดจัดด่วนในเบราว์เซอร์ได้ทันที',
      titleEn: 'Server timed out — use Fast Browser Fallback below',
    }
  }
  const st = schedule.activeSchedule?.status || (schedule.jobStatus === 'failed' ? 'INFEASIBLE' : '')
  if (st === 'OPTIMAL') {
    return {
      code: 'OPTIMAL',
      tone: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      titleTh: 'สมบูรณ์แบบ — ไม่มีคาบชนและตารางสมดุลสูงสุด',
      titleEn: 'Optimal — 0 hard conflicts & optimal balance',
    }
  }
  if (st === 'FEASIBLE') {
    return {
      code: 'FEASIBLE',
      tone: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      titleTh: 'จัดตารางสำเร็จ 100% — ผ่านข้อบังคับ H1–H12 ไม่มีคาบชน',
      titleEn: 'Feasible — 100% conflict-free under H1–H12',
    }
  }
  if (st === 'PARTIAL') {
    return {
      code: 'PARTIAL',
      tone: 'bg-amber-50 text-amber-900 border-amber-200',
      titleTh: 'จัดได้บางส่วน — มีบางตอนเรียนยังลงไม่ได้ (ดูสาเหตุด้านล่าง)',
      titleEn: 'Partial — some sections could not be placed (see causes below)',
    }
  }
  if (st === 'INFEASIBLE') {
    return {
      code: 'INFEASIBLE',
      tone: 'bg-red-50 text-red-800 border-red-200',
      titleTh: 'จัดตารางไม่ได้ — พบเงื่อนไขขัดแย้งกัน (ดูสาเหตุและวิธีแก้ด้านล่าง)',
      titleEn: 'Infeasible — conflicting constraints detected (see root causes below)',
    }
  }
  return null
})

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
  <div class="gen-page workspace space-y-6">
    <WorkflowHeader
      :title="tr('จัดตารางสอนอัตโนมัติ', 'Automated Schedule Generator')"
      :description="
        tr(
          'กดเริ่มจัดตารางได้ทันที หรือเลื่อนลงไปเพิ่มเงื่อนไขพิเศษและปรับน้ำหนักคุณภาพก่อนจัดตาราง',
          'Start generating right away, or customize extra rules and quality weights below before running.',
        )
      "
    />

    <!-- Empty State Guard -->
    <section v-if="!dataset.isCoreInputReady" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Upload class="size-6" aria-hidden="true" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ชุดข้อมูล 9 ตารางยังไม่พร้อมจัดตาราง', '9-table dataset is not ready yet') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{
          tr(
            'กรุณานำเข้าและตรวจสอบข้อมูลทั้ง 9 ตารางให้เรียบร้อยก่อนเริ่มจัดตารางสอน',
            'Please import and validate all 9 tables before running schedule generation.',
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
      <!-- =====================================================================
           TIER 1: HERO COMMAND BAR (Highest Priority — Start / Cancel / Readiness)
           ===================================================================== -->
      <section class="gen-hero rounded-2xl p-5 sm:p-6">
        <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <!-- Left: Readiness Signal + Dataset Summary -->
          <div class="min-w-0 space-y-2">
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
                :class="
                  diagnostics?.overallStatus === 'conflict'
                    ? 'gen-pill-danger'
                    : diagnostics?.overallStatus === 'tight'
                      ? 'gen-pill-warn'
                      : 'gen-pill-ok'
                "
              >
                <ShieldAlert v-if="diagnostics?.overallStatus === 'conflict'" class="size-3.5" aria-hidden="true" />
                <AlertTriangle v-else-if="diagnostics?.overallStatus === 'tight'" class="size-3.5" aria-hidden="true" />
                <ShieldCheck v-else class="size-3.5" aria-hidden="true" />
                <span>
                  {{
                    diagnostics?.overallStatus === 'conflict'
                      ? tr(`พบข้อขัดแย้ง ${diagnostics.blockers.length} ข้อ — ต้องแก้ก่อน`, `${diagnostics.blockers.length} blocking conflict(s)`)
                      : diagnostics?.overallStatus === 'tight'
                        ? tr(`พร้อมจัดตาราง (ทรัพยากรตึงตัว ${diagnostics.warnings.length} จุด)`, `Ready (${diagnostics.warnings.length} tight capacity notice)`)
                        : tr('พร้อมจัดตาราง 100% — เงื่อนไขสอดคล้องกันทั้งหมด', '100% Ready — all rules compatible')
                  }}
                </span>
              </span>

              <span v-if="enabledCustomCount > 0" class="gen-pill-subtle inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold">
                <SlidersHorizontal class="size-3" aria-hidden="true" />
                <span>{{ tr(`เงื่อนไขกำหนดเอง ${enabledCustomCount} ข้อ`, `${enabledCustomCount} custom rule(s)`) }}</span>
              </span>
            </div>

            <h2 class="gen-hero-title text-xl font-bold tracking-tight sm:text-2xl">
              {{
                schedule.jobStatus === 'running'
                  ? tr('AI กำลังจัดตารางสอนให้คุณ...', 'AI is building your timetable...')
                  : schedule.hasValidResult
                    ? tr('จัดตารางสอนเสร็จสมบูรณ์ — พร้อมเปิดดูหรือจัดใหม่', 'Timetable generated — review or regenerate')
                    : tr('พร้อมเริ่มจัดตารางสอนอัตโนมัติ (Agentic AI)', 'Ready to generate timetable (Agentic AI)')
              }}
            </h2>

            <p v-if="diagnostics" class="gen-hero-sub text-xs sm:text-sm">
              {{
                tr(
                  `${diagnostics.stats.totalSections} ตอนเรียน • ${diagnostics.stats.totalMeetings} ช่วงเรียน (${diagnostics.stats.totalWeeklyPeriods} คาบ/สัปดาห์) • กฎบังคับ H1–H12 ผ่าน ${hardRulesReadyCount}/${HARD_RULES.length} ข้อ`,
                  `${diagnostics.stats.totalSections} sections • ${diagnostics.stats.totalMeetings} blocks (${diagnostics.stats.totalWeeklyPeriods} periods/wk) • H1–H12 ready ${hardRulesReadyCount}/${HARD_RULES.length}`,
                )
              }}
            </p>
          </div>

          <!-- Right: Primary Action CTA + Advanced Seed Toggle -->
          <div class="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              class="gen-hero-secondary inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
              :aria-expanded="showSeedPopover"
              @click="showSeedPopover = !showSeedPopover"
            >
              <Settings2 class="size-4" aria-hidden="true" />
              <span>{{ tr('ตั้งค่า Seed / เวลา', 'Seed & Time') }}</span>
            </button>

            <button
              v-if="schedule.jobStatus === 'running'"
              type="button"
              class="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-red-700"
              @click="schedule.cancelActiveJob()"
            >
              <Square class="size-4" aria-hidden="true" />
              <span>{{ tr('ยกเลิกการจัดตาราง', 'Cancel Job') }}</span>
            </button>

            <button
              v-else
              type="button"
              class="gen-hero-cta inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl px-6 py-2.5 text-sm font-bold shadow-sm transition-colors"
              @click="schedule.runGeneration()"
            >
              <Play class="size-4" aria-hidden="true" />
              <span>{{ schedule.activeSchedule ? tr('จัดตารางใหม่อีกครั้ง', 'Regenerate Schedule') : tr('เริ่มจัดตารางสอน', 'Generate Schedule') }}</span>
            </button>
          </div>
        </div>

        <!-- Collapsible Seed / Time Limit Controls (Inside Hero Footer, Only When Opened) -->
        <div
          v-if="showSeedPopover"
          class="mt-4 flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700"
        >
          <div>
            <label for="seed-mode" class="mb-1 block font-semibold text-slate-700">{{ tr('โหมด Seed', 'Seed Mode') }}</label>
            <select
              id="seed-mode"
              v-model="schedule.seedMode"
              class="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              @change="schedule.persistConfig()"
            >
              <option value="fixed">{{ tr('Fixed (คงที่ ซ้ำผลเดิมได้)', 'Fixed (Reproducible)') }}</option>
              <option value="roll">{{ tr('Roll (+1 ทุกรอบที่รัน)', 'Roll (+1 each run)') }}</option>
              <option value="random">{{ tr('Random (สุ่มใหม่ทุกรอบ)', 'Random (New each run)') }}</option>
            </select>
          </div>
          <div>
            <label for="seed-val" class="mb-1 block font-semibold text-slate-700">{{ tr('ค่า Seed', 'Seed Value') }}</label>
            <input
              id="seed-val"
              v-model.number="schedule.seedValue"
              type="number"
              class="min-h-10 w-28 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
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
              class="min-h-10 w-24 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums"
              @change="schedule.persistConfig()"
            />
          </div>
          <p class="text-slate-500">
            {{
              tr(
                'เชื่อมต่อ Python AI Solver อัตโนมัติ พร้อมตัวจัดด่วนบนเบราว์เซอร์เมื่อเซิร์ฟเวอร์ไม่พร้อม',
                'Uses the Python AI Solver automatically with in-browser fallback when offline.',
              )
            }}
          </p>
        </div>
      </section>

      <!-- Urgent Alerts Zone (ONLY Rendered When Action Is Needed!) -->
      <section
        v-if="
          (diagnostics && (diagnostics.blockers.length > 0 || diagnostics.warnings.length > 0)) ||
          (schedule.rulesChangedSinceRun && schedule.hasValidResult) ||
          schedule.lastEngineError === 'TIMEOUT' ||
          schedule.lastFailureReasons.length > 0
        "
        class="space-y-3"
      >
        <!-- Stale Rules Notice -->
        <div
          v-if="schedule.rulesChangedSinceRun && schedule.hasValidResult"
          role="status"
          aria-live="polite"
          class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
        >
          <div class="flex items-center gap-2">
            <AlertTriangle class="size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              {{
                tr(
                  'มีการแก้ไขเงื่อนไขหรือข้อมูลหลังจากจัดตารางล่าสุด — ควรกดจัดตารางใหม่เพื่ออัปเดตผล',
                  'Rules or data changed since the last run — regenerate to apply the latest changes.',
                )
              }}
            </span>
          </div>
          <button type="button" class="btn min-h-9 px-3.5 py-1.5 text-xs" @click="schedule.runGeneration()">
            <RefreshCw class="size-3.5" aria-hidden="true" />
            <span>{{ tr('จัดใหม่ด้วยเงื่อนไขล่าสุด', 'Re-run Now') }}</span>
          </button>
        </div>

        <!-- Proactive Pre-Check Blockers -->
        <div
          v-if="diagnostics && diagnostics.blockers.length > 0"
          role="alert"
          class="space-y-2.5 rounded-2xl border border-red-300 bg-red-50 p-4"
        >
          <div class="flex items-start gap-2.5">
            <ShieldAlert class="mt-0.5 size-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <h3 class="text-sm font-bold text-red-900">
                {{
                  tr(
                    `ต้องแก้ไขก่อนจัดตาราง: พบข้อขัดแย้งล่วงหน้า ${diagnostics.blockers.length} ข้อ`,
                    `Action required: ${diagnostics.blockers.length} blocking conflict(s) detected`,
                  )
                }}
              </h3>
              <p class="mt-0.5 text-xs text-red-800">
                {{
                  tr(
                    'ปิดเงื่อนไขกำหนดเองที่ชนกันหรือปรับข้อมูลต้นทาง แล้วค่อยกดเริ่มจัดตารางสอน',
                    'Disable conflicting custom rules or adjust source data before generating.',
                  )
                }}
              </p>
            </div>
          </div>

          <div class="space-y-2">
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
                class="btn-ghost min-h-9 shrink-0 border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
                @click="schedule.toggleCustomConstraint(b.constraintId)"
              >
                {{ tr('ปิดเงื่อนไขนี้', 'Disable Rule') }}
              </button>
            </div>
          </div>
        </div>

        <!-- Proactive Warnings (Tight Capacity) -->
        <div
          v-if="diagnostics && diagnostics.warnings.length > 0"
          role="status"
          aria-live="polite"
          class="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4"
        >
          <div class="flex items-center gap-2 text-sm font-bold text-amber-900">
            <AlertTriangle class="size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              {{
                tr(
                  `ข้อควรระวัง: ทรัพยากรบางส่วนตึงตัว (${diagnostics.warnings.length} จุด)`,
                  `Notice: tight capacity in ${diagnostics.warnings.length} area(s)`,
                )
              }}
            </span>
          </div>
          <div class="space-y-1.5">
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
        </div>

        <!-- Timeout 1-Click Local Browser Fallback CTA -->
        <div
          v-if="schedule.lastEngineError === 'TIMEOUT'"
          class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs"
        >
          <div>
            <p class="font-bold text-amber-900">
              {{ tr('เซิร์ฟเวอร์ใช้เวลาเกินกำหนด (TIMEOUT)', 'Server solver timed out (TIMEOUT)') }}
            </p>
            <p class="mt-0.5 text-amber-800">
              {{ tr('กดปุ่มด้านขวาเพื่อจัดตารางด่วนบนเบราว์เซอร์ได้ทันที', 'Run the fast in-browser solver immediately as a fallback.') }}
            </p>
          </div>
          <button type="button" class="btn min-h-10 px-4 py-2 text-xs" @click="schedule.runGeneration({ forceLocal: true })">
            <Zap class="size-4" aria-hidden="true" />
            <span>{{ tr('จัดตารางด่วนในเบราว์เซอร์', 'Run Fast Browser Fallback') }}</span>
          </button>
        </div>

        <!-- Root-Cause Failure Panel ("จัดตารางไม่ได้เพราะอะไร") -->
        <div
          v-if="schedule.lastFailureReasons.length > 0"
          role="alert"
          class="space-y-3 rounded-2xl border border-red-300 bg-red-50 p-4"
        >
          <div class="flex items-start gap-2.5">
            <AlertCircle class="mt-0.5 size-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <h3 class="text-sm font-bold text-red-900">
                {{
                  tr(
                    `สาเหตุที่จัดตารางไม่ได้ (${schedule.lastFailureReasons.length} รายการ)`,
                    `Why scheduling failed (${schedule.lastFailureReasons.length} item(s))`,
                  )
                }}
              </h3>
              <p class="text-xs text-red-800">
                {{
                  tr(
                    'ตรวจสอบเงื่อนไขที่ขัดแย้งด้านล่าง จากนั้นปิดเงื่อนไขที่ชนกันหรือปรับข้อมูลแล้วกดจัดตารางใหม่',
                    'Review the conflicting constraints below, disable conflicting rules or adjust data, then retry.',
                  )
                }}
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
                class="btn-ghost min-h-9 shrink-0 border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
                @click="schedule.toggleCustomConstraint(reason.constraintId)"
              >
                {{ tr('ปิดเงื่อนไขนี้', 'Disable Rule') }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- =====================================================================
           TIER 2: RESULT HIGHLIGHT + LIVE EXECUTION MONITOR
           ===================================================================== -->
      <!-- Prominent Result Card & Primary Next-Step CTA (STRICTLY guarded on hasValidResult) -->
      <section
        v-if="schedule.hasValidResult"
        class="gen-result-card rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5"
      >
        <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div class="space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="solverStatusInfo"
                class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold"
                :class="solverStatusInfo.tone"
              >
                <CheckCircle2 class="size-3.5" aria-hidden="true" />
                <span>{{ tr(solverStatusInfo.titleTh, solverStatusInfo.titleEn) }}</span>
              </span>
              <span class="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-primary-900">
                <Clock class="size-3.5 text-primary-700" aria-hidden="true" />
                <span>{{ formattedClock }}</span>
              </span>
            </div>

            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div class="rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5">
                <p class="text-[11px] font-medium text-slate-500">{{ tr('จัดลงตารางได้', 'Placed Blocks') }}</p>
                <p class="mt-0.5 text-xl font-bold tabular-nums text-primary-900">
                  {{ schedule.activeSchedule.entries.length }}
                  <span class="text-xs font-semibold text-slate-500">/ {{ diagnostics?.stats.totalMeetings }}</span>
                </p>
              </div>
              <div class="rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5">
                <p class="text-[11px] font-medium text-slate-500">{{ tr('คาบชน (H1–H12)', 'Hard Conflicts') }}</p>
                <p
                  class="mt-0.5 text-xl font-bold tabular-nums"
                  :class="schedule.activeSchedule.audit.totalHardViolations === 0 ? 'text-emerald-700' : 'text-red-600'"
                >
                  {{ schedule.activeSchedule.audit.totalHardViolations }}
                </p>
              </div>
              <div class="rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5">
                <p class="text-[11px] font-medium text-slate-500">{{ tr('คาบว่างคั่น (S1)', 'Group Gaps (S1)') }}</p>
                <p class="mt-0.5 text-xl font-bold tabular-nums text-primary-900">
                  {{ schedule.activeSchedule.audit.metrics.s1Gaps }}
                </p>
              </div>
              <div class="rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5">
                <p class="truncate text-[11px] font-medium text-slate-500">{{ tr('สมดุลครู S2 / เกิน 7 คาบ', 'S2 Load / Over-7') }}</p>
                <p class="mt-0.5 text-xl font-bold tabular-nums text-primary-900">
                  {{ schedule.activeSchedule.audit.metrics.s2Imbalance }}
                  <span class="text-sm text-slate-400">•</span>
                  {{ schedule.activeSchedule.audit.metrics.s3Over7Days }}
                </p>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2.5 lg:flex-col lg:items-stretch xl:flex-row">
            <RouterLink to="/timetable" class="btn min-h-12 px-5 text-sm shadow-sm">
              <CalendarRange class="size-4" aria-hidden="true" />
              <span>{{ tr('เปิดดูและปรับแก้ตารางสอน', 'Open Timetable') }}</span>
              <ArrowRight class="size-4" aria-hidden="true" />
            </RouterLink>
            <RouterLink to="/export" class="btn-ghost min-h-12 px-4 text-sm">
              <Download class="size-4" aria-hidden="true" />
              <span>{{ tr('ส่งออกเอกสาร', 'Export') }}</span>
            </RouterLink>
          </div>
        </div>
      </section>

      <!-- Live Execution Progress + Human-Readable AI Steps -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2.5">
            <div class="icon-tile">
              <Cpu class="size-5" aria-hidden="true" />
            </div>
            <div>
              <h2 class="text-base font-bold">{{ tr('สถานะการทำงานและขั้นตอนของ AI', 'Execution Progress & AI Steps') }}</h2>
              <p class="text-xs text-slate-500">
                {{
                  schedule.jobStatus === 'running'
                    ? tr('ระบบกำลังคำนวณและตรวจสอบกฎทั้งหมดแบบเรียลไทม์', 'Calculating and auditing all constraints in real time')
                    : schedule.hasValidResult
                      ? tr('สรุปลำดับขั้นตอนที่ AI ใช้สร้างตารางล่าสุด', 'Summary of how the AI constructed the current timetable')
                      : tr('กดปุ่ม "เริ่มจัดตารางสอน" ด้านบนเพื่อเริ่มประมวลผล 6 ขั้นตอน', 'Click Generate Schedule above to run the 6-step solver')
                }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span
              v-if="solverStatusInfo && !schedule.hasValidResult"
              class="status-chip border"
              :class="solverStatusInfo.tone"
            >
              <span class="font-mono font-bold">{{ solverStatusInfo.code }}</span>
            </span>
            <div class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold tabular-nums text-primary-900">
              <Clock class="size-3.5 text-primary-700" aria-hidden="true" />
              <span>{{ formattedClock }}</span>
            </div>
          </div>
        </div>

        <!-- 6-Step Progress Strip -->
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div
            v-for="st in liveSteps"
            :key="st.idx"
            class="flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors"
            :class="
              schedule.currentStep > st.idx || (schedule.currentStep === st.idx && schedule.jobStatus === 'succeeded')
                ? 'border-emerald-300 bg-emerald-50 text-primary-900'
                : schedule.currentStep === st.idx && schedule.jobStatus === 'running'
                  ? 'border-primary-600 bg-primary-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
            "
          >
            <CheckCircle2
              v-if="schedule.currentStep > st.idx || (schedule.currentStep === st.idx && schedule.jobStatus === 'succeeded')"
              class="size-3.5 shrink-0 text-emerald-600"
              aria-hidden="true"
            />
            <Loader2
              v-else-if="schedule.currentStep === st.idx && schedule.jobStatus === 'running'"
              class="size-3.5 shrink-0 animate-spin"
              aria-hidden="true"
            />
            <span class="truncate">{{ st.label }}</span>
          </div>
        </div>

        <!-- Human-Readable AI Steps (Agent Trace) -->
        <div v-if="formattedAgentTrace.length > 0" class="space-y-2 pt-1">
          <div class="flex items-center gap-1.5 text-xs font-bold text-primary-900">
            <Bot class="size-4 text-primary-700" aria-hidden="true" />
            <span>{{ tr('ขั้นตอนการทำงานของ AI จัดตาราง', 'How the AI Built Your Timetable') }}</span>
          </div>
          <ol class="space-y-2">
            <li
              v-for="(step, idx) in formattedAgentTrace"
              :key="idx"
              class="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-slate-700"
            >
              <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="rounded bg-white px-2 py-0.5 text-[11px] font-bold text-primary-800">
                    {{ step.stepLabel }}
                  </span>
                  <span v-if="step.title" class="font-semibold text-slate-900">
                    {{ step.title }}
                  </span>
                  <span
                    v-if="step.statusLabel"
                    class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    :class="
                      step.statusTone === 'emerald'
                        ? 'bg-emerald-100 text-emerald-800'
                        : step.statusTone === 'amber'
                          ? 'bg-amber-100 text-amber-800'
                          : step.statusTone === 'red'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-slate-100 text-slate-700'
                    "
                  >
                    {{ step.statusLabel }}
                  </span>
                </div>
                <p v-if="step.description" class="text-slate-600">
                  {{ step.description }}
                </p>
              </div>
              <span v-if="step.durationLabel" class="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                {{ step.durationLabel }}
              </span>
            </li>
          </ol>
        </div>

        <!-- Collapsible Detailed Activity Log (Auto-open while running, quiet toggle after) -->
        <div v-if="schedule.activityFeed.length > 0" class="pt-1">
          <button
            v-if="schedule.jobStatus !== 'running'"
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-primary-800"
            :aria-expanded="isActivityLogVisible"
            @click="showActivityLog = !showActivityLog"
          >
            <Terminal class="size-3.5" aria-hidden="true" />
            <span>
              {{
                isActivityLogVisible
                  ? tr(`ซ่อนบันทึกการทำงานละเอียด (${schedule.activityFeed.length})`, `Hide detailed activity log (${schedule.activityFeed.length})`)
                  : tr(`ดูบันทึกการทำงานละเอียด (${schedule.activityFeed.length} รายการ)`, `View detailed activity log (${schedule.activityFeed.length})`)
              }}
            </span>
            <ChevronUp v-if="isActivityLogVisible" class="size-3.5" aria-hidden="true" />
            <ChevronDown v-else class="size-3.5" aria-hidden="true" />
          </button>

          <div
            v-if="isActivityLogVisible"
            class="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
          >
            <div v-for="(item, idx) in schedule.activityFeed" :key="idx" class="flex items-start gap-2">
              <span class="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">{{ item.time }}</span>
              <span class="text-slate-700">{{ tr(item.messageTh, item.messageEn) }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- =====================================================================
           TIER 3: OPTIONAL CONFIGURATION (Custom Rules + Soft Objective Weights)
           ===================================================================== -->
      <div class="pt-2 space-y-3">
        <div class="flex flex-wrap items-baseline justify-between gap-2 px-1">
          <h2 class="text-base font-bold text-primary-900">
            {{ tr('ปรับแต่งเงื่อนไขก่อนจัดตาราง (ไม่บังคับ)', 'Optional Rules & Quality Tuning') }}
          </h2>
          <p class="text-xs text-slate-500">
            {{ tr('สามารถข้ามส่วนนี้ได้หากต้องการจัดตามกฎมาตรฐาน H1–H12 และ S1–S3', 'Skip if you only need standard H1–H12 and S1–S3 rules') }}
          </p>
        </div>

        <section class="grid gap-5 xl:grid-cols-12">
          <!-- Left (7 cols): Custom Constraints with Live Conflict Preview -->
          <article class="card space-y-4 xl:col-span-7">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <div class="icon-tile">
                  <SlidersHorizontal class="size-5" aria-hidden="true" />
                </div>
                <div>
                  <h3 class="text-base font-bold">{{ tr('เงื่อนไขกำหนดเอง', 'Custom Constraints') }}</h3>
                  <p class="text-xs text-slate-500">
                    {{
                      tr(
                        'ปักหมุดวิชาหรือล็อกเวลาครู/กลุ่มเรียน ระบบตรวจการขัดแย้งให้ทันทีขณะเลือก',
                        'Pin a class or block teacher/group slots with instant pre-add conflict checks.',
                      )
                    }}
                  </p>
                </div>
              </div>
              <span
                v-if="schedule.customConstraints.length > 0"
                class="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-primary-800"
              >
                {{ tr(`ใช้งาน ${enabledCustomCount}/${schedule.customConstraints.length} ข้อ`, `${enabledCustomCount}/${schedule.customConstraints.length} active`) }}
              </span>
            </div>

            <!-- Add Custom Constraint Form -->
            <div class="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div class="grid gap-3 sm:grid-cols-2">
                <div>
                  <label for="cc-type" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ประเภทเงื่อนไข', 'Constraint Type') }}</label>
                  <select id="cc-type" v-model="ccType" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option value="pin_section">{{ tr('ปักหมุดตอนเรียน (วัน/คาบ/ห้อง)', 'Pin Section (Day/Period/Room)') }}</option>
                    <option value="block_teacher">{{ tr('ล็อกเวลาครูไม่ว่างเพิ่มเติม', 'Block Extra Teacher Slot') }}</option>
                    <option value="block_group">{{ tr('ล็อกเวลากลุ่มเรียนเพิ่มเติม', 'Block Extra Group Slot') }}</option>
                  </select>
                </div>

                <div>
                  <label for="cc-label" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ชื่อ/หมายเหตุ (ไม่บังคับ)', 'Rule Note (Optional)') }}</label>
                  <input
                    id="cc-label"
                    v-model="ccLabel"
                    type="text"
                    :placeholder="tr('เช่น ประชุมแผนก / ล็อกวิชาหลักเช้าจันทร์', 'e.g. Dept meeting / Morning lab')"
                    class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                  />
                </div>
              </div>

              <!-- Target Entity -->
              <div>
                <template v-if="ccType === 'pin_section'">
                  <label for="cc-sec" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกตอนเรียน', 'Select Section') }}</label>
                  <select id="cc-sec" v-model="ccSectionId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="sec in ctx.sections" :key="sec.section_id" :value="sec.section_id">
                      {{ sec.section_id }} — {{ sec.subject_id }} {{ sec.subject_name }} ({{ sec.teacher_id }} • {{ sec.group_ids.join(';') }} • {{ sec.block_pattern }})
                    </option>
                  </select>
                </template>

                <template v-else-if="ccType === 'block_teacher'">
                  <label for="cc-teacher" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกครูผู้สอน', 'Select Teacher') }}</label>
                  <select id="cc-teacher" v-model="ccTeacherId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="t in ctx.teachers" :key="t.teacher_id" :value="t.teacher_id">
                      {{ t.teacher_id }} — {{ t.teacher_name }} ({{ t.department }})
                    </option>
                  </select>
                </template>

                <template v-else>
                  <label for="cc-group" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกกลุ่มเรียน', 'Select Student Group') }}</label>
                  <select id="cc-group" v-model="ccGroupId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="g in ctx.groups" :key="g.group_id" :value="g.group_id">
                      {{ g.group_id }} — {{ g.group_name }}
                    </option>
                  </select>
                </template>
              </div>

              <div class="grid gap-3 sm:grid-cols-2">
                <div v-if="ccType === 'pin_section'">
                  <label for="cc-meeting" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ช่วงที่', 'Meeting #') }}</label>
                  <select id="cc-meeting" v-model.number="ccMeetingNo" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="n in selectedSectionMeetingsCount" :key="n" :value="n">
                      {{ tr(`ช่วงที่ ${n} (${selectedSectionObj?.blocks?.[n - 1] || 1} คาบ)`, `#${n} (${selectedSectionObj?.blocks?.[n - 1] || 1}p)`) }}
                    </option>
                  </select>
                </div>

                <div>
                  <label for="cc-day" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('วัน', 'Day') }}</label>
                  <select id="cc-day" v-model="ccDay" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="d in CANONICAL_DAYS" :key="d" :value="d">{{ d }}</option>
                  </select>
                </div>

                <div>
                  <label for="cc-period" class="mb-1 block text-xs font-semibold text-slate-700">
                    {{ ccType === 'pin_section' ? tr('คาบเริ่มต้น', 'Start Period') : tr('คาบที่ล็อก', 'Period') }}
                  </label>
                  <select id="cc-period" v-model.number="ccPeriod" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="p in ctx.periods" :key="p" :value="p">
                      {{ tr(`คาบ ${p}`, `Period ${p}`) }}
                    </option>
                  </select>
                </div>

                <div v-if="ccType === 'pin_section'">
                  <label for="cc-room" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ระบุห้อง', 'Room') }}</label>
                  <select id="cc-room" v-model="ccRoomId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option value="">{{ tr('เลือกห้องอัตโนมัติ', 'Auto room') }}</option>
                    <option v-for="rm in ctx.rooms" :key="rm.room_id" :value="rm.room_id">
                      {{ rm.room_id }} ({{ rm.room_type }} • {{ tr(`จุ ${rm.capacity}`, `cap ${rm.capacity}`) }})
                    </option>
                  </select>
                </div>
              </div>

              <!-- Instant Live Conflict Preview + Add Button -->
              <div class="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div
                  v-if="draftCheck"
                  role="status"
                  aria-live="polite"
                  class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border px-3 py-2 text-xs"
                  :class="
                    draftCheck.status === 'conflict'
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  "
                >
                  <AlertCircle v-if="draftCheck.status === 'conflict'" class="size-4 shrink-0 text-red-600" aria-hidden="true" />
                  <CheckCircle2 v-else class="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <div class="min-w-0 flex-1">
                    <span class="font-bold">
                      {{
                        draftCheck.status === 'conflict'
                          ? tr(`ขัดกับ ${draftCheck.conflictsWith.join(', ')}: `, `Conflicts ${draftCheck.conflictsWith.join(', ')}: `)
                          : tr('พร้อมเพิ่ม: ', 'Compatible: ')
                      }}
                    </span>
                    <span>{{ tr(draftCheck.messageTh, draftCheck.messageEn) }}</span>
                  </div>
                </div>

                <button
                  type="button"
                  class="btn min-h-10 shrink-0 px-4 text-xs"
                  :disabled="!draftConstraint"
                  @click="handleAddCustomConstraint"
                >
                  <Plus class="size-4" aria-hidden="true" />
                  <span>{{ tr('เพิ่มเงื่อนไขนี้', 'Add Rule') }}</span>
                </button>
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
                        {{ tr('ปิดใช้งาน', 'Disabled') }}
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
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </article>

          <!-- Right (5 cols): Soft Objectives S1-S3 -->
          <article class="card space-y-4 xl:col-span-5">
            <div class="flex items-center gap-2.5">
              <div class="icon-tile">
                <Sparkles class="size-5" aria-hidden="true" />
              </div>
              <div>
                <h3 class="text-base font-bold">{{ tr('น้ำหนักคุณภาพตาราง (S1–S3)', 'Schedule Quality Weights (S1–S3)') }}</h3>
                <p class="text-xs text-slate-500">
                  {{ tr('ยิ่งน้ำหนักสูง AI จะยิ่งให้ความสำคัญกับข้อนั้นมากขึ้น', 'Higher weight makes the AI prioritize that quality goal') }}
                </p>
              </div>
            </div>

            <div class="space-y-3">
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
                    <span class="rounded bg-primary-700 px-1.5 py-0.5 font-mono text-[11px] text-white">{{ rule.id }}</span>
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
                  <span class="text-slate-500">{{ tr('น้ำหนัก:', 'Weight:') }}</span>
                  <input
                    type="range"
                    min="1"
                    max="20"
                    :disabled="schedule.softConfig[rule.id]?.enabled === false"
                    :value="schedule.softConfig[rule.id]?.weight ?? rule.defaultWeight"
                    :aria-label="tr(`ปรับน้ำหนัก ${rule.id}`, `Adjust weight for ${rule.id}`)"
                    class="flex-1 accent-emerald-700"
                    @input="schedule.updateSoftRule(rule.id, { weight: Number($event.target.value) })"
                  />
                  <span class="w-7 text-right font-mono font-bold tabular-nums text-primary-900">
                    {{ schedule.softConfig[rule.id]?.weight ?? rule.defaultWeight }}
                  </span>
                </div>
              </div>
            </div>
          </article>
        </section>
      </div>

      <!-- =====================================================================
           TIER 4: REFERENCE & PRESENTATION TOOLS (Low Noise, Expand On Demand)
           ===================================================================== -->
      <div class="pt-2 space-y-4">
        <div class="flex flex-wrap items-baseline justify-between gap-2 px-1">
          <h2 class="text-base font-bold text-primary-900">
            {{ tr('ข้อมูลตรวจสอบและเครื่องมือเปรียบเทียบ', 'Diagnostics Reference & Benchmark') }}
          </h2>
          <p class="text-xs text-slate-500">
            {{ tr('รายละเอียดความจุห้องเรียน กฎบังคับ H1–H12 และผลเทียบประสิทธิภาพสำหรับนำเสนอ', 'Room capacity breakdown, H1–H12 rules, and judge benchmark tool') }}
          </p>
        </div>

        <!-- Collapsible Room Utilization + H1-H12 Rules Card -->
        <section class="card space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <div class="icon-tile">
                <ShieldCheck class="size-5" aria-hidden="true" />
              </div>
              <div>
                <h3 class="text-base font-bold">
                  {{ tr('ความจุห้องเรียนและกฎบังคับ H1–H12 (บังคับเปิดทุกข้อ)', 'Room Capacity & Hard Constraints H1–H12') }}
                </h3>
                <p class="text-xs text-slate-500">
                  {{
                    tr(
                      `ผ่านความพร้อม ${hardRulesReadyCount}/${HARD_RULES.length} ข้อ • ตรวจห้องเรียน ${diagnostics?.roomUtilization?.length || 0} ประเภท • นศ. ข้ามกลุ่ม ${diagnostics?.stats.trackedExtraStudents || 0} คน`,
                      `${hardRulesReadyCount}/${HARD_RULES.length} hard rules ready • ${diagnostics?.roomUtilization?.length || 0} room types • ${diagnostics?.stats.trackedExtraStudents || 0} retake students tracked`,
                    )
                  }}
                </p>
              </div>
            </div>

            <button
              type="button"
              class="btn-ghost min-h-10 px-3.5 py-2 text-xs"
              :aria-expanded="isReferenceOpen"
              @click="showReferencePanel = !showReferencePanel"
            >
              <ChevronUp v-if="isReferenceOpen" class="size-4" aria-hidden="true" />
              <ChevronDown v-else class="size-4" aria-hidden="true" />
              <span>{{ isReferenceOpen ? tr('ซ่อนรายละเอียด', 'Hide Details') : tr('ดูรายละเอียดทั้งหมด', 'Inspect Details') }}</span>
            </button>
          </div>

          <div v-if="isReferenceOpen" class="space-y-4 border-t border-slate-200 pt-4">
            <!-- Room Type Utilization Bars -->
            <div v-if="diagnostics?.roomUtilization?.length > 0" class="space-y-2">
              <p class="text-xs font-bold text-slate-700">
                {{ tr('อัตราการใช้งานห้องเรียนแยกตามประเภท', 'Room Utilization by Type') }}
              </p>
              <div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                <div
                  v-for="ru in diagnostics.roomUtilization"
                  :key="ru.roomType"
                  class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                >
                  <div class="flex items-center justify-between gap-1">
                    <span class="truncate font-mono font-bold text-slate-800">{{ ru.roomType }}</span>
                    <span
                      class="font-bold tabular-nums"
                      :class="ru.percent > 100 ? 'text-red-600' : ru.percent >= 85 ? 'text-amber-700' : 'text-primary-700'"
                    >
                      {{ ru.percent > 900 ? 'N/A' : `${ru.percent}%` }}
                    </span>
                  </div>
                  <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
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
            </div>

            <!-- H1-H12 Rules Grid -->
            <div class="space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-xs font-bold text-slate-700">
                  {{ tr('รายการข้อบังคับหลัก H1–H12', 'Hard Constraints H1–H12') }}
                </p>
                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary-700 hover:underline"
                  @click="showAllHardRules = !showAllHardRules"
                >
                  <span>{{ showAllHardRules ? tr('ย่อคำอธิบาย', 'Compact View') : tr('แสดงคำอธิบายครบทั้ง 12 ข้อ', 'Show Full Descriptions') }}</span>
                </button>
              </div>

              <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
            </div>
          </div>
        </section>

        <!-- Benchmark Compare Panel (Secondary Presentation Tool at Bottom) -->
        <section class="card space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <div class="icon-tile">
                <BarChart3 class="size-5" aria-hidden="true" />
              </div>
              <div>
                <h3 class="text-base font-bold">
                  {{ tr('เปรียบเทียบประสิทธิภาพ AI (Agentic vs CSP vs Greedy)', 'AI Benchmark Comparison (Agentic vs CSP vs Greedy)') }}
                </h3>
                <p class="text-xs text-slate-500">
                  {{ tr('ใช้ทดสอบเทียบคุณภาพและเวลาประมวลผลทั้ง 3 กลยุทธ์ด้วย Seed เดียวกันสำหรับนำเสนอกรรมการ', 'Side-by-side quality and runtime comparison on the same seed for evaluation') }}
                </p>
              </div>
            </div>
            <button
              type="button"
              class="btn-ghost min-h-10 px-4 py-2 text-xs"
              :disabled="schedule.benchmarkRunning || schedule.jobStatus === 'running'"
              @click="schedule.runBenchmarkCompare()"
            >
              <Loader2 v-if="schedule.benchmarkRunning" class="size-4 animate-spin" aria-hidden="true" />
              <BarChart3 v-else class="size-4" aria-hidden="true" />
              <span>
                {{
                  schedule.benchmarkRunning
                    ? tr('กำลังรันเทียบทั้ง 3 กลยุทธ์...', 'Running 3-strategy benchmark...')
                    : tr('เริ่มเทียบผล 3 กลยุทธ์', 'Run 3-Strategy Benchmark')
                }}
              </span>
            </button>
          </div>

          <div
            v-if="schedule.benchmarkResult?.comparison"
            class="flex flex-wrap items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-primary-900"
          >
            <Trophy class="size-4 text-amber-600" aria-hidden="true" />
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
                        aria-hidden="true"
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
        </section>
      </div>
    </template>
  </div>
</template>

<!-- Unscoped style block for Hero Command Bar & Dark Mode (AGENTS.md Rule 1 compliant) -->
<style>
.gen-page .gen-hero {
  background: linear-gradient(135deg, #065f46 0%, #047857 100%);
  border: 1px solid #047857;
  box-shadow: 0 8px 24px rgba(4, 120, 87, 0.16);
  color: #ffffff;
}

.gen-page .gen-hero-title {
  color: #ffffff;
}

.gen-page .gen-hero-sub {
  color: #d1fae5;
}

.gen-page .gen-hero-cta {
  background-color: #ffffff;
  color: #064e3b;
  transition: background-color 0.16s ease, box-shadow 0.16s ease, transform 0.14s ease;
}

.gen-page .gen-hero-cta:hover {
  background-color: #d1fae5;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.22);
  transform: translateY(-1px);
}

.gen-page .gen-hero-secondary {
  background-color: #064e3b;
  border: 1px solid #10b981;
  color: #ecfdf5;
  transition: background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, transform 0.14s ease;
}

.gen-page .gen-hero-secondary:hover {
  background-color: #059669;
  border-color: #6ee7b7;
  box-shadow: 0 6px 16px rgba(16, 185, 129, 0.28);
  transform: translateY(-1px);
}

.gen-page .gen-pill-ok {
  background-color: #d1fae5;
  color: #064e3b;
}

.gen-page .gen-pill-warn {
  background-color: #fef3c7;
  color: #78350f;
}

.gen-page .gen-pill-danger {
  background-color: #fee2e2;
  color: #7f1d1d;
}

.gen-page .gen-pill-subtle {
  background-color: #064e3b;
  color: #d1fae5;
}

/* Dark Mode overrides for Hero Command Bar */
:root[data-theme="dark"] .gen-page .gen-hero {
  background: linear-gradient(135deg, #0d3b2e 0%, #0f4c3a 100%);
  border-color: #10b981;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
}

:root[data-theme="dark"] .gen-page .gen-hero-title {
  color: #f0fdf4;
}

:root[data-theme="dark"] .gen-page .gen-hero-sub {
  color: #a7f3d0;
}

:root[data-theme="dark"] .gen-page .gen-hero-cta {
  background-color: #10b981;
  color: #04241a;
}

:root[data-theme="dark"] .gen-page .gen-hero-cta:hover {
  background-color: #34d399;
  box-shadow: 0 8px 22px rgba(52, 211, 153, 0.42);
  transform: translateY(-1px);
}

:root[data-theme="dark"] .gen-page .gen-hero-secondary {
  background-color: #092920;
  border-color: #2c6e59;
  color: #d1fae5;
}

:root[data-theme="dark"] .gen-page .gen-hero-secondary:hover {
  background-color: #104939;
  border-color: #34d399;
  box-shadow: 0 6px 16px rgba(52, 211, 153, 0.25);
  transform: translateY(-1px);
}

:root[data-theme="dark"] .gen-page .gen-pill-ok {
  background-color: #064e3b;
  color: #a7f3d0;
  border: 1px solid #10b981;
}

:root[data-theme="dark"] .gen-page .gen-pill-warn {
  background-color: #451a03;
  color: #fde68a;
  border: 1px solid #f59e0b;
}

:root[data-theme="dark"] .gen-page .gen-pill-danger {
  background-color: #450a0a;
  color: #fecaca;
  border: 1px solid #ef4444;
}

:root[data-theme="dark"] .gen-page .gen-pill-subtle {
  background-color: #092920;
  color: #a7f3d0;
  border: 1px solid #2c6e59;
}
</style>
