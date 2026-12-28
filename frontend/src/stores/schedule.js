import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { apiRequest } from '../lib/api'
import { runLocalScheduleSolver } from '../lib/localSolver'
import { auditSchedule } from '../lib/scheduleValidator'
import { useAuth } from './auth'
import { useDatasetStore } from './dataset'

const MAX_SAVED_SCHEDULES = 20

function createDefaultSoftConfig() {
  return {
    S1: { enabled: true, weight: 10 },
    S2: { enabled: true, weight: 6 },
    S3: { enabled: true, weight: 8 },
  }
}

function readJson(storage, key, fallback) {
  try {
    const raw = storage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function safeSaveList(key, items) {
  const list = items.slice(0, MAX_SAVED_SCHEDULES)
  while (list.length > 0) {
    try {
      localStorage.setItem(key, JSON.stringify(list))
      return list
    } catch {
      list.pop()
    }
  }
  try {
    localStorage.setItem(key, '[]')
  } catch {
    /* ignore */
  }
  return []
}

function createUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const useScheduleStore = defineStore('schedule', () => {
  const auth = useAuth()
  const dataset = useDatasetStore()

  const FIXED_STRATEGY = 'agentic'
  const seedMode = ref('fixed') // 'fixed' | 'roll' | 'random'
  const seedValue = ref(2026)
  const strategy = ref(FIXED_STRATEGY) // Forced Agentic AI solver
  const timeLimitSec = ref(15)
  const softConfig = ref(createDefaultSoftConfig())
  const customConstraints = ref([])

  // Live Execution Console state
  const jobStatus = ref('idle') // 'idle' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  const currentStep = ref(-1)
  const elapsedMs = ref(0)
  const activityFeed = ref([])
  const agentTrace = ref([])
  const activeSchedule = ref(null)
  const lastFailureReasons = ref([])
  const lastEngineError = ref('')
  const benchmarkRunning = ref(false)
  const benchmarkResult = ref(null)
  const savedSchedules = ref([])
  const activeSavedScheduleId = ref('')
  const scheduleUndoStack = ref([])
  const hydratedAccountKey = ref('')

  let cancelRequested = false
  let timerHandle = null

  function accountScope() {
    return auth.user?.id || 'guest'
  }

  function sessionKey() {
    return `vais-schedule-active-${accountScope()}`
  }

  function savedKey() {
    return `vais-schedule-saved-${accountScope()}`
  }

  function configKey() {
    return `vais-schedule-config-${accountScope()}`
  }

  function hydrateForAccount(force = false) {
    const scope = accountScope()
    if (hydratedAccountKey.value === scope && !force) return
    hydratedAccountKey.value = scope

    savedSchedules.value = readJson(localStorage, savedKey(), [])
    const cfg = readJson(localStorage, configKey(), null)
    if (cfg) {
      seedMode.value = cfg.seedMode || 'fixed'
      seedValue.value = Number(cfg.seedValue) || 2026
      strategy.value = FIXED_STRATEGY
      timeLimitSec.value = Number(cfg.timeLimitSec) || 15
      softConfig.value = { ...createDefaultSoftConfig(), ...(cfg.softConfig || {}) }
      customConstraints.value = Array.isArray(cfg.customConstraints) ? cfg.customConstraints : []
    }

    const stored = readJson(sessionStorage, sessionKey(), null)
    if (stored && stored.activeSchedule) {
      activeSchedule.value = stored.activeSchedule
      activeSavedScheduleId.value = stored.activeSavedScheduleId || ''
      jobStatus.value = stored.jobStatus || 'succeeded'
    } else {
      activeSchedule.value = null
      activeSavedScheduleId.value = ''
      jobStatus.value = 'idle'
    }
  }

  function persistConfig() {
    try {
      localStorage.setItem(
        configKey(),
        JSON.stringify({
          seedMode: seedMode.value,
          seedValue: seedValue.value,
          strategy: FIXED_STRATEGY,
          timeLimitSec: timeLimitSec.value,
          softConfig: softConfig.value,
          customConstraints: customConstraints.value,
        }),
      )
    } catch {
      /* ignore */
    }
  }

  function persistActive() {
    try {
      sessionStorage.setItem(
        sessionKey(),
        JSON.stringify({
          activeSchedule: activeSchedule.value,
          activeSavedScheduleId: activeSavedScheduleId.value,
          jobStatus: jobStatus.value,
        }),
      )
    } catch {
      /* ignore */
    }
  }

  function clearActiveSchedule() {
    activeSchedule.value = null
    activeSavedScheduleId.value = ''
    jobStatus.value = 'idle'
    scheduleUndoStack.value = []
    lastFailureReasons.value = []
    lastEngineError.value = ''
    try {
      sessionStorage.removeItem(sessionKey())
    } catch {
      /* ignore */
    }
  }

  /**
   * Orphan-Result Guard (AGENTS.md Rule 5):
   * Gate computed schedule views on BOTH activeSchedule entries AND core input presence.
   */
  const hasValidResult = computed(
    () =>
      Boolean(activeSchedule.value?.entries?.length) &&
      dataset.isCoreInputReady &&
      jobStatus.value !== 'running' &&
      jobStatus.value !== 'failed' &&
      jobStatus.value !== 'cancelled',
  )

  const currentConfigSignature = computed(() =>
    JSON.stringify({
      softConfig: softConfig.value,
      customConstraints: customConstraints.value.filter((c) => c.enabled !== false),
      datasetVersion: dataset.datasetVersion,
    }),
  )

  const rulesChangedSinceRun = computed(() => {
    if (!activeSchedule.value?.configSignature) return false
    return activeSchedule.value.configSignature !== currentConfigSignature.value
  })

  function addCustomConstraint(item) {
    const next = {
      id: `cc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      enabled: true,
      ...item,
    }
    customConstraints.value = [next, ...customConstraints.value]
    persistConfig()
    return next
  }

  function toggleCustomConstraint(id) {
    const found = customConstraints.value.find((c) => c.id === id)
    if (found) {
      found.enabled = !found.enabled
      persistConfig()
    }
  }

  function removeCustomConstraint(id) {
    customConstraints.value = customConstraints.value.filter((c) => c.id !== id)
    persistConfig()
  }

  function updateSoftRule(ruleId, patch) {
    if (!softConfig.value[ruleId]) return
    softConfig.value[ruleId] = { ...softConfig.value[ruleId], ...patch }
    persistConfig()
  }

  function pushActivity(messageTh, messageEn) {
    const now = new Date().toLocaleTimeString('th-TH', { hour12: false })
    activityFeed.value.unshift({ time: now, messageTh, messageEn })
  }

  function startClock() {
    stopClock()
    const startedAt = performance.now()
    elapsedMs.value = 0
    timerHandle = setInterval(() => {
      elapsedMs.value = Math.round(performance.now() - startedAt)
    }, 150)
  }

  function stopClock() {
    if (timerHandle) {
      clearInterval(timerHandle)
      timerHandle = null
    }
  }

  function cancelActiveJob() {
    if (jobStatus.value !== 'running') return
    cancelRequested = true
    pushActivity('กำลังส่งคำขอยกเลิกการจัดตาราง...', 'Requesting job cancellation...')
  }

  async function runGeneration({ forceLocal = false } = {}) {
    hydrateForAccount()
    if (!dataset.isCoreInputReady) return null

    cancelRequested = false
    jobStatus.value = 'running'
    currentStep.value = 0
    activityFeed.value = []
    agentTrace.value = []
    lastFailureReasons.value = []
    lastEngineError.value = ''
    startClock()

    // Resolve seed according to mode
    if (seedMode.value === 'roll') {
      seedValue.value = (Number(seedValue.value) || 2026) + 1
    } else if (seedMode.value === 'random') {
      seedValue.value = Math.floor(1000 + Math.random() * 90000)
    }
    persistConfig()

    // Try real Backend Python AI Solver via POST /api/jobs when Backend is online
    // Note: Backend solver handles H1-H12 + S1-S3 + teacher_unavailability (including custom block_teacher).
    // If frontend-only pin_section or block_group custom rules are active, run local constraint solver so they are strictly respected.
    const enabledCustom = customConstraints.value.filter((c) => c.enabled !== false)
    const hasFrontendOnlyCustom = enabledCustom.some((c) => c.type === 'pin_section' || c.type === 'block_group')
    const extraTeacherBlocks = enabledCustom
      .filter((c) => c.type === 'block_teacher')
      .map((c) => ({
        teacher_id: c.teacher_id,
        day: c.day,
        period: String(c.period),
        reason: c.label || 'เงื่อนไขกำหนดเอง',
      }))

    if (auth.backendOnline && !forceLocal && !hasFrontendOnlyCustom) {
      try {
        currentStep.value = 1
        pushActivity('กำลังบันทึก/ซิงก์ชุดข้อมูล 9 ตารางไปยังเซิร์ฟเวอร์ Backend...', 'Syncing 9-table dataset to Backend...')
        const synced = await dataset.syncToBackend({
          autoClean: false,
          extraTeacherUnavailability: extraTeacherBlocks,
        })
        const remoteDatasetId = synced?.dataset?.id || dataset.backendDatasetId
        if (remoteDatasetId) {
          currentStep.value = 2
          pushActivity(
            'ส่งงานจัดตารางให้ Python AI Solver (/api/jobs • Agentic AI)...',
            'Enqueueing Python AI Solver (/api/jobs • strategy=agentic)...',
          )
          const idempotencyKey = createUuid()
          const jobRes = await apiRequest('/jobs', {
            method: 'POST',
            headers: { 'Idempotency-Key': idempotencyKey },
            body: {
              datasetId: remoteDatasetId,
              strategy: FIXED_STRATEGY,
              seed: Number(seedValue.value) || 2026,
              timeLimitSec: Number(timeLimitSec.value) || 15,
              scheduleName: `${dataset.datasetName || dataset.workspaceLabel} (${FIXED_STRATEGY})`,
            },
            timeoutMs: 15000,
          })

          const jobId = jobRes?.job?.id || jobRes?.jobId
          if (jobId) {
            pushActivity(`สร้างงานจัดตาราง #${jobId.slice(0, 8)} แล้ว กำลังติดตามสถานะ...`, `Created job #${jobId.slice(0, 8)}; polling progress...`)
            while (!cancelRequested) {
              await new Promise((r) => setTimeout(r, 500))
              if (cancelRequested) {
                await apiRequest(`/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {})
                stopClock()
                jobStatus.value = 'cancelled'
                pushActivity('ยกเลิกงานจัดตารางบนเซิร์ฟเวอร์แล้ว', 'Backend solve job cancelled.')
                return null
              }
              const pollRes = await apiRequest(`/jobs/${jobId}`, { timeoutMs: 8000 })
              const poll = pollRes?.job || pollRes
              if (Array.isArray(poll?.agentTrace) && poll.agentTrace.length > 0) {
                agentTrace.value = poll.agentTrace
              }
              if (poll?.status === 'running') {
                const pct = Number(poll?.progress?.pct || 0)
                currentStep.value = pct >= 70 ? 4 : 3
              }
              if (poll?.status === 'infeasible') {
                stopClock()
                jobStatus.value = 'failed'
                lastEngineError.value = 'INFEASIBLE'
                const diags = Array.isArray(poll?.diagnostics) ? poll.diagnostics : []
                lastFailureReasons.value = diags.map((d) => ({
                  conflictsWith: [d.rule || d.code || 'H12'],
                  titleTh: d.why || d.message || 'เงื่อนไขขัดแย้งไม่สามารถจัดตารางได้',
                  titleEn: d.why || d.message || 'Infeasible constraints',
                  detailTh: [d.where, d.howToFix].filter(Boolean).join(' • '),
                  detailEn: [d.where, d.howToFix].filter(Boolean).join(' • '),
                }))
                pushActivity('Python Solver แจ้งว่าเงื่อนไขขัดแย้ง (INFEASIBLE)', 'Python Solver reported INFEASIBLE.')
                activeSchedule.value = null
                persistActive()
                return null
              }
              if ((poll?.status === 'succeeded' || poll?.status === 'completed') && poll?.scheduleId) {
                currentStep.value = 4
                const schedRes = await apiRequest(`/schedules/${poll.scheduleId}`, { timeoutMs: 10000 })
                const sched = schedRes?.schedule || schedRes
                const entries = (sched?.entries || sched?.rows || []).map((e) => ({
                  section_id: e.section_id,
                  meeting_no: Number(e.meeting_no) || 1,
                  day: e.day,
                  start_period: Number(e.start_period) || 1,
                  length: Number(e.length) || 1,
                  room_id: e.room_id,
                  ...(e.originalBlockId ? { originalBlockId: e.originalBlockId } : {}),
                  ...(e.splitGroupId ? { splitGroupId: e.splitGroupId } : {}),
                  ...(e.stableBlockId ? { stableBlockId: e.stableBlockId } : {}),
                }))
                const audit = auditSchedule(dataset.tables, entries, customConstraints.value, softConfig.value)
                const resultObj = {
                  id: String(poll.scheduleId),
                  backendScheduleId: String(poll.scheduleId),
                  version: Number(sched?.version || 1),
                  name: sched?.name || dataset.datasetName || 'ตารางสอนจาก Python AI Solver',
                  datasetId: remoteDatasetId,
                  datasetVersion: dataset.backendDatasetVersion || dataset.datasetVersion,
                  status: sched?.solverStatus || (audit.valid ? (audit.totalSoftPenalty === 0 ? 'OPTIMAL' : 'FEASIBLE') : 'PARTIAL'),
                  strategy: FIXED_STRATEGY,
                  seed: Number(seedValue.value) || 2026,
                  engine: 'backend',
                  createdAt: sched?.createdAt || new Date().toISOString(),
                  durationMs: Number(poll?.solveTimeMs || elapsedMs.value),
                  configSignature: currentConfigSignature.value,
                  customConstraintsSnapshot: JSON.parse(JSON.stringify(enabledCustom)),
                  entries,
                  audit,
                  backendValidation: sched?.validation || poll?.validationSummary || null,
                  agentTrace: sched?.agentTrace || poll?.agentTrace || [],
                  unplaced: [],
                  movedKeys: [],
                }
                activeSchedule.value = resultObj
                agentTrace.value = resultObj.agentTrace
                scheduleUndoStack.value = []
                currentStep.value = 5
                stopClock()
                elapsedMs.value = resultObj.durationMs
                jobStatus.value = 'succeeded'
                pushActivity(
                  `Python AI Solver เสร็จสิ้นใน ${(resultObj.durationMs / 1000).toFixed(2)} วินาที • สถานะ ${resultObj.status} (Hard ชน ${audit.totalHardViolations} ข้อ)`,
                  `Python AI Solver finished in ${(resultObj.durationMs / 1000).toFixed(2)}s • ${resultObj.status} (${audit.totalHardViolations} hard conflicts)`,
                )
                persistActive()
                refreshBackendSchedules().catch(() => {})
                return resultObj
              }
              if (poll?.status === 'failed' || poll?.status === 'cancelled') {
                stopClock()
                jobStatus.value = poll.status === 'cancelled' ? 'cancelled' : 'failed'
                lastEngineError.value = poll?.error?.message || 'Backend solver failed'
                return null
              }
            }
          }
        }
      } catch (err) {
        if (err?.code === 'TIMEOUT') {
          stopClock()
          jobStatus.value = 'failed'
          lastEngineError.value = 'TIMEOUT'
          pushActivity('เซิร์ฟเวอร์ใช้เวลาเกินกำหนด (TIMEOUT) — กดใช้โหมดจัดตารางในเบราว์เซอร์ได้ทันที', 'Server timed out — use Fast Browser Fallback.')
          return null
        }
        if (err?.status === 422 && err?.code === 'DATASET_VALIDATION_FAILED') {
          stopClock()
          jobStatus.value = 'failed'
          lastEngineError.value = 'DATASET_VALIDATION_FAILED'
          const errs = err?.details?.errors || []
          lastFailureReasons.value = errs.slice(0, 10).map((e) => ({
            conflictsWith: [e.code || 'VALIDATE'],
            titleTh: `${e.sheet || ''} แถว ${e.row || '-'}: ${e.message || 'ข้อมูลไม่ถูกต้อง'}`,
            titleEn: `${e.sheet || ''} row ${e.row || '-'}: ${e.message || 'Invalid data'}`,
            detailTh: 'กรุณาไปที่หน้า Validate แล้วกด Auto-Clean ก่อนจัดตารางบน Backend',
            detailEn: 'Open Validate and run Auto-Clean before solving on Backend.',
          }))
          pushActivity('ข้อมูลยังมีข้อผิดพลาดใน Backend กรุณากด Auto-Clean ในหน้า Validate ก่อน', 'Backend validation rejected dirty data; run Auto-Clean in Validate.')
          return null
        }
        pushActivity('สลับมาใช้ตัวจัดตารางบนเบราว์เซอร์อัตโนมัติ...', 'Switching to local browser solver...')
      }
    } else if (hasFrontendOnlyCustom && auth.backendOnline && !forceLocal) {
      pushActivity(
        'พบเงื่อนไขกำหนดเอง (ปักหมุดตอนเรียน/ล็อกกลุ่ม) — ใช้ตัวจัดตารางในเบราว์เซอร์เพื่อบังคับเงื่อนไขกำหนดเองทุกข้อ',
        'Custom pin/group rules detected — using local constraint solver to enforce all custom rules.',
      )
    }

    // Fast Browser Fallback Solver (H1-H12 + S1-S3 + Custom Constraints • Forced Agentic AI)
    const res = await runLocalScheduleSolver({
      tables: dataset.tables,
      customConstraints: customConstraints.value,
      softConfig: softConfig.value,
      strategy: FIXED_STRATEGY,
      seed: Number(seedValue.value) || 2026,
      timeBudgetMs: Math.max(3000, (Number(timeLimitSec.value) || 15) * 1000),
      shouldCancel: () => cancelRequested,
      onProgress: ({ step, messageTh, messageEn }) => {
        currentStep.value = step
        pushActivity(messageTh, messageEn)
      },
    })

    stopClock()
    elapsedMs.value = res.durationMs || elapsedMs.value
    agentTrace.value = res.agentTrace || []

    if (res.status === 'CANCELLED') {
      jobStatus.value = 'cancelled'
      pushActivity('ผู้ใช้ยกเลิกการจัดตารางแล้ว', 'Generation cancelled by user.')
      return res
    }

    lastFailureReasons.value = res.failureReasons || []

    if (res.status === 'INFEASIBLE') {
      jobStatus.value = 'failed'
      lastEngineError.value = 'INFEASIBLE'
      activeSchedule.value = null
      persistActive()
      return res
    }

    const scheduleObj = {
      id: `sch-${Date.now()}`,
      name: `${dataset.datasetName || 'ตารางสอน'} (Seed ${seedValue.value})`,
      datasetId: dataset.datasetId || 'local',
      datasetVersion: dataset.datasetVersion,
      status: res.status,
      strategy: FIXED_STRATEGY,
      seed: Number(seedValue.value) || 2026,
      engine: 'browser',
      createdAt: new Date().toISOString(),
      durationMs: res.durationMs,
      configSignature: currentConfigSignature.value,
      customConstraintsSnapshot: JSON.parse(JSON.stringify(customConstraints.value.filter((c) => c.enabled !== false))),
      entries: res.entries,
      audit: res.audit,
      agentTrace: res.agentTrace || [],
      unplaced: res.unplaced || [],
      movedKeys: [],
    }

    activeSchedule.value = scheduleObj
    activeSavedScheduleId.value = ''
    scheduleUndoStack.value = []
    jobStatus.value = res.status === 'PARTIAL' ? 'succeeded' : 'succeeded'
    persistActive()
    return scheduleObj
  }

  function applyScheduleEntriesMutation(nextEntries, movedKey = '') {
    if (!activeSchedule.value) return
    scheduleUndoStack.value.push({
      entries: JSON.parse(JSON.stringify(activeSchedule.value.entries)),
      movedKeys: [...(activeSchedule.value.movedKeys || [])],
    })
    const audit = auditSchedule(
      dataset.tables,
      nextEntries,
      activeSchedule.value.customConstraintsSnapshot || customConstraints.value,
      softConfig.value,
    )
    const movedSet = new Set(activeSchedule.value.movedKeys || [])
    if (movedKey) movedSet.add(movedKey)

    activeSchedule.value = {
      ...activeSchedule.value,
      entries: nextEntries,
      audit,
      status: audit.valid ? (audit.totalSoftPenalty === 0 ? 'OPTIMAL' : 'FEASIBLE') : 'PARTIAL',
      movedKeys: Array.from(movedSet),
    }
    persistActive()
  }

  async function commitEntriesOperation({ operation = 'move', payload = {}, nextEntries, movedKey = '' }) {
    if (!activeSchedule.value) return false
    if (activeSchedule.value?.backendScheduleId && auth.backendOnline) {
      const res = await apiRequest(`/schedules/${activeSchedule.value.backendScheduleId}/entries`, {
        method: 'PATCH',
        body: {
          operation,
          ...payload,
          dryRun: false,
          expectedVersion: Number(activeSchedule.value.version || 1),
        },
        timeoutMs: 8000,
      })
      if (res?.schedule?.version) {
        activeSchedule.value = {
          ...activeSchedule.value,
          version: Number(res.schedule.version),
          backendValidation: res.validation || activeSchedule.value.backendValidation,
        }
      }
    }
    applyScheduleEntriesMutation(nextEntries, movedKey)
    return true
  }

  async function commitEntryMove({ section_id, meeting_no, day, start_period, room_id, nextEntries, movedKey = '' }) {
    return commitEntriesOperation({
      operation: 'move',
      payload: {
        section_id,
        meeting_no: Number(meeting_no),
        day,
        start_period: Number(start_period),
        room_id,
      },
      nextEntries,
      movedKey,
    })
  }

  async function undoScheduleEdit() {
    if (!activeSchedule.value || scheduleUndoStack.value.length === 0) return false
    if (activeSchedule.value?.backendScheduleId && auth.backendOnline) {
      const res = await apiRequest(`/schedules/${activeSchedule.value.backendScheduleId}/undo`, {
        method: 'POST',
        body: { expectedVersion: Number(activeSchedule.value.version || 1) },
        timeoutMs: 8000,
      })
      if (res?.schedule?.version) {
        activeSchedule.value.version = Number(res.schedule.version)
      }
    }
    const prev = scheduleUndoStack.value.pop()
    const audit = auditSchedule(
      dataset.tables,
      prev.entries,
      activeSchedule.value.customConstraintsSnapshot || customConstraints.value,
      softConfig.value,
    )
    activeSchedule.value = {
      ...activeSchedule.value,
      entries: prev.entries,
      movedKeys: prev.movedKeys,
      audit,
      status: audit.valid ? (audit.totalSoftPenalty === 0 ? 'OPTIMAL' : 'FEASIBLE') : 'PARTIAL',
    }
    persistActive()
    return true
  }

  async function refreshBackendSchedules() {
    if (!auth.backendOnline || !auth.user) return
    try {
      const res = await apiRequest('/schedules', { timeoutMs: 5000 })
      const apiList = Array.isArray(res?.schedules) ? res.schedules : []
      const mappedApi = apiList.map((s) => ({
        id: s.id,
        backendId: s.id,
        datasetId: s.datasetId,
        name: s.name,
        meta: `${s.solverStatus || 'FEASIBLE'} • ${s.strategy || 'agentic'} • Q:${s.kpis?.qualityScore ?? '-'} • Cloud`,
        savedAt: s.updatedAt ? new Date(s.updatedAt).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '',
      }))
      const localOnly = savedSchedules.value.filter((i) => !i.backendId)
      savedSchedules.value = [...mappedApi, ...localOnly]
    } catch {
      /* keep local list */
    }
  }

  function saveScheduleSnapshot(name) {
    hydrateForAccount()
    const cleanName = String(name || '').trim()
    if (!cleanName || !activeSchedule.value?.entries?.length) return null
    const snap = {
      id: `saved-sch-${Date.now()}`,
      name: cleanName,
      meta: `${activeSchedule.value.status} • ${activeSchedule.value.entries.length} ช่วงเรียน`,
      savedAt: new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }),
      schedule: JSON.parse(JSON.stringify(activeSchedule.value)),
      // Keep embedded dataset snapshot so deleting a saved dataset never breaks opening a saved schedule
      embeddedTables: JSON.parse(JSON.stringify(dataset.tables)),
      workspaceLabel: dataset.workspaceLabel,
    }
    // Separate local snapshots from cloud backend records so local saves never duplicate or wipe cloud items
    const localOnly = savedSchedules.value.filter((i) => !i.backendId && i.name !== cleanName)
    const persistedLocal = safeSaveList(savedKey(), [snap, ...localOnly])
    const apiItems = savedSchedules.value.filter((i) => i.backendId)
    savedSchedules.value = [...apiItems, ...persistedLocal]
    activeSavedScheduleId.value = snap.id
    persistActive()
    return snap
  }

  async function loadSavedSchedule(item) {
    hydrateForAccount()
    if (item?.backendId && auth.backendOnline) {
      try {
        const res = await apiRequest(`/schedules/${item.backendId}`, { timeoutMs: 8000 })
        const sched = res?.schedule
        if (sched?.entries) {
          if (sched.datasetId && dataset.backendDatasetId !== sched.datasetId) {
            await dataset.loadSavedSnapshot({ backendId: sched.datasetId })
          }
          const entries = sched.entries.map((e) => ({
            section_id: e.section_id,
            meeting_no: Number(e.meeting_no) || 1,
            day: e.day,
            start_period: Number(e.start_period) || 1,
            length: Number(e.length) || 1,
            room_id: e.room_id,
            ...(e.originalBlockId ? { originalBlockId: e.originalBlockId } : {}),
            ...(e.splitGroupId ? { splitGroupId: e.splitGroupId } : {}),
            ...(e.stableBlockId ? { stableBlockId: e.stableBlockId } : {}),
          }))
          const audit = auditSchedule(dataset.tables, entries, customConstraints.value, softConfig.value)
          activeSchedule.value = {
            id: sched.id,
            backendScheduleId: sched.id,
            version: Number(sched.version || 1),
            name: sched.name,
            datasetId: sched.datasetId,
            datasetVersion: sched.datasetVersion,
            status: sched.solverStatus || (audit.valid ? 'FEASIBLE' : 'PARTIAL'),
            strategy: sched.strategy || 'agentic',
            seed: Number(sched.seed || 2026),
            engine: 'backend',
            createdAt: sched.createdAt,
            durationMs: Number(sched.solveTimeMs || 0),
            entries,
            audit,
            agentTrace: sched.agentTrace || [],
            movedKeys: [],
          }
          activeSavedScheduleId.value = sched.id
          scheduleUndoStack.value = []
          jobStatus.value = 'succeeded'
          persistActive()
          return true
        }
      } catch {
        return false
      }
    }

    const found = savedSchedules.value.find((s) => s.id === item.id)
    if (!found?.schedule) return false
    if (found.embeddedTables) {
      dataset.tables = JSON.parse(JSON.stringify(found.embeddedTables))
      if (found.workspaceLabel) dataset.workspaceLabel = found.workspaceLabel
      dataset.persistActive()
    }
    activeSchedule.value = JSON.parse(JSON.stringify(found.schedule))
    activeSavedScheduleId.value = found.id
    scheduleUndoStack.value = []
    jobStatus.value = 'succeeded'
    persistActive()
    return true
  }

  async function deleteSavedSchedule(item) {
    hydrateForAccount()
    if (item?.backendId && auth.backendOnline) {
      try {
        await apiRequest(`/schedules/${item.backendId}`, { method: 'DELETE' })
      } catch {
        /* ignore */
      }
      savedSchedules.value = savedSchedules.value.filter((s) => s.id !== item.id)
    } else {
      const localOnly = savedSchedules.value.filter((s) => !s.backendId && s.id !== item.id)
      const persisted = safeSaveList(savedKey(), localOnly)
      const apiItems = savedSchedules.value.filter((s) => s.backendId)
      savedSchedules.value = [...apiItems, ...persisted]
    }
    if (activeSavedScheduleId.value === item.id) {
      activeSavedScheduleId.value = ''
      persistActive()
    }
  }

  /**
   * Benchmark Compare (AI Agentic vs CSP vs Greedy) — matches POST /api/benchmarks/compare
   * with seamless local multi-strategy fallback when running standalone.
   */
  async function runBenchmarkCompare() {
    hydrateForAccount()
    if (!dataset.isCoreInputReady || benchmarkRunning.value) return null
    benchmarkRunning.value = true
    benchmarkResult.value = null
    const runSeed = Number(seedValue.value) || 2026

    try {
      if (auth.backendOnline) {
        try {
          const synced = await dataset.syncToBackend({ autoClean: false })
          const remoteDatasetId = synced?.dataset?.id || dataset.backendDatasetId
          if (remoteDatasetId) {
            const apiRes = await apiRequest('/benchmarks/compare', {
              method: 'POST',
              body: {
                datasetId: remoteDatasetId,
                seed: runSeed,
                timeLimitSec: Number(timeLimitSec.value) || 15,
                includeCsp: true,
              },
              timeoutMs: 45000,
            })
            if (apiRes?.runs && typeof apiRes.runs === 'object') {
              const rawList = Array.isArray(apiRes.runs) ? apiRes.runs : Object.values(apiRes.runs)
              const normalized = rawList.map((r) => ({
                strategy: r.strategy,
                status: r.solverStatus || r.status || (r.valid ? 'FEASIBLE' : 'FAILED'),
                hardViolations: r.totalHardViolations ?? 0,
                s1Gaps: r.kpis?.s1_groupIdleGaps ?? 0,
                s2Imbalance: r.kpis?.s2_teacherDailySpread ?? 0,
                s3Over7Days: r.kpis?.s3_groupOver7Days ?? 0,
                softPenalty: r.kpis?.softPenalty ?? 0,
                qualityScore: r.kpis?.qualityScore ?? null,
                durationMs: r.wallTimeMs ?? r.solveTimeMs ?? 0,
              }))
              const sorted = [...normalized].sort(
                (a, b) =>
                  a.hardViolations - b.hardViolations ||
                  a.softPenalty - b.softPenalty ||
                  a.durationMs - b.durationMs,
              )
              benchmarkResult.value = {
                source: 'backend',
                seed: runSeed,
                ranAt: new Date().toISOString(),
                winnerStrategy: sorted[0]?.strategy || 'agentic',
                comparison: apiRes.comparison || null,
                runs: normalized,
              }
              return benchmarkResult.value
            }
          }
        } catch {
          /* fallback to local 3-strategy benchmark */
        }
      }

      const strategies = ['greedy', 'csp', 'agentic']
      const runs = []
      for (const strat of strategies) {
        const res = await runLocalScheduleSolver({
          tables: dataset.tables,
          customConstraints: customConstraints.value,
          softConfig: softConfig.value,
          strategy: strat,
          seed: runSeed,
          timeBudgetMs: 6000,
        })
        runs.push({
          strategy: strat,
          status: res.status,
          placedBlocks: res.entries.length,
          hardViolations: res.audit.totalHardViolations,
          s1Gaps: res.audit.metrics.s1Gaps,
          s2Imbalance: res.audit.metrics.s2Imbalance,
          s3Over7Days: res.audit.metrics.s3Over7Days,
          softPenalty: res.audit.totalSoftPenalty,
          durationMs: res.durationMs,
        })
      }

      // Rank best run: fewest hard violations -> lowest soft penalty -> fastest duration
      const sorted = [...runs].sort(
        (a, b) =>
          a.hardViolations - b.hardViolations ||
          a.softPenalty - b.softPenalty ||
          a.durationMs - b.durationMs,
      )
      const winnerStrategy = sorted[0]?.strategy || 'agentic'

      benchmarkResult.value = {
        source: 'browser',
        seed: runSeed,
        ranAt: new Date().toISOString(),
        winnerStrategy,
        runs,
      }
      return benchmarkResult.value
    } finally {
      benchmarkRunning.value = false
    }
  }

  return {
    seedMode,
    seedValue,
    strategy,
    timeLimitSec,
    softConfig,
    customConstraints,
    jobStatus,
    currentStep,
    elapsedMs,
    activityFeed,
    agentTrace,
    activeSchedule,
    lastFailureReasons,
    lastEngineError,
    benchmarkRunning,
    benchmarkResult,
    savedSchedules,
    activeSavedScheduleId,
    scheduleUndoStack,
    hasValidResult,
    rulesChangedSinceRun,
    hydrateForAccount,
    clearActiveSchedule,
    persistConfig,
    addCustomConstraint,
    toggleCustomConstraint,
    removeCustomConstraint,
    updateSoftRule,
    cancelActiveJob,
    runGeneration,
    runBenchmarkCompare,
    applyScheduleEntriesMutation,
    commitEntriesOperation,
    commitEntryMove,
    undoScheduleEdit,
    refreshBackendSchedules,
    saveScheduleSnapshot,
    loadSavedSchedule,
    deleteSavedSchedule,
  }
})
