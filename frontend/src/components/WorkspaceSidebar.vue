<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileUp,
  LayoutDashboard,
  ListChecks,
  Loader2,
  LogOut,
  X,
} from 'lucide-vue-next'
import { tr } from '../lib/preferences'
import { useAuth } from '../stores/auth'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'

const props = defineProps({
  collapsed: {
    type: Boolean,
    default: false,
  },
  mobile: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['toggle-collapse', 'close-mobile', 'request-logout', 'navigate'])

const route = useRoute()
const auth = useAuth()
const dataset = useDatasetStore()
const schedule = useScheduleStore()

const toggleBtnRef = ref(null)
const closeBtnRef = ref(null)
const accountTriggerRef = ref(null)
const accountMenuRef = ref(null)
const logoutItemRef = ref(null)

const accountMenuOpen = ref(false)
const tooltip = ref(null) // { text, top }

const isCompact = computed(() => !props.mobile && props.collapsed)

function pluralIssuesEn(count) {
  return count === 1 ? '1 issue to fix' : `${count} issues to fix`
}

function isRouteCurrent(path) {
  if (path === '/') return route.path === '/'
  return route.path === path || route.path.startsWith(`${path}/`)
}

// Shared reactive workflow indicators derived strictly from Pinia stores (never from route visits)
const uploadIndicator = computed(() => {
  const count = dataset.loadedCount
  if (dataset.allTablesLoaded) {
    return {
      kind: 'check',
      srText: tr('นำเข้าข้อมูลครบ 9/9 ตารางแล้ว', 'All 9/9 tables imported'),
    }
  }
  if (count > 0) {
    return {
      kind: 'progress',
      text: `${count}/9`,
      srText: tr(`นำเข้าแล้ว ${count} จาก 9 ตาราง`, `${count} of 9 tables imported`),
    }
  }
  return null
})

const validateIndicator = computed(() => {
  const st = dataset.validationState?.status || 'unchecked'
  if (st === 'issues') {
    const count = Array.isArray(dataset.validationState?.errors)
      ? dataset.validationState.errors.length
      : 0
    if (count > 0) {
      return {
        kind: 'issues',
        count,
        text: count > 99 ? '99+' : String(count),
        srText: tr(`ต้องแก้ ${count} จุด`, pluralIssuesEn(count)),
      }
    }
  }
  if (st === 'passed') {
    return {
      kind: 'check',
      srText: tr('ตรวจข้อมูลผ่านแล้ว', 'Data checks passed'),
    }
  }
  if (dataset.hasAnyData) {
    return {
      kind: 'none',
      srText: tr('ยังไม่ได้ตรวจข้อมูล', 'Data not checked yet'),
    }
  }
  return null
})

const generateIndicator = computed(() => {
  const job = schedule.jobStatus
  if (job === 'running') {
    return {
      kind: 'running',
      srText: tr('กำลังจัดตารางอัตโนมัติ', 'Generating schedule'),
    }
  }
  if (job === 'failed') {
    return {
      kind: 'warn',
      srText: tr('จัดตารางไม่สำเร็จ', 'Schedule generation failed'),
    }
  }
  if (job === 'cancelled') {
    return {
      kind: 'muted',
      srText: tr('ยกเลิกการจัดตารางแล้ว', 'Schedule generation canceled'),
    }
  }
  if (schedule.hasValidResult) {
    const status = String(schedule.activeSchedule?.status || '').toUpperCase()
    if (status === 'PARTIAL') {
      return {
        kind: 'warn',
        srText: tr('จัดตารางได้บางส่วน', 'Partial schedule'),
      }
    }
    if (!schedule.rulesChangedSinceRun && schedule.activeSchedule?.configSignature) {
      return {
        kind: 'check',
        srText: tr('จัดตารางสำเร็จแล้ว', 'Schedule generated'),
      }
    }
  }
  return null
})

const timetableIndicator = computed(() => {
  if (schedule.hasValidResult && schedule.rulesChangedSinceRun) {
    return {
      kind: 'stale',
      srText: tr('ข้อมูลหรือเงื่อนไขเปลี่ยนหลังจัดตารางครั้งล่าสุด', 'Data or rules changed since the last run'),
    }
  }
  return null
})

const exportIndicator = computed(() => {
  if (schedule.hasValidResult && schedule.activeSchedule?.audit && schedule.activeSchedule.audit.valid === false) {
    return {
      kind: 'warn',
      srText: tr('ตารางยังมีข้อขัดแย้งก่อนส่งออก', 'Schedule has conflicts to review'),
    }
  }
  return null
})

// Single shared navigation definition for desktop & mobile (Section 3 — no step-number prefixes)
const topNavItem = computed(() => ({
  to: '/',
  label: tr('ภาพรวม', 'Overview'),
  icon: LayoutDashboard,
  indicator: null,
}))

const workflowItems = computed(() => [
  {
    to: '/upload',
    label: tr('นำเข้าข้อมูล', 'Import data'),
    icon: FileUp,
    indicator: uploadIndicator.value,
  },
  {
    to: '/validate',
    label: tr('ตรวจสอบข้อมูล', 'Check data'),
    icon: ListChecks,
    indicator: validateIndicator.value,
  },
  {
    to: '/generate',
    label: tr('จัดตารางอัตโนมัติ', 'Generate schedule'),
    icon: CalendarPlus,
    indicator: generateIndicator.value,
  },
  {
    to: '/timetable',
    label: tr('ดูและแก้ตาราง', 'View & edit'),
    icon: CalendarDays,
    indicator: timetableIndicator.value,
  },
  {
    to: '/export',
    label: tr('ส่งออกเอกสาร', 'Export'),
    icon: Download,
    indicator: exportIndicator.value,
  },
  {
    to: '/summary',
    label: tr('สรุปและจัดการข้อมูล', 'Data & summary'),
    icon: Database,
    indicator: null,
  },
])

const guideNavItem = computed(() => ({
  to: '/guide',
  label: tr('คู่มือการใช้งาน', 'User guide'),
  icon: BookOpen,
  indicator: null,
}))

function getLinkAriaLabel(item) {
  if (item.indicator?.srText) {
    return `${item.label}, ${item.indicator.srText}`
  }
  return item.label
}

function getTooltipText(item) {
  if (item.indicator?.srText && item.indicator.kind !== 'none') {
    return `${item.label} · ${item.indicator.srText}`
  }
  return item.label
}

// Polite live announcement only on meaningful validation/schedule status changes
const politeAnnouncement = ref('')
watch(
  () => [
    dataset.validationState?.status,
    dataset.validationState?.errors?.length || 0,
    schedule.jobStatus,
    schedule.rulesChangedSinceRun,
  ],
  ([valStatus, errCount, job, stale], prev) => {
    if (!prev) return
    const [prevVal, prevErr, prevJob, prevStale] = prev
    if (valStatus !== prevVal || (valStatus === 'issues' && errCount !== prevErr)) {
      if (valStatus === 'issues' && errCount > 0) {
        politeAnnouncement.value = tr(`ตรวจสอบข้อมูลแล้ว ต้องแก้ ${errCount} จุด`, `Data checked: ${pluralIssuesEn(errCount)}`)
      } else if (valStatus === 'passed') {
        politeAnnouncement.value = tr('ตรวจข้อมูลผ่านแล้ว', 'Data checks passed')
      }
      return
    }
    if (job !== prevJob) {
      if (job === 'running') politeAnnouncement.value = tr('กำลังจัดตารางอัตโนมัติ', 'Generating schedule')
      else if (job === 'failed') politeAnnouncement.value = tr('จัดตารางไม่สำเร็จ', 'Schedule generation failed')
      else if (job === 'cancelled') politeAnnouncement.value = tr('ยกเลิกการจัดตารางแล้ว', 'Schedule generation canceled')
      else if (job === 'succeeded' && schedule.hasValidResult) {
        const partial = String(schedule.activeSchedule?.status || '').toUpperCase() === 'PARTIAL'
        politeAnnouncement.value = partial
          ? tr('จัดตารางได้บางส่วน', 'Partial schedule generated')
          : tr('จัดตารางสอนเรียบร้อยแล้ว', 'Schedule generated')
      }
      return
    }
    if (stale && !prevStale && schedule.hasValidResult) {
      politeAnnouncement.value = tr(
        'ข้อมูลหรือเงื่อนไขเปลี่ยนหลังจัดตารางครั้งล่าสุด',
        'Data or rules changed since the last run.',
      )
    }
  },
)

// Account display name & fallback initials avatar
const accountDisplayName = computed(
  () => auth.user?.displayName || auth.user?.email || tr('บัญชีผู้ใช้', 'Account'),
)
const accountEmail = computed(() => auth.user?.email || '')
const accountInitials = computed(() => {
  const source = String(accountDisplayName.value || '').trim()
  if (!source) return 'U'
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
})

// Collapsed-rail fixed tooltip positioning (avoids clipping on vertically scrollable rails)
function showTooltip(event, text) {
  if (!isCompact.value) return
  const target = event?.currentTarget
  if (!target?.getBoundingClientRect) return
  const rect = target.getBoundingClientRect()
  tooltip.value = {
    text,
    top: Math.round(rect.top + rect.height / 2),
  }
}

function hideTooltip() {
  tooltip.value = null
}

function handleToggleClick() {
  hideTooltip()
  accountMenuOpen.value = false
  emit('toggle-collapse')
  // Preserve focus explicitly on the toggle button (Section 4)
  nextTick(() => toggleBtnRef.value?.focus())
}

function toggleAccountMenu() {
  hideTooltip()
  accountMenuOpen.value = !accountMenuOpen.value
  if (accountMenuOpen.value) {
    nextTick(() => logoutItemRef.value?.focus())
  }
}

function closeAccountMenu(restoreFocus = false) {
  if (!accountMenuOpen.value) return false
  accountMenuOpen.value = false
  if (restoreFocus) {
    nextTick(() => accountTriggerRef.value?.focus())
  }
  return true
}

function handleTriggerLogout() {
  accountMenuOpen.value = false
  emit('request-logout', accountTriggerRef.value)
}

function handleNavClick(path) {
  hideTooltip()
  accountMenuOpen.value = false
  emit('navigate', path)
}

function handleGlobalPointerDown(event) {
  if (!accountMenuOpen.value) return
  const target = event.target
  if (accountMenuRef.value?.contains(target) || accountTriggerRef.value?.contains(target)) {
    return
  }
  accountMenuOpen.value = false
}

function handleGlobalKeydown(event) {
  if (event.key === 'Escape' && accountMenuOpen.value) {
    event.stopPropagation()
    closeAccountMenu(true)
  }
}

watch(
  () => route.fullPath,
  () => {
    accountMenuOpen.value = false
    hideTooltip()
  },
)

watch(isCompact, (compact) => {
  if (!compact) hideTooltip()
})

onMounted(() => {
  document.addEventListener('pointerdown', handleGlobalPointerDown)
  window.addEventListener('keydown', handleGlobalKeydown, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleGlobalPointerDown)
  window.removeEventListener('keydown', handleGlobalKeydown, true)
})

defineExpose({
  focusInitial: () => closeBtnRef.value?.focus(),
  focusAccountTrigger: () => accountTriggerRef.value?.focus(),
  closeAccountMenu,
  isAccountMenuOpen: () => accountMenuOpen.value,
})
</script>

<template>
  <div class="ws-rail flex h-full flex-col select-none">
    <!-- Top Brand & Explicit Collapse Toggle (Desktop 64px header) / Close Button (Mobile) -->
    <div
      class="ws-rail-header flex h-16 shrink-0 items-center"
      :class="isCompact ? 'justify-center px-2' : 'justify-between gap-2 px-3'"
    >
      <RouterLink v-if="!isCompact" v-slot="{ href, navigate }" custom to="/">
        <a
          :href="href"
          class="ws-brand-link flex min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5"
          :aria-label="tr('หน้าภาพรวม ระบบจัดตารางสอนอาชีวศึกษา', 'Overview — Vocational Timetable Scheduler')"
          @click="(e) => { navigate(e); handleNavClick('/') }"
        >
          <span class="ws-brand-mark flex size-8 shrink-0 items-center justify-center rounded-lg" aria-hidden="true">
            <CalendarDays class="size-[18px]" />
          </span>
          <span class="truncate text-[14px] font-semibold tracking-tight text-[#E1F0EB]">
            {{ tr('จัดตารางสอน AI', 'AI Scheduler') }}
          </span>
        </a>
      </RouterLink>

      <!-- Persistent Desktop Collapse/Expand Toggle (never unmounts so focus stays on toggle) -->
      <button
        v-if="!mobile"
        ref="toggleBtnRef"
        type="button"
        class="ws-icon-btn inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-[9px]"
        :aria-expanded="!collapsed"
        :aria-label="collapsed ? tr('ขยายเมนู', 'Expand menu') : tr('ย่อเมนู', 'Collapse menu')"
        :title="collapsed ? tr('ขยายเมนู', 'Expand menu') : tr('ย่อเมนู', 'Collapse menu')"
        @click="handleToggleClick"
        @mouseenter="showTooltip($event, collapsed ? tr('ขยายเมนู', 'Expand menu') : tr('ย่อเมนู', 'Collapse menu'))"
        @mouseleave="hideTooltip"
        @focus="showTooltip($event, collapsed ? tr('ขยายเมนู', 'Expand menu') : tr('ย่อเมนู', 'Collapse menu'))"
        @blur="hideTooltip"
      >
        <ChevronRight v-if="collapsed" class="size-[19px]" aria-hidden="true" />
        <ChevronLeft v-else class="size-[19px]" aria-hidden="true" />
      </button>

      <!-- Mobile Drawer Close Button (44px touch target) -->
      <button
        v-else
        ref="closeBtnRef"
        type="button"
        class="ws-icon-btn inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[9px]"
        :aria-label="tr('ปิดเมนูนำทาง', 'Close navigation menu')"
        @click="emit('close-mobile')"
      >
        <X class="size-5" aria-hidden="true" />
      </button>
    </div>

    <!-- Scrollable Navigation Area -->
    <nav
      class="ws-nav flex-1 overflow-y-auto px-[11px] py-2"
      :aria-label="tr('เมนูหลัก', 'Main navigation')"
    >
      <!-- Top: Overview -->
      <ul class="space-y-1">
        <li>
          <RouterLink
            :to="topNavItem.to"
            class="ws-nav-item"
            :class="{
              'ws-nav-active': isRouteCurrent(topNavItem.to),
              'ws-nav-compact': isCompact,
            }"
            :aria-current="isRouteCurrent(topNavItem.to) ? 'page' : undefined"
            :aria-label="getLinkAriaLabel(topNavItem)"
            @click="handleNavClick(topNavItem.to)"
            @mouseenter="showTooltip($event, getTooltipText(topNavItem))"
            @mouseleave="hideTooltip"
            @focus="showTooltip($event, getTooltipText(topNavItem))"
            @blur="hideTooltip"
          >
            <component :is="topNavItem.icon" class="ws-nav-icon size-[19px] shrink-0" aria-hidden="true" />
            <span v-if="!isCompact" class="ws-nav-label truncate">{{ topNavItem.label }}</span>
          </RouterLink>
        </li>
      </ul>

      <!-- Workflow Group Heading -->
      <div class="mt-4">
        <p
          v-if="!isCompact"
          class="ws-group-heading px-2.5 pb-1.5 text-[12px] font-medium tracking-wide"
        >
          {{ tr('ขั้นตอนการจัดตาราง', 'Scheduling') }}
        </p>
        <div v-else class="ws-divider mx-2 my-2" aria-hidden="true" />

        <ul class="space-y-1">
          <li v-for="item in workflowItems" :key="item.to">
            <RouterLink
              :to="item.to"
              class="ws-nav-item"
              :class="{
                'ws-nav-active': isRouteCurrent(item.to),
                'ws-nav-compact': isCompact,
              }"
              :aria-current="isRouteCurrent(item.to) ? 'page' : undefined"
              :aria-label="getLinkAriaLabel(item)"
              @click="handleNavClick(item.to)"
              @mouseenter="showTooltip($event, getTooltipText(item))"
              @mouseleave="hideTooltip"
              @focus="showTooltip($event, getTooltipText(item))"
              @blur="hideTooltip"
            >
              <component :is="item.icon" class="ws-nav-icon size-[19px] shrink-0" aria-hidden="true" />
              <span v-if="!isCompact" class="ws-nav-label min-w-0 flex-1 truncate">{{ item.label }}</span>

              <!-- Expanded Status Indicators -->
              <template v-if="!isCompact && item.indicator">
                <span
                  v-if="item.indicator.kind === 'issues'"
                  class="ws-badge-amber shrink-0 tabular-nums"
                  aria-hidden="true"
                >
                  {{ item.indicator.text }}
                </span>
                <span
                  v-else-if="item.indicator.kind === 'progress'"
                  class="ws-badge-progress shrink-0 tabular-nums"
                  aria-hidden="true"
                >
                  {{ item.indicator.text }}
                </span>
                <Check
                  v-else-if="item.indicator.kind === 'check'"
                  class="ws-check-icon size-4 shrink-0 stroke-[2.5]"
                  aria-hidden="true"
                />
                <Loader2
                  v-else-if="item.indicator.kind === 'running'"
                  class="size-4 shrink-0 animate-spin opacity-90"
                  aria-hidden="true"
                />
                <AlertTriangle
                  v-else-if="item.indicator.kind === 'warn'"
                  class="ws-warn-icon size-4 shrink-0"
                  aria-hidden="true"
                />
                <span
                  v-else-if="item.indicator.kind === 'stale'"
                  class="ws-stale-dot shrink-0"
                  aria-hidden="true"
                />
              </template>

              <!-- Collapsed Rail Compact Indicators (preserves issue count & key status) -->
              <template v-if="isCompact && item.indicator">
                <span
                  v-if="item.indicator.kind === 'issues'"
                  class="ws-compact-amber tabular-nums"
                  aria-hidden="true"
                >
                  {{ item.indicator.text }}
                </span>
                <span
                  v-else-if="item.indicator.kind === 'check'"
                  class="ws-compact-check"
                  aria-hidden="true"
                >
                  <Check class="size-2.5 stroke-[3]" />
                </span>
                <span
                  v-else-if="item.indicator.kind === 'running'"
                  class="ws-compact-dot ws-compact-dot-running"
                  aria-hidden="true"
                />
                <span
                  v-else-if="item.indicator.kind === 'warn' || item.indicator.kind === 'stale'"
                  class="ws-compact-dot ws-compact-dot-amber"
                  aria-hidden="true"
                />
              </template>
            </RouterLink>
          </li>
        </ul>
      </div>
    </nav>

    <!-- Bottom Section: User Guide + Divider + Account Menu -->
    <div class="shrink-0 px-[11px] pb-3 pt-1">
      <ul class="space-y-1">
        <li>
          <RouterLink
            :to="guideNavItem.to"
            class="ws-nav-item"
            :class="{
              'ws-nav-active': isRouteCurrent(guideNavItem.to),
              'ws-nav-compact': isCompact,
            }"
            :aria-current="isRouteCurrent(guideNavItem.to) ? 'page' : undefined"
            :aria-label="getLinkAriaLabel(guideNavItem)"
            @click="handleNavClick(guideNavItem.to)"
            @mouseenter="showTooltip($event, getTooltipText(guideNavItem))"
            @mouseleave="hideTooltip"
            @focus="showTooltip($event, getTooltipText(guideNavItem))"
            @blur="hideTooltip"
          >
            <component :is="guideNavItem.icon" class="ws-nav-icon size-[19px] shrink-0" aria-hidden="true" />
            <span v-if="!isCompact" class="ws-nav-label truncate">{{ guideNavItem.label }}</span>
          </RouterLink>
        </li>
      </ul>

      <div class="ws-divider my-2.5" role="separator" />

      <!-- Account Trigger & Menu -->
      <div class="relative">
        <div
          v-if="accountMenuOpen"
          ref="accountMenuRef"
          role="menu"
          :aria-label="tr('เมนูบัญชีผู้ใช้', 'Account menu')"
          class="ws-account-menu"
          :class="isCompact ? 'ws-account-menu-rail' : 'ws-account-menu-inline'"
        >
          <div class="border-b border-white/15 px-3 py-2.5">
            <p class="truncate text-xs font-semibold text-[#E1F0EB]">{{ accountDisplayName }}</p>
            <p v-if="accountEmail" class="mt-0.5 truncate text-[11px] text-[#BAD9CD]">{{ accountEmail }}</p>
          </div>
          <div class="p-1.5">
            <button
              ref="logoutItemRef"
              type="button"
              role="menuitem"
              class="ws-account-signout flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium"
              @click="handleTriggerLogout"
            >
              <LogOut class="size-4 shrink-0" aria-hidden="true" />
              <span>{{ tr('ออกจากระบบ', 'Sign out') }}</span>
            </button>
          </div>
        </div>

        <button
          ref="accountTriggerRef"
          type="button"
          class="ws-account-trigger"
          :class="{ 'ws-account-trigger-compact': isCompact }"
          aria-haspopup="menu"
          :aria-expanded="accountMenuOpen"
          :aria-label="tr(`บัญชีผู้ใช้: ${accountDisplayName}`, `Account: ${accountDisplayName}`)"
          @click="toggleAccountMenu"
          @mouseenter="showTooltip($event, accountDisplayName)"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, accountDisplayName)"
          @blur="hideTooltip"
        >
          <span class="ws-avatar flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold" aria-hidden="true">
            {{ accountInitials }}
          </span>
          <span v-if="!isCompact" class="min-w-0 flex-1 text-left">
            <span class="block truncate text-[14px] font-medium text-[#E1F0EB]">
              {{ accountDisplayName }}
            </span>
          </span>
          <ChevronDown
            v-if="!isCompact"
            class="size-4 shrink-0 text-[#BAD9CD] transition-transform duration-150"
            :class="{ 'rotate-180': accountMenuOpen }"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>

    <!-- Polite Status Announcements (SR only) -->
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {{ politeAnnouncement }}
    </div>

    <!-- Fixed Tooltip for Collapsed Rail (never clipped by nav scroll container) -->
    <div
      v-if="isCompact && tooltip"
      role="tooltip"
      class="ws-rail-tooltip"
      :style="{ top: `${tooltip.top}px` }"
    >
      {{ tooltip.text }}
    </div>
  </div>
</template>

<!-- Unscoped rules scoped tightly under .ws-rail to support light/dark cleanly (AGENTS.md Rule 1) -->
<style>
.ws-rail {
  background-color: #094a40;
  color: #e1f0eb;
}

:root[data-theme="dark"] .ws-rail {
  background-color: #0b372f;
  color: #e1f0eb;
}

.ws-rail .ws-brand-mark {
  background-color: rgba(189, 246, 217, 0.14);
  color: #bdf6d9;
}

.ws-rail .ws-brand-link:hover {
  background-color: rgba(255, 255, 255, 0.08);
}

.ws-rail .ws-brand-link:focus-visible,
.ws-rail .ws-icon-btn:focus-visible,
.ws-rail .ws-nav-item:focus-visible,
.ws-rail .ws-account-trigger:focus-visible,
.ws-rail .ws-account-signout:focus-visible {
  outline: 2px solid #bdf6d9;
  outline-offset: 2px;
}

.ws-rail .ws-icon-btn {
  color: #bad9cd;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.ws-rail .ws-icon-btn:hover {
  background-color: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.ws-rail .ws-group-heading {
  color: #bad9cd;
}

.ws-rail .ws-divider {
  height: 1px;
  background-color: rgba(225, 240, 235, 0.16);
}

.ws-rail .ws-nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 45px;
  padding: 0 11px;
  border-radius: 9px;
  color: #e1f0eb;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.3;
  text-decoration: none;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.ws-rail .ws-nav-item.ws-nav-compact {
  justify-content: center;
  padding: 0;
}

.ws-rail .ws-nav-item:hover:not(.ws-nav-active) {
  background-color: rgba(255, 255, 255, 0.09);
  color: #ffffff;
}

.ws-rail .ws-nav-item.ws-nav-active,
.ws-rail .ws-nav-item.ws-nav-active:hover,
.ws-rail .ws-nav-item.ws-nav-active:focus-visible {
  background-color: #bdf6d9;
  color: #083e33;
  font-weight: 600;
}

/* Status Indicators */
.ws-rail .ws-badge-amber {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 9999px;
  background-color: #ffdc99;
  color: #5d3602;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

.ws-rail .ws-badge-progress {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 21px;
  padding: 0 6px;
  border-radius: 9999px;
  background-color: rgba(225, 240, 235, 0.15);
  color: #e1f0eb;
  font-size: 11px;
  font-weight: 600;
}

.ws-rail .ws-nav-active .ws-badge-progress {
  background-color: rgba(8, 62, 51, 0.14);
  color: #083e33;
}

.ws-rail .ws-check-icon {
  color: #86efac;
}

.ws-rail .ws-nav-active .ws-check-icon {
  color: #083e33;
}

.ws-rail .ws-warn-icon {
  color: #ffdc99;
}

.ws-rail .ws-nav-active .ws-warn-icon {
  color: #5d3602;
}

.ws-rail .ws-stale-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background-color: #ffdc99;
}

.ws-rail .ws-nav-active .ws-stale-dot {
  background-color: #92400e;
}

/* Compact Collapsed Rail Indicators */
.ws-rail .ws-compact-amber {
  position: absolute;
  top: 4px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 9999px;
  background-color: #ffdc99;
  color: #5d3602;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}

.ws-rail .ws-compact-check {
  position: absolute;
  top: 5px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border-radius: 9999px;
  background-color: #bdf6d9;
  color: #083e33;
}

.ws-rail .ws-nav-active .ws-compact-check {
  background-color: #083e33;
  color: #bdf6d9;
}

.ws-rail .ws-compact-dot {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 8px;
  height: 8px;
  border-radius: 9999px;
}

.ws-rail .ws-compact-dot-amber {
  background-color: #ffdc99;
}

.ws-rail .ws-nav-active .ws-compact-dot-amber {
  background-color: #92400e;
}

.ws-rail .ws-compact-dot-running {
  background-color: #86efac;
}

/* Account Footer Trigger & Menu */
.ws-rail .ws-account-trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 45px;
  padding: 4px 8px;
  border-radius: 9px;
  cursor: pointer;
  color: #e1f0eb;
  transition: background-color 0.15s ease;
}

.ws-rail .ws-account-trigger.ws-account-trigger-compact {
  justify-content: center;
  padding: 4px;
}

.ws-rail .ws-account-trigger:hover {
  background-color: rgba(255, 255, 255, 0.09);
}

.ws-rail .ws-avatar {
  background-color: rgba(189, 246, 217, 0.18);
  color: #bdf6d9;
  border: 1px solid rgba(189, 246, 217, 0.28);
}

.ws-rail .ws-account-menu {
  position: absolute;
  z-index: 60;
  border-radius: 12px;
  background-color: #06352d;
  border: 1px solid rgba(189, 246, 217, 0.2);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.28);
}

:root[data-theme="dark"] .ws-rail .ws-account-menu {
  background-color: #082822;
}

.ws-rail .ws-account-menu-inline {
  left: 0;
  right: 0;
  bottom: calc(100% + 8px);
}

.ws-rail .ws-account-menu-rail {
  left: calc(100% + 12px);
  bottom: 0;
  width: 224px;
}

.ws-rail .ws-account-signout {
  color: #fecdd3;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.ws-rail .ws-account-signout:hover {
  background-color: rgba(244, 63, 94, 0.22);
  color: #ffffff;
}

/* Collapsed Rail Fixed Tooltip */
.ws-rail-tooltip {
  position: fixed;
  left: 78px;
  z-index: 70;
  transform: translateY(-50%);
  pointer-events: none;
  max-width: 260px;
  padding: 6px 10px;
  border-radius: 8px;
  background-color: #062b25;
  color: #f0fdf4;
  border: 1px solid rgba(189, 246, 217, 0.22);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.24);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
}
</style>
