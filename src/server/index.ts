import { loadConfig } from './config.js';
import { createDatabase } from './db/index.js';
import { runMigrations } from './db/schema.js';
import { refreshAutoReportingViews } from './db/reporting-views.js';
import { Repository } from './db/repository.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const db = await createDatabase({
    databaseUrl: config.databaseUrl,
    pgliteDir: config.pgliteDir,
  });

  await runMigrations(db);
  const repo = new Repository(db, config.encryptionKey);
  const recovered = await repo.recoverStaleSyncingConnections();
  if (recovered > 0) {
    console.log(`[uno-data] Recovered ${recovered} stale syncing connection(s) from prior shutdown.`);
  }
  const defaultKey = await repo.ensureDefaultApiKey();

  const { app, scheduler } = createApp(repo, config);

  if (config.enableEmbeddedWorker) {
    await scheduler.start();
  }

  // Keep the pickable Looker Studio views (uno_<client>__<platform>) in sync with new clients/platforms.
  const viewRefreshTimer = setInterval(() => void refreshAutoReportingViews(db), 10 * 60 * 1000);
  viewRefreshTimer.unref();

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`[uno-data] Server running on http://0.0.0.0:${config.port} (db=${db.driver})`);
    console.log(`[uno-data] Public URL: ${config.appUrl}`);
    if (defaultKey.created && defaultKey.rawKey) {
      const prefix = defaultKey.rawKey.slice(0, 12);
      console.log(`[uno-data] Created initial Windsor API key (prefix: ${prefix}...). View or rotate it in Settings -> API Keys.`);
    }
    if (!config.encryptionKey) {
      console.warn('[uno-data] Warning: ENCRYPTION_KEY is not set; using local dev key in ./data/.dev-encryption-key');
    }
  });

  const shutdown = async () => {
    console.log('[uno-data] Shutting down...');
    scheduler.stopAll();
    server.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[uno-data] Fatal startup error:', err);
  process.exit(1);
});
