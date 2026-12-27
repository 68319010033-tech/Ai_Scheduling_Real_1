<script setup>
import { computed, ref, watch } from 'vue'
import { AlertTriangle, CalendarPlus, CheckCircle2, Copy, X } from 'lucide-vue-next'
import { tr } from '../lib/preferences'
import { TABLE_SCHEMAS } from '../lib/schema'
import { checkSemesterCopyDependencies, getTableFriendlyLabel } from '../lib/summaryUtils'
import { useDatasetStore } from '../stores/dataset'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['close', 'created'])

const dataset = useDatasetStore()
const dialogRef = ref(null)

const DEFAULT_REUSABLE_TABLES = ['teachers', 'rooms', 'subjects', 'timeslots']

const newName = ref('')
const newSemester = ref('')
const sourceId = ref('__current__')
const selectedTables = ref([...DEFAULT_REUSABLE_TABLES])
const sourceCounts = ref({})
const creating = ref(false)
const formError = ref('')

const sourceOptions = computed(() => {
  const opts = []
  if (dataset.hasAnyData) {
    opts.push({
      id: '__current__',
      label: tr(
        `ชุดข้อมูลที่ใช้งานอยู่ (${dataset.datasetName || dataset.workspaceLabel})`,
        `Current workspace (${dataset.datasetName || dataset.workspaceLabel})`,
      ),
    })
  }
  for (const s of dataset.savedDatasets || []) {
    opts.push({
      id: s.id,
      label: `${s.name}${s.semester ? ` · ${s.semester}` : ''}${s.backendId ? ' (Cloud)' : ''}`,
    })
  }
  return opts
})

const dependencyCheck = computed(() => checkSemesterCopyDependencies(selectedTables.value))

async function refreshSourceCounts() {
  if (!sourceId.value) {
    sourceCounts.value = {}
    return
  }
  try {
    const tbls = await dataset.fetchTablesForSource(sourceId.value)
    const counts = {}
    for (const s of TABLE_SCHEMAS) {
      counts[s.key] = tbls?.[s.key]?.rows?.length || 0
    }
    sourceCounts.value = counts
  } catch {
    sourceCounts.value = {}
  }
}

watch(
  () => props.open,
  async (val) => {
    const el = dialogRef.value
    if (val) {
      formError.value = ''
      newName.value = ''
      newSemester.value = ''
      selectedTables.value = [...DEFAULT_REUSABLE_TABLES]
      sourceId.value = sourceOptions.value[0]?.id || ''
      if (el && !el.open) el.showModal()
      await refreshSourceCounts()
    } else if (el?.open) {
      el.close()
    }
  },
)

watch(sourceId, () => {
  if (props.open) refreshSourceCounts()
})

function addSuggestedDependencies() {
  const next = new Set([...selectedTables.value, ...dependencyCheck.value.suggestedAdditions])
  selectedTables.value = Array.from(next)
}

async function handleCreate() {
  formError.value = ''
  const cleanName = newName.value.trim()
  if (!cleanName) {
    formError.value = tr('กรุณาระบุชื่อชุดข้อมูล / ภาคเรียนใหม่', 'Please enter a name for the new semester.')
    return
  }
  if (!sourceId.value) {
    formError.value = tr('กรุณาเลือกชุดข้อมูลต้นทางสำหรับคัดลอก', 'Please select a source dataset to copy from.')
    return
  }
  if (!dependencyCheck.value.valid) {
    formError.value = tr('กรุณาเลือกตารางที่จำเป็นต้องอ้างอิงร่วมกันก่อนสร้างภาคเรียน', 'Please include the required dependent tables before creating.')
    return
  }

  creating.value = true
  try {
    const created = await dataset.createSemesterFromDataset({
      name: cleanName,
      semester: newSemester.value.trim() || cleanName,
      sourceId: sourceId.value,
      selectedTableKeys: selectedTables.value,
    })
    if (!created) {
      formError.value = tr('ไม่สามารถสร้างภาคเรียนใหม่ได้ กรุณาลองอีกครั้ง', 'Could not create the new semester. Please try again.')
      return
    }
    emit('created', created)
    emit('close')
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialogRef"
    class="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
    @cancel.prevent="$emit('close')"
    @click="(e) => e.target === dialogRef && $emit('close')"
  >
    <div class="flex max-h-[88dvh] flex-col">
      <header class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div class="flex items-center gap-2.5">
          <div class="inline-flex size-9 items-center justify-center rounded-xl bg-emerald-50 text-primary-700">
            <CalendarPlus class="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 class="text-base font-bold text-slate-900">{{ tr('สร้างภาคเรียนใหม่จากข้อมูลเดิม', 'Create New Semester') }}</h2>
            <p class="text-xs text-slate-500">
              {{ tr('คัดลอกเฉพาะตารางที่ใช้ต่อได้ ชุดข้อมูลภาคเรียนเดิมจะไม่ถูกแก้ไข', 'Copy reusable tables cleanly. The original semester remains untouched.') }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="inline-flex size-9 cursor-pointer items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          :aria-label="tr('ปิดหน้าต่าง', 'Close dialog')"
          @click="$emit('close')"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </header>

      <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
        <div v-if="formError" role="alert" class="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 font-medium text-red-800">
          {{ formError }}
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label for="new-sem-name" class="mb-1 block font-semibold text-slate-800">
              {{ tr('ชื่อชุดข้อมูลใหม่ *', 'New dataset name *') }}
            </label>
            <input
              id="new-sem-name"
              v-model="newName"
              type="text"
              :placeholder="tr('เช่น ภาคเรียนที่ 2 ปีการศึกษา 2569', 'e.g. Semester 2 / 2026')"
              class="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
            />
          </div>
          <div>
            <label for="new-sem-label" class="mb-1 block font-semibold text-slate-800">
              {{ tr('ภาคเรียน / ปีการศึกษา', 'Academic term') }}
            </label>
            <input
              id="new-sem-label"
              v-model="newSemester"
              type="text"
              :placeholder="tr('เช่น ภาคเรียนที่ 2/2569', 'e.g. Term 2/2026')"
              class="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
            />
          </div>
        </div>

        <div>
          <label for="new-sem-source" class="mb-1 block font-semibold text-slate-800">
            {{ tr('คัดลอกข้อมูลจาก', 'Copy data from') }}
          </label>
          <select
            id="new-sem-source"
            v-model="sourceId"
            class="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
          >
            <option v-if="sourceOptions.length === 0" value="">{{ tr('ไม่มีชุดข้อมูลต้นทาง', 'No source dataset available') }}</option>
            <option v-for="opt in sourceOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
          </select>
        </div>

        <!-- Selective Table Picker -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <p class="font-semibold text-slate-800">
              {{ tr(`เลือกตารางที่ต้องการใช้ต่อ (${selectedTables.length}/9 ตาราง)`, `Select tables to reuse (${selectedTables.length}/9)`) }}
            </p>
            <button
              type="button"
              class="cursor-pointer text-xs font-semibold text-primary-700 hover:underline"
              @click="selectedTables = [...DEFAULT_REUSABLE_TABLES]"
            >
              {{ tr('เลือกเฉพาะข้อมูลพื้นฐานที่ใช้ซ้ำ', 'Reset to reusable defaults') }}
            </button>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <label
              v-for="schema in TABLE_SCHEMAS"
              :key="schema.key"
              class="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors"
              :class="selectedTables.includes(schema.key) ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-white'"
            >
              <span class="inline-flex items-center gap-2 font-medium text-slate-800">
                <input v-model="selectedTables" type="checkbox" :value="schema.key" class="size-4" />
                <span>{{ getTableFriendlyLabel(schema.key) }}</span>
              </span>
              <span class="font-mono text-[11px] tabular-nums text-slate-500">
                {{ (sourceCounts[schema.key] ?? 0).toLocaleString() }}
              </span>
            </label>
          </div>
        </div>

        <!-- Real Foreign-Key Dependency Validator -->
        <div
          v-if="!dependencyCheck.valid"
          role="alert"
          class="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900"
        >
          <div class="flex items-start gap-2 font-bold">
            <AlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{{ tr('พบตารางที่ต้องอ้างอิงข้อมูลร่วมกัน', 'Missing required related tables') }}</span>
          </div>
          <ul class="list-disc space-y-0.5 pl-5">
            <li v-for="issue in dependencyCheck.issues" :key="issue.tableKey">
              {{ tr(issue.messageTh, issue.messageEn) }}
            </li>
          </ul>
          <button type="button" class="btn-ghost min-h-9 border-amber-300 bg-white px-3 py-1 text-xs text-amber-900" @click="addSuggestedDependencies">
            {{ tr('เลือกตารางที่จำเป็นเพิ่มอัตโนมัติ', 'Include required tables') }}
          </button>
        </div>

        <div v-else class="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
          <CheckCircle2 class="mt-0.5 size-4 shrink-0 text-primary-700" aria-hidden="true" />
          <p>
            {{
              tr(
                `พร้อมสร้างชุดข้อมูลใหม่โดยคัดลอก ${selectedTables.length} ตาราง (ไม่คัดลอกผลตรวจเดิมและตารางสอนเดิม — ต้องตรวจสอบข้อมูลก่อนจัดตารางใหม่)`,
                `Ready to create an independent dataset with ${selectedTables.length} table(s). Validation & schedules are reset for the new semester.`,
              )
            }}
          </p>
        </div>
      </div>

      <footer class="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
        <button type="button" class="btn-ghost min-h-11 px-4 text-xs" @click="$emit('close')">
          {{ tr('ยกเลิก', 'Cancel') }}
        </button>
        <button
          type="button"
          class="btn min-h-11 px-5 text-xs"
          :disabled="creating || !newName.trim() || !sourceId || !dependencyCheck.valid"
          @click="handleCreate"
        >
          <Copy class="size-4" aria-hidden="true" />
          <span>{{ creating ? tr('กำลังสร้างภาคเรียน...', 'Creating...') : tr('สร้างภาคเรียน', 'Create semester') }}</span>
        </button>
      </footer>
    </div>
  </dialog>
</template>
