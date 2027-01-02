<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  ShieldCheck,
  Sparkles,
  Table2,
  X,
} from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { downloadCsvFile, downloadWorkbookXlsx } from '../lib/csv'
import { tr } from '../lib/preferences'
import { HARD_RULES, OUTPUT_CSV_COLUMNS, SOFT_RULES, TABLE_SCHEMAS } from '../lib/schema'
import { createSampleDataset, SAMPLE_README_ROWS } from '../mocks/sampleDataset'

const sampleData = createSampleDataset()
const previewDialogRef = ref(null)
const activePreviewSchema = ref(null)

const activePreviewRows = computed(() => {
  if (!activePreviewSchema.value) return []
  return (sampleData[activePreviewSchema.value.key] || []).slice(0, 8)
})

const walkthroughSteps = computed(() => [
  {
    step: '1',
    to: '/upload',
    title: tr('นำเข้าข้อมูล (Upload)', 'Import Data'),
    detail: tr('ลากวางไฟล์ Excel (.xlsx) รวม 9 ชีต หรือไฟล์ CSV แยก 9 ไฟล์ ระบบตรวจหัวคอลัมน์ให้อัตโนมัติ', 'Drop a single 9-sheet .xlsx workbook or 9 CSV files; headers are detected automatically.'),
  },
  {
    step: '2',
    to: '/validate',
    title: tr('ตรวจสอบและแก้ไข (Validate)', 'Validate & Auto-Fix'),
    detail: tr('ตรวจความครบถ้วน ข้อมูลซ้ำ ค่าอ้างอิง และใช้ Safe Auto-Fix แก้ไขรูปแบบที่ไม่กำกวมพร้อม Undo', 'Audit missing links, duplicates, and capacities; use deterministic Safe Auto-Fix with Undo.'),
  },
  {
    step: '3',
    to: '/generate',
    title: tr('จัดตารางสอน (Generate)', 'Generate Schedule'),
    detail: tr('ตรวจสอบความพร้อมล่วงหน้าและจัดตารางตามข้อบังคับ H1–H12 และเงื่อนไขควรมี S1–S3', 'Run proactive capacity checks and optimize schedules under H1–H12 and S1–S3.'),
  },
  {
    step: '4',
    to: '/timetable',
    title: tr('ดูและปรับแก้ตาราง (Timetable)', 'Inspect & Edit Timetable'),
    detail: tr('ดูตาราง 5 วัน × 8 คาบ (โหมดสี/ทางการ) แยกพักกลางวันและกิจกรรม ลากย้าย-แยก-รวมคาบได้', 'View 5×8 grids in colorful/formal modes with lunch & activity blocks, plus drag/split/merge.'),
  },
  {
    step: '5',
    to: '/export',
    title: tr('ส่งออกและบันทึก (Export)', 'Export & Reopen'),
    detail: tr('ดาวน์โหลด CSV ตาม README, Excel แยกชีต, PDF A4, PNG และบันทึกผลเพื่อกลับมาเปิดซ้ำ', 'Export README CSV, multi-sheet Excel, A4 PDF, PNG snapshots, and reopen saved runs.'),
  },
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
</script>

<template>
  <div class="workspace space-y-6">
    <WorkflowHeader
      :title="tr('คู่มือการใช้งานและโครงสร้างข้อมูล 9 ตาราง', 'User Guide & 9-Table Data Schemas')"
      :description="tr('ตรวจสอบโครงสร้างคอลัมน์ กฎการจัดตาราง H1–H12 & S1–S3 ตัวอย่างข้อมูล และดาวน์โหลดไฟล์เทมเพลตพร้อมใช้งาน', 'Review column schemas, H1–H12 & S1–S3 scheduling constraints, sample previews, and downloadable templates.')"
    >
      <button type="button" class="btn" @click="downloadFullSampleXlsx">
        <FileSpreadsheet class="size-4" />
        <span>{{ tr('ดาวน์โหลดตัวอย่าง Excel 9 ชีต (.xlsx)', 'Download 9-Sheet Sample (.xlsx)') }}</span>
      </button>
      <RouterLink to="/upload" class="btn-ghost">
        <span>{{ tr('ไปหน้านำเข้าข้อมูล', 'Go to Upload') }}</span>
        <ArrowRight class="size-4" />
      </RouterLink>
    </WorkflowHeader>

    <!-- 5-Step Walkthrough -->
    <section class="card space-y-4">
      <div>
        <p class="section-label">{{ tr('ภาพรวมการใช้งานตั้งแต่ต้นจนจบ', 'END-TO-END WALKTHROUGH') }}</p>
        <h2 class="mt-0.5 text-lg font-bold">{{ tr('5 ขั้นตอนจากนำเข้าข้อมูลจนถึงส่งออกและเปิดซ้ำ', '5 Steps from Import to Export & Reopen') }}</h2>
      </div>
      <div class="grid gap-3 md:grid-cols-5">
        <RouterLink
          v-for="item in walkthroughSteps"
          :key="item.step"
          :to="item.to"
          class="flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-4 transition-colors hover:border-emerald-300 hover:bg-emerald-50"
        >
          <span class="inline-flex size-7 items-center justify-center rounded-lg bg-primary-700 text-xs font-bold text-white">
            {{ item.step }}
          </span>
          <p class="mt-2.5 text-sm font-bold text-slate-800">{{ item.title }}</p>
          <p class="mt-1 text-xs leading-relaxed text-slate-600">{{ item.detail }}</p>
        </RouterLink>
      </div>
    </section>

    <!-- 9-Table Schema Cards -->
    <section class="space-y-3">
      <div>
        <p class="section-label">{{ tr('โครงสร้างไฟล์นำเข้ามาตรฐาน (9 ตาราง)', 'STANDARD INPUT SCHEMAS (9 TABLES)') }}</p>
        <h2 class="mt-0.5 text-lg font-bold">{{ tr('คอลัมน์ที่รองรับ พร้อมตัวอย่างและปุ่มดาวน์โหลดเทมเพลต CSV', 'Supported Columns, Sample Previews & CSV Templates') }}</h2>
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
                  <Table2 class="size-4" />
                </div>
                <div>
                  <h3 class="text-sm font-bold">{{ tr(schema.labelTh, schema.labelEn) }}</h3>
                  <p class="text-[11px] font-semibold text-primary-700">{{ schema.key }}.csv</p>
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
              <Eye class="size-3.5" />
              <span>{{ tr('ดูตัวอย่าง', 'Preview') }}</span>
            </button>
            <button
              type="button"
              class="btn min-h-9 flex-1 px-3 py-1.5 text-xs"
              @click="downloadTemplateCsv(schema)"
            >
              <Download class="size-3.5" />
              <span>{{ tr('โหลด CSV', 'Template CSV') }}</span>
            </button>
          </div>
        </article>
      </div>
    </section>

    <!-- Constraints Reference (H1-H12 & S1-S3 + Output CSV) -->
    <section class="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
      <article class="card space-y-3">
        <div class="flex items-center gap-2">
          <ShieldCheck class="size-5 text-primary-700" />
          <div>
            <p class="section-label">{{ tr('ข้อบังคับหลัก (HARD CONSTRAINTS)', 'HARD CONSTRAINTS (H1–H12)') }}</p>
            <h2 class="text-lg font-bold">{{ tr('เงื่อนไข H1–H12 ที่ห้ามละเมิด', '12 Mandatory Hard Constraints') }}</h2>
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
            <Sparkles class="size-5 text-primary-700" />
            <div>
              <p class="section-label">{{ tr('เงื่อนไขคุณภาพ (SOFT CONSTRAINTS)', 'SOFT CONSTRAINTS (S1–S3)') }}</p>
              <h2 class="text-lg font-bold">{{ tr('เงื่อนไขควรมี S1–S3', '3 Optimization Objectives') }}</h2>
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
            <CheckCircle2 class="size-5 text-primary-700" />
            <div>
              <p class="section-label">{{ tr('รูปแบบผลลัพธ์มาตรฐาน', 'REQUIRED OUTPUT FORMAT') }}</p>
              <h2 class="text-base font-bold">{{ tr('คอลัมน์ CSV ผลลัพธ์ (1 แถว = 1 ช่วงเรียน)', 'Output CSV Columns (1 Row = 1 Block)') }}</h2>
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
            <X class="size-4" />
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
            <Download class="size-3.5" />
            <span>{{ tr('ดาวน์โหลดเทมเพลต CSV', 'Download CSV Template') }}</span>
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>
