import express from 'express';
import { parseStrictInt } from '../lib/datasetService.js';
import { AppError, assertOwner, asyncHandler } from '../lib/errors.js';
import { buildCompetitionCsv, buildPrintableHtml, buildScheduleXlsxBuffer } from '../lib/scheduleExporters.js';
import { MAX_EDIT_HISTORY, applyManualEntryEdit, enrichAndFilterEntries } from '../lib/scheduleService.js';
import { validateSchedule } from '../lib/validator.js';
import { requireAuth } from '../middleware/auth.js';

function parseStrictBool(raw, fallback = false) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new AppError(400, 'INVALID_BOOLEAN', `Expected boolean ("true" or "false"), got "${raw}"`);
}

function summarizeSchedule(rec) {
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

export function createSchedulesRouter({ store, config }) {
  const router = express.Router();
  const auth = requireAuth(config);

  router.get(
    '/',
    auth,
    asyncHandler(async (req, res) => {
      const items = await store.list('schedules', (s) => String(s.ownerId) === String(req.user.id));
      items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      res.json({ schedules: items.map(summarizeSchedule) });
    }),
  );

  router.get(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const schedule = await store.get('schedules', req.params.id);
      assertOwner(schedule, req.user.id, 'Schedule');
      const dataset = await store.get('datasets', schedule.datasetId);
      const filters = {
        groupId: req.query.groupId,
        teacherId: req.query.teacherId,
        roomId: req.query.roomId,
        studentId: req.query.studentId,
        day: req.query.day,
      };
      const entries = dataset
        ? enrichAndFilterEntries(dataset.tables, schedule.entries, filters)
        : schedule.entries;

      res.json({
        schedule: {
          ...summarizeSchedule(schedule),
          entries,
          validation: schedule.validation,
          agentTrace: schedule.agentTrace || [],
        },
        filtersApplied: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
      });
    }),
  );

  router.post(
    '/:id/validate',
    auth,
    asyncHandler(async (req, res) => {
      const schedule = await store.get('schedules', req.params.id);
      assertOwner(schedule, req.user.id, 'Schedule');
      const dataset = await store.get('datasets', schedule.datasetId);
      if (!dataset) {
        throw new AppError(404, 'DATASET_NOT_FOUND', 'Associated dataset no longer exists');
      }
      const validation = validateSchedule(dataset.tables, schedule.entries);
      res.json({ scheduleId: schedule.id, version: schedule.version, validation });
    }),
  );

  router.patch(
    '/:id/entries',
    auth,
    asyncHandler(async (req, res) => {
      const schedule = await store.get('schedules', req.params.id);
      assertOwner(schedule, req.user.id, 'Schedule');
      const dataset = await store.get('datasets', schedule.datasetId);
      if (!dataset) {
        throw new AppError(404, 'DATASET_NOT_FOUND', 'Associated dataset no longer exists');
      }

      const dryRun = parseStrictBool(req.body?.dryRun, false);
      const allowInvalid = parseStrictBool(req.body?.allowInvalid, false);

      if (!dryRun) {
        const expected = parseStrictInt(req.body?.expectedVersion);
        if (!expected.ok || expected.value < 1) {
          throw new AppError(400, 'INVALID_EXPECTED_VERSION', 'expectedVersion must be a positive integer >= 1');
        }
        if (expected.value !== schedule.version) {
          throw new AppError(
            409,
            'VERSION_CONFLICT',
            `Version mismatch: expected ${expected.value}, current is ${schedule.version}`,
            { expectedVersion: expected.value, currentVersion: schedule.version },
          );
        }
      }

      const { before, after, nextEntries, validation } = applyManualEntryEdit({
        schedule,
        tables: dataset.tables,
        patch: req.body || {},
      });

      if (dryRun) {
        return res.json({
          dryRun: true,
          valid: validation.valid,
          diff: { before, after },
          validation,
        });
      }

      if (!validation.valid && !allowInvalid) {
        throw new AppError(
          422,
          'SCHEDULE_CONFLICT',
          `Manual edit introduces ${validation.totalHardViolations} hard constraint violation(s)`,
          { diff: { before, after }, validation },
        );
      }

      const history = [...(schedule.editHistory || [])];
      history.push({
        version: schedule.version,
        entries: schedule.entries,
        editedAt: new Date().toISOString(),
        diff: { before, after },
      });
      while (history.length > MAX_EDIT_HISTORY) history.shift();

      const updated = {
        ...schedule,
        version: schedule.version + 1,
        entries: nextEntries,
        validation,
        editHistory: history,
        updatedAt: new Date().toISOString(),
      };
      await store.set('schedules', schedule.id, updated);

      return res.json({
        dryRun: false,
        schedule: summarizeSchedule(updated),
        diff: { before, after },
        validation,
      });
    }),
  );

  router.post(
    '/:id/undo',
    auth,
    asyncHandler(async (req, res) => {
      const schedule = await store.get('schedules', req.params.id);
      assertOwner(schedule, req.user.id, 'Schedule');
      const dataset = await store.get('datasets', schedule.datasetId);
      if (!dataset) {
        throw new AppError(404, 'DATASET_NOT_FOUND', 'Associated dataset no longer exists');
      }

      const expected = parseStrictInt(req.body?.expectedVersion);
      if (!expected.ok || expected.value < 1) {
        throw new AppError(400, 'INVALID_EXPECTED_VERSION', 'expectedVersion must be a positive integer >= 1');
      }
      if (expected.value !== schedule.version) {
        throw new AppError(
          409,
          'VERSION_CONFLICT',
          `Version mismatch: expected ${expected.value}, current is ${schedule.version}`,
          { expectedVersion: expected.value, currentVersion: schedule.version },
        );
      }

      const history = [...(schedule.editHistory || [])];
      if (history.length === 0) {
        throw new AppError(400, 'NOTHING_TO_UNDO', 'No previous edit history available to undo');
      }

      const prev = history.pop();
      const validation = validateSchedule(dataset.tables, prev.entries);
      const updated = {
        ...schedule,
        version: schedule.version + 1,
        entries: prev.entries,
        validation,
        editHistory: history,
        updatedAt: new Date().toISOString(),
      };
      await store.set('schedules', schedule.id, updated);

      res.json({
        schedule: summarizeSchedule(updated),
        restoredFromVersion: prev.version,
        validation,
      });
    }),
  );

  router.get(
    '/:id/export',
    auth,
    asyncHandler(async (req, res) => {
      const schedule = await store.get('schedules', req.params.id);
      assertOwner(schedule, req.user.id, 'Schedule');
      const dataset = await store.get('datasets', schedule.datasetId);
      if (!dataset) {
        throw new AppError(404, 'DATASET_NOT_FOUND', 'Associated dataset no longer exists');
      }

      const format = String(req.query.format || 'csv').trim().toLowerCase();
      const safeName = schedule.name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'schedule';
      const filters = {
        groupId: req.query.groupId,
        teacherId: req.query.teacherId,
        roomId: req.query.roomId,
        studentId: req.query.studentId,
        day: req.query.day,
      };

      // Always re-verify independently before export
      const validation = validateSchedule(dataset.tables, schedule.entries);

      if (format === 'csv') {
        const csv = buildCompetitionCsv(schedule.entries);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_v${schedule.version}.csv"`);
        res.setHeader('X-Schedule-Valid', String(validation.valid));
        return res.send(csv);
      }

      if (format === 'xlsx') {
        const buf = await buildScheduleXlsxBuffer({ ...schedule, validation }, dataset.tables, filters);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_v${schedule.version}.xlsx"`);
        return res.send(buf);
      }

      if (format === 'html') {
        const html = buildPrintableHtml({ ...schedule, validation }, dataset.tables, filters);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }

      if (format === 'json' || format === 'report') {
        return res.json({
          schedule: summarizeSchedule({ ...schedule, validation }),
          validation,
          entries: enrichAndFilterEntries(dataset.tables, schedule.entries, filters),
        });
      }

      throw new AppError(400, 'INVALID_FORMAT', 'Supported schedule export formats: csv, xlsx, html, json');
    }),
  );

  router.delete(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const schedule = await store.get('schedules', req.params.id);
      assertOwner(schedule, req.user.id, 'Schedule');
      await store.delete('schedules', schedule.id);
      res.json({ deleted: true, id: schedule.id });
    }),
  );

  return router;
}
