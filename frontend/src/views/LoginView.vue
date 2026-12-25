<script>
// Module-level GSI singleton guard to prevent duplicate google.accounts.id.initialize() warnings (F23)
let initializedGoogleClientId = null
let activeGoogleCredentialHandler = null
</script>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
} from 'lucide-vue-next'
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.vue'
import PreferenceControls from '../components/PreferenceControls.vue'
import { tr } from '../lib/preferences'
import { useAuth } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuth()

const mode = ref('login') // 'login' | 'register' | 'forgot'
const forgotStep = ref(1) // 1 = request OTP, 2 = verify OTP + new password
const resetSentEmail = ref('')
const resendCooldown = ref(0)
let resendTimer = null

const displayName = ref('')
const email = ref('')
const password = ref('')
const otpCode = ref('')
const newPassword = ref('')
const showPassword = ref(false)
const showNewPassword = ref(false)
const submitting = ref(false)
const resending = ref(false)
const retryingConfig = ref(false)

// Store message keys + params (never pre-translated strings) so switching TH/EN updates active errors live (F22)
const fieldErrors = ref({}) // { [fieldName]: { key, params? } }
const formError = ref(null) // { key, params? } | null
const formNotice = ref(null) // { key, params? } | null

// Input element refs for deterministic keyboard focus management (F9, F11)
const headingRef = ref(null)
const displayNameInputRef = ref(null)
const emailInputRef = ref(null)
const passwordInputRef = ref(null)
const otpInputRef = ref(null)
const newPasswordInputRef = ref(null)

// Google Sign-In container & responsive observer refs (F2, F17, F23)
const googleWrapRef = ref(null)
const googleBtnRef = ref(null)
const googleState = ref('idle') // 'idle' | 'loading' | 'ready' | 'failed'
let googleResizeObserver = null
let lastRenderedGoogleWidth = 0

const isServiceLoading = computed(() => auth.authStatus === 'loading')
const isServiceUnavailable = computed(() => auth.authStatus === 'unavailable')
const canSelfRegister = computed(() => auth.backendOnline && auth.authConfig?.selfRegister !== false)
const canPasswordReset = computed(() => auth.backendOnline && auth.authConfig?.passwordResetEnabled === true)
const canGoogleSignIn = computed(
  () => auth.backendOnline && Boolean(auth.authConfig?.googleEnabled && auth.authConfig?.googleClientId),
)
const showGoogleSection = computed(() => canGoogleSignIn.value && mode.value !== 'forgot')

// Accurate Monday–Wednesday sample (3 visible days × 8 periods + lunch) with high-contrast dark ink on pale cells (F7, F14, F18)
const sampleRows = computed(() => [
  {
    dayShort: tr('จ.', 'Mon'),
    dayFull: tr('วันจันทร์', 'Monday'),
    slots: [
      { span: 2, code: '30000-1102', room: 'LR01', cellClass: 'sample-cell-emerald' },
      { span: 2, code: '30238-2001', room: 'LR04', cellClass: 'sample-cell-teal' },
      { lunch: true },
      { span: 4, code: '30286-2002', room: 'CL01', cellClass: 'sample-cell-sky' },
    ],
  },
  {
    dayShort: tr('อ.', 'Tue'),
    dayFull: tr('วันอังคาร', 'Tuesday'),
    slots: [
      { span: 3, code: '30000-1309', room: 'LR05', cellClass: 'sample-cell-amber' },
      { span: 1, empty: true },
      { lunch: true },
      { span: 4, code: '30289-2003', room: 'CL03', cellClass: 'sample-cell-indigo' },
    ],
  },
  {
    dayShort: tr('พ.', 'Wed'),
    dayFull: tr('วันพุธ', 'Wednesday'),
    slots: [
      { span: 2, code: '30263-2005', room: 'CL02', cellClass: 'sample-cell-cyan' },
      { span: 2, code: '30000-1206', room: 'HL01', cellClass: 'sample-cell-lime' },
      { lunch: true },
      { span: 2, empty: true },
      { span: 2, activity: true, label: tr('กิจกรรมฯ', 'Activity') },
    ],
  },
])

function resolveMessage(msg) {
  if (!msg) return ''
  const key = typeof msg === 'string' ? msg : msg.key
  const p = (typeof msg === 'object' && msg.params) || {}

  switch (key) {
    // Field validation messages (F4, F9, F22)
    case 'name_required':
      return tr('กรุณากรอกชื่อ-นามสกุล', 'Enter your full name.')
    case 'email_required':
      return tr('กรุณากรอกอีเมล', 'Enter your email address.')
    case 'email_invalid':
      return tr('กรุณากรอกรูปแบบอีเมลให้ถูกต้อง', 'Enter a valid email address.')
    case 'password_required':
      return tr('กรุณากรอกรหัสผ่าน', 'Enter your password.')
    case 'password_min':
      return tr(
        `รหัสผ่านต้องมีอย่างน้อย ${p.min || 8} ตัวอักษร`,
        `Password must be at least ${p.min || 8} characters.`,
      )
    case 'otp_required':
      return tr('กรุณากรอกรหัส 6 หลักจากอีเมล', 'Enter the 6-digit code from your email.')
    case 'otp_format':
      return tr('กรุณากรอกรหัสตัวเลข 6 หลักจากอีเมล', 'Enter the 6-digit numeric code from your email.')
    case 'new_password_required':
      return tr('กรุณากรอกรหัสผ่านใหม่', 'Enter a new password.')
    case 'new_password_min':
      return tr('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร', 'New password must be at least 8 characters.')

    // Server & transport error codes (F1, F6, F22)
    case 'EMAIL_EXISTS':
      return tr('อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบแทน', 'This email is already registered. Sign in instead.')
    case 'INVALID_EMAIL':
      return tr('รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง', 'Invalid email format. Please check and try again.')
    case 'INVALID_NAME':
      return tr('กรุณากรอกชื่อผู้ใช้งานให้ถูกต้อง', 'Please enter a valid display name.')
    case 'WEAK_PASSWORD':
      return tr('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร', 'Password must be at least 8 characters.')
    case 'INVALID_CREDENTIALS':
      return tr('อีเมลหรือรหัสผ่านไม่ถูกต้อง', 'Incorrect email or password.')
    case 'ACCOUNT_NOT_FOUND':
    case 'USER_NOT_FOUND':
      return tr('ไม่พบบัญชีผู้ใช้นี้ กรุณาตรวจสอบอีเมลอีกครั้ง', 'Account not found. Check your email and try again.')
    case 'INVALID_RESET_INPUT':
      return tr('กรุณากรอกอีเมลและรหัสยืนยันตัวเลข 6 หลักให้ครบถ้วน', 'Enter a valid email and 6-digit verification code.')
    case 'INVALID_OR_EXPIRED_CODE':
    case 'INVALID_OTP':
      return tr('รหัสยืนยันไม่ถูกต้องหรือหมดอายุแล้ว กรุณาขอรหัสใหม่', 'Code is invalid or expired. Request a new code.')
    case 'TOO_MANY_ATTEMPTS':
      return tr('กรอกรหัสผิดเกินจำนวนครั้งที่กำหนด กรุณากดส่งรหัสใหม่', 'Too many invalid attempts. Please request a new code.')
    case 'RATE_LIMITED':
      return tr('ทำรายการบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่', 'Too many requests. Please wait a moment and try again.')
    case 'EMAIL_NOT_CONFIGURED':
      return tr('ระบบส่งอีเมลรีเซ็ตรหัสผ่านยังไม่เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ', 'Password reset email is not enabled. Contact your administrator.')
    case 'GOOGLE_AUTH_NOT_CONFIGURED':
      return tr('ระบบเข้าสู่ระบบด้วย Google ยังไม่เปิดใช้งาน', 'Google sign-in is not currently available.')
    case 'INVALID_GOOGLE_TOKEN':
    case 'MISSING_GOOGLE_TOKEN':
    case 'MISSING_CREDENTIAL':
      return tr('ยืนยันตัวตนกับ Google ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', 'Could not verify your Google sign-in. Please try again.')
    case 'TIMEOUT':
      return tr('การเชื่อมต่อใช้เวลานานเกินไป กรุณาลองอีกครั้ง', 'The connection timed out. Please try again.')
    case 'NETWORK_UNAVAILABLE':
    case 'AUTH_SERVICE_UNAVAILABLE':
      return tr('เชื่อมต่อระบบไม่ได้ กรุณาลองอีกครั้ง', 'We couldn’t connect. Try again.')

    // Notices (F3, F22)
    case 'otp_sent':
      return tr(
        `หาก ${p.email || ''} มีบัญชีในระบบ เราได้ส่งรหัส 6 หลักไปยังอีเมลนี้แล้ว`,
        `If an account exists for ${p.email || ''}, a 6-digit code has been sent.`,
      )
    case 'otp_resent':
      return tr(
        `ส่งคำขอรับรหัสใหม่สำหรับ ${p.email || ''} แล้ว กรุณาตรวจสอบกล่องจดหมาย`,
        `A new code request for ${p.email || ''} has been submitted. Check your inbox.`,
      )
    case 'password_updated':
      return tr('ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่', 'Password updated. Sign in with your new password.')

    default:
      return tr('ไม่สามารถดำเนินการได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง', 'Something went wrong. Please try again.')
  }
}

function validateField(field) {
  if (field === 'displayName') {
    if (mode.value !== 'register') return null
    if (!displayName.value.trim()) return { key: 'name_required' }
    return null
  }
  if (field === 'email') {
    const clean = email.value.trim()
    if (!clean) return { key: 'email_required' }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return { key: 'email_invalid' }
    return null
  }
  if (field === 'password') {
    if (mode.value !== 'login' && mode.value !== 'register') return null
    if (!password.value) return { key: 'password_required' }
    const min = mode.value === 'register' ? 8 : 6
    if (password.value.length < min) return { key: 'password_min', params: { min } }
    return null
  }
  if (field === 'otpCode') {
    if (!(mode.value === 'forgot' && forgotStep.value === 2)) return null
    const raw = otpCode.value.trim()
    if (!raw) return { key: 'otp_required' }
    if (!/^\d{6}$/.test(raw)) return { key: 'otp_format' }
    return null
  }
  if (field === 'newPassword') {
    if (!(mode.value === 'forgot' && forgotStep.value === 2)) return null
    if (!newPassword.value) return { key: 'new_password_required' }
    if (newPassword.value.length < 8) return { key: 'new_password_min' }
    return null
  }
  return null
}

function revalidateFieldIfInvalid(field) {
  if (!fieldErrors.value[field]) return
  const nextErr = validateField(field)
  const copy = { ...fieldErrors.value }
  if (nextErr) copy[field] = nextErr
  else delete copy[field]
  fieldErrors.value = copy
}

function validateForm() {
  const orderedFields =
    mode.value === 'register'
      ? ['displayName', 'email', 'password']
      : mode.value === 'forgot'
        ? forgotStep.value === 1
          ? ['email']
          : ['otpCode', 'newPassword']
        : ['email', 'password']

  const nextErrors = {}
  let firstInvalid = null
  for (const field of orderedFields) {
    const err = validateField(field)
    if (err) {
      nextErrors[field] = err
      if (!firstInvalid) firstInvalid = field
    }
  }
  fieldErrors.value = nextErrors

  if (firstInvalid) {
    nextTick(() => focusField(firstInvalid))
    return false
  }
  return true
}

function focusField(field) {
  const map = {
    displayName: displayNameInputRef,
    email: emailInputRef,
    password: passwordInputRef,
    otpCode: otpInputRef,
    newPassword: newPasswordInputRef,
  }
  const el = map[field]?.value
  if (el && !el.disabled) el.focus()
  else headingRef.value?.focus()
}

function mapAuthErrorKey(err) {
  const code = String(err?.code || '').trim()
  const known = new Set([
    'EMAIL_EXISTS',
    'INVALID_EMAIL',
    'INVALID_NAME',
    'WEAK_PASSWORD',
    'INVALID_CREDENTIALS',
    'ACCOUNT_NOT_FOUND',
    'USER_NOT_FOUND',
    'INVALID_RESET_INPUT',
    'INVALID_OR_EXPIRED_CODE',
    'INVALID_OTP',
    'TOO_MANY_ATTEMPTS',
    'RATE_LIMITED',
    'EMAIL_NOT_CONFIGURED',
    'GOOGLE_AUTH_NOT_CONFIGURED',
    'INVALID_GOOGLE_TOKEN',
    'MISSING_GOOGLE_TOKEN',
    'MISSING_CREDENTIAL',
    'TIMEOUT',
    'NETWORK_UNAVAILABLE',
    'AUTH_SERVICE_UNAVAILABLE',
  ])
  if (known.has(code)) return { key: code }
  if (err?.status === 429) return { key: 'RATE_LIMITED' }
  if (err?.status === 401) return { key: 'INVALID_CREDENTIALS' }
  if (err?.status === 503 || err?.status === 502 || err?.status === 504) {
    return { key: 'AUTH_SERVICE_UNAVAILABLE' }
  }
  return { key: 'UNKNOWN_ERROR' }
}

function startResendCooldown(seconds = 60) {
  stopResendCooldown()
  resendCooldown.value = seconds
  resendTimer = window.setInterval(() => {
    if (resendCooldown.value <= 1) {
      stopResendCooldown()
    } else {
      resendCooldown.value -= 1
    }
  }, 1000)
}

function stopResendCooldown() {
  if (resendTimer) {
    clearInterval(resendTimer)
    resendTimer = null
  }
  resendCooldown.value = 0
}

function getSafeNextPath() {
  const raw = typeof route.query.next === 'string' ? route.query.next : '/'
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/login')) return '/'
  return raw
}

async function handleSubmit() {
  if (isServiceUnavailable.value || isServiceLoading.value) return
  formError.value = null
  formNotice.value = null
  if (!validateForm()) return

  submitting.value = true
  try {
    if (mode.value === 'forgot') {
      if (forgotStep.value === 1) {
        const res = await auth.requestPasswordResetOtp(email.value)
        resetSentEmail.value = res.email || email.value.trim().toLowerCase()
        forgotStep.value = 2
        otpCode.value = ''
        newPassword.value = ''
        showNewPassword.value = false
        fieldErrors.value = {}
        startResendCooldown(res.cooldownSec || 60)
        formNotice.value = { key: 'otp_sent', params: { email: resetSentEmail.value } }
        submitting.value = false
        await nextTick()
        focusField('otpCode')
      } else {
        await auth.confirmPasswordResetOtp({
          email: resetSentEmail.value || email.value,
          code: otpCode.value,
          newPassword: newPassword.value,
        })
        stopResendCooldown()
        switchMode('login', { keepEmail: true, focusTarget: 'password' })
        formNotice.value = { key: 'password_updated' }
      }
      return
    }

    if (mode.value === 'register') {
      await auth.register({
        displayName: displayName.value,
        email: email.value,
        password: password.value,
      })
    } else {
      await auth.signIn({ email: email.value, password: password.value })
    }
    router.replace(getSafeNextPath())
  } catch (err) {
    formError.value = mapAuthErrorKey(err)
  } finally {
    submitting.value = false
  }
}

async function handleResendOtp() {
  if (resendCooldown.value > 0 || resending.value || submitting.value) return
  const targetEmail = resetSentEmail.value || email.value.trim().toLowerCase()
  if (!targetEmail) return
  formError.value = null
  resending.value = true
  try {
    const res = await auth.requestPasswordResetOtp(targetEmail)
    startResendCooldown(res.cooldownSec || 60)
    formNotice.value = { key: 'otp_resent', params: { email: targetEmail } }
  } catch (err) {
    formError.value = mapAuthErrorKey(err)
  } finally {
    resending.value = false
  }
}

async function handleEditRecoveryEmail() {
  forgotStep.value = 1
  otpCode.value = ''
  newPassword.value = ''
  showNewPassword.value = false
  fieldErrors.value = {}
  formError.value = null
  formNotice.value = null
  await nextTick()
  focusField('email')
}

async function switchMode(nextMode, options = {}) {
  // No-op when reselecting active mode (F21): never wipe typed input
  if (nextMode === mode.value) return

  mode.value = nextMode
  forgotStep.value = 1
  stopResendCooldown()
  // Always mask passwords and clear sensitive fields on deliberate mode change (F10, F21)
  password.value = ''
  otpCode.value = ''
  newPassword.value = ''
  showPassword.value = false
  showNewPassword.value = false
  if (!options.keepEmail) {
    resetSentEmail.value = ''
  }
  fieldErrors.value = {}
  formError.value = null
  formNotice.value = null

  await nextTick()
  if (showGoogleSection.value) {
    syncGoogleButton(true)
  }
  const target =
    options.focusTarget ||
    (nextMode === 'register' ? 'displayName' : 'email')
  focusField(target)
}

async function handleRetryConnection() {
  retryingConfig.value = true
  formError.value = null
  try {
    await auth.initialize(true)
    if (auth.user) {
      router.replace(getSafeNextPath())
      return
    }
    if (showGoogleSection.value) {
      await nextTick()
      syncGoogleButton(true)
    }
  } finally {
    retryingConfig.value = false
  }
}

function handleEnterDevDemo() {
  if (!auth.allowDevDemo) return
  auth.enterDevDemo()
  router.replace(getSafeNextPath())
}

// ============================================================================
// Google Identity Services — Single init per clientId + ResizeObserver (F2, F17, F23)
// ============================================================================
function loadGoogleScript() {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.google?.accounts?.id) return Promise.resolve(true)
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]')
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve(Boolean(window.google?.accounts?.id))
        return
      }
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)), { once: true })
      existing.addEventListener('error', () => resolve(false), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => {
      script.dataset.loaded = 'true'
      resolve(Boolean(window.google?.accounts?.id))
    }
    script.onerror = () => resolve(false)
    document.head.appendChild(script)
  })
}

async function handleGoogleCredential(response) {
  if (!response?.credential) return
  formError.value = null
  submitting.value = true
  try {
    await auth.signInWithGoogle(response.credential)
    router.replace(getSafeNextPath())
  } catch (err) {
    formError.value = mapAuthErrorKey(err)
  } finally {
    submitting.value = false
  }
}

function computeGoogleButtonWidth() {
  const wrapWidth = googleWrapRef.value?.clientWidth || 0
  if (!wrapWidth) return 320
  return Math.max(220, Math.min(360, Math.floor(wrapWidth)))
}

async function syncGoogleButton(forceRender = false) {
  if (!showGoogleSection.value || !googleBtnRef.value) return

  const clientId = auth.authConfig?.googleClientId
  if (!clientId) return

  if (googleState.value === 'idle' || googleState.value === 'failed') {
    googleState.value = 'loading'
  }

  const loaded = await loadGoogleScript()
  if (!loaded || !window.google?.accounts?.id) {
    googleState.value = 'failed'
    return
  }

  if (!showGoogleSection.value || !googleBtnRef.value) return

  // Update active handler & initialize GSI strictly once per clientId (F23)
  activeGoogleCredentialHandler = handleGoogleCredential
  if (initializedGoogleClientId !== clientId) {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (response) => activeGoogleCredentialHandler?.(response),
    })
    initializedGoogleClientId = clientId
  }

  const targetWidth = computeGoogleButtonWidth()
  if (!forceRender && googleState.value === 'ready' && Math.abs(targetWidth - lastRenderedGoogleWidth) < 4) {
    return
  }

  googleBtnRef.value.innerHTML = ''
  window.google.accounts.id.renderButton(googleBtnRef.value, {
    theme: 'outline',
    size: 'large',
    width: targetWidth,
  })
  lastRenderedGoogleWidth = targetWidth
  googleState.value = 'ready'
}

function setupGoogleObserver() {
  teardownGoogleObserver()
  if (typeof ResizeObserver === 'undefined' || !googleWrapRef.value) return
  googleResizeObserver = new ResizeObserver(() => {
    if (showGoogleSection.value && googleState.value === 'ready') {
      syncGoogleButton(false)
    }
  })
  googleResizeObserver.observe(googleWrapRef.value)
}

function teardownGoogleObserver() {
  if (googleResizeObserver) {
    googleResizeObserver.disconnect()
    googleResizeObserver = null
  }
}

// Revalidate fields live when correcting errors (F20)
watch(displayName, () => revalidateFieldIfInvalid('displayName'))
watch(email, () => revalidateFieldIfInvalid('email'))
watch(password, () => revalidateFieldIfInvalid('password'))
watch(otpCode, () => revalidateFieldIfInvalid('otpCode'))
watch(newPassword, () => revalidateFieldIfInvalid('newPassword'))

watch(showGoogleSection, async (visible) => {
  if (visible) {
    await nextTick()
    setupGoogleObserver()
    syncGoogleButton(true)
  } else {
    teardownGoogleObserver()
    lastRenderedGoogleWidth = 0
  }
})

onMounted(async () => {
  await auth.initialize()
  if (auth.user) {
    router.replace(getSafeNextPath())
    return
  }
  if (showGoogleSection.value) {
    await nextTick()
    setupGoogleObserver()
    syncGoogleButton(true)
  }
})

onBeforeUnmount(() => {
  stopResendCooldown()
  teardownGoogleObserver()
})
</script>

<template>
  <div class="auth-shell grid min-h-dvh w-full overflow-x-clip lg:grid-cols-[minmax(0,55fr)_minmax(0,45fr)]">
    <!-- Left Column (Desktop 55%): Calm Emerald Identity & Readable Mon–Wed Sample Timetable -->
    <aside
      class="auth-brand-pane hidden min-w-0 flex-col justify-between px-8 py-10 text-white lg:flex xl:px-14 xl:py-12"
      :aria-label="tr('ภาพรวมและตัวอย่างตารางเรียน', 'Product overview and sample timetable')"
    >
      <div class="flex items-center gap-3">
        <div class="flex size-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200/25 bg-white/10 text-emerald-100">
          <CalendarDays class="size-5" aria-hidden="true" />
        </div>
        <p class="text-base font-semibold tracking-tight text-white">
          {{ tr('ระบบจัดตารางสอนอาชีวศึกษา', 'Vocational Timetable Scheduler') }}
        </p>
      </div>

      <div class="my-auto w-full max-w-[600px] py-8">
        <h2 class="text-3xl font-bold tracking-tight !text-white xl:text-[34px]">
          {{ tr('ระบบจัดตารางสอนอาชีวศึกษา', 'Vocational Timetable Scheduler') }}
        </h2>
        <p class="mt-3 max-w-lg text-base leading-relaxed text-emerald-100">
          {{ tr('จัดคาบเรียนให้ครู ห้อง และกลุ่มเรียนไม่ชนกัน', 'Schedule classes without clashes between teachers, rooms, or groups.') }}
        </p>

        <!-- Readable Semantic Sample Timetable Card (F7, F14, F18) -->
        <figure class="sample-card mt-8 rounded-2xl border border-emerald-200/20 bg-emerald-950/65 p-5 shadow-lg">
          <figcaption class="mb-3.5 flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-semibold text-emerald-50">
              {{ tr('ตัวอย่างตารางเรียน · จันทร์–พุธ (ปวส. 1/1)', 'Sample timetable · Monday–Wednesday (ปวส. 1/1)') }}
            </span>
            <span class="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/30 bg-emerald-900/80 px-2.5 py-0.5 text-xs font-semibold text-emerald-100">
              <CheckCircle2 class="size-3.5 text-emerald-300" aria-hidden="true" />
              <span>{{ tr('ไม่มีคาบชนกัน', 'No conflicts') }}</span>
            </span>
          </figcaption>

          <div class="overflow-x-auto rounded-xl border border-emerald-200/20 bg-emerald-950/75">
            <table class="w-full min-w-[460px] table-fixed border-collapse text-center text-xs">
              <caption class="sr-only">
                {{
                  tr(
                    'ตัวอย่างตารางเรียนกลุ่ม ปวส. 1/1 วันจันทร์ถึงวันพุธ 8 คาบเรียนพร้อมเวลาพักกลางวัน ไม่มีคาบชนกัน',
                    'Sample timetable for group ปวส. 1/1 from Monday to Wednesday across 8 periods with lunch break and no conflicts.',
                  )
                }}
              </caption>
              <colgroup>
                <col class="w-11" />
                <col class="w-[10.25%]" />
                <col class="w-[10.25%]" />
                <col class="w-[10.25%]" />
                <col class="w-[10.25%]" />
                <col class="w-9" />
                <col class="w-[10.25%]" />
                <col class="w-[10.25%]" />
                <col class="w-[10.25%]" />
                <col class="w-[10.25%]" />
              </colgroup>
              <thead>
                <tr class="border-b border-emerald-200/15 bg-black/25 text-emerald-100">
                  <th scope="col" class="py-2 font-semibold">{{ tr('วัน', 'Day') }}</th>
                  <th scope="col" class="py-2 font-semibold">1</th>
                  <th scope="col" class="py-2 font-semibold">2</th>
                  <th scope="col" class="py-2 font-semibold">3</th>
                  <th scope="col" class="py-2 font-semibold">4</th>
                  <th scope="col" class="bg-amber-300/15 py-2 text-[11px] font-semibold text-amber-100">
                    {{ tr('พัก', 'L') }}
                  </th>
                  <th scope="col" class="py-2 font-semibold">5</th>
                  <th scope="col" class="py-2 font-semibold">6</th>
                  <th scope="col" class="py-2 font-semibold">7</th>
                  <th scope="col" class="py-2 font-semibold">8</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in sampleRows"
                  :key="row.dayShort"
                  class="border-b border-emerald-200/15 last:border-b-0"
                >
                  <th scope="row" class="bg-black/20 px-2 py-2.5 font-bold text-emerald-50" :aria-label="row.dayFull">
                    {{ row.dayShort }}
                  </th>
                  <template v-for="(slot, idx) in row.slots" :key="idx">
                    <td
                      v-if="slot.lunch"
                      class="bg-amber-300/10 px-1 py-2 text-[11px] font-medium text-amber-100"
                      :aria-label="tr('พักกลางวัน', 'Lunch break')"
                    >
                      —
                    </td>
                    <td
                      v-else-if="slot.empty"
                      :colspan="slot.span"
                      class="border-l border-emerald-200/10 px-1 py-2"
                      :aria-label="tr('คาบว่าง', 'Free period')"
                    />
                    <td
                      v-else-if="slot.activity"
                      :colspan="slot.span"
                      class="border-l border-emerald-200/10 p-1"
                    >
                      <div class="sample-cell-activity rounded-md px-1.5 py-2 text-xs font-semibold">
                        {{ slot.label }}
                      </div>
                    </td>
                    <td
                      v-else
                      :colspan="slot.span"
                      class="border-l border-emerald-200/10 p-1"
                    >
                      <div
                        class="sample-timetable-cell rounded-md px-1.5 py-1.5 leading-tight"
                        :class="slot.cellClass"
                      >
                        <div class="truncate text-xs font-bold tabular-nums">{{ slot.code }}</div>
                        <div class="mt-0.5 truncate text-[11px] font-semibold">[{{ slot.room }}]</div>
                      </div>
                    </td>
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </figure>
      </div>

      <p class="text-xs text-emerald-200/80">
        {{ tr('© 2026 ระบบจัดตารางสอนอาชีวศึกษา', '© 2026 Vocational Timetable Scheduler') }}
      </p>
    </aside>

    <!-- Right Column (45% Desktop / 100% Mobile): Clean Neutral Form Surface -->
    <main class="auth-form-pane flex min-w-0 flex-col px-4 py-4 sm:px-8 sm:py-6">
      <!-- Top Bar: Compact Product Name (Mobile) + Non-overlapping Locale & Theme Controls -->
      <header class="flex min-w-0 items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5 lg:invisible">
          <div class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700">
            <CalendarDays class="size-5" aria-hidden="true" />
          </div>
          <span class="truncate text-sm font-bold text-slate-900">
            {{ tr('ระบบจัดตารางสอนอาชีวศึกษา', 'Vocational Timetable Scheduler') }}
          </span>
        </div>
        <div class="shrink-0">
          <PreferenceControls variant="surface" compact />
        </div>
      </header>

      <!-- Centered Form Column (350–400px target, min-w-0 prevents narrow viewport overflow F2) -->
      <div class="mx-auto my-auto flex w-full max-w-[384px] min-w-0 flex-col py-8 sm:py-10">
        <h1
          ref="headingRef"
          tabindex="-1"
          class="text-2xl font-bold tracking-tight text-slate-900 focus:outline-none sm:text-[28px]"
        >
          {{
            mode === 'register'
              ? tr('สมัครสมาชิก', 'Create account')
              : mode === 'forgot'
                ? tr('รีเซ็ตรหัสผ่าน', 'Reset password')
                : tr('เข้าสู่ระบบ', 'Sign in')
          }}
        </h1>

        <p v-if="mode === 'forgot' && forgotStep === 1" class="mt-2 text-sm text-slate-600">
          {{
            tr(
              'กรอกอีเมลที่ใช้สมัครเพื่อรับรหัสยืนยัน 6 หลักทางอีเมล',
              'Enter your email address to receive a 6-digit verification code.',
            )
          }}
        </p>

        <!-- Initial Auth Config Loading State (F1) -->
        <div
          v-if="isServiceLoading"
          role="status"
          aria-live="polite"
          class="mt-6 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 text-sm text-slate-700"
        >
          <Loader2 class="size-4 shrink-0 animate-spin text-primary-700" aria-hidden="true" />
          <span>{{ tr('กำลังเชื่อมต่อระบบยืนยันตัวตน...', 'Connecting to authentication service...') }}</span>
        </div>

        <!-- Service Unavailable State with Retry (F1, F13) — Never silently falls back to local demo in production -->
        <div
          v-else-if="isServiceUnavailable"
          role="alert"
          class="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <div class="flex items-start gap-2.5">
            <AlertCircle class="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <p class="font-semibold">
                {{ tr('เชื่อมต่อระบบไม่ได้ กรุณาลองอีกครั้ง', 'We couldn’t connect. Try again.') }}
              </p>
              <p class="mt-1 text-xs leading-relaxed text-red-700">
                {{
                  tr(
                    'ระบบยืนยันตัวตนไม่ตอบสนองชั่วคราว กรุณากดลองเชื่อมต่อใหม่อีกครั้ง',
                    'The authentication service is temporarily unavailable. Retry to connect.',
                  )
                }}
              </p>
            </div>
          </div>

          <div class="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="auth-submit-btn inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition-colors disabled:opacity-50"
              :disabled="retryingConfig"
              @click="handleRetryConnection"
            >
              <RefreshCw class="size-4" :class="{ 'animate-spin': retryingConfig }" aria-hidden="true" />
              <span>{{ retryingConfig ? tr('กำลังเชื่อมต่อ...', 'Retrying...') : tr('ลองเชื่อมต่อใหม่', 'Retry') }}</span>
            </button>

            <!-- Strictly development-only explicit preview action (excluded from production builds) -->
            <button
              v-if="auth.allowDevDemo"
              type="button"
              class="btn-ghost min-h-11 rounded-xl px-3.5 text-xs"
              @click="handleEnterDevDemo"
            >
              {{ tr('เข้าโหมดพัฒนา (Dev Preview)', 'Enter Dev Preview') }}
            </button>
          </div>
        </div>

        <!-- Status Notice (Locale-reactive F22) -->
        <div
          v-if="formNotice"
          role="status"
          aria-live="polite"
          class="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm font-medium text-emerald-900"
        >
          {{ resolveMessage(formNotice) }}
        </div>

        <!-- Form Error Alert (Locale-reactive F6, F22) -->
        <div
          v-if="formError"
          role="alert"
          class="mt-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium text-red-800"
        >
          <AlertCircle class="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
          <span>{{ resolveMessage(formError) }}</span>
        </div>

        <!-- Auth Form -->
        <form
          v-if="!isServiceLoading"
          class="mt-6 space-y-4"
          novalidate
          @submit.prevent="handleSubmit"
        >
          <!-- Register: Display Name -->
          <div v-if="mode === 'register'">
            <label class="mb-1.5 block text-sm font-medium text-slate-800" for="auth-name">
              {{ tr('ชื่อ-นามสกุล', 'Full name') }}
            </label>
            <input
              id="auth-name"
              ref="displayNameInputRef"
              v-model="displayName"
              type="text"
              autocomplete="name"
              :disabled="isServiceUnavailable || submitting"
              :placeholder="tr('กรอกชื่อ-นามสกุลของคุณ', 'Enter your full name')"
              class="auth-field min-h-11 w-full rounded-xl border px-3.5 text-base text-slate-900 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
              :class="fieldErrors.displayName ? 'auth-field-error' : ''"
              :aria-invalid="Boolean(fieldErrors.displayName)"
              :aria-describedby="fieldErrors.displayName ? 'auth-err-name' : undefined"
            />
            <p v-if="fieldErrors.displayName" id="auth-err-name" role="alert" class="mt-1.5 text-xs font-medium text-red-700">
              {{ resolveMessage(fieldErrors.displayName) }}
            </p>
          </div>

          <!-- Email Field (Login / Register / Forgot Step 1) -->
          <div v-if="!(mode === 'forgot' && forgotStep === 2)">
            <label class="mb-1.5 block text-sm font-medium text-slate-800" for="auth-email">
              {{ tr('อีเมล', 'Email') }}
            </label>
            <input
              id="auth-email"
              ref="emailInputRef"
              v-model="email"
              type="email"
              autocomplete="email"
              :disabled="isServiceUnavailable || submitting"
              :placeholder="tr('name@college.ac.th', 'name@college.ac.th')"
              class="auth-field min-h-11 w-full rounded-xl border px-3.5 text-base text-slate-900 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
              :class="fieldErrors.email ? 'auth-field-error' : ''"
              :aria-invalid="Boolean(fieldErrors.email)"
              :aria-describedby="fieldErrors.email ? 'auth-err-email' : undefined"
            />
            <p v-if="fieldErrors.email" id="auth-err-email" role="alert" class="mt-1.5 text-xs font-medium text-red-700">
              {{ resolveMessage(fieldErrors.email) }}
            </p>
          </div>

          <!-- Login / Register: Password Field + Generous Touch Targets (F8, F10) -->
          <div v-if="mode === 'login' || mode === 'register'">
            <div class="mb-1 flex items-center justify-between gap-2">
              <label class="text-sm font-medium text-slate-800" for="auth-password">
                {{ tr('รหัสผ่าน', 'Password') }}
              </label>
              <button
                v-if="mode === 'login' && canPasswordReset"
                type="button"
                class="-mr-2 inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-sm font-semibold text-primary-700 underline-offset-4 hover:underline"
                @click="switchMode('forgot')"
              >
                {{ tr('ลืมรหัสผ่าน?', 'Forgot password?') }}
              </button>
            </div>
            <div class="relative">
              <input
                id="auth-password"
                ref="passwordInputRef"
                v-model="password"
                :type="showPassword ? 'text' : 'password'"
                :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
                :disabled="isServiceUnavailable || submitting"
                :placeholder="mode === 'register' ? tr('อย่างน้อย 8 ตัวอักษร', 'At least 8 characters') : tr('กรอกรหัสผ่าน', 'Enter your password')"
                class="auth-field min-h-11 w-full rounded-xl border pl-3.5 pr-12 text-base text-slate-900 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                :class="fieldErrors.password ? 'auth-field-error' : ''"
                :aria-invalid="Boolean(fieldErrors.password)"
                :aria-describedby="
                  [
                    fieldErrors.password ? 'auth-err-password' : null,
                    mode === 'register' && password.length > 0 ? 'auth-pw-strength' : null,
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                "
              />
              <button
                type="button"
                class="absolute right-0 top-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-xl text-slate-500 transition-colors hover:text-slate-800"
                :disabled="isServiceUnavailable || submitting"
                :aria-pressed="showPassword"
                :aria-label="showPassword ? tr('ซ่อนรหัสผ่าน', 'Hide password') : tr('แสดงรหัสผ่าน', 'Show password')"
                @click="showPassword = !showPassword"
              >
                <EyeOff v-if="showPassword" class="size-5" aria-hidden="true" />
                <Eye v-else class="size-5" aria-hidden="true" />
              </button>
            </div>
            <p v-if="fieldErrors.password" id="auth-err-password" role="alert" class="mt-1.5 text-xs font-medium text-red-700">
              {{ resolveMessage(fieldErrors.password) }}
            </p>
            <PasswordStrengthMeter v-if="mode === 'register'" id="auth-pw-strength" :password="password" />
          </div>

          <!-- Forgot Password Step 2: Strict 6-Digit OTP + Edit Email + 60s Resend Cooldown (F3, F4, F10) -->
          <template v-if="mode === 'forgot' && forgotStep === 2">
            <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-700">
              <p class="break-all font-medium text-slate-900">{{ resetSentEmail }}</p>
              <div class="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2.5 text-xs font-semibold text-primary-700 underline-offset-4 hover:bg-slate-100 hover:underline"
                  @click="handleEditRecoveryEmail"
                >
                  {{ tr('แก้ไขอีเมล', 'Edit email') }}
                </button>
                <span class="text-slate-300" aria-hidden="true">·</span>
                <button
                  type="button"
                  class="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-primary-700 underline-offset-4 hover:bg-slate-100 hover:underline disabled:cursor-not-allowed disabled:text-slate-500 disabled:no-underline"
                  :disabled="resendCooldown > 0 || resending || submitting"
                  @click="handleResendOtp"
                >
                  <Loader2 v-if="resending" class="size-3.5 animate-spin" aria-hidden="true" />
                  <span>
                    {{
                      resendCooldown > 0
                        ? tr(`ส่งรหัสอีกครั้ง (${resendCooldown} วิ)`, `Resend code (${resendCooldown}s)`)
                        : tr('ส่งรหัสอีกครั้ง', 'Resend code')
                    }}
                  </span>
                </button>
              </div>
            </div>

            <div>
              <label class="mb-1.5 block text-sm font-medium text-slate-800" for="auth-otp">
                {{ tr('รหัสยืนยัน 6 หลัก', '6-digit verification code') }}
              </label>
              <input
                id="auth-otp"
                ref="otpInputRef"
                v-model="otpCode"
                type="text"
                inputmode="numeric"
                maxlength="6"
                autocomplete="one-time-code"
                :disabled="isServiceUnavailable || submitting"
                :placeholder="tr('กรอกรหัส 6 หลักจากอีเมล', 'Enter 6-digit code')"
                class="auth-field min-h-11 w-full rounded-xl border px-3.5 font-mono text-base tracking-[0.25em] text-slate-900 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                :class="fieldErrors.otpCode ? 'auth-field-error' : ''"
                :aria-invalid="Boolean(fieldErrors.otpCode)"
                :aria-describedby="fieldErrors.otpCode ? 'auth-err-otp' : undefined"
              />
              <p v-if="fieldErrors.otpCode" id="auth-err-otp" role="alert" class="mt-1.5 text-xs font-medium text-red-700">
                {{ resolveMessage(fieldErrors.otpCode) }}
              </p>
            </div>

            <div>
              <label class="mb-1.5 block text-sm font-medium text-slate-800" for="auth-new-pw">
                {{ tr('รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)', 'New password (at least 8 characters)') }}
              </label>
              <div class="relative">
                <input
                  id="auth-new-pw"
                  ref="newPasswordInputRef"
                  v-model="newPassword"
                  :type="showNewPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  :disabled="isServiceUnavailable || submitting"
                  :placeholder="tr('กรอกรหัสผ่านใหม่', 'Enter new password')"
                  class="auth-field min-h-11 w-full rounded-xl border pl-3.5 pr-12 text-base text-slate-900 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                  :class="fieldErrors.newPassword ? 'auth-field-error' : ''"
                  :aria-invalid="Boolean(fieldErrors.newPassword)"
                  :aria-describedby="
                    [
                      fieldErrors.newPassword ? 'auth-err-new-pw' : null,
                      newPassword.length > 0 ? 'auth-new-pw-strength' : null,
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined
                  "
                />
                <button
                  type="button"
                  class="absolute right-0 top-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-xl text-slate-500 transition-colors hover:text-slate-800"
                  :disabled="isServiceUnavailable || submitting"
                  :aria-pressed="showNewPassword"
                  :aria-label="showNewPassword ? tr('ซ่อนรหัสผ่านใหม่', 'Hide new password') : tr('แสดงรหัสผ่านใหม่', 'Show new password')"
                  @click="showNewPassword = !showNewPassword"
                >
                  <EyeOff v-if="showNewPassword" class="size-5" aria-hidden="true" />
                  <Eye v-else class="size-5" aria-hidden="true" />
                </button>
              </div>
              <p v-if="fieldErrors.newPassword" id="auth-err-new-pw" role="alert" class="mt-1.5 text-xs font-medium text-red-700">
                {{ resolveMessage(fieldErrors.newPassword) }}
              </p>
              <PasswordStrengthMeter id="auth-new-pw-strength" :password="newPassword" />
            </div>
          </template>

          <!-- Single Clear Primary Action Button (F5: >= 5.48:1 contrast, F12) -->
          <button
            type="submit"
            class="auth-submit-btn inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="submitting || isServiceUnavailable"
          >
            <Loader2 v-if="submitting" class="size-4 animate-spin" aria-hidden="true" />
            <span>
              {{
                submitting
                  ? tr('กำลังดำเนินการ...', 'Working...')
                  : mode === 'register'
                    ? tr('สมัครสมาชิก', 'Create account')
                    : mode === 'forgot'
                      ? forgotStep === 1
                        ? tr('ส่งรหัสยืนยัน 6 หลัก', 'Send 6-digit code')
                        : tr('ตั้งรหัสผ่านใหม่', 'Reset password')
                      : tr('เข้าสู่ระบบ', 'Sign in')
              }}
            </span>
          </button>

          <button
            v-if="mode === 'forgot'"
            type="button"
            class="btn-ghost min-h-11 w-full rounded-xl text-sm"
            @click="switchMode('login')"
          >
            <ArrowLeft class="size-4" aria-hidden="true" />
            <span>{{ tr('กลับไปหน้าเข้าสู่ระบบ', 'Back to sign in') }}</span>
          </button>
        </form>

        <!-- Official Google Sign-In Section: No stray divider on load failure + ResizeObserver clamped (F2, F17, F23) -->
        <div v-if="showGoogleSection && !isServiceLoading" ref="googleWrapRef" class="mt-6 w-full min-w-0 overflow-hidden">
          <template v-if="googleState !== 'failed'">
            <div class="mb-4 flex items-center gap-3">
              <div class="h-px flex-1 bg-slate-200" aria-hidden="true" />
              <span class="text-xs font-medium text-slate-500">{{ tr('หรือ', 'Or') }}</span>
              <div class="h-px flex-1 bg-slate-200" aria-hidden="true" />
            </div>
            <div ref="googleBtnRef" class="flex min-h-11 w-full min-w-0 items-center justify-center overflow-hidden" />
          </template>
          <div
            v-else
            role="status"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600"
          >
            <span>{{ tr('โหลดปุ่มเข้าสู่ระบบด้วย Google ไม่สำเร็จ', 'Google sign-in is temporarily unavailable.') }}</span>
            <button
              type="button"
              class="inline-flex min-h-9 cursor-pointer items-center font-semibold text-primary-700 underline-offset-4 hover:underline"
              @click="syncGoogleButton(true)"
            >
              {{ tr('ลองใหม่', 'Retry') }}
            </button>
          </div>
        </div>

        <!-- Secondary Registration / Sign-in Navigation Link (F12, F21) -->
        <div v-if="mode === 'login' && canSelfRegister && !isServiceLoading" class="mt-6 text-center text-sm text-slate-600">
          <span>{{ tr('ยังไม่มีบัญชี?', 'Don’t have an account?') }}</span>
          <button
            type="button"
            class="ml-1 inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 font-semibold text-primary-700 underline-offset-4 hover:underline"
            @click="switchMode('register')"
          >
            {{ tr('สมัครสมาชิก', 'Register') }}
          </button>
        </div>

        <div v-else-if="mode === 'register' && !isServiceLoading" class="mt-6 text-center text-sm text-slate-600">
          <span>{{ tr('มีบัญชีอยู่แล้ว?', 'Already have an account?') }}</span>
          <button
            type="button"
            class="ml-1 inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 font-semibold text-primary-700 underline-offset-4 hover:underline"
            @click="switchMode('login')"
          >
            {{ tr('เข้าสู่ระบบ', 'Sign in') }}
          </button>
        </div>

        <!-- Honest Guidance Note for First-Time Staff (F16: no invented contacts or fake restrictions) -->
        <p class="mt-5 text-center text-xs leading-relaxed text-slate-500">
          {{
            tr(
              'สำหรับอาจารย์และเจ้าหน้าที่งานจัดตาราง หากพบปัญหาการเข้าใช้งาน กรุณาติดต่อผู้ดูแลระบบของวิทยาลัย',
              'For instructors and scheduling staff. Contact your college administrator if you need account assistance.',
            )
          }}
        </p>
      </div>

      <!-- Mobile Footer -->
      <footer class="pt-4 text-center text-xs text-slate-500 lg:hidden">
        {{ tr('© 2026 ระบบจัดตารางสอนอาชีวศึกษา', '© 2026 Vocational Timetable Scheduler') }}
      </footer>
    </main>
  </div>
</template>

<style scoped>
.auth-form-pane {
  background-color: #ffffff;
}

.auth-brand-pane {
  background: linear-gradient(160deg, #064e3b 0%, #053e30 55%, #032920 100%);
}

.auth-submit-btn {
  background-color: #047857;
}

.auth-submit-btn:hover:not(:disabled) {
  background-color: #065f46;
}

.auth-field {
  background-color: #ffffff;
  border-color: #94a3b8;
  caret-color: #047857;
}

.auth-field:hover:not(:disabled) {
  border-color: #64748b;
}

.auth-field:focus {
  border-color: #047857;
  outline: none;
  box-shadow: 0 0 0 3px rgba(4, 120, 87, 0.16);
}

.auth-field-error {
  border-color: #dc2626 !important;
}

/* High-contrast dark ink on pale sample cells in both light & dark themes (F7) */
.sample-timetable-cell {
  color: #052e26;
}

.sample-cell-emerald {
  background-color: #d1fae5;
  color: #052e26;
}

.sample-cell-teal {
  background-color: #ccfbf1;
  color: #052e26;
}

.sample-cell-sky {
  background-color: #e0f2fe;
  color: #0c2d48;
}

.sample-cell-amber {
  background-color: #fef3c7;
  color: #3b2306;
}

.sample-cell-indigo {
  background-color: #e0e7ff;
  color: #1e1b4b;
}

.sample-cell-cyan {
  background-color: #cffafe;
  color: #052e26;
}

.sample-cell-lime {
  background-color: #ecfccb;
  color: #1a2e05;
}

.sample-cell-activity {
  background-color: #e2e8f0;
  color: #0f172a;
}
</style>

<!-- Unscoped dark-mode rules prevent @vue/compiler-sfc scoped selector stripping (AGENTS.md Rule 1) -->
<style>
:root[data-theme="dark"] .auth-form-pane {
  background-color: #0d1714;
  color: #f1f5f9;
}

:root[data-theme="dark"] .auth-brand-pane {
  background: linear-gradient(160deg, #053d2e 0%, #042b21 55%, #021a14 100%);
}

/* F5: Maintain >= 5.48:1 white text contrast on primary button & >= 7.68:1 on hover in dark mode */
:root[data-theme="dark"] .auth-submit-btn {
  background-color: #047857;
  color: #ffffff;
}

:root[data-theme="dark"] .auth-submit-btn:hover:not(:disabled) {
  background-color: #065f46;
}

/* F15: Input borders achieve > 3.8:1 contrast against adjacent dark surfaces */
:root[data-theme="dark"] .auth-field {
  background-color: #13221e;
  border-color: #5f8a7d;
  color: #f8fafc;
  caret-color: #34d399;
}

:root[data-theme="dark"] .auth-field:hover:not(:disabled) {
  border-color: #7ea89b;
}

:root[data-theme="dark"] .auth-field:focus {
  border-color: #34d399;
  box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.2);
}

:root[data-theme="dark"] .auth-field-error {
  border-color: #f87171 !important;
}

/* F7: Protect pale sample timetable cells and dark ink from global dark-mode text overrides */
:root[data-theme="dark"] .sample-cell-emerald {
  background-color: #d1fae5 !important;
  color: #052e26 !important;
}

:root[data-theme="dark"] .sample-cell-teal {
  background-color: #ccfbf1 !important;
  color: #052e26 !important;
}

:root[data-theme="dark"] .sample-cell-sky {
  background-color: #e0f2fe !important;
  color: #0c2d48 !important;
}

:root[data-theme="dark"] .sample-cell-amber {
  background-color: #fef3c7 !important;
  color: #3b2306 !important;
}

:root[data-theme="dark"] .sample-cell-indigo {
  background-color: #e0e7ff !important;
  color: #1e1b4b !important;
}

:root[data-theme="dark"] .sample-cell-cyan {
  background-color: #cffafe !important;
  color: #052e26 !important;
}

:root[data-theme="dark"] .sample-cell-lime {
  background-color: #ecfccb !important;
  color: #1a2e05 !important;
}

:root[data-theme="dark"] .sample-cell-activity {
  background-color: #e2e8f0 !important;
  color: #0f172a !important;
}
</style>
