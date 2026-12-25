import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { loadConfig } from './config.js';
import { AppError, errorHandler } from './lib/errors.js';
import { createJobQueue } from './lib/jobQueue.js';
import { createBrevoMailer } from './lib/mailer.js';
import { createStore } from './lib/store.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createAuthRouter } from './routes/auth.js';
import { createBenchmarksRouter } from './routes/benchmarks.js';
import { createDatasetsRouter } from './routes/datasets.js';
import { createJobsRouter } from './routes/jobs.js';
import { createSchedulesRouter } from './routes/schedules.js';

export function createApp(configOverrides = {}) {
  const { mailer: customMailer, verifyGoogleToken, ...envOverrides } = configOverrides;
  const config = loadConfig(envOverrides);
  const store = createStore(config);
  const mailer = customMailer || createBrevoMailer(config);
  const jobQueue = createJobQueue({ store, config });
  const app = express();

  app.set('trust proxy', 1);

  // Request ID & timing logs
  app.use(requestIdMiddleware(config.isTest));

  // CORS with credentials + safe headers (never reflect wildcard '*' with credentials)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id, Idempotency-Key');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Request-Id, X-Dataset-Status, X-Cleansing-Fixes, X-Remaining-Errors, X-Schedule-Valid, Content-Disposition',
      );
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'ai-scheduling-backend',
      dbAdapter: config.dbAdapter,
      queue: jobQueue.getQueueStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter({ store, config, mailer, verifyGoogleToken }));
  app.use('/api/datasets', createDatasetsRouter({ store, config }));
  app.use('/api/jobs', createJobsRouter({ store, config, jobQueue }));
  app.use('/api/schedules', createSchedulesRouter({ store, config }));
  app.use('/api/benchmarks', createBenchmarksRouter({ store, config }));

  // Serve built Vue SPA when available (full-stack Docker / Render single-service deploy)
  const staticDir = config.staticDir;
  if (staticDir && !config.isTest) {
    const indexHtmlPath = path.join(staticDir, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(
        express.static(staticDir, {
          index: 'index.html',
          setHeaders(res, filePath) {
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        }),
      );
      app.use((req, res, next) => {
        if ((req.method === 'GET' || req.method === 'HEAD') && req.path !== '/api' && !req.path.startsWith('/api/')) {
          return res.sendFile(indexHtmlPath);
        }
        return next();
      });
    }
  }

  // 404 fallback
  app.use((req, _res, next) => {
    next(new AppError(404, 'ROUTE_NOT_FOUND', `Route not found: ${req.method} ${req.originalUrl}`));
  });

  // Central error envelope
  app.use(errorHandler);

  app.locals.config = config;
  app.locals.store = store;
  app.locals.jobQueue = jobQueue;
  return app;
}
