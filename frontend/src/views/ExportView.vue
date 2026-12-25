<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  Cpu,
  Download,
  FileCheck2,
  FileJson,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Printer,
  Table2,
  Trash2,
} from 'lucide-vue-next'
import ExportScopeModal from '../components/ExportScopeModal.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { buildSchedulingContext } from '../lib/diagnostics'
import {
  convertLogoFileToPngDataUrl,
  loadExportBranding,
  saveExportBranding,
} from '../lib/exportBranding'
import { exportTimetableExcel } from '../lib/exportExcel'
import {
  downloadCleanedDataZip,
  downloadResultCsv,
  downloadScheduleJsonBackup,
  downloadValidationReport,
} from '../lib/exportPackage'
import { exportTimetablePdfDirect } from '../lib/exportPdf'
import { tr } from '../lib/preferences'
import { OUTPUT_CSV_COLUMNS } from '../lib/schema'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const router = useRouter()
const dataset = useDatasetStore()
const schedule = useScheduleStore()

const scopeModalRef = ref(null)
const logoInputRef = ref(null)
const modalFormat = ref('excel') // 'excel' | 'pdf'
const exporting = ref(false)
const exportProgress = ref('')
const exportNotice = ref({ type: '', text: '' })

// Persistent College Branding (Logo + Institution Name + Official Header Fields)
const branding = ref(loadExportBranding(dataset.workspaceLabel))

watch(
  branding,
  (val) => {
    saveExportBranding(val)
  },
  { deep: true },
)

async function handleLogoSelected(event) {
  const file = event?.target?.files?.[0]
  if (event?.target) event.target.value = ''
  if (!file) return
  try {
    const dataUrl = await convertLogoFileToPngDataUrl(file)
    branding.value.logoDataUrl = dataUrl
    exportNotice.value = {
      type: 'success',
      text: tr('อัปโหลดโลโก้วิทยาลัยเรียบร้อยแล้ว จะแสดงอัตโนมัติในไฟล์ Excel และ PDF', 'College logo uploaded. It will appear automatically in Excel and PDF exports.'),
    }
  } catch (err) {
    exportNotice.value = {
      type: 'error',
      text: err?.message || tr('ไม่สามารถอัปโหลดไฟล์รูปโลโก้ได้', 'Unable to upload logo image.'),
    }
  }
}

function removeLogo() {
  branding.value.logoDataUrl = ''
}

const ctx = computed(() => buildSchedulingContext(dataset.tables))
const audit = computed(() => schedule.activeSchedule?.audit || null)

function openScopeModal(format) {
  modalFormat.value = format
  exportProgress.value = ''
  nextTick(() => scopeModalRef.value?.open('group'))
}

async function handleScopeConfirm(opts) {
  if (!schedule.hasValidResult) return
  exporting.value = true
  exportNotice.value = { type: '', text: '' }
  try {
    if (opts.format === 'excel') {
      exportProgress.value = tr(`กำลังสร้างไฟล์ Excel (${opts.entityIds.length} ชีต)...`, `Building Excel (${opts.entityIds.length} sheets)...`)
      await exportTimetableExcel({
        tables: dataset.tables,
        entries: schedule.activeSchedule.entries,
        scopeMode: opts.scopeMode,
        entityIds: opts.entityIds,
        institutionName: opts.institutionName,
        logoDataUrl: branding.value.logoDataUrl,
        termLabel: opts.termLabel,
        dateRangeNote: branding.value.dateRangeNote,
        advisorName: branding.value.advisorName,
        homeroomNote: branding.value.homeroomNote,
        filename: opts.filename,
      })
      exportNotice.value = {
        type: 'success',
        text: tr(`ดาวน์โหลดไฟล์ ${opts.filename} (${opts.entityIds.length} ชีต) เรียบร้อยแล้ว`, `Downloaded ${opts.filename} (${opts.entityIds.length} sheets).`),
      }
    } else {
      await exportTimetablePdfDirect({
        tables: dataset.tables,
        entries: schedule.activeSchedule.entries,
        scopeMode: opts.scopeMode,
        entityIds: opts.entityIds,
        orientation: opts.orientation,
        institutionName: opts.institutionName,
        logoDataUrl: branding.value.logoDataUrl,
        termLabel: opts.termLabel,
        dateRangeNote: branding.value.dateRangeNote,
        advisorName: branding.value.advisorName,
        homeroomNote: branding.value.homeroomNote,
        filename: opts.filename,
        onProgress: ({ current, total }) => {
          exportProgress.value = tr(`กำลังเรนเดอร์ PDF หน้า ${current} จาก ${total}...`, `Rendering PDF page ${current} of ${total}...`)
        },
      })
      exportNotice.value = {
        type: 'success',
        text: tr(`ดาวน์โหลดเอกสาร ${opts.filename} เรียบร้อยแล้ว`, `Downloaded ${opts.filename}.`),
      }
    }
    scopeModalRef.value?.close()
  } catch (err) {
    exportNotice.value = {
      type: 'error',
      text: err?.message || tr('เกิดข้อผิดพลาดระหว่างสร้างไฟล์ส่งออก', 'Failed to generate export file.'),
    }
  } finally {
    exporting.value = false
    exportProgress.value = ''
  }
}

function handleOpenPrintPreview(opts) {
  try {
    sessionStorage.setItem(
      'vais-print-config',
      JSON.stringify({
        ...opts,
        logoDataUrl: branding.value.logoDataUrl,
        dateRangeNote: branding.value.dateRangeNote,
        advisorName: branding.value.advisorName,
        homeroomNote: branding.value.homeroomNote,
      }),
    )
  } catch {
    /* ignore */
  }
  router.push({ name: 'print' })
}

function handleDownloadResultCsv() {
  if (!schedule.hasValidResult) return
  downloadResultCsv(schedule.activeSchedule.entries, 'schedule_result.csv')
  exportNotice.value = {
    type: 'success',
    text: tr('ดาวน์โหลด schedule_result.csv (6 คอลัมน์ตาม README) เรียบร้อยแล้ว', 'Downloaded schedule_result.csv (6 README columns).'),
  }
}

async function handleDownloadCleanedZip() {
  exporting.value = true
  try {
    await downloadCleanedDataZip(dataset.tables, dataset.cleansingLog, 'cleaned-data.zip')
    exportNotice.value = {
      type: 'success',
      text: tr('ดาวน์โหลด cleaned-data.zip (9 ตาราง + CLEANSING_LOG.csv) เรียบร้อยแล้ว', 'Downloaded cleaned-data.zip (9 tables + CLEANSING_LOG.csv).'),
    }
  } finally {
    exporting.value = false
  }
}

function handleDownloadReport(fmt) {
  if (!schedule.hasValidResult) return
  downloadValidationReport(schedule.activeSchedule, dataset.workspaceLabel, fmt)
  exportNotice.value = {
    type: 'success',
    text: tr(`ดาวน์โหลดรายงานตรวจสอบผล (.${fmt}) เรียบร้อยแล้ว`, `Downloaded validation report (.${fmt}).`),
  }
}

function handleDownloadScheduleJson() {
  if (!schedule.hasValidResult) return
  downloadScheduleJsonBackup(schedule.activeSchedule, dataset.workspaceLabel)
  exportNotice.value = {
    type: 'success',
    text: tr('ดาวน์โหลดไฟล์สำรองผลตารางสอน (JSON) เรียบร้อยแล้ว', 'Downloaded schedule JSON backup.'),
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
})
</script>

<template>
  <div class="workspace space-y-5">
    <WorkflowHeader
      :title="tr('5. ส่งออกเอกสารและรายงานผลตารางสอน', '5. Export Deliverables & Validation Reports')"
      :description="tr('ตรวจสอบสถานะความถูกต้องก่อนดาวน์โหลดไฟล์ CSV ตาม README, Excel แยกชีต, PDF ทางการขาวดำ (แนวนอน/แนวตั้ง), รายงาน และชุดข้อมูลสะอาด ZIP', 'Verify schedule integrity before downloading README CSV, multi-sheet Excel, formal A4 PDF, audit reports, and cleaned-data.zip.')"
    />

    <!-- Empty State Guard -->
    <section v-if="!schedule.hasValidResult" class="empty-state">
      <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Cpu class="size-6" />
      </div>
      <h2 class="text-lg font-bold">{{ tr('ยังไม่มีผลตารางสอนสำหรับส่งออก', 'No schedule ready to export yet') }}</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {{ tr('กรุณาจัดตารางสอนในขั้นตอนที่ 3 ก่อนกลับมาส่งออกไฟล์เอกสาร', 'Generate a timetable in Step 3 before exporting deliverables.') }}
      </p>
      <div class="mt-5 flex justify-center gap-2">
        <RouterLink to="/generate" class="btn">
          <Cpu class="size-4" />
          <span>{{ tr('ไปหน้าจัดตารางสอน', 'Go to Generate') }}</span>
        </RouterLink>
      </div>
    </section>

    <template v-else>
      <!-- Pre-Export Validation Verification Banner -->
      <section
        class="card flex flex-wrap items-center justify-between gap-4"
        :class="audit?.valid ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'"
      >
        <div class="flex items-start gap-3">
          <CheckCircle2 v-if="audit?.valid" class="mt-0.5 size-6 shrink-0 text-primary-700" />
          <AlertTriangle v-else class="mt-0.5 size-6 shrink-0 text-amber-700" />
          <div>
            <h2 class="text-base font-bold" :class="audit?.valid ? 'text-primary-900' : 'text-amber-900'">
              {{
                audit?.valid
                  ? tr(`ตารางสอนผ่านการตรวจสอบ H1–H12 ครบทุกข้อ (0 ข้อขัดแย้ง • สถานะ ${schedule.activeSchedule.status})`, `All H1–H12 checks passed (0 conflicts • ${schedule.activeSchedule.status})`)
                  : tr(`คำเตือน: พบการละเมิด Hard ${audit?.totalHardViolations || 0} ข้อ ควรตรวจสอบก่อนส่งมอบ`, `Warning: ${audit?.totalHardViolations || 0} hard violation(s) detected before export`)
              }}
            </h2>
            <p class="mt-0.5 text-xs text-slate-700">
              {{
                tr(
                  `จัดวางแล้ว ${schedule.activeSchedule.entries.length} ช่วงเรียน • คาบว่างคั่น S1: ${audit?.metrics?.s1Gaps ?? 0} • สมดุลครู S2: ${audit?.metrics?.s2Imbalance ?? 0} • เกิน 7 คาบ S3: ${audit?.metrics?.s3Over7Days ?? 0} • Seed ${schedule.activeSchedule.seed}`,
                  `${schedule.activeSchedule.entries.length} blocks • S1 gaps: ${audit?.metrics?.s1Gaps ?? 0} • S2 balance: ${audit?.metrics?.s2Imbalance ?? 0} • S3 over-7: ${audit?.metrics?.s3Over7Days ?? 0} • Seed ${schedule.activeSchedule.seed}`,
                )
              }}
            </p>
          </div>
        </div>
        <RouterLink to="/timetable" class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs">
          {{ tr('กลับไปดู/แก้ตาราง', 'Back to Timetable') }}
        </RouterLink>
      </section>

      <!-- Feedback Notice -->
      <div
        v-if="exportNotice.text"
        :role="exportNotice.type === 'error' ? 'alert' : 'status'"
        aria-live="polite"
        class="rounded-2xl border px-4 py-3 text-xs font-semibold"
        :class="exportNotice.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-900'"
      >
        {{ exportNotice.text }}
      </div>

      <!-- Official Document Header & College Logo Settings -->
      <section class="card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="icon-tile">
              <Building2 class="size-5" />
            </div>
            <div>
              <p class="section-label">{{ tr('หัวกระดาษทางการ (สอศ.)', 'OFFICIAL DOCUMENT BRANDING') }}</p>
              <h2 class="text-base font-bold">
                {{ tr('ตั้งค่าโลโก้ ชื่อวิทยาลัย และข้อมูลหัวตารางสำหรับ Excel / PDF', 'College Logo, Institution Name & Official Header') }}
              </h2>
            </div>
          </div>
          <span class="text-xs text-slate-500">
            {{ tr('บันทึกอัตโนมัติในเบราว์เซอร์ • รูปแบบตาราง 12 คาบ + สรุปรายวิชา 2 คอลัมน์', 'Auto-saved locally • Official 12-period + 2-column summary layout') }}
          </span>
        </div>

        <div class="grid gap-4 lg:grid-cols-[220px_1fr]">
          <!-- Logo Uploader -->
          <div class="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center">
            <div class="flex size-20 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5">
              <img
                v-if="branding.logoDataUrl"
                :src="branding.logoDataUrl"
                :alt="tr('โลโก้วิทยาลัย', 'College logo')"
                class="max-h-full max-w-full object-contain"
              />
              <ImagePlus v-else class="size-8 text-slate-400" aria-hidden="true" />
            </div>
            <input
              ref="logoInputRef"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              class="hidden"
              @change="handleLogoSelected"
            />
            <div class="flex flex-wrap justify-center gap-1.5">
              <button
                type="button"
                class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
                @click="logoInputRef?.click()"
              >
                <ImagePlus class="size-3.5" />
                <span>{{ branding.logoDataUrl ? tr('เปลี่ยนโลโก้', 'Change Logo') : tr('อัปโหลดโลโก้', 'Upload Logo') }}</span>
              </button>
              <button
                v-if="branding.logoDataUrl"
                type="button"
                class="btn-ghost min-h-9 px-2.5 py-1.5 text-xs text-red-700 hover:bg-red-50"
                :aria-label="tr('ลบโลโก้', 'Remove logo')"
                @click="removeLogo"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>
            <p class="text-[11px] text-slate-500">
              {{ tr('รองรับ PNG / JPG / WebP', 'Supports PNG / JPG / WebP') }}
            </p>
          </div>

          <!-- College Metadata Fields -->
          <div class="grid gap-3 sm:grid-cols-2 text-xs">
            <div>
              <label for="brand-inst" class="mb-1 block font-semibold text-slate-700">
                {{ tr('ชื่อวิทยาลัย / สถานศึกษา', 'College / Institution Name') }}
              </label>
              <input
                id="brand-inst"
                v-model="branding.institutionName"
                type="text"
                :placeholder="tr('เช่น วิทยาลัยเทคนิคเลย', 'e.g. Loei Technical College')"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>

            <div>
              <label for="brand-term" class="mb-1 block font-semibold text-slate-700">
                {{ tr('ภาคเรียน / ปีการศึกษา', 'Term / Academic Year') }}
              </label>
              <input
                id="brand-term"
                v-model="branding.termLabel"
                type="text"
                :placeholder="tr('เช่น ภาคเรียนที่ 1 ปีการศึกษา 2569', 'e.g. Term 1 / 2569')"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>

            <div>
              <label for="brand-date" class="mb-1 block font-semibold text-slate-700">
                {{ tr('ข้อความตารางที่ / ช่วงวันที่ (ไม่บังคับ)', 'Schedule No. / Date Range (Optional)') }}
              </label>
              <input
                id="brand-date"
                v-model="branding.dateRangeNote"
                type="text"
                :placeholder="tr('เช่น ตารางที่ 1 วันที่ 20/10/2568 - 27/02/2569', 'e.g. Schedule 1: 20/10/2568 - 27/02/2569')"
                class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div>
                <label for="brand-advisor" class="mb-1 block font-semibold text-slate-700">
                  {{ tr('ครูที่ปรึกษา (ไม่บังคับ)', 'Advisor (Optional)') }}
                </label>
                <input
                  id="brand-advisor"
                  v-model="branding.advisorName"
                  type="text"
                  :placeholder="tr('เว้นว่างได้', 'Optional')"
                  class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label for="brand-homeroom" class="mb-1 block font-semibold text-slate-700">
                  {{ tr('ก่อนคาบแรก (อังคาร)', 'Pre-P1 (Tue)') }}
                </label>
                <input
                  id="brand-homeroom"
                  v-model="branding.homeroomNote"
                  type="text"
                  :placeholder="tr('โฮมรูม', 'Homeroom')"
                  class="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Export Deliverable Cards -->
      <section class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <!-- 1. Official Result CSV (README format) -->
        <article class="card flex flex-col justify-between gap-4 border-emerald-300">
          <div>
            <div class="flex items-center gap-3">
              <div class="icon-tile">
                <Table2 class="size-5" />
              </div>
              <div>
                <p class="section-label">{{ tr('ไฟล์ส่งงานหลัก (README)', 'PRIMARY DELIVERABLE') }}</p>
                <h3 class="text-base font-bold">{{ tr('CSV ผลลัพธ์ตารางสอน (6 คอลัมน์)', 'Schedule Result CSV (6 Cols)') }}</h3>
              </div>
            </div>
            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr('ตรงสเปก README 100% (1 แถว = 1 ช่วงเรียน) พร้อม UTF-8 BOM เปิดภาษาไทยใน Excel ได้ทันที', 'Matches README specification (1 row = 1 block) with UTF-8 BOM for clean Thai rendering in Excel.') }}
            </p>
            <div class="mt-2.5 flex flex-wrap gap-1">
              <span
                v-for="col in OUTPUT_CSV_COLUMNS"
                :key="col"
                class="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary-900"
              >
                {{ col }}
              </span>
            </div>
          </div>
          <button type="button" class="btn w-full" @click="handleDownloadResultCsv">
            <Download class="size-4" />
            <span>{{ tr('ดาวน์โหลด schedule_result.csv', 'Download schedule_result.csv') }}</span>
          </button>
        </article>

        <!-- 2. Multi-sheet ExcelJS Workbook -->
        <article class="card flex flex-col justify-between gap-4">
          <div>
            <div class="flex items-center gap-3">
              <div class="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <FileSpreadsheet class="size-5" />
              </div>
              <div>
                <p class="section-label">{{ tr('EXCEL WORKBOOK (.XLSX)', 'EXCEL WORKBOOK (.XLSX)') }}</p>
                <h3 class="text-base font-bold">{{ tr('ตารางสอน Excel แยกชีตพร้อมสรุปวิชา', 'Formatted Multi-Sheet Excel') }}</h3>
              </div>
            </div>
            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr('สร้าง 1 ชีตต่อ 1 กลุ่มเรียน/ครู/ห้อง มีตารางสรุปรายวิชา (ท-ป-น) ด้านบน ผสานคาบติดกัน และคงเลข 0 นำหน้ารหัสวิชา', 'Creates 1 styled sheet per selected group/teacher/room with subject summary above the merged 5×8 grid.') }}
            </p>
          </div>
          <button type="button" class="btn w-full" @click="openScopeModal('excel')">
            <FileSpreadsheet class="size-4" />
            <span>{{ tr('เลือกขอบเขตและส่งออก Excel', 'Configure & Export Excel') }}</span>
          </button>
        </article>

        <!-- 3. Formal PDF & Print Preview -->
        <article class="card flex flex-col justify-between gap-4">
          <div>
            <div class="flex items-center gap-3">
              <div class="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
                <FileText class="size-5" />
              </div>
              <div>
                <p class="text-xs font-bold tracking-wider uppercase text-red-700">{{ tr('FORMAL PDF & PRINT', 'FORMAL PDF & PRINT') }}</p>
                <h3 class="text-base font-bold">{{ tr('เอกสาร PDF ทางการขาวดำ (A4)', 'Formal B&W PDF (A4)') }}</h3>
              </div>
            </div>
            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr('เลือก A4 แนวนอน (1 ตาราง/หน้า) หรือ A4 แนวตั้ง (2 ตาราง/หน้า) คำนวณจำนวนหน้าอัตโนมัติ ดาวน์โหลด .pdf ตรงหรือเปิดพรีวิวพิมพ์', 'Supports A4 Landscape (1/page) or Portrait (2/page) with exact page estimation, direct .pdf download, or /print preview.') }}
            </p>
          </div>
          <div class="flex gap-2">
            <button type="button" class="btn flex-1" @click="openScopeModal('pdf')">
              <FileText class="size-4" />
              <span>{{ tr('ส่งออก PDF', 'Export PDF') }}</span>
            </button>
            <RouterLink to="/print" class="btn-ghost px-3" :title="tr('เปิดหน้าพรีวิวพิมพ์', 'Open print preview')">
              <Printer class="size-4" />
            </RouterLink>
          </div>
        </article>

        <!-- 4. Validation Audit Report -->
        <article class="card flex flex-col justify-between gap-4">
          <div>
            <div class="flex items-center gap-3">
              <div class="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                <FileCheck2 class="size-5" />
              </div>
              <div>
                <p class="text-xs font-bold tracking-wider uppercase text-sky-700">{{ tr('AUDIT REPORT', 'AUDIT REPORT') }}</p>
                <h3 class="text-base font-bold">{{ tr('รายงานผลตรวจสอบ H1–H12 & S1–S3', 'Constraint Audit Report') }}</h3>
              </div>
            </div>
            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr('สรุปผลตรวจข้อบังคับหลักทั้ง 12 ข้อ คะแนนคุณภาพ S1–S3 เวลาประมวลผล และ Seed เพื่อแนบส่งกรรมการ', 'Summarizes all 12 hard checks, S1–S3 objective metrics, solve time, and seed.') }}
            </p>
          </div>
          <div class="flex gap-2">
            <button type="button" class="btn-ghost flex-1 text-xs" @click="handleDownloadReport('txt')">
              <Download class="size-3.5" />
              <span>{{ tr('รายงาน .TXT', 'Report .TXT') }}</span>
            </button>
            <button type="button" class="btn-ghost flex-1 text-xs" @click="handleDownloadReport('json')">
              <Download class="size-3.5" />
              <span>{{ tr('รายงาน .JSON', 'Report .JSON') }}</span>
            </button>
          </div>
        </article>

        <!-- 5. Cleaned 9 Tables + Cleansing Log ZIP -->
        <article class="card flex flex-col justify-between gap-4">
          <div>
            <div class="flex items-center gap-3">
              <div class="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-800">
                <Archive class="size-5" />
              </div>
              <div>
                <p class="text-xs font-bold tracking-wider uppercase text-amber-800">{{ tr('CLEANED DATASET', 'CLEANED DATASET') }}</p>
                <h3 class="text-base font-bold">{{ tr('ชุดข้อมูลสะอาด 9 ตาราง (.ZIP)', 'Cleaned 9 Tables (.ZIP)') }}</h3>
              </div>
            </div>
            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr(`รวมไฟล์ CSV ทั้ง 9 ตารางหลังแก้ไข พร้อมบันทึกการทำความสะอาด CLEANSING_LOG.csv (${dataset.cleansingLog.length} รายการ)`, `Bundles all 9 cleaned CSV tables plus CLEANSING_LOG.csv (${dataset.cleansingLog.length} logged edits).`) }}
            </p>
          </div>
          <button type="button" class="btn-ghost w-full" :disabled="exporting" @click="handleDownloadCleanedZip">
            <Archive class="size-4" />
            <span>{{ tr('ดาวน์โหลด cleaned-data.zip', 'Download cleaned-data.zip') }}</span>
          </button>
        </article>

        <!-- 6. Separate Schedule JSON Backup -->
        <article class="card flex flex-col justify-between gap-4">
          <div>
            <div class="flex items-center gap-3">
              <div class="icon-tile">
                <FileJson class="size-5" />
              </div>
              <div>
                <p class="section-label">{{ tr('SCHEDULE BACKUP', 'SCHEDULE BACKUP') }}</p>
                <h3 class="text-base font-bold">{{ tr('สำรองผลตารางสอน (JSON แยกชุด)', 'Schedule JSON Backup') }}</h3>
              </div>
            </div>
            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr('ส่งออกข้อมูลตารางผลลัพธ์แยกต่างหากจากชุดข้อมูลนำเข้า เก็บประวัติ Seed และผล Audit ครบถ้วน', 'Exports generated schedule snapshot separately from raw input JSON.') }}
            </p>
          </div>
          <button type="button" class="btn-ghost w-full" @click="handleDownloadScheduleJson">
            <FileJson class="size-4" />
            <span>{{ tr('ดาวน์โหลด schedule-backup.json', 'Download Schedule JSON') }}</span>
          </button>
        </article>
      </section>
    </template>

    <ExportScopeModal
      ref="scopeModalRef"
      :format="modalFormat"
      :groups="ctx.groups"
      :teachers="ctx.teachers"
      :rooms="ctx.rooms"
      :default-institution-name="branding.institutionName"
      :default-term-label="branding.termLabel || dataset.workspaceLabel"
      :busy="exporting"
      :progress-text="exportProgress"
      @confirm="handleScopeConfirm"
      @open-print="handleOpenPrintPreview"
    />
  </div>
</template>
