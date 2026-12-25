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
  FileArchive,
  FileJson,
  FileSpreadsheet,
  FileText,
  Sparkles,
  Trash2,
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

// ตารางที่ยังขาดขึ้นก่อน
const sortedSchemas = computed(() =>
  [...TABLE_SCHEMAS].sort(
    (a, b) => Number(!!dataset.tables[a.key]?.loaded) - Number(!!dataset.tables[b.key]?.loaded),
  ),
)

// ปิดเมนูหลังกดเลือก
function closeMenu(e) {
  if (e.target.closest('button')) e.currentTarget.closest('details')?.removeAttribute('open')
}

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
  <div class="workspace mx-auto max-w-4xl space-y-5">
    <WorkflowHeader
      :title="tr('1. นำเข้าข้อมูลตารางสอน', '1. Import Scheduling Data')"
      :description="tr('รองรับ Excel ที่มี 9 ชีต, ZIP หรือ CSV หลายไฟล์ ระบบจับคู่ตารางให้อัตโนมัติ', 'Excel with 9 sheets, ZIP, or multiple CSVs. Tables are matched automatically.')"
    >
      <RouterLink to="/guide" class="btn-ghost">
        <BookOpen class="size-4" />
        <span>{{ tr('คู่มือและเทมเพลต', 'Guide & Templates') }}</span>
      </RouterLink>
      <details v-if="dataset.hasAnyData" class="relative">
        <summary class="btn-ghost cursor-pointer list-none">{{ tr('จัดการข้อมูล ▾', 'Manage data ▾') }}</summary>
        <div class="absolute right-0 z-20 mt-1 flex w-56 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg" @click="closeMenu">
          <button type="button" class="btn-ghost justify-start text-xs" @click="exportJsonBackup">
            <Download class="size-4" />{{ tr('ส่งออก JSON สำรอง', 'Export JSON backup') }}
          </button>
          <button type="button" class="btn-ghost justify-start text-xs" @click="backupInputRef?.click()">
            <FileJson class="size-4" />{{ tr('กู้คืนจาก JSON', 'Restore JSON') }}
          </button>
          <button type="button" class="btn-ghost danger-btn justify-start text-xs text-red-700" @click="handleClearAll">
            <Trash2 class="trash-icon size-4" />{{ tr('ล้างทั้งหมด', 'Clear all') }}
          </button>
        </div>
      </details>
    </WorkflowHeader>

    <!-- ความคืบหน้า -->
    <div v-if="dataset.hasAnyData">
      <div class="flex flex-wrap justify-between gap-2 text-sm">
        <p class="font-bold">{{ tr(`ได้แล้ว ${dataset.loadedCount} จาก ${TABLE_SCHEMAS.length} ตาราง`, `${dataset.loadedCount} of ${TABLE_SCHEMAS.length} tables`) }}</p>
        <p v-if="dataset.summaryCounts.sections > 0" class="text-slate-600">
          {{ tr(`${dataset.summaryCounts.sections} ตอนเรียน, ${dataset.summaryCounts.totalWeeklyPeriods} คาบ/สัปดาห์`, `${dataset.summaryCounts.sections} sections, ${dataset.summaryCounts.totalWeeklyPeriods} periods/week`) }}
        </p>
      </div>
      <div class="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin="0" :aria-valuemax="TABLE_SCHEMAS.length" :aria-valuenow="dataset.loadedCount" :aria-label="tr('ตารางที่นำเข้าแล้ว', 'Imported tables')">
        <div class="h-full bg-primary-700 transition-all duration-500" :style="{ width: `${(dataset.loadedCount / TABLE_SCHEMAS.length) * 100}%` }"></div>
      </div>
    </div>

    <div
      v-if="feedback.title"
      :role="feedback.type === 'error' ? 'alert' : 'status'"
      aria-live="polite"
      class="rounded-2xl border p-4 text-sm"
      :class="feedback.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : feedback.type === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'"
    >
      <p class="font-bold">{{ feedback.title }}</p>
      <ul v-if="feedback.items.length > 0" class="mt-1 list-disc space-y-0.5 pl-5 text-xs">
        <li v-for="(msg, i) in feedback.items" :key="i">{{ msg }}</li>
      </ul>
    </div>

    <div v-if="!dataset.draftNotice.ok && dataset.draftNotice.message" role="status" class="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900">
      {{ dataset.draftNotice.message }}
    </div>

    <!-- ไฟล์ที่ต้องระบุประเภทเอง -->
    <section v-if="dataset.pendingSheets.length > 0" class="space-y-2 rounded-2xl border-2 border-amber-600 bg-amber-50 p-4">
      <h2 class="flex items-center gap-2 text-sm font-bold text-amber-900">
        <AlertTriangle class="size-5" />
        {{ tr(`มี ${dataset.pendingSheets.length} ไฟล์ที่ระบบไม่รู้ว่าเป็นตารางไหน`, `${dataset.pendingSheets.length} file(s) need a table type`) }}
      </h2>
      <div v-for="item in dataset.pendingSheets" :key="item.id" class="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-white p-3 text-xs">
        <div class="min-w-48 flex-1">
          <p class="font-bold">{{ item.sourceName }} <span v-if="item.sheet">[{{ item.sheet }}]</span></p>
          <p class="break-all text-slate-600">{{ tr(`${item.rows.length} แถว, คอลัมน์: ${item.headers.join(', ')}`, `${item.rows.length} rows, headers: ${item.headers.join(', ')}`) }}</p>
        </div>
        <select v-model="item.assignedType" class="min-h-11 rounded-lg border border-slate-300 bg-white px-2.5" :aria-label="tr('เลือกประเภทตาราง', 'Select table type')">
          <option value="">{{ tr('เลือกตาราง', 'Select table') }}</option>
          <option v-for="s in TABLE_SCHEMAS" :key="s.key" :value="s.key">{{ tr(s.labelTh, s.labelEn) }}</option>
        </select>
        <button type="button" class="btn min-h-11 text-xs" :disabled="!item.assignedType" @click="dataset.assignPendingSheet(item.id, item.assignedType)">{{ tr('กำหนด', 'Assign') }}</button>
        <button type="button" class="btn-ghost min-h-11 text-xs" @click="dataset.dismissPendingSheet(item.id)">{{ tr('ข้าม', 'Skip') }}</button>
      </div>
    </section>

    <!-- จุดวางไฟล์ -->
    <section
      class="dropzone cursor-pointer rounded-2xl border-2 border-dashed border-primary-700 text-center transition"
      :class="[isDragging ? 'is-dragging bg-emerald-50' : 'bg-white', dataset.hasAnyData ? 'p-5' : 'px-5 py-16']"
      role="button"
      tabindex="0"
      @click="fileInputRef?.click()"
      @keydown.enter.prevent="fileInputRef?.click()"
      @keydown.space.prevent="fileInputRef?.click()"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="onDrop"
    >
      <div class="file-fan" aria-hidden="true">
        <div class="file-card file-left"><FileSpreadsheet class="size-6" /><span>XLSX</span></div>
        <div class="file-card file-mid"><FileText class="size-6" /><span>CSV</span></div>
        <div class="file-card file-right"><FileArchive class="size-6" /><span>ZIP</span></div>
        <CheckCircle2 v-if="dataset.allTablesLoaded" class="fan-check size-6" />
      </div>
      <h2 class="mt-2 text-lg font-bold" aria-live="polite">
        {{ ingesting ? tr('กำลังอ่านไฟล์...', 'Reading files...') : dataset.allTablesLoaded ? tr('ครบแล้ว วางไฟล์ใหม่เพื่ออัปเดตได้', 'All set. Drop new files to update.') : dataset.hasAnyData ? tr('วางไฟล์ที่เหลือตรงนี้', 'Drop the remaining files here') : tr('ลากไฟล์ทั้งหมดมาวางตรงนี้', 'Drop all your files here') }}
      </h2>
      <span class="btn mt-3 inline-flex">{{ tr('เลือกไฟล์', 'Choose files') }}</span>
    </section>

    <!-- ตอนยังไม่มีข้อมูล -->
    <template v-if="!dataset.hasAnyData">
      <div>
        <p class="mb-2 text-sm font-semibold">{{ tr(`ต้องมีครบ ${TABLE_SCHEMAS.length} ตาราง`, `${TABLE_SCHEMAS.length} tables required`) }}</p>
        <ul class="flex flex-wrap gap-2 text-sm">
          <li v-for="s in TABLE_SCHEMAS" :key="s.key" class="rounded-lg border border-slate-300 bg-white px-3 py-1">{{ tr(s.labelTh, s.labelEn) }}</li>
        </ul>
      </div>

      <div class="flex flex-wrap items-start gap-2">
        <details class="w-full">
          <summary class="btn-ghost inline-flex cursor-pointer list-none">
            <Sparkles class="size-4" />{{ tr('ลองด้วยข้อมูลตัวอย่าง ▾', 'Try sample data ▾') }}
          </summary>
          <div class="mt-2 grid gap-2 sm:grid-cols-2" @click="closeMenu">
            <button v-for="sample in SAMPLE_CATALOG" :key="sample.id" type="button" class="cursor-pointer rounded-xl border border-slate-200 bg-white p-3 text-left hover:bg-emerald-50" @click="handleLoadSample(sample.id)">
              <span class="block text-sm font-bold">{{ tr(sample.labelTh, sample.labelEn) }}</span>
              <span class="block text-xs text-slate-600">{{ tr(sample.descTh, sample.descEn) }}</span>
            </button>
          </div>
        </details>
        <button type="button" class="btn-ghost" @click="backupInputRef?.click()">
          <FileJson class="size-4" />{{ tr('กู้คืนจาก JSON', 'Restore JSON') }}
        </button>
      </div>
    </template>

    <!-- รายการตาราง: ที่ยังขาดอยู่บนสุด -->
    <TransitionGroup v-else tag="ul" name="row" class="relative divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
      <li
        v-for="schema in sortedSchemas"
        :key="schema.key"
        class="flex flex-wrap items-center gap-3 px-4 py-2.5 first:rounded-t-2xl last:rounded-b-2xl"
        :class="{ 'bg-amber-50': !dataset.tables[schema.key]?.loaded }"
      >
        <CheckCircle2 v-if="dataset.tables[schema.key]?.loaded" class="size-5 shrink-0 text-primary-700" />
        <Circle v-else class="size-5 shrink-0 text-amber-700" />
        <div class="min-w-40 flex-1">
          <p class="text-sm font-bold">{{ tr(schema.labelTh, schema.labelEn) }}</p>
          <p class="break-all text-xs text-slate-600">
            <template v-if="dataset.tables[schema.key]?.loaded">
              {{ dataset.tables[schema.key].sourceName }}<span v-if="dataset.tables[schema.key].sheet"> ({{ dataset.tables[schema.key].sheet }})</span>,
              {{ dataset.tables[schema.key].rows.length }} {{ tr('แถว', 'rows') }}
            </template>
            <template v-else>{{ tr('ยังไม่ได้นำเข้า', 'Not imported yet') }}</template>
          </p>
        </div>

        <template v-if="dataset.tables[schema.key]?.loaded">
          <button type="button" class="btn-ghost min-h-11 text-xs" @click="openTablePreview(schema.key)">
            <Eye class="size-4" />{{ tr('ดูข้อมูล', 'Inspect') }}
          </button>
          <details class="relative">
            <summary class="btn-ghost min-h-11 cursor-pointer list-none text-xs" :aria-label="tr(`ตัวเลือกของ ${schema.labelTh}`, `Options for ${schema.labelEn}`)">⋯</summary>
            <div class="absolute right-0 z-10 mt-1 flex w-40 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg" @click="closeMenu">
              <button type="button" class="btn-ghost justify-start text-xs" @click="triggerReplaceTable(schema.key)">
                <FileSpreadsheet class="size-4" />{{ tr('เปลี่ยนไฟล์', 'Replace') }}
              </button>
              <button type="button" class="btn-ghost danger-btn justify-start text-xs text-red-700" @click="handleRemoveTable(schema.key)">
                <Trash2 class="trash-icon size-4" />{{ tr('นำออก', 'Remove') }}
              </button>
            </div>
          </details>
        </template>
        <button v-else type="button" class="btn-ghost min-h-11 text-xs" @click="triggerReplaceTable(schema.key)">
          <FileSpreadsheet class="size-4" />{{ tr('เลือกไฟล์', 'Select file') }}
        </button>
      </li>
    </TransitionGroup>

    <input ref="fileInputRef" type="file" multiple accept=".xlsx,.xls,.csv,.zip" class="hidden" @change="onFileChange" />
    <input ref="replaceInputRef" type="file" accept=".xlsx,.xls,.csv" class="hidden" @change="onReplaceFileChange" />
    <input ref="backupInputRef" type="file" accept=".json,application/json" class="hidden" @change="handleRestoreJson" />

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

    <section v-if="dataset.hasAnyData" class="action-bar sticky bottom-3 z-10">
      <p class="text-sm font-bold">
        {{ dataset.allTablesLoaded ? tr('ครบแล้ว พร้อมตรวจสอบ', 'Ready for validation') : tr(`ขาดอีก ${dataset.missingTables.length} ตาราง`, `${dataset.missingTables.length} table(s) missing`) }}
      </p>
      <RouterLink to="/validate" class="btn">
        <span>{{ tr('ตรวจสอบข้อมูล', 'Validate data') }}</span>
        <ArrowRight class="size-4" />
      </RouterLink>
    </section>

    <dialog
      ref="previewDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-5xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @click="(e) => e.target === previewDialogRef && closeTablePreview()"
    >
      <div v-if="previewSchema && previewTable" class="flex flex-col">
        <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 class="text-base font-bold">{{ tr(previewSchema.labelTh, previewSchema.labelEn) }} ({{ previewTable.rows.length }} {{ tr('แถว', 'rows') }})</h3>
            <p class="text-xs text-slate-500">
              {{ previewTable.sourceName }}<span v-if="previewTable.sheet"> ({{ previewTable.sheet }})</span>,
              {{ tr('แสดง 30 แถวแรก', 'Showing first 30 rows') }}
            </p>
          </div>
          <button type="button" class="cursor-pointer rounded-lg p-3 text-slate-500 hover:bg-slate-100" :aria-label="tr('ปิดหน้าต่างดูข้อมูล', 'Close table preview')" @click="closeTablePreview">
            <X class="size-4" />
          </button>
        </div>
        <div class="max-h-[65vh] overflow-auto p-5">
          <table class="font-table w-full border-collapse text-left text-xs">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50">
                <th class="px-2.5 py-2 font-bold text-slate-500">#</th>
                <th v-for="col in previewTable.columns" :key="col" class="whitespace-nowrap px-3 py-2 font-bold text-slate-700">{{ col }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="(row, idx) in previewTable.rows.slice(0, 30)" :key="idx">
                <td class="px-2.5 py-2 tabular-nums text-slate-400">{{ idx + 1 }}</td>
                <td v-for="col in previewTable.columns" :key="col" class="whitespace-nowrap px-3 py-2 text-slate-700">{{ row[col] }}</td>
              </tr>
              <tr v-if="previewTable.rows.length === 0">
                <td :colspan="previewTable.columns.length + 1" class="py-8 text-center text-slate-500">{{ tr('ตารางนี้ไม่มีแถวข้อมูล', 'This table has no data rows.') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </dialog>

    <ActionModal ref="modalRef" />
  </div>
</template>

<style scoped>
.dropzone:hover { transform: translateY(-2px); box-shadow: 0 8px 20px rgb(4 120 87 / 0.12); }
.dropzone.is-dragging { transform: scale(1.02); }
.file-fan { position: relative; width: 9rem; height: 4.5rem; margin: 0 auto; }
.file-card {
  position: absolute; left: 50%; top: 0.25rem; width: 3rem; height: 3.75rem; margin-left: -1.5rem;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  border: 1px solid #a7f3d0; border-radius: 0.5rem; background: #ecfdf5; color: #047857;
  font-size: 10px; font-weight: 700; box-shadow: 0 2px 6px rgb(6 78 59 / 0.12);
  transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.file-left { transform: translateX(-1.5rem) rotate(-10deg); }
.file-mid { z-index: 1; background: #fff; }
.file-right { transform: translateX(1.5rem) rotate(10deg); }
.dropzone:hover .file-left, .dropzone.is-dragging .file-left { transform: translateX(-2.75rem) rotate(-18deg); }
.dropzone:hover .file-mid, .dropzone.is-dragging .file-mid { transform: translateY(-0.4rem); }
.dropzone:hover .file-right, .dropzone.is-dragging .file-right { transform: translateX(2.75rem) rotate(18deg); }
.fan-check { position: absolute; z-index: 2; right: 2.25rem; bottom: 0; border-radius: 9999px; background: #fff; color: #047857; animation: pop 0.3s ease-out; }

.danger-btn { transition: background-color 0.2s, color 0.2s, transform 0.1s; }
.danger-btn:hover,
.danger-btn:focus-visible { background-color: #dc2626; color: #fff; }
.danger-btn:active { transform: scale(0.95); }
.danger-btn:hover .trash-icon,
.danger-btn:focus-visible .trash-icon { animation: shake 0.4s ease-in-out 2; }

details[open] > div { animation: pop 0.15s ease-out; }

.row-move,
.row-enter-active { transition: transform 0.4s ease, opacity 0.4s ease; }
.row-enter-from { opacity: 0; transform: translateX(-12px); }

@keyframes shake { 25% { transform: rotate(-15deg); } 75% { transform: rotate(15deg); } }
@keyframes pop { from { opacity: 0; transform: translateY(-4px) scale(0.96); } }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
  .dropzone:hover, .dropzone.is-dragging { transform: none; }
}
</style>
