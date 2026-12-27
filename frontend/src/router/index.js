import { createRouter, createWebHistory } from 'vue-router'
import { useAuth } from '../stores/auth'
import { useDatasetStore } from '../stores/dataset'
import { useScheduleStore } from '../stores/schedule'
import DashboardView from '../views/DashboardView.vue'
import LoginView from '../views/LoginView.vue'

const RELOAD_KEY = 'vais-chunk-reload'

export function recoverFromChunkError(targetPath) {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0)
    if (Date.now() - last < 15_000) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch {
    /* sessionStorage unavailable */
  }
  if (targetPath) window.location.assign(targetPath)
  else window.location.reload()
  return true
}

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS/i.test(
    msg,
  )
}

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, savedPosition) {
    // 1. Browser Back/Forward restores previous scroll position
    if (savedPosition) {
      return savedPosition
    }
    // 2. Deep-link anchor accounts for fixed/sticky topbar height (64px + breathing room)
    if (to.hash) {
      const reducedMotion =
        typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      return {
        el: to.hash,
        top: 84,
        behavior: reducedMotion ? 'auto' : 'smooth',
      }
    }
    // 3. Changing query filters on the same page preserves current scroll
    if (to.path === from.path) {
      return false
    }
    // 4. New page / sidebar / Next Step navigation always starts at the top
    return { top: 0, left: 0 }
  },
  routes: [
    { path: '/', name: 'dashboard', component: DashboardView },
    { path: '/login', name: 'login', component: LoginView },
    {
      path: '/guide',
      name: 'guide',
      component: () => import('../views/GuideView.vue'),
    },
    {
      path: '/upload',
      name: 'upload',
      component: () => import('../views/UploadView.vue'),
    },
    {
      path: '/validate',
      name: 'validate',
      component: () => import('../views/ValidateView.vue'),
    },
    {
      path: '/generate',
      name: 'generate',
      component: () => import('../views/GenerateView.vue'),
    },
    {
      path: '/timetable',
      name: 'timetable',
      component: () => import('../views/TimetableView.vue'),
    },
    {
      path: '/export',
      name: 'export',
      component: () => import('../views/ExportView.vue'),
    },
    {
      path: '/summary',
      name: 'summary',
      component: () => import('../views/SummaryView.vue'),
    },
    {
      path: '/print',
      name: 'print',
      component: () => import('../views/PrintView.vue'),
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  try {
    await auth.initialize()
  } catch {
    /* handled in store */
  }
  if (to.name === 'login') return auth.user ? '/' : true
  if (!auth.user) return { name: 'login', query: { next: to.fullPath } }

  // Hydrate account-scoped dataset & schedule state so F5 refresh preserves workspace cleanly
  const dataset = useDatasetStore()
  dataset.hydrateForAccount()
  const schedule = useScheduleStore()
  schedule.hydrateForAccount()
  return true
})

router.onError((error, to) => {
  if (isChunkLoadError(error)) recoverFromChunkError(to?.fullPath)
})

export default router
