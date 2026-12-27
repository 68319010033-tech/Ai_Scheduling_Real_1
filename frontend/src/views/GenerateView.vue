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
import ActionModal from '../components/ActionModal.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { buildSchedulingContext, runProactiveDiagnostics } from '../lib/diagnostics'
import { formatAgentTraceStep } from '../lib/formatAgentTrace'
import { tr } from '../lib/preferences'
import { CANONICAL_DAYS, HARD_RULES, SOFT_RULES } from '../lib/schema'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()
const modalRef = ref(null)

// Progressive disclosure toggles (keep standard workflow calm & uncluttered)
const showAdvancedConfig = ref(false)
const showTechnicalDetails = ref(false)
const showAllHardRules = ref(false)
const showActivityLog = ref(false)

// Custom Constraint Builder state
const ccType = ref('pin_section')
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

const diagnostics = computed(() => {
  if (!dataset.isCoreInputReady) return null
  return runProactiveDiagnostics(dataset.tables, schedule.customConstraints, schedule.softConfig)
})

const hardRulesReadyCount = computed(() => {
  if (!diagnostics.value?.ruleBadges) return HARD_RULES.length
  return HARD_RULES.filter((r) => diagnostics.value.ruleBadges[r.id]?.status !== 'conflict').length
})

const enabledCustomCount = computed(
  () => schedule.customConstraints.filter((c) => c.enabled !== false).length,
)

// 3 primary UI states: 'running' | 'completed' | 'ready'
const pageState = computed(() => {
  if (schedule.jobStatus === 'running') return 'running'
  if (schedule.hasValidResult) return 'completed'
  return 'ready'
})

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

function handleAddCustomConstraint() {
  if (!draftConstraint.value) return
  const payload = { ...draftConstraint.value }
  delete payload.id
  schedule.addCustomConstraint(payload)
  ccLabel.value = ''
}

function describeCustomConstraint(c) {
  if (c.type === 'pin_section') {
    const roomPart = c.room_id ? ` · ${tr(`ห้อง ${c.room_id}`, `Room ${c.room_id}`)}` : ''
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
  { idx: 0, label: tr('ตรวจสอบข้อมูล', 'Check data') },
  { idx: 1, label: tr('ตรวจสอบเงื่อนไข', 'Verify constraints') },
  { idx: 2, label: tr('เตรียมช่วงเวลาและห้อง', 'Prepare slots & rooms') },
  { idx: 3, label: tr('จัดวางคาบเรียนและปรับสมดุล', 'Place classes & balance') },
  { idx: 4, label: tr('ตรวจสอบผลลัพธ์', 'Verify results') },
])

const solverStatusBadge = computed(() => {
  const raw = String(schedule.activeSchedule?.status || '').toUpperCase()
  if (raw === 'OPTIMAL') {
    return {
      code: 'OPTIMAL',
      label: tr('OPTIMAL (เหมาะสมที่สุด)', 'OPTIMAL'),
      cls: 'border-emerald-300 bg-white text-emerald-800',
    }
  }
  if (raw === 'PARTIAL') {
    return {
      code: 'PARTIAL',
      label: tr('PARTIAL (จัดได้บางส่วน)', 'PARTIAL'),
      cls: 'border-amber-300 bg-white text-amber-900',
    }
  }
  if (raw) {
    return {
      code: raw,
      label: raw === 'FEASIBLE' ? tr('FEASIBLE (ผ่านกฎครบทุกข้อ)', 'FEASIBLE') : raw,
      cls: 'border-sky-300 bg-sky-50 text-sky-700',
    }
  }
  return null
})

const activeScheduleSeed = computed(
  () => schedule.activeSchedule?.seed ?? schedule.seedValue,
)

const formattedClock = computed(() => {
  const sec = schedule.elapsedMs / 1000
  const mins = Math.floor(sec / 60)
  const rem = (sec % 60).toFixed(1).padStart(4, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
})

async function handleGenerateClick() {
  if (schedule.jobStatus === 'running') return

  if (schedule.hasValidResult) {
    const movedCount = schedule.activeSchedule?.movedKeys?.length || 0
    const warnMsg =
      movedCount > 0
        ? tr(
            `การจัดตารางใหม่จะแทนที่ตารางปัจจุบัน รวมถึงการย้ายคาบด้วยมือ ${movedCount} รายการที่คุณปรับไว้ (คุณสามารถบันทึกตารางเดิมลงคลังในหน้าดูตารางก่อนได้)`,
            `Regenerating will replace your current schedule, including ${movedCount} manual adjustment(s). You can save the current timetable in View & Edit first.`,
          )
        : tr(
            'การจัดตารางใหม่จะสร้างตารางชุดใหม่แทนที่ผลลัพธ์ปัจจุบัน ต้องการดำเนินการต่อหรือไม่?',
            'Regenerating will replace the current schedule with a newly generated one. Continue?',
          )
    const ok = await modalRef.value?.ask(warnMsg, tr('จัดตารางใหม่', 'Regenerate'), {
      title: tr('ยืนยันการจัดตารางสอนใหม่', 'Confirm Schedule Regeneration'),
      tone: movedCount > 0 ? 'danger' : 'primary',
    })
    if (!ok) return
  }

  schedule.runGeneration()
}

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
  <div class="workspace mx-auto max-w-4xl space-y-5 pb-16">
    <WorkflowHeader
      :title="tr('จัดตารางสอนอัตโนมัติ', 'Generate Timetable')"
      :description="
        tr(
          'จัดวางคาบเรียนทุกกลุ่มโดยไม่มีครู ห้องเรียน หรือนักศึกษาชนกัน พร้อมปรับแต่งเงื่อนไขเพิ่มเติมได้ตามต้องการ',
          'Automatically place all classes without teacher, room, or student conflicts.',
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
        {{ tr('กรุณานำเข้าและตรวจสอบข้อมูลทั้ง 9 ตารางก่อนเริ่มจัดตารางสอน', 'Please import and validate all 9 tables before generating a timetable.') }}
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
           PRIMARY WORKFLOW CARD (Strictly State-Dependent: Ready / Running / Completed)
           ===================================================================== -->

      <!-- STATE 1: RUNNING -->
      <section v-if="pageState === 'running'" class="card space-y-5 p-6" role="status" aria-live="polite">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-primary-700">
              <Loader2 class="size-5 animate-spin" aria-hidden="true" />
            </div>
            <div>
              <h2 class="text-lg font-bold text-slate-900">{{ tr('กำลังจัดตารางสอน...', 'Generating timetable...') }}</h2>
              <p class="text-xs text-slate-500">
                {{ tr('กำลังคำนวณและตรวจสอบเงื่อนไขทั้งหมด โปรดรอสักครู่', 'Calculating placements and verifying constraints.') }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <span class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-800">
              <Clock class="size-3.5 text-primary-700" aria-hidden="true" />
              <span>{{ formattedClock }}</span>
            </span>
            <button
              type="button"
              class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              @click="schedule.cancelActiveJob()"
            >
              <Square class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ยกเลิก', 'Cancel') }}</span>
            </button>
          </div>
        </div>

        <ol class="space-y-2">
          <li
            v-for="st in liveSteps"
            :key="st.idx"
            class="flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
            :class="
              schedule.currentStep > st.idx
                ? 'border-emerald-200 bg-emerald-50 text-primary-900'
                : schedule.currentStep === st.idx
                  ? 'border-primary-600 bg-white text-primary-900'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
            "
          >
            <CheckCircle2 v-if="schedule.currentStep > st.idx" class="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <Loader2 v-else-if="schedule.currentStep === st.idx" class="size-4 shrink-0 animate-spin text-primary-700" aria-hidden="true" />
            <span v-else class="inline-block size-2 rounded-full bg-slate-300" aria-hidden="true" />
            <span>{{ st.label }}</span>
          </li>
        </ol>
      </section>

      <!-- STATE 2: COMPLETED SCHEDULE (Primary Action = View Timetable; Regenerate = Secondary!) -->
      <section
        v-else-if="pageState === 'completed'"
        class="card space-y-5 p-6"
        :class="
          schedule.activeSchedule.audit.totalHardViolations === 0 && !schedule.rulesChangedSinceRun
            ? 'border-emerald-300 bg-emerald-50'
            : 'border-amber-300 bg-amber-50'
        "
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <div
              class="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-white"
              :class="schedule.activeSchedule.audit.totalHardViolations === 0 && !schedule.rulesChangedSinceRun ? 'bg-primary-700' : 'bg-amber-600'"
            >
              <CheckCircle2 v-if="schedule.activeSchedule.audit.totalHardViolations === 0 && !schedule.rulesChangedSinceRun" class="size-5" aria-hidden="true" />
              <AlertTriangle v-else class="size-5" aria-hidden="true" />
            </div>
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-xl font-bold text-slate-900">
                  {{
                    schedule.rulesChangedSinceRun
                      ? tr('จัดตารางแล้ว — แต่มีการเปลี่ยนข้อมูลหรือเงื่อนไขเพิ่มเติม', 'Schedule generated — data or rules changed')
                      : schedule.activeSchedule.audit.totalHardViolations === 0
                        ? tr('จัดตารางสำเร็จ', 'Timetable generated')
                        : tr(`จัดตารางแล้ว — พบข้อขัดแย้ง ${schedule.activeSchedule.audit.totalHardViolations} ข้อ`, `Generated with ${schedule.activeSchedule.audit.totalHardViolations} conflict(s)`)
                  }}
                </h2>
                <span
                  v-if="solverStatusBadge"
                  class="inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold tracking-wide"
                  :class="solverStatusBadge.cls"
                >
                  {{ solverStatusBadge.label }}
                </span>
              </div>
              <p class="text-sm text-slate-700">
                {{
                  tr(
                    `จัดครบ ${schedule.activeSchedule.entries.length} จาก ${diagnostics?.stats.totalMeetings} ช่วงเรียน · ${schedule.activeSchedule.audit.totalHardViolations === 0 ? 'ไม่พบคาบชนกัน' : `พบคาบชน ${schedule.activeSchedule.audit.totalHardViolations} ข้อ`}`,
                    `Placed ${schedule.activeSchedule.entries.length} of ${diagnostics?.stats.totalMeetings} class blocks · ${schedule.activeSchedule.audit.totalHardViolations === 0 ? '0 conflicts' : `${schedule.activeSchedule.audit.totalHardViolations} conflict(s)`}`,
                  )
                }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-slate-700">
              <span>Seed: {{ activeScheduleSeed }}</span>
            </span>
            <span class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-slate-700">
              <Clock class="size-3.5 text-primary-700" aria-hidden="true" />
              <span>{{ formattedClock }}</span>
            </span>
          </div>
        </div>

        <!-- Primary Action = View Timetable; Secondary = Regenerate & Export -->
        <div class="flex flex-wrap items-center gap-2.5">
          <RouterLink to="/timetable" class="btn min-h-11 px-5">
            <CalendarRange class="size-4" aria-hidden="true" />
            <span>{{ tr('เปิดดูตารางสอน', 'View timetable') }}</span>
            <ArrowRight class="size-4" aria-hidden="true" />
          </RouterLink>

          <button
            type="button"
            class="btn-ghost min-h-11 px-4"
            @click="handleGenerateClick"
          >
            <RefreshCw class="size-4" aria-hidden="true" />
            <span>{{ schedule.rulesChangedSinceRun ? tr('จัดตารางใหม่ด้วยข้อมูลล่าสุด', 'Regenerate with latest changes') : tr('จัดตารางใหม่', 'Regenerate') }}</span>
          </button>

          <RouterLink to="/export" class="btn-ghost min-h-11 px-4">
            <Download class="size-4" aria-hidden="true" />
            <span>{{ tr('ส่งออกเอกสาร', 'Export') }}</span>
          </RouterLink>
        </div>
      </section>

      <!-- STATE 3: BEFORE GENERATION (Ready / Blocked) -->
      <section class="card space-y-4 p-6" v-else>
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold"
              :class="
                diagnostics?.overallStatus === 'conflict'
                  ? 'bg-red-50 text-red-700'
                  : diagnostics?.overallStatus === 'tight'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-emerald-50 text-primary-800'
              "
            >
              <ShieldAlert v-if="diagnostics?.overallStatus === 'conflict'" class="size-3.5" aria-hidden="true" />
              <AlertTriangle v-else-if="diagnostics?.overallStatus === 'tight'" class="size-3.5" aria-hidden="true" />
              <ShieldCheck v-else class="size-3.5" aria-hidden="true" />
              <span>
                {{
                  diagnostics?.overallStatus === 'conflict'
                    ? tr(`พบข้อขัดแย้ง ${diagnostics.blockers.length} ข้อ`, `${diagnostics.blockers.length} blocking conflict(s)`)
                    : diagnostics?.overallStatus === 'tight'
                      ? tr(`พร้อมจัดตาราง (ทรัพยากรตึงตัว ${diagnostics.warnings.length} จุด)`, `Ready (${diagnostics.warnings.length} tight capacity notice)`)
                      : tr('ผ่านเงื่อนไขที่จำเป็นครบทั้งหมด', 'All required rules satisfied')
                }}
              </span>
            </span>
            <span v-if="enabledCustomCount > 0" class="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
              {{ tr(`เงื่อนไขพิเศษ ${enabledCustomCount} ข้อ`, `${enabledCustomCount} custom rule(s)`) }}
            </span>
            <span class="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-slate-700">
              Seed: {{ schedule.seedValue }}
            </span>
          </div>

          <h2 class="text-xl font-bold text-slate-900">
            {{
              diagnostics?.overallStatus === 'conflict'
                ? tr('ต้องแก้ไขข้อขัดแย้งก่อนจัดตาราง', 'Resolve conflicts before generating')
                : tr('พร้อมจัดตารางสอน', 'Ready to generate timetable')
            }}
          </h2>

          <p v-if="diagnostics" class="text-sm text-slate-600 tabular-nums">
            {{
              tr(
                `${diagnostics.stats.totalSections} ตอนเรียน · ${diagnostics.stats.totalMeetings} ช่วงเรียน (${diagnostics.stats.totalWeeklyPeriods} คาบ/สัปดาห์)`,
                `${diagnostics.stats.totalSections} sections · ${diagnostics.stats.totalMeetings} class blocks (${diagnostics.stats.totalWeeklyPeriods} periods/week)`,
              )
            }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            class="btn min-h-11 px-6"
            @click="handleGenerateClick"
          >
            <Play class="size-4" aria-hidden="true" />
            <span>{{ tr('เริ่มจัดตารางสอน', 'Generate schedule') }}</span>
          </button>

          <button
            type="button"
            class="btn-ghost min-h-11 px-4 text-xs"
            :aria-expanded="showAdvancedConfig"
            @click="showAdvancedConfig = !showAdvancedConfig"
          >
            <Settings2 class="size-4" aria-hidden="true" />
            <span>{{ tr('ตั้งค่าเพิ่มเติม', 'Additional settings') }}</span>
            <ChevronUp v-if="showAdvancedConfig" class="size-4" aria-hidden="true" />
            <ChevronDown v-else class="size-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      <!-- =====================================================================
           URGENT ACTIONABLE ALERTS (Only when blockers, timeout, or failure exist)
           ===================================================================== -->
      <section
        v-if="
          (diagnostics && (diagnostics.blockers.length > 0 || diagnostics.warnings.length > 0)) ||
          schedule.lastEngineError === 'TIMEOUT' ||
          schedule.lastFailureReasons.length > 0
        "
        class="space-y-3"
      >
        <!-- Proactive Blockers -->
        <div v-if="diagnostics && diagnostics.blockers.length > 0" role="alert" class="space-y-2.5 rounded-2xl border border-red-300 bg-red-50 p-4">
          <div class="flex items-start gap-2.5">
            <ShieldAlert class="mt-0.5 size-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <h3 class="text-sm font-bold text-red-900">
                {{ tr(`พบข้อขัดแย้งล่วงหน้า ${diagnostics.blockers.length} ข้อ`, `${diagnostics.blockers.length} blocking conflict(s) detected`) }}
              </h3>
              <p class="text-xs text-red-800">
                {{ tr('ปิดเงื่อนไขกำหนดเองที่ชนกันหรือปรับข้อมูลแล้วจึงเริ่มจัดตาราง', 'Disable conflicting custom rules or update data before generating.') }}
              </p>
            </div>
          </div>
          <div
            v-for="(b, idx) in diagnostics.blockers"
            :key="idx"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-white p-3 text-xs"
          >
            <div class="min-w-0 flex-1">
              <p class="font-bold text-red-900">{{ tr(b.titleTh, b.titleEn) }}</p>
              <p class="mt-0.5 text-slate-700">{{ tr(b.detailTh, b.detailEn) }}</p>
            </div>
            <button
              v-if="b.constraintId"
              type="button"
              class="btn-ghost min-h-9 border-red-200 px-3 py-1 text-xs text-red-700"
              @click="schedule.toggleCustomConstraint(b.constraintId)"
            >
              {{ tr('ปิดเงื่อนไขนี้', 'Disable rule') }}
            </button>
          </div>
        </div>

        <!-- Proactive Tight Capacity Warnings -->
        <div v-if="diagnostics && diagnostics.warnings.length > 0" role="status" class="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs">
          <p class="font-bold text-amber-900">
            {{ tr(`ข้อควรระวัง: ทรัพยากรตึงตัว ${diagnostics.warnings.length} จุด`, `Tight capacity notice (${diagnostics.warnings.length})`) }}
          </p>
          <div v-for="(w, idx) in diagnostics.warnings" :key="idx" class="rounded-xl border border-amber-200 bg-white p-2.5">
            <p class="font-bold text-amber-900">{{ tr(w.titleTh, w.titleEn) }}</p>
            <p class="mt-0.5 text-slate-700">{{ tr(w.detailTh, w.detailEn) }}</p>
          </div>
        </div>

        <!-- Timeout Fallback -->
        <div v-if="schedule.lastEngineError === 'TIMEOUT'" class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs">
          <div>
            <p class="font-bold text-amber-900">{{ tr('เซิร์ฟเวอร์ใช้เวลาเกินกำหนด', 'Server solver timed out') }}</p>
            <p class="mt-0.5 text-amber-800">{{ tr('สามารถจัดตารางด่วนบนเบราว์เซอร์ได้ทันที', 'Run the fast in-browser solver immediately.') }}</p>
          </div>
          <button type="button" class="btn min-h-10 px-4 text-xs" @click="schedule.runGeneration({ forceLocal: true })">
            <Zap class="size-4" aria-hidden="true" />
            <span>{{ tr('จัดตารางด่วนบนเครื่อง', 'Run fast local solver') }}</span>
          </button>
        </div>

        <!-- Root-Cause Failure Panel -->
        <div v-if="schedule.lastFailureReasons.length > 0" role="alert" class="space-y-2.5 rounded-2xl border border-red-300 bg-red-50 p-4">
          <div class="flex items-start gap-2.5">
            <AlertCircle class="mt-0.5 size-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <h3 class="text-sm font-bold text-red-900">
                {{ tr(`สาเหตุที่จัดตารางไม่ได้ (${schedule.lastFailureReasons.length} รายการ)`, `Why scheduling failed (${schedule.lastFailureReasons.length})`) }}
              </h3>
            </div>
          </div>
          <div
            v-for="(reason, idx) in schedule.lastFailureReasons"
            :key="idx"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-white p-3 text-xs"
          >
            <div class="min-w-0 flex-1">
              <p class="font-bold text-red-900">{{ tr(reason.titleTh, reason.titleEn) }}</p>
              <p class="mt-0.5 text-slate-700">{{ tr(reason.detailTh, reason.detailEn) }}</p>
            </div>
            <button
              v-if="reason.constraintId"
              type="button"
              class="btn-ghost min-h-9 border-red-200 px-3 py-1 text-xs text-red-700"
              @click="schedule.toggleCustomConstraint(reason.constraintId)"
            >
              {{ tr('ปิดเงื่อนไขนี้', 'Disable rule') }}
            </button>
          </div>
        </div>
      </section>

      <!-- =====================================================================
           COLLAPSIBLE SECTION A: ADDITIONAL SETTINGS (Custom Rules, S1-S3, Seed/Time)
           ===================================================================== -->
      <section class="card space-y-4">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
          :aria-expanded="showAdvancedConfig"
          @click="showAdvancedConfig = !showAdvancedConfig"
        >
          <div class="flex items-center gap-2.5">
            <SlidersHorizontal class="size-4 text-primary-700" aria-hidden="true" />
            <div>
              <h2 class="text-sm font-bold text-slate-900">
                {{ tr('ตั้งค่าเพิ่มเติม (เงื่อนไขกำหนดเอง, น้ำหนักคุณภาพ, Seed/เวลา)', 'Additional Settings (Custom Rules, Quality Weights, Seed & Time)') }}
              </h2>
              <p class="text-xs text-slate-500">
                {{
                  enabledCustomCount > 0
                    ? tr(`เปิดใช้เงื่อนไขกำหนดเอง ${enabledCustomCount} ข้อ · Seed ${schedule.seedValue}`, `${enabledCustomCount} custom rule(s) active · Seed ${schedule.seedValue}`)
                    : tr('ไม่จำเป็นต้องตั้งค่าหากต้องการจัดตามกฎมาตรฐาน', 'Optional — leave closed for standard scheduling rules')
                }}
              </p>
            </div>
          </div>
          <ChevronUp v-if="showAdvancedConfig" class="size-4 shrink-0 text-slate-500" aria-hidden="true" />
          <ChevronDown v-else class="size-4 shrink-0 text-slate-500" aria-hidden="true" />
        </button>

        <div v-if="showAdvancedConfig" class="space-y-6 border-t border-slate-200 pt-4">
          <!-- Custom Constraints -->
          <div class="space-y-3">
            <h3 class="text-sm font-bold text-slate-900">{{ tr('เงื่อนไขกำหนดเอง (ปักหมุดวิชา / ล็อกเวลา)', 'Custom Constraints (Pin Class / Block Slot)') }}</h3>

            <div class="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div class="grid gap-3 sm:grid-cols-2">
                <div>
                  <label for="cc-type" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ประเภทเงื่อนไข', 'Rule type') }}</label>
                  <select id="cc-type" v-model="ccType" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option value="pin_section">{{ tr('ปักหมุดตอนเรียน (วัน/คาบ/ห้อง)', 'Pin section (Day/Period/Room)') }}</option>
                    <option value="block_teacher">{{ tr('ล็อกเวลาครูไม่ว่างเพิ่มเติม', 'Block extra teacher slot') }}</option>
                    <option value="block_group">{{ tr('ล็อกเวลากลุ่มเรียนเพิ่มเติม', 'Block extra group slot') }}</option>
                  </select>
                </div>
                <div>
                  <label for="cc-label" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('หมายเหตุ (ไม่บังคับ)', 'Note (optional)') }}</label>
                  <input
                    id="cc-label"
                    v-model="ccLabel"
                    type="text"
                    :placeholder="tr('เช่น ประชุมแผนก / ล็อกวิชาหลักเช้าจันทร์', 'e.g. Dept meeting')"
                    class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <template v-if="ccType === 'pin_section'">
                  <label for="cc-sec" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกตอนเรียน', 'Select section') }}</label>
                  <select id="cc-sec" v-model="ccSectionId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="sec in ctx.sections" :key="sec.section_id" :value="sec.section_id">
                      {{ sec.section_id }} — {{ sec.subject_id }} {{ sec.subject_name }} ({{ sec.teacher_id }} • {{ sec.group_ids.join(';') }})
                    </option>
                  </select>
                </template>
                <template v-else-if="ccType === 'block_teacher'">
                  <label for="cc-teacher" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกครูผู้สอน', 'Select teacher') }}</label>
                  <select id="cc-teacher" v-model="ccTeacherId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="t in ctx.teachers" :key="t.teacher_id" :value="t.teacher_id">
                      {{ t.teacher_id }} — {{ t.teacher_name }} ({{ t.department }})
                    </option>
                  </select>
                </template>
                <template v-else>
                  <label for="cc-group" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('เลือกกลุ่มเรียน', 'Select group') }}</label>
                  <select id="cc-group" v-model="ccGroupId" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="g in ctx.groups" :key="g.group_id" :value="g.group_id">
                      {{ g.group_id }} — {{ g.group_name }}
                    </option>
                  </select>
                </template>
              </div>

              <div class="grid gap-3 sm:grid-cols-2">
                <div v-if="ccType === 'pin_section'">
                  <label for="cc-meeting" class="mb-1 block text-xs font-semibold text-slate-700">{{ tr('ช่วงที่', 'Block #') }}</label>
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
                    {{ ccType === 'pin_section' ? tr('คาบเริ่มต้น', 'Start period') : tr('คาบที่ล็อก', 'Period') }}
                  </label>
                  <select id="cc-period" v-model.number="ccPeriod" class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900">
                    <option v-for="p in ctx.periods" :key="p" :value="p">{{ tr(`คาบ ${p}`, `Period ${p}`) }}</option>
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

              <div class="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div
                  v-if="draftCheck"
                  role="status"
                  aria-live="polite"
                  class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border px-3 py-2 text-xs"
                  :class="draftCheck.status === 'conflict' ? 'border-red-300 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
                >
                  <AlertCircle v-if="draftCheck.status === 'conflict'" class="size-4 shrink-0 text-red-600" aria-hidden="true" />
                  <CheckCircle2 v-else class="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span class="min-w-0 flex-1">{{ tr(draftCheck.messageTh, draftCheck.messageEn) }}</span>
                </div>
                <button type="button" class="btn-ghost min-h-10 shrink-0 px-4 text-xs" :disabled="!draftConstraint" @click="handleAddCustomConstraint">
                  <Plus class="size-4" aria-hidden="true" />
                  <span>{{ tr('เพิ่มเงื่อนไข', 'Add rule') }}</span>
                </button>
              </div>
            </div>

            <!-- Saved Custom Constraints -->
            <div v-if="schedule.customConstraints.length > 0" class="space-y-2">
              <div
                v-for="c in schedule.customConstraints"
                :key="c.id"
                class="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs"
                :class="
                  c.enabled === false
                    ? 'border-slate-200 bg-slate-50 opacity-65'
                    : diagnostics?.customBadges?.[c.id]?.status === 'conflict'
                      ? 'border-red-300 bg-red-50'
                      : 'border-slate-200 bg-white'
                "
              >
                <div class="flex min-w-0 flex-1 items-start gap-2.5">
                  <input
                    type="checkbox"
                    :checked="c.enabled !== false"
                    class="mt-1"
                    :aria-label="tr(`เปิดหรือปิดเงื่อนไข ${c.label}`, `Toggle rule ${c.label}`)"
                    @change="schedule.toggleCustomConstraint(c.id)"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="font-bold text-slate-800">{{ c.label }}</p>
                    <p class="text-slate-600">{{ describeCustomConstraint(c) }}</p>
                  </div>
                </div>
                <button
                  type="button"
                  class="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600"
                  :aria-label="tr(`ลบเงื่อนไข ${c.label}`, `Delete ${c.label}`)"
                  @click="schedule.removeCustomConstraint(c.id)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <!-- Soft Objective Weights (S1-S3) -->
          <div class="space-y-3 border-t border-slate-200 pt-4">
            <div class="flex items-center gap-2">
              <Sparkles class="size-4 text-primary-700" aria-hidden="true" />
              <h3 class="text-sm font-bold text-slate-900">{{ tr('น้ำหนักคุณภาพตาราง (S1–S3)', 'Schedule Quality Weights (S1–S3)') }}</h3>
            </div>
            <div class="grid gap-3 sm:grid-cols-3">
              <div v-for="rule in SOFT_RULES" :key="rule.id" class="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <label class="inline-flex cursor-pointer items-center gap-2 font-bold text-slate-800">
                  <input
                    type="checkbox"
                    :checked="schedule.softConfig[rule.id]?.enabled !== false"
                    @change="schedule.updateSoftRule(rule.id, { enabled: $event.target.checked })"
                  />
                  <span>{{ tr(rule.titleTh, rule.titleEn) }}</span>
                </label>
                <div class="mt-2.5 flex items-center gap-2">
                  <input
                    type="range"
                    min="1"
                    max="20"
                    :disabled="schedule.softConfig[rule.id]?.enabled === false"
                    :value="schedule.softConfig[rule.id]?.weight ?? rule.defaultWeight"
                    :aria-label="tr(`น้ำหนัก ${rule.id}`, `Weight for ${rule.id}`)"
                    class="flex-1 accent-emerald-700"
                    @input="schedule.updateSoftRule(rule.id, { weight: Number($event.target.value) })"
                  />
                  <span class="w-6 text-right font-mono font-bold tabular-nums text-primary-900">
                    {{ schedule.softConfig[rule.id]?.weight ?? rule.defaultWeight }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Seed & Processing Time Limit -->
          <div class="space-y-3 border-t border-slate-200 pt-4">
            <h3 class="text-sm font-bold text-slate-900">{{ tr('ค่าสุ่ม (Seed) และเวลาคำนวณสูงสุด', 'Seed & Time Limit') }}</h3>
            <div class="flex flex-wrap items-end gap-4 text-xs">
              <div>
                <label for="seed-mode" class="mb-1 block font-semibold text-slate-700">{{ tr('โหมด Seed', 'Seed mode') }}</label>
                <select
                  id="seed-mode"
                  v-model="schedule.seedMode"
                  class="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  @change="schedule.persistConfig()"
                >
                  <option value="fixed">{{ tr('คงที่ (ซ้ำผลเดิมได้)', 'Fixed (Reproducible)') }}</option>
                  <option value="roll">{{ tr('เพิ่มทีละ 1 ทุกรอบ', 'Roll (+1 each run)') }}</option>
                  <option value="random">{{ tr('สุ่มใหม่ทุกรอบ', 'Random each run') }}</option>
                </select>
              </div>
              <div>
                <label for="seed-val" class="mb-1 block font-semibold text-slate-700">{{ tr('ค่า Seed', 'Seed value') }}</label>
                <input
                  id="seed-val"
                  v-model.number="schedule.seedValue"
                  type="number"
                  class="min-h-10 w-28 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums text-slate-900"
                  @change="schedule.persistConfig()"
                />
              </div>
              <div>
                <label for="time-limit" class="mb-1 block font-semibold text-slate-700">{{ tr('จำกัดเวลา (วินาที)', 'Time limit (sec)') }}</label>
                <input
                  id="time-limit"
                  v-model.number="schedule.timeLimitSec"
                  type="number"
                  min="3"
                  max="60"
                  class="min-h-10 w-24 rounded-lg border border-slate-300 bg-white px-2.5 text-xs tabular-nums text-slate-900"
                  @change="schedule.persistConfig()"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- =====================================================================
           COLLAPSIBLE SECTION B: TECHNICAL DETAILS, DIAGNOSTICS & BENCHMARK
           ===================================================================== -->
      <section class="card space-y-4">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
          :aria-expanded="showTechnicalDetails"
          @click="showTechnicalDetails = !showTechnicalDetails"
        >
          <div class="flex items-center gap-2.5">
            <BarChart3 class="size-4 text-primary-700" aria-hidden="true" />
            <div>
              <h2 class="text-sm font-bold text-slate-900">
                {{ tr('รายละเอียดการทำงาน ความจุห้อง และเครื่องมือเปรียบเทียบ', 'Execution Details, Diagnostics & Benchmark') }}
              </h2>
              <p class="text-xs text-slate-500">
                {{
                  tr(
                    `กฎบังคับ H1–H12 ผ่าน ${hardRulesReadyCount}/${HARD_RULES.length} ข้อ · ความจุห้อง ${diagnostics?.roomUtilization?.length || 0} ประเภท`,
                    `H1–H12 ready ${hardRulesReadyCount}/${HARD_RULES.length} · ${diagnostics?.roomUtilization?.length || 0} room types`,
                  )
                }}
              </p>
            </div>
          </div>
          <ChevronUp v-if="showTechnicalDetails" class="size-4 shrink-0 text-slate-500" aria-hidden="true" />
          <ChevronDown v-else class="size-4 shrink-0 text-slate-500" aria-hidden="true" />
        </button>

        <div v-if="showTechnicalDetails" class="space-y-6 border-t border-slate-200 pt-4">
          <!-- Human-Readable AI Execution Steps -->
          <div v-if="formattedAgentTrace.length > 0" class="space-y-2">
            <div class="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Bot class="size-4 text-primary-700" aria-hidden="true" />
              <span>{{ tr('ขั้นตอนการทำงานของตัวจัดตารางล่าสุด', 'Latest Solver Execution Summary') }}</span>
            </div>
            <ol class="space-y-1.5">
              <li
                v-for="(step, idx) in formattedAgentTrace"
                :key="idx"
                class="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
              >
                <div class="min-w-0 flex-1 space-y-0.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="rounded bg-white px-1.5 py-0.5 text-[11px] font-bold text-primary-800">{{ step.stepLabel }}</span>
                    <span v-if="step.title" class="font-semibold text-slate-900">{{ step.title }}</span>
                    <span v-if="step.statusLabel" class="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                      {{ step.statusLabel }}
                    </span>
                  </div>
                  <p v-if="step.description" class="text-slate-600">{{ step.description }}</p>
                </div>
                <span v-if="step.durationLabel" class="shrink-0 font-mono text-[11px] tabular-nums text-slate-500">{{ step.durationLabel }}</span>
              </li>
            </ol>

            <div v-if="schedule.activityFeed.length > 0" class="pt-1">
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-primary-800"
                @click="showActivityLog = !showActivityLog"
              >
                <Terminal class="size-3.5" aria-hidden="true" />
                <span>{{ showActivityLog ? tr('ซ่อนบันทึกการทำงาน', 'Hide activity log') : tr(`ดูบันทึกการทำงาน (${schedule.activityFeed.length})`, `View activity log (${schedule.activityFeed.length})`) }}</span>
              </button>
              <div v-if="showActivityLog" class="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div v-for="(item, idx) in schedule.activityFeed" :key="idx" class="flex items-start gap-2">
                  <span class="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">{{ item.time }}</span>
                  <span class="text-slate-700">{{ tr(item.messageTh, item.messageEn) }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Room Utilization -->
          <div v-if="diagnostics?.roomUtilization?.length > 0" class="space-y-2">
            <h3 class="text-xs font-bold text-slate-800">{{ tr('อัตราการใช้งานห้องเรียนตามประเภท', 'Room Utilization by Type') }}</h3>
            <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div v-for="ru in diagnostics.roomUtilization" :key="ru.roomType" class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div class="flex items-center justify-between gap-1">
                  <span class="truncate font-mono font-bold text-slate-800">{{ ru.roomType }}</span>
                  <span class="font-bold tabular-nums" :class="ru.percent > 100 ? 'text-red-600' : ru.percent >= 85 ? 'text-amber-700' : 'text-primary-700'">
                    {{ ru.percent > 900 ? 'N/A' : `${ru.percent}%` }}
                  </span>
                </div>
                <p class="mt-1 text-[11px] tabular-nums text-slate-500">
                  {{ tr(`${ru.requiredPeriods}/${ru.capacityPeriods} คาบ (${ru.roomsCount} ห้อง)`, `${ru.requiredPeriods}/${ru.capacityPeriods}p (${ru.roomsCount} rooms)`) }}
                </p>
              </div>
            </div>
          </div>

          <!-- H1-H12 Rules Status -->
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-bold text-slate-800">{{ tr('ข้อบังคับหลัก H1–H12', 'Hard Constraints H1–H12') }}</h3>
              <button type="button" class="cursor-pointer text-xs font-semibold text-primary-700 hover:underline" @click="showAllHardRules = !showAllHardRules">
                {{ showAllHardRules ? tr('ย่อคำอธิบาย', 'Compact') : tr('แสดงคำอธิบายครบ 12 ข้อ', 'Show descriptions') }}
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
                  <span class="truncate font-bold text-slate-800">{{ rule.id }} · {{ tr(rule.titleTh, rule.titleEn) }}</span>
                  <span
                    v-if="diagnostics?.ruleBadges?.[rule.id]"
                    class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
                    :class="ruleBadgeStyle(diagnostics.ruleBadges[rule.id].status)"
                  >
                    {{ tr(diagnostics.ruleBadges[rule.id].shortTh, diagnostics.ruleBadges[rule.id].shortEn) }}
                  </span>
                </div>
                <p v-if="showAllHardRules" class="mt-1 text-[11px] text-slate-600">{{ tr(rule.descTh, rule.descEn) }}</p>
              </div>
            </div>
          </div>

          <!-- Benchmark Comparison -->
          <div class="space-y-3 border-t border-slate-200 pt-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-xs font-bold text-slate-800">{{ tr('เปรียบเทียบประสิทธิภาพตัวจัดตาราง (Benchmark)', 'Solver Benchmark Comparison') }}</h3>
                <p class="text-xs text-slate-500">{{ tr('เปรียบเทียบผลลัพธ์ระหว่าง Agentic AI, CSP และ Greedy ด้วย Seed เดียวกัน', 'Compare Agentic AI, CSP, and Greedy on the same seed.') }}</p>
              </div>
              <button
                type="button"
                class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs"
                :disabled="schedule.benchmarkRunning || schedule.jobStatus === 'running'"
                @click="schedule.runBenchmarkCompare()"
              >
                <Loader2 v-if="schedule.benchmarkRunning" class="size-3.5 animate-spin" aria-hidden="true" />
                <BarChart3 v-else class="size-3.5" aria-hidden="true" />
                <span>{{ schedule.benchmarkRunning ? tr('กำลังเปรียบเทียบ...', 'Running benchmark...') : tr('เริ่มเปรียบเทียบ', 'Run benchmark') }}</span>
              </button>
            </div>

            <div v-if="schedule.benchmarkResult?.runs?.length" class="overflow-x-auto rounded-xl border border-slate-200">
              <table class="font-table w-full border-collapse text-left text-xs">
                <thead class="bg-slate-50">
                  <tr class="border-b border-slate-200">
                    <th class="px-3 py-2 font-bold">{{ tr('วิธีจัดตาราง', 'Method') }}</th>
                    <th class="px-3 py-2 font-bold">{{ tr('สถานะ', 'Status') }}</th>
                    <th class="px-3 py-2 text-center font-bold">{{ tr('คาบชน', 'Conflicts') }}</th>
                    <th class="px-3 py-2 text-center font-bold">{{ tr('คาบว่าง S1', 'S1') }}</th>
                    <th class="px-3 py-2 text-center font-bold">{{ tr('สมดุลครู S2', 'S2') }}</th>
                    <th class="px-3 py-2 text-center font-bold">{{ tr('เกิน 7 คาบ', 'S3') }}</th>
                    <th class="px-3 py-2 text-right font-bold">{{ tr('เวลา', 'Time') }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr
                    v-for="row in schedule.benchmarkResult.runs"
                    :key="row.strategy"
                    :class="row.strategy === schedule.benchmarkResult.winnerStrategy ? 'bg-emerald-50 font-semibold' : ''"
                  >
                    <td class="whitespace-nowrap px-3 py-2">
                      <span class="inline-flex items-center gap-1 font-bold text-primary-900">
                        <Trophy v-if="row.strategy === schedule.benchmarkResult.winnerStrategy" class="size-3.5 text-amber-600" aria-hidden="true" />
                        <span>{{ formatStrategyLabel(row.strategy) }}</span>
                      </span>
                    </td>
                    <td class="px-3 py-2 font-mono text-[11px]">{{ row.status }}</td>
                    <td class="px-3 py-2 text-center font-bold tabular-nums" :class="row.hardViolations === 0 ? 'text-emerald-700' : 'text-red-600'">
                      {{ row.hardViolations }}
                    </td>
                    <td class="px-3 py-2 text-center tabular-nums">{{ row.s1Gaps }}</td>
                    <td class="px-3 py-2 text-center tabular-nums">{{ row.s2Imbalance }}</td>
                    <td class="px-3 py-2 text-center tabular-nums">{{ row.s3Over7Days }}</td>
                    <td class="px-3 py-2 text-right tabular-nums text-slate-600">{{ row.durationMs }} ms</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </template>

    <ActionModal ref="modalRef" />
  </div>
</template>
