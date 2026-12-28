<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Loader2,
  Play,
  Sparkles,
  Upload,
} from 'lucide-vue-next'
import { tr } from '../../lib/preferences'
import { SAMPLE_CATALOG } from '../../mocks/sampleDataset'

const props = defineProps({
  status: {
    type: Object,
    required: true,
  },
  loadingSample: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['focus-datasets', 'load-sample'])

const showSamples = ref(false)

const bannerThemeClass = computed(() => {
  if (props.status?.tone === 'red') return 'dash-banner-red'
  if (props.status?.tone === 'amber') return 'dash-banner-amber'
  return 'dash-banner-emerald'
})

const primaryIcon = computed(() => {
  const s = props.status?.state
  if (s === 'A' || s === 'C') return Upload
  if (s === 'B') return FolderOpen
  if (s === 'D' || s === 'H') return AlertTriangle
  if (s === 'F') return Loader2
  if (s === 'G') return CalendarDays
  return Play
})

function handlePrimaryClick() {
  if (props.status?.primaryAction?.action === 'focus-datasets') {
    emit('focus-datasets')
  }
}

function handleSecondaryAction(act) {
  if (act.action === 'toggle-samples') {
    showSamples.value = !showSamples.value
  } else if (act.action === 'focus-datasets') {
    emit('focus-datasets')
  }
}

function secondaryIcon(act) {
  if (act.to === '/guide') return BookOpen
  if (act.to === '/export') return Download
  if (act.to === '/upload') return Upload
  if (act.action === 'toggle-samples') return Sparkles
  return null
}
</script>

<template>
  <section
    class="dash-banner relative overflow-hidden rounded-[18px] p-6 text-white sm:p-7 lg:p-8"
    :class="bannerThemeClass"
    aria-live="polite"
  >
    <!-- Subtle geometric background accents (non-distracting, lightweight SVG) -->
    <svg
      class="pointer-events-none absolute inset-0 h-full w-full opacity-20"
      aria-hidden="true"
      preserveAspectRatio="none"
      viewBox="0 0 800 260"
    >
      <circle cx="715" cy="40" r="150" fill="none" stroke="currentColor" stroke-width="1" opacity="0.35" />
      <circle cx="745" cy="220" r="110" fill="none" stroke="currentColor" stroke-width="1" opacity="0.25" />
      <path d="M520 0 L520 260 M600 0 L600 260 M680 0 L680 260" stroke="currentColor" stroke-width="0.75" opacity="0.16" />
      <path d="M480 65 L800 65 M480 130 L800 130 M480 195 L800 195" stroke="currentColor" stroke-width="0.75" opacity="0.16" />
    </svg>

    <div class="relative z-10 flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
      <!-- Left Content -->
      <div class="min-w-0 flex-1 space-y-3.5">
        <!-- Context Pill (Dataset name · vN in States C–H when present) -->
        <div v-if="status.contextLine" class="flex flex-wrap items-center gap-2">
          <span
            class="inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-white/25 bg-white/12 px-3 py-0.5 text-xs font-semibold tracking-wide text-white"
          >
            <span
              class="size-1.5 shrink-0 rounded-full"
              :class="status.isRunning ? 'animate-pulse bg-emerald-200' : 'bg-emerald-200'"
              aria-hidden="true"
            />
            <span class="truncate">{{ status.contextLine }}</span>
          </span>
        </div>

        <div class="space-y-1.5">
          <h2 class="dash-banner-title text-[24px] font-bold tracking-tight text-white sm:text-[28px] lg:text-[30px]">
            {{ tr(status.titleTh, status.titleEn) }}
          </h2>
          <p class="dash-banner-desc max-w-xl text-sm leading-relaxed sm:text-[15px]">
            {{ tr(status.descTh, status.descEn) }}
          </p>
        </div>

        <!-- Actions Row -->
        <div class="flex flex-wrap items-center gap-2.5 pt-1">
          <RouterLink
            v-if="status.primaryAction?.kind === 'route'"
            :to="status.primaryAction.to"
            class="hero-primary-btn inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-[#06493F] shadow-sm transition-all hover:bg-[#E6F7F0] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <component
              :is="primaryIcon"
              class="size-4 shrink-0"
              :class="{ 'animate-spin': status.isRunning }"
              aria-hidden="true"
            />
            <span>{{ tr(status.primaryAction.labelTh, status.primaryAction.labelEn) }}</span>
            <ArrowRight class="size-4 shrink-0" aria-hidden="true" />
          </RouterLink>

          <button
            v-else-if="status.primaryAction?.kind === 'action'"
            type="button"
            class="hero-primary-btn inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-[#06493F] shadow-sm transition-all hover:bg-[#E6F7F0] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            @click="handlePrimaryClick"
          >
            <component :is="primaryIcon" class="size-4 shrink-0" aria-hidden="true" />
            <span>{{ tr(status.primaryAction.labelTh, status.primaryAction.labelEn) }}</span>
            <ArrowRight class="size-4 shrink-0" aria-hidden="true" />
          </button>

          <template v-for="(act, idx) in status.secondaryActions || []" :key="idx">
            <RouterLink
              v-if="act.kind === 'route'"
              :to="act.to"
              class="dash-banner-secondary inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:border-white/50 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <component :is="secondaryIcon(act)" v-if="secondaryIcon(act)" class="size-4 shrink-0" aria-hidden="true" />
              <span>{{ tr(act.labelTh, act.labelEn) }}</span>
            </RouterLink>

            <button
              v-else
              type="button"
              class="dash-banner-secondary inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:border-white/50 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              :aria-expanded="act.action === 'toggle-samples' ? showSamples : undefined"
              @click="handleSecondaryAction(act)"
            >
              <span>{{ tr(act.labelTh, act.labelEn) }}</span>
              <ChevronUp v-if="act.action === 'toggle-samples' && showSamples" class="size-4 shrink-0" aria-hidden="true" />
              <ChevronDown v-else-if="act.action === 'toggle-samples'" class="size-4 shrink-0" aria-hidden="true" />
            </button>
          </template>
        </div>

        <!-- Expandable Sample Dataset Picker (State A only) -->
        <div
          v-if="status.state === 'A' && showSamples"
          class="mt-3 grid gap-2.5 rounded-xl border border-white/20 bg-black/15 p-3 sm:grid-cols-2"
        >
          <button
            v-for="sample in SAMPLE_CATALOG"
            :key="sample.id"
            type="button"
            class="cursor-pointer rounded-lg border border-white/20 bg-white/10 px-3.5 py-2.5 text-left transition-colors hover:border-white/45 hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="loadingSample"
            @click="emit('load-sample', sample.id)"
          >
            <span class="block text-xs font-bold text-white">{{ tr(sample.labelTh, sample.labelEn) }}</span>
            <span class="mt-0.5 block text-[11px] text-[#CCF2E5]">{{ tr(sample.descTh, sample.descEn) }}</span>
          </button>
        </div>
      </div>

      <!-- Right Custom Lightweight Timetable SVG Illustration (Hidden on mobile for readability) -->
      <div class="hidden shrink-0 md:block md:w-44 lg:w-56" aria-hidden="true">
        <svg viewBox="0 0 220 154" fill="none" xmlns="http://www.w3.org/2000/svg" class="h-auto w-full drop-shadow-sm">
          <!-- Timetable Frame -->
          <rect x="8" y="14" width="192" height="128" rx="14" fill="#FFFFFF" fill-opacity="0.14" stroke="#FFFFFF" stroke-opacity="0.32" stroke-width="1.5" />
          <!-- Top Bar -->
          <rect x="8" y="14" width="192" height="28" rx="14" fill="#FFFFFF" fill-opacity="0.16" />
          <rect x="8" y="30" width="192" height="12" fill="#FFFFFF" fill-opacity="0.12" />
          <!-- Header Dots & Bar -->
          <circle cx="24" cy="28" r="3.5" fill="#A7F3D0" />
          <circle cx="36" cy="28" r="3.5" fill="#FDE68A" />
          <circle cx="48" cy="28" r="3.5" fill="#FFFFFF" fill-opacity="0.55" />
          <rect x="66" y="24" width="64" height="8" rx="4" fill="#FFFFFF" fill-opacity="0.45" />
          <!-- Weekday Sidebar Column -->
          <rect x="18" y="52" width="22" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.28" />
          <rect x="18" y="72" width="22" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.28" />
          <rect x="18" y="92" width="22" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.28" />
          <rect x="18" y="112" width="22" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.28" />
          <!-- Row 1 Lesson Blocks -->
          <rect x="46" y="52" width="52" height="14" rx="4" fill="#6EE7B7" fill-opacity="0.9" />
          <rect x="104" y="52" width="38" height="14" rx="4" fill="#A7F3D0" fill-opacity="0.72" />
          <rect x="148" y="52" width="42" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.24" />
          <!-- Row 2 Lesson Blocks -->
          <rect x="46" y="72" width="34" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.24" />
          <rect x="86" y="72" width="60" height="14" rx="4" fill="#93C5FD" fill-opacity="0.88" />
          <rect x="152" y="72" width="38" height="14" rx="4" fill="#6EE7B7" fill-opacity="0.85" />
          <!-- Row 3 Lesson Blocks -->
          <rect x="46" y="92" width="68" height="14" rx="4" fill="#FDE68A" fill-opacity="0.88" />
          <rect x="120" y="92" width="36" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.2" />
          <rect x="162" y="92" width="28" height="14" rx="4" fill="#C4B5FD" fill-opacity="0.82" />
          <!-- Row 4 Lesson Blocks -->
          <rect x="46" y="112" width="44" height="14" rx="4" fill="#A7F3D0" fill-opacity="0.78" />
          <rect x="96" y="112" width="52" height="14" rx="4" fill="#6EE7B7" fill-opacity="0.88" />
          <rect x="154" y="112" width="36" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.24" />
          <!-- Status Indicator Badge (Bottom-Right Corner) -->
          <circle
            cx="192"
            cy="128"
            r="20"
            :fill="status.tone === 'amber' ? '#F59E0B' : status.tone === 'red' ? '#EF4444' : '#10B981'"
            stroke="#FFFFFF"
            stroke-width="3"
          />
          <!-- Checkmark for Ready/Emerald, Exclamation for Warning/Error -->
          <path
            v-if="status.tone === 'emerald'"
            d="M184 128.5 L189.5 134 L200.5 122.5"
            stroke="#FFFFFF"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <g v-else>
            <path d="M192 120.5 L192 130.5" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" />
            <circle cx="192" cy="135.5" r="1.8" fill="#FFFFFF" />
          </g>
        </svg>
      </div>
    </div>
  </section>
</template>

<style>
.dash-banner-emerald {
  background: linear-gradient(135deg, #06493f 0%, #00775d 100%);
  box-shadow: 0 6px 20px rgba(6, 73, 63, 0.14);
}

.dash-banner-amber {
  background: linear-gradient(135deg, #78350f 0%, #b45309 100%);
  box-shadow: 0 6px 20px rgba(120, 53, 15, 0.16);
}

.dash-banner-red {
  background: linear-gradient(135deg, #7f1d1d 0%, #b91c1c 100%);
  box-shadow: 0 6px 20px rgba(127, 29, 29, 0.16);
}

.dash-banner-title {
  color: #ffffff !important;
}

.dash-banner-desc {
  color: #d6f5ea;
}

.dash-banner-amber .dash-banner-desc {
  color: #fef3c7;
}

.dash-banner-red .dash-banner-desc {
  color: #fee2e2;
}

:root[data-theme="dark"] .dash-banner-emerald {
  background: linear-gradient(135deg, #053931 0%, #06634e 100%);
  border: 1px solid rgba(52, 211, 153, 0.28);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
}

:root[data-theme="dark"] .dash-banner-amber {
  background: linear-gradient(135deg, #682c0b 0%, #9a4408 100%);
  border: 1px solid rgba(251, 191, 36, 0.34);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
}

:root[data-theme="dark"] .dash-banner-red {
  background: linear-gradient(135deg, #6b1515 0%, #991b1b 100%);
  border: 1px solid rgba(248, 113, 113, 0.34);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
}
</style>
