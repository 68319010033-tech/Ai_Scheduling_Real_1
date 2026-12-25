import crypto from 'node:crypto';
import { parseStrictInt } from './datasetService.js';
import { AppError, assertOwner } from './errors.js';
import { validateSchedule } from './validator.js';
import { runSolverWorker, withWorkerMutex } from './workerRunner.js';

export const ALLOWED_STRATEGIES = ['agentic', 'csp', 'greedy'];
export const MAX_SEED = 2147483647;
export const MAX_QUEUED_JOBS = 50;

export function parseJobOptions(raw = {}, config = {}) {
  const strategy = raw.strategy === undefined || raw.strategy === null || raw.strategy === ''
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
  let activeCount = 0;

  async function recoverStaleJobs() {
    const stale = await store.list('jobs', (j) => j.status === 'queued' || j.status === 'running');
    if (pendingQueue.length >= MAX_QUEUED_JOBS) {
      throw new AppError(429, 'QUEUE_FULL', `Scheduling queue is full (max ${MAX_QUEUED_JOBS} queued jobs); retry later`);
    }

    const now = new Date().toISOString();
    for (const job of stale) {
      await store.set('jobs', job.id, {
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
    await store.set('jobs', jobId, {
      ...job,
      status: 'running',
      progress: { stage: 'starting', pct: 2, message: 'Starting scheduling worker' },
      startedAt,
      updatedAt: startedAt,
    });

    let finished = false;
    let progressChain = Promise.resolve();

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
            if (finished) return;
            progressChain = progressChain
              .then(async () => {
                if (finished) return;
                const cur = await store.get('jobs', jobId);
                if (!finished && cur && cur.status === 'running') {
                  await store.set('jobs', jobId, {
                    ...cur,
                    progress: { stage: ev.stage, pct: ev.pct, message: ev.message },
                    updatedAt: new Date().toISOString(),
                  });
                }
              })
              .catch(() => {});
          },
        });
      });

      finished = true;
      runningHandles.delete(jobId);
      await progressChain;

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
      }

      const finalStatus =
        workerOut.status === 'INFEASIBLE'
          ? 'infeasible'
          : validation.valid
            ? 'completed'
            : workerOut.status === 'PARTIAL'
              ? 'completed'
              : 'failed';

      await store.set('jobs', jobId, {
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
      });
    } catch (err) {
      finished = true;
      runningHandles.delete(jobId);
      await progressChain;
      const latest = await store.get('jobs', jobId);
      if (!latest || latest.status === 'cancelled') return;

      const failedAt = new Date().toISOString();
      await store.set('jobs', jobId, {
        ...latest,
        status: err.code === 'JOB_CANCELLED' ? 'cancelled' : 'failed',
        error: {
          code: err.code || 'JOB_EXECUTION_ERROR',
          message: err.message,
          details: err.details || null,
        },
        completedAt: failedAt,
        updatedAt: failedAt,
      });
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

    await store.set('jobs', id, job);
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

    if (pendingQueue.length >= MAX_QUEUED_JOBS) {
      throw new AppError(429, 'QUEUE_FULL', `Scheduling queue is full (max ${MAX_QUEUED_JOBS} queued jobs); retry later`);
    }

    const now = new Date().toISOString();
    const updated = {
      ...job,
      status: 'cancelled',
      completedAt: now,
      updatedAt: now,
    };
    await store.set('jobs', jobId, updated);

    const handle = runningHandles.get(jobId);
    if (handle) {
      handle.cancel();
      runningHandles.delete(jobId);
    }
    return updated;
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
    for (const handle of runningHandles.values()) {
      handle.cancel();
    }
    runningHandles.clear();
  }

  return {
    enqueueJob,
    cancelJob,
    getQueueStatus,
    recoverStaleJobs,
    shutdown,
  };
}
