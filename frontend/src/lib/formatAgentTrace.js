import { tr } from './preferences'

function formatDuration(ms) {
  if (ms === undefined || ms === null || ms === '') return ''
  const num = Number(ms)
  if (!Number.isFinite(num) || num <= 0) return ''
  if (num >= 1000) {
    return tr(`${(num / 1000).toFixed(2)} วินาที`, `${(num / 1000).toFixed(2)}s`)
  }
  const rounded = Math.round(num * 10) / 10
  return tr(`${rounded} มิลลิวินาที`, `${rounded} ms`)
}

function parseNum(raw) {
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  if (!text || text.toLowerCase() === 'none' || text.toLowerCase() === 'null') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

function formatStatusBadge(status, fallbackTone = 'slate') {
  const s = String(status || '').toLowerCase()
  if (s === 'passed') return { label: tr('ผ่าน', 'Passed'), tone: 'emerald' }
  if (s === 'optimal') return { label: tr('ดีที่สุด', 'Optimal'), tone: 'emerald' }
  if (s === 'feasible') return { label: tr('สำเร็จ', 'Done'), tone: 'emerald' }
  if (s === 'partial') return { label: tr('จัดได้บางส่วน', 'Partial'), tone: 'amber' }
  if (s === 'skipped') return { label: tr('ข้ามขั้นนี้', 'Skipped'), tone: 'slate' }
  if (s === 'failed' || s === 'infeasible') return { label: tr('พบข้อติดขัด', 'Blocked'), tone: 'red' }
  if (s === 'unknown') return { label: tr('ใช้ผลขั้นก่อนหน้า', 'Kept prior'), tone: 'slate' }
  return { label: status ? String(status) : '', tone: fallbackTone }
}

const LOCAL_PHASE_LABELS = {
  init: ['เตรียมข้อมูล', 'Prepare'],
  precheck: ['ตรวจสอบข้อมูล', 'Pre-check'],
  constructive: ['จัดวางตารางเบื้องต้น', 'Initial placement'],
  search: ['จัดวางคาบเรียน', 'Place classes'],
  csp: ['จัดวางตามกฎหลัก', 'Hard-rule placement'],
  repair: ['แก้คาบชน', 'Resolve conflicts'],
  optimize: ['ปรับสมดุลตาราง', 'Optimize balance'],
  polish: ['ปรับแต่งตาราง', 'Polish schedule'],
  audit: ['ตรวจสอบกฎทั้งหมด', 'Audit rules'],
  done: ['สรุปผล', 'Summary'],
}

/**
 * Convert raw backend or local-solver agentTrace step into clear,
 * non-technical Thai/English copy for end users.
 */
export function formatAgentTraceStep(step, idx = 0) {
  const stepLabel = tr(`ขั้นที่ ${idx + 1}`, `Step ${idx + 1}`)

  if (!step || typeof step !== 'object') {
    return {
      stepLabel,
      title: '',
      description: String(step || ''),
      statusLabel: '',
      statusTone: 'slate',
      durationLabel: '',
    }
  }

  const durationLabel = formatDuration(step.durationMs ?? step.elapsedMs)
  const agent = String(step.agent || '')
  const status = String(step.status || '').toLowerCase()
  const details = String(step.details || '')

  // 1. Backend Python solver steps (structured by agent name)
  if (agent === 'FeasibilityPrecheckAgent') {
    const title = tr('ตรวจสอบความพร้อมข้อมูลและเงื่อนไข', 'Pre-check data & constraints')
    const badge = formatStatusBadge(status)
    const m = details.match(/(\d+)\s+meetings,\s*(\d+)\s+rooms,\s*(\d+)\s+blocking/i)
    let description = ''
    if (m) {
      const [, meetings, rooms, blocking] = m
      if (Number(blocking) === 0) {
        description = tr(
          `ตรวจ ${meetings} ช่วงเรียน และ ${rooms} ห้องเรียนแล้ว — พร้อมจัดตาราง ไม่มีข้อติดขัด`,
          `Checked ${meetings} class blocks across ${rooms} rooms — ready with no blocking issues.`,
        )
      } else {
        description = tr(
          `ตรวจ ${meetings} ช่วงเรียน และ ${rooms} ห้องเรียน — พบข้อติดขัด ${blocking} รายการ`,
          `Checked ${meetings} class blocks across ${rooms} rooms — found ${blocking} blocking issue(s).`,
        )
      }
    } else {
      description = status === 'failed'
        ? tr('พบเงื่อนไขที่ขัดแย้งกันก่อนเริ่มจัดตาราง', 'Found conflicting constraints before scheduling.')
        : tr('ข้อมูลและเงื่อนไขทั้งหมดพร้อมสำหรับจัดตาราง', 'All input data and constraints are ready.')
    }
    return { stepLabel, title, description, statusLabel: badge.label, statusTone: badge.tone, durationLabel }
  }

  if (agent === 'WarmStartHintAgent') {
    const title = tr('จัดวางตารางเบื้องต้นแบบไม่ชนกัน', 'Initial conflict-free placement')
    const badge = formatStatusBadge(status)
    const m = details.match(/softCost=(\d+(?:\.\d+)?)/i)
    const cost = m ? m[1] : null
    let description = ''
    if (status === 'feasible') {
      description = cost !== null
        ? tr(
            `จัดวางครบทุกวิชาโดยไม่มีคาบชนกัน (คะแนนความไม่สมดุล: ${cost})`,
            `Placed all classes with 0 conflicts (soft penalty: ${cost}).`,
          )
        : tr('จัดวางครบทุกวิชาโดยไม่มีคาบชนกันเรียบร้อยแล้ว', 'Placed all classes with 0 hard conflicts.')
    } else {
      description = tr('ส่งต่อให้ตัวปรับแต่งหลักจัดวางตารางโดยตรง', 'Handed off directly to the main optimizer.')
    }
    return { stepLabel, title, description, statusLabel: badge.label, statusTone: badge.tone, durationLabel }
  }

  if (agent === 'CPSATOptimizerAgent') {
    const title = tr('ปรับแต่งตารางให้สมดุลยิ่งขึ้น', 'Balance & quality optimization')
    const m = details.match(/softCost\s+(\d+(?:\.\d+)?|None)\s*->\s*(\d+(?:\.\d+)?|None)/i)
    const before = m ? parseNum(m[1]) : null
    const after = m ? parseNum(m[2]) : null

    if (after !== null) {
      const badge = formatStatusBadge(status === 'optimal' ? 'optimal' : 'feasible')
      let description = ''
      if (before !== null && after < before) {
        description = status === 'optimal'
          ? tr(
              `ปรับแต่งตารางให้สมดุลขึ้น ลดคะแนนความไม่สมดุลจาก ${before} เหลือ ${after} (ดีที่สุดเท่าที่เป็นไปได้)`,
              `Improved balance, reducing soft penalty from ${before} to ${after} (provably optimal).`,
            )
          : tr(
              `ปรับแต่งตารางให้สมดุลขึ้น ลดคะแนนความไม่สมดุลจาก ${before} เหลือ ${after}`,
              `Improved balance, reducing soft penalty from ${before} to ${after}.`,
            )
      } else if (before !== null && after === before) {
        description = tr(
          `ตรวจสอบเพิ่มเติมแล้ว ตารางจากขั้นก่อนหน้าสมดุลดีอยู่แล้ว (คะแนนความไม่สมดุล: ${after})`,
          `Verified schedule; the initial placement was already well-balanced (soft penalty: ${after}).`,
        )
      } else if (before !== null && after > before) {
        description = tr(
          `เปรียบเทียบแล้วเลือกใช้ตารางที่สมดุลกว่าจากขั้นก่อนหน้า (คะแนนความไม่สมดุล: ${before})`,
          `Kept the better-balanced timetable from the previous step (soft penalty: ${before}).`,
        )
      } else {
        description = tr(
          `จัดวางและปรับสมดุลตารางสำเร็จ (คะแนนความไม่สมดุล: ${after})`,
          `Built and balanced the timetable (soft penalty: ${after}).`,
        )
      }
      return { stepLabel, title, description, statusLabel: badge.label, statusTone: badge.tone, durationLabel }
    }

    // CP-SAT skipped / unavailable / timed out while keeping Stage 2 result
    if (before !== null) {
      return {
        stepLabel,
        title,
        description: tr(
          `ใช้ตารางที่ไม่ชนกันจากขั้นก่อนหน้าเรียบร้อยแล้ว (คะแนนความไม่สมดุล: ${before})`,
          `Kept the 0-conflict timetable from the previous step (soft penalty: ${before}).`,
        ),
        statusLabel: tr('ใช้ผลขั้นก่อนหน้า', 'Kept prior'),
        statusTone: 'slate',
        durationLabel,
      }
    }

    return {
      stepLabel,
      title,
      description: tr(
        'ไม่สามารถปรับแต่งเพิ่มเติมได้ภายในเวลาที่กำหนด',
        'Could not optimize further within the time limit.',
      ),
      statusLabel: tr('ไม่สมบูรณ์', 'Incomplete'),
      statusTone: 'amber',
      durationLabel,
    }
  }

  if (agent === 'BitmaskCSPAgent' || agent === 'GreedyBaselineAgent' || agent === 'PureCPSATAgent') {
    const titleMap = {
      BitmaskCSPAgent: [tr('จัดตารางด้วยตัวแก้เงื่อนไขหลัก', 'Constraint solver placement')],
      GreedyBaselineAgent: [tr('จัดตารางแบบพื้นฐานตามลำดับ', 'Basic chronological placement')],
      PureCPSATAgent: [tr('จัดตารางด้วยตัวคำนวณ CP-SAT', 'CP-SAT exact placement')],
    }
    const title = titleMap[agent][0]
    const badge = formatStatusBadge(status)
    const placedMatch = details.match(/Placed\s+(\d+)\/(\d+)\s+meetings/i)
    const costMatch = details.match(/softCost=(\d+(?:\.\d+)?)/i)
    let description = ''
    if (placedMatch) {
      const [, placed, total] = placedMatch
      const costText = costMatch
        ? tr(` • คะแนนความไม่สมดุล: ${costMatch[1]}`, ` • soft penalty: ${costMatch[1]}`)
        : ''
      description = tr(
        `จัดวางได้ ${placed} จาก ${total} ช่วงเรียน${costText}`,
        `Placed ${placed} of ${total} class blocks${costText}`,
      )
    } else if (costMatch) {
      description = tr(
        `จัดวางตารางเสร็จสิ้น (คะแนนความไม่สมดุล: ${costMatch[1]})`,
        `Finished placing timetable (soft penalty: ${costMatch[1]}).`,
      )
    } else {
      description = details || tr('ดำเนินการเสร็จสิ้น', 'Completed.')
    }
    return { stepLabel, title, description, statusLabel: badge.label, statusTone: badge.tone, durationLabel }
  }

  // 2. Local browser solver steps ({ phase, elapsedMs, actionTh, actionEn })
  if (step.actionTh || step.actionEn) {
    const phaseKey = String(step.phase || '').toLowerCase()
    const phasePair = LOCAL_PHASE_LABELS[phaseKey]
    const title = phasePair ? tr(phasePair[0], phasePair[1]) : step.phase ? String(step.phase) : ''
    return {
      stepLabel,
      title,
      description: tr(step.actionTh || step.actionEn, step.actionEn || step.actionTh),
      statusLabel: '',
      statusTone: 'emerald',
      durationLabel,
    }
  }

  // 3. Safe fallback (never dump raw JSON)
  const fallbackBadge = formatStatusBadge(status)
  return {
    stepLabel,
    title: agent || (step.phase ? String(step.phase) : ''),
    description: String(step.message || step.details || tr('ดำเนินการเสร็จสิ้น', 'Completed.')),
    statusLabel: fallbackBadge.label,
    statusTone: fallbackBadge.tone,
    durationLabel,
  }
}
