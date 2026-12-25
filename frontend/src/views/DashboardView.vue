<script setup>
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Activity,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Circle,
  Download,
  FileJson,
  RefreshCw,
  Save,
  Sparkles,
  Tag,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-vue-next'
import PreferenceControls from '../components/PreferenceControls.vue'
import { checkBackendHealth } from '../lib/api'
import { triggerDownloadBlob } from '../lib/csv'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMAS } from '../lib/schema'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const healthStatus = ref('checking') // 'checking' | 'ready' | 'attention' | 'unavailable'
const healthLatency = ref(null)
const healthAdapter = ref('')
const termInput = ref(dataset.workspaceLabel)
const backupInputRef = ref(null)
const modalRef = ref(null)
const backupNotice = ref({ type: '', text: '' })

const readinessPercent = computed(() =>
  Math.round((dataset.loadedCount / TABLE_SCHEMAS.length) * 100),
)

const nextStepAction = computed(() => {
  if (schedule.hasValidResult) {
    return {
      to: '/timetable',
      badge: tr(`พร้อมเปิดดูตาราง • ${schedule.activeSchedule.status}`, `Schedule Ready • ${schedule.activeSchedule.status}`),
      title: tr('ตารางสอนจัดเสร็จแล้ว พร้อมเปิดดู ปรับแก้ และส่งออกเอกสาร', 'Schedule generated — inspect, edit, or export'),
      desc: tr(
        `จัดวางแล้ว ${schedule.activeSchedule.entries.length} ช่วงเรียน • ละเมิด Hard ${schedule.activeSchedule.audit?.totalHardViolations ?? 0} ข้อ • Seed ${schedule.activeSchedule.seed}`,
        `${schedule.activeSchedule.entries.length} blocks placed • ${schedule.activeSchedule.audit?.totalHardViolations ?? 0} hard violations • Seed ${schedule.activeSchedule.seed}`,
      ),
      cta: tr('เปิดดูตารางสอน', 'Open Timetable'),
    }
  }
  if (!dataset.allTablesLoaded) {
    return {
      to: '/upload',
      badge: tr(`ขั้นตอนที่ 1 • นำเข้าแล้ว ${dataset.loadedCount}/9 ตาราง`, `Step 1 • ${dataset.loadedCount}/9 tables loaded`),
      title: dataset.hasAnyData
        ? tr('อัปโหลดตารางที่เหลือให้ครบ 9 ตาราง', 'Upload the remaining tables to reach 9/9')
        : tr('เริ่มต้นนำเข้าไฟล์ Excel 9 ชีต หรือ CSV 9 ไฟล์', 'Start by importing your 9-sheet Excel or 9 CSV files'),
      desc: tr(
        'รองรับการลากวางไฟล์ .xlsx รวม 9 ชีตไฟล์เดียว หรือแยกไฟล์ .csv 9 ไฟล์ พร้อมตรวจหัวคอลัมน์อัตโนมัติ',
        'Drop a single 9-sheet .xlsx workbook or 9 individual .csv files with automatic header detection.',
      ),
      cta: tr('ไปยังหน้านำเข้าข้อมูล', 'Go to Import Data'),
    }
  }
  if (dataset.validationState.status !== 'passed') {
    return {
      to: '/validate',
      badge: tr('ขั้นตอนที่ 2 • พร้อมตรวจสอบข้อมูล', 'Step 2 • Ready for Validation'),
      title: tr('ตรวจสอบความถูกต้องและแก้ข้อมูลอัตโนมัติ', 'Validate data integrity & run Safe Auto-Fix'),
      desc: tr(
        'ตรวจความเชื่อมโยงทั้ง 9 ตาราง ความจุห้อง รูปแบบ block_pattern และข้อมูลครู/นักศึกษาข้ามกลุ่มก่อนจัดตาราง',
        'Verify all 9 tables, room capacities, block patterns, and teacher/student references before solving.',
      ),
      cta: tr('ไปยังหน้าตรวจสอบข้อมูล', 'Go to Validate'),
    }
  }
  return {
    to: '/generate',
    badge: tr('ขั้นตอนที่ 3 • ข้อมูลผ่านการตรวจสอบแล้ว', 'Step 3 • Data Validated'),
    title: tr('พร้อมเริ่มจัดตารางสอนตามเงื่อนไข H1–H12 & S1–S3', 'Ready to generate schedule under H1–H12 & S1–S3'),
    desc: tr(
      'เลือกเงื่อนไขและน้ำหนักคะแนน แล้วเริ่มจัดตารางสอนอัตโนมัติพร้อมติดตามผลแบบเรียลไทม์',
      'Configure constraint switches and run the automated solver with live step monitoring.',
    ),
    cta: tr('ไปยังหน้าจัดตารางสอน', 'Go to Generate'),
  }
})

const metrics = computed(() => [
  {
    label: tr('ตารางข้อมูลพร้อมใช้', 'Ready Tables'),
    value: `${dataset.loadedCount}/9`,
    hint: dataset.allTablesLoaded
      ? tr('ครบทั้ง 9 ตารางแล้ว', 'All 9 tables loaded')
      : tr(`ยังขาดอีก ${dataset.missingTables.length} ตาราง`, `${dataset.missingTables.length} tables missing`),
  },
  {
    label: tr('ตอนเรียนที่ต้องจัด', 'Sections'),
    value: dataset.summaryCounts.sections.toLocaleString(),
    hint: tr(
      `รวม ${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} คาบ/สัปดาห์`,
      `${dataset.summaryCounts.totalWeeklyPeriods.toLocaleString()} total periods/week`,
    ),
  },
  {
    label: tr('ครู • ห้อง • กลุ่มเรียน', 'Teachers • Rooms • Groups'),
    value: `${dataset.summaryCounts.teachers} / ${dataset.summaryCounts.rooms} / ${dataset.summaryCounts.groups}`,
    hint: tr(
      `รายวิชา ${dataset.summaryCounts.subjects} วิชา`,
      `${dataset.summaryCounts.subjects} subjects`,
    ),
  },
  {
    label: tr('นักศึกษา • ข้ามกลุ่ม (H4)', 'Students • Retakes (H4)'),
    value: dataset.summaryCounts.students.toLocaleString(),
    hint: tr(
      `ลงทะเบียนข้ามกลุ่ม ${dataset.summaryCounts.extraEnrollments} รายการ`,
      `${dataset.summaryCounts.extraEnrollments} cross-group enrollments`,
    ),
  },
])

const workflowSteps = computed(() => [
  {
    num: 1,
    to: '/upload',
    title: tr('นำเข้าข้อมูล 9 ตาราง (XLSX / CSV)', 'Import 9 Tables (XLSX / CSV)'),
    desc: tr('อัปโหลดไฟล์ Excel 9 ชีตหรือแยก CSV 9 ไฟล์ หรือโหลดชุดตัวอย่าง', 'Drop 9-sheet Excel, 9 CSVs, or load sample dataset'),
    status: dataset.allTablesLoaded ? 'done' : 'current',
  },
  {
    num: 2,
    to: '/validate',
    title: tr('ตรวจสอบและแก้ไขข้อมูล (Safe Auto-Fix)', 'Validate & Safe Auto-Fix'),
    desc: tr('ตรวจความครบถ้วน FK/ความจุ/รูปแบบคาบ แก้อัตโนมัติแบบปลอดภัยพร้อม Undo', 'Audit references, capacities, block patterns, and auto-fix safely'),
    status:
      dataset.validationState.status === 'passed'
        ? 'done'
        : dataset.allTablesLoaded
          ? 'current'
          : 'pending',
  },
  {
    num: 3,
    to: '/generate',
    title: tr('จัดตารางสอนอัตโนมัติ (H1–H12, S1–S3)', 'Generate Schedule (H1–H12, S1–S3)'),
    desc: tr('รันตัวจัดตารางพร้อมตรวจความพร้อมล่วงหน้าและดูสถานะสด 6 ขั้นตอน', 'Run solver with proactive capacity checks and 6-step live monitor'),
    status: schedule.hasValidResult ? 'done' : dataset.validationState.status === 'passed' ? 'current' : 'pending',
  },
  {
    num: 4,
    to: '/timetable',
    title: tr('ดูตารางและปรับแก้แบบโต้ตอบ', 'Inspect & Edit Timetable'),
    desc: tr('สลับโหมดสี/ทางการ ลากย้าย-แยก-รวมคาบ และบันทึกภาพ PNG', 'Colorful/formal modes, drag/split/merge blocks, and PNG snapshot'),
    status: schedule.hasValidResult ? 'current' : 'pending',
  },
  {
    num: 5,
    to: '/export',
    title: tr('ส่งออกเอกสาร (CSV, Excel, PDF, ZIP)', 'Export Deliverables (CSV, Excel, PDF, ZIP)'),
    desc: tr('ดาวน์โหลด CSV ตาม README, Excel แยกชีต, PDF A4 และชุดข้อมูลสะอาด', 'Download README CSV, multi-sheet Excel, A4 PDF, and cleaned ZIP'),
    status: schedule.hasValidResult ? 'current' : 'pending',
  },
])

function statusBadgeLabel(status) {
  if (status === 'done') return tr('เสร็จแล้ว', 'Done')
  if (status === 'current') return tr('ขั้นถัดไป', 'Next')
  return tr('รอดำเนินการ', 'Pending')
}

async function refreshHealth() {
  healthStatus.value = 'checking'
  const res = await checkBackendHealth()
  healthStatus.value = res.status
  healthLatency.value = res.latencyMs
  healthAdapter.value = res.dbAdapter || ''
}

function saveTermLabel() {
  dataset.setWorkspaceLabel(termInput.value)
  modalRef.value?.notify(
    tr('บันทึกชื่อภาคเรียน/พื้นที่ทำงานเรียบร้อยแล้ว', 'Workspace term label updated.'),
    { title: tr('บันทึกแล้ว', 'Saved'), tone: 'primary' },
  )
}

function exportInputBackup() {
  if (!dataset.hasAnyData) {
    modalRef.value?.notify(
      tr('ยังไม่มีข้อมูลนำเข้าให้สำรอง กรุณานำเข้าข้อมูลก่อน', 'No input dataset loaded yet to export.'),
      { title: tr('ยังไม่มีข้อมูล', 'No Data'), tone: 'info' },
    )
    return
  }
  const payload = dataset.buildInputBackupPayload()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  const stamp = new Date().toISOString().slice(0, 10)
  triggerDownloadBlob(blob, `vocational-input-backup-${stamp}.json`)
  backupNotice.value = {
    type: 'success',
    text: tr('ส่งออกไฟล์สำรองชุดข้อมูลนำเข้า (JSON) เรียบร้อยแล้ว', 'Exported input dataset JSON backup.'),
  }
}

async function handleRestoreBackup(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return

  const ok = await modalRef.value?.ask(
    tr(
      `ต้องการกู้คืนชุดข้อมูลจากไฟล์ '${file.name}' ใช่หรือไม่? (หากไฟล์เสียหาย ข้อมูลเดิมจะยังคงอยู่ไม่สูญหาย)`,
      `Restore input dataset from '${file.name}'? (If corrupt, existing data remains intact.)`,
    ),
    tr('ยืนยันกู้คืนข้อมูล', 'Restore Backup'),
    { title: tr('ยืนยันการกู้คืนชุดข้อมูลนำเข้า', 'Confirm Input Backup Restore'), tone: 'primary' },
  )
  if (!ok) return

  try {
    const res = await dataset.restoreInputBackupFile(file)
    termInput.value = dataset.workspaceLabel
    backupNotice.value = {
      type: 'success',
      text: tr(
        `กู้คืนข้อมูลสำเร็จ (${res.restoredTables} ตาราง) กรุณาไปที่หน้าตรวจสอบข้อมูลเพื่อยืนยันความถูกต้อง`,
        `Restored ${res.restoredTables} tables successfully. Please revalidate in Validate.`,
      ),
    }
  } catch (err) {
    backupNotice.value = {
      type: 'error',
      text: err?.message || tr('ไม่สามารถกู้คืนไฟล์สำรองได้', 'Unable to restore backup file.'),
    }
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  termInput.value = dataset.workspaceLabel
  refreshHealth()
})
</script>

<template>
  <div class="workspace space-y-6">
    <!-- Top Header -->
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="section-label">{{ tr('WORKSPACE • ภาพรวมระบบจัดตารางสอน', 'WORKSPACE • SCHEDULING OVERVIEW') }}</p>
        <h1 class="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
          {{ tr('ระบบจัดตารางเรียนตารางสอน วิทยาลัยอาชีวศึกษา', 'Vocational AI Scheduler') }}
        </h1>
        <p class="mt-1 max-w-3xl text-sm text-slate-600">
          {{ tr(`พื้นที่ทำงานปัจจุบัน: ${dataset.workspaceLabel}`, `Active Workspace: ${dataset.workspaceLabel}`) }}
          <span v-if="dataset.datasetName" class="font-semibold text-primary-700"> • {{ dataset.datasetName }}</span>
        </p>
      </div>
      <div class="hidden sm:block">
        <PreferenceControls variant="surface" />
      </div>
    </header>

    <!-- Next-Step Continue Hero Banner -->
    <section class="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-700 p-6 text-white shadow-lg sm:p-8">
      <CalendarDays class="pointer-events-none absolute -right-8 -top-8 size-56 text-white/10" aria-hidden="true" />
      <div class="relative z-10 max-w-2xl">
        <span class="status-chip bg-white/15 text-emerald-100">
          <Sparkles class="size-3.5" />
          <span>{{ nextStepAction.badge }}</span>
        </span>
        <h2 class="mt-3 text-2xl font-bold !text-white sm:text-3xl">
          {{ nextStepAction.title }}
        </h2>
        <p class="mt-2 text-sm text-emerald-100">
          {{ nextStepAction.desc }}
        </p>
        <div class="mt-6 flex flex-wrap gap-3">
          <RouterLink
            :to="nextStepAction.to"
            class="hero-primary-btn inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-emerald-950 shadow-sm transition-colors hover:bg-emerald-50"
          >
            <span>{{ nextStepAction.cta }}</span>
            <ArrowRight class="size-4" />
          </RouterLink>
          <RouterLink
            to="/guide"
            class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/20"
          >
            <BookOpen class="size-4" />
            <span>{{ tr('คู่มือและเทมเพลต 9 ตาราง', '9-Table Guide & Templates') }}</span>
          </RouterLink>
        </div>
      </div>
    </section>

    <!-- 4-Column KPI Grid -->
    <section class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <article v-for="item in metrics" :key="item.label" class="metric">
        <p class="text-xs font-semibold text-slate-500">{{ item.label }}</p>
        <p class="metric-value text-primary-900">{{ item.value }}</p>
        <p class="mt-1 text-xs text-slate-500">{{ item.hint }}</p>
      </article>
    </section>

    <!-- 9-Table Readiness + Guided Workflow Steps -->
    <section class="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
      <!-- 9-Table Readiness Checklist -->
      <article class="card space-y-4">
        <div class="flex items-center justify-between gap-2">
          <div>
            <p class="section-label">{{ tr('สถานะชุดข้อมูล 9 ตาราง', '9-TABLE READINESS') }}</p>
            <h2 class="mt-0.5 text-lg font-bold">{{ tr('ความพร้อมของข้อมูลนำเข้า', 'Input Tables Status') }}</h2>
          </div>
          <span class="status-chip bg-emerald-50 text-primary-700 tabular-nums">{{ readinessPercent }}%</span>
        </div>

        <div class="h-2.5 overflow-hidden rounded-full bg-slate-100">
          <div
            class="h-full rounded-full bg-primary-600 transition-all duration-300"
            :style="{ width: `${readinessPercent}%` }"
          />
        </div>

        <ul class="grid gap-2 sm:grid-cols-2">
          <li
            v-for="schema in TABLE_SCHEMAS"
            :key="schema.key"
            class="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs"
            :class="
              dataset.tables[schema.key]?.loaded
                ? 'border-emerald-200 bg-emerald-50'
                : 'border-slate-200 bg-slate-50'
            "
          >
            <div class="flex min-w-0 items-center gap-2">
              <CheckCircle2 v-if="dataset.tables[schema.key]?.loaded" class="size-4 shrink-0 text-primary-600" />
              <Circle v-else class="size-4 shrink-0 text-slate-400" />
              <span class="truncate font-semibold text-slate-800">{{ schema.key }}</span>
            </div>
            <span class="shrink-0 tabular-nums font-medium text-slate-600">
              {{
                dataset.tables[schema.key]?.loaded
                  ? tr(`${dataset.tables[schema.key].rows.length} แถว`, `${dataset.tables[schema.key].rows.length} rows`)
                  : tr('ยังไม่นำเข้า', 'Missing')
              }}
            </span>
          </li>
        </ul>

        <div class="flex justify-end pt-1">
          <RouterLink to="/upload" class="text-xs font-semibold text-primary-700 hover:underline">
            {{ tr('จัดการการนำเข้าไฟล์ทั้งหมด →', 'Manage all table uploads →') }}
          </RouterLink>
        </div>
      </article>

      <!-- Guided Workflow Steps -->
      <article class="card space-y-3">
        <div>
          <p class="section-label">{{ tr('ขั้นตอนการทำงาน', 'GUIDED WORKFLOW') }}</p>
          <h2 class="mt-0.5 text-lg font-bold">{{ tr('เส้นทางการจัดตารางสอน 5 ขั้นตอน', '5-Step Scheduling Pipeline') }}</h2>
        </div>

        <div class="space-y-2.5">
          <RouterLink
            v-for="step in workflowSteps"
            :key="step.num"
            :to="step.to"
            class="flex items-start gap-3 rounded-xl border p-3.5 transition-colors"
            :class="
              step.status === 'current'
                ? 'border-emerald-300 bg-emerald-50'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
            "
          >
            <span
              class="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold"
              :class="
                step.status === 'done'
                  ? 'bg-primary-700 text-white'
                  : step.status === 'current'
                    ? 'bg-primary-600 text-white'
                    : 'bg-slate-200 text-slate-700'
              "
            >
              {{ step.num }}
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-sm font-bold text-slate-800">{{ step.title }}</p>
                <span
                  class="status-chip text-[11px]"
                  :class="
                    step.status === 'done' || step.status === 'current'
                      ? 'bg-emerald-100 text-primary-700'
                      : 'bg-slate-100 text-slate-600'
                  "
                >
                  {{ statusBadgeLabel(step.status) }}
                </span>
              </div>
              <p class="mt-0.5 text-xs text-slate-600">{{ step.desc }}</p>
            </div>
          </RouterLink>
        </div>
      </article>
    </section>

    <!-- Workspace Term, Backups & Service Health -->
    <section class="grid gap-5 lg:grid-cols-3">
      <!-- Workspace Term Label -->
      <article class="card flex flex-col justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <Tag class="size-4 text-primary-700" />
            <p class="section-label">{{ tr('ภาคเรียน / พื้นที่ทำงาน', 'TERM / WORKSPACE') }}</p>
          </div>
          <h2 class="mt-1 text-base font-bold">{{ tr('กำหนดชื่อภาคเรียน', 'Set Workspace Term Label') }}</h2>
          <p class="mt-1 text-xs text-slate-600">
            {{ tr('ชื่อภาคเรียนนี้จะถูกนำไปแสดงบนหัวเอกสาร Excel และ PDF ที่ส่งออก', 'Displayed on exported Excel sheets and PDF headers.') }}
          </p>
        </div>
        <form class="flex gap-2" @submit.prevent="saveTermLabel">
          <input
            v-model="termInput"
            type="text"
            :placeholder="tr('เช่น ภาคเรียนที่ 1 ปีการศึกษา 2569', 'e.g. Term 1 / 2026')"
            class="min-h-10 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm"
          />
          <button type="submit" class="btn min-h-10 px-3.5 py-2 text-xs">
            <Save class="size-4" />
            <span>{{ tr('บันทึก', 'Save') }}</span>
          </button>
        </form>
      </article>

      <!-- Input JSON Backup / Restore (Separate from Schedules, <= 20 MB) -->
      <article class="card flex flex-col justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <FileJson class="size-4 text-primary-700" />
            <p class="section-label">{{ tr('สำรองข้อมูลนำเข้า (JSON)', 'INPUT BACKUP (JSON)') }}</p>
          </div>
          <h2 class="mt-1 text-base font-bold">{{ tr('สำรอง / กู้คืนชุดข้อมูลนำเข้า', 'Backup & Restore Inputs') }}</h2>
          <p class="mt-1 text-xs text-slate-600">
            {{ tr('แยกไฟล์สำรองชุดข้อมูลนำเข้าออกจากตารางผลลัพธ์ รองรับขนาดไม่เกิน 20 MB', 'Input JSON is stored separately from generated schedules (max 20 MB).') }}
          </p>
          <p
            v-if="backupNotice.text"
            :role="backupNotice.type === 'error' ? 'alert' : 'status'"
            aria-live="polite"
            class="mt-2 rounded-lg px-2.5 py-1.5 text-xs font-medium"
            :class="backupNotice.type === 'error' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'"
          >
            {{ backupNotice.text }}
          </p>
        </div>

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="btn-ghost min-h-10 flex-1 px-3 py-2 text-xs"
            :disabled="!dataset.hasAnyData"
            @click="exportInputBackup"
          >
            <Download class="size-4" />
            <span>{{ tr('ส่งออก JSON', 'Export JSON') }}</span>
          </button>
          <button
            type="button"
            class="btn-ghost min-h-10 flex-1 px-3 py-2 text-xs"
            @click="backupInputRef?.click()"
          >
            <Upload class="size-4" />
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
      </article>

      <!-- Backend Service Health (/api/health) -->
      <article class="card flex flex-col justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <Activity class="size-4 text-primary-700" />
            <p class="section-label">{{ tr('สถานะเซิร์ฟเวอร์', 'SERVICE HEALTH') }}</p>
          </div>
          <h2 class="mt-1 text-base font-bold">{{ tr('การเชื่อมต่อ Backend (/api/health)', 'Backend Connection (/api/health)') }}</h2>
          <div
            class="mt-2 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold"
            :class="
              healthStatus === 'ready'
                ? 'bg-emerald-50 text-emerald-800'
                : healthStatus === 'attention'
                  ? 'bg-amber-50 text-amber-800'
                  : 'bg-slate-100 text-slate-700'
            "
          >
            <Wifi v-if="healthStatus === 'ready'" class="size-3.5 text-emerald-600" />
            <WifiOff v-else class="size-3.5 text-slate-500" />
            <span>
              {{
                healthStatus === 'ready'
                  ? tr(`พร้อมใช้งาน (${healthAdapter || 'api'} • ${healthLatency} ms)`, `Ready (${healthAdapter || 'api'} • ${healthLatency} ms)`)
                  : healthStatus === 'attention'
                    ? tr('ต้องตรวจสอบเซิร์ฟเวอร์', 'Needs Attention')
                    : healthStatus === 'checking'
                      ? tr('กำลังตรวจสอบ...', 'Checking...')
                      : tr('ยังไม่เชื่อมต่อ (ใช้โหมด Frontend อัตโนมัติ)', 'Unavailable (Frontend Local Mode)')
              }}
            </span>
          </div>
        </div>

        <button type="button" class="btn-ghost min-h-10 w-full px-3 py-2 text-xs" @click="refreshHealth">
          <RefreshCw class="size-4" :class="{ 'animate-spin': healthStatus === 'checking' }" />
          <span>{{ tr('ตรวจสอบการเชื่อมต่ออีกครั้ง', 'Recheck Service Status') }}</span>
        </button>
      </article>
    </section>

    <ActionModal ref="modalRef" />
  </div>
</template>
