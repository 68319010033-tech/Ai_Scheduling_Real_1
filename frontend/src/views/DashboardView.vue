<script setup>
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  Download,
  FileCheck2,
  FileJson,
  FolderOpen,
  RefreshCw,
  Save,
  Tag,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-vue-next'
import ActionModal from '../components/ActionModal.vue'
import { checkBackendHealth } from '../lib/api'
import { triggerDownloadBlob } from '../lib/csv'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMAS } from '../lib/schema'
import { formatBackupError } from '../lib/uploadErrors'
import { SAMPLE_CATALOG } from '../mocks/sampleDataset'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const router = useRouter()
const dataset = useDatasetStore()
const schedule = useScheduleStore()

const healthStatus = ref('checking') // 'checking' | 'ready' | 'attention' | 'unavailable'
const healthLatency = ref(null)
const healthAdapter = ref('')
const termInput = ref(dataset.workspaceLabel)
const termSavedNotice = ref(false)
const showAdvanced = ref(false)
const showSamples = ref(false)
const loadingSample = ref(false)
const backupInputRef = ref(null)
const modalRef = ref(null)
const backupNotice = ref({ type: '', text: '' })

// 3 clear contextual dashboard states: 'new' | 'in_progress' | 'completed'
const dashboardState = computed(() => {
  if (!dataset.hasAnyData) return 'new'
  if (schedule.hasValidResult) return 'completed'
  return 'in_progress'
})

const validationErrorCount = computed(() =>
  dataset.validationState?.status === 'issues' ? dataset.validationState.errors?.length || 0 : 0,
)

const readinessPercent = computed(() =>
  Math.round((dataset.loadedCount / TABLE_SCHEMAS.length) * 100),
)

const inProgressSummary = computed(() => {
  if (!dataset.allTablesLoaded) {
    return {
      stepLabel: tr('ขั้นตอนที่ 1 จาก 4 · นำเข้าข้อมูล', 'Step 1 of 4 · Import data'),
      title: tr(
        `นำเข้าแล้ว ${dataset.loadedCount} จาก ${TABLE_SCHEMAS.length} ตาราง`,
        `${dataset.loadedCount} of ${TABLE_SCHEMAS.length} tables imported`,
      ),
      desc: tr(
        `ยังขาดอีก ${dataset.missingTables.length} ตาราง: ${dataset.missingTables.slice(0, 3).map((t) => tr(t.labelTh, t.labelEn)).join(', ')}${dataset.missingTables.length > 3 ? ' ...' : ''}`,
        `${dataset.missingTables.length} missing: ${dataset.missingTables.slice(0, 3).map((t) => t.key).join(', ')}${dataset.missingTables.length > 3 ? ' ...' : ''}`,
      ),
      to: '/upload',
      cta: tr('นำเข้าตารางที่เหลือ', 'Import missing tables'),
      tone: 'amber',
    }
  }
  if (dataset.validationState?.status === 'issues' && validationErrorCount.value > 0) {
    return {
      stepLabel: tr('ขั้นตอนที่ 2 จาก 4 · ตรวจสอบข้อมูล', 'Step 2 of 4 · Validate data'),
      title: tr(
        `พบข้อผิดพลาด ${validationErrorCount.value} รายการที่ต้องแก้ไข`,
        `${validationErrorCount.value} validation issue(s) need attention`,
      ),
      desc: tr(
        'ตรวจสอบและแก้ไขข้อผิดพลาดก่อนเริ่มจัดตารางสอนอัตโนมัติ',
        'Review and resolve these issues before generating your timetable.',
      ),
      to: '/validate',
      cta: tr('แก้ไขข้อผิดพลาด', 'Fix issues'),
      tone: 'red',
    }
  }
  if (dataset.validationState?.status !== 'passed') {
    return {
      stepLabel: tr('ขั้นตอนที่ 2 จาก 4 · ตรวจสอบข้อมูล', 'Step 2 of 4 · Validate data'),
      title: tr('นำเข้าครบ 9 ตารางแล้ว พร้อมตรวจสอบความถูกต้อง', 'All 9 tables imported — ready to validate'),
      desc: tr(
        `รวม ${dataset.summaryCounts.sections.toLocaleString()} ตอนเรียน (${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} คาบ/สัปดาห์) ตรวจสอบข้อมูลก่อนจัดตาราง`,
        `${dataset.summaryCounts.sections.toLocaleString()} sections (${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} periods/week). Validate before generating.`,
      ),
      to: '/validate',
      cta: tr('ตรวจสอบข้อมูล', 'Validate data'),
      tone: 'emerald',
    }
  }
  return {
    stepLabel: tr('ขั้นตอนที่ 3 จาก 4 · จัดตารางสอน', 'Step 3 of 4 · Generate schedule'),
    title: tr('ข้อมูลผ่านการตรวจสอบแล้ว พร้อมจัดตารางสอน', 'Data validated — ready to generate schedule'),
    desc: tr(
      `${dataset.summaryCounts.sections.toLocaleString()} ตอนเรียน · ${dataset.summaryCounts.teachers} ครู · ${dataset.summaryCounts.rooms} ห้องเรียน · ${dataset.summaryCounts.groups} กลุ่มเรียน`,
      `${dataset.summaryCounts.sections.toLocaleString()} sections · ${dataset.summaryCounts.teachers} teachers · ${dataset.summaryCounts.rooms} rooms · ${dataset.summaryCounts.groups} groups`,
    ),
    to: '/generate',
    cta: tr('เริ่มจัดตารางสอน', 'Generate schedule'),
    tone: 'emerald',
  }
})

const recentSavedDatasets = computed(() => (dataset.savedDatasets || []).slice(0, 3))

async function refreshHealth() {
  healthStatus.value = 'checking'
  const res = await checkBackendHealth()
  healthStatus.value = res.status
  healthLatency.value = res.latencyMs
  healthAdapter.value = res.dbAdapter || ''
}

function saveTermLabel() {
  dataset.setWorkspaceLabel(termInput.value)
  termSavedNotice.value = true
  setTimeout(() => {
    termSavedNotice.value = false
  }, 3000)
}

async function handleLoadSample(sampleId) {
  loadingSample.value = true
  try {
    await dataset.loadSampleById(sampleId)
    showSamples.value = false
    router.push('/validate')
  } finally {
    loadingSample.value = false
  }
}

async function handleOpenSavedDataset(item) {
  const ok = await dataset.loadSavedSnapshot(item)
  if (ok) {
    schedule.clearActiveSchedule()
    router.push('/validate')
  }
}

function exportInputBackup() {
  if (!dataset.hasAnyData) return
  const payload = dataset.buildInputBackupPayload()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  const stamp = new Date().toISOString().slice(0, 10)
  triggerDownloadBlob(blob, `vocational-input-backup-${stamp}.json`)
  backupNotice.value = {
    type: 'success',
    text: tr('ส่งออกไฟล์สำรองข้อมูล (JSON) เรียบร้อยแล้ว', 'Input JSON backup exported.'),
  }
}

async function handleRestoreBackup(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return

  const ok = await modalRef.value?.ask(
    tr(
      `ต้องการกู้คืนชุดข้อมูลจากไฟล์ '${file.name}' ใช่หรือไม่? (หากไฟล์ไม่ถูกต้อง ข้อมูลเดิมจะยังคงอยู่)`,
      `Restore dataset from '${file.name}'? Existing data remains safe if the file is invalid.`,
    ),
    tr('กู้คืนข้อมูล', 'Restore'),
    { title: tr('ยืนยันการกู้คืนข้อมูล', 'Confirm Backup Restore'), tone: 'primary' },
  )
  if (!ok) return

  try {
    const res = await dataset.restoreInputBackupFile(file)
    termInput.value = dataset.workspaceLabel
    backupNotice.value = {
      type: 'success',
      text: tr(
        `กู้คืนข้อมูลสำเร็จ ${res.restoredTables} ตาราง`,
        `Restored ${res.restoredTables} table(s) successfully.`,
      ),
    }
  } catch (err) {
    backupNotice.value = {
      type: 'error',
      text: formatBackupError(err),
    }
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  dataset.refreshBackendDatasets()
  termInput.value = dataset.workspaceLabel
  refreshHealth()
})
</script>

<template>
  <div class="workspace mx-auto max-w-4xl space-y-6">
    <!-- Clean Page Header -->
    <header class="space-y-1">
      <h1 class="text-2xl font-bold tracking-tight text-primary-900">
        {{ tr('ภาพรวมการจัดตาราง', 'Scheduling Overview') }}
      </h1>
      <p class="text-sm text-slate-600">
        {{ dataset.workspaceLabel }}
        <span v-if="dataset.datasetName" class="font-medium text-primary-700"> · {{ dataset.datasetName }}</span>
      </p>
    </header>

    <!-- =====================================================================
         STATE A — NEW USER (No data imported yet; zero clutter, zero empty stats)
         ===================================================================== -->
    <section v-if="dashboardState === 'new'" class="card space-y-5 p-6 sm:p-8">
      <div class="space-y-2">
        <h2 class="text-xl font-bold text-slate-900">
          {{ tr('เริ่มต้นจัดตารางเรียนตารางสอน', 'Start building your timetable') }}
        </h2>
        <p class="max-w-xl text-sm text-slate-600">
          {{
            tr(
              'นำเข้าไฟล์ข้อมูล 9 ตาราง (Excel, CSV หรือ ZIP) จากนั้นตรวจสอบความถูกต้อง จัดตารางอัตโนมัติ และส่งออกเอกสารพร้อมใช้งาน',
              'Import your 9 scheduling tables (Excel, CSV, or ZIP), validate data, generate conflict-free timetables, and export documents.',
            )
          }}
        </p>
      </div>

      <!-- Concise 4-step path text -->
      <ol class="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
        <li class="rounded-lg bg-emerald-50 px-2.5 py-1 font-semibold text-primary-800">
          {{ tr('1. นำเข้าข้อมูล', '1. Import') }}
        </li>
        <li aria-hidden="true" class="text-slate-400">→</li>
        <li class="rounded-lg bg-slate-100 px-2.5 py-1">{{ tr('2. ตรวจสอบ', '2. Validate') }}</li>
        <li aria-hidden="true" class="text-slate-400">→</li>
        <li class="rounded-lg bg-slate-100 px-2.5 py-1">{{ tr('3. จัดตาราง', '3. Generate') }}</li>
        <li aria-hidden="true" class="text-slate-400">→</li>
        <li class="rounded-lg bg-slate-100 px-2.5 py-1">{{ tr('4. ส่งออก', '4. Export') }}</li>
      </ol>

      <!-- Single clear primary CTA + secondary template download -->
      <div class="flex flex-wrap items-center gap-3 pt-1">
        <RouterLink to="/upload" class="btn min-h-11 px-5">
          <Upload class="size-4" aria-hidden="true" />
          <span>{{ tr('นำเข้าข้อมูล', 'Import data') }}</span>
          <ArrowRight class="size-4" aria-hidden="true" />
        </RouterLink>
        <RouterLink to="/guide" class="btn-ghost min-h-11 px-4">
          <BookOpen class="size-4" aria-hidden="true" />
          <span>{{ tr('ดาวน์โหลดเทมเพลตและคู่มือ', 'Templates & guide') }}</span>
        </RouterLink>
        <button
          type="button"
          class="btn-ghost min-h-11 px-4 text-xs"
          :aria-expanded="showSamples"
          @click="showSamples = !showSamples"
        >
          <span>{{ tr('ทดลองด้วยข้อมูลตัวอย่าง', 'Try sample data') }}</span>
          <ChevronUp v-if="showSamples" class="size-4" aria-hidden="true" />
          <ChevronDown v-else class="size-4" aria-hidden="true" />
        </button>
      </div>

      <div v-if="showSamples" class="grid gap-2.5 border-t border-slate-200 pt-4 sm:grid-cols-2">
        <button
          v-for="sample in SAMPLE_CATALOG"
          :key="sample.id"
          type="button"
          class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-left transition-colors hover:border-primary-600 hover:bg-emerald-50"
          :disabled="loadingSample"
          @click="handleLoadSample(sample.id)"
        >
          <span class="block text-sm font-bold text-slate-900">{{ tr(sample.labelTh, sample.labelEn) }}</span>
          <span class="mt-0.5 block text-xs text-slate-600">{{ tr(sample.descTh, sample.descEn) }}</span>
        </button>
      </div>
    </section>

    <!-- =====================================================================
         STATE B — WORK IN PROGRESS (Data exists, schedule not yet generated)
         ===================================================================== -->
    <template v-else-if="dashboardState === 'in_progress'">
      <section class="card space-y-4 p-6">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="space-y-1">
            <p class="text-xs font-semibold text-primary-700">{{ inProgressSummary.stepLabel }}</p>
            <h2 class="text-xl font-bold text-slate-900">{{ inProgressSummary.title }}</h2>
            <p class="text-sm text-slate-600">{{ inProgressSummary.desc }}</p>
          </div>
          <span class="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold tabular-nums text-primary-800">
            {{ readinessPercent }}%
          </span>
        </div>

        <div
          class="h-2 overflow-hidden rounded-full bg-slate-200"
          role="progressbar"
          aria-valuemin="0"
          :aria-valuemax="TABLE_SCHEMAS.length"
          :aria-valuenow="dataset.loadedCount"
          :aria-label="tr('ความคืบหน้าการนำเข้าข้อมูล', 'Dataset progress')"
        >
          <div class="h-full rounded-full bg-primary-700 transition-all" :style="{ width: `${readinessPercent}%` }" />
        </div>

        <div class="flex flex-wrap items-center gap-3 pt-1">
          <RouterLink :to="inProgressSummary.to" class="btn min-h-11 px-5">
            <span>{{ inProgressSummary.cta }}</span>
            <ArrowRight class="size-4" aria-hidden="true" />
          </RouterLink>
          <RouterLink to="/summary" class="btn-ghost min-h-11 px-4 text-xs">
            <Database class="size-4" aria-hidden="true" />
            <span>{{ tr('ดูและแก้ไขข้อมูลทั้งหมด', 'Inspect all data') }}</span>
          </RouterLink>
        </div>
      </section>

      <!-- Compact factual counts (only shown when real data exists) -->
      <section class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div class="metric">
          <p class="text-xs text-slate-500">{{ tr('ตารางข้อมูล', 'Tables') }}</p>
          <p class="mt-1 text-2xl font-bold tabular-nums text-primary-900">{{ dataset.loadedCount }}/9</p>
        </div>
        <div class="metric">
          <p class="text-xs text-slate-500">{{ tr('ตอนเรียน', 'Sections') }}</p>
          <p class="mt-1 text-2xl font-bold tabular-nums text-primary-900">{{ dataset.summaryCounts.sections.toLocaleString() }}</p>
        </div>
        <div class="metric">
          <p class="text-xs text-slate-500">{{ tr('ครู / ห้องเรียน', 'Teachers / Rooms') }}</p>
          <p class="mt-1 text-2xl font-bold tabular-nums text-primary-900">{{ dataset.summaryCounts.teachers }} / {{ dataset.summaryCounts.rooms }}</p>
        </div>
        <div class="metric">
          <p class="text-xs text-slate-500">{{ tr('กลุ่มเรียน / นักศึกษา', 'Groups / Students') }}</p>
          <p class="mt-1 text-2xl font-bold tabular-nums text-primary-900">{{ dataset.summaryCounts.groups }} / {{ dataset.summaryCounts.students.toLocaleString() }}</p>
        </div>
      </section>
    </template>

    <!-- =====================================================================
         STATE C — COMPLETED SCHEDULE (Primary CTA = View Timetable)
         ===================================================================== -->
    <template v-else>
      <section
        class="card space-y-5 p-6"
        :class="
          schedule.activeSchedule?.audit?.totalHardViolations === 0 && !schedule.rulesChangedSinceRun
            ? 'border-emerald-300 bg-emerald-50'
            : 'border-amber-300 bg-amber-50'
        "
      >
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <CheckCircle2
              v-if="schedule.activeSchedule?.audit?.totalHardViolations === 0 && !schedule.rulesChangedSinceRun"
              class="mt-0.5 size-6 shrink-0 text-primary-700"
              aria-hidden="true"
            />
            <AlertTriangle v-else class="mt-0.5 size-6 shrink-0 text-amber-700" aria-hidden="true" />
            <div class="space-y-1">
              <h2 class="text-xl font-bold text-slate-900">
                {{
                  schedule.rulesChangedSinceRun
                    ? tr('จัดตารางแล้ว แต่มีการแก้ไขข้อมูลหรือเงื่อนไขเพิ่มเติม', 'Schedule exists, but data or rules changed')
                    : schedule.activeSchedule?.audit?.totalHardViolations === 0
                      ? tr('ตารางสอนพร้อมใช้งานแล้ว', 'Your timetable is ready')
                      : tr(`จัดตารางแล้ว — พบข้อขัดแย้ง ${schedule.activeSchedule?.audit?.totalHardViolations} ข้อ`, `Schedule generated with ${schedule.activeSchedule?.audit?.totalHardViolations} conflict(s)`)
                }}
              </h2>
              <p class="text-sm text-slate-700">
                {{
                  tr(
                    `จัดลงตารางแล้ว ${schedule.activeSchedule.entries.length} ช่วงเรียน · คาบชน ${schedule.activeSchedule.audit?.totalHardViolations ?? 0} ข้อ · คาบว่างคั่น ${schedule.activeSchedule.audit?.metrics?.s1Gaps ?? 0} คาบ`,
                    `${schedule.activeSchedule.entries.length} class blocks placed · ${schedule.activeSchedule.audit?.totalHardViolations ?? 0} conflicts · ${schedule.activeSchedule.audit?.metrics?.s1Gaps ?? 0} idle gaps`,
                  )
                }}
              </p>
            </div>
          </div>
        </div>

        <!-- Clear Action Hierarchy: Primary = View Timetable, Secondary = Export / Regenerate -->
        <div class="flex flex-wrap items-center gap-2.5">
          <RouterLink to="/timetable" class="btn min-h-11 px-5">
            <CalendarDays class="size-4" aria-hidden="true" />
            <span>{{ tr('เปิดดูตารางสอน', 'View timetable') }}</span>
            <ArrowRight class="size-4" aria-hidden="true" />
          </RouterLink>
          <RouterLink to="/export" class="btn-ghost min-h-11 px-4">
            <Download class="size-4" aria-hidden="true" />
            <span>{{ tr('ส่งออกเอกสาร', 'Export documents') }}</span>
          </RouterLink>
          <RouterLink to="/generate" class="btn-ghost min-h-11 px-4 text-xs">
            <Cpu class="size-4" aria-hidden="true" />
            <span>{{ tr('ปรับเงื่อนไข / จัดใหม่', 'Edit rules / Regenerate') }}</span>
          </RouterLink>
        </div>
      </section>
    </template>

    <!-- Recently Saved Datasets (Shown when available in New or In-Progress states) -->
    <section v-if="recentSavedDatasets.length > 0 && dashboardState !== 'completed'" class="card space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <FolderOpen class="size-4 text-primary-700" aria-hidden="true" />
          <h2 class="text-sm font-bold text-slate-900">
            {{ tr('ชุดข้อมูลที่บันทึกล่าสุด', 'Recently saved datasets') }}
          </h2>
        </div>
        <RouterLink to="/upload" class="text-xs font-semibold text-primary-700 hover:underline">
          {{ tr('ดูทั้งหมด', 'View all') }}
        </RouterLink>
      </div>
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <li
          v-for="item in recentSavedDatasets"
          :key="item.id"
          class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
        >
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold text-slate-900">{{ item.name }}</p>
            <p class="text-slate-500">{{ item.meta }}</p>
          </div>
          <button
            type="button"
            class="btn-ghost min-h-9 px-3 py-1 text-xs"
            @click="handleOpenSavedDataset(item)"
          >
            {{ tr('เปิดใช้งาน', 'Open') }}
          </button>
        </li>
      </ul>
    </section>

    <!-- Academic Term Setting (Calm, single-row form with inline feedback) -->
    <section class="card space-y-3">
      <div class="flex items-center gap-2">
        <Tag class="size-4 text-primary-700" aria-hidden="true" />
        <h2 class="text-sm font-bold text-slate-900">{{ tr('ภาคเรียน / ปีการศึกษา', 'Academic Term') }}</h2>
      </div>
      <form class="flex flex-wrap items-center gap-2" @submit.prevent="saveTermLabel">
        <input
          v-model="termInput"
          type="text"
          :aria-label="tr('ชื่อภาคเรียนและปีการศึกษา', 'Academic term label')"
          :placeholder="tr('เช่น ภาคเรียนที่ 1 ปีการศึกษา 2569', 'e.g. Term 1 / 2026')"
          class="min-h-11 min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
        />
        <button type="submit" class="btn-ghost min-h-11 px-4 text-xs">
          <Save class="size-4" aria-hidden="true" />
          <span>{{ tr('บันทึกชื่อภาคเรียน', 'Save term') }}</span>
        </button>
      </form>
      <p v-if="termSavedNotice" role="status" aria-live="polite" class="text-xs font-medium text-primary-700">
        {{ tr('บันทึกชื่อภาคเรียนเรียบร้อยแล้ว', 'Academic term saved.') }}
      </p>
    </section>

    <!-- Collapsible Advanced Utilities & Service Status (Hidden from ordinary primary flow) -->
    <section class="card space-y-3">
      <button
        type="button"
        class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
        :aria-expanded="showAdvanced"
        @click="showAdvanced = !showAdvanced"
      >
        <span class="text-sm font-semibold text-slate-700">
          {{ tr('การสำรองข้อมูลและสถานะการเชื่อมต่อระบบ', 'Backup Tools & System Status') }}
        </span>
        <ChevronUp v-if="showAdvanced" class="size-4 text-slate-500" aria-hidden="true" />
        <ChevronDown v-else class="size-4 text-slate-500" aria-hidden="true" />
      </button>

      <div v-if="showAdvanced" class="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2">
        <!-- JSON Backup & Restore -->
        <div class="space-y-2.5">
          <div class="flex items-center gap-2 text-xs font-bold text-slate-800">
            <FileJson class="size-4 text-primary-700" aria-hidden="true" />
            <span>{{ tr('สำรอง / กู้คืนชุดข้อมูล (JSON)', 'Input Dataset Backup (JSON)') }}</span>
          </div>
          <p class="text-xs text-slate-600">
            {{ tr('สำรองชุดข้อมูลนำเข้าไว้ในเครื่อง หรือกู้คืนจากไฟล์ที่เคยบันทึกไว้ (ไม่เกิน 20 MB)', 'Save or restore your input tables as a local JSON file (up to 20 MB).') }}
          </p>
          <p
            v-if="backupNotice.text"
            :role="backupNotice.type === 'error' ? 'alert' : 'status'"
            aria-live="polite"
            class="rounded-lg border px-2.5 py-1.5 text-xs font-medium"
            :class="backupNotice.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
          >
            {{ backupNotice.text }}
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
              :disabled="!dataset.hasAnyData"
              @click="exportInputBackup"
            >
              <Download class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ส่งออก JSON', 'Export JSON') }}</span>
            </button>
            <button
              type="button"
              class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
              @click="backupInputRef?.click()"
            >
              <Upload class="size-3.5" aria-hidden="true" />
              <span>{{ tr('กู้คืน JSON', 'Restore JSON') }}</span>
            </button>
            <input
              ref="backupInputRef"
              type="file"
              accept=".json,application/json"
              class="hidden"
              @change="handleRestoreBackup"
            />
          </div>
        </div>

        <!-- System Service Connection -->
        <div class="space-y-2.5">
          <div class="flex items-center gap-2 text-xs font-bold text-slate-800">
            <Activity class="size-4 text-primary-700" aria-hidden="true" />
            <span>{{ tr('สถานะการเชื่อมต่อเซิร์ฟเวอร์', 'Service Connection') }}</span>
          </div>
          <div
            class="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold"
            :class="
              healthStatus === 'ready'
                ? 'bg-emerald-50 text-emerald-800'
                : healthStatus === 'attention'
                  ? 'bg-amber-50 text-amber-800'
                  : 'bg-slate-100 text-slate-700'
            "
          >
            <Wifi v-if="healthStatus === 'ready'" class="size-3.5 text-emerald-600" aria-hidden="true" />
            <WifiOff v-else class="size-3.5 text-slate-500" aria-hidden="true" />
            <span>
              {{
                healthStatus === 'ready'
                  ? tr(`เชื่อมต่อแล้ว (${healthLatency} มิลลิวินาที)`, `Connected (${healthLatency} ms)`)
                  : healthStatus === 'attention'
                    ? tr('ระบบกำลังตรวจสอบการเชื่อมต่อ', 'Service needs attention')
                    : healthStatus === 'checking'
                      ? tr('กำลังตรวจสอบ...', 'Checking...')
                      : tr('โหมดทำงานบนเครื่อง (ออฟไลน์)', 'Offline / local browser mode')
              }}
            </span>
          </div>
          <div>
            <button type="button" class="btn-ghost min-h-10 px-3 py-1.5 text-xs" @click="refreshHealth">
              <RefreshCw class="size-3.5" :class="{ 'animate-spin': healthStatus === 'checking' }" aria-hidden="true" />
              <span>{{ tr('ตรวจสอบอีกครั้ง', 'Recheck status') }}</span>
            </button>
          </div>
        </div>
      </div>
    </section>

    <ActionModal ref="modalRef" />
  </div>
</template>
