import { loadConfig } from './config.js';
import { createDatabase } from './db/index.js';
import { runMigrations } from './db/schema.js';
import { refreshAutoReportingViews, shouldAutoRefreshReportingViews } from './db/reporting-views.js';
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

  // Only scan metrics_daily periodically when legacy cross-tenant SQL views are explicitly enabled.
  let viewRefreshTimer: ReturnType<typeof setInterval> | null = null;
  if (shouldAutoRefreshReportingViews()) {
    viewRefreshTimer = setInterval(
      () => void refreshAutoReportingViews(db, { requireCrossTenantEnabled: true }),
      10 * 60 * 1000
    );
    viewRefreshTimer.unref();
  }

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

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('[uno-data] Shutting down...');
    scheduler.stopAll();
    if (viewRefreshTimer) clearInterval(viewRefreshTimer);
    await new Promise<void>((resolve) => {
      const forceTimer = setTimeout(() => {
        server.closeAllConnections?.();
        resolve();
      }, 10_000);
      forceTimer.unref();
      server.closeIdleConnections?.();
      server.close(() => {
        clearTimeout(forceTimer);
        resolve();
      });
    });
    await db.close().catch((err) => {
      console.error('[uno-data] Error closing DB:', err instanceof Error ? err.message : String(err));
    });
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[uno-data] Fatal startup error:', err);
  process.exit(1);
});
