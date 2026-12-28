<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { AlertCircle, Bookmark, CheckCircle2, FolderOpen, Loader2, Save, Search, Trash2, X } from 'lucide-vue-next'
import ActionModal from './ActionModal.vue'
import { tr } from '../lib/preferences'

const props = defineProps({
  title: {
    type: String,
    default: '',
  },
  placeholder: {
    type: String,
    default: '',
  },
  items: {
    type: Array,
    default: () => [],
  },
  activeId: {
    type: String,
    default: '',
  },
  canSave: {
    type: Boolean,
    default: true,
  },
  recentLimit: {
    type: Number,
    default: 3,
  },
  /** When true, parent controls status feedback via statusNotice (never claims success before async completes) */
  externalFeedback: {
    type: Boolean,
    default: false,
  },
  /** Optional parent-controlled reactive notice: { tone: 'success'|'error'|'info', th: string, en: string } */
  statusNotice: {
    type: Object,
    default: null,
  },
  busy: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['save', 'load', 'delete'])

const saveName = ref('')
const searchQuery = ref('')
const libraryDialogRef = ref(null)
const confirmModal = ref(null)
const inlineStatus = ref({ tone: '', th: '', en: '' })
let statusTimer = null

const recentItems = computed(() => props.items.slice(0, props.recentLimit))

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return props.items
  return props.items.filter(
    (item) =>
      String(item.name || '').toLowerCase().includes(q) ||
      String(item.meta || '').toLowerCase().includes(q),
  )
})

const activeNotice = computed(() => {
  if (props.externalFeedback) {
    return props.statusNotice && (props.statusNotice.th || props.statusNotice.en)
      ? props.statusNotice
      : null
  }
  return inlineStatus.value.th || inlineStatus.value.en ? inlineStatus.value : null
})

function showInlineStatus(th, en, tone = 'success') {
  if (props.externalFeedback) return
  if (statusTimer) clearTimeout(statusTimer)
  inlineStatus.value = { tone, th, en }
  statusTimer = window.setTimeout(() => {
    inlineStatus.value = { tone: '', th: '', en: '' }
    statusTimer = null
  }, 4500)
}

function handleSave() {
  const name = saveName.value.trim()
  if (!name || !props.canSave || props.busy) return
  emit('save', name)
  saveName.value = ''
  showInlineStatus(`บันทึก '${name}' ลงคลังเรียบร้อยแล้ว`, `Saved '${name}' to library.`, 'success')
}

function openLibrary() {
  searchQuery.value = ''
  const el = libraryDialogRef.value
  if (el && !el.open) el.showModal()
}

function closeLibrary() {
  const el = libraryDialogRef.value
  if (el?.open) el.close()
}

function loadFromChip(item) {
  if (props.busy) return
  emit('load', item)
  showInlineStatus(`เปิดใช้งาน '${item.name}' แล้ว`, `Loaded '${item.name}'.`, 'success')
}

function selectItem(item) {
  if (props.busy) return
  emit('load', item)
  closeLibrary()
  showInlineStatus(`เปิดใช้งาน '${item.name}' แล้ว`, `Loaded '${item.name}'.`, 'success')
}

async function requestDelete(item) {
  const ok = await confirmModal.value?.ask(
    tr(`ต้องการลบ '${item.name}' ออกจากคลังที่บันทึกไว้ใช่หรือไม่?`, `Delete '${item.name}' from saved library?`),
    tr('ลบรายการ', 'Delete'),
    { title: tr('ยืนยันการลบ', 'Confirm Delete'), tone: 'danger' },
  )
  if (ok) {
    emit('delete', item)
    showInlineStatus(`ลบ '${item.name}' ออกจากคลังแล้ว`, `Deleted '${item.name}' from library.`, 'info')
  }
}

onBeforeUnmount(() => {
  if (statusTimer) clearTimeout(statusTimer)
})
</script>

<template>
  <section class="card space-y-3.5">
    <!-- Header Row: Title + Count + All Library Trigger -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-0 items-center gap-2.5">
        <div class="icon-tile size-9">
          <Bookmark class="size-4" aria-hidden="true" />
        </div>
        <div class="min-w-0">
          <h2 class="text-sm font-bold">
            {{ title || tr('คลังรายการที่บันทึกไว้', 'Saved Library') }}
          </h2>
          <p class="text-xs text-slate-500">
            {{
              items.length > 0
                ? tr(`บันทึกไว้แล้ว ${items.length} รายการ`, `${items.length} saved items`)
                : tr('ตั้งชื่อแล้วกดบันทึกเพื่อนำกลับมาใช้ใหม่ได้ทันที', 'Name and save snapshots to reuse later')
            }}
          </p>
        </div>
      </div>

      <button
        v-if="items.length > 0"
        type="button"
        class="btn-ghost h-11 min-h-11 shrink-0 px-3.5 text-xs"
        :disabled="busy"
        @click="openLibrary"
      >
        <FolderOpen class="size-4" aria-hidden="true" />
        <span>{{ tr(`คลังทั้งหมด (${items.length})`, `All (${items.length})`) }}</span>
      </button>
    </div>

    <!-- Full-Width Uncramped Save Row (uniform 44px height) -->
    <form class="flex flex-wrap items-center gap-2 sm:flex-nowrap" @submit.prevent="handleSave">
      <input
        v-model="saveName"
        type="text"
        :disabled="!canSave || busy"
        :placeholder="placeholder || tr('ตั้งชื่อรายการ เช่น เทอม 1/2569', 'Snapshot name, e.g. Term 1/2026')"
        :aria-label="tr('ตั้งชื่อรายการที่ต้องการบันทึก', 'Snapshot name to save')"
        class="h-11 min-h-11 min-w-[200px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm"
      />
      <button
        type="submit"
        class="btn h-11 min-h-11 shrink-0 px-5 text-xs"
        :disabled="!canSave || !saveName.trim() || busy"
      >
        <Loader2 v-if="busy" class="size-4 animate-spin" aria-hidden="true" />
        <Save v-else class="size-4" aria-hidden="true" />
        <span>{{ busy ? tr('กำลังดำเนินการ...', 'Working...') : tr('บันทึก', 'Save') }}</span>
      </button>
    </form>

    <!-- Immediate In-Card Feedback Banner (reactive TH/EN, supports success/error/info) -->
    <div
      v-if="activeNotice"
      :role="activeNotice.tone === 'error' ? 'alert' : 'status'"
      aria-live="polite"
      class="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
      :class="
        activeNotice.tone === 'error'
          ? 'border-red-200 bg-red-50 text-red-800'
          : activeNotice.tone === 'info'
            ? 'border-slate-200 bg-slate-50 text-slate-700'
            : 'border-emerald-200 bg-emerald-50 text-emerald-900'
      "
    >
      <AlertCircle v-if="activeNotice.tone === 'error'" class="size-4 shrink-0 text-red-600" aria-hidden="true" />
      <CheckCircle2 v-else class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
      <span>{{ tr(activeNotice.th, activeNotice.en) }}</span>
    </div>

    <!-- Fixed-height recent chips row (never bloats page even with 100+ items) -->
    <div v-if="recentItems.length > 0" class="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
      <span class="text-xs font-semibold text-slate-500">{{ tr('ล่าสุด:', 'Recent:') }}</span>
      <button
        v-for="item in recentItems"
        :key="item.id"
        type="button"
        :disabled="busy"
        class="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors"
        :class="
          item.id === activeId
            ? 'border-emerald-300 bg-emerald-50 font-semibold text-primary-700'
            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-primary-800'
        "
        @click="loadFromChip(item)"
      >
        <span class="max-w-[180px] truncate">{{ item.name }}</span>
        <span
          v-if="item.badgeTh"
          class="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
          :class="
            item.badgeTone === 'emerald'
              ? 'bg-emerald-100 text-emerald-900'
              : 'bg-amber-50 text-amber-800'
          "
        >
          {{ tr(item.badgeTh, item.badgeEn || item.badgeTh) }}
        </span>
        <span v-else-if="item.meta" class="text-[11px] text-slate-500">• {{ item.meta }}</span>
      </button>
      <button
        v-if="items.length > recentLimit"
        type="button"
        class="cursor-pointer px-1 text-xs font-semibold text-primary-700 hover:underline"
        @click="openLibrary"
      >
        {{ tr(`+${items.length - recentLimit} รายการเพิ่มเติม`, `+${items.length - recentLimit} more`) }}
      </button>
    </div>

    <!-- Searchable Scrollable Library Dialog -->
    <dialog
      ref="libraryDialogRef"
      class="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
      @click="(e) => e.target === libraryDialogRef && closeLibrary()"
    >
      <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div>
          <h3 class="text-base font-bold">
            {{ title || tr('คลังรายการที่บันทึกไว้', 'Saved Library') }} ({{ items.length }})
          </h3>
          <p class="text-xs text-slate-500">
            {{ tr('ค้นหา เลือกโหลด หรือจัดการรายการทั้งหมด', 'Search, load, or manage all saved items') }}
          </p>
        </div>
        <button
          type="button"
          class="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          :aria-label="tr('ปิดหน้าต่าง', 'Close dialog')"
          @click="closeLibrary"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>

      <div class="p-5">
        <div class="relative mb-3">
          <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            v-model="searchQuery"
            type="text"
            :placeholder="tr('ค้นหาจากชื่อหรือรายละเอียด...', 'Search by name or details...')"
            class="h-11 min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-9 text-sm"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            :aria-label="tr('ล้างคำค้นหา', 'Clear search')"
            @click="searchQuery = ''"
          >
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <div class="max-h-80 space-y-2 overflow-y-auto pr-1">
          <div
            v-for="item in filteredItems"
            :key="item.id"
            class="flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors"
            :class="
              item.id === activeId
                ? 'border-emerald-300 bg-emerald-50'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
            "
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <p class="truncate text-sm font-semibold text-slate-800">{{ item.name }}</p>
                <span
                  v-if="item.id === activeId"
                  class="shrink-0 rounded-full bg-primary-700 px-2 py-0.5 text-[10px] font-bold text-white"
                >
                  {{ tr('กำลังใช้งาน', 'Active') }}
                </span>
                <span
                  v-if="item.badgeTh"
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  :class="
                    item.badgeTone === 'emerald'
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-amber-50 text-amber-800'
                  "
                >
                  {{ tr(item.badgeTh, item.badgeEn || item.badgeTh) }}
                </span>
              </div>
              <p v-if="item.meta || item.savedAt" class="mt-0.5 truncate text-xs text-slate-500">
                {{ [item.meta, item.savedAt].filter(Boolean).join(' • ') }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="btn h-9 min-h-9 px-3 py-1.5 text-xs"
                :disabled="busy"
                @click="selectItem(item)"
              >
                {{ tr('เลือกใช้', 'Load') }}
              </button>
              <button
                type="button"
                class="danger-btn inline-flex size-9 cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-600"
                :aria-label="tr(`ลบรายการ ${item.name}`, `Delete ${item.name}`)"
                :disabled="busy"
                @click="requestDelete(item)"
              >
                <Trash2 class="trash-icon size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <p v-if="filteredItems.length === 0" class="py-8 text-center text-sm text-slate-500">
            {{ tr('ไม่พบรายการที่ตรงกับคำค้นหา', 'No saved items match your search') }}
          </p>
        </div>
      </div>
    </dialog>

    <ActionModal ref="confirmModal" />
  </section>
</template>
