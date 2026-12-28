<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  HelpCircle,
  Lightbulb,
  Loader2,
  ShieldCheck,
  Sparkles,
  Table2,
  X,
} from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { downloadCsvFile, downloadWorkbookXlsx } from '../lib/csv'
import {
  getGuideFaqs,
  getIllustratedStepGuides,
  getQuickTips,
  getWalkthroughSteps,
} from '../lib/guideContent'
import { tr } from '../lib/preferences'
import { HARD_RULES, OUTPUT_CSV_COLUMNS, SOFT_RULES, TABLE_SCHEMAS } from '../lib/schema'
import { createSampleDataset, SAMPLE_README_ROWS } from '../mocks/sampleDataset'

const sampleData = createSampleDataset()
const previewDialogRef = ref(null)
const activePreviewSchema = ref(null)

// Direct PDF manual download state
const exportingPdf = ref(false)
const pdfProgress = ref({ current: 0, total: 0 })
const pdfNotice = ref({ type: '', th: '', en: '' })

const walkthroughSteps = computed(() => getWalkthroughSteps())
const illustratedSteps = computed(() => getIllustratedStepGuides())
const activeVisualStepIdx = ref(0)
const activeVisualGuide = computed(
  () => illustratedSteps.value[activeVisualStepIdx.value] || illustratedSteps.value[0],
)
const quickTips = computed(() => getQuickTips())
const guideFaqs = computed(() => getGuideFaqs())

const activePreviewRows = computed(() => {
  if (!activePreviewSchema.value) return []
  return (sampleData[activePreviewSchema.value.key] || []).slice(0, 8)
})

const checklistItems = computed(() => [
  tr('นำเข้าครบทั้ง 9 ตาราง และหน้าตรวจสอบข้อมูลขึ้นสถานะผ่านครบ 0 ข้อผิดพลาด', 'All 9 tables imported and Validation shows 0 blocking errors.'),
  tr('จัดตารางสอนได้สถานะ OPTIMAL หรือ FEASIBLE และ Hard ชน 0 ข้อ', 'Schedule generated with OPTIMAL or FEASIBLE status and 0 hard conflicts.'),
  tr('ตรวจสอบตารางครบทุกมุมมอง (กลุ่มเรียน ครู ห้องเรียน และนักศึกษาข้ามกลุ่ม H4)', 'Reviewed Group, Teacher, Room, and Student (H4) views in Timetable.'),
  tr('อัปโหลดโลโก้ กรอกชื่อสถานศึกษา และภาคเรียนในหน้าส่งออกก่อนดาวน์โหลด PDF/Excel', 'Uploaded college logo and filled institution name & term on Export before downloading PDF/Excel.'),
  tr('บันทึกชุดข้อมูลและผลตารางสอนลงคลังไว้ใช้งานต่อในภาคเรียนถัดไป', 'Saved dataset and timetable to the Data Library for future reuse.'),
])

function openPreview(schema) {
  activePreviewSchema.value = schema
  const el = previewDialogRef.value
  if (el && !el.open) el.showModal()
}

function closePreview() {
  const el = previewDialogRef.value
  if (el?.open) el.close()
}

function downloadTemplateCsv(schema) {
  const sampleRows = (sampleData[schema.key] || []).slice(0, 5)
  downloadCsvFile(`${schema.key}.csv`, schema.columns, sampleRows)
}

function downloadFullSampleXlsx() {
  downloadWorkbookXlsx('vocational_sample_9sheets.xlsx', sampleData, SAMPLE_README_ROWS)
}

async function handleDownloadGuidePdf() {
  if (exportingPdf.value) return
  exportingPdf.value = true
  pdfProgress.value = { current: 1, total: 7 }
  pdfNotice.value = { type: '', th: '', en: '' }
  try {
    const { exportGuidePdfDirect } = await import('../lib/exportGuidePdf')
    const result = await exportGuidePdfDirect({
      onProgress: (p) => {
        pdfProgress.value = p
      },
    })
    pdfNotice.value = {
      type: 'success',
      th: `ดาวน์โหลดคู่มือการใช้งาน (${result.filename} · ${result.totalPages} หน้า A4) เรียบร้อยแล้ว`,
      en: `Downloaded user manual (${result.filename} · ${result.totalPages} A4 pages).`,
    }
  } catch {
    pdfNotice.value = {
      type: 'error',
      th: 'ไม่สามารถสร้างไฟล์ PDF คู่มือได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
      en: 'Unable to generate the PDF user guide right now. Please try again.',
    }
  } finally {
    exportingPdf.value = false
    pdfProgress.value = { current: 0, total: 0 }
  }
}
</script>

<template>
  <div class="workspace space-y-6 pb-12">
    <WorkflowHeader
      :title="tr('คู่มือการใช้งานและโครงสร้างข้อมูล 9 ตาราง', 'User Guide & 9-Table Data Schemas')"
      :description="
        tr(
          'เรียนรู้ขั้นตอนการใช้งานครบทั้ง 6 ขั้น โครงสร้างไฟล์นำเข้า กฎการจัดตาราง H1–H12 & S1–S3 วิธีแก้ปัญหาเบื้องต้น พร้อมปุ่มดาวน์โหลดคู่มือฉบับ PDF สำหรับเปิดอ่านหรือพิมพ์',
          'Learn the complete 6-step workflow, 9-table schemas, H1–H12 & S1–S3 rules, troubleshooting FAQ, and download a printable A4 PDF manual.',
        )
      "
    >
      <button
        type="button"
        class="btn min-h-11 px-4"
        :disabled="exportingPdf"
        @click="handleDownloadGuidePdf"
      >
        <Loader2 v-if="exportingPdf" class="size-4 animate-spin" aria-hidden="true" />
        <FileDown v-else class="size-4" aria-hidden="true" />
        <span>
          {{
            exportingPdf
              ? tr(`กำลังสร้าง PDF (${pdfProgress.current}/${pdfProgress.total})...`, `Generating PDF (${pdfProgress.current}/${pdfProgress.total})...`)
              : tr('ดาวน์โหลดคู่มือ (PDF)', 'Download Guide (PDF)')
          }}
        </span>
      </button>
      <button type="button" class="btn-ghost min-h-11 px-3.5" @click="downloadFullSampleXlsx">
        <FileSpreadsheet class="size-4" aria-hidden="true" />
        <span>{{ tr('ตัวอย่าง Excel 9 ชีต (.xlsx)', '9-Sheet Sample (.xlsx)') }}</span>
      </button>
      <RouterLink to="/upload" class="btn-ghost min-h-11 px-3.5">
        <span>{{ tr('ไปหน้านำเข้าข้อมูล', 'Go to Upload') }}</span>
        <ArrowRight class="size-4" aria-hidden="true" />
      </RouterLink>
    </WorkflowHeader>

    <!-- Contextual PDF Export Status Notice -->
    <div
      v-if="pdfNotice.th"
      :role="pdfNotice.type === 'error' ? 'alert' : 'status'"
      aria-live="polite"
      class="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium"
      :class="
        pdfNotice.type === 'error'
          ? 'border-red-300 bg-red-50 text-red-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      "
    >
      <span>{{ tr(pdfNotice.th, pdfNotice.en) }}</span>
      <button
        type="button"
        class="cursor-pointer rounded p-1 text-slate-500 hover:bg-white"
        :aria-label="tr('ปิดข้อความแจ้งเตือน', 'Dismiss notice')"
        @click="pdfNotice = { type: '', th: '', en: '' }"
      >
        <X class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <!-- 1. Complete 6-Step Walkthrough -->
    <section class="card space-y-4">
      <div class="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p class="section-label">{{ tr('ภาพรวมการใช้งานตั้งแต่ต้นจนจบ', 'END-TO-END WORKFLOW') }}</p>
          <h2 class="mt-0.5 text-lg font-bold text-slate-900">
            {{ tr('6 ขั้นตอนตั้งแต่การนำเข้าข้อมูลจนถึงส่งออกและใช้ซ้ำข้ามเทอม', '6 Steps from Import to Export & Multi-Semester Reuse') }}
          </h2>
        </div>
        <span class="text-xs text-slate-500">
          {{ tr('คลิกที่แต่ละการ์ดเพื่อเปิดหน้าทำงานจริงได้ทันที', 'Click any step card to open that workspace page') }}
        </span>
      </div>

      <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <RouterLink
          v-for="item in walkthroughSteps"
          :key="item.step"
          :to="item.to"
          class="flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-4 transition-colors hover:border-primary-600 hover:bg-emerald-50"
        >
          <div class="flex items-center gap-2.5">
            <span class="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary-700 text-xs font-bold text-white">
              {{ item.step }}
            </span>
            <p class="text-sm font-bold text-slate-900">{{ item.title }}</p>
          </div>
          <p class="mt-2 text-xs leading-relaxed text-slate-700">{{ item.summary }}</p>
          <ul class="mt-2.5 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-slate-600">
            <li v-for="(hl, idx) in item.highlights" :key="idx">{{ hl }}</li>
          </ul>
        </RouterLink>
      </div>
    </section>

    <!-- 1B. Interactive Illustrated Step-by-Step Guide (Same annotated screenshots included in the 7-page PDF!) -->
    <section class="card space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="section-label">{{ tr('ภาพหน้าจอประกอบพร้อมจุดชี้ตำแหน่งปุ่ม', 'ILLUSTRATED STEP-BY-STEP GUIDE') }}</p>
          <h2 class="mt-0.5 text-lg font-bold text-slate-900">
            {{ tr('ดูภาพหน้าจอจริงและตำแหน่งปุ่มที่ต้องกดทีละขั้นตอน', 'Real Screen Previews & Exact Buttons to Click') }}
          </h2>
        </div>
        <button
          type="button"
          class="btn-ghost min-h-10 px-3.5 py-1.5 text-xs"
          :disabled="exportingPdf"
          @click="handleDownloadGuidePdf"
        >
          <FileDown class="size-4" aria-hidden="true" />
          <span>{{ tr('โหลดภาพประกอบครบทั้ง 6 ขั้น (PDF 7 หน้า)', 'Download all 6 illustrated steps (7-page PDF)') }}</span>
        </button>
      </div>

      <!-- Step selector pills -->
      <div class="flex flex-wrap gap-1.5" role="tablist" :aria-label="tr('เลือกขั้นตอนเพื่อดูภาพประกอบ', 'Select step preview')">
        <button
          v-for="(g, idx) in illustratedSteps"
          :key="g.step"
          type="button"
          role="tab"
          :aria-selected="activeVisualStepIdx === idx"
          class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
          :class="
            activeVisualStepIdx === idx
              ? 'bg-primary-700 text-white'
              : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-primary-600 hover:bg-emerald-50'
          "
          @click="activeVisualStepIdx = idx"
        >
          <span
            class="inline-flex size-5 items-center justify-center rounded-md text-[11px] font-bold"
            :class="activeVisualStepIdx === idx ? 'bg-white text-primary-900' : 'bg-primary-700 text-white'"
          >
            {{ g.step }}
          </span>
          <span>{{ walkthroughSteps[idx]?.title }}</span>
        </button>
      </div>

      <!-- Active annotated screenshot + callout breakdown -->
      <div v-if="activeVisualGuide" class="grid gap-5 lg:grid-cols-[1.25fr_1fr] lg:items-start">
        <div class="space-y-3">
          <div class="relative overflow-hidden rounded-xl border border-slate-300 bg-slate-50 shadow-sm">
            <img
              :src="activeVisualGuide.imagePath"
              :alt="activeVisualGuide.title"
              class="block aspect-video w-full object-cover"
              loading="lazy"
            />
            <span
              v-for="pin in activeVisualGuide.callouts"
              :key="pin.num"
              class="pointer-events-none absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-red-600 text-xs font-extrabold text-white shadow-md"
              :style="{ left: `${pin.xPct}%`, top: `${pin.yPct}%` }"
              aria-hidden="true"
            >
              {{ pin.num }}
            </span>
          </div>

          <div class="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs">
            <p class="font-bold text-primary-900">{{ tr('ผลลัพธ์ที่จะแสดงบนหน้าจอ:', 'What happens next:') }}</p>
            <p class="mt-0.5 leading-relaxed text-slate-700">{{ activeVisualGuide.outcome }}</p>
          </div>
        </div>

        <div class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-900">{{ activeVisualGuide.title }}</h3>
            <RouterLink :to="activeVisualGuide.route" class="btn-ghost min-h-9 px-3 py-1 text-xs">
              <span>{{ tr('เปิดหน้านี้', 'Open page') }}</span>
              <ArrowRight class="size-3.5" aria-hidden="true" />
            </RouterLink>
          </div>
          <p class="text-xs text-slate-600">{{ activeVisualGuide.goal }}</p>

          <ol class="space-y-2.5">
            <li
              v-for="pin in activeVisualGuide.callouts"
              :key="pin.num"
              class="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <span class="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-extrabold text-white">
                {{ pin.num }}
              </span>
              <div class="min-w-0 flex-1">
                <p class="font-bold text-slate-900">{{ pin.label }}</p>
                <p class="mt-0.5 leading-relaxed text-slate-600">{{ pin.detail }}</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- 2. Quick Tips & System Highlights -->
    <section class="card space-y-3">
      <div class="flex items-center gap-2">
        <Lightbulb class="size-5 text-primary-700" aria-hidden="true" />
        <div>
          <p class="section-label">{{ tr('เคล็ดลับการใช้งานระบบ', 'QUICK TIPS & NAVIGATION') }}</p>
          <h2 class="text-base font-bold text-slate-900">{{ tr('ฟีเจอร์อำนวยความสะดวกที่ควรรู้', 'Helpful Workspace Features') }}</h2>
        </div>
      </div>

      <div class="grid gap-3 md:grid-cols-3">
        <div
          v-for="(tip, idx) in quickTips"
          :key="idx"
          class="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs"
        >
          <p class="font-bold text-primary-900">{{ tip.title }}</p>
          <p class="mt-1 leading-relaxed text-slate-700">{{ tip.detail }}</p>
        </div>
      </div>
    </section>

    <!-- 3. 9-Table Schema Cards -->
    <section class="space-y-3">
      <div>
        <p class="section-label">{{ tr('โครงสร้างไฟล์นำเข้ามาตรฐาน (9 ตาราง)', 'STANDARD INPUT SCHEMAS (9 TABLES)') }}</p>
        <h2 class="mt-0.5 text-lg font-bold text-slate-900">
          {{ tr('คอลัมน์ที่รองรับ พร้อมตัวอย่างและปุ่มดาวน์โหลดเทมเพลต CSV', 'Supported Columns, Sample Previews & CSV Templates') }}
        </h2>
      </div>

      <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <article
          v-for="schema in TABLE_SCHEMAS"
          :key="schema.key"
          class="card flex flex-col justify-between gap-4"
        >
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <div class="icon-tile size-9">
                  <Table2 class="size-4" aria-hidden="true" />
                </div>
                <div>
                  <h3 class="text-sm font-bold text-slate-900">{{ tr(schema.labelTh, schema.labelEn) }}</h3>
                  <p class="font-mono text-[11px] font-semibold text-primary-700">{{ schema.key }}.csv</p>
                </div>
              </div>
              <span
                class="status-chip text-[11px]"
                :class="schema.allowEmpty ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-primary-700'"
              >
                {{ schema.allowEmpty ? tr('ว่างได้', 'Optional rows') : tr('จำเป็น', 'Required') }}
              </span>
            </div>

            <p class="mt-2.5 text-xs text-slate-600">
              {{ tr(schema.descTh, schema.descEn) }}
            </p>

            <div class="mt-3 flex flex-wrap gap-1.5">
              <span
                v-for="col in schema.columns"
                :key="col"
                class="rounded-md border px-2 py-0.5 font-mono text-[11px]"
                :class="
                  schema.requiredColumns.includes(col)
                    ? 'border-emerald-200 bg-emerald-50 font-semibold text-primary-900'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                "
              >
                {{ col }}
              </span>
            </div>
          </div>

          <div class="flex gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              class="btn-ghost min-h-9 flex-1 px-3 py-1.5 text-xs"
              @click="openPreview(schema)"
            >
              <Eye class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ดูตัวอย่าง', 'Preview') }}</span>
            </button>
            <button
              type="button"
              class="btn min-h-9 flex-1 px-3 py-1.5 text-xs"
              @click="downloadTemplateCsv(schema)"
            >
              <Download class="size-3.5" aria-hidden="true" />
              <span>{{ tr('โหลด CSV', 'Template CSV') }}</span>
            </button>
          </div>
        </article>
      </div>
    </section>

    <!-- 4. Constraints Reference (H1-H12 & S1-S3 + Output CSV) -->
    <section class="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
      <article class="card space-y-3">
        <div class="flex items-center gap-2">
          <ShieldCheck class="size-5 text-primary-700" aria-hidden="true" />
          <div>
            <p class="section-label">{{ tr('ข้อบังคับหลัก (HARD CONSTRAINTS)', 'HARD CONSTRAINTS (H1–H12)') }}</p>
            <h2 class="text-lg font-bold text-slate-900">{{ tr('เงื่อนไข H1–H12 ที่ห้ามละเมิด', '12 Mandatory Hard Constraints') }}</h2>
          </div>
        </div>
        <ul class="grid gap-2 sm:grid-cols-2">
          <li
            v-for="rule in HARD_RULES"
            :key="rule.id"
            class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
          >
            <div class="flex items-center gap-2">
              <span class="rounded-md bg-primary-700 px-2 py-0.5 font-bold text-white">{{ rule.id }}</span>
              <span class="font-bold text-slate-800">{{ tr(rule.titleTh, rule.titleEn) }}</span>
            </div>
            <p class="mt-1.5 text-slate-600">{{ tr(rule.descTh, rule.descEn) }}</p>
          </li>
        </ul>
      </article>

      <div class="space-y-5">
        <article class="card space-y-3">
          <div class="flex items-center gap-2">
            <Sparkles class="size-5 text-primary-700" aria-hidden="true" />
            <div>
              <p class="section-label">{{ tr('เงื่อนไขคุณภาพ (SOFT CONSTRAINTS)', 'SOFT CONSTRAINTS (S1–S3)') }}</p>
              <h2 class="text-lg font-bold text-slate-900">{{ tr('เงื่อนไขควรมี S1–S3', '3 Optimization Objectives') }}</h2>
            </div>
          </div>
          <ul class="space-y-2">
            <li
              v-for="rule in SOFT_RULES"
              :key="rule.id"
              class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs"
            >
              <div class="flex items-center gap-2">
                <span class="rounded-md bg-primary-600 px-2 py-0.5 font-bold text-white">{{ rule.id }}</span>
                <span class="font-bold text-slate-800">{{ tr(rule.titleTh, rule.titleEn) }}</span>
              </div>
              <p class="mt-1 text-slate-700">{{ tr(rule.descTh, rule.descEn) }}</p>
            </li>
          </ul>
        </article>

        <article class="card space-y-3">
          <div class="flex items-center gap-2">
            <CheckCircle2 class="size-5 text-primary-700" aria-hidden="true" />
            <div>
              <p class="section-label">{{ tr('รูปแบบผลลัพธ์มาตรฐาน', 'REQUIRED OUTPUT FORMAT') }}</p>
              <h2 class="text-base font-bold text-slate-900">{{ tr('คอลัมน์ CSV ผลลัพธ์ (1 แถว = 1 ช่วงเรียน)', 'Output CSV Columns (1 Row = 1 Block)') }}</h2>
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="col in OUTPUT_CSV_COLUMNS"
              :key="col"
              class="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-xs font-semibold text-primary-900"
            >
              {{ col }}
            </span>
          </div>
          <p class="text-xs text-slate-600">
            {{ tr('ระบบสร้างไฟล์ CSV ที่มี UTF-8 BOM เพื่อเปิดภาษาไทยใน Microsoft Excel ได้ทันทีโดยไม่เพี้ยน', 'Exports UTF-8 BOM CSV so Thai days and labels open cleanly in Microsoft Excel.') }}
          </p>
        </article>
      </div>
    </section>

    <!-- 5. Troubleshooting FAQ & Pre-Export Checklist -->
    <section class="grid gap-5 xl:grid-cols-[1.45fr_1fr]">
      <article class="card space-y-3">
        <div class="flex items-center gap-2">
          <HelpCircle class="size-5 text-primary-700" aria-hidden="true" />
          <div>
            <p class="section-label">{{ tr('คำถามที่พบบ่อยและการแก้ปัญหา', 'FAQ & TROUBLESHOOTING') }}</p>
            <h2 class="text-lg font-bold text-slate-900">{{ tr('คำถามที่พบบ่อยสำหรับครูและฝ่ายวิชาการ', 'Common Questions & Quick Fixes') }}</h2>
          </div>
        </div>

        <div class="space-y-2.5">
          <details
            v-for="(faq, idx) in guideFaqs"
            :key="idx"
            :open="idx === 0"
            class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs"
          >
            <summary class="cursor-pointer font-bold text-slate-900">
              {{ faq.q }}
            </summary>
            <p class="mt-2 leading-relaxed text-slate-600">{{ faq.a }}</p>
          </details>
        </div>
      </article>

      <article class="card flex flex-col justify-between gap-4">
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <ClipboardCheck class="size-5 text-primary-700" aria-hidden="true" />
            <div>
              <p class="section-label">{{ tr('เช็กลิสต์ความพร้อม', 'PRE-EXPORT CHECKLIST') }}</p>
              <h2 class="text-lg font-bold text-slate-900">{{ tr('5 ข้อตรวจก่อนส่งออกตารางสอนจริง', '5 Checks Before Official Export') }}</h2>
            </div>
          </div>

          <ol class="space-y-2 text-xs">
            <li
              v-for="(item, idx) in checklistItems"
              :key="idx"
              class="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-700"
            >
              <span class="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-700 text-[11px] font-bold text-white">
                {{ idx + 1 }}
              </span>
              <span class="leading-relaxed">{{ item }}</span>
            </li>
          </ol>
        </div>

        <div class="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs">
          <p class="font-bold text-primary-900">
            {{ tr('ต้องการเก็บคู่มือไว้อ่านแบบออฟไลน์หรือแจกครูในแผนก?', 'Need an offline copy to share with staff?') }}
          </p>
          <p class="mt-1 text-slate-700">
            {{ tr('ดาวน์โหลดเอกสารคู่มือฉบับภาพประกอบ PDF (7 หน้า A4 แนวตั้ง พร้อมภาพหน้าจอจริง จุดชี้ปุ่มทุกขั้นตอน ตารางโครงสร้างข้อมูล กฎ H1–H12 และ FAQ ครบถ้วน)', 'Download the complete 7-page A4 illustrated PDF manual with annotated screenshots for all 6 steps, schemas, H1–H12 rules, and FAQ.') }}
          </p>
          <button
            type="button"
            class="btn mt-3 min-h-10 w-full px-4 text-xs"
            :disabled="exportingPdf"
            @click="handleDownloadGuidePdf"
          >
            <Loader2 v-if="exportingPdf" class="size-4 animate-spin" aria-hidden="true" />
            <FileDown v-else class="size-4" aria-hidden="true" />
            <span>
              {{
                exportingPdf
                  ? tr(`กำลังสร้าง PDF (${pdfProgress.current}/${pdfProgress.total})...`, `Generating PDF (${pdfProgress.current}/${pdfProgress.total})...`)
                  : tr('ดาวน์โหลดคู่มือการใช้งาน (.PDF)', 'Download User Manual (.PDF)')
              }}
            </span>
          </button>
        </div>
      </article>
    </section>

    <!-- Sample Preview Dialog -->
    <dialog
      ref="previewDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-4xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @click="(e) => e.target === previewDialogRef && closePreview()"
    >
      <div v-if="activePreviewSchema" class="flex flex-col">
        <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 class="text-base font-bold">
              {{ tr(`ตัวอย่างข้อมูล: ${activePreviewSchema.labelTh}`, `Sample Preview: ${activePreviewSchema.labelEn}`) }}
            </h3>
            <p class="text-xs text-slate-500">{{ activePreviewSchema.key }}.csv</p>
          </div>
          <button
            type="button"
            class="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            :aria-label="tr('ปิดหน้าต่างตัวอย่าง', 'Close preview dialog')"
            @click="closePreview"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>

        <div class="overflow-x-auto p-5">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50">
                <th
                  v-for="col in activePreviewSchema.columns"
                  :key="col"
                  class="whitespace-nowrap px-3 py-2 font-bold text-slate-700"
                >
                  {{ col }}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="(row, rIdx) in activePreviewRows" :key="rIdx">
                <td
                  v-for="col in activePreviewSchema.columns"
                  :key="col"
                  class="whitespace-nowrap px-3 py-2 text-slate-700"
                >
                  {{ row[col] }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button type="button" class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs" @click="closePreview">
            {{ tr('ปิด', 'Close') }}
          </button>
          <button type="button" class="btn min-h-9 px-3.5 py-1.5 text-xs" @click="downloadTemplateCsv(activePreviewSchema)">
            <Download class="size-3.5" aria-hidden="true" />
            <span>{{ tr('ดาวน์โหลดเทมเพลต CSV', 'Download CSV Template') }}</span>
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>
