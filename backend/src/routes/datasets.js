import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { TABLE_SCHEMAS, auditAndCleanDataset, parseStrictInt } from '../lib/datasetService.js';
import { AppError, assertOwner, asyncHandler } from '../lib/errors.js';
import { buildCleanXlsxBuffer, buildCsvZipBuffer, buildTemplateXlsxBuffer } from '../lib/excelExporter.js';
import { SAMPLE_CATALOG, readSampleBuffer } from '../lib/samples.js';
import { KNOWN_TABLES, ingestUploadRequest, normalizeJsonPayload, parseXlsxBuffer } from '../lib/uploadIngestor.js';
import { requireAuth } from '../middleware/auth.js';

function parseBoolFlag(raw, fallback = false) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  throw new AppError(400, 'INVALID_BOOLEAN', `Expected boolean flag ("true" or "false"), got "${raw}"`);
}

function parseOverridesParam(raw) {
  if (raw === undefined || raw === null || raw === '') return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      throw new AppError(400, 'INVALID_OVERRIDES', 'overrides must be a valid JSON object');
    }
  }
  throw new AppError(400, 'INVALID_OVERRIDES', 'overrides must be a JSON object');
}

const MAX_DATASET_REVISIONS = 8;
const MAX_DATASET_HISTORY = 80;

function summarizeDatasetRecord(rec) {
  return {
    id: rec.id,
    name: rec.name,
    semester: rec.semester || '',
    archived: Boolean(rec.archived),
    isDraft: Boolean(rec.isDraft),
    version: rec.version,
    status: rec.audit?.status || (rec.isDraft ? 'draft' : 'clean'),
    isClean: Boolean(rec.audit?.isClean),
    autoCleanApplied: Boolean(rec.audit?.autoCleanApplied),
    summary: rec.audit?.summary || null,
    historyCount: Array.isArray(rec.history) ? rec.history.length : 0,
    revisionCount: Array.isArray(rec.revisions) ? rec.revisions.length : 0,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

function summarizeRevisionEntry(rev) {
  const counts = {};
  for (const key of KNOWN_TABLES) {
    counts[key] = Array.isArray(rev.tables?.[key]) ? rev.tables[key].length : 0;
  }
  return {
    version: rev.version,
    savedAt: rev.savedAt,
    note: rev.note || '',
    counts,
  };
}

export function createDatasetsRouter({ store, config }) {
  const router = express.Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 15,
    },
  });

  // Allow multipart/form-data (any file field name like "file" or "files") OR plain JSON
  const optionalMultipart = (req, res, next) => {
    if (req.is('multipart/form-data')) {
      return upload.any()(req, res, next);
    }
    return next();
  };

  // =========================================================================
  // PUBLIC ENDPOINTS: Templates & Competition Samples (including small_dirty!)
  // =========================================================================

  router.get(
    '/templates',
    asyncHandler(async (req, res) => {
      const format = String(req.query.format || 'json').trim().toLowerCase();
      if (format === 'xlsx') {
        const buf = await buildTemplateXlsxBuffer();
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="timetable_dataset_template.xlsx"');
        return res.send(buf);
      }
      if (format !== 'json') {
        throw new AppError(400, 'INVALID_FORMAT', 'Supported template formats: json, xlsx');
      }
      return res.json({
        tables: KNOWN_TABLES.map((name) => ({
          name,
          columns: TABLE_SCHEMAS[name].columns,
          numericColumns: TABLE_SCHEMAS[name].numericColumns,
        })),
        downloadXlsxUrl: '/api/datasets/templates?format=xlsx',
      });
    }),
  );

  router.get('/samples', (_req, res) => {
    res.json({
      samples: SAMPLE_CATALOG.map((s) => ({
        ...s,
        downloadUrl: `/api/datasets/samples/${s.id}?format=xlsx`,
        auditUrl: `/api/datasets/samples/${s.id}?autoClean=false`,
        autoCleanPreviewUrl: `/api/datasets/samples/${s.id}?autoClean=true`,
      })),
    });
  });

  router.get(
    '/samples/:sampleId',
    asyncHandler(async (req, res) => {
      const { meta, buffer } = await readSampleBuffer(req.params.sampleId);
      const format = String(req.query.format || 'json').trim().toLowerCase();
      const autoClean = parseBoolFlag(req.query.autoClean, false);

      if (format === 'xlsx') {
        // Keep raw sample untouched if autoClean=false; return cleaned .xlsx if autoClean=true!
        const outBuf = autoClean
          ? await (async () => {
              const ingested = await parseXlsxBuffer(buffer);
              const result = auditAndCleanDataset(ingested, { autoClean: true });
              return buildCleanXlsxBuffer(result.tables, { cleansingLog: result.cleansingLog });
            })()
          : buffer;
        const filename = autoClean
          ? meta.filename.replace(/\.xlsx$/i, '_CLEANED.xlsx')
          : meta.filename;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(outBuf);
      }

      if (format !== 'json') {
        throw new AppError(400, 'INVALID_FORMAT', 'Supported sample formats: json, xlsx');
      }

      const ingested = await parseXlsxBuffer(buffer);
      const result = auditAndCleanDataset(ingested, { autoClean });
      const includeTables = parseBoolFlag(req.query.includeTables, false);
      const payload = {
        sample: meta,
        ...result,
      };
      if (!includeTables) {
        delete payload.tables;
      }
      return res.json(payload);
    }),
  );

  // =========================================================================
  // AUTHENTICATED ENDPOINTS: Upload, Audit, Auto-Clean, Export, CRUD
  // =========================================================================
  const auth = requireAuth(config);

  /**
   * POST /api/datasets/upload
   * Supports:
   * - multipart/form-data (.xlsx, .zip, .json, or multiple .csv)
   * - application/json ({ tables } or { files } or { sampleId })
   * Query/Body params:
   * - mode: 'preview' (default) | 'commit'
   * - autoClean: boolean (default false)
   * - name: dataset display name
   * - includeTables: boolean (default false in preview; always stored on commit)
   */
  router.post(
    '/upload',
    auth,
    optionalMultipart,
    asyncHandler(async (req, res) => {
      const mode = String(req.body?.mode || req.query.mode || 'preview').trim().toLowerCase();
      if (!['preview', 'commit'].includes(mode)) {
        throw new AppError(400, 'INVALID_MODE', 'mode must be "preview" or "commit"');
      }
      const autoClean = parseBoolFlag(req.body?.autoClean ?? req.query.autoClean, false);
      const includeTables = parseBoolFlag(req.body?.includeTables ?? req.query.includeTables, false);
      const overrides = parseOverridesParam(req.body?.overrides);
      const sampleId = req.body?.sampleId || req.query.sampleId;

      let ingested;
      let defaultName = 'Uploaded Dataset';
      if (sampleId && (!req.files || req.files.length === 0)) {
        const { meta, buffer } = await readSampleBuffer(sampleId);
        ingested = await parseXlsxBuffer(buffer);
        defaultName = autoClean && meta.isDirtySample ? `${meta.name} (Auto-Cleaned)` : meta.name;
      } else {
        ingested = await ingestUploadRequest(req, config);
        if (Array.isArray(req.files) && req.files.length === 1 && req.files[0].originalname) {
          defaultName = req.files[0].originalname.replace(/\.(xlsx|zip|json|csv)$/i, '');
        }
      }

      const audit = auditAndCleanDataset(ingested, { autoClean, overrides });

      if (mode === 'preview') {
        const response = {
          mode: 'preview',
          sourceFormat: ingested.meta?.sourceFormat || 'unknown',
          ...audit,
        };
        if (!includeTables) {
          delete response.tables;
        }
        return res.json(response);
      }

      // mode === 'commit'
      const allowDraft = parseBoolFlag(req.body?.allowDraft ?? req.query.allowDraft, false);
      if (!audit.isClean && !allowDraft) {
        throw new AppError(
          422,
          'DATASET_VALIDATION_FAILED',
          `Dataset has ${audit.summary.totalErrors} blocking error(s). Retry with autoClean=true to automatically repair supported issues.`,
          {
            summary: audit.summary,
            errors: audit.errors,
            warnings: audit.warnings,
            suggestedFixes: audit.suggestedFixes,
          },
        );
      }

      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const semester = typeof req.body?.semester === 'string' ? req.body.semester.trim() : '';
      const archived = parseBoolFlag(req.body?.archived, false);
      const name = rawName || defaultName;
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const { tables, ...auditMeta } = audit;

      const initialHistory = [
        {
          id: `hist-${Date.now()}`,
          timestamp: now,
          action: req.body?.sourceAction || 'dataset_saved',
          summary: req.body?.historyNote || `Saved dataset "${name}"`,
          version: 1,
          actor: req.user.email || req.user.id,
        },
      ];

      const record = {
        id,
        ownerId: req.user.id,
        name,
        semester,
        archived,
        isDraft: !audit.isClean,
        version: 1,
        tables,
        audit: auditMeta,
        history: initialHistory,
        revisions: [],
        createdAt: now,
        updatedAt: now,
      };
      await store.set('datasets', id, record);
      const summary = summarizeDatasetRecord(record);
      await store.setOwnerSummary('datasets', req.user.id, id, summary);

      return res.status(201).json({
        mode: 'commit',
        dataset: summary,
        audit: auditMeta,
      });
    }),
  );

  /**
   * POST /api/datasets/clean-export
   * One-shot endpoint: upload a dirty .xlsx/.csv/.zip/.json (or pass sampleId) and
   * immediately download a cleaned, properly-typed .xlsx workbook with CLEANSING_LOG.
   */
  router.post(
    '/clean-export',
    auth,
    optionalMultipart,
    asyncHandler(async (req, res) => {
      const sampleId = req.body?.sampleId || req.query.sampleId;
      let ingested;
      let baseName = 'dataset';
      if (sampleId && (!req.files || req.files.length === 0)) {
        const { meta, buffer } = await readSampleBuffer(sampleId);
        ingested = await parseXlsxBuffer(buffer);
        baseName = meta.filename.replace(/\.xlsx$/i, '');
      } else {
        ingested = await ingestUploadRequest(req, config);
        if (Array.isArray(req.files) && req.files.length === 1 && req.files[0].originalname) {
          baseName = req.files[0].originalname.replace(/\.(xlsx|zip|json|csv)$/i, '');
        }
      }

      const overrides = parseOverridesParam(req.body?.overrides);
      const cleaned = auditAndCleanDataset(ingested, { autoClean: true, overrides });
      const xlsxBuf = await buildCleanXlsxBuffer(cleaned.tables, {
        cleansingLog: cleaned.cleansingLog,
        includeCleansingLog: true,
      });

      const safeBaseName =
        String(baseName || '')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'dataset';

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeBaseName}_CLEANED.xlsx"`);
      res.setHeader('X-Dataset-Status', cleaned.status);
      res.setHeader('X-Cleansing-Fixes', String(cleaned.summary.totalFixesApplied));
      res.setHeader('X-Remaining-Errors', String(cleaned.summary.totalErrors));
      return res.send(xlsxBuf);
    }),
  );

  router.get(
    '/',
    auth,
    asyncHandler(async (req, res) => {
      const items = await store.listOwnerSummaries('datasets', req.user.id);
      items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      res.json({ datasets: items });
    }),
  );

  router.get(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const record = await store.get('datasets', req.params.id);
      assertOwner(record, req.user.id, 'Dataset');
      res.json({
        dataset: {
          ...summarizeDatasetRecord(record),
          tables: record.tables,
          audit: record.audit,
          history: Array.isArray(record.history) ? record.history : [],
          revisions: Array.isArray(record.revisions) ? record.revisions.map(summarizeRevisionEntry) : [],
        },
      });
    }),
  );

  router.put(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const record = await store.get('datasets', req.params.id);
      assertOwner(record, req.user.id, 'Dataset');

      const expected = parseStrictInt(req.body?.expectedVersion);
      if (!expected.ok || expected.value < 1) {
        throw new AppError(400, 'INVALID_EXPECTED_VERSION', 'expectedVersion must be a positive integer >= 1');
      }
      if (expected.value !== record.version) {
        throw new AppError(
          409,
          'VERSION_CONFLICT',
          `Version mismatch: expected ${expected.value}, current is ${record.version}`,
          { expectedVersion: expected.value, currentVersion: record.version },
        );
      }

      const autoClean = parseBoolFlag(req.body?.autoClean, false);
      const allowDraft = parseBoolFlag(req.body?.allowDraft, false);
      const nextName = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : record.name;
      const nextSemester =
        typeof req.body?.semester === 'string' ? req.body.semester.trim() : record.semester || '';
      const nextArchived =
        req.body?.archived !== undefined ? parseBoolFlag(req.body.archived, Boolean(record.archived)) : Boolean(record.archived);

      let nextTables = record.tables;
      let nextAudit = record.audit;
      let nextIsDraft = Boolean(record.isDraft);
      const nextRevisions = Array.isArray(record.revisions) ? [...record.revisions] : [];
      const nextHistory = Array.isArray(record.history) ? [...record.history] : [];
      const now = new Date().toISOString();

      if (req.body?.tables || req.body?.files) {
        const ingested = normalizeJsonPayload(req.body);
        const audit = auditAndCleanDataset(ingested, { autoClean });
        if (!audit.isClean && !allowDraft) {
          throw new AppError(
            422,
            'DATASET_VALIDATION_FAILED',
            `Updated dataset has ${audit.summary.totalErrors} blocking error(s)`,
            {
              summary: audit.summary,
              errors: audit.errors,
              warnings: audit.warnings,
              suggestedFixes: audit.suggestedFixes,
            },
          );
        }
        // Snapshot previous tables into bounded revisions before overwriting
        if (record.tables) {
          nextRevisions.unshift({
            version: record.version,
            savedAt: record.updatedAt || now,
            note: `v${record.version}`,
            tables: record.tables,
          });
          if (nextRevisions.length > MAX_DATASET_REVISIONS) {
            nextRevisions.length = MAX_DATASET_REVISIONS;
          }
        }
        const { tables, ...auditMeta } = audit;
        nextTables = tables;
        nextAudit = auditMeta;
        nextIsDraft = !audit.isClean;
      }

      const histNote = typeof req.body?.historyNote === 'string' && req.body.historyNote.trim()
        ? req.body.historyNote.trim()
        : nextName !== record.name
          ? `Renamed dataset to "${nextName}"`
          : nextArchived !== Boolean(record.archived)
            ? (nextArchived ? 'Archived dataset' : 'Unarchived dataset')
            : `Updated dataset to v${record.version + 1}`;

      nextHistory.unshift({
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        action: req.body?.historyAction || 'dataset_updated',
        summary: histNote,
        version: record.version + 1,
        actor: req.user.email || req.user.id,
      });
      if (nextHistory.length > MAX_DATASET_HISTORY) {
        nextHistory.length = MAX_DATASET_HISTORY;
      }

      const updated = {
        ...record,
        name: nextName,
        semester: nextSemester,
        archived: nextArchived,
        isDraft: nextIsDraft,
        version: record.version + 1,
        tables: nextTables,
        audit: nextAudit,
        history: nextHistory,
        revisions: nextRevisions,
        updatedAt: now,
      };
      await store.set('datasets', record.id, updated);
      const summary = summarizeDatasetRecord(updated);
      await store.setOwnerSummary('datasets', req.user.id, record.id, summary);

      res.json({
        dataset: summary,
        audit: updated.audit,
        history: updated.history,
        revisions: updated.revisions.map(summarizeRevisionEntry),
      });
    }),
  );

  router.post(
    '/:id/restore',
    auth,
    asyncHandler(async (req, res) => {
      const record = await store.get('datasets', req.params.id);
      assertOwner(record, req.user.id, 'Dataset');

      const targetVer = parseStrictInt(req.body?.version);
      if (!targetVer.ok || targetVer.value < 1) {
        throw new AppError(400, 'INVALID_VERSION', 'version must be a positive integer >= 1');
      }
      const revisions = Array.isArray(record.revisions) ? [...record.revisions] : [];
      const found = revisions.find((r) => Number(r.version) === targetVer.value);
      if (!found || !found.tables) {
        throw new AppError(404, 'REVISION_NOT_FOUND', `Revision v${targetVer.value} not found`);
      }

      const now = new Date().toISOString();
      // Preserve current state as a revision before restoring
      revisions.unshift({
        version: record.version,
        savedAt: record.updatedAt || now,
        note: `Backup before restoring v${targetVer.value}`,
        tables: record.tables,
      });
      if (revisions.length > MAX_DATASET_REVISIONS) {
        revisions.length = MAX_DATASET_REVISIONS;
      }

      const ingested = normalizeJsonPayload({ tables: found.tables });
      const audit = auditAndCleanDataset(ingested, { autoClean: false });
      const { tables, ...auditMeta } = audit;

      const nextHistory = Array.isArray(record.history) ? [...record.history] : [];
      nextHistory.unshift({
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        action: 'version_restored',
        summary: `Restored dataset from v${targetVer.value}`,
        version: record.version + 1,
        actor: req.user.email || req.user.id,
      });
      if (nextHistory.length > MAX_DATASET_HISTORY) {
        nextHistory.length = MAX_DATASET_HISTORY;
      }

      const updated = {
        ...record,
        version: record.version + 1,
        tables,
        audit: auditMeta,
        isDraft: !audit.isClean,
        revisions,
        history: nextHistory,
        updatedAt: now,
      };
      await store.set('datasets', record.id, updated);
      const summary = summarizeDatasetRecord(updated);
      await store.setOwnerSummary('datasets', req.user.id, record.id, summary);

      res.json({
        dataset: {
          ...summary,
          tables: updated.tables,
          audit: updated.audit,
          history: updated.history,
          revisions: updated.revisions.map(summarizeRevisionEntry),
        },
      });
    }),
  );

  router.get(
    '/:id/export',
    auth,
    asyncHandler(async (req, res) => {
      const record = await store.get('datasets', req.params.id);
      assertOwner(record, req.user.id, 'Dataset');

      const format = String(req.query.format || 'xlsx').trim().toLowerCase();
      const safeName = record.name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'dataset';

      if (format === 'xlsx') {
        const buf = await buildCleanXlsxBuffer(record.tables, {
          cleansingLog: record.audit?.cleansingLog || [],
          includeCleansingLog: true,
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_v${record.version}.xlsx"`);
        return res.send(buf);
      }
      if (format === 'zip') {
        const buf = await buildCsvZipBuffer(record.tables);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_v${record.version}_csv.zip"`);
        return res.send(buf);
      }
      if (format === 'json') {
        return res.json({
          dataset: summarizeDatasetRecord(record),
          tables: record.tables,
          audit: record.audit,
        });
      }
      throw new AppError(400, 'INVALID_FORMAT', 'Supported export formats: xlsx, zip, json');
    }),
  );

  router.delete(
    '/:id',
    auth,
    asyncHandler(async (req, res) => {
      const record = await store.get('datasets', req.params.id);
      assertOwner(record, req.user.id, 'Dataset');
      await store.delete('datasets', record.id);
      await store.deleteOwnerSummary('datasets', req.user.id, record.id);
      res.json({ deleted: true, id: record.id });
    }),
  );

  return router;
}
