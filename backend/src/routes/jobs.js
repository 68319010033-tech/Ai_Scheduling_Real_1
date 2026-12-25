import express from 'express';
import { AppError, assertOwner, asyncHandler } from '../lib/errors.js';
import { parseJobOptions } from '../lib/jobQueue.js';
import { requireAuth } from '../middleware/auth.js';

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
        job,
        replayed,
        queue: jobQueue.getQueueStatus(),
      });
    }),
  );

  router.get(
    '/',
    auth,
    asyncHandler(async (req, res) => {
      const jobs = await store.list('jobs', (j) => String(j.ownerId) === String(req.user.id));
      jobs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      res.json({ jobs, queue: jobQueue.getQueueStatus() });
    }),
  );

  router.get(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const job = await store.get('jobs', req.params.id);
      assertOwner(job, req.user.id, 'Job');
      res.json({ job, queue: jobQueue.getQueueStatus() });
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
