import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DATA_DIR } from '../src/lib/samples.js';
import { startTestServer } from './helpers.js';

describe('Real Competition Datasets — Audit, Auto-Clean, Export & CRUD', () => {
  it('exposes public templates and all 4 competition samples (keeping small_dirty intact)', async () => {
    const ctx = await startTestServer();
    try {
      const tplJson = await ctx.request('/api/datasets/templates');
      assert.equal(tplJson.status, 200);
      assert.equal(tplJson.body.tables.length, 9);

      const tplXlsx = await ctx.request('/api/datasets/templates?format=xlsx', { isRaw: true });
      assert.equal(tplXlsx.status, 200);
      assert.ok(tplXlsx.buffer.length > 3000);
      assert.equal(tplXlsx.buffer.subarray(0, 2).toString('utf8'), 'PK'); // valid xlsx zip header

      const samplesRes = await ctx.request('/api/datasets/samples');
      assert.equal(samplesRes.status, 200);
      assert.equal(samplesRes.body.samples.length, 4);
      const dirtyMeta = samplesRes.body.samples.find((s) => s.id === 'small_dirty');
      assert.equal(dirtyMeta.isDirtySample, true);

      // Clean samples (small, medium, large) all audit with 0 errors and 0 warnings
      for (const sampleId of ['small', 'medium', 'large']) {
        const res = await ctx.request(`/api/datasets/samples/${sampleId}?autoClean=false`);
        assert.equal(res.status, 200, `${sampleId} failed`);
        assert.equal(res.body.isClean, true, `${sampleId} should be clean: ${JSON.stringify(res.body.errors)}`);
        assert.equal(res.body.summary.totalErrors, 0);
        assert.equal(res.body.summary.totalWarnings, 0);
        assert.equal(res.body.status, 'clean');
      }
    } finally {
      await ctx.close();
    }
  });

  it('detects every dirty defect in timetable_dataset_small_DIRTY.xlsx on multipart upload (autoClean=false)', async () => {
    const ctx = await startTestServer();
    try {
      const { jar } = await ctx.registerAndLogin('auditor@example.com', 'Auditor');
      const dirtyBuf = await fs.readFile(path.join(DATA_DIR, 'timetable_dataset_small_DIRTY.xlsx'));

      const form = new FormData();
      form.append(
        'file',
        new Blob([dirtyBuf], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        'timetable_dataset_small_DIRTY.xlsx',
      );
      form.append('mode', 'preview');
      form.append('autoClean', 'false');

      const res = await ctx.request('/api/datasets/upload', { method: 'POST', jar, body: form });
      assert.equal(res.status, 200);
      assert.equal(res.body.isClean, false);
      assert.equal(res.body.status, 'dirty');

      const errorCodes = new Set(res.body.errors.map((e) => e.code));
      assert.ok(errorCodes.has('DUPLICATE_PRIMARY_KEY'), 'must catch duplicate T003');
      assert.ok(errorCodes.has('INVALID_DAY_NAME'), 'must catch Monday');
      assert.ok(errorCodes.has('DUPLICATE_RECORD'), 'must catch duplicate T001 Wed P4');
      assert.ok(errorCodes.has('MISSING_ROOM_CAPACITY'), 'must catch CL02 null capacity');
      assert.ok(errorCodes.has('INVALID_GROUP_SIZE'), 'must catch AI-1-1 size -5');
      assert.ok(errorCodes.has('ORPHAN_TEACHER_FK'), 'must catch S0005 T999');
      assert.ok(errorCodes.has('SECTION_STUDENTS_MISMATCH'), 'must catch S0008 total_students=95');
      assert.ok(errorCodes.has('ROOM_CAPACITY_EXCEEDED'), 'must catch S0008 exceeding computer_lab max capacity');
      assert.ok(errorCodes.has('INVALID_BLOCK_PATTERN'), 'must catch S0008 block_pattern=3+3');

      const warnCodes = new Set(res.body.warnings.map((w) => w.code));
      assert.ok(warnCodes.has('NUMERIC_STORED_AS_TEXT'), 'must catch text-typed numbers');
      assert.equal(res.body.warnings.filter((w) => w.code === 'NUMERIC_STORED_AS_TEXT').length, 14);

      const infoCodes = new Set(res.body.info.map((i) => i.code));
      assert.ok(infoCodes.has('MISSING_README_SHEET'), 'must note missing README sheet');

      // Trying to commit dirty data with autoClean=false must fail with 422
      const commitForm = new FormData();
      commitForm.append('file', new Blob([dirtyBuf]), 'timetable_dataset_small_DIRTY.xlsx');
      commitForm.append('mode', 'commit');
      commitForm.append('autoClean', 'false');
      const commitRes = await ctx.request('/api/datasets/upload', { method: 'POST', jar, body: commitForm });
      assert.equal(commitRes.status, 422);
      assert.equal(commitRes.body.error.code, 'DATASET_VALIDATION_FAILED');
    } finally {
      await ctx.close();
    }
  });

  it('auto-cleans timetable_dataset_small_DIRTY.xlsx to 0 errors and round-trips through clean .xlsx export', async () => {
    const ctx = await startTestServer();
    try {
      const { jar } = await ctx.registerAndLogin('cleaner@example.com', 'Cleaner');
      const dirtyBuf = await fs.readFile(path.join(DATA_DIR, 'timetable_dataset_small_DIRTY.xlsx'));

      // 1. Preview with autoClean=true
      const previewForm = new FormData();
      previewForm.append('file', new Blob([dirtyBuf]), 'timetable_dataset_small_DIRTY.xlsx');
      previewForm.append('mode', 'preview');
      previewForm.append('autoClean', 'true');
      previewForm.append('includeTables', 'true');

      const preview = await ctx.request('/api/datasets/upload', { method: 'POST', jar, body: previewForm });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.isClean, true, `Unexpected remaining errors: ${JSON.stringify(preview.body.errors)}`);
      assert.equal(preview.body.status, 'cleaned');
      assert.equal(preview.body.summary.totalErrors, 0);
      assert.ok(preview.body.summary.totalFixesApplied >= 20);

      // Verify exact cleaned values
      const t = preview.body.tables;
      assert.equal(t.teachers.length, 13, 'duplicate T003 dropped');
      assert.equal(t.teacher_unavailability.length, 30, 'duplicate T001 Wed P4 dropped');
      assert.equal(t.teacher_unavailability[0].day, 'จันทร์', 'Monday normalized to จันทร์');

      const cl02 = t.rooms.find((r) => r.room_id === 'CL02');
      assert.equal(cl02.capacity, 41, 'CL02 missing capacity imputed from median of computer_lab rooms (40, 42 -> 41)');

      const ai11 = t.groups.find((g) => g.group_id === 'AI-1-1');
      assert.equal(ai11.size, 26, 'AI-1-1 size recomputed from students sheet');

      const s0005 = t.sections.find((s) => s.section_id === 'S0005');
      assert.equal(s0005.teacher_id, 'T005', 'S0005 orphan T999 reassigned to unassigned math teacher T005');

      const s0008 = t.sections.find((s) => s.section_id === 'S0008');
      assert.equal(s0008.total_students, 26, 'S0008 total_students recomputed to 26');
      assert.equal(s0008.block_pattern, '4', 'S0008 block_pattern repaired to 4');
      assert.equal(typeof s0008.periods_per_week, 'number', 'numeric columns coerced to strict integers');

      // 2. Download cleaned .xlsx via /api/datasets/clean-export
      const exportForm = new FormData();
      exportForm.append('file', new Blob([dirtyBuf]), 'timetable_dataset_small_DIRTY.xlsx');
      const cleanExport = await ctx.request('/api/datasets/clean-export', {
        method: 'POST',
        jar,
        body: exportForm,
        isRaw: true,
      });
      assert.equal(cleanExport.status, 200);
      assert.equal(cleanExport.headers.get('x-dataset-status'), 'cleaned');
      assert.equal(cleanExport.headers.get('x-remaining-errors'), '0');
      assert.equal(cleanExport.buffer.subarray(0, 2).toString('utf8'), 'PK');

      // 3. Re-upload exported clean .xlsx with autoClean=false -> MUST be 100% CLEAN (0 errors, 0 text-number warnings!)
      const reuploadForm = new FormData();
      reuploadForm.append('file', new Blob([cleanExport.buffer]), 'cleaned.xlsx');
      reuploadForm.append('mode', 'preview');
      reuploadForm.append('autoClean', 'false');
      const reupload = await ctx.request('/api/datasets/upload', { method: 'POST', jar, body: reuploadForm });
      assert.equal(reupload.status, 200);
      assert.equal(reupload.body.isClean, true);
      assert.equal(reupload.body.summary.totalErrors, 0);
      assert.equal(reupload.body.warnings.filter((w) => w.code === 'NUMERIC_STORED_AS_TEXT').length, 0);
    } finally {
      await ctx.close();
    }
  });

  it('commits auto-cleaned dataset, enforces 409 VERSION_CONFLICT & strict numeric validation, and exports ZIP/XLSX', async () => {
    const ctx = await startTestServer();
    try {
      const { jar } = await ctx.registerAndLogin('owner@example.com', 'Owner');

      // Commit from small_dirty with autoClean=true
      const created = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar,
        body: { sampleId: 'small_dirty', mode: 'commit', autoClean: true, name: 'Cleaned Small' },
      });
      assert.equal(created.status, 201);
      const id = created.body.dataset.id;
      assert.equal(created.body.dataset.version, 1);
      assert.equal(created.body.dataset.status, 'cleaned');

      // Coercion traps on expectedVersion must be rejected with 400
      for (const badVersion of ['', '   ', true, false, 0, -1, 1.5, null]) {
        const bad = await ctx.request(`/api/datasets/${id}`, {
          method: 'PUT',
          jar,
          body: { expectedVersion: badVersion, name: 'Nope' },
        });
        assert.equal(bad.status, 400, `expectedVersion=${JSON.stringify(badVersion)} should fail with 400`);
        assert.equal(bad.body.error.code, 'INVALID_EXPECTED_VERSION');
      }

      // Valid update bumps version 1 -> 2
      const updated = await ctx.request(`/api/datasets/${id}`, {
        method: 'PUT',
        jar,
        body: { expectedVersion: 1, name: 'Cleaned Small v2' },
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.dataset.version, 2);

      // Stale expectedVersion=1 now triggers 409 VERSION_CONFLICT
      const conflict = await ctx.request(`/api/datasets/${id}`, {
        method: 'PUT',
        jar,
        body: { expectedVersion: 1, name: 'Stale' },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.error.code, 'VERSION_CONFLICT');

      // Export as ZIP of CSVs and re-upload that ZIP!
      const zipExport = await ctx.request(`/api/datasets/${id}/export?format=zip`, { jar, isRaw: true });
      assert.equal(zipExport.status, 200);
      assert.equal(zipExport.buffer.subarray(0, 2).toString('utf8'), 'PK');

      const zipForm = new FormData();
      zipForm.append('file', new Blob([zipExport.buffer], { type: 'application/zip' }), 'bundle.zip');
      zipForm.append('mode', 'preview');
      zipForm.append('autoClean', 'true');
      const zipAudit = await ctx.request('/api/datasets/upload', { method: 'POST', jar, body: zipForm });
      assert.equal(zipAudit.status, 200);
      assert.equal(zipAudit.body.isClean, true);
      assert.equal(zipAudit.body.sourceFormat, 'zip-csv');

      // Delete dataset
      const del = await ctx.request(`/api/datasets/${id}`, { method: 'DELETE', jar });
      assert.equal(del.status, 200);
      assert.equal(del.body.deleted, true);

      // Verify owner summary index removed deleted dataset
      const afterDelList = await ctx.request('/api/datasets', { jar });
      assert.equal(afterDelList.status, 200);
      assert.equal(afterDelList.body.datasets.length, 0);
    } finally {
      await ctx.close();
    }
  });

  it('returns teacher candidates for inferred fixes and applies user overrides cleanly', async () => {
    const ctx = await startTestServer();
    try {
      const { jar } = await ctx.registerAndLogin('override@example.com', 'Override User');
      const preview = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar,
        body: { sampleId: 'small_dirty', mode: 'preview', autoClean: true, includeTables: true },
      });
      assert.equal(preview.status, 200);
      const teacherFix = preview.body.cleansingLog.find((c) => c.code === 'REASSIGNED_ORPHAN_TEACHER');
      assert.ok(teacherFix, 'expected REASSIGNED_ORPHAN_TEACHER entry');
      assert.ok(Array.isArray(teacherFix.candidates) && teacherFix.candidates.length >= 1, 'must include dropdown candidates');
      assert.equal(teacherFix.candidates[0].teacher_id, 'T005');

      // Now apply user overrides: CL02 capacity=45 and Row 2 unavailability day='พุธ'
      const withOverrides = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar,
        body: {
          sampleId: 'small_dirty',
          mode: 'preview',
          autoClean: true,
          includeTables: true,
          overrides: {
            rooms: { CL02: { capacity: 45 } },
            teacher_unavailability: [{ row: 2, day: 'พุธ' }],
          },
        },
      });
      assert.equal(withOverrides.status, 200);
      assert.equal(withOverrides.body.isClean, true);
      assert.equal(withOverrides.body.tables.rooms.find((r) => r.room_id === 'CL02').capacity, 45);
      assert.equal(withOverrides.body.tables.teacher_unavailability[0].day, 'พุธ');
      assert.equal(withOverrides.body.summary.fixesByConfidence.user_override, 2);
    } finally {
      await ctx.close();
    }
  });
});
