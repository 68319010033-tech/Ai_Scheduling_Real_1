<script setup>
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowLeft, Download, Loader2, Printer } from 'lucide-vue-next'
import { buildSchedulingContext } from '../lib/diagnostics'
import { loadExportBranding } from '../lib/exportBranding'
import { exportTimetablePdfDirect, renderFormalSheetHtml } from '../lib/exportPdf'
import { tr } from '../lib/preferences'
import { enrichScheduleEntries, filterEntriesForEntity } from '../lib/timetableEdit'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const dataset = useDatasetStore()
const schedule = useScheduleStore()

const scopeMode = ref('group')
const entityIds = ref([])
const orientation = ref('landscape') // 'landscape' (1/page) | 'portrait' (2/page)
const institutionName = ref('')
const logoDataUrl = ref('')
const termLabel = ref('')
const dateRangeNote = ref('')
const advisorName = ref('')
const homeroomNote = ref('โฮมรูม')
const downloading = ref(false)
const progressText = ref('')

const ctx = computed(() => buildSchedulingContext(dataset.tables))
const enriched = computed(() =>
  schedule.hasValidResult ? enrichScheduleEntries(dataset.tables, schedule.activeSchedule.entries) : [],
)

const pages = computed(() => {
  const perPage = orientation.value === 'portrait' ? 2 : 1
  const out = []
  for (let i = 0; i < entityIds.value.length; i += perPage) {
    out.push(entityIds.value.slice(i, i + perPage))
  }
  return out
})

function buildSheetHtml(entityId) {
  const entityEntries = filterEntriesForEntity(dataset.tables, enriched.value, scopeMode.value, entityId)
  return renderFormalSheetHtml({
    ctx: ctx.value,
    entityEntries,
    scopeMode: scopeMode.value,
    entityId,
    institutionName: institutionName.value,
    logoDataUrl: logoDataUrl.value,
    termLabel: termLabel.value,
    dateRangeNote: dateRangeNote.value,
    advisorName: advisorName.value,
    homeroomNote: homeroomNote.value,
    compact: orientation.value === 'portrait',
  })
}

async function handleDownloadPdf() {
  if (!schedule.hasValidResult || entityIds.value.length === 0 || downloading.value) return
  downloading.value = true
  try {
    await exportTimetablePdfDirect({
      tables: dataset.tables,
      entries: schedule.activeSchedule.entries,
      scopeMode: scopeMode.value,
      entityIds: entityIds.value,
      orientation: orientation.value,
      institutionName: institutionName.value,
      logoDataUrl: logoDataUrl.value,
      termLabel: termLabel.value,
      dateRangeNote: dateRangeNote.value,
      advisorName: advisorName.value,
      homeroomNote: homeroomNote.value,
      filename: `timetable-${scopeMode.value}.pdf`,
      onProgress: ({ current, total }) => {
        progressText.value = tr(`กำลังสร้าง PDF หน้า ${current}/${total}...`, `Building PDF page ${current}/${total}...`)
      },
    })
  } finally {
    downloading.value = false
    progressText.value = ''
  }
}

function handleBrowserPrint() {
  window.print()
}

onMounted(() => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()

  let saved = null
  try {
    const raw = sessionStorage.getItem('vais-print-config')
    saved = raw ? JSON.parse(raw) : null
  } catch {
    saved = null
  }

  const storedBrand = loadExportBranding(dataset.workspaceLabel)
  if (saved?.entityIds?.length) {
    scopeMode.value = saved.scopeMode || 'group'
    entityIds.value = saved.entityIds
    orientation.value = saved.orientation === 'portrait' ? 'portrait' : 'landscape'
    institutionName.value = saved.institutionName ?? storedBrand.institutionName
    logoDataUrl.value = saved.logoDataUrl ?? storedBrand.logoDataUrl
    termLabel.value = saved.termLabel ?? storedBrand.termLabel ?? dataset.workspaceLabel
    dateRangeNote.value = saved.dateRangeNote ?? storedBrand.dateRangeNote
    advisorName.value = saved.advisorName ?? storedBrand.advisorName
    homeroomNote.value = saved.homeroomNote ?? storedBrand.homeroomNote
  } else {
    scopeMode.value = 'group'
    entityIds.value = ctx.value.groups.map((g) => g.group_id)
    institutionName.value = storedBrand.institutionName
    logoDataUrl.value = storedBrand.logoDataUrl
    termLabel.value = storedBrand.termLabel || dataset.workspaceLabel
    dateRangeNote.value = storedBrand.dateRangeNote
    advisorName.value = storedBrand.advisorName
    homeroomNote.value = storedBrand.homeroomNote
  }
})
</script>

<template>
  <div class="min-h-dvh bg-slate-100 pb-12 print:bg-white print:pb-0">
    <!-- Top Non-Print Toolbar -->
    <header class="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3 shadow-xs print:hidden">
      <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <RouterLink to="/export" class="btn-ghost min-h-9 px-3 py-1.5 text-xs">
            <ArrowLeft class="size-4" />
            <span>{{ tr('กลับหน้าส่งออก', 'Back to Export') }}</span>
          </RouterLink>
          <div class="text-xs">
            <p class="font-bold text-primary-900">
              {{ tr(`พรีวิวหน้ากระดาษพิมพ์ (${entityIds.length} ตาราง • ${pages.length} หน้า)`, `Print Boundary Preview (${entityIds.length} tables • ${pages.length} pages)`) }}
            </p>
            <p v-if="progressText" class="text-primary-700">{{ progressText }}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              class="cursor-pointer rounded-lg px-2.5 py-1"
              :class="orientation === 'landscape' ? 'bg-primary-700 text-white' : 'text-slate-600'"
              @click="orientation = 'landscape'"
            >
              {{ tr('A4 แนวนอน (1/หน้า)', 'A4 Landscape (1/pg)') }}
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-lg px-2.5 py-1"
              :class="orientation === 'portrait' ? 'bg-primary-700 text-white' : 'text-slate-600'"
              @click="orientation = 'portrait'"
            >
              {{ tr('A4 แนวตั้ง (2/หน้า)', 'A4 Portrait (2/pg)') }}
            </button>
          </div>

          <button type="button" class="btn-ghost min-h-9 px-3.5 py-1.5 text-xs" @click="handleBrowserPrint">
            <Printer class="size-4" />
            <span>{{ tr('สั่งพิมพ์', 'Print') }}</span>
          </button>
          <button
            type="button"
            class="btn min-h-9 px-3.5 py-1.5 text-xs"
            :disabled="downloading || entityIds.length === 0"
            @click="handleDownloadPdf"
          >
            <Loader2 v-if="downloading" class="size-4 animate-spin" />
            <Download v-else class="size-4" />
            <span>{{ tr('ดาวน์โหลด PDF', 'Download PDF') }}</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Crisp White Formal A4 Pages (isolated from Dark Mode) -->
    <main class="mx-auto flex flex-col items-center gap-6 px-4 pt-6 print:gap-0 print:p-0">
      <p v-if="!schedule.hasValidResult || pages.length === 0" class="card my-12 text-sm text-slate-600">
        {{ tr('ไม่พบตารางสำหรับพิมพ์ กรุณากลับไปหน้าส่งออกเอกสาร', 'No timetables selected for print.') }}
      </p>

      <section
        v-for="(chunk, pIdx) in pages"
        :key="pIdx"
        class="paper-surface formal-sheet print-page-sheet shadow-md print:shadow-none"
        :class="orientation === 'portrait' ? 'sheet-portrait' : 'sheet-landscape'"
      >
        <div
          v-for="entityId in chunk"
          :key="entityId"
          class="w-full"
          v-html="buildSheetHtml(entityId)"
        />
        <div class="mt-auto pt-2 text-right text-[10px] text-slate-500 print:hidden">
          {{ tr(`หน้า ${pIdx + 1} / ${pages.length}`, `Page ${pIdx + 1} / ${pages.length}`) }}
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.print-page-sheet {
  display: flex;
  flex-direction: column;
  gap: 20px;
  box-sizing: border-box;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #111111;
}

.sheet-landscape {
  width: min(100%, 1123px);
  min-height: 794px;
  padding: 26px 32px;
}

.sheet-portrait {
  width: min(100%, 794px);
  min-height: 1123px;
  padding: 24px 26px;
}

@media print {
  .print-page-sheet {
    border: none;
    width: 100%;
    min-height: auto;
    padding: 0;
    page-break-after: always;
    break-after: page;
  }

  .print-page-sheet:last-child {
    page-break-after: auto;
    break-after: auto;
  }
}
</style>
