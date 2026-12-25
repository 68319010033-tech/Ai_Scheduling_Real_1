<script setup>
import { computed, ref, watch } from 'vue'
import {
  Building2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  Search,
  Square,
  UserCheck,
  Users,
  X,
} from 'lucide-vue-next'
import { tr } from '../lib/preferences'

const props = defineProps({
  format: {
    type: String,
    default: 'excel', // 'excel' | 'pdf'
  },
  groups: {
    type: Array,
    default: () => [],
  },
  teachers: {
    type: Array,
    default: () => [],
  },
  rooms: {
    type: Array,
    default: () => [],
  },
  defaultInstitutionName: {
    type: String,
    default: '',
  },
  defaultTermLabel: {
    type: String,
    default: '',
  },
  busy: {
    type: Boolean,
    default: false,
  },
  progressText: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['confirm', 'open-print'])

const dialogRef = ref(null)
const scopeMode = ref('group') // 'group' | 'teacher' | 'room'
const searchQuery = ref('')
const selectedIds = ref([])
const orientation = ref('landscape') // 'landscape' (1/page) | 'portrait' (2/page)
const institutionName = ref('')
const termLabel = ref(props.defaultTermLabel)

const currentItems = computed(() => {
  if (scopeMode.value === 'group') {
    return props.groups.map((g) => ({
      id: g.group_id,
      label: `${g.group_id} — ${g.group_name}`,
      meta: g.department,
    }))
  }
  if (scopeMode.value === 'teacher') {
    return props.teachers.map((t) => ({
      id: t.teacher_id,
      label: `${t.teacher_id} — ${t.teacher_name}`,
      meta: t.department,
    }))
  }
  return props.rooms.map((r) => ({
    id: r.room_id,
    label: `${r.room_id} — ${r.room_name}`,
    meta: `${r.room_type} • ${r.building}`,
  }))
})

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return currentItems.value
  return currentItems.value.filter(
    (item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q) || String(item.meta || '').toLowerCase().includes(q),
  )
})

watch(scopeMode, () => {
  searchQuery.value = ''
  selectedIds.value = currentItems.value.map((i) => i.id)
})

const estimatedPdfPages = computed(() => {
  const n = selectedIds.value.length
  if (n === 0) return 0
  return orientation.value === 'portrait' ? Math.ceil(n / 2) : n
})

const outputFilename = computed(() => {
  const ext = props.format === 'pdf' ? 'pdf' : 'xlsx'
  return `timetable-${scopeMode.value}.${ext}`
})

function open(initialScope = 'group') {
  scopeMode.value = initialScope
  institutionName.value = props.defaultInstitutionName || ''
  termLabel.value = props.defaultTermLabel
  searchQuery.value = ''
  selectedIds.value = currentItems.value.map((i) => i.id)
  const el = dialogRef.value
  if (el && !el.open) el.showModal()
}

function close() {
  if (props.busy) return
  const el = dialogRef.value
  if (el?.open) el.close()
}

function selectAll() {
  const ids = new Set(selectedIds.value)
  for (const item of filteredItems.value) ids.add(item.id)
  selectedIds.value = Array.from(ids)
}

function clearSelection() {
  selectedIds.value = []
}

function toggleItem(id) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id)
  } else {
    selectedIds.value = [...selectedIds.value, id]
  }
}

function handleConfirm() {
  if (selectedIds.value.length === 0 || props.busy) return
  emit('confirm', {
    format: props.format,
    scopeMode: scopeMode.value,
    entityIds: [...selectedIds.value],
    orientation: orientation.value,
    institutionName: institutionName.value.trim(),
    termLabel: termLabel.value.trim(),
    filename: outputFilename.value,
  })
}

function handleOpenPrint() {
  if (selectedIds.value.length === 0 || props.busy) return
  emit('open-print', {
    scopeMode: scopeMode.value,
    entityIds: [...selectedIds.value],
    orientation: orientation.value,
    institutionName: institutionName.value.trim(),
    termLabel: termLabel.value.trim(),
  })
  close()
}

defineExpose({ open, close })
</script>

<template>
  <dialog
    ref="dialogRef"
    class="m-auto w-[calc(100%-2rem)] max-w-2xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
    @cancel.prevent="close"
    @click="(e) => e.target === dialogRef && close()"
  >
    <div class="flex flex-col">
      <!-- Header with Format Identity -->
      <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div class="flex items-center gap-3">
          <div
            class="inline-flex size-10 items-center justify-center rounded-xl"
            :class="format === 'pdf' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-primary-700'"
          >
            <FileText v-if="format === 'pdf'" class="size-5" />
            <FileSpreadsheet v-else class="size-5" />
          </div>
          <div>
            <h3 class="text-base font-bold">
              {{
                format === 'pdf'
                  ? tr('ตั้งค่าการส่งออกเอกสาร PDF (ตารางทางการขาวดำ)', 'Configure PDF Export (Formal B&W)')
                  : tr('ตั้งค่าการส่งออกไฟล์ Excel (.xlsx แยกชีต)', 'Configure Excel Workbook Export (.xlsx)')
              }}
            </h3>
            <p class="text-xs text-slate-500">
              {{ tr('เลือกมุมมอง รายการที่ต้องการ และรูปแบบหน้ากระดาษก่อนดาวน์โหลด', 'Choose scope, items, and page orientation before exporting.') }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          :disabled="busy"
          :aria-label="tr('ปิดหน้าต่างส่งออก', 'Close export modal')"
          @click="close"
        >
          <X class="size-4" />
        </button>
      </div>

      <div class="space-y-4 p-5">
        <!-- Scope Mode Chips with Live Entity Counts -->
        <div class="grid grid-cols-3 gap-2 text-xs font-semibold">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border py-2.5 transition-colors"
            :class="scopeMode === 'group' ? 'border-primary-700 bg-primary-700 text-white' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
            @click="scopeMode = 'group'"
          >
            <Users class="size-4" />
            <span>{{ tr(`กลุ่มเรียน (${groups.length})`, `Groups (${groups.length})`) }}</span>
          </button>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border py-2.5 transition-colors"
            :class="scopeMode === 'teacher' ? 'border-primary-700 bg-primary-700 text-white' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
            @click="scopeMode = 'teacher'"
          >
            <UserCheck class="size-4" />
            <span>{{ tr(`ครูผู้สอน (${teachers.length})`, `Teachers (${teachers.length})`) }}</span>
          </button>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border py-2.5 transition-colors"
            :class="scopeMode === 'room' ? 'border-primary-700 bg-primary-700 text-white' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'"
            @click="scopeMode = 'room'"
          >
            <Building2 class="size-4" />
            <span>{{ tr(`ห้องเรียน (${rooms.length})`, `Rooms (${rooms.length})`) }}</span>
          </button>
        </div>

        <!-- Optional Header Fields (blank fields omitted automatically per CLAUDE-frontend.md) -->
        <div class="grid gap-3 sm:grid-cols-2 text-xs">
          <div>
            <label for="exp-inst" class="mb-1 block font-semibold text-slate-700">
              {{ tr('ชื่อสถานศึกษา (เว้นว่างได้)', 'Institution Name (Optional)') }}
            </label>
            <input
              id="exp-inst"
              v-model="institutionName"
              type="text"
              :placeholder="tr('เช่น วิทยาลัยอาชีวศึกษา (ปล่อยว่างเพื่อไม่แสดง)', 'Leave blank to omit')"
              class="min-h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </div>
          <div>
            <label for="exp-term" class="mb-1 block font-semibold text-slate-700">
              {{ tr('ภาคเรียน / ปีการศึกษา (เว้นว่างได้)', 'Term / Year (Optional)') }}
            </label>
            <input
              id="exp-term"
              v-model="termLabel"
              type="text"
              :placeholder="tr('เช่น ภาคเรียนที่ 1 ปีการศึกษา 2569', 'e.g. Term 1 / 2026')"
              class="min-h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </div>
        </div>

        <!-- PDF Paper Orientation (Landscape 1/page vs Portrait 2/page) -->
        <div v-if="format === 'pdf'" class="grid gap-2 sm:grid-cols-2 text-xs">
          <button
            type="button"
            class="cursor-pointer rounded-xl border p-3 text-left transition-colors"
            :class="orientation === 'landscape' ? 'border-primary-700 bg-emerald-50 text-primary-900' : 'border-slate-200 bg-slate-50 text-slate-700'"
            @click="orientation = 'landscape'"
          >
            <p class="font-bold">{{ tr('A4 แนวนอน (Landscape)', 'A4 Landscape') }}</p>
            <p class="mt-0.5 text-[11px] opacity-80">{{ tr('1 ตารางต่อ 1 หน้ากระดาษ (อ่านชัดเจนที่สุด)', '1 timetable per page (widest readability)') }}</p>
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl border p-3 text-left transition-colors"
            :class="orientation === 'portrait' ? 'border-primary-700 bg-emerald-50 text-primary-900' : 'border-slate-200 bg-slate-50 text-slate-700'"
            @click="orientation = 'portrait'"
          >
            <p class="font-bold">{{ tr('A4 แนวตั้ง (Portrait)', 'A4 Portrait') }}</p>
            <p class="mt-0.5 text-[11px] opacity-80">{{ tr('2 ตารางต่อ 1 หน้ากระดาษ (ประหยัดกระดาษสำหรับเข้าแฟ้ม)', '2 timetables per page (compact binder layout)') }}</p>
          </button>
        </div>

        <!-- Search + Select All / Clear + Checkboxes -->
        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <div class="relative flex-1 min-w-[180px]">
              <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                v-model="searchQuery"
                type="search"
                :placeholder="tr('ค้นหารหัสหรือชื่อ...', 'Search ID or name...')"
                class="min-h-9 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs"
              />
            </div>
            <button type="button" class="btn-ghost min-h-9 px-3 py-1 text-xs" @click="selectAll">
              <CheckSquare class="size-3.5" />
              <span>{{ tr('เลือกทั้งหมด', 'Select All') }}</span>
            </button>
            <button type="button" class="btn-ghost min-h-9 px-3 py-1 text-xs" @click="clearSelection">
              <Square class="size-3.5" />
              <span>{{ tr('ล้าง', 'Clear') }}</span>
            </button>
          </div>

          <div class="max-h-52 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2">
            <label
              v-for="item in filteredItems"
              :key="item.id"
              class="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs hover:bg-emerald-50"
            >
              <span class="flex min-w-0 items-center gap-2">
                <input
                  type="checkbox"
                  :checked="selectedIds.includes(item.id)"
                  @change="toggleItem(item.id)"
                />
                <span class="truncate font-semibold text-slate-800">{{ item.label }}</span>
              </span>
              <span v-if="item.meta" class="shrink-0 text-[11px] text-slate-500">{{ item.meta }}</span>
            </label>
          </div>
        </div>

        <!-- Live Output File Summary Strip -->
        <div class="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-primary-900">
          <template v-if="format === 'pdf'">
            {{
              tr(
                `ไฟล์ที่จะสร้าง: ${outputFilename} • เลือก ${selectedIds.length} ตาราง • ${orientation === 'portrait' ? 'A4 แนวตั้ง (2 ตาราง/หน้า)' : 'A4 แนวนอน (1 ตาราง/หน้า)'} • ประมาณ ${estimatedPdfPages} หน้า`,
                `Output: ${outputFilename} • ${selectedIds.length} table(s) • ${orientation === 'portrait' ? 'A4 Portrait (2/page)' : 'A4 Landscape (1/page)'} • ~${estimatedPdfPages} page(s)`,
              )
            }}
          </template>
          <template v-else>
            {{
              tr(
                `ไฟล์ที่จะสร้าง: ${outputFilename} • ${selectedIds.length} ชีต (1 ชีตต่อรายการ + ตารางสรุปรายวิชา)`,
                `Output: ${outputFilename} • ${selectedIds.length} worksheet(s) (1 sheet per item + subject summary)`,
              )
            }}
          </template>
        </div>

        <p v-if="progressText" class="text-xs font-semibold text-primary-700" aria-live="polite">
          {{ progressText }}
        </p>
      </div>

      <!-- Footer -->
      <div class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
        <button type="button" class="btn-ghost min-h-10 px-4 py-2 text-xs" :disabled="busy" @click="close">
          {{ tr('ยกเลิก', 'Cancel') }}
        </button>
        <button
          v-if="format === 'pdf'"
          type="button"
          class="btn-ghost min-h-10 px-4 py-2 text-xs"
          :disabled="selectedIds.length === 0 || busy"
          @click="handleOpenPrint"
        >
          <Printer class="size-4" />
          <span>{{ tr('เปิดหน้าพรีวิวพิมพ์ (/print)', 'Open Print Preview') }}</span>
        </button>
        <button
          type="button"
          class="btn min-h-10 px-4 py-2 text-xs"
          :disabled="selectedIds.length === 0 || busy"
          @click="handleConfirm"
        >
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          <Download v-else class="size-4" />
          <span>
            {{
              busy
                ? tr('กำลังสร้างไฟล์...', 'Generating...')
                : format === 'pdf'
                  ? tr('ดาวน์โหลด PDF ทันที', 'Download PDF')
                  : tr('ดาวน์โหลด Excel (.xlsx)', 'Download Excel (.xlsx)')
            }}
          </span>
        </button>
      </div>
    </div>
  </dialog>
</template>
