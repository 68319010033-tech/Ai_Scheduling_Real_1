import { defineStore } from 'pinia'
import { ref } from 'vue'
import { ApiError, apiRequest, fetchAuthConfig } from '../lib/api'

const SESSION_KEY = 'vais-session-user'
const ALLOW_DEV_DEMO = Boolean(import.meta.env.DEV)

function loadStoredUser() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function persistUser(user) {
  try {
    if (user) sessionStorage.setItem(SESSION_KEY, JSON.stringify(user))
    else sessionStorage.removeItem(SESSION_KEY)
  } catch {
    /* ignore storage errors */
  }
}

/**
 * Auth store aligned with Feature/Backend API contract:
 * - GET /api/auth/config -> { authMethods: { emailPassword, googleSignIn, passwordReset }, googleClientId }
 * - POST /api/auth/register, /login, /refresh, /logout, GET /auth/me (HTTP-only cookies)
 * - POST /api/auth/google { credential }
 * - POST /api/auth/forgot-password { email } & POST /api/auth/reset-password { email, code, newPassword }
 *
 * Security & Reliability (F1):
 * - Distinguishes 'loading' | 'online' | 'unavailable' | 'demo' states explicitly.
 * - Never auto-creates local accounts, never simulates OTPs, and never grants workspace access
 *   from cached local identity when the auth service is unreachable in production.
 * - Explicit dev-only demo mode is strictly gated behind import.meta.env.DEV.
 */
export const useAuth = defineStore('auth', () => {
  const user = ref(null)
  const initialized = ref(false)
  const authStatus = ref('loading') // 'loading' | 'online' | 'unavailable' | 'demo'
  const authErrorCode = ref(null)
  const backendOnline = ref(false)
  const authConfig = ref({
    online: false,
    emailPasswordEnabled: true,
    selfRegister: false,
    googleEnabled: false,
    googleClientId: '',
    passwordResetEnabled: false,
    errorCode: null,
  })

  async function initialize(force = false) {
    if (initialized.value && !force && authStatus.value !== 'loading') return
    authStatus.value = 'loading'
    authErrorCode.value = null

    const cfg = await fetchAuthConfig()
    authConfig.value = cfg
    backendOnline.value = cfg.online

    if (cfg.online) {
      try {
        const res = await apiRequest('/auth/me', { retryOnAuth: true, timeoutMs: 4000 })
        const apiUser = res?.user || res
        if (apiUser && (apiUser.id || apiUser.email)) {
          const normalized = {
            id: String(apiUser.id || apiUser.email),
            email: apiUser.email || '',
            displayName: apiUser.name || apiUser.displayName || apiUser.email || 'User',
            mode: 'api',
          }
          user.value = normalized
          persistUser(normalized)
        } else {
          user.value = null
          persistUser(null)
        }
      } catch {
        user.value = null
        persistUser(null)
      }
      authStatus.value = 'online'
      initialized.value = true
      return
    }

    // Backend unreachable: check whether an explicit dev-only demo session is active
    const cached = loadStoredUser()
    if (ALLOW_DEV_DEMO && cached?.mode === 'demo') {
      user.value = cached
      authStatus.value = 'demo'
      initialized.value = true
      return
    }

    // Production (or non-demo dev): never grant access from stale cached identity
    user.value = null
    persistUser(null)
    authStatus.value = 'unavailable'
    authErrorCode.value = cfg.errorCode || 'NETWORK_UNAVAILABLE'
    initialized.value = true
  }

  function enterDevDemo() {
    if (!ALLOW_DEV_DEMO) {
      throw new ApiError(403, 'DEMO_DISABLED', 'Development demo is disabled in production')
    }
    const demoUser = {
      id: 'dev-demo-user',
      email: 'dev-demo@localhost',
      displayName: 'Dev Preview',
      mode: 'demo',
    }
    user.value = demoUser
    persistUser(demoUser)
    authStatus.value = 'demo'
    initialized.value = true
    return demoUser
  }

  async function signIn({ email, password }) {
    if (!backendOnline.value) {
      throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Authentication service is unavailable')
    }
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanEmail || typeof password !== 'string' || !password) {
      throw new ApiError(400, 'INVALID_CREDENTIALS', 'Email and password are required')
    }

    const res = await apiRequest('/auth/login', {
      method: 'POST',
      body: { email: cleanEmail, password },
      retryOnAuth: false,
    })
    const apiUser = res?.user || res
    const nextUser = {
      id: String(apiUser?.id || cleanEmail),
      email: apiUser?.email || cleanEmail,
      displayName: apiUser?.name || apiUser?.displayName || cleanEmail.split('@')[0],
      mode: 'api',
    }
    user.value = nextUser
    persistUser(nextUser)
    authStatus.value = 'online'
    return nextUser
  }

  async function register({ displayName, email, password }) {
    if (!backendOnline.value) {
      throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Authentication service is unavailable')
    }
    const cleanName = String(displayName || '').trim()
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanName || !cleanEmail || typeof password !== 'string' || password.length < 8) {
      throw new ApiError(400, 'INVALID_REGISTRATION', 'Invalid registration fields')
    }

    const res = await apiRequest('/auth/register', {
      method: 'POST',
      body: { name: cleanName, email: cleanEmail, password },
      retryOnAuth: false,
    })
    const apiUser = res?.user || res
    const nextUser = {
      id: String(apiUser?.id || cleanEmail),
      email: apiUser?.email || cleanEmail,
      displayName: apiUser?.name || apiUser?.displayName || cleanName,
      mode: 'api',
    }
    user.value = nextUser
    persistUser(nextUser)
    authStatus.value = 'online'
    return nextUser
  }

  async function signInWithGoogle(credential) {
    if (!backendOnline.value) {
      throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Authentication service is unavailable')
    }
    if (!credential) throw new ApiError(400, 'MISSING_GOOGLE_TOKEN', 'Missing Google ID token')
    const res = await apiRequest('/auth/google', {
      method: 'POST',
      body: { credential },
      retryOnAuth: false,
    })
    const apiUser = res?.user || res
    const nextUser = {
      id: String(apiUser?.id || apiUser?.email || 'google-user'),
      email: apiUser?.email || '',
      displayName: apiUser?.name || apiUser?.displayName || apiUser?.email || 'Google User',
      mode: 'api',
    }
    user.value = nextUser
    persistUser(nextUser)
    authStatus.value = 'online'
    return nextUser
  }

  async function requestPasswordResetOtp(email) {
    if (!backendOnline.value) {
      throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Authentication service is unavailable')
    }
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new ApiError(400, 'INVALID_EMAIL', 'Please enter a valid email')
    }

    await apiRequest('/auth/forgot-password', {
      method: 'POST',
      body: { email: cleanEmail },
      retryOnAuth: false,
    })
    return { mode: 'api', email: cleanEmail, cooldownSec: 60 }
  }

  async function confirmPasswordResetOtp({ email, code, newPassword }) {
    if (!backendOnline.value) {
      throw new ApiError(503, 'AUTH_SERVICE_UNAVAILABLE', 'Authentication service is unavailable')
    }
    const cleanEmail = String(email || '').trim().toLowerCase()
    const cleanCode = String(code || '').trim()
    // Strict 6 ASCII digits as string, preserving leading zeros (F4)
    if (!cleanEmail || !/^\d{6}$/.test(cleanCode)) {
      throw new ApiError(400, 'INVALID_RESET_INPUT', 'Valid email and 6-digit reset code are required')
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new ApiError(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters')
    }

    await apiRequest('/auth/reset-password', {
      method: 'POST',
      body: { email: cleanEmail, code: cleanCode, newPassword },
      retryOnAuth: false,
    })
    return true
  }

  async function logout() {
    if (backendOnline.value) {
      try {
        await apiRequest('/auth/logout', { method: 'POST', retryOnAuth: false })
      } catch {
        /* proceed clearing client session */
      }
    }
    user.value = null
    persistUser(null)
    if (authStatus.value === 'demo') {
      authStatus.value = backendOnline.value ? 'online' : 'unavailable'
    }
  }

  return {
    user,
    initialized,
    authStatus,
    authErrorCode,
    backendOnline,
    authConfig,
    allowDevDemo: ALLOW_DEV_DEMO,
    initialize,
    enterDevDemo,
    signIn,
    register,
    signInWithGoogle,
    requestPasswordResetOtp,
    confirmPasswordResetOtp,
    logout,
  }
})
