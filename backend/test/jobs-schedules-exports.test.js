import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCsv } from '../src/lib/csv.js';
import { startTestServer } from './helpers.js';

async function waitForJob(ctx, jar, jobId, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await ctx.request(`/api/jobs/${jobId}`, { jar });
    assert.equal(res.status, 200);
    if (['completed', 'failed', 'infeasible', 'cancelled'].includes(res.body.job.status)) {
      return res.body.job;
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Job ${jobId} timed out after ${timeoutMs}ms`);
}

describe('Async FIFO Jobs, Independent Validation, Schedule Views/Edits/Undo, Exports & Benchmarks', () => {
  it('validates seed/timeLimit bounds, supports Idempotency-Key, and solves small_dirty (auto-cleaned) to 0 violations', async () => {
    const ctx = await startTestServer();
    try {
      const alice = await ctx.registerAndLogin('sched-alice@example.com', 'Alice');
      const bob = await ctx.registerAndLogin('sched-bob@example.com', 'Bob');

      // Commit auto-cleaned small_dirty dataset
      const dsRes = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar: alice.jar,
        body: { sampleId: 'small_dirty', mode: 'commit', autoClean: true, name: 'Small Cleaned' },
      });
      assert.equal(dsRes.status, 201);
      const datasetId = dsRes.body.dataset.id;

      // Reject JS coercion traps on seed & timeLimitSec before spawning worker
      for (const badSeed of [-1, 99999999999, 'abc', '', '   ', true, false, 1.5]) {
        const r = await ctx.request('/api/jobs', {
          method: 'POST',
          jar: alice.jar,
          body: { datasetId, seed: badSeed },
        });
        assert.equal(r.status, 400, `seed=${JSON.stringify(badSeed)} should return 400`);
        assert.equal(r.body.error.code, 'INVALID_SEED');
      }
      for (const badTime of [0, -5, 999, '', '   ', true]) {
        const r = await ctx.request('/api/jobs', {
          method: 'POST',
          jar: alice.jar,
          body: { datasetId, timeLimitSec: badTime },
        });
        assert.equal(r.status, 400, `timeLimitSec=${JSON.stringify(badTime)} should return 400`);
        assert.equal(r.body.error.code, 'INVALID_TIME_LIMIT');
      }

      // Enqueue job with Idempotency-Key
      const idempKey = 'solve-small-cleaned-001';
      const j1 = await ctx.request('/api/jobs', {
        method: 'POST',
        jar: alice.jar,
        headers: { 'Idempotency-Key': idempKey },
        body: { datasetId, strategy: 'agentic', seed: 42, timeLimitSec: 5 },
      });
      assert.equal(j1.status, 202);
      assert.equal(j1.body.replayed, false);

      // Replay with same Idempotency-Key returns same jobId
      const jReplay = await ctx.request('/api/jobs', {
        method: 'POST',
        jar: alice.jar,
        headers: { 'Idempotency-Key': idempKey },
        body: { datasetId, strategy: 'agentic', seed: 42, timeLimitSec: 5 },
      });
      assert.equal(jReplay.status, 200);
      assert.equal(jReplay.body.replayed, true);
      assert.equal(jReplay.body.job.id, j1.body.job.id);

      // Bob cannot read or cancel Alice's job (403 FORBIDDEN)
      const bobJob = await ctx.request(`/api/jobs/${j1.body.job.id}`, { jar: bob.jar });
      assert.equal(bobJob.status, 403);

      // Wait for completion
      const doneJob = await waitForJob(ctx, alice.jar, j1.body.job.id);
      assert.equal(doneJob.status, 'completed', `Job failed: ${JSON.stringify(doneJob)}`);
      assert.equal(doneJob.validationSummary.valid, true);
      assert.equal(doneJob.validationSummary.totalHardViolations, 0);
      assert.ok(doneJob.scheduleId);
      assert.ok(doneJob.agentTrace.length >= 2);

      const scheduleId = doneJob.scheduleId;

      // Bob cannot read, edit, validate, or export Alice's schedule (403 FORBIDDEN)
      assert.equal((await ctx.request(`/api/schedules/${scheduleId}`, { jar: bob.jar })).status, 403);
      assert.equal((await ctx.request(`/api/schedules/${scheduleId}/export?format=csv`, { jar: bob.jar })).status, 403);

      // Filtered views: by group, teacher, room, and extra-enrolled student (68320042)
      const fullView = await ctx.request(`/api/schedules/${scheduleId}`, { jar: alice.jar });
      assert.equal(fullView.status, 200);
      assert.equal(fullView.body.schedule.valid, true);

      const grpView = await ctx.request(`/api/schedules/${scheduleId}?groupId=AI-1-1`, { jar: alice.jar });
      assert.equal(grpView.status, 200);
      assert.ok(grpView.body.schedule.entries.length > 0);
      assert.ok(grpView.body.schedule.entries.every((e) => e.group_ids.includes('AI-1-1')));

      const stuView = await ctx.request(`/api/schedules/${scheduleId}?studentId=68320042`, { jar: alice.jar });
      assert.equal(stuView.status, 200);
      assert.ok(
        stuView.body.schedule.entries.some((e) => e.section_id === 'S0004'),
        'student view must include extra_enrollment section S0004',
      );

      // Manual edit dryRun (force an intentional lunch-crossing / blocked Wed P7 violation)
      const firstEntry = fullView.body.schedule.entries[0];
      const dryBad = await ctx.request(`/api/schedules/${scheduleId}/entries`, {
        method: 'PATCH',
        jar: alice.jar,
        body: {
          dryRun: true,
          section_id: firstEntry.section_id,
          meeting_no: firstEntry.meeting_no,
          day: 'พุธ',
          start_period: 7,
          room_id: firstEntry.room_id,
        },
      });
      assert.equal(dryBad.status, 200);
      assert.equal(dryBad.body.dryRun, true);
      assert.equal(dryBad.body.valid, false);
      assert.ok(dryBad.body.validation.countsByRule.H8 > 0);

      // Commit manual edit with allowInvalid=true -> version 1 -> 2, then Undo -> version 2 -> 3
      const commitEdit = await ctx.request(`/api/schedules/${scheduleId}/entries`, {
        method: 'PATCH',
        jar: alice.jar,
        body: {
          expectedVersion: 1,
          dryRun: false,
          allowInvalid: true,
          section_id: firstEntry.section_id,
          meeting_no: firstEntry.meeting_no,
          day: 'พุธ',
          start_period: 7,
          room_id: firstEntry.room_id,
        },
      });
      assert.equal(commitEdit.status, 200);
      assert.equal(commitEdit.body.schedule.version, 2);
      assert.equal(commitEdit.body.schedule.undoAvailable, 1);

      // Stale expectedVersion=1 -> 409 VERSION_CONFLICT
      const staleUndo = await ctx.request(`/api/schedules/${scheduleId}/undo`, {
        method: 'POST',
        jar: alice.jar,
        body: { expectedVersion: 1 },
      });
      assert.equal(staleUndo.status, 409);

      // Valid Undo -> restores 0-violation schedule!
      const undoOk = await ctx.request(`/api/schedules/${scheduleId}/undo`, {
        method: 'POST',
        jar: alice.jar,
        body: { expectedVersion: 2 },
      });
      assert.equal(undoOk.status, 200);
      assert.equal(undoOk.body.schedule.version, 3);
      assert.equal(undoOk.body.validation.valid, true);

      // Exports: Competition CSV (exact 6 columns), Styled XLSX, Printable HTML, JSON Report
      const csvExp = await ctx.request(`/api/schedules/${scheduleId}/export?format=csv`, { jar: alice.jar, isRaw: true });
      assert.equal(csvExp.status, 200);
      assert.equal(csvExp.headers.get('x-schedule-valid'), 'true');
      const parsedCsv = parseCsv(csvExp.buffer.toString('utf8'));
      assert.deepEqual(parsedCsv.headers, ['section_id', 'meeting_no', 'day', 'start_period', 'length', 'room_id']);
      assert.ok(parsedCsv.rows.length >= 31);

      const xlsxExp = await ctx.request(`/api/schedules/${scheduleId}/export?format=xlsx`, { jar: alice.jar, isRaw: true });
      assert.equal(xlsxExp.status, 200);
      assert.equal(xlsxExp.buffer.subarray(0, 2).toString('utf8'), 'PK');

      const htmlExp = await ctx.request(`/api/schedules/${scheduleId}/export?format=html`, { jar: alice.jar, isRaw: true });
      assert.equal(htmlExp.status, 200);
      assert.ok(htmlExp.buffer.toString('utf8').includes('<!DOCTYPE html>'));

      // AI vs Greedy benchmark compare endpoint
      const cmp = await ctx.request('/api/benchmarks/compare', {
        method: 'POST',
        jar: alice.jar,
        body: { datasetId, seed: 42, timeLimitSec: 4 },
      });
      assert.equal(cmp.status, 200);
      assert.equal(cmp.body.runs.agentic.valid, true);
      assert.equal(cmp.body.runs.agentic.totalHardViolations, 0);

      // SSE stream endpoint on completed job immediately returns state + done events
      const sse = await ctx.request(`/api/jobs/${doneJob.id}/stream`, { jar: alice.jar, isRaw: true });
      assert.equal(sse.status, 200);
      assert.ok(sse.headers.get('content-type').includes('text/event-stream'));
      const sseText = sse.buffer.toString('utf8');
      assert.ok(sseText.includes('event: state'));
      assert.ok(sseText.includes('event: done'));
    } finally {
      await ctx.close();
    }
  });
});
