/**
 * Shared HTTP client following the /api contract (CLAUDE-frontend.md Section 5).
 * - Uses same-origin HTTP-only cookies (credentials: 'include')
 * - Consolidates simultaneous /api/auth/refresh requests into a single promise
 * - Surfaces structured { status, code, message, details } errors
 * - Keeps tokens out of URLs and logs
 */

const API_BASE = '/api'
let activeRefreshPromise = null

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message || code || `HTTP ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.code = code || 'REQUEST_FAILED'
    this.details = details
  }
}

async function parseBody(response) {
  const ct = response.headers.get('content-type') || ''
  if (ct.includes('application/json')) {
    try {
      return await response.json()
    } catch {
      return null
    }
  }
  try {
    return await response.text()
  } catch {
    return null
  }
}

async function refreshSessionOnce() {
  if (!activeRefreshPromise) {
    activeRefreshPromise = fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        activeRefreshPromise = null
      })
  }
  return activeRefreshPromise
}

export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    retryOnAuth = true,
    timeoutMs = 10000,
    signal,
  } = options

  const controller = new AbortController()
  const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null
  const combinedSignal = signal || controller.signal

  const fetchHeaders = {
    Accept: 'application/json',
    ...headers,
  }

  let payload = body
  if (body !== undefined && body !== null && !(body instanceof FormData) && typeof body !== 'string') {
    fetchHeaders['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: fetchHeaders,
      body: payload,
      signal: combinedSignal,
    })

    if (response.status === 401 && retryOnAuth && !path.startsWith('/auth/')) {
      const refreshed = await refreshSessionOnce()
      if (refreshed) {
        return apiRequest(path, { ...options, retryOnAuth: false })
      }
    }

    const data = await parseBody(response)
    if (!response.ok) {
      const errObj = data && typeof data === 'object' ? data.error || data : {}
      throw new ApiError(
        response.status,
        errObj.code || `HTTP_${response.status}`,
        errObj.message || response.statusText || 'Request failed',
        errObj.details || null,
      )
    }

    return data
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err?.name === 'AbortError') {
      throw new ApiError(0, 'TIMEOUT', 'Request timed out')
    }
    throw new ApiError(0, 'NETWORK_UNAVAILABLE', 'Backend service unreachable')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function checkBackendHealth() {
  const start = performance.now()
  try {
    const res = await apiRequest('/health', { retryOnAuth: false, timeoutMs: 3500 })
    const latencyMs = Math.round(performance.now() - start)
    if (res && (res.status === 'ok' || res.ok)) {
      return {
        status: 'ready',
        latencyMs,
        dbAdapter: res.dbAdapter || 'memory',
        queue: res.queue || null,
        detail: res,
      }
    }
    return { status: 'attention', latencyMs, dbAdapter: '', detail: res }
  } catch {
    return { status: 'unavailable', latencyMs: null, dbAdapter: '', detail: null }
  }
}

export async function fetchAuthConfig() {
  try {
    const res = await apiRequest('/auth/config', { retryOnAuth: false, timeoutMs: 5000 })
    const methods = res?.authMethods || {}
    return {
      online: true,
      emailPasswordEnabled: methods.emailPassword !== false,
      selfRegister: methods.emailPassword !== false && res?.selfRegister !== false,
      googleEnabled: Boolean(methods.googleSignIn ?? res?.googleEnabled),
      googleClientId: String(res?.googleClientId || ''),
      passwordResetEnabled: Boolean(methods.passwordReset ?? res?.passwordResetEnabled),
      errorCode: null,
    }
  } catch (err) {
    return {
      online: false,
      emailPasswordEnabled: false,
      selfRegister: false,
      googleEnabled: false,
      googleClientId: '',
      passwordResetEnabled: false,
      errorCode: err?.code || 'NETWORK_UNAVAILABLE',
    }
  }
}
