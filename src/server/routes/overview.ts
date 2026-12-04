import { Router } from 'express';
import type { AppConfig } from '../config.js';
import { getOAuthSetupStatus } from '../config.js';
import type { Repository } from '../db/repository.js';
import { QueryService } from '../services/query-service.js';
import type { SyncScheduler } from '../services/scheduler.js';

export function createOverviewRouter(
  repo: Repository,
  config: AppConfig,
  scheduler: SyncScheduler
): Router {
  const router = Router();
  const queryService = new QueryService(repo);

  router.get('/overview', async (req, res) => {
    try {
      const datePreset = typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_30d';
      const data = await queryService.getOverview(datePreset);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/system/status', (_req, res) => {
    res.json({
      appUrl: config.appUrl,
      databaseDriver: repo.db.driver,
      encryptionKeyConfigured: Boolean(config.encryptionKey),
      adminPasswordConfigured: Boolean(config.adminPassword),
      embeddedWorkerEnabled: config.enableEmbeddedWorker,
      activeCronJobs: scheduler.activeCount(),
      oauthProviders: getOAuthSetupStatus(config),
    });
  });

  return router;
}
