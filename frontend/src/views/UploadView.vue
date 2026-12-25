<script setup>
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import SavedLibraryBar from '../components/SavedLibraryBar.vue'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { triggerDownloadBlob } from '../lib/csv'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMAS } from '../lib/schema'
import { SAMPLE_CATALOG } from '../mocks/sampleDataset'
import { useDatasetStore } from '../stores/dataset'

const dataset = useDatasetStore()

const isDragging = ref(false)
const ingesting = ref(false)
const fileInputRef = ref(null)
const replaceInputRef = ref(null)
const backupInputRef = ref(null)
const replaceTargetKey = ref('')
const modalRef = ref(null)
const previewDialogRef = ref(null)
const previewKey = ref('')
const feedback = ref({ type: '', title: '', items: [] })

const previewSchema = computed(() => TABLE_SCHEMAS.find((t) => t.key === previewKey.value) || null)
const previewTable = computed(() => (previewKey.value ? dataset.tables[previewKey.value] : null))

async function processFiles(files) {
  if (!files || files.length === 0) return
  ingesting.value = true
  feedback.value = { type: '', title: '', items: [] }
  try {
    const res = await dataset.ingestFiles(files)
    const messages = []
    if (res.imported.length > 0) {
      messages.push(
        tr(
          `นำเข้าสำเร็จ ${res.imported.length} ตาราง: ${res.imported.map((i) => `${i.tableKey} (${i.rowCount} แถว)`).join(', ')}`,
          `Imported ${res.imported.length} table(s): ${res.imported.map((i) => `${i.tableKey} (${i.rowCount} rows)`).join(', ')}`,
        ),
      )
    }
    if (res.unresolved.length > 0) {
      messages.push(
        tr(
          `พบ ${res.unresolved.length} ชีต/ไฟล์ที่ต้องระบุประเภทตารางด้วยตนเองด้านล่าง`,
          `${res.unresolved.length} sheet(s)/file(s) need manual table assignment below.`,
        ),
      )
    }
    if (res.failed.length > 0) {
      for (const f of res.failed) {
        messages.push(`${f.sourceName}: ${f.message}`)
      }
    }
    feedback.value = {
      type: res.failed.length > 0 ? 'error' : res.unresolved.length > 0 ? 'warning' : 'success',
      title:
        res.failed.length > 0
          ? tr('นำเข้าเสร็จสิ้นพร้อมข้อผิดพลาดบางไฟล์', 'Import completed with file errors')
          : tr('นำเข้าไฟล์เรียบร้อยแล้ว', 'Files imported automatically'),
      items: messages,
    }
  } finally {
    ingesting.value = false
  }
}

function onDrop(event) {
  isDragging.value = false
  const files = event.dataTransfer?.files
  if (files?.length) processFiles(files)
}

function onFileChange(event) {
  const files = event.target?.files
  if (files?.length) processFiles(files)
  if (event.target) event.target.value = ''
}

function triggerReplaceTable(tableKey) {
  replaceTargetKey.value = tableKey
  replaceInputRef.value?.click()
}

async function onReplaceFileChange(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file || !replaceTargetKey.value) return
  const target = replaceTargetKey.value
  replaceTargetKey.value = ''
  ingesting.value = true
  try {
    const res = await dataset.ingestFiles([file])
    if (res.unresolved.length === 1 && res.imported.length === 0) {
      dataset.assignPendingSheet(res.unresolved[0].id, target)
    }
    feedback.value = {
      type: res.failed.length > 0 ? 'error' : 'success',
      title: res.failed.length > 0 ? tr('อ่านไฟล์ไม่สำเร็จ', 'Failed to parse file') : tr(`อัปเดตตาราง ${target} แล้ว`, `Updated table ${target}`),
      items: res.failed.map((f) => `${f.sourceName}: ${f.message}`),
    }
  } finally {
    ingesting.value = false
  }
}

async function handleLoadSample(sampleId = 'small') {
  const sampleMeta = SAMPLE_CATALOG.find((s) => s.id === sampleId) || SAMPLE_CATALOG[0]
  if (dataset.hasAnyData) {
    const ok = await modalRef.value?.ask(
      tr(
        `ต้องการแทนที่ข้อมูลปัจจุบันด้วยชุดข้อมูลตัวอย่าง '${sampleMeta.labelTh}' ใช่หรือไม่?`,
        `Replace current workspace data with '${sampleMeta.labelEn}' sample?`,
      ),
      tr('โหลดชุดตัวอย่าง', 'Load Sample'),
      { title: tr('โหลดชุดข้อมูลตัวอย่าง', 'Load Sample Dataset'), tone: 'primary' },
    )
    if (!ok) return
  }
  await dataset.loadSampleById(sampleId)
  feedback.value = {
    type: sampleId === 'small_dirty' ? 'warning' : 'success',
    title: tr(`โหลดชุดข้อมูล '${sampleMeta.labelTh}' ครบ 9 ตารางแล้ว`, `Loaded '${sampleMeta.labelEn}' (9 tables)`),
    items: [
      sampleId === 'small_dirty'
        ? tr(
            'ชุดนี้มีข้อผิดพลาดรูปแบบข้อมูลตั้งใจใส่ไว้ (ช่องว่าง, เลขไทย, ตัวพิมพ์ใหญ่, แถวซ้ำ/ว่าง) ไปหน้า Validate เพื่อกดลอง Safe Auto-Clean ได้ทันที!',
            'This dirty fixture contains intentional formatting defects — open Validate to test 1-click Safe Auto-Clean!',
          )
        : tr(sampleMeta.descTh, sampleMeta.descEn),
    ],
  }
}

async function handleClearAll() {
  const ok = await modalRef.value?.ask(
    tr('ต้องการล้างข้อมูลที่นำเข้าไว้ทั้งหมดในพื้นที่ทำงานปัจจุบันใช่หรือไม่?', 'Clear all imported tables from the current workspace?'),
    tr('ล้างข้อมูลทั้งหมด', 'Clear All'),
    { title: tr('ยืนยันการล้างพื้นที่ทำงาน', 'Confirm Clear Workspace'), tone: 'danger' },
  )
  if (!ok) return
  dataset.clearWorkspace()
  feedback.value = { type: '', title: '', items: [] }
}

async function handleRemoveTable(tableKey) {
  const ok = await modalRef.value?.ask(
    tr(`ต้องการนำตาราง '${tableKey}' ออกจากชุดข้อมูลปัจจุบันใช่หรือไม่?`, `Remove table '${tableKey}' from the current workspace?`),
    tr('นำออก', 'Remove'),
    { title: tr('ยืนยันการนำตารางออก', 'Confirm Remove Table'), tone: 'danger' },
  )
  if (ok) dataset.removeTable(tableKey)
}

function openTablePreview(tableKey) {
  previewKey.value = tableKey
  const el = previewDialogRef.value
  if (el && !el.open) el.showModal()
}

function closeTablePreview() {
  const el = previewDialogRef.value
  if (el?.open) el.close()
}

function exportJsonBackup() {
  if (!dataset.hasAnyData) return
  const payload = dataset.buildInputBackupPayload()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  triggerDownloadBlob(blob, `vocational-input-backup-${new Date().toISOString().slice(0, 10)}.json`)
  feedback.value = {
    type: 'success',
    title: tr('ส่งออกไฟล์สำรอง JSON เรียบร้อยแล้ว', 'Exported JSON backup'),
    items: [],
  }
}

async function handleRestoreJson(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (!file) return

  const ok = await modalRef.value?.ask(
    tr(`ต้องการกู้คืนชุดข้อมูลนำเข้าจาก '${file.name}' ใช่หรือไม่?`, `Restore input dataset from '${file.name}'?`),
    tr('กู้คืนข้อมูล', 'Restore'),
    { title: tr('ยืนยันการกู้คืน JSON', 'Confirm JSON Restore'), tone: 'primary' },
  )
  if (!ok) return

  try {
    const res = await dataset.restoreInputBackupFile(file)
    feedback.value = {
      type: 'success',
      title: tr(`กู้คืนข้อมูลสำเร็จ ${res.restoredTables} ตาราง`, `Restored ${res.restoredTables} tables`),
      items: [],
    }
  } catch (err) {
    feedback.value = {
      type: 'error',
      title: tr('กู้คืนข้อมูลไม่สำเร็จ', 'Backup restore failed'),
      items: [err?.message || tr('ไฟล์ไม่ถูกต้อง', 'Invalid backup file')],
    }
  }
}

async function handleSaveSnapshot(name) {
  const saved = await dataset.saveCurrentSnapshot(name)
  if (saved) {
    modalRef.value?.notify(
      tr(`บันทึกชุดข้อมูล '${saved.name}' ลงคลังเรียบร้อยแล้ว`, `Saved '${saved.name}' to your dataset library.`),
      { title: tr('บันทึกสำเร็จ', 'Saved'), tone: 'primary' },
    )
  }
}

async function handleLoadSnapshot(item) {
  const ok = await dataset.loadSavedSnapshot(item)
  if (ok) {
    feedback.value = {
      type: 'success',
      title: tr(`โหลดชุดข้อมูล '${item.name}' เรียบร้อยแล้ว`, `Loaded saved dataset '${item.name}'`),
      items: [],
    }
  }
}

onMounted(() => {
  dataset.hydrateForAccount()
  dataset.refreshBackendDatasets()
})
</script>

<template>
  <div class="workspace space-y-5">
    <WorkflowHeader
      :title="tr('1. นำเข้าข้อมูลชุดตารางสอน (9 ตาราง)', '1. Import Scheduling Dataset (9 Tables)')"
      :description="tr('ลากวางไฟล์ Excel (.xlsx) ที่มีครบ 9 ชีตไฟล์เดียว, ไฟล์ .zip รวม CSV หรือเลือกไฟล์ CSV แยกทั้ง 9 ไฟล์พร้อมกัน ระบบจะอ่านและจับคู่ตารางให้อัตโนมัติทันที', 'Drop a single 9-sheet .xlsx workbook, a .zip of CSVs, or up to 9 .csv files at once. Tables are classified automatically by column headers.')"
    >
      <RouterLink to="/guide" class="btn-ghost">
        <BookOpen class="size-4" />
        <span>{{ tr('คู่มือและเทมเพลต', 'Guide & Templates') }}</span>
      </RouterLink>
    </WorkflowHeader>

    <!-- Full-Width Instant Dropzone -->
    <section
      class="card cursor-pointer border-2 border-dashed p-6 text-center transition-colors sm:p-10"
      :class="
        isDragging
          ? 'border-primary-600 bg-emerald-50'
          : 'border-slate-300 bg-white hover:border-primary-600 hover:bg-slate-50'
      "
      role="button"
      tabindex="0"
      :aria-label="tr('เลือกหรือวางไฟล์ Excel และ CSV เพื่อนำเข้าทันที', 'Select or drop Excel and CSV files for instant import')"
      @click="fileInputRef?.click()"
      @keydown.enter.prevent="fileInputRef?.click()"
      @keydown.space.prevent="fileInputRef?.click()"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="onDrop"
    >
      <div class="mx-auto inline-flex size-14 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
        <Upload class="size-7" />
      </div>
      <h2 class="mt-3 text-lg font-bold">
        {{
          ingesting
            ? tr('กำลังอ่านไฟล์และจับคู่คอลัมน์อัตโนมัติ...', 'Reading files and matching schemas...')
            : tr('วางไฟล์ Excel (.xlsx) หรือ CSV ที่นี่ หรือคลิกเพื่อเลือกไฟล์', 'Drop Excel (.xlsx) or CSV files here, or click to browse')
        }}
      </h2>
      <p class="mx-auto mt-1 max-w-2xl text-xs text-slate-600 sm:text-sm">
        {{
          tr(
            'นำเข้าอัตโนมัติทันทีไม่ต้องกดยืนยันซ้ำ • รองรับไฟล์ Excel รวม 9 ชีต (ข้ามชีต README อัตโนมัติ) หรือเลือกหลายไฟล์ CSV พร้อมกัน',
            'Instant ingestion with zero extra confirm clicks • Supports 1 multi-sheet .xlsx workbook (README auto-skipped) or multiple .csv files.',
          )
        }}
      </p>
      <input
        ref="fileInputRef"
        type="file"
        multiple
        accept=".xlsx,.xls,.csv,.zip"
        class="hidden"
        @change="onFileChange"
      />
    </section>

    <!-- 4 Sample Presets Bar (matching Backend /api/datasets/samples: small, small_dirty, medium, large) -->
    <section class="card space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Sparkles class="size-4 text-primary-700" />
          <h2 class="text-sm font-bold text-primary-900">
            {{ tr('โหลดชุดข้อมูลตัวอย่างพร้อมทดสอบ (4 ขนาด • รองรับทดลอง Auto-Clean)', 'Built-In Sample Datasets (4 Presets • Includes Auto-Clean Demo)') }}
          </h2>
        </div>
        <span class="text-xs text-slate-500">
          {{ tr('แยกจากพื้นที่ทำงานว่าง ไม่แทรกข้อมูลเองโดยไม่กด', 'Explicit opt-in — never injects rows automatically') }}
        </span>
      </div>
      <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <button
          v-for="sample in SAMPLE_CATALOG"
          :key="sample.id"
          type="button"
          class="flex cursor-pointer flex-col items-start rounded-xl border p-3 text-left transition-colors"
          :class="
            sample.id === 'small_dirty'
              ? 'border-amber-300 bg-amber-50 hover:bg-amber-100'
              : 'border-slate-200 bg-slate-50 hover:border-emerald-300 hover:bg-emerald-50'
          "
          @click="handleLoadSample(sample.id)"
        >
          <span class="text-xs font-bold text-slate-800">{{ tr(sample.labelTh, sample.labelEn) }}</span>
          <span class="mt-1 text-[11px] text-slate-600">{{ tr(sample.descTh, sample.descEn) }}</span>
        </button>
      </div>
    </section>

    <!-- Visible Toolbar: Progress + JSON Backup/Restore + Clear -->
    <section class="card flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <span
          class="status-chip"
          :class="dataset.allTablesLoaded ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'"
        >
          <CheckCircle2 v-if="dataset.allTablesLoaded" class="size-3.5" />
          <AlertTriangle v-else class="size-3.5" />
          <span>
            {{
              dataset.allTablesLoaded
                ? tr('ครบทั้ง 9/9 ตารางแล้ว', 'All 9/9 tables ready')
                : tr(`นำเข้าแล้ว ${dataset.loadedCount}/9 ตาราง (ขาดอีก ${dataset.missingTables.length})`, `${dataset.loadedCount}/9 tables loaded (${dataset.missingTables.length} missing)`)
            }}
          </span>
        </span>
        <span v-if="dataset.summaryCounts.sections > 0" class="status-chip bg-slate-100 text-slate-700">
          {{ tr(`${dataset.summaryCounts.sections} ตอนเรียน • ${dataset.summaryCounts.totalWeeklyPeriods} คาบ/สัปดาห์`, `${dataset.summaryCounts.sections} sections • ${dataset.summaryCounts.totalWeeklyPeriods} periods/wk`) }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
          :disabled="!dataset.hasAnyData"
          @click="exportJsonBackup"
        >
          <Download class="size-4" />
          <span>{{ tr('ส่งออก JSON สำรอง', 'Export JSON Backup') }}</span>
        </button>
        <button
          type="button"
          class="btn-ghost min-h-10 px-3 py-1.5 text-xs"
          @click="backupInputRef?.click()"
        >
          <FileJson class="size-4" />
          <span>{{ tr('กู้คืนจาก JSON', 'Restore JSON') }}</span>
        </button>
        <input
          ref="backupInputRef"
          type="file"
          accept=".json,application/json"
          class="hidden"
          @change="handleRestoreJson"
        />
        <button
          v-if="dataset.hasAnyData"
          type="button"
          class="btn-ghost min-h-10 border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
          @click="handleClearAll"
        >
          <Trash2 class="size-4" />
          <span>{{ tr('ล้างทั้งหมด', 'Clear All') }}</span>
        </button>
      </div>
    </section>

    <!-- Feedback Banner -->
    <div
      v-if="feedback.title"
      :role="feedback.type === 'error' ? 'alert' : 'status'"
      aria-live="polite"
      class="rounded-2xl border p-4 text-sm"
      :class="
        feedback.type === 'error'
          ? 'border-red-200 bg-red-50 text-red-800'
          : feedback.type === 'warning'
            ? 'border-amber-200 bg-amber-50 text-amber-900'
            : 'border-emerald-200 bg-emerald-50 text-emerald-900'
      "
    >
      <p class="font-bold">{{ feedback.title }}</p>
      <ul v-if="feedback.items.length > 0" class="mt-1 list-disc space-y-0.5 pl-5 text-xs">
        <li v-for="(msg, i) in feedback.items" :key="i">{{ msg }}</li>
      </ul>
    </div>

    <!-- Storage Quota Warning -->
    <div
      v-if="!dataset.draftNotice.ok && dataset.draftNotice.message"
      role="status"
      aria-live="polite"
      class="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900"
    >
      {{ dataset.draftNotice.message }}
    </div>

    <!-- Unresolved Sheets Manual Mapping -->
    <section v-if="dataset.pendingSheets.length > 0" class="card space-y-3 border-amber-300 bg-amber-50">
      <div class="flex items-center gap-2">
        <AlertTriangle class="size-5 text-amber-700" />
        <div>
          <h2 class="text-sm font-bold text-amber-900">
            {{ tr('ชีต/ไฟล์ที่ยังไม่สามารถเดาประเภทตารางได้อัตโนมัติ', 'Unclassified Sheets / Files') }}
          </h2>
          <p class="text-xs text-amber-800">
            {{ tr('กรุณาเลือกประเภทตารางที่ตรงกันหรือกดข้าม', 'Select the matching target table or dismiss.') }}
          </p>
        </div>
      </div>

      <div class="space-y-2">
        <div
          v-for="item in dataset.pendingSheets"
          :key="item.id"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white p-3 text-xs"
        >
          <div class="min-w-0 flex-1">
            <p class="font-bold text-slate-800">
              {{ item.sourceName }} <span v-if="item.sheet" class="text-primary-700">[{{ item.sheet }}]</span>
            </p>
            <p class="mt-0.5 truncate text-slate-500">
              {{ tr(`${item.rows.length} แถว • คอลัมน์: ${item.headers.join(', ')}`, `${item.rows.length} rows • Headers: ${item.headers.join(', ')}`) }}
            </p>
          </div>
          <div class="flex items-center gap-2">
            <select
              v-model="item.assignedType"
              class="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              :aria-label="tr('เลือกประเภทตาราง', 'Select table type')"
            >
              <option value="">{{ tr('-- เลือกตาราง --', '-- Select Table --') }}</option>
              <option v-for="s in TABLE_SCHEMAS" :key="s.key" :value="s.key">{{ s.key }}</option>
            </select>
            <button
              type="button"
              class="btn min-h-9 px-3 py-1.5 text-xs"
              :disabled="!item.assignedType"
              @click="dataset.assignPendingSheet(item.id, item.assignedType)"
            >
              {{ tr('กำหนด', 'Assign') }}
            </button>
            <button
              type="button"
              class="btn-ghost min-h-9 px-2.5 py-1.5 text-xs"
              :aria-label="tr('ข้ามรายการนี้', 'Dismiss item')"
              @click="dataset.dismissPendingSheet(item.id)"
            >
              <X class="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- 9-Table Status Grid -->
    <section class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <article
        v-for="schema in TABLE_SCHEMAS"
        :key="schema.key"
        class="card flex flex-col justify-between gap-3"
        :class="dataset.tables[schema.key]?.loaded ? 'border-emerald-200' : ''"
      >
        <div>
          <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <CheckCircle2 v-if="dataset.tables[schema.key]?.loaded" class="size-5 shrink-0 text-primary-600" />
              <Circle v-else class="size-5 shrink-0 text-slate-300" />
              <div class="min-w-0">
                <h3 class="truncate text-sm font-bold">{{ tr(schema.labelTh, schema.labelEn) }}</h3>
                <p class="truncate text-[11px] text-slate-500">
                  <template v-if="dataset.tables[schema.key]?.loaded">
                    {{ dataset.tables[schema.key].sourceName }}
                    <span v-if="dataset.tables[schema.key].sheet"> ({{ dataset.tables[schema.key].sheet }})</span>
                  </template>
                  <template v-else>
                    {{ tr('ยังไม่ได้นำเข้าข้อมูล', 'Not imported yet') }}
                  </template>
                </p>
              </div>
            </div>
            <span
              class="status-chip shrink-0 tabular-nums text-[11px]"
              :class="dataset.tables[schema.key]?.loaded ? 'bg-emerald-50 text-primary-700' : 'bg-slate-100 text-slate-600'"
            >
              {{
                dataset.tables[schema.key]?.loaded
                  ? tr(`${dataset.tables[schema.key].rows.length} แถว`, `${dataset.tables[schema.key].rows.length} rows`)
                  : tr('ขาดไฟล์', 'Missing')
              }}
            </span>
          </div>
        </div>

        <div class="flex items-center gap-2 border-t border-slate-100 pt-2.5">
          <button
            v-if="dataset.tables[schema.key]?.loaded"
            type="button"
            class="btn-ghost min-h-9 flex-1 px-2.5 py-1.5 text-xs"
            @click="openTablePreview(schema.key)"
          >
            <Eye class="size-3.5" />
            <span>{{ tr('ดูข้อมูล', 'Inspect') }}</span>
          </button>
          <button
            type="button"
            class="btn-ghost min-h-9 flex-1 px-2.5 py-1.5 text-xs"
            @click="triggerReplaceTable(schema.key)"
          >
            <FileSpreadsheet class="size-3.5" />
            <span>{{ dataset.tables[schema.key]?.loaded ? tr('เปลี่ยนไฟล์', 'Replace') : tr('เลือกไฟล์', 'Select File') }}</span>
          </button>
          <button
            v-if="dataset.tables[schema.key]?.loaded"
            type="button"
            class="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
            :aria-label="tr(`นำตาราง ${schema.key} ออก`, `Remove ${schema.key}`)"
            @click="handleRemoveTable(schema.key)"
          >
            <Trash2 class="size-3.5" />
          </button>
        </div>
      </article>
    </section>

    <input
      ref="replaceInputRef"
      type="file"
      accept=".xlsx,.xls,.csv"
      class="hidden"
      @change="onReplaceFileChange"
    />

    <!-- Scalable Saved Datasets Library Bar -->
    <SavedLibraryBar
      :title="tr('คลังชุดข้อมูลที่บันทึกไว้', 'Saved Datasets Library')"
      :placeholder="tr('ตั้งชื่อชุดข้อมูล เช่น ชุดข้อมูลขนาดใหญ่ เทอม 1/2569', 'Dataset name, e.g. Large Term 1/2026')"
      :items="dataset.savedDatasets"
      :active-id="dataset.activeSavedId"
      :can-save="dataset.hasAnyData"
      @save="handleSaveSnapshot"
      @load="handleLoadSnapshot"
      @delete="dataset.deleteSavedSnapshot"
    />

    <!-- Action Bar -->
    <section class="action-bar">
      <div class="text-sm">
        <p class="font-bold text-slate-800">
          {{
            dataset.allTablesLoaded
              ? tr('นำเข้าครบทั้ง 9 ตารางแล้ว พร้อมเข้าสู่ขั้นตรวจสอบข้อมูล', 'All 9 tables imported — ready for validation')
              : tr(`กรุณานำเข้าให้ครบอีก ${dataset.missingTables.length} ตาราง: ${dataset.missingTables.map((t) => t.key).join(', ')}`, `Missing ${dataset.missingTables.length} table(s): ${dataset.missingTables.map((t) => t.key).join(', ')}`)
          }}
        </p>
      </div>
      <RouterLink
        to="/validate"
        class="btn"
        :class="{ 'pointer-events-none opacity-40': !dataset.hasAnyData }"
      >
        <span>{{ tr('ถัดไป: ตรวจสอบและแก้ข้อมูล', 'Next: Validate & Clean') }}</span>
        <ArrowRight class="size-4" />
      </RouterLink>
    </section>

    <!-- Inspect Table Dialog -->
    <dialog
      ref="previewDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-5xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @click="(e) => e.target === previewDialogRef && closeTablePreview()"
    >
      <div v-if="previewSchema && previewTable" class="flex flex-col">
        <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 class="text-base font-bold">
              {{ tr(previewSchema.labelTh, previewSchema.labelEn) }} ({{ previewTable.rows.length }} {{ tr('แถว', 'rows') }})
            </h3>
            <p class="text-xs text-slate-500">
              {{ previewTable.sourceName }}
              <span v-if="previewTable.sheet"> • {{ previewTable.sheet }}</span>
              — {{ tr('แสดง 30 แถวแรก', 'Showing first 30 rows') }}
            </p>
          </div>
          <button
            type="button"
            class="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            :aria-label="tr('ปิดหน้าต่างดูข้อมูล', 'Close table preview')"
            @click="closeTablePreview"
          >
            <X class="size-4" />
          </button>
        </div>

        <div class="max-h-[65vh] overflow-auto p-5">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50">
                <th class="px-2.5 py-2 font-bold text-slate-500">#</th>
                <th
                  v-for="col in previewTable.columns"
                  :key="col"
                  class="whitespace-nowrap px-3 py-2 font-bold text-slate-700"
                >
                  {{ col }}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="(row, idx) in previewTable.rows.slice(0, 30)" :key="idx">
                <td class="px-2.5 py-2 tabular-nums text-slate-400">{{ idx + 1 }}</td>
                <td
                  v-for="col in previewTable.columns"
                  :key="col"
                  class="whitespace-nowrap px-3 py-2 text-slate-700"
                >
                  {{ row[col] }}
                </td>
              </tr>
              <tr v-if="previewTable.rows.length === 0">
                <td :colspan="previewTable.columns.length + 1" class="py-8 text-center text-slate-500">
                  {{ tr('ตารางนี้ไม่มีแถวข้อมูล (0 แถว)', 'This table has 0 data rows.') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="flex justify-end border-t border-slate-200 px-5 py-3">
          <button type="button" class="btn-ghost min-h-9 px-4 py-1.5 text-xs" @click="closeTablePreview">
            {{ tr('ปิด', 'Close') }}
          </button>
        </div>
      </div>
    </dialog>

    <ActionModal ref="modalRef" />
  </div>
</template>
