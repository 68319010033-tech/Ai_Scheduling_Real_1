import express from 'express';
import { auditAndCleanDataset } from '../lib/datasetService.js';
import { AppError, assertOwner, asyncHandler } from '../lib/errors.js';
import { parseJobOptions } from '../lib/jobQueue.js';
import { readSampleBuffer } from '../lib/samples.js';
import { parseXlsxBuffer } from '../lib/uploadIngestor.js';
import { validateSchedule } from '../lib/validator.js';
import { runSolverWorker, withWorkerMutex } from '../lib/workerRunner.js';
import { requireAuth } from '../middleware/auth.js';

export function createBenchmarksRouter({ store, config }) {
  const router = express.Router();
  const auth = requireAuth(config);

  /**
   * POST /api/benchmarks/compare
   * Serialized behind a worker mutex so concurrent requests cannot OOM a 0.1 vCPU host.
   * Compares strategy='agentic' vs 'greedy' (and optional 'csp') on identical dataset + seed.
   */
  router.post(
    '/compare',
    auth,
    asyncHandler(async (req, res) => {
      const { datasetId, sampleId, seed, timeLimitSec, includeCsp } = req.body || {};
      const opts = parseJobOptions({ strategy: 'agentic', seed, timeLimitSec }, config);

      let tables;
      let targetLabel;
      if (datasetId) {
        const rec = await store.get('datasets', String(datasetId).trim());
        assertOwner(rec, req.user.id, 'Dataset');
        tables = rec.tables;
        targetLabel = rec.name;
      } else if (sampleId) {
        const { meta, buffer } = await readSampleBuffer(sampleId);
        const ingested = await parseXlsxBuffer(buffer);
        const cleaned = auditAndCleanDataset(ingested, { autoClean: true });
        tables = cleaned.tables;
        targetLabel = meta.name;
      } else {
        throw new AppError(400, 'MISSING_TARGET', 'Provide either datasetId or sampleId');
      }

      const includeCpsatFlag =
        req.body?.includeCpsat === true ||
        String(req.body?.includeCpsat || '').trim().toLowerCase() === 'true' ||
        includeCsp === true ||
        String(includeCsp || '').trim().toLowerCase() === 'true' ||
        includeCsp === 1;
      const strategies = includeCpsatFlag ? ['greedy', 'cpsat', 'agentic'] : ['greedy', 'agentic'];

      const runs = await withWorkerMutex(async () => {
        const out = {};
        for (const strat of strategies) {
          const t0 = Date.now();
          const workerOut = await runSolverWorker({
            tables,
            options: { strategy: strat, seed: opts.seed, timeLimitSec: opts.timeLimitSec },
            config,
          });
          const wallMs = Date.now() - t0;
          const validation = validateSchedule(tables, workerOut.entries || []);
          out[strat] = {
            strategy: strat,
            solverStatus: workerOut.status,
            solveTimeMs: workerOut.solveTimeMs,
            wallTimeMs: wallMs,
            valid: validation.valid,
            totalHardViolations: validation.totalHardViolations,
            kpis: validation.kpis,
            agentTrace: workerOut.agentTrace || [],
          };
        }
        return out;
      });

      const g = runs.greedy;
      const a = runs.agentic;
      res.json({
        target: targetLabel,
        seed: opts.seed,
        runs,
        comparison: {
          agenticHardViolations: a.totalHardViolations,
          greedyHardViolations: g.totalHardViolations,
          s1GapReduction: g.kpis.s1_groupIdleGaps - a.kpis.s1_groupIdleGaps,
          s2SpreadReduction: g.kpis.s2_teacherDailySpread - a.kpis.s2_teacherDailySpread,
          softPenaltyReduction: Math.round((g.kpis.softPenalty - a.kpis.softPenalty) * 100) / 100,
          qualityScoreGain: Math.round((a.kpis.qualityScore - g.kpis.qualityScore) * 10) / 10,
        },
      });
    }),
  );

  return router;
}
