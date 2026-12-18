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
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const isClientPortal = req.auth?.role === 'client' && !req.auth?.isSuperAdmin;
      const datePreset = typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_30d';
      const dateFrom = typeof req.query.date_from === 'string' && req.query.date_from.trim() ? req.query.date_from.trim() : undefined;
      const dateTo = typeof req.query.date_to === 'string' && req.query.date_to.trim() ? req.query.date_to.trim() : undefined;
      const sourceParam = typeof req.query.source === 'string' ? req.query.source : '';
      const accountParam = typeof req.query.account === 'string' ? req.query.account : '';
      const clientParam = typeof req.query.client === 'string' ? req.query.client : '';
      const sources = sourceParam ? sourceParam.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const accounts = accountParam ? accountParam.split(',').map((a) => a.trim()).filter(Boolean) : undefined;
      const requestedClients = clientParam ? clientParam.split(',').map((c) => c.trim()).filter(Boolean) : undefined;
      const clients = isClientPortal
        ? [req.auth?.clientScope?.trim() || '__no_client_assigned__']
        : requestedClients;
      const reportingCurrency =
        typeof req.query.reporting_currency === 'string' && req.query.reporting_currency.trim()
          ? req.query.reporting_currency.trim()
          : undefined;
      const data = await queryService.getOverview(datePreset, {
        workspaceId,
        sources,
        accounts,
        clients,
        dateFrom,
        dateTo,
        reportingCurrency,
      });
      if (isClientPortal && data.availableFilters) {
        const scope = req.auth?.clientScope?.trim() || '';
        data.availableFilters.clients = scope ? [scope] : [];
        data.availableFilters.accounts = data.availableFilters.accounts.filter(
          (a) => (a.clientName || '').toLowerCase() === scope.toLowerCase()
        );
      }
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/system/status', async (req, res) => {
    const workspaceId = req.auth?.workspaceId || 'ws_default';
    const connections = await repo.listConnections(workspaceId).catch(() => []);
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const expiringTokens = connections
      .filter((c) => c.tokenExpiresAt && c.tokenExpiresAt - now <= sevenDaysMs)
      .map((c) => ({
        connectionId: c.id,
        name: c.name,
        connectorId: c.connectorId,
        expiresAt: new Date(c.tokenExpiresAt!).toISOString(),
        expired: c.tokenExpiresAt! <= now,
      }));

    res.json({
      appUrl: config.appUrl,
      databaseDriver: repo.db.driver,
      encryptionKeyConfigured: Boolean(config.encryptionKey),
      adminPasswordConfigured: Boolean(config.adminPassword),
      embeddedWorkerEnabled: config.enableEmbeddedWorker,
      syncAlertConfigured: Boolean(config.syncAlertWebhookUrl),
      activeCronJobs: scheduler.activeCount(),
      expiringTokens,
      oauthProviders: getOAuthSetupStatus(config),
    });
  });

  return router;
}
