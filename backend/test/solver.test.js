import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { auditAndCleanDataset } from '../src/lib/datasetService.js';
import { DATA_DIR } from '../src/lib/samples.js';
import { parseXlsxBuffer } from '../src/lib/uploadIngestor.js';
import { validateSchedule } from '../src/lib/validator.js';
import { runSolverWorker } from '../src/lib/workerRunner.js';

async function loadTables(size) {
  const buf = await fs.readFile(path.join(DATA_DIR, `timetable_dataset_${size}.xlsx`));
  return auditAndCleanDataset(await parseXlsxBuffer(buf), { autoClean: false }).tables;
}

function solve(tables, quota, seed = 42) {
  const config = loadConfig({ NODE_ENV: 'test', dbAdapter: 'memory', SOLVER_CPU_QUOTA: quota });
  return runSolverWorker({ tables, options: { strategy: 'agentic', seed, timeLimitSec: 10 }, config });
}

const stage = (out, agent) => out.agentTrace.find((a) => a.agent === agent);

describe('Agentic solver CPU budget, optimality proof & infeasibility proof', () => {
  it('proves the small dataset optimal without starting CP-SAT', async () => {
    const tables = await loadTables('small');
    const out = await solve(tables, '0.1');
    assert.equal(out.status, 'OPTIMAL');
    assert.equal(stage(out, 'CPSATOptimizerAgent').status, 'skipped');
    assert.equal(out.ortoolsVersion, null, 'ortools must not be imported when it is not needed');
    const { valid, kpis } = validateSchedule(tables, out.entries);
    assert.equal(valid, true);
    assert.equal(kpis.softPenalty, 64);
  });

  it('solves the large dataset at 0.1 vCPU: valid, reproducible, CP-SAT skipped', async () => {
    const tables = await loadTables('large');
    const first = await solve(tables, '0.1');
    const second = await solve(tables, '0.1');
    assert.deepEqual(first.entries, second.entries);
    assert.equal(stage(first, 'CPSATOptimizerAgent').status, 'skipped');
    const { valid, kpis } = validateSchedule(tables, first.entries);
    assert.equal(valid, true);
    assert.ok(kpis.softPenalty <= 480, `softPenalty regressed to ${kpis.softPenalty}`);
  });

  it('reports INFEASIBLE when CP-SAT proves a conflict the precheck cannot see', async () => {
    // One room, and both teachers are only free on Monday morning
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    const slots = days.flatMap((day, i) =>
      [1, 2, 3, 4, 5, 6, 7, 8].map((period) => ({ day, day_order: i + 1, period, is_available: 1 })),
    );
    const teacherIds = ['T1', 'T2'];
    const tables = {
      timeslots: slots,
      teachers: teacherIds.map((id) => ({
        teacher_id: id,
        teacher_name: id,
        max_periods_per_day: 8,
        max_periods_per_week: 30,
      })),
      teacher_unavailability: teacherIds.flatMap((id) =>
        slots
          .filter((s) => !(s.day === 'Mon' && s.period <= 4))
          .map((s) => ({ teacher_id: id, day: s.day, period: s.period })),
      ),
      rooms: [{ room_id: 'R1', room_type: 'lecture', capacity: 40 }],
      groups: [{ group_id: 'G1' }, { group_id: 'G2' }],
      subjects: [],
      students: [],
      extra_enrollments: [],
      sections: [1, 2].map((i) => ({
        section_id: `S${i}`,
        teacher_id: `T${i}`,
        group_ids: `G${i}`,
        total_students: 30,
        periods_per_week: 4,
        block_pattern: '4',
        required_room_type: 'lecture',
      })),
    };
    const out = await solve(tables, '1');
    assert.equal(stage(out, 'FeasibilityPrecheckAgent').status, 'passed');
    assert.equal(out.status, 'INFEASIBLE');
    assert.equal(out.entries.length, 0);
    assert.ok(out.diagnostics[0].howToFix);
  });

  it('rejects an invalid SOLVER_CPU_QUOTA at startup', () => {
    for (const bad of ['0', '-1', 'abc']) {
      assert.throws(() => loadConfig({ NODE_ENV: 'test', SOLVER_CPU_QUOTA: bad }), /SOLVER_CPU_QUOTA/);
    }
  });
});
