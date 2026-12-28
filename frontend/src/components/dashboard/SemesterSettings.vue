<script setup>
import { computed, ref, watch } from 'vue'
import {
  Activity,
  AlertTriangle,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  FileJson,
  Pencil,
  RefreshCw,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-vue-next'
import { tr } from '../../lib/preferences'

const props = defineProps({
  workspaceLabel: {
    type: String,
    required: true,
  },
  hasAnyData: {
    type: Boolean,
    default: false,
  },
  healthStatus: {
    type: String,
    default: 'checking', // 'checking' | 'ready' | 'attention' | 'unavailable'
  },
  healthLatency: {
    type: Number,
    default: null,
  },
  healthAdapter: {
    type: String,
    default: '',
  },
  backupNotice: {
    type: Object,
    default: () => ({ type: '', th: '', en: '' }),
  },
  showConnectionWarning: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['save-term', 'export-backup', 'restore-backup', 'recheck-health'])

const editingTerm = ref(false)
const termDraft = ref(props.workspaceLabel)
const termNotice = ref({ th: '', en: '' })
const showSystemPanel = ref(false)
const backupInputRef = ref(null)

watch(
  () => props.workspaceLabel,
  (val) => {
    if (!editingTerm.value) termDraft.value = val
  },
)

const adapterLabel = computed(() => {
  const raw = String(props.healthAdapter || '').toLowerCase()
  if (raw.includes('firebase')) return { th: 'Firebase Realtime Database (คลาวด์)', en: 'Firebase Realtime Database (Cloud)' }
  if (raw.includes('memory')) return { th: 'หน่วยความจำเซิร์ฟเวอร์ (ชั่วคราว)', en: 'Server Memory Store' }
  if (props.healthStatus === 'unavailable') return { th: 'จัดเก็บในเบราว์เซอร์ (โหมดออฟไลน์)', en: 'Local Browser Storage (Offline)' }
  return { th: props.healthAdapter || 'พร้อมใช้งาน', en: props.healthAdapter || 'Ready' }
})

function startEditTerm() {
  termDraft.value = props.workspaceLabel
  editingTerm.value = true
  termNotice.value = { th: '', en: '' }
}

function cancelEditTerm() {
  termDraft.value = props.workspaceLabel
  editingTerm.value = false
}

function submitTerm() {
  emit('save-term', termDraft.value)
  editingTerm.value = false
  termNotice.value = {
    th: 'อัปเดตชื่อภาคเรียนเรียบร้อยแล้ว',
    en: 'Academic term updated.',
  }
  setTimeout(() => {
    termNotice.value = { th: '', en: '' }
  }, 3200)
}

function onFileChange(event) {
  const file = event.target?.files?.[0]
  if (event.target) event.target.value = ''
  if (file) emit('restore-backup', file)
}
</script>

<template>
  <section class="space-y-3" :aria-label="tr('การตั้งค่าภาคเรียนและข้อมูลระบบ', 'Semester and system settings')">
    <!-- Critical Connection Alert (Visible immediately when authenticated cloud sync is impaired) -->
    <div
      v-if="showConnectionWarning && (healthStatus === 'unavailable' || healthStatus === 'attention')"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900"
    >
      <div class="flex items-center gap-2.5">
        <AlertTriangle class="size-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span>
          {{
            healthStatus === 'attention'
              ? tr('การเชื่อมต่อเซิร์ฟเวอร์กำลังมีปัญหา ข้อมูลบางส่วนอาจยังไม่ได้ซิงก์ขึ้นคลาวด์', 'Server connection needs attention; cloud sync may be delayed.')
              : tr('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ในขณะนี้ ระบบกำลังทำงานในโหมดเครื่อง (ข้อมูลยังไม่ซิงก์ขึ้นคลาวด์)', 'Server unreachable. Running in local mode until connection is restored.')
          }}
        </span>
      </div>
      <button
        type="button"
        class="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
        @click="emit('recheck-health')"
      >
        <RefreshCw class="size-3.5" aria-hidden="true" />
        <span>{{ tr('ลองเชื่อมต่อใหม่', 'Retry') }}</span>
      </button>
    </div>

    <!-- Compact Unified Bottom Strip: Semester Inline Editor + Collapsible Backup & System Drawer -->
    <div class="dash-panel overflow-hidden rounded-2xl border border-[#DEE8E5] bg-white">
      <!-- Compact Semester Row -->
      <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div class="flex min-w-0 flex-1 items-center gap-2.5">
          <CalendarRange class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
          <span class="shrink-0 text-xs font-semibold text-[#526865]">
            {{ tr('ภาคเรียน:', 'Term:') }}
          </span>

          <form
            v-if="editingTerm"
            class="flex min-w-0 flex-1 flex-wrap items-center gap-2"
            @submit.prevent="submitTerm"
          >
            <input
              v-model="termDraft"
              type="text"
              :aria-label="tr('แก้ไขชื่อภาคเรียนและปีการศึกษา', 'Edit academic term label')"
              :placeholder="tr('เช่น ภาคเรียนที่ 1 ปีการศึกษา 2569', 'e.g. Term 1 / 2026')"
              class="min-h-9 min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
            />
            <button
              type="submit"
              class="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg bg-primary-700 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-600"
            >
              <Check class="size-3.5" aria-hidden="true" />
              <span>{{ tr('บันทึก', 'Save') }}</span>
            </button>
            <button
              type="button"
              class="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              @click="cancelEditTerm"
            >
              <X class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ยกเลิก', 'Cancel') }}</span>
            </button>
          </form>

          <template v-else>
            <span class="truncate text-sm font-semibold text-[#102F2C]">{{ workspaceLabel }}</span>
            <button
              type="button"
              class="inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-primary-700 transition-colors hover:bg-emerald-50"
              :aria-label="tr('แก้ไขชื่อภาคเรียน', 'Edit semester name')"
              @click="startEditTerm"
            >
              <Pencil class="size-3.5" aria-hidden="true" />
              <span>{{ tr('แก้ไข', 'Edit') }}</span>
            </button>
            <span
              v-if="termNotice.th"
              role="status"
              aria-live="polite"
              class="text-xs font-medium text-primary-700"
            >
              · {{ tr(termNotice.th, termNotice.en) }}
            </span>
          </template>
        </div>

        <!-- Collapsible Toggle Button for Backup & System Info -->
        <button
          type="button"
          class="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1 text-xs font-semibold text-[#526865] transition-colors hover:bg-slate-100 hover:text-[#102F2C]"
          :aria-expanded="showSystemPanel"
          @click="showSystemPanel = !showSystemPanel"
        >
          <span
            class="size-2 rounded-full"
            :class="
              healthStatus === 'ready'
                ? 'bg-emerald-500'
                : healthStatus === 'attention'
                  ? 'bg-amber-500'
                  : healthStatus === 'checking'
                    ? 'bg-slate-400'
                    : 'bg-slate-400'
            "
            aria-hidden="true"
          />
          <span>{{ tr('การสำรองข้อมูลและระบบ', 'Backup & System') }}</span>
          <ChevronUp v-if="showSystemPanel" class="size-4" aria-hidden="true" />
          <ChevronDown v-else class="size-4" aria-hidden="true" />
        </button>
      </div>

      <!-- Expanded Secondary Utilities -->
      <div
        v-if="showSystemPanel"
        class="grid gap-5 border-t border-[#DEE8E5] bg-slate-50 px-5 py-4 sm:grid-cols-2"
      >
        <!-- JSON Backup & Restore -->
        <div class="space-y-2.5">
          <div class="flex items-center gap-2 text-xs font-bold text-[#102F2C]">
            <FileJson class="size-4 text-primary-700" aria-hidden="true" />
            <span>{{ tr('สำรองและกู้คืนชุดข้อมูล (JSON)', 'Input Dataset Backup (JSON)') }}</span>
          </div>
          <p class="text-xs text-[#526865]">
            {{
              tr(
                'ส่งออกชุดข้อมูล 9 ตารางเก็บไว้ในเครื่อง หรือกู้คืนจากไฟล์สำรอง (ไม่เกิน 20 MB)',
                'Export your input tables to a local JSON file or restore a previous backup (max 20 MB).',
              )
            }}
          </p>
          <p
            v-if="backupNotice.th || backupNotice.en"
            :role="backupNotice.type === 'error' ? 'alert' : 'status'"
            aria-live="polite"
            class="rounded-lg border px-2.5 py-1.5 text-xs font-medium"
            :class="
              backupNotice.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            "
          >
            {{ tr(backupNotice.th, backupNotice.en) }}
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              :disabled="!hasAnyData"
              @click="emit('export-backup')"
            >
              <Download class="size-3.5" aria-hidden="true" />
              <span>{{ tr('ส่งออก JSON', 'Export JSON') }}</span>
            </button>
            <button
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              @click="backupInputRef?.click()"
            >
              <Upload class="size-3.5" aria-hidden="true" />
              <span>{{ tr('กู้คืน JSON', 'Restore JSON') }}</span>
            </button>
            <input
              ref="backupInputRef"
              type="file"
              accept=".json,application/json"
              class="hidden"
              @change="onFileChange"
            />
          </div>
        </div>

        <!-- System Connection & Database Info -->
        <div class="space-y-2.5">
          <div class="flex items-center gap-2 text-xs font-bold text-[#102F2C]">
            <Activity class="size-4 text-primary-700" aria-hidden="true" />
            <span>{{ tr('สถานะการเชื่อมต่อและฐานข้อมูล', 'Connection & Storage') }}</span>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
              :class="
                healthStatus === 'ready'
                  ? 'bg-emerald-50 text-emerald-800'
                  : healthStatus === 'attention'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-white text-slate-700 border border-slate-200'
              "
            >
              <Wifi v-if="healthStatus === 'ready'" class="size-3.5 text-emerald-600" aria-hidden="true" />
              <WifiOff v-else class="size-3.5 text-slate-500" aria-hidden="true" />
              <span>
                {{
                  healthStatus === 'ready'
                    ? tr(`เชื่อมต่อเซิร์ฟเวอร์แล้ว (${healthLatency} มิลลิวินาที)`, `Connected (${healthLatency} ms)`)
                    : healthStatus === 'attention'
                      ? tr('การเชื่อมต่อต้องตรวจสอบ', 'Connection needs attention')
                      : healthStatus === 'checking'
                        ? tr('กำลังตรวจสอบ...', 'Checking...')
                        : tr('โหมดทำงานบนเครื่อง (ออฟไลน์)', 'Local browser mode (offline)')
                }}
              </span>
            </span>
          </div>

          <div class="flex items-center gap-2 text-xs text-[#526865]">
            <Database class="size-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span>{{ tr('แหล่งจัดเก็บ:', 'Storage:') }} {{ tr(adapterLabel.th, adapterLabel.en) }}</span>
          </div>

          <div>
            <button
              type="button"
              class="btn-ghost min-h-9 px-3 py-1.5 text-xs"
              @click="emit('recheck-health')"
            >
              <RefreshCw
                class="size-3.5"
                :class="{ 'animate-spin': healthStatus === 'checking' }"
                aria-hidden="true"
              />
              <span>{{ tr('ตรวจสอบสถานะอีกครั้ง', 'Recheck connection') }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
