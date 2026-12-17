import { createApp } from './app.js';
import { defaultDbPath, initEnv, serverPort } from './config.js';

initEnv();

const { app, store, ai, close } = createApp({
  dbPath: defaultDbPath(),
  seed: true,
  seedWorkspace: true,
});

const port = serverPort();
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`[vulnsight] API server ready at http://localhost:${port}`);
  console.log(`[vulnsight] SQLite database: ${defaultDbPath()}`);
  const status = ai.status();
  console.log(
    status.configured
      ? `[vulnsight] DeepSeek Harness configured (profile=${status.profile}, model=${status.provider}/${status.model})`
      : `[vulnsight] DeepSeek Harness not configured; missing: ${status.missing.join(', ')}`,
  );
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[vulnsight] received ${signal}, shutting down...`);
  server.close();
  await close().catch(() => undefined);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
