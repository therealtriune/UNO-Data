import { formatIsoDate } from '../../shared/fields.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { getConnectorAdapter } from '../connectors/registry.js';
import { syncToGoogleSheets, testGoogleSheetsDestination } from '../destinations/google-sheets.js';
import { syncToPostgres, testPostgresDestination } from '../destinations/postgres.js';
import { syncToBigQuery, testBigQueryDestination } from '../destinations/bigquery.js';
import { QueryService } from './query-service.js';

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

export class SyncEngine {
  private readonly queryService: QueryService;

  constructor(
    private readonly repo: Repository,
    private readonly config: AppConfig
  ) {
    this.queryService = new QueryService(repo);
  }

  private async notifySyncFailure(payload: {
    targetType: 'source' | 'destination';
    targetName: string;
    connectorOrDest: string;
    trigger: string;
    error: string;
  }): Promise<void> {
    const webhookUrl = this.config.syncAlertWebhookUrl;
    if (!webhookUrl) return;
    const text = `[UNO Data] ${payload.targetType.toUpperCase()} sync failed (${payload.trigger}): ${payload.targetName} [${payload.connectorOrDest}] — ${payload.error}`;
    try {
      await fetch(webhookUrl, {
        method: 'POST',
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
    } = {}
  ): Promise<{ runId: string; rowsProcessed: number; dateFrom: string; dateTo: string }> {
    const conn = await this.repo.getConnectionWithSecrets(connectionId);
    if (!conn) throw new Error(`Connection not found: ${connectionId}`);

    const days = options.lookbackDays ?? conn.lookbackDays ?? 30;
    const now = new Date();
    const toDate = options.dateTo || formatIsoDate(now);
    const fromDt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - Math.max(days - 1, 0)));
    const fromDate = options.dateFrom || formatIsoDate(fromDt);

    const runId = await this.repo.startSyncRun({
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
      const result = await adapter.fetchMetrics({
        connection: conn,
        config: this.config,
        dateFrom: fromDate,
        dateTo: toDate,
      });

      if (result.updatedCredentials) {
        await this.repo.updateConnectionCredentials(conn.id, result.updatedCredentials);
      }

      const rowsProcessed = await this.repo.upsertMetrics(result.rows);
      if (result.breakdowns && result.breakdowns.length > 0) {
        await this.repo.upsertBreakdowns(result.breakdowns);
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

  async syncAllConnections(trigger: 'manual' | 'schedule' = 'manual', lookbackDays?: number): Promise<{
    synced: number;
    failed: number;
    totalRows: number;
  }> {
    const connections = await this.repo.listConnections();
    let synced = 0;
    let failed = 0;
    let totalRows = 0;

    // Bounded concurrency = 4 to speed up multi-account agency refreshes while respecting rate limits
    const queue = [...connections];
    const concurrency = Math.min(4, Math.max(1, queue.length));
    const workers = Array.from({ length: concurrency }, async () => {
      while (queue.length > 0) {
        const conn = queue.shift();
        if (!conn) break;
        try {
          const res = await this.syncConnection(conn.id, { trigger, lookbackDays });
          synced += 1;
          totalRows += res.rowsProcessed;
        } catch {
          failed += 1;
        }
      }
    });

    await Promise.all(workers);
    return { synced, failed, totalRows };
  }

  async testDestination(destinationId: string): Promise<{ ok: boolean; message: string }> {
    const dest = await this.repo.getDestinationWithSecrets(destinationId);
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
    trigger: 'manual' | 'schedule' = 'manual'
  ): Promise<{ runId: string; rowsProcessed: number }> {
    const dest = await this.repo.getDestinationWithSecrets(destinationId);
    if (!dest) throw new Error(`Destination not found: ${destinationId}`);

    const queried = await this.queryService.queryMetrics({
      sources: dest.sourceFilter,
      datePreset: dest.datePreset,
      fields: WAREHOUSE_EXPORT_FIELDS,
      limit: 100000,
    });

    const runId = await this.repo.startSyncRun({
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
      if (dest.type === 'google_sheets') {
        rowsProcessed = await syncToGoogleSheets(dest, queried.rows, queried.fields, this.config);
      } else if (dest.type === 'postgres') {
        rowsProcessed = await syncToPostgres(dest, queried.rows);
      } else if (dest.type === 'bigquery') {
        rowsProcessed = await syncToBigQuery(dest, queried.rows);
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
