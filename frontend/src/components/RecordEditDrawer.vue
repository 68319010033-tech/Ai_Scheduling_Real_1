<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertCircle, Check, Link2, Pencil, X } from 'lucide-vue-next'
import { tr } from '../lib/preferences'
import { CANONICAL_DAYS, CANONICAL_ROOM_TYPES, TABLE_SCHEMA_MAP } from '../lib/schema'
import { getRelatedDataForRecord, getTableFriendlyLabel } from '../lib/summaryUtils'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  mode: {
    type: String,
    default: 'edit', // 'add' | 'edit'
  },
  tableKey: {
    type: String,
    default: 'students',
  },
  record: {
    type: Object,
    default: null,
  },
  tables: {
    type: Object,
    required: true,
  },
  activeSchedule: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['close', 'save', 'dirty-change'])

const drawerTab = ref('edit') // 'edit' | 'related'
const formDraft = ref({})
const fieldErrors = ref({})
const saving = ref(false)
const closeBtnRef = ref(null)

const FIELD_LABELS = {
  student_id: { th: 'รหัสนักศึกษา', en: 'Student ID' },
  student_name: { th: 'ชื่อ-นามสกุล', en: 'Full name' },
  group_id: { th: 'กลุ่มเรียน', en: 'Student group' },
  group_name: { th: 'ชื่อกลุ่มเรียน', en: 'Group name' },
  teacher_id: { th: 'รหัสครูผู้สอน', en: 'Teacher ID' },
  teacher_name: { th: 'ชื่อ-นามสกุลครู', en: 'Teacher name' },
  department: { th: 'แผนกวิชา', en: 'Department' },
  max_periods_per_day: { th: 'คาบสอนสูงสุด/วัน', en: 'Max periods/day' },
  max_periods_per_week: { th: 'คาบสอนสูงสุด/สัปดาห์', en: 'Max periods/week' },
  room_id: { th: 'รหัสห้องเรียน', en: 'Room ID' },
  room_name: { th: 'ชื่อห้องเรียน', en: 'Room name' },
  room_type: { th: 'ประเภทห้อง', en: 'Room type' },
  required_room_type: { th: 'ประเภทห้องที่ต้องการ', en: 'Required room type' },
  capacity: { th: 'ความจุ (ที่นั่ง)', en: 'Capacity (seats)' },
  building: { th: 'อาคาร', en: 'Building' },
  subject_id: { th: 'รหัสวิชา', en: 'Subject ID' },
  subject_name: { th: 'ชื่อรายวิชา', en: 'Subject name' },
  theory: { th: 'ทฤษฎี (ชม.)', en: 'Theory' },
  practice: { th: 'ปฏิบัติ (ชม.)', en: 'Practice' },
  credits: { th: 'หน่วยกิต', en: 'Credits' },
  periods_per_week: { th: 'จำนวนคาบ/สัปดาห์', en: 'Periods/week' },
  block_pattern: { th: 'รูปแบบคาบติดกัน', en: 'Block pattern (e.g. 2+2)' },
  level: { th: 'ระดับชั้น', en: 'Level' },
  size: { th: 'จำนวนนักศึกษา', en: 'Group size' },
  section_id: { th: 'รหัสตอนเรียน', en: 'Section ID' },
  group_ids: { th: 'กลุ่มเรียนที่เรียนรวม (คั่นด้วย ;)', en: 'Group IDs (;-separated)' },
  total_students: { th: 'จำนวนนักศึกษารวม', en: 'Total students' },
  day: { th: 'วัน', en: 'Day' },
  day_order: { th: 'ลำดับวัน (1–5)', en: 'Day order (1–5)' },
  period: { th: 'คาบที่', en: 'Period' },
  time: { th: 'ช่วงเวลา', en: 'Time range' },
  is_available: { th: 'สถานะการเปิดสอน', en: 'Availability' },
  note: { th: 'หมายเหตุ', en: 'Note' },
  reason: { th: 'เหตุผลที่ไม่สะดวกสอน', en: 'Reason' },
}

const NUMERIC_COLUMNS = new Set([
  'max_periods_per_day',
  'max_periods_per_week',
  'capacity',
  'theory',
  'practice',
  'credits',
  'periods_per_week',
  'size',
  'total_students',
  'day_order',
  'period',
])

const schema = computed(() => TABLE_SCHEMA_MAP[props.tableKey] || { columns: [], requiredColumns: [] })
const columns = computed(() => schema.value.columns || [])
const requiredSet = computed(() => new Set(schema.value.requiredColumns || []))

const relatedData = computed(() => {
  if (props.mode !== 'edit' || !props.record) return null
  return getRelatedDataForRecord(props.tableKey, props.record, props.tables, props.activeSchedule)
})

const isDirty = computed(() => {
  if (!props.open) return false
  if (props.mode === 'add') {
    return columns.value.some((col) => String(formDraft.value[col] ?? '').trim() !== '')
  }
  if (!props.record) return false
  return columns.value.some((col) => String(formDraft.value[col] ?? '') !== String(props.record[col] ?? ''))
})

watch(isDirty, (val) => {
  emit('dirty-change', val)
})

function initForm() {
  drawerTab.value = 'edit'
  fieldErrors.value = {}
  const next = {}
  for (const col of columns.value) {
    next[col] = props.mode === 'edit' && props.record ? String(props.record[col] ?? '') : col === 'is_available' ? '1' : ''
  }
  formDraft.value = next
}

watch(
  () => [props.open, props.tableKey, props.mode, props.record],
  ([isOpen]) => {
    if (isOpen) {
      initForm()
      nextTick(() => closeBtnRef.value?.focus())
    }
  },
  { immediate: true },
)

function getFieldLabel(col) {
  const pair = FIELD_LABELS[col]
  return pair ? tr(pair.th, pair.en) : col
}

function getFieldOptions(col) {
  if (col === 'day') {
    return CANONICAL_DAYS.map((d) => ({ value: d, label: d }))
  }
  if (col === 'is_available') {
    return [
      { value: '1', label: tr('1 — เปิดจัดสอนได้', '1 — Available') },
      { value: '0', label: tr('0 — ปิดใช้งาน / กิจกรรม', '0 — Blocked / Activity') },
    ]
  }
  if (col === 'room_type' || col === 'required_room_type') {
    return CANONICAL_ROOM_TYPES.map((t) => ({ value: t, label: t }))
  }
  if (col === 'group_id' && props.tableKey !== 'groups') {
    const groups = props.tables?.groups?.rows || []
    if (groups.length > 0) {
      return groups.map((g) => ({ value: g.group_id, label: `${g.group_id} — ${g.group_name}` }))
    }
  }
  if (col === 'teacher_id' && props.tableKey !== 'teachers') {
    const teachers = props.tables?.teachers?.rows || []
    if (teachers.length > 0) {
      return teachers.map((t) => ({ value: t.teacher_id, label: `${t.teacher_id} — ${t.teacher_name}` }))
    }
  }
  if (col === 'subject_id' && props.tableKey !== 'subjects') {
    const subjects = props.tables?.subjects?.rows || []
    if (subjects.length > 0) {
      return subjects.map((s) => ({ value: s.subject_id, label: `${s.subject_id} — ${s.subject_name}` }))
    }
  }
  if (col === 'section_id' && props.tableKey !== 'sections') {
    const sections = props.tables?.sections?.rows || []
    if (sections.length > 0) {
      return sections.map((s) => ({ value: s.section_id, label: `${s.section_id} — ${s.subject_name || s.subject_id}` }))
    }
  }
  if (col === 'student_id' && props.tableKey !== 'students') {
    const students = props.tables?.students?.rows || []
    if (students.length > 0 && students.length <= 400) {
      return students.map((st) => ({ value: st.student_id, label: `${st.student_id} — ${st.student_name}` }))
    }
  }
  return null
}

function validateForm() {
  const errs = {}
  for (const col of columns.value) {
    const val = String(formDraft.value[col] ?? '').trim()
    if (requiredSet.value.has(col) && !val) {
      errs[col] = tr(`กรุณากรอก${getFieldLabel(col)}`, `${getFieldLabel(col)} is required`)
      continue
    }
    if (val && NUMERIC_COLUMNS.has(col)) {
      const n = Number(val)
      if (!Number.isFinite(n) || n < 0) {
        errs[col] = tr('กรุณากรอกตัวเลขที่ถูกต้อง (>= 0)', 'Enter a valid non-negative number')
      }
    }
  }
  fieldErrors.value = errs
  return Object.keys(errs).length === 0
}

function submitForm() {
  if (saving.value) return
  if (!validateForm()) return
  saving.value = true
  try {
    const cleanPayload = {}
    for (const col of columns.value) {
      cleanPayload[col] = String(formDraft.value[col] ?? '').trim()
    }
    emit('save', { mode: props.mode, tableKey: props.tableKey, record: props.record, values: cleanPayload })
  } finally {
    saving.value = false
  }
}

function handleKeydown(event) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))

defineExpose({ submitForm, isDirty })
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex justify-end"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="'record-drawer-title'"
  >
    <div class="fixed inset-0 bg-slate-950/50" aria-hidden="true" @click="$emit('close')" />

    <aside class="record-drawer relative z-10 flex h-full w-full flex-col border-l border-slate-200 bg-white shadow-2xl sm:max-w-lg">
      <!-- Drawer Header -->
      <header class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div class="min-w-0">
          <h2 id="record-drawer-title" class="truncate text-base font-bold text-slate-900">
            {{
              mode === 'add'
                ? tr(`เพิ่มข้อมูล${getTableFriendlyLabel(tableKey)}`, `Add ${getTableFriendlyLabel(tableKey)}`)
                : tr(`แก้ไขข้อมูล${getTableFriendlyLabel(tableKey)}`, `Edit ${getTableFriendlyLabel(tableKey)}`)
            }}
          </h2>
          <p v-if="isDirty" class="text-xs font-medium text-amber-700">
            {{ tr('มีการแก้ไขที่ยังไม่ได้บันทึก', 'Unsaved changes') }}
          </p>
        </div>
        <button
          ref="closeBtnRef"
          type="button"
          class="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          :aria-label="tr('ปิดหน้าต่างแก้ไข', 'Close edit drawer')"
          @click="$emit('close')"
        >
          <X class="size-5" aria-hidden="true" />
        </button>
      </header>

      <!-- Drawer Tabs: Edit Form vs Related Data -->
      <div v-if="relatedData" class="flex gap-1 border-b border-slate-200 px-5 pt-2">
        <button
          type="button"
          class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors"
          :class="drawerTab === 'edit' ? 'border-primary-700 text-primary-800' : 'border-transparent text-slate-500 hover:text-slate-800'"
          @click="drawerTab = 'edit'"
        >
          <Pencil class="size-3.5" aria-hidden="true" />
          <span>{{ tr('แก้ไขข้อมูล', 'Edit fields') }}</span>
        </button>
        <button
          type="button"
          class="inline-flex min-h-10 cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors"
          :class="drawerTab === 'related' ? 'border-primary-700 text-primary-800' : 'border-transparent text-slate-500 hover:text-slate-800'"
          @click="drawerTab = 'related'"
        >
          <Link2 class="size-3.5" aria-hidden="true" />
          <span>{{ tr('ข้อมูลที่เกี่ยวข้อง', 'Related data') }}</span>
        </button>
      </div>

      <!-- Drawer Body -->
      <div class="flex-1 overflow-y-auto px-5 py-4">
        <form v-if="drawerTab === 'edit'" id="record-drawer-form" class="space-y-4" novalidate @submit.prevent="submitForm">
          <div v-for="col in columns" :key="col" class="space-y-1">
            <label :for="`drawer-field-${col}`" class="flex items-center gap-1 text-xs font-semibold text-slate-800">
              <span>{{ getFieldLabel(col) }}</span>
              <span v-if="requiredSet.has(col)" class="text-red-600" aria-hidden="true">*</span>
            </label>

            <select
              v-if="getFieldOptions(col)"
              :id="`drawer-field-${col}`"
              v-model="formDraft[col]"
              class="min-h-11 w-full rounded-xl border bg-white px-3 text-sm text-slate-900"
              :class="fieldErrors[col] ? 'border-red-500' : 'border-slate-300'"
              :aria-invalid="Boolean(fieldErrors[col])"
            >
              <option value="">{{ tr('-- เลือกข้อมูล --', '-- Select --') }}</option>
              <option
                v-if="formDraft[col] && !getFieldOptions(col).some((o) => o.value === formDraft[col])"
                :value="formDraft[col]"
              >
                {{ formDraft[col] }}
              </option>
              <option v-for="opt in getFieldOptions(col)" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </select>

            <input
              v-else
              :id="`drawer-field-${col}`"
              v-model="formDraft[col]"
              :type="NUMERIC_COLUMNS.has(col) ? 'number' : 'text'"
              :min="NUMERIC_COLUMNS.has(col) ? '0' : undefined"
              class="min-h-11 w-full rounded-xl border bg-white px-3.5 text-sm text-slate-900"
              :class="fieldErrors[col] ? 'border-red-500' : 'border-slate-300'"
              :aria-invalid="Boolean(fieldErrors[col])"
            />

            <p v-if="fieldErrors[col]" role="alert" class="flex items-center gap-1 text-xs font-medium text-red-700">
              <AlertCircle class="size-3.5 shrink-0" aria-hidden="true" />
              <span>{{ fieldErrors[col] }}</span>
            </p>
          </div>
        </form>

        <!-- Related Data Panel (Section 6.5) -->
        <div v-else-if="relatedData" class="space-y-4">
          <div class="grid grid-cols-2 gap-2.5">
            <div v-for="st in relatedData.stats" :key="st.labelEn" class="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p class="text-[11px] text-slate-500">{{ tr(st.labelTh, st.labelEn) }}</p>
              <p class="mt-1 text-base font-bold tabular-nums text-primary-900">{{ st.value }}</p>
            </div>
          </div>

          <div v-for="list in relatedData.lists" :key="list.titleEn" class="space-y-1.5">
            <h3 class="text-xs font-bold text-slate-800">{{ tr(list.titleTh, list.titleEn) }}</h3>
            <ul v-if="list.items.length > 0" class="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-xs">
              <li v-for="(item, idx) in list.items" :key="idx" class="px-3 py-2 text-slate-700">
                {{ item }}
              </li>
            </ul>
            <p v-else class="rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-500">
              {{ tr('ไม่มีข้อมูลที่เกี่ยวข้อง', 'No related records found') }}
            </p>
          </div>
        </div>
      </div>

      <!-- Drawer Footer -->
      <footer class="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
        <button type="button" class="btn-ghost min-h-11 px-4 text-xs" @click="$emit('close')">
          {{ tr('ยกเลิก', 'Cancel') }}
        </button>
        <button
          v-if="drawerTab === 'edit'"
          type="submit"
          form="record-drawer-form"
          class="btn min-h-11 px-5 text-xs"
          :disabled="saving"
        >
          <Check class="size-4" aria-hidden="true" />
          <span>{{ mode === 'add' ? tr('เพิ่มรายการ', 'Add record') : tr('บันทึกการแก้ไข', 'Save changes') }}</span>
        </button>
      </footer>
    </aside>
  </div>
</template>

<style>
:root[data-theme="dark"] .record-drawer {
  background-color: #13201d;
  border-color: #273c37;
}
</style>
