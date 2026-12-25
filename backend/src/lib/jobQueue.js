import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { parseStrictInt } from './datasetService.js';
import { AppError, assertOwner } from './errors.js';
import { validateSchedule } from './validator.js';
import { runSolverWorker, withWorkerMutex } from './workerRunner.js';

export const ALLOWED_STRATEGIES = ['agentic', 'cpsat', 'csp', 'greedy'];
export const MAX_SEED = 2147483647;
export const MAX_QUEUED_JOBS = 50;

export function summarizeScheduleRecord(rec) {
  return {
    id: rec.id,
    name: rec.name,
    version: rec.version,
    datasetId: rec.datasetId,
    datasetName: rec.datasetName,
    datasetVersion: rec.datasetVersion,
    jobId: rec.jobId,
    strategy: rec.strategy,
    seed: rec.seed,
    solverStatus: rec.solverStatus,
    solveTimeMs: rec.solveTimeMs,
    valid: Boolean(rec.validation?.valid),
    totalHardViolations: rec.validation?.totalHardViolations ?? 0,
    kpis: rec.validation?.kpis || null,
    undoAvailable: (rec.editHistory || []).length,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

export function summarizeJobRecord(job) {
  return {
    id: job.id,
    datasetId: job.datasetId,
    datasetName: job.datasetName,
    datasetVersion: job.datasetVersion,
    options: job.options,
    status: job.status,
    solverStatus: job.solverStatus,
    scheduleId: job.scheduleId,
    solveTimeMs: job.solveTimeMs,
    progress: job.progress,
    validationSummary: job.validationSummary,
    error: job.error,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    updatedAt: job.updatedAt,
  };
}

export function parseJobOptions(raw = {}, config = {}) {
  const strategy =
    raw.strategy === undefined || raw.strategy === null || raw.strategy === ''
      ? 'agentic'
      : String(raw.strategy).trim().toLowerCase();
  if (!ALLOWED_STRATEGIES.includes(strategy)) {
    throw new AppError(400, 'INVALID_STRATEGY', `strategy must be one of: ${ALLOWED_STRATEGIES.join(', ')}`);
  }

  let seed = 42;
  if (raw.seed !== undefined && raw.seed !== null) {
    const parsedSeed = parseStrictInt(raw.seed);
    if (!parsedSeed.ok || parsedSeed.value < 0 || parsedSeed.value > MAX_SEED) {
      throw new AppError(400, 'INVALID_SEED', `seed must be an integer between 0 and ${MAX_SEED}`);
    }
    seed = parsedSeed.value;
  }

  let timeLimitSec = config.defaultTimeLimitSec || 10;
  const maxLimit = config.maxTimeLimitSec || 60;
  if (raw.timeLimitSec !== undefined && raw.timeLimitSec !== null) {
    if (
      (typeof raw.timeLimitSec !== 'number' && typeof raw.timeLimitSec !== 'string') ||
      String(raw.timeLimitSec).trim() === ''
    ) {
      throw new AppError(400, 'INVALID_TIME_LIMIT', `timeLimitSec must be a number between 0.5 and ${maxLimit}`);
    }
    const num = Number(raw.timeLimitSec);
    if (!Number.isFinite(num) || num < 0.5 || num > maxLimit) {
      throw new AppError(400, 'INVALID_TIME_LIMIT', `timeLimitSec must be a number between 0.5 and ${maxLimit}`);
    }
    timeLimitSec = num;
  }

  return { strategy, seed, timeLimitSec };
}

export function createJobQueue({ store, config }) {
  const pendingQueue = [];
  const runningHandles = new Map(); // jobId -> { cancel }
  const liveProgress = new Map(); // jobId -> { stage, pct, message, updatedAt } (zero RTDB writes during ticks!)
  const events = new EventEmitter();
  events.setMaxListeners(200);
  let activeCount = 0;

  async function saveJobState(job) {
    await store.set('jobs', job.id, job);
    await store.setOwnerSummary('jobs', job.ownerId, job.id, summarizeJobRecord(job));
  }

  function emitJobEvent(jobId, type, payload) {
    events.emit(`job:${jobId}`, { type, payload });
  }

  async function recoverStaleJobs() {
    const stale = await store.list('jobs', (j) => j.status === 'queued' || j.status === 'running');
    const now = new Date().toISOString();
    for (const job of stale) {
      await saveJobState({
        ...job,
        status: 'failed',
        error: { code: 'SERVER_RESTARTED', message: 'Job was interrupted by server restart' },
        completedAt: now,
        updatedAt: now,
      });
    }
    return stale.length;
  }

  function pump() {
    while (activeCount < config.maxConcurrentJobs && pendingQueue.length > 0) {
      const nextJobId = pendingQueue.shift();
      activeCount += 1;
      executeJob(nextJobId)
        .catch(() => {})
        .finally(() => {
          activeCount -= 1;
          pump();
        });
    }
  }

  async function executeJob(jobId) {
    const job = await store.get('jobs', jobId);
    if (!job || job.status === 'cancelled') return;

    const startedAt = new Date().toISOString();
    const initialProgress = { stage: 'starting', pct: 2, message: 'Starting scheduling worker' };
    liveProgress.set(jobId, { ...initialProgress, updatedAt: startedAt });

    const runningJob = {
      ...job,
      status: 'running',
      progress: initialProgress,
      startedAt,
      updatedAt: startedAt,
    };
    await saveJobState(runningJob);
    emitJobEvent(jobId, 'progress', { status: 'running', progress: initialProgress });

    try {
      const dataset = await store.get('datasets', job.datasetId);
      if (!dataset) {
        throw new AppError(404, 'DATASET_NOT_FOUND', 'Dataset was deleted before job started');
      }

      const workerOut = await withWorkerMutex(async () => {
        const preCheck = await store.get('jobs', jobId);
        if (!preCheck || preCheck.status === 'cancelled') {
          throw new AppError(499, 'JOB_CANCELLED', 'Scheduling job was cancelled');
        }
        return runSolverWorker({
          tables: dataset.tables,
          options: job.options,
          config,
          onSpawn: ({ cancel }) => {
            runningHandles.set(jobId, { cancel });
          },
          onProgress: (ev) => {
            const p = { stage: ev.stage, pct: ev.pct, message: ev.message };
            liveProgress.set(jobId, { ...p, updatedAt: new Date().toISOString() });
            emitJobEvent(jobId, 'progress', { status: 'running', progress: p });
          },
        });
      });

      runningHandles.delete(jobId);
      liveProgress.delete(jobId);

      // Re-check if cancelled while finishing
      const latest = await store.get('jobs', jobId);
      if (!latest || latest.status === 'cancelled') return;

      // 100% Independent JS validation of H1-H12 + S1-S3
      const validation = validateSchedule(dataset.tables, workerOut.entries || []);
      const completedAt = new Date().toISOString();

      let scheduleId = null;
      const shouldPersistSchedule =
        Array.isArray(workerOut.entries) &&
        workerOut.entries.length > 0 &&
        (validation.valid || workerOut.status === 'PARTIAL');

      if (shouldPersistSchedule) {
        scheduleId = crypto.randomUUID();
        const scheduleRecord = {
          id: scheduleId,
          ownerId: job.ownerId,
          datasetId: dataset.id,
          datasetName: dataset.name,
          datasetVersion: dataset.version,
          jobId: job.id,
          name: job.scheduleName || `${dataset.name} (${job.options.strategy}, seed=${job.options.seed})`,
          version: 1,
          strategy: job.options.strategy,
          seed: job.options.seed,
          solverStatus: workerOut.status,
          solveTimeMs: workerOut.solveTimeMs,
          entries: workerOut.entries,
          validation,
          agentTrace: workerOut.agentTrace || [],
          editHistory: [],
          createdAt: completedAt,
          updatedAt: completedAt,
        };
        await store.set('schedules', scheduleId, scheduleRecord);
        await store.setOwnerSummary('schedules', job.ownerId, scheduleId, summarizeScheduleRecord(scheduleRecord));
      }

      const finalStatus =
        workerOut.status === 'INFEASIBLE'
          ? 'infeasible'
          : validation.valid
            ? 'completed'
            : workerOut.status === 'PARTIAL'
              ? 'completed'
              : 'failed';

      const finalJob = {
        ...latest,
        status: finalStatus,
        solverStatus: workerOut.status,
        scheduleId,
        solveTimeMs: workerOut.solveTimeMs,
        progress: { stage: 'done', pct: 100, message: `Finished (${workerOut.status})` },
        validationSummary: {
          valid: validation.valid,
          totalHardViolations: validation.totalHardViolations,
          kpis: validation.kpis,
        },
        agentTrace: workerOut.agentTrace || [],
        diagnostics: workerOut.diagnostics || [],
        completedAt,
        updatedAt: completedAt,
      };
      await saveJobState(finalJob);
      emitJobEvent(jobId, 'done', { job: finalJob });
    } catch (err) {
      runningHandles.delete(jobId);
      liveProgress.delete(jobId);
      const latest = await store.get('jobs', jobId);
      if (!latest || latest.status === 'cancelled') return;

      const failedAt = new Date().toISOString();
      const failedJob = {
        ...latest,
        status: err.code === 'JOB_CANCELLED' ? 'cancelled' : 'failed',
        error: {
          code: err.code || 'JOB_EXECUTION_ERROR',
          message: err.message,
          details: err.details || null,
        },
        completedAt: failedAt,
        updatedAt: failedAt,
      };
      await saveJobState(failedJob);
      emitJobEvent(jobId, 'done', { job: failedJob });
    }
  }

  async function enqueueJob({ ownerId, datasetId, options, scheduleName, idempotencyKey }) {
    const dataset = await store.get('datasets', datasetId);
    assertOwner(dataset, ownerId, 'Dataset');

    if (idempotencyKey) {
      const idxKey = `${ownerId}:${idempotencyKey}`;
      const existingJobId = await store.getIndex('jobs_by_idempotency', idxKey);
      if (existingJobId) {
        const existing = await store.get('jobs', existingJobId);
        if (existing && String(existing.ownerId) === String(ownerId)) {
          return { job: existing, replayed: true };
        }
      }
    }

    if (pendingQueue.length >= MAX_QUEUED_JOBS) {
      throw new AppError(429, 'QUEUE_FULL', `Scheduling queue is full (max ${MAX_QUEUED_JOBS} queued jobs); retry later`);
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const job = {
      id,
      ownerId,
      datasetId: dataset.id,
      datasetName: dataset.name,
      datasetVersion: dataset.version,
      scheduleName: typeof scheduleName === 'string' && scheduleName.trim() ? scheduleName.trim() : null,
      options,
      status: 'queued',
      solverStatus: null,
      scheduleId: null,
      solveTimeMs: null,
      progress: { stage: 'queued', pct: 0, message: 'Waiting in FIFO queue' },
      validationSummary: null,
      agentTrace: [],
      diagnostics: [],
      error: null,
      idempotencyKey: idempotencyKey || null,
      createdAt: now,
      startedAt: null,
      completedAt: null,
      updatedAt: now,
    };

    await saveJobState(job);
    if (idempotencyKey) {
      await store.setIndex('jobs_by_idempotency', `${ownerId}:${idempotencyKey}`, id);
    }

    pendingQueue.push(id);
    pump();

    return { job, replayed: false };
  }

  async function cancelJob(jobId, userId) {
    const job = await store.get('jobs', jobId);
    assertOwner(job, userId, 'Job');

    if (['completed', 'failed', 'infeasible', 'cancelled'].includes(job.status)) {
      return job;
    }

    const idx = pendingQueue.indexOf(jobId);
    if (idx !== -1) pendingQueue.splice(idx, 1);
    liveProgress.delete(jobId);

    const now = new Date().toISOString();
    const updated = {
      ...job,
      status: 'cancelled',
      completedAt: now,
      updatedAt: now,
    };
    await saveJobState(updated);

    const handle = runningHandles.get(jobId);
    if (handle) {
      handle.cancel();
      runningHandles.delete(jobId);
    }
    emitJobEvent(jobId, 'done', { job: updated });
    return updated;
  }

  function getLiveProgress(jobId) {
    return liveProgress.get(jobId) || null;
  }

  function subscribeJob(jobId, listener) {
    const eventName = `job:${jobId}`;
    events.on(eventName, listener);
    return () => events.off(eventName, listener);
  }

  function getQueueStatus() {
    return {
      activeCount,
      queuedCount: pendingQueue.length,
      maxConcurrentJobs: config.maxConcurrentJobs,
    };
  }

  function shutdown() {
    pendingQueue.length = 0;
    liveProgress.clear();
    for (const handle of runningHandles.values()) {
      handle.cancel();
    }
    runningHandles.clear();
  }

  return {
    enqueueJob,
    cancelJob,
    getLiveProgress,
    subscribeJob,
    getQueueStatus,
    recoverStaleJobs,
    shutdown,
  };
}
