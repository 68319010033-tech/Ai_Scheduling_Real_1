<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import {
  BookOpen,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Cpu,
  Download,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Sun,
  Upload,
  UserCircle2,
  X,
} from 'lucide-vue-next'
import PreferenceControls from './components/PreferenceControls.vue'
import { isDark, lang, toggleLang, toggleTheme, tr } from './lib/preferences'
import { useAuth } from './stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuth()

const mobileDrawerOpen = ref(false)
const mobileMenuBtnRef = ref(null)
const logoutModal = ref(null)
const routerReady = ref(false)

router.isReady().then(() => {
  routerReady.value = true
})

const isStandaloneRoute = computed(() => route.name === 'login' || route.name === 'print')

const navItems = computed(() => [
  { to: '/', label: tr('ภาพรวมระบบ', 'Dashboard'), icon: LayoutDashboard },
  { to: '/guide', label: tr('คู่มือและโครงสร้างข้อมูล', 'Guide & Schemas'), icon: BookOpen },
  { to: '/upload', label: tr('1. นำเข้าข้อมูล (9 ตาราง)', '1. Import Data (9 Tables)'), icon: Upload },
  { to: '/validate', label: tr('2. ตรวจสอบและแก้ข้อมูล', '2. Validate & Clean'), icon: CheckSquare },
  { to: '/generate', label: tr('3. จัดตารางสอนอัตโนมัติ', '3. Generate Schedule'), icon: Cpu },
  { to: '/timetable', label: tr('4. ดูและปรับแก้ตาราง', '4. Interactive Timetable'), icon: CalendarRange },
  { to: '/export', label: tr('5. ส่งออกเอกสาร', '5. Export Documents'), icon: Download },
])

function isActive(path) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}

function closeMobileDrawer(restoreFocus = false) {
  mobileDrawerOpen.value = false
  if (restoreFocus) {
    nextTick(() => mobileMenuBtnRef.value?.focus())
  }
}

async function handleLogout() {
  const confirmed = await logoutModal.value?.ask(
    tr('คุณต้องการออกจากระบบใช่หรือไม่?', 'Are you sure you want to sign out?'),
    tr('ออกจากระบบ', 'Sign Out'),
    {
      title: tr('ยืนยันการออกจากระบบ', 'Confirm Sign Out'),
      tone: 'danger',
    },
  )
  if (!confirmed) return
  mobileDrawerOpen.value = false
  await auth.logout()
  router.replace({ name: 'login' })
}

function handleKeydown(event) {
  if (event.key === 'Escape' && mobileDrawerOpen.value) {
    closeMobileDrawer(true)
  }
}

watch(
  () => route.fullPath,
  () => {
    mobileDrawerOpen.value = false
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
    <!-- Desktop Collapsible Sidebar (76px -> 256px over 300ms, labels 200ms) -->
    <aside
      class="sidebar-surface group fixed inset-y-0 left-0 z-30 hidden w-[76px] flex-col overflow-hidden shadow-lg transition-[width] duration-300 hover:w-64 focus-within:w-64 md:flex"
      :aria-label="tr('เมนูหลัก', 'Main navigation')"
    >
      <div class="flex items-center gap-3 px-4 py-5">
        <div class="sidebar-logo">
          <CalendarDays class="size-5" />
        </div>
        <div class="min-w-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
          <p class="truncate text-sm font-bold text-white">{{ tr('จัดตารางสอน AI', 'Vocational AI') }}</p>
          <p class="truncate text-[11px] text-emerald-200">{{ tr('วิทยาลัยอาชีวศึกษา', 'Scheduler') }}</p>
        </div>
      </div>

      <nav class="flex-1 space-y-1 overflow-y-auto px-3 py-2">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="sidebar-link"
          :class="{ 'sidebar-active': isActive(item.to) }"
          :title="item.label"
        >
          <component :is="item.icon" class="size-5 shrink-0" />
          <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
            {{ item.label }}
          </span>
        </RouterLink>
      </nav>

      <div class="space-y-1 border-t border-white/15 px-3 py-3">
        <div class="flex items-center gap-3 px-3 py-2 text-emerald-100">
          <UserCircle2 class="size-5 shrink-0 text-emerald-200" />
          <div class="min-w-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
            <p class="truncate text-xs font-semibold text-white">
              {{ auth.user?.displayName || tr('ผู้ใช้งาน', 'User') }}
            </p>
            <p class="truncate text-[11px] text-emerald-200">
              {{ auth.backendOnline ? tr('เชื่อมต่อเซิร์ฟเวอร์', 'API Connected') : tr('โหมดออฟไลน์ในเครื่อง', 'Local Mode') }}
            </p>
          </div>
        </div>

        <button
          type="button"
          class="sidebar-link w-full cursor-pointer text-left"
          :aria-label="tr('สลับภาษาไทย/อังกฤษ', 'Switch Thai/English language')"
          @click="toggleLang"
        >
          <Languages class="size-5 shrink-0" />
          <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
            {{ lang === 'th' ? 'ภาษา: ไทย → EN' : 'Language: EN → ไทย' }}
          </span>
        </button>

        <button
          type="button"
          class="sidebar-link w-full cursor-pointer text-left"
          :aria-label="isDark ? tr('สลับเป็นโหมดสว่าง', 'Switch to light mode') : tr('สลับเป็นโหมดมืด', 'Switch to dark mode')"
          @click="toggleTheme"
        >
          <Sun v-if="isDark" class="size-5 shrink-0" />
          <Moon v-else class="size-5 shrink-0" />
          <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
            {{ isDark ? tr('โหมดสว่าง', 'Light Mode') : tr('โหมดมืด', 'Dark Mode') }}
          </span>
        </button>

        <button
          type="button"
          class="sidebar-link w-full cursor-pointer text-left text-rose-200 hover:bg-rose-500/20 hover:text-white"
          :aria-label="tr('ออกจากระบบ', 'Sign out')"
          @click="handleLogout"
        >
          <LogOut class="size-5 shrink-0" />
          <span class="whitespace-nowrap opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
            {{ tr('ออกจากระบบ', 'Sign Out') }}
          </span>
        </button>
      </div>
    </aside>

    <!-- Mobile 56px Top Header -->
    <header class="sidebar-surface fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between px-4 shadow-md md:hidden">
      <div class="flex min-w-0 items-center gap-2.5">
        <button
          ref="mobileMenuBtnRef"
          type="button"
          class="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-emerald-100 hover:bg-white/10"
          :aria-label="tr('เปิดเมนูนำทาง', 'Open navigation menu')"
          :aria-expanded="mobileDrawerOpen"
          @click="mobileDrawerOpen = true"
        >
          <Menu class="size-5" />
        </button>
        <div class="flex min-w-0 items-center gap-2">
          <CalendarDays class="size-5 shrink-0 text-emerald-200" />
          <span class="truncate text-sm font-bold text-white">
            {{ tr('จัดตารางสอนอาชีวะ AI', 'Vocational AI Scheduler') }}
          </span>
        </div>
      </div>
      <PreferenceControls variant="sidebar" compact class="!w-auto !border-none !bg-transparent !p-0" />
    </header>

    <!-- Mobile Drawer (up to 85vw) -->
    <div v-if="mobileDrawerOpen" class="fixed inset-0 z-40 md:hidden">
      <div
        class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
        aria-hidden="true"
        @click="closeMobileDrawer(true)"
      />
      <aside
        class="sidebar-surface fixed inset-y-0 left-0 z-50 flex w-[85vw] max-w-xs flex-col p-4 shadow-2xl"
        :aria-label="tr('เมนูนำทางมือถือ', 'Mobile navigation')"
      >
        <div class="flex items-center justify-between pb-4">
          <div class="flex min-w-0 items-center gap-3">
            <div class="sidebar-logo">
              <CalendarDays class="size-5" />
            </div>
            <div class="min-w-0">
              <p class="truncate text-sm font-bold text-white">
                {{ tr('จัดตารางสอน AI', 'Vocational AI') }}
              </p>
              <p class="truncate text-xs text-emerald-200">
                {{ auth.user?.displayName || tr('ผู้ใช้งาน', 'User') }}
              </p>
            </div>
          </div>
          <button
            type="button"
            class="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-emerald-100 hover:bg-white/10"
            :aria-label="tr('ปิดเมนู', 'Close menu')"
            @click="closeMobileDrawer(true)"
          >
            <X class="size-5" />
          </button>
        </div>

        <nav class="flex-1 space-y-1 overflow-y-auto py-2">
          <RouterLink
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            class="sidebar-link"
            :class="{ 'sidebar-active': isActive(item.to) }"
          >
            <component :is="item.icon" class="size-5 shrink-0" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>

        <div class="space-y-3 border-t border-white/15 pt-4">
          <PreferenceControls variant="sidebar" />
          <button
            type="button"
            class="sidebar-link w-full cursor-pointer justify-center bg-white/10 text-rose-100 hover:bg-rose-500/25"
            @click="handleLogout"
          >
            <LogOut class="size-4" />
            <span>{{ tr('ออกจากระบบ', 'Sign Out') }}</span>
          </button>
        </div>
      </aside>
    </div>

    <!-- Main Workspace -->
    <main class="px-4 pb-10 pt-20 md:pl-[100px] md:pr-8 md:pt-8">
      <RouterView />
    </main>

    <ActionModal ref="logoutModal" />
  </div>
</template>

<style scoped>
.sidebar-surface {
  background: linear-gradient(165deg, #064e3b 0%, #073d35 48%, #102b29 100%);
  color: white;
}

.sidebar-logo {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 13px;
  color: #d1fae5;
  background: rgba(110, 231, 183, 0.14);
  border: 1px solid rgba(167, 243, 208, 0.22);
}

.sidebar-link {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 11px 12px;
  min-height: 44px;
  border-radius: 12px;
  color: #d1e6df;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  transition: background 0.18s, color 0.18s;
}

.sidebar-link:hover {
  background: rgba(255, 255, 255, 0.09);
  color: white;
}

.sidebar-link.sidebar-active {
  color: #073d35;
  background: #a7f3d0;
  font-weight: 700;
}

.sidebar-link:focus-visible {
  outline-color: #a7f3d0;
}
</style>
