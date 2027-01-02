import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(__dirname, '..');

function parseStrictPositiveInt(raw, fallback, name) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') {
    throw new Error(`Invalid numeric config ${name}: boolean not allowed`);
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    throw new Error(`Invalid numeric config ${name}: "${raw}"`);
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`Invalid numeric config ${name}: must be > 0`);
  }
  return num;
}

function parseCpuQuota(raw) {
  const str = String(raw ?? '').trim();
  if (str === '') return ''; // the worker detects the container limit itself
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Invalid numeric config SOLVER_CPU_QUOTA: "${raw}" (expected vCPU count such as 0.1)`);
  }
  return str;
}

function parseBool(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return fallback;
}

export function loadConfig(overrides = {}) {
  const isExplicitTest = overrides.NODE_ENV === 'test' || (!overrides.loadEnv && process.env.NODE_ENV === 'test');
  let fileEnv = {};
  const envPath = path.join(BACKEND_ROOT, '.env');
  if ((!isExplicitTest || overrides.loadEnv) && fs.existsSync(envPath)) {
    fileEnv = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  }

  // Precedence: explicit overrides > process.env > backend/.env
  const env = { ...fileEnv, ...process.env, ...overrides };
  const nodeEnv = String(env.NODE_ENV || 'development').trim();
  const isProd = nodeEnv === 'production';

  const jwtAccessSecret = env.JWT_ACCESS_SECRET || (isProd ? '' : 'dev-access-secret-do-not-use-in-prod');
  const jwtRefreshSecret = env.JWT_REFRESH_SECRET || (isProd ? '' : 'dev-refresh-secret-do-not-use-in-prod');

  if (isProd && (!jwtAccessSecret || !jwtRefreshSecret)) {
    throw new Error('FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in NODE_ENV=production');
  }

  const cookieSameSite = String(env.COOKIE_SAMESITE || (isProd ? 'none' : 'lax')).trim().toLowerCase();
  if (!['lax', 'strict', 'none'].includes(cookieSameSite)) {
    throw new Error(`Invalid COOKIE_SAMESITE: ${cookieSameSite}`);
  }
  const cookieSecure = parseBool(env.COOKIE_SECURE, isProd || cookieSameSite === 'none');

  const corsOriginRaw = String(env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:3000');
  const corsOrigins = corsOriginRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const rawAdapter = String(overrides.dbAdapter || env.DB_ADAPTER || 'memory').trim().toLowerCase();
  const dbAdapter = rawAdapter === 'firebase-rtdb' ? 'firebase' : rawAdapter;

  let firebaseServiceAccountPath = String(env.FIREBASE_SERVICE_ACCOUNT_PATH || '').trim();
  if (firebaseServiceAccountPath && !path.isAbsolute(firebaseServiceAccountPath)) {
    firebaseServiceAccountPath = path.resolve(BACKEND_ROOT, firebaseServiceAccountPath);
  }

  const rawStaticDir = String(env.STATIC_DIR || '').trim();
  const staticDir = rawStaticDir
    ? (path.isAbsolute(rawStaticDir) ? rawStaticDir : path.resolve(BACKEND_ROOT, rawStaticDir))
    : path.resolve(BACKEND_ROOT, 'public');

  return {
    nodeEnv,
    isProd,
    isTest: nodeEnv === 'test',
    enableRateLimitInTest: Boolean(overrides.enableRateLimitInTest),
    port: parseStrictPositiveInt(env.PORT, 4000, 'PORT'),
    staticDir,
    dbAdapter,
    firebaseDatabaseUrl: String(env.FIREBASE_DATABASE_URL || '').trim(),
    firebaseServiceAccountPath,
    firebaseServiceAccountJson: String(env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim(),
    firebaseRootPath: String(env.FIREBASE_ROOT_PATH || 'ai_scheduling_v1').trim().replace(/^\/+|\/+$/g, ''),
    corsOrigins,
    cookieSameSite,
    cookieSecure,
    jwtAccessSecret,
    jwtRefreshSecret,
    accessTtlSec: parseStrictPositiveInt(env.ACCESS_TTL_SEC, 7200, 'ACCESS_TTL_SEC'),
    refreshTtlSec: parseStrictPositiveInt(env.REFRESH_TTL_SEC, 604800, 'REFRESH_TTL_SEC'),
    resetCodeTtlSec: parseStrictPositiveInt(env.RESET_CODE_TTL_SEC, 900, 'RESET_CODE_TTL_SEC'),
    googleClientId: String(env.GOOGLE_CLIENT_ID || '').trim(),
    brevoApiKey: String(env.BREVO_API_KEY || '').trim(),
    brevoSenderEmail: String(env.BREVO_SENDER_EMAIL || '').trim(),
    brevoSenderName: String(env.BREVO_SENDER_NAME || 'AI Scheduling').trim(),
    pythonBin: String(env.PYTHON_BIN || '').trim(),
    solverCpuQuota: parseCpuQuota(env.SOLVER_CPU_QUOTA),
    maxConcurrentJobs: parseStrictPositiveInt(env.MAX_CONCURRENT_JOBS, 1, 'MAX_CONCURRENT_JOBS'),
    defaultTimeLimitSec: parseStrictPositiveInt(env.DEFAULT_TIME_LIMIT_SEC, 10, 'DEFAULT_TIME_LIMIT_SEC'),
    maxTimeLimitSec: parseStrictPositiveInt(env.MAX_TIME_LIMIT_SEC, 60, 'MAX_TIME_LIMIT_SEC'),
    maxUploadBytes: parseStrictPositiveInt(env.MAX_UPLOAD_MB, 15, 'MAX_UPLOAD_MB') * 1024 * 1024,
    maxZipEntries: parseStrictPositiveInt(env.MAX_ZIP_ENTRIES, 50, 'MAX_ZIP_ENTRIES'),
    maxZipUncompressedBytes:
      parseStrictPositiveInt(env.MAX_ZIP_UNCOMPRESSED_MB, 30, 'MAX_ZIP_UNCOMPRESSED_MB') * 1024 * 1024,
  };
}
