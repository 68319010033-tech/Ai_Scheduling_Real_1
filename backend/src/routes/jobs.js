import express from 'express';
import { AppError, assertOwner, asyncHandler } from '../lib/errors.js';
import { parseJobOptions } from '../lib/jobQueue.js';
import { requireAuth } from '../middleware/auth.js';

function withLiveProgress(job, jobQueue) {
  if (!job || job.status !== 'running') return job;
  const live = jobQueue.getLiveProgress(job.id);
  if (!live) return job;
  return {
    ...job,
    progress: { stage: live.stage, pct: live.pct, message: live.message },
    updatedAt: live.updatedAt || job.updatedAt,
  };
}

export function createJobsRouter({ store, config, jobQueue }) {
  const router = express.Router();
  const auth = requireAuth(config);

  router.get('/queue/status', auth, (_req, res) => {
    res.json({ queue: jobQueue.getQueueStatus() });
  });

  router.post(
    '/',
    auth,
    asyncHandler(async (req, res) => {
      const { datasetId, strategy, seed, timeLimitSec, scheduleName } = req.body || {};
      if (!datasetId || typeof datasetId !== 'string' || !datasetId.trim()) {
        throw new AppError(400, 'MISSING_DATASET_ID', 'datasetId is required');
      }

      const options = parseJobOptions({ strategy, seed, timeLimitSec }, config);
      const rawIdemp = req.headers['idempotency-key'];
      const idempotencyKey =
        typeof rawIdemp === 'string' && rawIdemp.trim().length > 0 && rawIdemp.trim().length <= 128
          ? rawIdemp.trim()
          : null;

      const { job, replayed } = await jobQueue.enqueueJob({
        ownerId: req.user.id,
        datasetId: datasetId.trim(),
        options,
        scheduleName,
        idempotencyKey,
      });

      res.status(replayed ? 200 : 202).json({
        job: withLiveProgress(job, jobQueue),
        replayed,
        queue: jobQueue.getQueueStatus(),
      });
    }),
  );

  router.get(
    '/',
    auth,
    asyncHandler(async (req, res) => {
      const jobs = await store.listOwnerSummaries('jobs', req.user.id);
      jobs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      res.json({
        jobs: jobs.map((j) => withLiveProgress(j, jobQueue)),
        queue: jobQueue.getQueueStatus(),
      });
    }),
  );

  router.get(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const job = await store.get('jobs', req.params.id);
      assertOwner(job, req.user.id, 'Job');
      res.json({ job: withLiveProgress(job, jobQueue), queue: jobQueue.getQueueStatus() });
    }),
  );

  /**
   * GET /api/jobs/:id/stream (Server-Sent Events)
   * Streams live in-memory progress events and terminal state without RTDB polling overhead.
   */
  router.get(
    '/:id/stream',
    auth,
    asyncHandler(async (req, res) => {
      const job = await store.get('jobs', req.params.id);
      assertOwner(job, req.user.id, 'Job');

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const current = withLiveProgress(job, jobQueue);
      sendEvent('state', { job: current });

      if (['completed', 'failed', 'infeasible', 'cancelled'].includes(current.status)) {
        sendEvent('done', { job: current });
        return res.end();
      }

      const heartbeat = setInterval(() => {
        res.write(': keep-alive\n\n');
      }, 15_000);
      heartbeat.unref();

      const unsubscribe = jobQueue.subscribeJob(job.id, ({ type, payload }) => {
        sendEvent(type, payload);
        if (type === 'done') {
          clearInterval(heartbeat);
          unsubscribe();
          res.end();
        }
      });

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    }),
  );

  router.post(
    '/:id/cancel',
    auth,
    asyncHandler(async (req, res) => {
      const job = await jobQueue.cancelJob(req.params.id, req.user.id);
      res.json({ job, queue: jobQueue.getQueueStatus() });
    }),
  );

  return router;
}
