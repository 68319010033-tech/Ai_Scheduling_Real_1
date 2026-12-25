const STORAGE_KEY = 'vais-export-branding'

export function loadExportBranding(defaultTerm = '') {
  const fallback = {
    institutionName: '',
    logoDataUrl: '',
    termLabel: defaultTerm || '',
    dateRangeNote: '',
    advisorName: '',
    homeroomNote: 'โฮมรูม',
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return {
      institutionName: String(parsed?.institutionName || ''),
      logoDataUrl: String(parsed?.logoDataUrl || ''),
      termLabel: String(parsed?.termLabel || defaultTerm || ''),
      dateRangeNote: String(parsed?.dateRangeNote || ''),
      advisorName: String(parsed?.advisorName || ''),
      homeroomNote: parsed?.homeroomNote !== undefined ? String(parsed.homeroomNote) : 'โฮมรูม',
    }
  } catch {
    return fallback
  }
}

export function saveExportBranding(branding) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        institutionName: String(branding?.institutionName || ''),
        logoDataUrl: String(branding?.logoDataUrl || ''),
        termLabel: String(branding?.termLabel || ''),
        dateRangeNote: String(branding?.dateRangeNote || ''),
        advisorName: String(branding?.advisorName || ''),
        homeroomNote: String(branding?.homeroomNote ?? ''),
      }),
    )
    return true
  } catch {
    return false
  }
}

/**
 * Resize uploaded logo file into a crisp square-bounded PNG Data URL (max 240x240)
 * so both ExcelJS addImage() and PDF/Print render cleanly and localStorage stays small.
 */
export function convertLogoFileToPngDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected'))
      return
    }
    if (!file.type.startsWith('image/')) {
      reject(new Error('กรุณาเลือกไฟล์รูปภาพ (.png, .jpg, .webp, .svg)'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('ไฟล์รูปภาพไม่ถูกต้อง'))
      img.onload = () => {
        const maxDim = 240
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1))
        const w = Math.max(1, Math.round((img.width || maxDim) * scale))
        const h = Math.max(1, Math.round((img.height || maxDim) * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(String(reader.result || ''))
          return
        }
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/png'))
      }
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  })
}

/**
 * Format Thai day label with prefix "วัน..." (matches official สอศ. sheet style).
 */
export function formatOfficialThaiDay(day) {
  const s = String(day || '').trim()
  if (!s) return ''
  if (s.startsWith('วัน')) return s
  if (['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'].includes(s)) {
    return `วัน${s}`
  }
  return s
}

/**
 * Parse Thai termLabel such as "ภาคเรียนที่ 1 ปีการศึกษา 2569" into { term, year } when possible.
 */
export function parseTermAndYear(termLabel) {
  const raw = String(termLabel || '').trim()
  if (!raw) return { term: '', year: '', raw: '' }
  const m = raw.match(/ภาคเรียน(?:ที่)?\s*(\S+)\s*ปีการศึกษา\s*(\S+)/)
  if (m) return { term: m[1], year: m[2], raw }
  return { term: raw, year: '', raw }
}

export const OFFICIAL_SLOT_HEADERS = [
  { col: 1, dataPeriod: 1, time: '08:00-09:00', isLunch: false },
  { col: 2, dataPeriod: 2, time: '09:00-10:00', isLunch: false },
  { col: 3, dataPeriod: 3, time: '10:00-11:00', isLunch: false },
  { col: 4, dataPeriod: 4, time: '11:00-12:00', isLunch: false },
  { col: 5, dataPeriod: null, time: '12:00-13:00', isLunch: true },
  { col: 6, dataPeriod: 5, time: '13:00-14:00', isLunch: false },
  { col: 7, dataPeriod: 6, time: '14:00-15:00', isLunch: false },
  { col: 8, dataPeriod: 7, time: '15:00-16:00', isLunch: false },
  { col: 9, dataPeriod: 8, time: '16:00-17:00', isLunch: false },
  { col: 10, dataPeriod: 9, time: '17:00-18:00', isLunch: false },
  { col: 11, dataPeriod: 10, time: '18:00-19:00', isLunch: false },
  { col: 12, dataPeriod: 11, time: '19:00-20:00', isLunch: false },
]
