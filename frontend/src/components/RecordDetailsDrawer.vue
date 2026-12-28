<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Eye, X } from 'lucide-vue-next'
import { tr } from '../lib/preferences'

const INITIAL_LIST_LIMIT = 8

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  details: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['close'])

const closeBtnRef = ref(null)
const expandedLists = ref({})

function isListExpanded(idx) {
  return Boolean(expandedLists.value[idx])
}

function toggleListExpand(idx) {
  expandedLists.value = {
    ...expandedLists.value,
    [idx]: !expandedLists.value[idx],
  }
}

function visibleListItems(list, idx) {
  const items = Array.isArray(list?.items) ? list.items : []
  if (isListExpanded(idx) || items.length <= INITIAL_LIST_LIMIT) return items
  return items.slice(0, INITIAL_LIST_LIMIT)
}

function handleKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    event.stopPropagation()
    emit('close')
  }
}

watch(
  () => [props.open, props.details],
  ([isOpen]) => {
    expandedLists.value = {}
    if (isOpen) {
      nextTick(() => closeBtnRef.value?.focus?.())
    }
  },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Transition name="details-drawer-fade">
    <div
      v-if="open && details"
      class="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-details-title"
    >
      <!-- Backdrop -->
      <div
        class="fixed inset-0 bg-slate-950/45"
        aria-hidden="true"
        @click="emit('close')"
      />

      <!-- Strictly Read-Only Panel (Full-screen on mobile, right side drawer on desktop) -->
      <aside class="record-details-panel relative z-10 flex h-full w-full flex-col bg-white shadow-2xl sm:max-w-md sm:border-l sm:border-slate-200">
        <!-- Header -->
        <header class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-semibold text-primary-700">
                {{ tr(`รายละเอียด${details.tableLabel}`, `${details.tableLabel} Details`) }}
              </span>
              <span class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                <Eye class="size-3" aria-hidden="true" />
                <span>{{ tr('ดูอย่างเดียว', 'Read-only') }}</span>
              </span>
            </div>
            <h2 id="record-details-title" class="break-words text-lg font-bold leading-snug text-slate-900">
              {{ details.title }}
            </h2>
            <p v-if="details.subtitle" class="break-words text-xs text-slate-500">
              {{ details.subtitle }}
            </p>
          </div>

          <button
            ref="closeBtnRef"
            type="button"
            class="record-drawer-close-btn inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-red-600 bg-red-600 text-white shadow-xs transition-colors hover:border-red-700 hover:bg-red-700 focus-visible:outline-red-600"
            :aria-label="tr('ปิดหน้ารายละเอียด', 'Close details')"
            @click="emit('close')"
          >
            <X class="size-5 stroke-[2.5]" aria-hidden="true" />
          </button>
        </header>

        <!-- Scrollable Read-Only Content -->
        <div class="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <!-- Related Summary Stats Strip -->
          <section v-if="details.stats?.length" :aria-label="tr('ข้อมูลสรุป', 'Summary metrics')">
            <div class="grid grid-cols-2 gap-2.5">
              <div
                v-for="stat in details.stats"
                :key="stat.label"
                class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
              >
                <p class="text-[11px] font-medium text-slate-500">{{ stat.label }}</p>
                <p class="mt-0.5 break-words text-sm font-bold tabular-nums text-slate-900">{{ stat.value }}</p>
              </div>
            </div>
          </section>

          <!-- General Record Fields (Semantic <dl>, zero inputs) -->
          <section class="space-y-2.5">
            <h3 class="text-xs font-bold tracking-wide text-slate-500">
              {{ tr('ข้อมูลทั่วไป', 'General Information') }}
            </h3>
            <dl class="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              <div
                v-for="field in details.generalFields"
                :key="field.key"
                class="grid grid-cols-[minmax(112px,40%)_minmax(0,1fr)] gap-3 px-3.5 py-2.5 text-xs"
              >
                <dt class="font-medium text-slate-500">{{ field.label }}</dt>
                <dd class="break-words font-semibold text-slate-900">{{ field.value }}</dd>
              </div>
            </dl>
          </section>

          <!-- Related Academic Information -->
          <section
            v-for="(list, idx) in details.relatedLists"
            :key="list.title"
            class="space-y-2"
          >
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-xs font-bold tracking-wide text-slate-500">{{ list.title }}</h3>
              <span class="text-[11px] font-semibold tabular-nums text-slate-500">
                {{ list.items.length.toLocaleString() }}
              </span>
            </div>

            <div v-if="list.items.length === 0" class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-500">
              {{ list.emptyText }}
            </div>

            <div v-else class="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <ul class="divide-y divide-slate-100">
                <li
                  v-for="(item, iIdx) in visibleListItems(list, idx)"
                  :key="iIdx"
                  class="px-3.5 py-2.5 text-xs"
                >
                  <p class="break-words font-semibold text-slate-900">{{ item.primary }}</p>
                  <p v-if="item.secondary" class="mt-0.5 break-words text-[11px] text-slate-500">
                    {{ item.secondary }}
                  </p>
                </li>
              </ul>

              <button
                v-if="list.items.length > INITIAL_LIST_LIMIT"
                type="button"
                class="flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 border-t border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-primary-700 hover:bg-emerald-50"
                @click="toggleListExpand(idx)"
              >
                <template v-if="isListExpanded(idx)">
                  <ChevronUp class="size-3.5" aria-hidden="true" />
                  <span>{{ tr('แสดงน้อยลง', 'Show less') }}</span>
                </template>
                <template v-else>
                  <ChevronDown class="size-3.5" aria-hidden="true" />
                  <span>{{ tr(`ดูทั้งหมด (${list.items.length.toLocaleString()} รายการ)`, `Show all (${list.items.length.toLocaleString()})`) }}</span>
                </template>
              </button>
            </div>
          </section>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style>
.details-drawer-fade-enter-active,
.details-drawer-fade-leave-active {
  transition: opacity 160ms ease;
}

.details-drawer-fade-enter-from,
.details-drawer-fade-leave-to {
  opacity: 0;
}

.record-drawer-close-btn,
:root[data-theme="dark"] .record-drawer-close-btn {
  background-color: #dc2626 !important;
  border-color: #dc2626 !important;
  color: #ffffff !important;
}

.record-drawer-close-btn:hover,
:root[data-theme="dark"] .record-drawer-close-btn:hover {
  background-color: #b91c1c !important;
  border-color: #b91c1c !important;
  color: #ffffff !important;
}

@media (prefers-reduced-motion: reduce) {
  .details-drawer-fade-enter-active,
  .details-drawer-fade-leave-active {
    transition: none !important;
  }
}
</style>
