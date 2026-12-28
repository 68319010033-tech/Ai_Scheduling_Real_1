<script setup>
import { computed, onMounted, ref } from 'vue'
import ActionModal from '../components/ActionModal.vue'
import DashboardMetrics from '../components/dashboard/DashboardMetrics.vue'
import DashboardStatusBanner from '../components/dashboard/DashboardStatusBanner.vue'
import RecentDatasets from '../components/dashboard/RecentDatasets.vue'
import RoomUtilizationChart from '../components/dashboard/RoomUtilizationChart.vue'
import SemesterSettings from '../components/dashboard/SemesterSettings.vue'
import { checkBackendHealth } from '../lib/api'
import { triggerDownloadBlob } from '../lib/csv'
import {
  computeDashboardCards,
  computeDashboardStatus,
  sortSavedDatasetsRecent,
} from '../lib/dashboardMetrics'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMAS } from '../lib/schema'
import { formatBackupError } from '../lib/uploadErrors'
import { validateDatasetTables } from '../lib/validate'
import { useAuth } from '../stores/auth'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const auth = useAuth()
const dataset = useDatasetStore()
const schedule = useScheduleStore()

const recentDatasetsRef = ref(null)
const modalRef = ref(null)

const loadingDatasets = ref(false)
const loadingSample = ref(false)
const switchingDatasetId = ref('')

const healthStatus = ref('checking') // 'checking' | 'ready' | 'attention' | 'unavailable'
const healthLatency = ref(null)
const healthAdapter = ref('')

const pageNotice = ref({ type: '', th: '', en: '' })
const backupNotice = ref({ type: '', th: '', en: '' })

let pageNoticeTimer = null

function showPageNotice(type, th, en) {
  if (pageNoticeTimer) clearTimeout(pageNoticeTimer)
  pageNotice.value = { type, th, en }
  pageNoticeTimer = setTimeout(() => {
    pageNotice.value = { type: '', th: '', en: '' }
  }, 4500)
}

const sortedSavedDatasets = computed(() => sortSavedDatasetsRecent(dataset.savedDatasets))

const dashboardCards = computed(() =>
  computeDashboardCards({
    dataset,
    schedule,
    totalRequiredTables: TABLE_SCHEMAS.length,
  }),
)

const bannerStatus = computed(() =>
  computeDashboardStatus({
    dataset,
    schedule,
    cards: dashboardCards.value,
    totalRequiredTables: TABLE_SCHEMAS.length,
  }),
)

const hasUnsavedWorkspaceChanges = computed(() => {
  if (!dataset.hasAnyData) return false
  if (dataset.syncStatus === 'unsaved' || dataset.syncStatus === 'error') return true
  if (dataset.undoStack.length > 0 && dataset.syncStatus !== 'saved_cloud' && dataset.syncStatus !== 'saved_local') {
    return true
  }
  if (!dataset.activeSavedId && !dataset.backendDatasetId) return true
  return false
})

const showConnectionWarning = computed(() => auth.authStatus === 'authenticated')

async function refreshHealth() {
  healthStatus.value = 'checking'
  const res = await checkBackendHealth()
  healthStatus.value = res.status
  healthLatency.value = res.latencyMs
  healthAdapter.value = res.dbAdapter || ''
}

function focusSavedDatasetsSection() {
  recentDatasetsRef.value?.focusSection()
}

function runValidationIfReady() {
  if (!dataset.hasAnyData || !dataset.allTablesLoaded) return
  const result = validateDatasetTables(dataset.tables)
  dataset.setValidationResult(result)
}

async function handleLoadSample(sampleId) {
  if (loadingSample.value) return
  loadingSample.value = true
  try {
    await dataset.loadSampleById(sampleId)
    schedule.clearActiveSchedule()
    runValidationIfReady()
    showPageNotice(
      'success',
      `โหลดชุดข้อมูลตัวอย่าง "${dataset.datasetName}" เรียบร้อยแล้ว`,
      `Loaded sample dataset "${dataset.datasetName}".`,
    )
  } catch {
    showPageNotice(
      'error',
      'ไม่สามารถโหลดชุดข้อมูลตัวอย่างได้ กรุณาลองอีกครั้ง',
      'Could not load sample dataset. Please try again.',
    )
  } finally {
    loadingSample.value = false
  }
}

async function handleOpenSavedDataset(item) {
  if (!item || switchingDatasetId.value) return

  if (hasUnsavedWorkspaceChanges.value) {
    const confirmed = await modalRef.value?.ask(
      tr(
        `ชุดข้อมูลปัจจุบันยังไม่ได้บันทึก การเปิด "${item.name}" จะแทนที่ข้อมูลที่กำลังทำงานอยู่ ต้องการดำเนินการต่อหรือไม่?`,
        `Your current workspace has unsaved changes. Opening "${item.name}" will replace the active tables. Continue?`,
      ),
      tr('เปิดชุดข้อมูลนี้', 'Open dataset'),
      {
        title: tr('ยืนยันการสลับชุดข้อมูล', 'Confirm Dataset Switch'),
        tone: 'primary',
      },
    )
    if (!confirmed) return
  }

  switchingDatasetId.value = item.id
  try {
    const ok = await dataset.loadSavedSnapshot(item)
    if (!ok) {
      showPageNotice(
        'error',
        `ไม่สามารถเปิดชุดข้อมูล "${item.name}" ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่`,
        `Could not open "${item.name}". Check your connection and try again.`,
      )
      return
    }
    // Keep saved input datasets and generated schedules strictly separate (AGENTS.md Rule 9)
    schedule.clearActiveSchedule()
    runValidationIfReady()
    showPageNotice(
      'success',
      `เปิดชุดข้อมูล "${item.name}" เรียบร้อยแล้ว`,
      `Switched to "${item.name}".`,
    )
  } finally {
    switchingDatasetId.value = ''
  }
}

function handleSaveTerm(newLabel) {
  dataset.setWorkspaceLabel(newLabel)
}

function handleExportBackup() {
  if (!dataset.hasAnyData) return
  const payload = dataset.buildInputBackupPayload()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  const stamp = new Date().toISOString().slice(0, 10)
  triggerDownloadBlob(blob, `vocational-input-backup-${stamp}.json`)
  backupNotice.value = {
    type: 'success',
    th: 'ส่งออกไฟล์สำรองข้อมูล (JSON) เรียบร้อยแล้ว',
    en: 'Input JSON backup exported.',
  }
}

async function handleRestoreBackup(file) {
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
    schedule.clearActiveSchedule()
    runValidationIfReady()
    backupNotice.value = {
      type: 'success',
      th: `กู้คืนข้อมูลสำเร็จ ${res.restoredTables} ตาราง`,
      en: `Restored ${res.restoredTables} table(s) successfully.`,
    }
  } catch (err) {
    const msg = formatBackupError(err)
    backupNotice.value = {
      type: 'error',
      th: msg,
      en: msg,
    }
  }
}

onMounted(async () => {
  dataset.hydrateForAccount()
  schedule.hydrateForAccount()
  refreshHealth()
  loadingDatasets.value = true
  try {
    await dataset.refreshBackendDatasets()
  } finally {
    loadingDatasets.value = false
  }
})
</script>

<template>
  <div class="workspace mx-auto max-w-6xl space-y-5 sm:space-y-6">
    <!-- 1. Page Header (Semester already displayed in top navigation bar; no duplicate clutter) -->
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-[24px] font-bold tracking-tight text-[#102F2C] sm:text-[28px]">
        {{ tr('ภาพรวมการจัดตาราง', 'Scheduling Overview') }}
      </h1>

      <p
        v-if="pageNotice.th || pageNotice.en"
        :role="pageNotice.type === 'error' ? 'alert' : 'status'"
        aria-live="polite"
        class="rounded-xl border px-3.5 py-1.5 text-xs font-semibold"
        :class="
          pageNotice.type === 'error'
            ? 'border-red-200 bg-red-50 text-red-800'
            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        "
      >
        {{ tr(pageNotice.th, pageNotice.en) }}
      </p>
    </header>

    <!-- 2. Dynamic Scheduling Status Banner (States A through H) -->
    <DashboardStatusBanner
      :status="bannerStatus"
      :loading-sample="loadingSample"
      @focus-datasets="focusSavedDatasetsSection"
      @load-sample="handleLoadSample"
    />

    <!-- 3. Four Required Statistics Cards -->
    <DashboardMetrics :cards="dashboardCards" :loading="false" />

    <!-- 4. Two-Column Lower Section: Room Utilization Chart (Left) | Saved Datasets (Right) -->
    <div class="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div class="min-w-0 lg:col-span-7">
        <RoomUtilizationChart
          :utilization="dashboardCards.roomUtilization"
          :cards="dashboardCards"
          :loading="false"
        />
      </div>
      <div class="min-w-0 lg:col-span-5">
        <RecentDatasets
          ref="recentDatasetsRef"
          :datasets="sortedSavedDatasets"
          :active-saved-id="dataset.activeSavedId"
          :active-backend-id="dataset.backendDatasetId"
          :highlight="bannerStatus.highlightSavedDatasets"
          :loading="loadingDatasets && sortedSavedDatasets.length === 0"
          :switching-id="switchingDatasetId"
          @open-dataset="handleOpenSavedDataset"
        />
      </div>
    </div>

    <!-- 5. Compact Semester Editor & Collapsible Backup / System Information -->
    <SemesterSettings
      :workspace-label="dataset.workspaceLabel"
      :has-any-data="dataset.hasAnyData"
      :health-status="healthStatus"
      :health-latency="healthLatency"
      :health-adapter="healthAdapter"
      :backup-notice="backupNotice"
      :show-connection-warning="showConnectionWarning"
      @save-term="handleSaveTerm"
      @export-backup="handleExportBackup"
      @restore-backup="handleRestoreBackup"
      @recheck-health="refreshHealth"
    />

    <ActionModal ref="modalRef" />
  </div>
</template>

<style>
:root[data-theme="dark"] .workspace > header h1 {
  color: #ecfdf5;
}
</style>
