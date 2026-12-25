<script setup>
import { Moon, Sun } from 'lucide-vue-next'
import { isDark, lang, setLang, toggleTheme, tr } from '../lib/preferences'

defineProps({
  variant: {
    type: String,
    default: 'surface',
    validator: (v) => ['surface', 'sidebar', 'floating'].includes(v),
  },
  compact: {
    type: Boolean,
    default: false,
  },
})
</script>

<template>
  <div
    class="inline-flex items-center gap-2"
    :class="{
      'rounded-xl border border-white/15 bg-emerald-950/80 p-1.5 backdrop-blur-md shadow-lg': variant === 'floating',
      'w-full justify-between rounded-xl border border-white/15 bg-white/10 p-1.5': variant === 'sidebar',
    }"
  >
    <div
      role="group"
      :aria-label="tr('เลือกภาษา', 'Select language')"
      class="inline-flex items-center rounded-lg p-0.5 text-xs font-semibold"
      :class="{
        'border border-slate-200 bg-slate-100': variant === 'surface',
        'bg-black/20 text-emerald-100': variant === 'sidebar' || variant === 'floating',
      }"
    >
      <button
        type="button"
        class="cursor-pointer rounded-md transition-colors"
        :class="[
          compact ? 'px-2 py-1' : 'px-2.5 py-1.5',
          lang === 'th'
            ? variant === 'surface'
              ? 'bg-primary-700 text-white shadow-xs'
              : 'bg-emerald-200 text-green-950 font-bold'
            : variant === 'surface'
              ? 'text-slate-600 hover:text-slate-900'
              : 'text-emerald-100/80 hover:text-white',
        ]"
        :aria-pressed="lang === 'th'"
        @click="setLang('th')"
      >
        ไทย
      </button>
      <button
        type="button"
        class="cursor-pointer rounded-md transition-colors"
        :class="[
          compact ? 'px-2 py-1' : 'px-2.5 py-1.5',
          lang === 'en'
            ? variant === 'surface'
              ? 'bg-primary-700 text-white shadow-xs'
              : 'bg-emerald-200 text-green-950 font-bold'
            : variant === 'surface'
              ? 'text-slate-600 hover:text-slate-900'
              : 'text-emerald-100/80 hover:text-white',
        ]"
        :aria-pressed="lang === 'en'"
        @click="setLang('en')"
      >
        EN
      </button>
    </div>

    <button
      type="button"
      class="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors"
      :class="[
        compact ? 'size-8' : 'h-8 px-2.5',
        variant === 'surface'
          ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          : 'border border-white/15 bg-white/10 text-emerald-50 hover:bg-white/20',
      ]"
      :aria-pressed="isDark"
      :aria-label="isDark ? tr('สลับเป็นโหมดสว่าง', 'Switch to light mode') : tr('สลับเป็นโหมดมืด', 'Switch to dark mode')"
      @click="toggleTheme"
    >
      <Sun v-if="isDark" class="size-4" />
      <Moon v-else class="size-4" />
      <span v-if="!compact" class="hidden sm:inline">
        {{ isDark ? tr('สว่าง', 'Light') : tr('มืด', 'Dark') }}
      </span>
    </button>
  </div>
</template>
