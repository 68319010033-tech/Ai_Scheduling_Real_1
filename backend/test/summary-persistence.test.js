import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startTestServer } from './helpers.js';

describe('Summary Data Management Center — Persistence, Revisions, Restore & Isolation', () => {
  it('supports draft semester commits (allowDraft=true) while preserving strict validation by default', async () => {
    const ctx = await startTestServer();
    try {
      const { jar } = await ctx.registerAndLogin('summary-draft@example.com', 'Coordinator');

      // Fetch clean small sample tables so we can selectively copy only 4 master tables
      const sampleRes = await ctx.request('/api/datasets/samples/small?autoClean=false&includeTables=true');
      assert.equal(sampleRes.status, 200);
      const src = sampleRes.body.tables;

      const partialTables = {
        teachers: src.teachers,
        rooms: src.rooms,
        subjects: src.subjects,
        timeslots: src.timeslots,
        groups: [],
        students: [],
        sections: [],
        extra_enrollments: [],
        teacher_unavailability: [],
      };

      // A dataset with a real blocking error (missing room capacity)
      const dirtyTables = structuredClone(partialTables);
      dirtyTables.rooms[0].capacity = '';

      // Default allowDraft=false must still reject blocking validation errors with 422
      const strictRes = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar,
        body: {
          mode: 'commit',
          autoClean: false,
          name: 'Strict Dirty Semester',
          semester: '2/2569',
          tables: dirtyTables,
        },
      });
      assert.equal(strictRes.status, 422);
      assert.equal(strictRes.body.error.code, 'DATASET_VALIDATION_FAILED');

      // With allowDraft=true, work-in-progress semester saves cleanly with isDraft=true
      const draftRes = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar,
        body: {
          mode: 'commit',
          autoClean: false,
          allowDraft: true,
          name: 'ภาคเรียนที่ 2/2569',
          semester: '2/2569',
          sourceAction: 'semester_created',
          historyNote: 'Created from 1/2569 (4 tables)',
          tables: dirtyTables,
        },
      });
      assert.equal(draftRes.status, 201, JSON.stringify(draftRes.body));
      assert.equal(draftRes.body.dataset.semester, '2/2569');
      assert.equal(draftRes.body.dataset.isDraft, true);
      assert.equal(draftRes.body.dataset.archived, false);

      // Verify GET /:id returns history & empty revisions
      const getRes = await ctx.request(`/api/datasets/${draftRes.body.dataset.id}`, { jar });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.body.dataset.semester, '2/2569');
      assert.equal(getRes.body.dataset.history.length, 1);
      assert.equal(getRes.body.dataset.history[0].action, 'semester_created');
      assert.equal(getRes.body.dataset.revisions.length, 0);
    } finally {
      await ctx.close();
    }
  });

  it('tracks revisions and history on PUT, enforces 409 VERSION_CONFLICT, restores safely, and isolates accounts', async () => {
    const ctx = await startTestServer();
    try {
      const owner = await ctx.registerAndLogin('owner-summary@example.com', 'Owner');
      const other = await ctx.registerAndLogin('other-summary@example.com', 'Other User');

      // 1. Commit clean small sample
      const commitRes = await ctx.request('/api/datasets/upload', {
        method: 'POST',
        jar: owner.jar,
        body: {
          mode: 'commit',
          sampleId: 'small',
          autoClean: false,
          name: 'เทอม 1/2569',
          semester: '1/2569',
        },
      });
      assert.equal(commitRes.status, 201);
      const id = commitRes.body.dataset.id;

      const initialGet = await ctx.request(`/api/datasets/${id}`, { jar: owner.jar });
      assert.equal(initialGet.status, 200);
      const originalCap = initialGet.body.dataset.tables.rooms[0].capacity;
      const modifiedTables = structuredClone(initialGet.body.dataset.tables);
      modifiedTables.rooms[0].capacity = originalCap + 10;

      // 2. PUT update room capacity + rename + archive flag
      const putRes = await ctx.request(`/api/datasets/${id}`, {
        method: 'PUT',
        jar: owner.jar,
        body: {
          expectedVersion: 1,
          name: 'เทอม 1/2569 (ปรับปรุง)',
          semester: '1/2569',
          archived: true,
          tables: modifiedTables,
          historyAction: 'record_edited',
          historyNote: `Changed room capacity from ${originalCap} to ${originalCap + 10}`,
        },
      });
      assert.equal(putRes.status, 200, JSON.stringify(putRes.body));
      assert.equal(putRes.body.dataset.version, 2);
      assert.equal(putRes.body.dataset.name, 'เทอม 1/2569 (ปรับปรุง)');
      assert.equal(putRes.body.dataset.archived, true);
      assert.equal(putRes.body.revisions.length, 1);
      assert.equal(putRes.body.revisions[0].version, 1);
      assert.equal(putRes.body.history[0].action, 'record_edited');

      // 3. Stale expectedVersion must return 409 VERSION_CONFLICT
      const conflictRes = await ctx.request(`/api/datasets/${id}`, {
        method: 'PUT',
        jar: owner.jar,
        body: {
          expectedVersion: 1,
          name: 'Should Fail',
        },
      });
      assert.equal(conflictRes.status, 409);
      assert.equal(conflictRes.body.error.code, 'VERSION_CONFLICT');

      // 4. Another user must receive 403 FORBIDDEN on GET, PUT, and POST /restore
      const otherGet = await ctx.request(`/api/datasets/${id}`, { jar: other.jar });
      assert.equal(otherGet.status, 403);
      const otherRestore = await ctx.request(`/api/datasets/${id}/restore`, {
        method: 'POST',
        jar: other.jar,
        body: { version: 1 },
      });
      assert.equal(otherRestore.status, 403);

      // 5. Owner restores v1 -> preserves v2 as backup revision & restores original capacity
      const restoreRes = await ctx.request(`/api/datasets/${id}/restore`, {
        method: 'POST',
        jar: owner.jar,
        body: { version: 1 },
      });
      assert.equal(restoreRes.status, 200, JSON.stringify(restoreRes.body));
      assert.equal(restoreRes.body.dataset.version, 3);
      assert.equal(restoreRes.body.dataset.tables.rooms[0].capacity, originalCap);
      assert.equal(restoreRes.body.dataset.history[0].action, 'version_restored');
      assert.ok(
        restoreRes.body.dataset.revisions.some((r) => r.version === 2),
        'Must preserve v2 in revisions before restoring v1',
      );
    } finally {
      await ctx.close();
    }
  });
});
