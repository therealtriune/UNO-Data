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
      const parseListParam = (raw: unknown, splitCommas: boolean): string[] | undefined => {
        const items: string[] = [];
        if (Array.isArray(raw)) {
          for (const entry of raw) {
            if (typeof entry === 'string') {
              const trimmed = entry.trim();
              if (trimmed && trimmed !== 'all') items.push(trimmed);
            }
          }
        } else if (typeof raw === 'string' && raw.trim()) {
          const rawParts = splitCommas ? raw.split(',') : [raw];
          for (const part of rawParts) {
            const trimmed = part.trim();
            if (trimmed && trimmed !== 'all') items.push(trimmed);
          }
        }
        return items.length > 0 ? Array.from(new Set(items)) : undefined;
      };
      const sources = parseListParam(req.query.source, true);
      const exactAccounts = req.query.accounts_exact === '1';
      const accounts = parseListParam(req.query.account, !exactAccounts && !Array.isArray(req.query.account));
      const requestedClients = parseListParam(req.query.client, !Array.isArray(req.query.client));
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

    const alertWebhookUrl = await repo.resolveAlertWebhookUrl(workspaceId, config.syncAlertWebhookUrl);

    res.json({
      appUrl: config.appUrl,
      databaseDriver: repo.db.driver,
      encryptionKeyConfigured: Boolean(config.encryptionKey),
      adminPasswordConfigured: Boolean(config.adminPassword),
      embeddedWorkerEnabled: config.enableEmbeddedWorker,
      syncAlertConfigured: Boolean(alertWebhookUrl),
      activeCronJobs: scheduler.activeCount(),
      expiringTokens,
      googleSheetsServiceAccountEmail: config.googleSheetsServiceAccountEmail || null,
      oauthProviders: getOAuthSetupStatus(config),
    });
  });

  return router;
}
