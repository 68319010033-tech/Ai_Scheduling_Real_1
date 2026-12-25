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

    // Try Backend API POST /api/jobs (aligned with Feature/Backend handoff) when online
    if (auth.backendOnline && !forceLocal && dataset.datasetId && !dataset.datasetId.startsWith('ds-')) {
      try {
        pushActivity(
          'เชื่อมต่อเซิร์ฟเวอร์ Backend (/api/jobs • Agentic AI)...',
          'Submitting Agentic AI job to Backend (/api/jobs)...',
        )
        const idempotencyKey = createUuid()
        const jobRes = await apiRequest('/jobs', {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: {
            datasetId: dataset.datasetId,
            strategy: FIXED_STRATEGY,
            seed: Number(seedValue.value) || 2026,
            timeLimitSec: Number(timeLimitSec.value) || 15,
            softConfig: softConfig.value,
            customConstraints: customConstraints.value.filter((c) => c.enabled !== false),
          },
        })

        const jobId = jobRes?.job?.id || jobRes?.jobId
        if (jobId) {
          currentStep.value = 2
          pushActivity(`สร้างงานจัดตาราง #${jobId} แล้ว กำลังติดตามสถานะ...`, `Created job #${jobId}; polling status...`)
          while (!cancelRequested) {
            await new Promise((r) => setTimeout(r, 1500))
            if (cancelRequested) {
              await apiRequest(`/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {})
              stopClock()
              jobStatus.value = 'cancelled'
              pushActivity('ยกเลิกงานจัดตารางแล้ว', 'Solve job cancelled.')
              return null
            }
            const pollRes = await apiRequest(`/jobs/${jobId}`)
            const poll = pollRes?.job || pollRes
            if (Array.isArray(poll?.agentTrace)) agentTrace.value = poll.agentTrace
            if (poll?.status === 'running') currentStep.value = 3
            if ((poll?.status === 'succeeded' || poll?.status === 'completed') && poll?.scheduleId) {
              currentStep.value = 4
              const schedRes = await apiRequest(`/schedules/${poll.scheduleId}`)
              const sched = schedRes?.schedule || schedRes
              const entries = sched?.entries || sched?.rows || []
              const audit = auditSchedule(dataset.tables, entries, customConstraints.value, softConfig.value)
              const resultObj = {
                id: String(poll.scheduleId),
                name: dataset.datasetName || 'ตารางสอนจาก Backend',
                datasetId: dataset.datasetId,
                datasetVersion: dataset.datasetVersion,
                status: audit.valid ? (audit.totalSoftPenalty === 0 ? 'OPTIMAL' : 'FEASIBLE') : 'PARTIAL',
                strategy: FIXED_STRATEGY,
                seed: Number(seedValue.value) || 2026,
                engine: 'backend',
                createdAt: new Date().toISOString(),
                durationMs: elapsedMs.value,
                configSignature: currentConfigSignature.value,
                customConstraintsSnapshot: JSON.parse(JSON.stringify(customConstraints.value.filter((c) => c.enabled !== false))),
                entries,
                audit,
                agentTrace: agentTrace.value,
                unplaced: [],
              }
              activeSchedule.value = resultObj
              scheduleUndoStack.value = []
              currentStep.value = 5
              stopClock()
              jobStatus.value = 'succeeded'
              persistActive()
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
      } catch (err) {
        if (err?.code === 'TIMEOUT') {
          stopClock()
          jobStatus.value = 'failed'
          lastEngineError.value = 'TIMEOUT'
          pushActivity('เซิร์ฟเวอร์ใช้เวลาเกินกำหนด (TIMEOUT) — กดใช้โหมดจัดตารางในเบราว์เซอร์ได้ทันที', 'Server timed out — use Fast Browser Fallback.')
          return null
        }
        pushActivity('สลับมาใช้ตัวจัดตารางบนเบราว์เซอร์อัตโนมัติ...', 'Switching to local browser solver...')
      }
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

  function undoScheduleEdit() {
    if (!activeSchedule.value || scheduleUndoStack.value.length === 0) return false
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
    const nextList = [snap, ...savedSchedules.value.filter((i) => i.name !== cleanName)]
    savedSchedules.value = safeSaveList(savedKey(), nextList)
    activeSavedScheduleId.value = snap.id
    persistActive()
    return snap
  }

  function loadSavedSchedule(item) {
    hydrateForAccount()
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

  function deleteSavedSchedule(item) {
    hydrateForAccount()
    savedSchedules.value = safeSaveList(
      savedKey(),
      savedSchedules.value.filter((s) => s.id !== item.id),
    )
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
      if (auth.backendOnline && dataset.datasetId && !dataset.datasetId.startsWith('ds-')) {
        try {
          const apiRes = await apiRequest('/benchmarks/compare', {
            method: 'POST',
            body: { datasetId: dataset.datasetId, seed: runSeed, includeCsp: true },
            timeoutMs: 30000,
          })
          if (apiRes?.results || Array.isArray(apiRes?.runs)) {
            benchmarkResult.value = {
              source: 'backend',
              seed: runSeed,
              ranAt: new Date().toISOString(),
              runs: apiRes.results || apiRes.runs,
            }
            return benchmarkResult.value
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
    persistConfig,
    addCustomConstraint,
    toggleCustomConstraint,
    removeCustomConstraint,
    updateSoftRule,
    cancelActiveJob,
    runGeneration,
    runBenchmarkCompare,
    applyScheduleEntriesMutation,
    undoScheduleEdit,
    saveScheduleSnapshot,
    loadSavedSchedule,
    deleteSavedSchedule,
  }
})
