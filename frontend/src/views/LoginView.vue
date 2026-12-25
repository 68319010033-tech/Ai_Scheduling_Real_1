<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
  Wifi,
  WifiOff,
} from 'lucide-vue-next'
import PreferenceControls from '../components/PreferenceControls.vue'
import { tr } from '../lib/preferences'
import { useAuth } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuth()

const mode = ref('login') // 'login' | 'register' | 'forgot'
const forgotStep = ref(1) // 1 = request OTP, 2 = enter OTP + new password
const displayName = ref('')
const email = ref('')
const password = ref('')
const otpCode = ref('')
const newPassword = ref('')
const showPassword = ref(false)
const submitting = ref(false)
const fieldErrors = ref({})
const formError = ref('')
const formNotice = ref('')
const googleBtnRef = ref(null)

const orbitRadii = [273, 334, 405, 486, 580, 685, 805]

const canSelfRegister = computed(() => auth.authConfig?.selfRegister !== false)
const canPasswordReset = computed(() => auth.authConfig?.passwordResetEnabled !== false)
const canGoogleSignIn = computed(() => Boolean(auth.authConfig?.googleEnabled && auth.authConfig?.googleClientId))

const sampleRows = computed(() => [
  {
    day: tr('จ.', 'Mon'),
    slots: [
      { span: 2, code: '30000-1102', room: 'LR01', tone: 'bg-emerald-200 text-emerald-950' },
      { span: 2, code: '30238-2001', room: 'LR04', tone: 'bg-teal-200 text-teal-950' },
      { span: 0, lunch: true },
      { span: 4, code: '30286-2002', room: 'CL01', tone: 'bg-sky-200 text-sky-950' },
    ],
  },
  {
    day: tr('อ.', 'Tue'),
    slots: [
      { span: 3, code: '30000-1309', room: 'LR05', tone: 'bg-amber-200 text-amber-950' },
      { span: 1, empty: true },
      { span: 0, lunch: true },
      { span: 4, code: '30289-2003', room: 'CL03', tone: 'bg-indigo-200 text-indigo-950' },
    ],
  },
  {
    day: tr('พ.', 'Wed'),
    slots: [
      { span: 2, code: '30263-2005', room: 'CL02', tone: 'bg-cyan-200 text-cyan-950' },
      { span: 2, code: '30000-1206', room: 'HL01', tone: 'bg-lime-200 text-lime-950' },
      { span: 0, lunch: true },
      { span: 2, empty: true },
      { span: 2, activity: true, label: tr('กิจกรรมฯ', 'Activity') },
    ],
  },
])

function validateForm() {
  const errors = {}
  if (mode.value === 'register' && !displayName.value.trim()) {
    errors.displayName = tr('กรุณากรอกชื่อ-นามสกุล หรือชื่อผู้ใช้งาน', 'Please enter your name')
  }
  if (!email.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    errors.email = tr('กรุณากรอกรูปแบบอีเมลให้ถูกต้อง', 'Please enter a valid email address')
  }
  if (mode.value === 'login' || mode.value === 'register') {
    const minLen = mode.value === 'login' ? 6 : 8
    if (!password.value || password.value.length < minLen) {
      errors.password = tr(
        `รหัสผ่านต้องมีอย่างน้อย ${minLen} ตัวอักษร`,
        `Password must be at least ${minLen} characters`,
      )
    }
  } else if (mode.value === 'forgot' && forgotStep.value === 2) {
    if (!otpCode.value.trim() || otpCode.value.trim().length < 4) {
      errors.otpCode = tr('กรุณากรอกรหัส OTP ที่ได้รับทางอีเมล', 'Please enter the OTP code from your email')
    }
    if (!newPassword.value || newPassword.value.length < 8) {
      errors.newPassword = tr('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร', 'New password must be at least 8 characters')
    }
  }
  fieldErrors.value = errors
  return Object.keys(errors).length === 0
}

function mapAuthError(err) {
  const code = err?.code || ''
  if (code === 'EMAIL_EXISTS') {
    return tr('อีเมลนี้ถูกสมัครใช้งานแล้ว กรุณาเข้าสู่ระบบแทน', 'This email is already registered. Please sign in.')
  }
  if (code === 'ACCOUNT_NOT_FOUND') {
    return tr('ไม่พบบัญชีผู้ใช้นี้ กรุณาตรวจสอบอีเมลหรือสมัครสมาชิกใหม่', 'Account not found. Check your email or register.')
  }
  if (code === 'INVALID_CREDENTIALS') {
    return tr('อีเมลหรือรหัสผ่านไม่ถูกต้อง', 'Invalid email or password.')
  }
  if (code === 'INVALID_OTP') {
    return tr('รหัส OTP ไม่ถูกต้องหรือหมดอายุแล้ว กรุณาขอรหัสใหม่', 'Invalid or expired OTP code. Please request a new one.')
  }
  if (code === 'NETWORK_UNAVAILABLE') {
    return tr('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ในขณะนี้', 'Unable to reach the authentication server.')
  }
  return err?.message || tr('ไม่สามารถดำเนินการได้ กรุณาลองใหม่อีกครั้ง', 'Unable to complete request. Please try again.')
}

async function handleSubmit() {
  formError.value = ''
  formNotice.value = ''
  if (!validateForm()) return
  submitting.value = true
  try {
    if (mode.value === 'forgot') {
      if (forgotStep.value === 1) {
        const res = await auth.requestPasswordResetOtp(email.value)
        forgotStep.value = 2
        formNotice.value =
          res.mode === 'local'
            ? tr(
                `โหมดทดสอบออฟไลน์: รหัส OTP จำลองคือ ${res.simulatedCode} (เมื่อเชื่อม Backend จะส่งทางอีเมล Brevo จริง)`,
                `Offline preview mode: simulated OTP is ${res.simulatedCode} (live Backend sends via Brevo email).`,
              )
            : tr(
                'หากอีเมลนี้มีอยู่ในระบบ เราได้ส่งรหัส OTP สำหรับรีเซ็ตรหัสผ่านให้เรียบร้อยแล้ว',
                'If this email exists, a reset OTP code has been sent to your inbox.',
              )
      } else {
        await auth.confirmPasswordResetOtp({
          email: email.value,
          code: otpCode.value,
          newPassword: newPassword.value,
        })
        switchMode('login')
        formNotice.value = tr('ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่', 'Password updated! Please sign in with your new password.')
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
    const nextPath = typeof route.query.next === 'string' ? route.query.next : '/'
    router.replace(nextPath)
  } catch (err) {
    formError.value = mapAuthError(err)
  } finally {
    submitting.value = false
  }
}

function switchMode(nextMode) {
  mode.value = nextMode
  forgotStep.value = 1
  password.value = ''
  otpCode.value = ''
  newPassword.value = ''
  fieldErrors.value = {}
  formError.value = ''
  formNotice.value = ''
  if (nextMode === 'login' || nextMode === 'register') {
    nextTick(() => renderGoogleButton())
  }
}

function loadGoogleScript() {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.google?.accounts?.id) return Promise.resolve(true)
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]')
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true })
      existing.addEventListener('error', () => resolve(false), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.head.appendChild(script)
  })
}

async function renderGoogleButton() {
  if (!canGoogleSignIn.value || !googleBtnRef.value) return
  const loaded = await loadGoogleScript()
  if (!loaded || !window.google?.accounts?.id || !googleBtnRef.value) return

  // Safe clamped width per AGENTS.md Rule 4
  const width = Math.max(220, Math.min(360, Math.floor(googleBtnRef.value.clientWidth || 360)))
  googleBtnRef.value.innerHTML = ''
  window.google.accounts.id.initialize({
    client_id: auth.authConfig.googleClientId,
    callback: async (response) => {
      if (!response?.credential) return
      formError.value = ''
      submitting.value = true
      try {
        await auth.signInWithGoogle(response.credential)
        const nextPath = typeof route.query.next === 'string' ? route.query.next : '/'
        router.replace(nextPath)
      } catch (err) {
        formError.value = mapAuthError(err)
      } finally {
        submitting.value = false
      }
    },
  })
  window.google.accounts.id.renderButton(googleBtnRef.value, {
    theme: 'outline',
    size: 'large',
    width,
  })
}

watch(canGoogleSignIn, (enabled) => {
  if (enabled) nextTick(() => renderGoogleButton())
})

onMounted(async () => {
  await auth.initialize()
  if (canGoogleSignIn.value) {
    nextTick(() => renderGoogleButton())
  }
})
</script>

<template>
  <main class="auth-page relative isolate flex min-h-dvh items-center justify-center overflow-hidden px-4 py-16 lg:px-8">
    <!-- Floating Theme & Language Controls -->
    <div class="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
      <PreferenceControls variant="floating" />
    </div>

    <!-- Concentric Emerald Orbit Backdrop -->
    <svg
      class="pointer-events-none fixed inset-0 -z-10 h-full w-full opacity-45"
      viewBox="0 0 1800 1800"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <g transform="translate(900 900)">
        <circle
          v-for="(radius, idx) in orbitRadii"
          :key="radius"
          cx="0"
          cy="0"
          :r="radius"
          fill="none"
          stroke="#a7f3d0"
          :stroke-opacity="0.18 - idx * 0.015"
          stroke-width="1.5"
          :stroke-dasharray="idx % 2 === 0 ? '26 16' : '14 22'"
          :class="idx % 2 === 0 ? 'orbit-cw' : 'orbit-ccw'"
        />
      </g>
    </svg>

    <div class="mx-auto grid w-full max-w-6xl items-center gap-8 lg:grid-cols-[1.15fr_460px]">
      <!-- Desktop Introduction & Sample Timetable Preview (Left) -->
      <section class="hidden space-y-6 text-white lg:block">
        <div class="inline-flex items-center gap-2 rounded-full border border-emerald-300/30 bg-emerald-950/60 px-3.5 py-1.5 text-xs font-semibold text-emerald-100">
          <ShieldCheck class="size-4 text-emerald-300" />
          <span>{{ tr('รองรับข้อมูล 9 ตาราง • เงื่อนไข H1–H12 & S1–S3', '9-Table Dataset • H1–H12 & S1–S3 Constraints') }}</span>
        </div>

        <div>
          <h1 class="text-4xl font-bold tracking-tight !text-white">
            {{ tr('ระบบจัดตารางเรียนตารางสอน', 'Vocational AI Scheduler') }}
          </h1>
          <p class="mt-2 text-lg font-semibold text-emerald-200">
            {{ tr('วิทยาลัยอาชีวศึกษา • ระบบจัดตารางอัจฉริยะ', 'Smart Timetable Optimization Workspace') }}
          </p>
          <p class="mt-3 max-w-xl text-sm leading-relaxed text-emerald-100">
            {{
              tr(
                'นำเข้าไฟล์ Excel 9 ชีตหรือ CSV 9 ไฟล์ ตรวจสอบความถูกต้องอัตโนมัติ จัดตารางปลอดการชนทั้งครู ห้อง กลุ่มเรียน และนักศึกษาข้ามกลุ่ม พร้อมเทียบผล AI vs Baseline และส่งออก CSV, Excel และ PDF',
                'Import 9-sheet Excel or 9 CSV tables, validate automatically, optimize conflict-free schedules across teachers, rooms, groups, and cross-group students, compare AI vs baselines, and export CSV, Excel, and PDF.',
              )
            }}
          </p>
        </div>

        <!-- Sample Mini Timetable Card -->
        <div class="rounded-2xl border border-white/15 bg-emerald-950/65 p-5 shadow-xl backdrop-blur-md">
          <div class="mb-3 flex items-center justify-between text-xs text-emerald-100">
            <span class="font-bold">{{ tr('ตัวอย่างตารางเรียน: ปวส.1/1 เทคโนโลยีปัญญาประดิษฐ์ (5 วัน × 8 คาบ)', 'Preview: AI-1-1 Timetable (5 Days × 8 Periods)') }}</span>
            <span class="rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
              {{ tr('ไม่ชน 0 คาบ', '0 Conflicts') }}
            </span>
          </div>

          <div class="overflow-hidden rounded-xl border border-white/15 bg-white/5 text-[11px]">
            <div class="grid grid-cols-[44px_repeat(4,1fr)_28px_repeat(4,1fr)] border-b border-white/15 bg-black/25 text-center font-semibold text-emerald-100">
              <div class="py-1.5">{{ tr('วัน', 'Day') }}</div>
              <div class="py-1.5">1</div>
              <div class="py-1.5">2</div>
              <div class="py-1.5">3</div>
              <div class="py-1.5">4</div>
              <div class="bg-amber-400/20 py-1.5 text-[10px] text-amber-200">{{ tr('พัก', 'L') }}</div>
              <div class="py-1.5">5</div>
              <div class="py-1.5">6</div>
              <div class="py-1.5">7</div>
              <div class="py-1.5">8</div>
            </div>
            <div
              v-for="row in sampleRows"
              :key="row.day"
              class="grid grid-cols-[44px_repeat(4,1fr)_28px_repeat(4,1fr)] items-stretch border-b border-white/10 last:border-b-0"
            >
              <div class="flex items-center justify-center bg-black/15 font-bold text-emerald-100">
                {{ row.day }}
              </div>
              <template v-for="(slot, idx) in row.slots" :key="idx">
                <div v-if="slot.lunch" class="flex items-center justify-center bg-amber-400/15 text-[10px] text-amber-200">
                  —
                </div>
                <div
                  v-else-if="slot.empty"
                  class="border-l border-white/10"
                  :style="{ gridColumn: `span ${slot.span} / span ${slot.span}` }"
                />
                <div
                  v-else-if="slot.activity"
                  class="flex items-center justify-center border-l border-white/10 bg-slate-800/70 px-1 py-2 text-center font-semibold text-slate-200"
                  :style="{ gridColumn: `span ${slot.span} / span ${slot.span}` }"
                >
                  {{ slot.label }}
                </div>
                <div
                  v-else
                  class="m-0.5 flex flex-col items-center justify-center rounded-md px-1 py-1.5 text-center font-semibold leading-tight"
                  :class="slot.tone"
                  :style="{ gridColumn: `span ${slot.span} / span ${slot.span}` }"
                >
                  <span class="truncate">{{ slot.code }}</span>
                  <span class="text-[10px] opacity-80">[{{ slot.room }}]</span>
                </div>
              </template>
            </div>
          </div>

          <ul class="mt-4 grid grid-cols-2 gap-2 text-xs text-emerald-100">
            <li class="flex items-center gap-2">
              <CheckCircle2 class="size-4 shrink-0 text-emerald-300" />
              <span>{{ tr('แยกคาบ 4–5 ไม่คร่อมพักเที่ยง (H9)', 'No lunch overlap P4–P5 (H9)') }}</span>
            </li>
            <li class="flex items-center gap-2">
              <CheckCircle2 class="size-4 shrink-0 text-emerald-300" />
              <span>{{ tr('รองรับเรียนรวมและข้ามกลุ่ม (H4)', 'Multi-group & retakes safe (H4)') }}</span>
            </li>
          </ul>
        </div>
      </section>

      <!-- Auth Form Card (Immediate on mobile, right column on desktop) -->
      <section class="auth-panel mx-auto w-full max-w-[460px] rounded-2xl border border-emerald-100 bg-white px-5 py-7 shadow-2xl sm:px-8 sm:py-8">
        <div class="mb-5 text-center">
          <div class="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-700">
            <CalendarDays class="size-6" />
          </div>
          <h2 class="text-xl font-bold tracking-tight sm:text-2xl">
            {{
              mode === 'register'
                ? tr('สร้างบัญชีผู้ใช้งาน', 'Create Account')
                : mode === 'forgot'
                  ? tr('รีเซ็ตรหัสผ่านด้วยรหัส OTP', 'Reset Password via OTP')
                  : tr('เข้าสู่ระบบจัดการตารางสอน', 'Sign In to Workspace')
            }}
          </h2>
          <p class="mt-1 text-xs text-slate-600 sm:text-sm">
            {{ tr('ระบบจัดตารางเรียนตารางสอน วิทยาลัยอาชีวศึกษา', 'Vocational AI Scheduler') }}
          </p>
        </div>

        <!-- Connection Mode Indicator -->
        <div
          class="mb-4 flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
          :class="auth.backendOnline ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-50 text-slate-600'"
        >
          <Wifi v-if="auth.backendOnline" class="size-3.5 text-emerald-600" />
          <WifiOff v-else class="size-3.5 text-slate-500" />
          <span>
            {{
              auth.backendOnline
                ? tr('เชื่อมต่อ Backend API พร้อมใช้งาน (:4000)', 'Connected to Backend API (:4000)')
                : tr('โหมดทดสอบฝั่ง Frontend (พร้อมต่อ Backend :4000)', 'Standalone Frontend Mode (API Ready :4000)')
            }}
          </span>
        </div>

        <!-- Mode Switcher (Login / Register) -->
        <div
          v-if="canSelfRegister && mode !== 'forgot'"
          class="mb-5 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold"
        >
          <button
            type="button"
            class="cursor-pointer rounded-lg py-2 transition-colors"
            :class="mode === 'login' ? 'bg-primary-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'"
            @click="switchMode('login')"
          >
            {{ tr('เข้าสู่ระบบ', 'Sign In') }}
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg py-2 transition-colors"
            :class="mode === 'register' ? 'bg-primary-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'"
            @click="switchMode('register')"
          >
            {{ tr('สมัครสมาชิก', 'Register') }}
          </button>
        </div>

        <div
          v-if="formNotice"
          role="status"
          aria-live="polite"
          class="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          {{ formNotice }}
        </div>

        <div
          v-if="formError"
          role="alert"
          class="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
        >
          {{ formError }}
        </div>

        <form class="space-y-4" novalidate @submit.prevent="handleSubmit">
          <div v-if="mode === 'register'">
            <label class="mb-1 block text-xs font-semibold text-slate-700" for="auth-name">
              {{ tr('ชื่อผู้ใช้งาน / ชื่อ-นามสกุล', 'Full Name') }}
            </label>
            <div class="relative">
              <User class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                id="auth-name"
                v-model="displayName"
                type="text"
                autocomplete="name"
                :placeholder="tr('เช่น อาจารย์สมชาย ใจดี', 'e.g. Somchai Jaidee')"
                class="auth-input min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm"
                :aria-invalid="Boolean(fieldErrors.displayName)"
              />
            </div>
            <p v-if="fieldErrors.displayName" role="alert" class="mt-1 text-xs text-red-600">
              {{ fieldErrors.displayName }}
            </p>
          </div>

          <div>
            <label class="mb-1 block text-xs font-semibold text-slate-700" for="auth-email">
              {{ tr('อีเมล', 'Email') }}
            </label>
            <div class="relative">
              <Mail class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                id="auth-email"
                v-model="email"
                type="email"
                autocomplete="email"
                :disabled="mode === 'forgot' && forgotStep === 2"
                :placeholder="tr('กรอกอีเมลของคุณ', 'Enter your email')"
                class="auth-input min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm"
                :aria-invalid="Boolean(fieldErrors.email)"
              />
            </div>
            <p v-if="fieldErrors.email" role="alert" class="mt-1 text-xs text-red-600">
              {{ fieldErrors.email }}
            </p>
          </div>

          <!-- Login / Register Password Field -->
          <div v-if="mode === 'login' || mode === 'register'">
            <div class="mb-1 flex items-center justify-between">
              <label class="block text-xs font-semibold text-slate-700" for="auth-password">
                {{ tr('รหัสผ่าน', 'Password') }}
              </label>
              <button
                v-if="mode === 'login' && canPasswordReset"
                type="button"
                class="cursor-pointer text-xs font-semibold text-primary-700 hover:underline"
                @click="switchMode('forgot')"
              >
                {{ tr('ลืมรหัสผ่าน?', 'Forgot password?') }}
              </button>
            </div>
            <div class="relative">
              <Lock class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                id="auth-password"
                v-model="password"
                :type="showPassword ? 'text' : 'password'"
                :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
                :placeholder="mode === 'register' ? tr('อย่างน้อย 8 ตัวอักษร', 'At least 8 characters') : tr('กรอกรหัสผ่าน', 'Enter your password')"
                class="auth-input min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-10 text-sm"
                :aria-invalid="Boolean(fieldErrors.password)"
              />
              <button
                type="button"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg p-1.5 text-slate-400 hover:text-slate-600"
                :aria-label="showPassword ? tr('ซ่อนรหัสผ่าน', 'Hide password') : tr('แสดงรหัสผ่าน', 'Show password')"
                @click="showPassword = !showPassword"
              >
                <EyeOff v-if="showPassword" class="size-4" />
                <Eye v-else class="size-4" />
              </button>
            </div>
            <p v-if="fieldErrors.password" role="alert" class="mt-1 text-xs text-red-600">
              {{ fieldErrors.password }}
            </p>
          </div>

          <!-- Forgot Password Step 2: OTP + New Password -->
          <template v-if="mode === 'forgot' && forgotStep === 2">
            <div>
              <label class="mb-1 block text-xs font-semibold text-slate-700" for="auth-otp">
                {{ tr('รหัส OTP 6 หลัก (จากอีเมล)', '6-Digit OTP Code (from email)') }}
              </label>
              <div class="relative">
                <KeyRound class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="auth-otp"
                  v-model="otpCode"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  :placeholder="tr('กรอกรหัส OTP 6 หลัก', 'Enter 6-digit OTP')"
                  class="auth-input min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 font-mono text-sm tracking-widest"
                />
              </div>
              <p v-if="fieldErrors.otpCode" role="alert" class="mt-1 text-xs text-red-600">
                {{ fieldErrors.otpCode }}
              </p>
            </div>

            <div>
              <label class="mb-1 block text-xs font-semibold text-slate-700" for="auth-new-pw">
                {{ tr('รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)', 'New Password (min 8 chars)') }}
              </label>
              <div class="relative">
                <Lock class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="auth-new-pw"
                  v-model="newPassword"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  :placeholder="tr('กรอกรหัสผ่านใหม่', 'Enter new password')"
                  class="auth-input min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-10 text-sm"
                />
                <button
                  type="button"
                  class="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg p-1.5 text-slate-400 hover:text-slate-600"
                  :aria-label="showPassword ? tr('ซ่อนรหัสผ่าน', 'Hide password') : tr('แสดงรหัสผ่าน', 'Show password')"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" class="size-4" />
                  <Eye v-else class="size-4" />
                </button>
              </div>
              <p v-if="fieldErrors.newPassword" role="alert" class="mt-1 text-xs text-red-600">
                {{ fieldErrors.newPassword }}
              </p>
            </div>
          </template>

          <button type="submit" class="btn min-h-11 w-full rounded-xl text-sm" :disabled="submitting">
            <Loader2 v-if="submitting" class="size-4 animate-spin" />
            <span>
              {{
                submitting
                  ? tr('กำลังดำเนินการ...', 'Processing...')
                  : mode === 'register'
                    ? tr('สมัครสมาชิกและเข้าใช้งาน', 'Create Account & Sign In')
                    : mode === 'forgot'
                      ? forgotStep === 1
                        ? tr('ส่งรหัส OTP ไปยังอีเมล', 'Send OTP to Email')
                        : tr('ยืนยันรหัส OTP และตั้งรหัสผ่านใหม่', 'Verify OTP & Reset Password')
                      : tr('เข้าสู่ระบบ', 'Sign In')
              }}
            </span>
          </button>

          <button
            v-if="mode === 'forgot'"
            type="button"
            class="btn-ghost min-h-10 w-full rounded-xl text-xs"
            @click="switchMode('login')"
          >
            <ArrowLeft class="size-4" />
            <span>{{ tr('กลับไปหน้าเข้าสู่ระบบ', 'Back to Sign In') }}</span>
          </button>
        </form>

        <!-- Google Sign-In Section (renders automatically when enabled in /api/auth/config) -->
        <div v-if="canGoogleSignIn && mode !== 'forgot'" class="mt-5 border-t border-slate-200 pt-4">
          <p class="mb-3 text-center text-xs text-slate-500">
            {{ tr('หรือเข้าสู่ระบบด้วยบัญชี Google', 'Or continue with Google') }}
          </p>
          <div ref="googleBtnRef" class="flex justify-center" />
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.auth-page {
  background: radial-gradient(ellipse at 50% 48%, #087158 0%, #064e3b 46%, #032c22 100%);
}

@keyframes orbit-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.orbit-cw {
  animation: orbit-spin 90s linear infinite;
}

.orbit-ccw {
  animation: orbit-spin 120s linear infinite reverse;
}
</style>

<!-- Unscoped block prevents @vue/compiler-sfc scoped dark-mode bug -->
<style>
:root[data-theme="dark"] .auth-page {
  background: radial-gradient(ellipse at 50% 48%, #074637 0%, #04241c 52%, #031510 100%);
}
</style>
