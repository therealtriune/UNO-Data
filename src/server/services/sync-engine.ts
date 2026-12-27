import { formatIsoDate } from '../../shared/fields.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { getConnectorAdapter } from '../connectors/registry.js';
import { syncToGoogleSheets, testGoogleSheetsDestination } from '../destinations/google-sheets.js';
import { syncToPostgres, testPostgresDestination } from '../destinations/postgres.js';
import { syncToBigQuery, testBigQueryDestination } from '../destinations/bigquery.js';
import { QueryService } from './query-service.js';
import { AnomalyAndMmmService } from './anomaly-service.js';
import { safeFetch } from './ssrf-guard.js';

const WAREHOUSE_EXPORT_FIELDS = [
  'date',
  'source',
  'channel',
  'client_name',
  'account_id',
  'account_name',
  'campaign_group',
  'campaign_id',
  'campaign',
  'objective',
  'buying_type',
  'adgroup_id',
  'adgroup_name',
  'ad_id',
  'ad_name',
  'currency',
  'spend',
  'impressions',
  'reach',
  'frequency',
  'clicks',
  'unique_clicks',
  'link_clicks',
  'outbound_clicks',
  'landing_page_views',
  'engagements',
  'reactions',
  'comments',
  'shares',
  'saves',
  'follows',
  'company_page_clicks',
  'other_engagements',
  'video_views',
  'video_thruplays',
  'video_p25',
  'video_p50',
  'video_p75',
  'video_p100',
  'conversions',
  'post_click_conversions',
  'post_view_conversions',
  'revenue',
  'leads',
  'lead_form_opens',
  'add_to_cart',
  'initiate_checkout',
  'complete_registration',
  'messaging_conversations',
  'sends',
  'opens',
  'dci_score',
  'a11y_score',
  'qa_score',
  'seo_score',
  'issue_count',
  'sessions',
  'users',
  'pageviews',
  'ctr',
  'link_ctr',
  'cpc',
  'cost_per_link_click',
  'cpm',
  'cpa',
  'cpl',
  'roas',
  'engagement_rate',
];

const DEFAULT_SYNC_TIMEOUT_MS = 180_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s. Click Sync to retry.`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export class SyncEngine {
  private readonly queryService: QueryService;
  private readonly activeSyncs = new Map<
    string,
    Promise<{ runId: string; rowsProcessed: number; dateFrom: string; dateTo: string }>
  >();
  private readonly queuedConnectionIds = new Set<string>();

  constructor(
    private readonly repo: Repository,
    private readonly config: AppConfig
  ) {
    this.queryService = new QueryService(repo);
  }

  getActiveConnectionIds(): string[] {
    return Array.from(new Set([...this.activeSyncs.keys(), ...this.queuedConnectionIds]));
  }

  async recoverStaleSyncs(staleMinutes = 5): Promise<number> {
    return this.repo.recoverStaleSyncingConnections({
      staleMinutes,
      excludeIds: this.getActiveConnectionIds(),
    });
  }

  private readonly tokenAlertSentAt = new Map<string, number>();

  async checkExpiringTokens(daysThreshold = 7, workspaceId?: string): Promise<
    Array<{ id: string; workspaceId: string; name: string; connectorId: string; clientName: string | null; tokenExpiresAt: number; daysRemaining: number }>
  > {
    const connections = workspaceId
      ? (await this.repo.listConnections(workspaceId)).map((c) => ({ ...c, workspaceId }))
      : await this.repo.listAllConnections();
    const now = Date.now();
    const cutoff = now + daysThreshold * 86_400_000;
    const expiring = connections
      .filter((c) => typeof c.tokenExpiresAt === 'number' && c.tokenExpiresAt > 0 && c.tokenExpiresAt <= cutoff)
      .map((c) => ({
        id: c.id,
        workspaceId: c.workspaceId,
        name: c.name,
        connectorId: c.connectorId,
        clientName: c.clientName ?? null,
        tokenExpiresAt: c.tokenExpiresAt as number,
        daysRemaining: Math.ceil(((c.tokenExpiresAt as number) - now) / 86_400_000),
      }));

    if (expiring.length === 0) return expiring;

    const toNotify = expiring.filter((c) => {
      const lastSent = this.tokenAlertSentAt.get(c.id) || 0;
      return now - lastSent >= 24 * 60 * 60 * 1000;
    });

    const webhookCache = new Map<string, string | null>();
    for (const item of toNotify) {
      let webhookUrl = webhookCache.get(item.workspaceId);
      if (webhookUrl === undefined) {
        webhookUrl = await this.repo.resolveAlertWebhookUrl(item.workspaceId, this.config.syncAlertWebhookUrl);
        webhookCache.set(item.workspaceId, webhookUrl);
      }
      if (!webhookUrl) continue;

      const statusLabel =
        item.daysRemaining <= 0
          ? `EXPIRED (${Math.abs(item.daysRemaining)}d ago)`
          : `expires in ${item.daysRemaining} day(s)`;
      const text = `[UNO Data] OAuth token warning: ${item.name} [${item.connectorId}]${
        item.clientName ? ` (${item.clientName})` : ''
      } ${statusLabel}. Reconnect in Connections to avoid sync interruption.`;
      try {
        await safeFetch(webhookUrl, {
          method: 'POST',
          requireHttps: true,
          timeoutMs: 10_000,
          maxRedirects: 2,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            content: text,
            service: 'uno-data',
            eventType: 'token_expiring',
            workspaceId: item.workspaceId,
            connectionId: item.id,
            targetName: item.name,
            connectorOrDest: item.connectorId,
            daysRemaining: item.daysRemaining,
            appUrl: this.config.appUrl,
            timestamp: new Date().toISOString(),
          }),
        });
        this.tokenAlertSentAt.set(item.id, now);
      } catch (err) {
        console.warn('[sync-engine] Failed to send token-expiry alert:', err instanceof Error ? err.message : String(err));
      }
    }

    return expiring;
  }

  private anomalyService?: AnomalyAndMmmService;

  async sendDailyAnomalyDigest(workspaceId?: string): Promise<{ sent: boolean; anomalyCount: number; reason?: string }> {
    if (!this.anomalyService) {
      this.anomalyService = new AnomalyAndMmmService(this.repo);
    }
    const res = await this.anomalyService.sendAnomalyDigest(this.config, { workspaceId, force: false });
    return { sent: res.sent, anomalyCount: res.anomalyCount, reason: res.reason };
  }

  private async notifySyncFailure(payload: {
    workspaceId: string;
    targetType: 'source' | 'destination';
    targetName: string;
    connectorOrDest: string;
    trigger: string;
    error: string;
  }): Promise<void> {
    const webhookUrl = await this.repo.resolveAlertWebhookUrl(payload.workspaceId, this.config.syncAlertWebhookUrl);
    if (!webhookUrl) return;
    const text = `[UNO Data] ${payload.targetType.toUpperCase()} sync failed (${payload.trigger}): ${payload.targetName} [${payload.connectorOrDest}] — ${payload.error}`;
    try {
      await safeFetch(webhookUrl, {
        method: 'POST',
        requireHttps: true,
        timeoutMs: 10_000,
        maxRedirects: 2,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          content: text,
          service: 'uno-data',
          ...payload,
          appUrl: this.config.appUrl,
          timestamp: new Date().toISOString(),
        }),
      });
    } catch (err) {
      console.warn('[sync-engine] Failed to send alert webhook:', err instanceof Error ? err.message : String(err));
    }
  }

  async syncConnection(
    connectionId: string,
    options: {
      trigger?: 'manual' | 'schedule' | 'oauth_initial';
      lookbackDays?: number;
      dateFrom?: string;
      dateTo?: string;
      timeoutMs?: number;
    } = {}
  ): Promise<{ runId: string; rowsProcessed: number; dateFrom: string; dateTo: string }> {
    const existing = this.activeSyncs.get(connectionId);
    if (existing) {
      return existing;
    }

    const task = this.executeConnectionSync(connectionId, options);
    this.activeSyncs.set(connectionId, task);
    try {
      return await task;
    } finally {
      if (this.activeSyncs.get(connectionId) === task) {
        this.activeSyncs.delete(connectionId);
      }
    }
  }

  private async executeConnectionSync(
    connectionId: string,
    options: {
      trigger?: 'manual' | 'schedule' | 'oauth_initial';
      lookbackDays?: number;
      dateFrom?: string;
      dateTo?: string;
      timeoutMs?: number;
    }
  ): Promise<{ runId: string; rowsProcessed: number; dateFrom: string; dateTo: string }> {
    const conn = await this.repo.getConnectionWithSecrets(connectionId);
    if (!conn) throw new Error(`Connection not found: ${connectionId}`);

    const days = options.lookbackDays ?? conn.lookbackDays ?? 30;
    const now = new Date();
    const toDate = options.dateTo || formatIsoDate(now);
    const fromDt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - Math.max(days - 1, 0)));
    const fromDate = options.dateFrom || formatIsoDate(fromDt);

    const runId = await this.repo.startSyncRun({
      workspaceId: conn.workspaceId,
      runType: 'source',
      targetId: conn.id,
      targetName: conn.name,
      connectorOrDest: conn.connectorId,
      trigger: options.trigger || 'manual',
      dateFrom: fromDate,
      dateTo: toDate,
    });

    const startMs = Date.now();
    await this.repo.updateConnectionStatus(conn.id, 'syncing', { lastError: null });

    try {
      const adapter = getConnectorAdapter(conn.connectorId);
      const timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
      const result = await withTimeout(
        adapter.fetchMetrics({
          connection: conn,
          config: this.config,
          dateFrom: fromDate,
          dateTo: toDate,
        }),
        timeoutMs,
        `Sync for ${conn.name}`
      );

      if (result.updatedCredentials) {
        await this.repo.updateConnectionCredentials(conn.id, result.updatedCredentials);
      }

      const syncMarker = result.replacesDateRange ? await this.repo.databaseNow() : null;
      const rowsProcessed = await this.repo.upsertMetrics(result.rows);
      // An empty reply is not proof that the history is gone, so it never clears anything
      if (syncMarker && rowsProcessed > 0) {
        await this.repo.deleteStaleMetrics(conn.id, fromDate, toDate, syncMarker);
      }
      if (result.breakdowns && result.breakdowns.length > 0) {
        await this.repo.upsertBreakdowns(result.breakdowns);
      }
      if (result.periodRollups && result.periodRollups.length > 0) {
        await this.repo.upsertPeriodRollups(result.periodRollups);
      }
      if (result.orders && result.orders.length > 0) {
        await this.repo.upsertCommerceOrders(result.orders);
      }
      const durationMs = Date.now() - startMs;

      await this.repo.updateConnectionStatus(conn.id, 'connected', {
        lastSyncedAt: new Date(),
        lastError: null,
      });
      await this.repo.finishSyncRun(runId, {
        status: 'success',
        rowsProcessed,
        durationMs,
      });

      return { runId, rowsProcessed, dateFrom: fromDate, dateTo: toDate };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const durationMs = Date.now() - startMs;
      await this.repo.updateConnectionStatus(conn.id, 'error', { lastError: message });
      await this.repo.finishSyncRun(runId, {
        status: 'error',
        rowsProcessed: 0,
        durationMs,
        errorMessage: message,
      });
      if (options.trigger === 'schedule') {
        void this.notifySyncFailure({
          workspaceId: conn.workspaceId,
          targetType: 'source',
          targetName: conn.name,
          connectorOrDest: conn.connectorId,
          trigger: options.trigger,
          error: message,
        });
      }
      throw err;
    }
  }

  async enqueueConnectionsSync(
    connectionIds: string[],
    options: {
      trigger?: 'manual' | 'schedule';
      lookbackDays?: number;
      concurrency?: number;
    } = {}
  ): Promise<number> {
    const uniqueIds = Array.from(new Set(connectionIds.filter(Boolean)));
    if (uniqueIds.length === 0) return 0;

    for (const id of uniqueIds) {
      this.queuedConnectionIds.add(id);
    }
    await Promise.all(
      uniqueIds.map((id) =>
        this.repo.updateConnectionStatus(id, 'syncing', { lastError: null }).catch(() => {})
      )
    );

    void this.runConnectionBatch(uniqueIds, options).catch(() => {});
    return uniqueIds.length;
  }

  private async runConnectionBatch(
    connectionIds: string[],
    options: {
      trigger?: 'manual' | 'schedule';
      lookbackDays?: number;
      concurrency?: number;
    } = {}
  ): Promise<{ synced: number; failed: number; totalRows: number }> {
    const uniqueIds = Array.from(new Set(connectionIds.filter(Boolean)));
    for (const id of uniqueIds) {
      this.queuedConnectionIds.add(id);
    }

    let synced = 0;
    let failed = 0;
    let totalRows = 0;

    try {
      // Bounded concurrency (default 4) to speed up multi-account agency refreshes while respecting rate limits
      const queue = [...uniqueIds];
      const maxConcurrency = Math.max(1, options.concurrency ?? 4);
      const concurrency = Math.min(maxConcurrency, Math.max(1, queue.length));
      const workers = Array.from({ length: concurrency }, async () => {
        while (queue.length > 0) {
          const connId = queue.shift();
          if (!connId) break;
          try {
            const res = await this.syncConnection(connId, {
              trigger: options.trigger || 'manual',
              lookbackDays: options.lookbackDays,
            });
            synced += 1;
            totalRows += res.rowsProcessed;
          } catch {
            failed += 1;
          } finally {
            this.queuedConnectionIds.delete(connId);
          }
        }
      });

      await Promise.all(workers);
    } finally {
      for (const id of uniqueIds) {
        this.queuedConnectionIds.delete(id);
      }
    }

    return { synced, failed, totalRows };
  }

  async syncAllConnections(
    trigger: 'manual' | 'schedule' = 'manual',
    lookbackDays?: number,
    workspaceId?: string
  ): Promise<{
    synced: number;
    failed: number;
    totalRows: number;
  }> {
    const connections = workspaceId
      ? await this.repo.listConnections(workspaceId)
      : await this.repo.listAllConnections();
    return this.runConnectionBatch(
      connections.map((c) => c.id),
      { trigger, lookbackDays, concurrency: 4 }
    );
  }

  async testDestination(destinationId: string, workspaceId?: string): Promise<{ ok: boolean; message: string }> {
    const dest = await this.repo.getDestinationWithSecrets(destinationId, workspaceId);
    if (!dest) throw new Error(`Destination not found: ${destinationId}`);

    switch (dest.type) {
      case 'google_sheets':
        return testGoogleSheetsDestination(dest, this.config);
      case 'postgres':
        return testPostgresDestination(dest);
      case 'bigquery':
        return testBigQueryDestination(dest);
      case 'looker_studio':
        return {
          ok: true,
          message: `Looker Studio pulls live from ${this.config.appUrl}/api/v1/all using your API key.`,
        };
    }
  }

  async syncDestination(
    destinationId: string,
    trigger: 'manual' | 'schedule' = 'manual',
    workspaceId?: string
  ): Promise<{ runId: string; rowsProcessed: number }> {
    const dest = await this.repo.getDestinationWithSecrets(destinationId, workspaceId);
    if (!dest) throw new Error(`Destination not found: ${destinationId}`);

    const queried = await this.queryService.queryMetrics({
      workspaceId: dest.workspaceId,
      sources: dest.sourceFilter,
      datePreset: dest.datePreset,
      fields: WAREHOUSE_EXPORT_FIELDS,
      limit: 100000,
    });

    const runId = await this.repo.startSyncRun({
      workspaceId: dest.workspaceId,
      runType: 'destination',
      targetId: dest.id,
      targetName: dest.name,
      connectorOrDest: dest.type,
      trigger,
      dateFrom: queried.dateFrom,
      dateTo: queried.dateTo,
    });

    const startMs = Date.now();
    try {
      let rowsProcessed = 0;
      const exportScope = {
        dateFrom: queried.dateFrom,
        dateTo: queried.dateTo,
        sources: dest.sourceFilter,
      };
      if (dest.type === 'google_sheets') {
        rowsProcessed = await syncToGoogleSheets(dest, queried.rows, queried.fields, this.config);
      } else if (dest.type === 'postgres') {
        rowsProcessed = await syncToPostgres(dest, queried.rows, exportScope);
      } else if (dest.type === 'bigquery') {
        rowsProcessed = await syncToBigQuery(dest, queried.rows, exportScope);
      } else if (dest.type === 'looker_studio') {
        rowsProcessed = queried.rows.length;
      }

      const durationMs = Date.now() - startMs;
      await this.repo.updateDestinationSyncState(dest.id, 'active', {
        lastSyncedAt: new Date(),
        lastError: null,
        lastRowCount: rowsProcessed,
      });
      await this.repo.finishSyncRun(runId, {
        status: 'success',
        rowsProcessed,
        durationMs,
      });

      return { runId, rowsProcessed };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const durationMs = Date.now() - startMs;
      await this.repo.updateDestinationSyncState(dest.id, 'error', { lastError: message });
      await this.repo.finishSyncRun(runId, {
        status: 'error',
        rowsProcessed: 0,
        durationMs,
        errorMessage: message,
      });
      if (trigger === 'schedule') {
        void this.notifySyncFailure({
          workspaceId: dest.workspaceId,
          targetType: 'destination',
          targetName: dest.name,
          connectorOrDest: dest.type,
          trigger,
          error: message,
        });
      }
      throw err;
    }
  }
}
