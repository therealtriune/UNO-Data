import { loadConfig } from './config.js';
import { createDatabase } from './db/index.js';
import { runMigrations } from './db/schema.js';
import { Repository } from './db/repository.js';
import { SyncEngine } from './services/sync-engine.js';
import { SyncScheduler } from './services/scheduler.js';

/**
 * Standalone Sync Worker entrypoint for Railway multi-service deployments.
 * Set ENABLE_EMBEDDED_WORKER=false on the web service and run `npm run worker`
 * in a dedicated worker service connected to the same DATABASE_URL.
 */
async function main() {
  const config = loadConfig();
  const db = await createDatabase({
    databaseUrl: config.databaseUrl,
    pgliteDir: config.pgliteDir,
  });

  await runMigrations(db);
  const repo = new Repository(db, config.encryptionKey);
  await repo.recoverStaleSyncingConnections();
  const syncEngine = new SyncEngine(repo, config);
  const scheduler = new SyncScheduler(repo, syncEngine, config);

  await scheduler.start();
  console.log(`[uno-worker] Sync worker online (db=${db.driver}, activeSchedules=${scheduler.activeCount()})`);

  // Periodically reload schedules from DB in case the web service updated them
  const reloadInterval = setInterval(() => {
    void scheduler.reload().catch((err) => console.error('[uno-worker] Failed to reload schedules:', err));
  }, 60_000);

  const shutdown = async () => {
    console.log('[uno-worker] Shutting down...');
    clearInterval(reloadInterval);
    scheduler.stopAll();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[uno-worker] Fatal startup error:', err);
  process.exit(1);
});
