import { createApp } from './app.js';

const app = createApp();
const { port, dbAdapter, nodeEnv } = app.locals.config;

const recovered = await app.locals.jobQueue.recoverStaleJobs();
if (recovered > 0) {
  console.log(`Recovered ${recovered} stale queued/running job(s) from previous run.`);
}

const server = app.listen(port, () => {
  console.log(`AI Scheduling backend listening on http://localhost:${port} (env=${nodeEnv}, db=${dbAdapter})`);
});

process.on('SIGTERM', () => {
  app.locals.jobQueue.shutdown();
  server.close(async () => {
    await app.locals.store.close();
    process.exit(0);
  });
});
