import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SOLVER_SCRIPT_PATH = path.resolve(__dirname, '../../worker/solver.py');
// Added to timeLimitSec before the worker is killed. Interpreter start-up alone can take seconds at 0.1 vCPU.
const WORKER_GRACE_SEC = 30;
const LOCAL_VENV_PYTHON =
  process.platform === 'win32'
    ? path.resolve(__dirname, '../../.venv/Scripts/python.exe')
    : path.resolve(__dirname, '../../.venv/bin/python');

const pythonBinCache = new Map(); // preferred -> resolved; probing blocks the event loop, so do it once

export function resolvePythonBin(preferred = '') {
  if (pythonBinCache.has(preferred)) return pythonBinCache.get(preferred);
  const hasExplicitPath = preferred && (preferred.includes('/') || preferred.includes('\\'));
  const candidates = [
    hasExplicitPath ? preferred : null,
    fs.existsSync(LOCAL_VENV_PYTHON) ? LOCAL_VENV_PYTHON : null,
    fs.existsSync('/opt/venv/bin/python') ? '/opt/venv/bin/python' : null,
    !hasExplicitPath && preferred ? preferred : null,
    process.platform === 'win32' ? 'py' : 'python3',
    'python3',
    'python',
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      const probe = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
      if (probe.status === 0 && /Python\s+3\./i.test(`${probe.stdout}${probe.stderr}`)) {
        pythonBinCache.set(preferred, bin);
        return bin;
      }
    } catch {
      // try next
    }
  }
  throw new AppError(500, 'PYTHON_NOT_FOUND', 'No working Python 3 interpreter found for scheduling worker');
}

// Promise-chain mutex to serialize synchronous benchmark/compare runs on low-vCPU hosts
let workerMutexChain = Promise.resolve();
export function withWorkerMutex(fn) {
  const run = workerMutexChain.then(fn, fn);
  workerMutexChain = run.catch(() => {});
  return run;
}

/**
 * Spawn Python solver worker with JSON stdin -> JSON stdout, streaming progress on stderr,
 * hard timeout, and SIGTERM -> SIGKILL cancellation escalation.
 */
export function runSolverWorker({ tables, options, config, onProgress, onSpawn }) {
  const pythonBin = resolvePythonBin(config?.pythonBin);
  const timeLimitSec = options?.timeLimitSec ?? 10;
  const hardTimeoutMs = Math.round((timeLimitSec + WORKER_GRACE_SEC) * 1000);

  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [SOLVER_SCRIPT_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        ...(config?.solverCpuQuota ? { SOLVER_CPU_QUOTA: config.solverCpuQuota } : {}),
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    });

    let settled = false;
    let cancelled = false;
    let stdoutBuf = '';
    let stderrLineBuf = '';
    let stderrTail = '';

    const killEscalation = () => {
      if (child.exitCode !== null || child.killed) return;
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 500).unref();
    };

    const cancel = () => {
      cancelled = true;
      killEscalation();
    };

    if (onSpawn) onSpawn({ child, cancel });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killEscalation();
      reject(new AppError(504, 'WORKER_TIMEOUT', `Scheduling worker exceeded hard timeout (${hardTimeoutMs} ms)`));
    }, hardTimeoutMs);
    timer.unref();

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrLineBuf += chunk;
      stderrTail = (stderrTail + chunk).slice(-2000);
      const lines = stderrLineBuf.split(/\r?\n/);
      stderrLineBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'progress' && onProgress) {
            onProgress(ev);
          }
        } catch {
          // non-JSON stderr line (e.g. warning/traceback)
        }
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AppError(500, 'WORKER_SPAWN_ERROR', `Failed to start solver worker: ${err.message}`));
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (cancelled) {
        reject(new AppError(499, 'JOB_CANCELLED', 'Scheduling job was cancelled'));
        return;
      }

      if (code !== 0) {
        reject(
          new AppError(500, 'WORKER_FAILED', `Solver worker exited with code ${code} (signal ${signal || 'none'})`, {
            stderr: stderrTail.trim().slice(-600),
          }),
        );
        return;
      }

      try {
        const parsed = JSON.parse(stdoutBuf);
        resolve(parsed);
      } catch (err) {
        reject(
          new AppError(500, 'WORKER_INVALID_OUTPUT', `Solver worker returned malformed JSON: ${err.message}`, {
            stderr: stderrTail.trim().slice(-400),
          }),
        );
      }
    });

    const inputJson = JSON.stringify({ tables, options });
    child.stdin.on('error', () => {});
    child.stdin.end(inputJson, 'utf8');
  });
}
