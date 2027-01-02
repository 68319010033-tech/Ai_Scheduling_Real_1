import { computed, ref } from 'vue'

const THEME_KEY = 'vais-theme'
const LANG_KEY = 'vais-lang'
const APP_TITLE_TH = 'ระบบจัดตารางเรียนตารางสอน วิทยาลัยอาชีวศึกษา'
const APP_TITLE_EN = 'Vocational AI Scheduler'

const readStorage = (key) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const writeStorage = (key, value) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable */
  }
}

function detectInitialTheme() {
  const saved = readStorage(THEME_KEY)
  if (saved === 'light' || saved === 'dark') return saved
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

export const theme = ref(detectInitialTheme())
// Fresh session opens in Thai by default (CLAUDE-frontend.md)
export const lang = ref(readStorage(LANG_KEY) === 'en' ? 'en' : 'th')
export const isDark = computed(() => theme.value === 'dark')
export const isEn = computed(() => lang.value === 'en')

export function applyTheme(value = theme.value) {
  if (typeof document === 'undefined') return
  const mode = value === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = mode
  document.documentElement.classList.toggle('dark', mode === 'dark')
  document.documentElement.style.colorScheme = mode
}

export function applyLang(value = lang.value) {
  if (typeof document === 'undefined') return
  const code = value === 'en' ? 'en' : 'th'
  document.documentElement.lang = code
  document.title = code === 'en' ? APP_TITLE_EN : APP_TITLE_TH
}

export function setTheme(next) {
  const mode = next === 'dark' ? 'dark' : 'light'
  theme.value = mode
  writeStorage(THEME_KEY, mode)
  applyTheme(mode)
}

export function toggleTheme() {
  setTheme(theme.value === 'dark' ? 'light' : 'dark')
}

export function setLang(next) {
  const code = next === 'en' ? 'en' : 'th'
  lang.value = code
  writeStorage(LANG_KEY, code)
  applyLang(code)
}

export function toggleLang() {
  setLang(lang.value === 'en' ? 'th' : 'en')
}

export function tr(th, en) {
  return lang.value === 'en' ? en : th
}

export function initPreferences() {
  applyTheme(theme.value)
  applyLang(lang.value)
}

initPreferences()
