<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { AlertTriangle, CalendarDays, Menu } from 'lucide-vue-next'
import PreferenceControls from './components/PreferenceControls.vue'
import WorkspaceSidebar from './components/WorkspaceSidebar.vue'
import { tr } from './lib/preferences'
import { useAuth } from './stores/auth'
import { useDatasetStore } from './stores/dataset'
import { useScheduleStore } from './stores/schedule'

const SIDEBAR_COLLAPSED_KEY = 'vais-sidebar-collapsed'
const DESKTOP_MEDIA_QUERY = '(min-width: 768px)'

const route = useRoute()
const router = useRouter()
const auth = useAuth()
const dataset = useDatasetStore()
const schedule = useScheduleStore()

function readCollapsedPreference() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function writeCollapsedPreference(value) {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, value ? '1' : '0')
  } catch {
    /* storage unavailable — keep working with in-memory state */
  }
}

const routerReady = ref(false)
const sidebarCollapsed = ref(readCollapsedPreference())
const mobileDrawerOpen = ref(false)

const mobileMenuBtnRef = ref(null)
const mobileDrawerRef = ref(null)
const mobileSidebarRef = ref(null)
const desktopSidebarRef = ref(null)
const mainContentRef = ref(null)
const logoutModal = ref(null)

let desktopMql = null
let pendingPostNavFocus = false

router.isReady().then(() => {
  routerReady.value = true
})

const isStandaloneRoute = computed(() => route.name === 'login' || route.name === 'print')

// Real current term from dataset store (never fictional; omit demo label unless dev demo active)
const headerContextLabel = computed(() => {
  const term = String(dataset.workspaceLabel || '').trim()
  return term || tr('ระบบจัดตารางสอนอาชีวศึกษา', 'Vocational Timetable Scheduler')
})

const isDevDemoSession = computed(() => auth.authStatus === 'demo')

const showStaleScheduleBanner = computed(
  () =>
    (route.name === 'timetable' || route.name === 'export') &&
    schedule.hasValidResult &&
    schedule.rulesChangedSinceRun,
)

const validationIssueCount = computed(() => {
  if (dataset.validationState?.status !== 'issues') return 0
  return Array.isArray(dataset.validationState?.errors) ? dataset.validationState.errors.length : 0
})

function toggleDesktopSidebar() {
  sidebarCollapsed.value = !sidebarCollapsed.value
  writeCollapsedPreference(sidebarCollapsed.value)
}

function setBodyScrollLock(locked) {
  if (typeof document === 'undefined') return
  document.body.style.overflow = locked ? 'hidden' : ''
}

function openMobileDrawer() {
  mobileDrawerOpen.value = true
  setBodyScrollLock(true)
  nextTick(() => {
    mobileSidebarRef.value?.focusInitial?.()
  })
}

function closeMobileDrawer(restoreFocus = false) {
  if (!mobileDrawerOpen.value) return
  mobileSidebarRef.value?.closeAccountMenu?.(false)
  mobileDrawerOpen.value = false
  setBodyScrollLock(false)
  if (restoreFocus) {
    nextTick(() => mobileMenuBtnRef.value?.focus())
  }
}

function getFocusableElements(container) {
  if (!container) return []
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ')
  return Array.from(container.querySelectorAll(selector)).filter((el) => el.offsetParent !== null)
}

function handleWindowKeydown(event) {
  if (!mobileDrawerOpen.value) return

  if (event.key === 'Escape') {
    // Nested account menu dismisses first before closing the mobile drawer (Section 4)
    if (mobileSidebarRef.value?.isAccountMenuOpen?.()) {
      mobileSidebarRef.value.closeAccountMenu(true)
      return
    }
    closeMobileDrawer(true)
    return
  }

  if (event.key === 'Tab') {
    const focusables = getFocusableElements(mobileDrawerRef.value)
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || !mobileDrawerRef.value?.contains(active)) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last || !mobileDrawerRef.value?.contains(active)) {
      event.preventDefault()
      first.focus()
    }
  }
}

function handleDesktopBreakpointChange(event) {
  if (event.matches && mobileDrawerOpen.value) {
    closeMobileDrawer(false)
  }
}

function focusNewPageDestination() {
  nextTick(() => {
    const heading = mainContentRef.value?.querySelector('h1')
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
      heading.focus({ preventScroll: true })
    } else {
      mainContentRef.value?.focus({ preventScroll: true })
    }
  })
}

function handleSidebarNavigate(fromMobile) {
  if (fromMobile) {
    closeMobileDrawer(false)
  }
}

async function handleLogout(triggerEl) {
  const confirmed = await logoutModal.value?.ask(
    tr('คุณต้องการออกจากระบบใช่หรือไม่?', 'Are you sure you want to sign out?'),
    tr('ออกจากระบบ', 'Sign out'),
    {
      title: tr('ยืนยันการออกจากระบบ', 'Confirm sign out'),
      tone: 'danger',
    },
  )
  if (!confirmed) {
    // Canceling preserves session and restores focus cleanly to the account trigger (Section 3)
    nextTick(() => {
      if (triggerEl && typeof triggerEl.focus === 'function' && document.contains(triggerEl)) {
        triggerEl.focus()
      } else if (mobileDrawerOpen.value) {
        mobileSidebarRef.value?.focusAccountTrigger?.()
      } else {
        desktopSidebarRef.value?.focusAccountTrigger?.()
      }
    })
    return
  }

  closeMobileDrawer(false)
  await auth.logout()
  router.replace({ name: 'login' })
}

watch(
  () => route.path,
  (newPath, oldPath) => {
    if (mobileDrawerOpen.value) {
      closeMobileDrawer(false)
    }
    if (oldPath && newPath !== oldPath) {
      // Ensure keyboard & screen-reader focus lands on the new page heading without jumping scroll
      focusNewPageDestination()
    }
  },
)

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown)
  if (typeof window !== 'undefined' && window.matchMedia) {
    desktopMql = window.matchMedia(DESKTOP_MEDIA_QUERY)
    desktopMql.addEventListener?.('change', handleDesktopBreakpointChange)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeydown)
  desktopMql?.removeEventListener?.('change', handleDesktopBreakpointChange)
  setBodyScrollLock(false)
})
</script>

<template>
  <!-- Neutral startup frame until initial route & auth state resolve (F24) -->
  <div
    v-if="!routerReady"
    class="startup-shell flex min-h-dvh items-center justify-center"
    role="status"
    aria-live="polite"
    :aria-label="tr('กำลังเตรียมระบบ', 'Loading workspace')"
  >
    <div class="flex flex-col items-center gap-3">
      <div class="size-9 animate-spin rounded-full border-2 border-primary-700 border-t-transparent" />
      <span class="sr-only">{{ tr('กำลังโหลด...', 'Loading...') }}</span>
    </div>
  </div>

  <RouterView v-else-if="isStandaloneRoute" />

  <div v-else class="min-h-dvh">
    <!-- Main Authenticated Workspace Shell (background becomes inert while mobile drawer is open) -->
    <div
      class="app-workspace-shell"
      :style="{ '--sidebar-w': sidebarCollapsed ? '68px' : '238px' }"
      :inert="mobileDrawerOpen || undefined"
    >
      <!-- Desktop Reserved Sidebar Column (238px expanded / 68px collapsed — never overlays workspace) -->
      <aside
        class="app-desktop-rail hidden md:block"
        :aria-label="tr('แถบเมนูด้านข้าง', 'Sidebar navigation')"
      >
        <WorkspaceSidebar
          ref="desktopSidebarRef"
          :collapsed="sidebarCollapsed"
          @toggle-collapse="toggleDesktopSidebar"
          @request-logout="handleLogout"
          @navigate="handleSidebarNavigate(false)"
        />
      </aside>

      <!-- Right Workspace Column (Header + Main Content) -->
      <div class="flex min-h-dvh min-w-0 flex-col">
        <!-- Unified Top Bar: Term/Brand Left, Single Locale & Theme Controls Right (64px Desktop / 56px Mobile) -->
        <header class="app-topbar sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3.5 sm:px-6 md:h-16">
          <div class="flex min-w-0 items-center gap-2.5">
            <!-- Mobile Drawer Opener (44px touch target) -->
            <button
              ref="mobileMenuBtnRef"
              type="button"
              class="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 md:hidden"
              :aria-label="tr('เปิดเมนูนำทาง', 'Open navigation menu')"
              :aria-expanded="mobileDrawerOpen"
              aria-controls="mobile-nav-drawer"
              @click="openMobileDrawer"
            >
              <Menu class="size-5" aria-hidden="true" />
            </button>

            <!-- Mobile Brand Mark -->
            <span
              class="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700 md:hidden"
              aria-hidden="true"
            >
              <CalendarDays class="size-4" />
            </span>

            <p class="truncate text-sm font-semibold text-slate-800 md:text-[15px]">
              <span class="md:hidden">{{ tr('จัดตารางสอน AI', 'AI Scheduler') }}</span>
              <span class="hidden md:inline">{{ headerContextLabel }}</span>
            </p>

            <span
              v-if="isDevDemoSession"
              class="hidden rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 sm:inline-flex"
            >
              {{ tr('โหมดพัฒนา', 'Dev Preview') }}
            </span>
          </div>

          <!-- Single shared Language & Theme Controls in Top Bar -->
          <div class="shrink-0">
            <PreferenceControls variant="surface" compact />
          </div>
        </header>

        <!-- Main Workspace Content -->
        <main
          ref="mainContentRef"
          tabindex="-1"
          class="min-w-0 flex-1 px-4 py-6 focus:outline-none sm:px-6 md:px-8 md:py-7"
        >
          <!-- Contextual Stale-Schedule Notice on View/Export when Data or Rules Changed (S04, S05) -->
          <div
            v-if="showStaleScheduleBanner"
            role="status"
            class="mx-auto mb-5 flex max-w-[1600px] flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <div class="flex min-w-0 items-start gap-2.5">
              <AlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p class="leading-snug">
                <span class="font-semibold">
                  {{
                    tr(
                      'ข้อมูลหรือเงื่อนไขเปลี่ยนหลังจัดตารางครั้งล่าสุด',
                      'Data or rules changed since the last run.',
                    )
                  }}
                </span>
                <span v-if="validationIssueCount > 0" class="ml-1.5">
                  {{
                    tr(
                      `(พบข้อผิดพลาด ${validationIssueCount} จุด)`,
                      `(${validationIssueCount === 1 ? '1 issue to fix' : `${validationIssueCount} issues to fix`})`,
                    )
                  }}
                </span>
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <RouterLink
                v-if="validationIssueCount > 0"
                to="/validate"
                class="inline-flex min-h-9 items-center rounded-lg border border-amber-400 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                {{ tr('กลับไปแก้ข้อมูล', 'Review issues') }}
              </RouterLink>
              <RouterLink
                to="/generate"
                class="inline-flex min-h-9 items-center rounded-lg bg-primary-700 px-3 text-xs font-semibold text-white hover:bg-primary-800"
              >
                {{ tr('จัดตารางใหม่', 'Regenerate schedule') }}
              </RouterLink>
            </div>
          </div>

          <RouterView />
        </main>
      </div>
    </div>

    <!-- Modal Mobile Navigation Drawer (up to 86vw, capped at 268px, focus-trapped) -->
    <div
      v-if="mobileDrawerOpen"
      id="mobile-nav-drawer"
      class="fixed inset-0 z-40 md:hidden"
      role="dialog"
      aria-modal="true"
      :aria-label="tr('เมนูนำทางมือถือ', 'Mobile navigation')"
    >
      <div
        class="fixed inset-0 bg-slate-950/55"
        aria-hidden="true"
        @click="closeMobileDrawer(true)"
      />
      <aside
        ref="mobileDrawerRef"
        class="fixed inset-y-0 left-0 z-50 w-[86vw] max-w-[268px] shadow-2xl"
      >
        <WorkspaceSidebar
          ref="mobileSidebarRef"
          mobile
          @close-mobile="closeMobileDrawer(true)"
          @request-logout="handleLogout"
          @navigate="handleSidebarNavigate(true)"
        />
      </aside>
    </div>

    <ActionModal ref="logoutModal" />
  </div>
</template>

<style>
.app-workspace-shell {
  min-height: 100dvh;
}

@media (min-width: 768px) {
  .app-workspace-shell {
    display: grid;
    grid-template-columns: var(--sidebar-w, 238px) minmax(0, 1fr);
    transition: grid-template-columns 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .app-desktop-rail {
    position: sticky;
    top: 0;
    z-index: 30;
    height: 100dvh;
    width: var(--sidebar-w, 238px);
    overflow: visible;
    transition: width 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }
}

:root[data-theme="dark"] .app-topbar {
  background-color: #101c19;
  border-color: #243833;
}
</style>
