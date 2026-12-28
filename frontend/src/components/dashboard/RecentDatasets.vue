<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  CheckCircle2,
  ChevronRight,
  Cloud,
  Database,
  FolderOpen,
  HardDrive,
  Loader2,
  Search,
  Upload,
  X,
} from 'lucide-vue-next'
import { tr } from '../../lib/preferences'

const props = defineProps({
  datasets: {
    type: Array,
    default: () => [],
  },
  activeSavedId: {
    type: String,
    default: '',
  },
  activeBackendId: {
    type: String,
    default: '',
  },
  highlight: {
    type: Boolean,
    default: false,
  },
  loading: {
    type: Boolean,
    default: false,
  },
  switchingId: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['open-dataset'])

const sectionRef = ref(null)
const dialogRef = ref(null)
const searchQuery = ref('')

const recentThree = computed(() => props.datasets.slice(0, 3))

const filteredAll = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return props.datasets
  return props.datasets.filter((item) => {
    const hay = `${item.name} ${item.semester} v${item.version}`.toLowerCase()
    return hay.includes(q)
  })
})

function isActive(item) {
  if (!item) return false
  if (props.activeSavedId && item.id === props.activeSavedId) return true
  if (props.activeBackendId && item.backendId && item.backendId === props.activeBackendId) return true
  return false
}

function formatDatasetMeta(item) {
  const parts = [`v${item.version}`]
  if (typeof item.sectionCount === 'number' && item.sectionCount > 0) {
    parts.push(tr(`${item.sectionCount.toLocaleString()} ตอนเรียน`, `${item.sectionCount.toLocaleString()} sections`))
  } else if (typeof item.loadedTablesCount === 'number' && item.loadedTablesCount > 0) {
    parts.push(tr(`${item.loadedTablesCount} ตาราง`, `${item.loadedTablesCount} tables`))
  }
  if (item.savedAt) {
    parts.push(item.savedAt)
  }
  return parts.join(' · ')
}

function openAllModal() {
  searchQuery.value = ''
  dialogRef.value?.showModal()
}

function closeAllModal() {
  dialogRef.value?.close()
}

function handleSelect(item) {
  if (isActive(item) || props.switchingId) return
  if (dialogRef.value?.open) {
    dialogRef.value.close()
  }
  emit('open-dataset', item.raw)
}

function focusSection() {
  const el = sectionRef.value
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const firstBtn = el.querySelector('button[data-dataset-action]')
  if (firstBtn) {
    firstBtn.focus({ preventScroll: true })
  }
}

defineExpose({ focusSection })
</script>

<template>
  <section
    ref="sectionRef"
    class="dash-panel flex h-full flex-col justify-between rounded-2xl border bg-white p-5 transition-shadow sm:p-6"
    :class="highlight ? 'dash-datasets-highlighted border-primary-600' : 'border-[#DEE8E5]'"
    :aria-label="tr('ชุดข้อมูลที่บันทึกไว้', 'Saved Datasets')"
  >
    <div>
      <!-- Header -->
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <FolderOpen class="size-4.5 text-primary-700" aria-hidden="true" />
          <h3 class="text-base font-bold text-[#102F2C]">
            {{ tr('ชุดข้อมูลที่บันทึกไว้', 'Saved Datasets') }}
          </h3>
          <span
            v-if="datasets.length > 0"
            class="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold tabular-nums text-primary-700"
          >
            {{ datasets.length }}
          </span>
        </div>

        <button
          v-if="datasets.length > 0"
          type="button"
          class="cursor-pointer rounded-lg px-2 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-emerald-50"
          @click="openAllModal"
        >
          {{ tr('ดูทั้งหมด', 'View all') }}
        </button>
      </div>

      <!-- Loading Skeleton -->
      <div v-if="loading" class="mt-4 space-y-2.5" aria-busy="true">
        <div v-for="i in 3" :key="i" class="flex items-center gap-3 rounded-xl border border-[#DEE8E5] p-3">
          <div class="size-9 animate-pulse rounded-lg bg-slate-100" />
          <div class="flex-1 space-y-1.5">
            <div class="h-4 w-36 animate-pulse rounded bg-slate-100" />
            <div class="h-3 w-28 animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      </div>

      <!-- Dataset List (Top 3 most recent) -->
      <ul v-else-if="recentThree.length > 0" class="mt-4 space-y-2.5">
        <li v-for="item in recentThree" :key="item.id">
          <div
            class="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors"
            :class="
              isActive(item)
                ? 'dash-dataset-active border-emerald-300'
                : 'dash-dataset-row border-[#DEE8E5] bg-white hover:border-primary-600'
            "
          >
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <span
                class="inline-flex size-9 shrink-0 items-center justify-center rounded-lg"
                :class="isActive(item) ? 'bg-white text-primary-700 shadow-2xs' : 'bg-slate-100 text-slate-600'"
              >
                <Database class="size-4" aria-hidden="true" />
              </span>

              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <p class="truncate text-sm font-bold text-[#102F2C]" :title="item.name">
                    {{ item.name }}
                  </p>
                  <Cloud
                    v-if="item.isCloud"
                    class="size-3.5 shrink-0 text-primary-700"
                    :aria-label="tr('บันทึกบนคลาวด์', 'Cloud saved')"
                  />
                  <HardDrive
                    v-else
                    class="size-3.5 shrink-0 text-slate-400"
                    :aria-label="tr('บันทึกในเครื่อง', 'Saved locally')"
                  />
                </div>
                <p class="truncate text-xs text-[#526865]">
                  {{ formatDatasetMeta(item) }}
                </p>
              </div>
            </div>

            <!-- Active Indicator vs Open Action -->
            <span
              v-if="isActive(item)"
              class="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-primary-700 shadow-2xs"
            >
              <CheckCircle2 class="size-3.5" aria-hidden="true" />
              <span>{{ tr('กำลังใช้', 'Active') }}</span>
            </span>

            <button
              v-else
              type="button"
              data-dataset-action="open"
              class="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-primary-600 hover:bg-emerald-50 hover:text-primary-800 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="Boolean(switchingId)"
              :aria-label="tr(`เปิดชุดข้อมูล ${item.name}`, `Open dataset ${item.name}`)"
              @click="handleSelect(item)"
            >
              <Loader2 v-if="switchingId === item.id" class="size-3.5 animate-spin" aria-hidden="true" />
              <template v-else>
                <span>{{ tr('เปิด', 'Open') }}</span>
                <ChevronRight class="size-3.5" aria-hidden="true" />
              </template>
            </button>
          </div>
        </li>
      </ul>

      <!-- Honest Empty State -->
      <div
        v-else
        class="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#DEE8E5] bg-slate-50 px-4 py-8 text-center"
      >
        <span class="inline-flex size-10 items-center justify-center rounded-xl bg-white text-slate-500 shadow-2xs">
          <Database class="size-5" aria-hidden="true" />
        </span>
        <p class="mt-3 text-sm font-bold text-[#102F2C]">
          {{ tr('ยังไม่มีชุดข้อมูลที่บันทึกไว้', 'No saved datasets yet') }}
        </p>
        <p class="mt-1 max-w-xs text-xs text-[#526865]">
          {{
            tr(
              'เมื่อนำเข้าและบันทึกชุดข้อมูลแล้ว จะสามารถกลับมาเปิดใช้งานต่อได้ทันทีโดยไม่ต้องอัปโหลดใหม่',
              'Once you import and save a dataset, you can reopen it anytime without re-uploading files.',
            )
          }}
        </p>
        <RouterLink to="/upload" class="btn-ghost mt-4 min-h-9 px-3.5 py-1.5 text-xs">
          <Upload class="size-3.5" aria-hidden="true" />
          <span>{{ tr('นำเข้าข้อมูล', 'Import data') }}</span>
        </RouterLink>
      </div>
    </div>

    <!-- Subtle separation footer note -->
    <p v-if="datasets.length > 0" class="mt-4 border-t border-[#DEE8E5] pt-3 text-xs text-[#526865]">
      {{
        tr(
          'การสลับชุดข้อมูลจะโหลดเฉพาะตารางข้อมูลนำเข้า (แยกจากตารางสอนที่จัดเสร็จแล้ว)',
          'Switching loads the saved input tables separately from generated timetables.',
        )
      }}
    </p>

    <!-- View All Saved Datasets Modal (<dialog>) -->
    <dialog
      ref="dialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl"
      @click.self="closeAllModal"
    >
      <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div>
          <h3 class="text-base font-bold text-[#102F2C]">
            {{ tr('ชุดข้อมูลที่บันทึกไว้ทั้งหมด', 'All Saved Datasets') }}
          </h3>
          <p class="text-xs text-[#526865]">
            {{ tr(`ทั้งหมด ${datasets.length} รายการ`, `${datasets.length} dataset(s) available`) }}
          </p>
        </div>
        <button
          type="button"
          class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          :aria-label="tr('ปิดหน้าต่าง', 'Close dialog')"
          @click="closeAllModal"
        >
          <X class="size-4.5" aria-hidden="true" />
        </button>
      </div>

      <div class="space-y-3 p-5">
        <!-- type="text" with custom clear X button (AGENTS.md Rule 5) -->
        <div class="relative">
          <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            v-model="searchQuery"
            type="text"
            :placeholder="tr('ค้นหาชื่อชุดข้อมูลหรือภาคเรียน...', 'Search by dataset name or semester...')"
            :aria-label="tr('ค้นหาชุดข้อมูล', 'Search saved datasets')"
            class="min-h-10 w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-9 text-sm text-slate-900"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            :aria-label="tr('ล้างคำค้นหา', 'Clear search')"
            @click="searchQuery = ''"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <ul class="max-h-80 space-y-2 overflow-y-auto pr-0.5">
          <li v-for="item in filteredAll" :key="item.id">
            <div
              class="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
              :class="isActive(item) ? 'dash-dataset-active border-emerald-300' : 'border-slate-200 bg-white'"
            >
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-bold text-[#102F2C]">{{ item.name }}</p>
                <p class="truncate text-xs text-[#526865]">
                  {{ formatDatasetMeta(item) }} · {{ item.isCloud ? tr('คลาวด์', 'Cloud') : tr('ในเครื่อง', 'Local') }}
                </p>
              </div>
              <span
                v-if="isActive(item)"
                class="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-primary-700"
              >
                <CheckCircle2 class="size-3.5" aria-hidden="true" />
                <span>{{ tr('กำลังใช้', 'Active') }}</span>
              </span>
              <button
                v-else
                type="button"
                class="btn-ghost min-h-9 shrink-0 px-3 py-1 text-xs"
                :disabled="Boolean(switchingId)"
                @click="handleSelect(item)"
              >
                {{ tr('เปิดใช้งาน', 'Open') }}
              </button>
            </div>
          </li>
          <li v-if="filteredAll.length === 0" class="py-6 text-center text-xs text-slate-500">
            {{ tr('ไม่พบชุดข้อมูลที่ตรงกับคำค้นหา', 'No datasets match your search.') }}
          </li>
        </ul>
      </div>
    </dialog>
  </section>
</template>

<style>
.dash-dataset-active {
  background-color: #e6f7f0;
}

.dash-datasets-highlighted {
  box-shadow: 0 0 0 3px rgba(0, 119, 93, 0.16), 0 4px 14px rgba(0, 119, 93, 0.08);
}

:root[data-theme="dark"] .dash-dataset-active {
  background-color: rgba(16, 185, 129, 0.16);
  border-color: rgba(52, 211, 153, 0.45);
}

:root[data-theme="dark"] .dash-dataset-active .bg-white {
  background-color: #13201d;
}

:root[data-theme="dark"] .dash-dataset-row:hover {
  border-color: #34d399;
  background-color: #192b26;
}

:root[data-theme="dark"] .dash-datasets-highlighted {
  border-color: #34d399;
  box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.2);
}
</style>
