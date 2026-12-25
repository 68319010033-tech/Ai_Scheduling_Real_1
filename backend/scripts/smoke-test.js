import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { DATA_DIR } from '../src/lib/samples.js';

class CookieJar {
  constructor() {
    this.map = new Map();
  }
  capture(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v) this.map.delete(k);
      else this.map.set(k, v);
    }
  }
  header() {
    return [...this.map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

const args = process.argv.slice(2);
const liveDb = args.includes('--live-db');
const remoteUrl = args.find((a) => /^https?:\/\//i.test(a)) || null;

let app = null;
let server = null;
let baseUrl = remoteUrl;

if (!remoteUrl) {
  app = liveDb
    ? createApp({ NODE_ENV: 'development', loadEnv: true })
    : createApp({ NODE_ENV: 'test', dbAdapter: 'memory' });
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

const results = [];
const cleanup = { userIds: [], emails: [], datasetIds: [], jobIds: [], idempKeys: [], scheduleIds: [] };

async function step(name, fn) {
  const start = Date.now();
  try {
    const status = await fn();
    results.push({ name, status, ms: Date.now() - start, ok: true });
  } catch (err) {
    results.push({ name, status: err.status || 'ERR', ms: Date.now() - start, ok: false, error: err.message });
    throw err;
  }
}

async function req(urlPath, { method = 'GET', body, jar, isRaw = false } = {}) {
  const headers = {};
  if (jar && jar.header()) headers.cookie = jar.header();
  let fetchBody = body;
  if (body !== undefined && !(body instanceof FormData) && !Buffer.isBuffer(body) && typeof body !== 'string') {
    headers['content-type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: fetchBody });
  if (jar) jar.capture(res);
  if (isRaw) {
    return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, body: json };
}

try {
  const stamp = Date.now();
  const emailA = `smoke-a-${stamp}@example.com`;
  const emailB = `smoke-b-${stamp}@example.com`;
  const jarA = new CookieJar();
  const jarB = new CookieJar();
  let datasetId = null;

  await step('GET /api/health', async () => {
    const r = await req('/api/health');
    assert.equal(r.status, 200);
    if (liveDb) {
      assert.equal(r.body.dbAdapter, 'firebase', `Expected live firebase adapter, got ${r.body.dbAdapter}`);
    }
    return `${r.status} (${r.body.dbAdapter})`;
  });

  await step('GET /api/auth/config', async () => {
    const r = await req('/api/auth/config');
    assert.equal(r.status, 200);
    if (liveDb) {
      assert.equal(r.body.authMethods.googleSignIn, true, 'Google OAuth must be enabled from .env');
      assert.equal(r.body.authMethods.passwordReset, true, 'Brevo password reset must be enabled from .env');
    }
    return `${r.status} (google=${r.body.authMethods.googleSignIn}, brevo=${r.body.authMethods.passwordReset})`;
  });

  await step('GET /api/datasets/samples', async () => {
    const r = await req('/api/datasets/samples');
    assert.equal(r.status, 200);
    assert.equal(r.body.samples.length, 4);
    return r.status;
  });

  await step('POST /api/auth/register (User A & User B)', async () => {
    const rA = await req('/api/auth/register', {
      method: 'POST',
      body: { email: emailA, password: 'SmokePassword123!', name: 'Smoke User A' },
      jar: jarA,
    });
    assert.equal(rA.status, 201);
    cleanup.userIds.push(rA.body.user.id);
    cleanup.emails.push(emailA);

    const rB = await req('/api/auth/register', {
      method: 'POST',
      body: { email: emailB, password: 'SmokePassword123!', name: 'Smoke User B' },
      jar: jarB,
    });
    assert.equal(rB.status, 201);
    cleanup.userIds.push(rB.body.user.id);
    cleanup.emails.push(emailB);
    return rA.status;
  });

  await step('GET /api/auth/me + POST /api/auth/refresh', async () => {
    const me = await req('/api/auth/me', { jar: jarA });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, emailA);
    const ref = await req('/api/auth/refresh', { method: 'POST', jar: jarA });
    assert.equal(ref.status, 200);
    return ref.status;
  });

  const dirtyBuf = await fs.readFile(path.join(DATA_DIR, 'timetable_dataset_small_DIRTY.xlsx'));

  await step('POST /api/datasets/upload (dirty preview, autoClean=false)', async () => {
    const form = new FormData();
    form.append('file', new Blob([dirtyBuf]), 'timetable_dataset_small_DIRTY.xlsx');
    form.append('mode', 'preview');
    form.append('autoClean', 'false');
    const r = await req('/api/datasets/upload', { method: 'POST', body: form, jar: jarA });
    assert.equal(r.status, 200);
    assert.equal(r.body.isClean, false);
    assert.ok(r.body.summary.totalErrors >= 8);
    return `${r.status} (errors=${r.body.summary.totalErrors})`;
  });

  await step('POST /api/datasets/upload (dirty commit, autoClean=true -> RTDB)', async () => {
    const form = new FormData();
    form.append('file', new Blob([dirtyBuf]), 'timetable_dataset_small_DIRTY.xlsx');
    form.append('mode', 'commit');
    form.append('autoClean', 'true');
    form.append('name', 'Smoke Cleaned Small');
    const r = await req('/api/datasets/upload', { method: 'POST', body: form, jar: jarA });
    assert.equal(r.status, 201);
    assert.equal(r.body.dataset.isClean, true);
    assert.equal(r.body.dataset.status, 'cleaned');
    datasetId = r.body.dataset.id;
    cleanup.datasetIds.push(datasetId);
    return `${r.status} (fixes=${r.body.audit.summary.totalFixesApplied})`;
  });

  await step('GET /api/datasets/:id (read back from Firebase RTDB)', async () => {
    const r = await req(`/api/datasets/${datasetId}`, { jar: jarA });
    assert.equal(r.status, 200);
    const t = r.body.dataset.tables;
    assert.equal(t.teachers.length, 13);
    assert.equal(t.sections.length, 31);
    assert.equal(t.students.length, 115);
    assert.equal(t.sections.find((s) => s.section_id === 'S0005').teacher_id, 'T005');
    assert.equal(t.sections.find((s) => s.section_id === 'S0008').total_students, 26);
    assert.equal(t.groups.find((g) => g.group_id === 'AI-1-1').size, 26);
    return r.status;
  });

  await step('GET /api/datasets/:id (User B -> 403 FORBIDDEN)', async () => {
    const r = await req(`/api/datasets/${datasetId}`, { jar: jarB });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'FORBIDDEN');
    return r.status;
  });

  await step('PUT /api/datasets/:id (version 1->2 & 409 conflict)', async () => {
    const okUp = await req(`/api/datasets/${datasetId}`, {
      method: 'PUT',
      body: { expectedVersion: 1, name: 'Smoke Cleaned v2' },
      jar: jarA,
    });
    assert.equal(okUp.status, 200);
    assert.equal(okUp.body.dataset.version, 2);

    const conflict = await req(`/api/datasets/${datasetId}`, {
      method: 'PUT',
      body: { expectedVersion: 1, name: 'Stale' },
      jar: jarA,
    });
    assert.equal(conflict.status, 409);
    return `${okUp.status} / ${conflict.status}`;
  });

  await step('GET /api/datasets/:id/export?format=xlsx', async () => {
    const r = await req(`/api/datasets/${datasetId}/export?format=xlsx`, { jar: jarA, isRaw: true });
    assert.equal(r.status, 200);
    assert.equal(r.buffer.subarray(0, 2).toString('utf8'), 'PK');
    return `${r.status} (${r.buffer.length} bytes)`;
  });

  let scheduleId = null;
  await step('POST /api/jobs -> poll -> schedule saved in RTDB (0 violations)', async () => {
    const idemp = `smoke-job-${stamp}`;
    const enq = await req('/api/jobs', {
      method: 'POST',
      body: { datasetId, strategy: 'agentic', seed: 42, timeLimitSec: 5 },
      jar: jarA,
    });
    assert.equal(enq.status, 202);
    const jobId = enq.body.job.id;
    cleanup.jobIds.push(jobId);

    const deadline = Date.now() + 15000;
    let job = enq.body.job;
    while (Date.now() < deadline && !['completed', 'failed', 'infeasible', 'cancelled'].includes(job.status)) {
      await new Promise((r) => setTimeout(r, 120));
      const poll = await req(`/api/jobs/${jobId}`, { jar: jarA });
      assert.equal(poll.status, 200);
      job = poll.body.job;
    }
    assert.equal(job.status, 'completed', `Live job failed: ${JSON.stringify(job)}`);
    assert.equal(job.validationSummary.valid, true);
    assert.equal(job.validationSummary.totalHardViolations, 0);
    scheduleId = job.scheduleId;
    cleanup.scheduleIds.push(scheduleId);
    return `200 (0 viol, score=${job.validationSummary.kpis.qualityScore})`;
  });

  await step('GET /api/schedules/:id/export?format=csv (Competition CSV)', async () => {
    const r = await req(`/api/schedules/${scheduleId}/export?format=csv`, { jar: jarA, isRaw: true });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-schedule-valid'), 'true');
    const txt = r.buffer.toString('utf8');
    assert.ok(txt.includes('section_id,meeting_no,day,start_period,length,room_id'));
    return `${r.status} (${r.buffer.length} bytes)`;
  });

  await step('GET /api/datasets + GET /api/schedules (per-owner RTDB summary index)', async () => {
    const dsList = await req('/api/datasets', { jar: jarA });
    assert.equal(dsList.status, 200);
    assert.ok(dsList.body.datasets.some((d) => d.id === datasetId));
    const scList = await req('/api/schedules', { jar: jarA });
    assert.equal(scList.status, 200);
    assert.ok(scList.body.schedules.some((s) => s.id === scheduleId));
    return `200 (ds=${dsList.body.datasets.length}, sc=${scList.body.schedules.length})`;
  });

  await step('DELETE schedule + dataset + POST /api/auth/logout', async () => {
    const delS = await req(`/api/schedules/${scheduleId}`, { method: 'DELETE', jar: jarA });
    assert.equal(delS.status, 200);
    cleanup.scheduleIds = cleanup.scheduleIds.filter((id) => id !== scheduleId);
    const del = await req(`/api/datasets/${datasetId}`, { method: 'DELETE', jar: jarA });
    assert.equal(del.status, 200);
    cleanup.datasetIds = cleanup.datasetIds.filter((id) => id !== datasetId);
    const out = await req('/api/auth/logout', { method: 'POST', jar: jarA });
    assert.equal(out.status, 200);
    return del.status;
  });
} finally {
  // Clean up ONLY temporary smoke test records & owner summaries from Firebase RTDB / store
  app?.locals?.jobQueue?.shutdown();
  if (app?.locals?.store) {
    const store = app.locals.store;
    const ownerA = cleanup.userIds[0];
    for (const sid of cleanup.scheduleIds) {
      await store.delete('schedules', sid).catch(() => {});
      if (ownerA) await store.deleteOwnerSummary('schedules', ownerA, sid).catch(() => {});
    }
    for (const jid of cleanup.jobIds) {
      await store.delete('jobs', jid).catch(() => {});
      if (ownerA) await store.deleteOwnerSummary('jobs', ownerA, jid).catch(() => {});
    }
    for (const id of cleanup.datasetIds) {
      await store.delete('datasets', id).catch(() => {});
      if (ownerA) await store.deleteOwnerSummary('datasets', ownerA, id).catch(() => {});
    }
    for (const uid of cleanup.userIds) {
      await store.delete('users', uid).catch(() => {});
    }
    for (const email of cleanup.emails) {
      await store.deleteIndex('users_by_email', email).catch(() => {});
      await store.delete('password_resets', email).catch(() => {});
    }
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (app?.locals?.store) {
    await app.locals.store.close();
  }
}

console.log('\n| Step | Status | Latency | Result |');
console.log('| :--- | :--- | ---: | :---: |');
for (const r of results) {
  console.log(`| ${r.name} | ${r.status} | ${r.ms} ms | ${r.ok ? 'PASS' : 'FAIL'} |`);
}
console.log(`\nSmoke mode: ${remoteUrl ? `remote (${remoteUrl})` : liveDb ? 'LIVE FIREBASE RTDB' : 'memory'} — ${results.length}/${results.length} PASSED (temp records cleaned up).`);
