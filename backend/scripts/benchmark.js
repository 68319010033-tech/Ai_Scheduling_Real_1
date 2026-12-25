import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { auditAndCleanDataset } from '../src/lib/datasetService.js';
import { DATA_DIR } from '../src/lib/samples.js';
import { parseXlsxBuffer } from '../src/lib/uploadIngestor.js';
import { validateSchedule } from '../src/lib/validator.js';
import { runSolverWorker } from '../src/lib/workerRunner.js';

const config = loadConfig({ NODE_ENV: 'test', dbAdapter: 'memory' });
const dataDir = process.argv[2] ? path.resolve(process.argv[2]) : DATA_DIR;

async function loadDatasetTables(filename, autoClean = false) {
  const buf = await fs.readFile(path.join(dataDir, filename));
  const ingested = await parseXlsxBuffer(buf);
  const res = auditAndCleanDataset(ingested, { autoClean });
  assert.equal(res.isClean, true, `${filename} not clean: ${JSON.stringify(res.errors)}`);
  return res.tables;
}

function hashEntries(entries) {
  return crypto.createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0, 12);
}

const scenarios = [
  { label: 'small (clean)', file: 'timetable_dataset_small.xlsx', autoClean: false, strategies: ['greedy', 'cpsat', 'agentic'], seed: 42, timeLimitSec: 6 },
  { label: 'small_dirty (auto-cleaned)', file: 'timetable_dataset_small_DIRTY.xlsx', autoClean: true, strategies: ['greedy', 'agentic'], seed: 42, timeLimitSec: 6 },
  { label: 'medium (clean)', file: 'timetable_dataset_medium.xlsx', autoClean: false, strategies: ['greedy', 'cpsat', 'agentic'], seed: 42, timeLimitSec: 8 },
  { label: 'large (clean)', file: 'timetable_dataset_large.xlsx', autoClean: false, strategies: ['greedy', 'cpsat', 'agentic'], seed: 42, timeLimitSec: 12 },
];

const rows = [];

for (const sc of scenarios) {
  const tables = await loadDatasetTables(sc.file, sc.autoClean);
  for (const strategy of sc.strategies) {
    const t0 = Date.now();
    const out = await runSolverWorker({
      tables,
      options: { strategy, seed: sc.seed, timeLimitSec: sc.timeLimitSec },
      config,
    });
    const wallMs = Date.now() - t0;
    const val = validateSchedule(tables, out.entries || []);
    rows.push({
      dataset: sc.label,
      strategy,
      status: out.status,
      wallMs,
      solveMs: out.solveTimeMs,
      valid: val.valid ? 'PASS (0)' : `FAIL (${val.totalHardViolations})`,
      s1: val.kpis.s1_groupIdleGaps,
      s2: val.kpis.s2_teacherDailySpread,
      s3: val.kpis.s3_groupDaysOver7,
      score: val.kpis.qualityScore,
    });
  }
}

// Determinism & diversity check on medium
const medTables = await loadDatasetTables('timetable_dataset_medium.xlsx', false);
const run1a = await runSolverWorker({ tables: medTables, options: { strategy: 'agentic', seed: 1, timeLimitSec: 4 }, config });
const run1b = await runSolverWorker({ tables: medTables, options: { strategy: 'agentic', seed: 1, timeLimitSec: 4 }, config });
const run42 = await runSolverWorker({ tables: medTables, options: { strategy: 'agentic', seed: 42, timeLimitSec: 4 }, config });
const h1a = hashEntries(run1a.entries);
const h1b = hashEntries(run1b.entries);
const h42 = hashEntries(run42.entries);

// Fast-fail infeasibility check (< 1500ms)
const infeasTables = structuredClone(await loadDatasetTables('timetable_dataset_small.xlsx', false));
infeasTables.sections[0].total_students = 999; // impossible room capacity (H6)
const tInf = Date.now();
const infOut = await runSolverWorker({ tables: infeasTables, options: { strategy: 'agentic', seed: 42, timeLimitSec: 10 }, config });
const infMs = Date.now() - tInf;

console.log('\n### Solver Benchmark Matrix (Independent JS Validation H1-H12 + S1-S3)\n');
console.log('| Dataset | Strategy | Status | Wall (ms) | Hard Violations | S1 Gaps | S2 Spread | S3 >7d | Quality |');
console.log('| :--- | :--- | :--- | ---: | :---: | ---: | ---: | ---: | ---: |');
for (const r of rows) {
  console.log(`| ${r.dataset} | ${r.strategy} | ${r.status} | ${r.wallMs} | ${r.valid} | ${r.s1} | ${r.s2} | ${r.s3} | ${r.score} |`);
}

console.log('\n### Reliability Checks');
console.log(`- **Determinism (medium, seed=1 x2):** ${h1a === h1b ? 'PASS' : 'FAIL'} (${h1a} vs ${h1b})`);
console.log(`- **Seed Diversity (seed=1 vs seed=42):** ${h1a !== h42 ? 'PASS' : 'FAIL'} (${h1a} vs ${h42})`);
console.log(`- **Infeasible Fast-Fail:** ${infOut.status} in ${infMs} ms (${infOut.diagnostics?.length || 0} diagnostic(s): ${infOut.diagnostics?.[0]?.why || 'none'})`);

// Enforce strict assertions on agentic & csp runs
for (const r of rows) {
  if (r.strategy !== 'greedy') {
    assert.equal(r.valid, 'PASS (0)', `${r.dataset} (${r.strategy}) had hard violations: ${r.valid}`);
  }
}
assert.equal(h1a, h1b, 'Same seed must produce deterministic schedule');
assert.notEqual(h1a, h42, 'Different seeds should produce distinct schedules');
assert.equal(infOut.status, 'INFEASIBLE');
assert.ok(infMs < 1500, `Infeasible check took too long: ${infMs}ms`);
