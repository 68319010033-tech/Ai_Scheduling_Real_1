import { defineStore } from 'pinia'
import { ref } from 'vue'
import { ApiError, apiRequest, fetchAuthConfig } from '../lib/api'

const SESSION_KEY = 'vais-session-user'
const LOCAL_ACCOUNTS_KEY = 'vais-local-accounts'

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

function loadLocalAccounts() {
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveLocalAccounts(accounts) {
  try {
    localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts))
  } catch {
    /* ignore storage errors */
  }
}

function simpleHash(input) {
  let hash = 2166136261
  const text = String(input || '')
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `h_${(hash >>> 0).toString(16)}`
}

/**
 * Auth store aligned with Feature/Backend API contract:
 * - GET /api/auth/config -> { authMethods: { emailPassword, googleSignIn, passwordReset }, googleClientId }
 * - POST /api/auth/register, /login, /refresh, /logout, GET /auth/me (HTTP-only cookies)
 * - POST /api/auth/google { credential }
 * - POST /api/auth/forgot-password { email } & POST /api/auth/reset-password { email, code, newPassword }
 * Works smoothly in standalone frontend mode when backend is offline.
 */
export const useAuth = defineStore('auth', () => {
  const user = ref(loadStoredUser())
  const initialized = ref(false)
  const backendOnline = ref(false)
  const authConfig = ref({
    online: false,
    selfRegister: true,
    googleEnabled: false,
    googleClientId: '',
    passwordResetEnabled: true,
  })
  const localResetOtp = ref(null) // { email, code, expiresAt } for offline UI testing only

  async function initialize(force = false) {
    if (initialized.value && !force) return
    const cfg = await fetchAuthConfig()
    authConfig.value = cfg
    backendOnline.value = cfg.online

    if (cfg.online) {
      try {
        const res = await apiRequest('/auth/me', { retryOnAuth: true, timeoutMs: 3000 })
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
    } else {
      user.value = loadStoredUser()
    }

    initialized.value = true
  }

  async function signIn({ email, password }) {
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanEmail || !password || password.length < 6) {
      throw new ApiError(400, 'INVALID_CREDENTIALS', 'Invalid email or password')
    }

    if (backendOnline.value) {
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
      return nextUser
    }

    const accounts = loadLocalAccounts()
    const existing = accounts.find((acc) => acc.email === cleanEmail)
    if (existing) {
      if (existing.passwordHash !== simpleHash(password)) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password')
      }
      const nextUser = {
        id: existing.id,
        email: existing.email,
        displayName: existing.displayName,
        mode: 'local',
      }
      user.value = nextUser
      persistUser(nextUser)
      return nextUser
    }

    if (accounts.length > 0) {
      throw new ApiError(401, 'ACCOUNT_NOT_FOUND', 'Account not found')
    }

    const firstAccount = {
      id: `local-${Date.now()}`,
      email: cleanEmail,
      displayName: cleanEmail.split('@')[0] || 'ผู้ใช้ระบบ',
      passwordHash: simpleHash(password),
      createdAt: new Date().toISOString(),
    }
    saveLocalAccounts([firstAccount])
    const nextUser = {
      id: firstAccount.id,
      email: firstAccount.email,
      displayName: firstAccount.displayName,
      mode: 'local',
    }
    user.value = nextUser
    persistUser(nextUser)
    return nextUser
  }

  async function register({ displayName, email, password }) {
    const cleanName = String(displayName || '').trim()
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanName || !cleanEmail || !password || password.length < 8) {
      throw new ApiError(400, 'INVALID_REGISTRATION', 'Invalid registration fields')
    }

    if (backendOnline.value) {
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
      return nextUser
    }

    const accounts = loadLocalAccounts()
    if (accounts.some((acc) => acc.email === cleanEmail)) {
      throw new ApiError(409, 'EMAIL_EXISTS', 'Email already registered')
    }

    const created = {
      id: `local-${Date.now()}`,
      email: cleanEmail,
      displayName: cleanName,
      passwordHash: simpleHash(password),
      createdAt: new Date().toISOString(),
    }
    saveLocalAccounts([created, ...accounts])

    const nextUser = {
      id: created.id,
      email: created.email,
      displayName: created.displayName,
      mode: 'local',
    }
    user.value = nextUser
    persistUser(nextUser)
    return nextUser
  }

  async function signInWithGoogle(credential) {
    if (!credential) throw new ApiError(400, 'MISSING_CREDENTIAL', 'Missing Google ID token')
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
    return nextUser
  }

  async function requestPasswordResetOtp(email) {
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanEmail) throw new ApiError(400, 'INVALID_EMAIL', 'Please enter a valid email')

    if (backendOnline.value) {
      await apiRequest('/auth/forgot-password', {
        method: 'POST',
        body: { email: cleanEmail },
        retryOnAuth: false,
      })
      return { mode: 'api' }
    }

    // Offline standalone simulation for testing the OTP UI
    const code = String(Math.floor(100000 + Math.random() * 900000))
    localResetOtp.value = { email: cleanEmail, code, expiresAt: Date.now() + 10 * 60 * 1000 }
    return { mode: 'local', simulatedCode: code }
  }

  async function confirmPasswordResetOtp({ email, code, newPassword }) {
    const cleanEmail = String(email || '').trim().toLowerCase()
    const cleanCode = String(code || '').trim()
    if (!cleanEmail || !cleanCode || !newPassword || newPassword.length < 8) {
      throw new ApiError(400, 'INVALID_RESET_FIELDS', 'Invalid reset parameters')
    }

    if (backendOnline.value) {
      await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: { email: cleanEmail, code: cleanCode, newPassword },
        retryOnAuth: false,
      })
      return true
    }

    if (
      !localResetOtp.value ||
      localResetOtp.value.email !== cleanEmail ||
      localResetOtp.value.code !== cleanCode ||
      Date.now() > localResetOtp.value.expiresAt
    ) {
      throw new ApiError(400, 'INVALID_OTP', 'Invalid or expired OTP code')
    }

    const accounts = loadLocalAccounts()
    const target = accounts.find((acc) => acc.email === cleanEmail)
    if (target) {
      target.passwordHash = simpleHash(newPassword)
      saveLocalAccounts(accounts)
    }
    localResetOtp.value = null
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
  }

  return {
    user,
    initialized,
    backendOnline,
    authConfig,
    initialize,
    signIn,
    register,
    signInWithGoogle,
    requestPasswordResetOtp,
    confirmPasswordResetOtp,
    logout,
  }
})
