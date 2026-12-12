import type { Database } from './index.js';
import type {
  ApiKeySummary,
  ConnectionAuthMode,
  ConnectionStatus,
  ConnectionSummary,
  ConnectorId,
  DatePreset,
  DestinationSummary,
  DestinationType,
  NormalizedBreakdownRow,
  NormalizedMetricRow,
  ScheduleRecord,
  SyncMode,
  SyncRunRecord,
} from '../../shared/types.js';
import { createId, decryptJson, encryptJson, generateApiKey, hashApiKey } from '../crypto.js';

export interface StoredConnection extends ConnectionSummary {
  credentials: Record<string, unknown>;
}

export interface StoredDestination extends DestinationSummary {
  secretConfig: Record<string, unknown>;
}

function toIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export class Repository {
  constructor(
    public readonly db: Database,
    private readonly encryptionKey: string | null
  ) {}

  // ---------------------------------------------------------------------------
  // Connections
  // ---------------------------------------------------------------------------

  async listConnections(): Promise<ConnectionSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(`
      SELECT
        c.*,
        COALESCE(m.row_count, 0)::int AS row_count
      FROM connections c
      LEFT JOIN (
        SELECT connection_id, COUNT(*) AS row_count
        FROM metrics_daily
        GROUP BY connection_id
      ) m ON m.connection_id = c.id
      ORDER BY c.sort_order ASC, c.created_at DESC
    `);

    return res.rows.map((r) => this.mapConnectionSummary(r));
  }

  async getConnectionWithSecrets(id: string): Promise<StoredConnection | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT c.*, COALESCE((SELECT COUNT(*)::int FROM metrics_daily WHERE connection_id = c.id), 0) AS row_count
       FROM connections c WHERE c.id = $1`,
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    const summary = this.mapConnectionSummary(row);
    const credentials = decryptJson<Record<string, unknown>>(
      String(row.encrypted_credentials),
      this.encryptionKey
    );
    return { ...summary, credentials };
  }

  async createConnection(input: {
    connectorId: ConnectorId;
    name: string;
    authMode: ConnectionAuthMode;
    accountId?: string | null;
    accountName?: string | null;
    clientName?: string | null;
    includeBreakdowns?: boolean;
    currency?: string;
    lookbackDays?: number;
    credentials: Record<string, unknown>;
  }): Promise<StoredConnection> {
    const id = createId('conn');
    const encrypted = encryptJson(input.credentials, this.encryptionKey);
    const maxRes = await this.db.query<{ next_order: number }>(
      'SELECT COALESCE(MAX(sort_order), -1)::int + 1 AS next_order FROM connections'
    );
    const sortOrder = Number(maxRes.rows[0]?.next_order ?? 0);
    const cleanClient = input.clientName?.trim() || null;
    const includeBreakdowns =
      input.includeBreakdowns !== undefined
        ? Boolean(input.includeBreakdowns)
        : input.connectorId === 'google_search_console';
    await this.db.query(
      `INSERT INTO connections (
        id, connector_id, name, auth_mode, status, account_id, account_name, client_name,
        include_breakdowns, currency, lookback_days, encrypted_credentials, sort_order
      ) VALUES ($1,$2,$3,$4,'connected',$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        id,
        input.connectorId,
        input.name,
        input.authMode,
        input.accountId ?? null,
        input.accountName ?? null,
        cleanClient,
        includeBreakdowns,
        input.currency || 'USD',
        input.lookbackDays ?? 30,
        encrypted,
        sortOrder,
      ]
    );
    const created = await this.getConnectionWithSecrets(id);
    if (!created) throw new Error('Failed to load newly created connection');
    return created;
  }

  async reorderConnections(orderedIds: string[]): Promise<void> {
    for (let i = 0; i < orderedIds.length; i++) {
      await this.db.query('UPDATE connections SET sort_order = $2, updated_at = NOW() WHERE id = $1', [
        orderedIds[i],
        i,
      ]);
    }
  }

  async updateConnectionCredentials(
    id: string,
    credentials: Record<string, unknown>,
    meta?: { accountId?: string | null; accountName?: string | null; currency?: string }
  ): Promise<void> {
    const encrypted = encryptJson(credentials, this.encryptionKey);
    await this.db.query(
      `UPDATE connections
       SET encrypted_credentials = $2,
           account_id = COALESCE($3, account_id),
           account_name = COALESCE($4, account_name),
           currency = COALESCE($5, currency),
           updated_at = NOW()
       WHERE id = $1`,
      [id, encrypted, meta?.accountId ?? null, meta?.accountName ?? null, meta?.currency ?? null]
    );
  }

  async updateConnectionSettings(
    id: string,
    patch: {
      name?: string;
      accountId?: string | null;
      accountName?: string | null;
      clientName?: string | null;
      includeBreakdowns?: boolean;
      lookbackDays?: number;
      credentials?: Record<string, unknown>;
    }
  ): Promise<ConnectionSummary | null> {
    const existing = await this.getConnectionWithSecrets(id);
    if (!existing) return null;

    const mergedCreds = patch.credentials
      ? { ...existing.credentials, ...patch.credentials }
      : existing.credentials;
    const encrypted = encryptJson(mergedCreds, this.encryptionKey);

    const hasClientPatch = patch.clientName !== undefined;
    const nextClientName = hasClientPatch ? (patch.clientName?.trim() || null) : existing.clientName ?? null;
    const nextIncludeBreakdowns =
      patch.includeBreakdowns !== undefined
        ? Boolean(patch.includeBreakdowns)
        : Boolean(existing.includeBreakdowns);

    await this.db.query(
      `UPDATE connections
       SET name = COALESCE($2, name),
           account_id = COALESCE($3, account_id),
           account_name = COALESCE($4, account_name),
           client_name = $5,
           include_breakdowns = $6,
           lookback_days = COALESCE($7, lookback_days),
           encrypted_credentials = $8,
           updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        patch.name ?? null,
        patch.accountId !== undefined ? patch.accountId : null,
        patch.accountName !== undefined ? patch.accountName : null,
        nextClientName,
        nextIncludeBreakdowns,
        patch.lookbackDays ?? null,
        encrypted,
      ]
    );

    if (patch.accountName && patch.accountName.trim()) {
      await this.db.query(
        'UPDATE metrics_daily SET account_name = $2 WHERE connection_id = $1',
        [id, patch.accountName.trim()]
      );
      await this.db.query(
        'UPDATE metrics_breakdowns SET account_name = $2 WHERE connection_id = $1',
        [id, patch.accountName.trim()]
      );
    }

    const updated = await this.getConnectionWithSecrets(id);
    if (!updated) return null;
    const { credentials: _hidden, ...summary } = updated;
    return summary;
  }

  async updateConnectionStatus(
    id: string,
    status: ConnectionStatus,
    options?: { lastSyncedAt?: Date; lastError?: string | null }
  ): Promise<void> {
    await this.db.query(
      `UPDATE connections
       SET status = $2,
           last_synced_at = COALESCE($3, last_synced_at),
           last_error = $4,
           updated_at = NOW()
       WHERE id = $1`,
      [id, status, options?.lastSyncedAt ?? null, options?.lastError ?? null]
    );
  }

  async recoverStaleSyncingConnections(): Promise<number> {
    const connRes = await this.db.query(
      `UPDATE connections
       SET status = CASE WHEN last_error IS NOT NULL AND last_error <> '' THEN 'error' ELSE 'connected' END,
           updated_at = NOW()
       WHERE status = 'syncing'`
    );
    await this.db.query(
      `UPDATE sync_runs
       SET status = 'error',
           error_message = COALESCE(error_message, 'Interrupted by server restart'),
           finished_at = NOW()
       WHERE status = 'running'`
    );
    return connRes.rowCount;
  }

  async deleteConnection(id: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM connections WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  private extractTokenExpiry(encryptedCredentials: unknown): number | null {
    if (!encryptedCredentials || typeof encryptedCredentials !== 'string') return null;
    try {
      const creds = decryptJson<Record<string, unknown>>(encryptedCredentials, this.encryptionKey);
      // Only flag token expiry if there is no refreshToken/clientSecret auto-rotation available
      const hasAutoRefresh = Boolean(creds.refreshToken || (creds.clientId && creds.clientSecret));
      if (hasAutoRefresh) return null;
      const exp = Number(creds.expiresAt || 0);
      return Number.isFinite(exp) && exp > 0 ? exp : null;
    } catch {
      return null;
    }
  }

  private mapConnectionSummary(r: Record<string, unknown>): ConnectionSummary {
    return {
      id: String(r.id),
      connectorId: String(r.connector_id) as ConnectorId,
      name: String(r.name),
      authMode: String(r.auth_mode) as ConnectionAuthMode,
      status: String(r.status) as ConnectionStatus,
      accountId: r.account_id ? String(r.account_id) : null,
      accountName: r.account_name ? String(r.account_name) : null,
      clientName: r.client_name ? String(r.client_name) : null,
      includeBreakdowns: Boolean(r.include_breakdowns),
      tokenExpiresAt: this.extractTokenExpiry(r.encrypted_credentials),
      currency: String(r.currency || 'USD'),
      lookbackDays: Number(r.lookback_days || 30),
      lastSyncedAt: toIso(r.last_synced_at),
      lastError: r.last_error ? String(r.last_error) : null,
      rowCount: Number(r.row_count || 0),
      sortOrder: Number(r.sort_order || 0),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Metrics (Normalized Daily Fact Table)
  // ---------------------------------------------------------------------------

  async upsertMetrics(rows: NormalizedMetricRow[]): Promise<number> {
    if (rows.length === 0) return 0;

    // Deduplicate within batch by composite grain key so multi-row INSERT never collides with itself
    const deduped = new Map<string, NormalizedMetricRow>();
    for (const row of rows) {
      const key = [
        row.connectionId,
        row.source,
        row.accountId || '',
        row.date,
        row.campaignId || '',
        row.adgroupId || '',
        row.adId || '',
      ].join('|');
      deduped.set(key, row);
    }

    const batchList = Array.from(deduped.values());
    const chunkSize = 50;
    const colsPerRow = 55;
    let total = 0;

    for (let i = 0; i < batchList.length; i += chunkSize) {
      const chunk = batchList.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders: string[] = [];

      chunk.forEach((row, idx) => {
        const base = idx * colsPerRow;
        const nums: string[] = [];
        for (let c = 1; c <= colsPerRow; c++) nums.push(`$${base + c}`);
        placeholders.push(`(${nums.join(',')})`);
        values.push(
          row.connectionId,
          row.source,
          row.accountId || '',
          row.accountName || '',
          row.date,
          row.campaignGroup || '',
          row.campaignId || '',
          row.campaign || '',
          row.objective || '',
          row.buyingType || '',
          row.adgroupId || '',
          row.adgroupName || '',
          row.adId || '',
          row.adName || '',
          row.channel || '',
          row.currency || 'USD',
          Number(row.impressions || 0),
          Number(row.reach || 0),
          Number(row.frequency || 0),
          Number(row.clicks || 0),
          Number(row.uniqueClicks || 0),
          Number(row.linkClicks || 0),
          Number(row.outboundClicks || 0),
          Number(row.landingPageViews || 0),
          Number(row.spend || 0),
          Number(row.engagements || 0),
          Number(row.reactions || 0),
          Number(row.comments || 0),
          Number(row.shares || 0),
          Number(row.saves || 0),
          Number(row.follows || 0),
          Number(row.companyPageClicks || 0),
          Number(row.otherEngagements || 0),
          Number(row.videoViews || 0),
          Number(row.videoThruplays || 0),
          Number(row.videoP25 || 0),
          Number(row.videoP50 || 0),
          Number(row.videoP75 || 0),
          Number(row.videoP100 || 0),
          Number(row.conversions || 0),
          Number(row.postClickConversions || 0),
          Number(row.postViewConversions || 0),
          Number(row.revenue || 0),
          Number(row.sessions || 0),
          Number(row.users || 0),
          Number(row.pageviews || 0),
          Number(row.leads || 0),
          Number(row.leadFormOpens || 0),
          Number(row.addToCart || 0),
          Number(row.initiateCheckout || 0),
          Number(row.completeRegistration || 0),
          Number(row.messagingConversations || 0),
          Number(row.sends || 0),
          Number(row.opens || 0),
          row.raw ? JSON.stringify(row.raw) : null
        );
      });

      await this.db.query(
        `INSERT INTO metrics_daily (
          connection_id, source, account_id, account_name, date,
          campaign_group, campaign_id, campaign, objective, buying_type,
          adgroup_id, adgroup_name, ad_id, ad_name, channel, currency,
          impressions, reach, frequency, clicks, unique_clicks, link_clicks, outbound_clicks, landing_page_views,
          spend, engagements, reactions, comments, shares, saves, follows, company_page_clicks, other_engagements,
          video_views, video_thruplays, video_p25, video_p50, video_p75, video_p100,
          conversions, post_click_conversions, post_view_conversions, revenue,
          sessions, users, pageviews, leads, lead_form_opens,
          add_to_cart, initiate_checkout, complete_registration, messaging_conversations,
          sends, opens, raw_json
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT (connection_id, source, account_id, date, campaign_id, adgroup_id, ad_id)
        DO UPDATE SET
          account_name = EXCLUDED.account_name,
          campaign_group = EXCLUDED.campaign_group,
          campaign = EXCLUDED.campaign,
          objective = EXCLUDED.objective,
          buying_type = EXCLUDED.buying_type,
          adgroup_name = EXCLUDED.adgroup_name,
          ad_name = EXCLUDED.ad_name,
          channel = EXCLUDED.channel,
          currency = EXCLUDED.currency,
          impressions = EXCLUDED.impressions,
          reach = EXCLUDED.reach,
          frequency = EXCLUDED.frequency,
          clicks = EXCLUDED.clicks,
          unique_clicks = EXCLUDED.unique_clicks,
          link_clicks = EXCLUDED.link_clicks,
          outbound_clicks = EXCLUDED.outbound_clicks,
          landing_page_views = EXCLUDED.landing_page_views,
          spend = EXCLUDED.spend,
          engagements = EXCLUDED.engagements,
          reactions = EXCLUDED.reactions,
          comments = EXCLUDED.comments,
          shares = EXCLUDED.shares,
          saves = EXCLUDED.saves,
          follows = EXCLUDED.follows,
          company_page_clicks = EXCLUDED.company_page_clicks,
          other_engagements = EXCLUDED.other_engagements,
          video_views = EXCLUDED.video_views,
          video_thruplays = EXCLUDED.video_thruplays,
          video_p25 = EXCLUDED.video_p25,
          video_p50 = EXCLUDED.video_p50,
          video_p75 = EXCLUDED.video_p75,
          video_p100 = EXCLUDED.video_p100,
          conversions = EXCLUDED.conversions,
          post_click_conversions = EXCLUDED.post_click_conversions,
          post_view_conversions = EXCLUDED.post_view_conversions,
          revenue = EXCLUDED.revenue,
          sessions = EXCLUDED.sessions,
          users = EXCLUDED.users,
          pageviews = EXCLUDED.pageviews,
          leads = EXCLUDED.leads,
          lead_form_opens = EXCLUDED.lead_form_opens,
          add_to_cart = EXCLUDED.add_to_cart,
          initiate_checkout = EXCLUDED.initiate_checkout,
          complete_registration = EXCLUDED.complete_registration,
          messaging_conversations = EXCLUDED.messaging_conversations,
          sends = EXCLUDED.sends,
          opens = EXCLUDED.opens,
          raw_json = EXCLUDED.raw_json,
          synced_at = NOW()`,
        values
      );
      total += chunk.length;
    }

    return total;
  }

  async upsertBreakdowns(rows: NormalizedBreakdownRow[]): Promise<number> {
    if (rows.length === 0) return 0;

    const deduped = new Map<string, NormalizedBreakdownRow>();
    for (const row of rows) {
      const key = [
        row.connectionId,
        row.source,
        row.accountId || '',
        row.date,
        row.breakdownType,
        row.dimension1 || '',
        row.dimension2 || '',
        row.campaignId || '',
      ].join('|');
      deduped.set(key, row);
    }

    const batchList = Array.from(deduped.values());
    const chunkSize = 80;
    const colsPerRow = 22;
    let total = 0;

    for (let i = 0; i < batchList.length; i += chunkSize) {
      const chunk = batchList.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders: string[] = [];

      chunk.forEach((row, idx) => {
        const base = idx * colsPerRow;
        const p = Array.from({ length: colsPerRow }, (_, k) => `$${base + k + 1}`).join(',');
        placeholders.push(`(${p})`);
        values.push(
          row.connectionId,
          row.source,
          row.accountId || '',
          row.accountName || '',
          row.date,
          row.breakdownType,
          row.dimension1 || '',
          row.dimension2 || '',
          row.campaignId || '',
          row.campaign || '',
          row.currency || 'USD',
          Number(row.spend || 0),
          Number(row.impressions || 0),
          Number(row.reach || 0),
          Number(row.clicks || 0),
          Number(row.conversions || 0),
          Number(row.revenue || 0),
          Number(row.leads || 0),
          Number(row.sessions || 0),
          Number(row.users || 0),
          Number(row.pageviews || 0),
          Number(row.positionSum || 0)
        );
      });

      await this.db.query(
        `INSERT INTO metrics_breakdowns (
          connection_id, source, account_id, account_name, date,
          breakdown_type, dimension_1, dimension_2, campaign_id, campaign, currency,
          spend, impressions, reach, clicks, conversions, revenue, leads,
          sessions, users, pageviews, position_sum
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT (connection_id, source, account_id, date, breakdown_type, dimension_1, dimension_2, campaign_id)
        DO UPDATE SET
          account_name = EXCLUDED.account_name,
          campaign = EXCLUDED.campaign,
          currency = EXCLUDED.currency,
          spend = EXCLUDED.spend,
          impressions = EXCLUDED.impressions,
          reach = EXCLUDED.reach,
          clicks = EXCLUDED.clicks,
          conversions = EXCLUDED.conversions,
          revenue = EXCLUDED.revenue,
          leads = EXCLUDED.leads,
          sessions = EXCLUDED.sessions,
          users = EXCLUDED.users,
          pageviews = EXCLUDED.pageviews,
          position_sum = EXCLUDED.position_sum,
          synced_at = NOW()`,
        values
      );
      total += chunk.length;
    }

    return total;
  }

  // ---------------------------------------------------------------------------
  // Destinations
  // ---------------------------------------------------------------------------

  async listDestinations(): Promise<DestinationSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM destinations ORDER BY created_at DESC'
    );
    return res.rows.map((r) => this.mapDestinationSummary(r));
  }

  async getDestinationWithSecrets(id: string): Promise<StoredDestination | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM destinations WHERE id = $1',
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    const summary = this.mapDestinationSummary(row);
    const secretConfig = decryptJson<Record<string, unknown>>(
      String(row.encrypted_config),
      this.encryptionKey
    );
    return { ...summary, secretConfig };
  }

  async createDestination(input: {
    type: DestinationType;
    name: string;
    publicConfig: Record<string, unknown>;
    secretConfig: Record<string, unknown>;
    sourceFilter: ConnectorId[];
    datePreset: DatePreset;
    syncMode: SyncMode;
  }): Promise<DestinationSummary> {
    const id = createId('dest');
    const encrypted = encryptJson(input.secretConfig, this.encryptionKey);
    await this.db.query(
      `INSERT INTO destinations (
        id, type, name, status, encrypted_config, public_config,
        source_filter, date_preset, sync_mode
      ) VALUES ($1,$2,$3,'active',$4,$5::jsonb,$6::jsonb,$7,$8)`,
      [
        id,
        input.type,
        input.name,
        encrypted,
        JSON.stringify(input.publicConfig),
        JSON.stringify(input.sourceFilter),
        input.datePreset,
        input.syncMode,
      ]
    );
    const created = await this.getDestinationWithSecrets(id);
    if (!created) throw new Error('Failed to load created destination');
    const { secretConfig: _secret, ...summary } = created;
    return summary;
  }

  async updateDestinationSyncState(
    id: string,
    status: 'active' | 'error' | 'paused',
    options?: { lastSyncedAt?: Date; lastError?: string | null; lastRowCount?: number }
  ): Promise<void> {
    await this.db.query(
      `UPDATE destinations
       SET status = $2,
           last_synced_at = COALESCE($3, last_synced_at),
           last_error = $4,
           last_row_count = COALESCE($5, last_row_count),
           updated_at = NOW()
       WHERE id = $1`,
      [id, status, options?.lastSyncedAt ?? null, options?.lastError ?? null, options?.lastRowCount ?? null]
    );
  }

  async deleteDestination(id: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM destinations WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  private mapDestinationSummary(r: Record<string, unknown>): DestinationSummary {
    return {
      id: String(r.id),
      type: String(r.type) as DestinationType,
      name: String(r.name),
      status: String(r.status) as 'active' | 'error' | 'paused',
      config: (typeof r.public_config === 'object' && r.public_config !== null
        ? r.public_config
        : {}) as Record<string, unknown>,
      sourceFilter: Array.isArray(r.source_filter) ? (r.source_filter as ConnectorId[]) : [],
      datePreset: (r.date_preset ? String(r.date_preset) : 'last_30d') as DatePreset,
      syncMode: (r.sync_mode ? String(r.sync_mode) : 'replace') as SyncMode,
      lastSyncedAt: toIso(r.last_synced_at),
      lastError: r.last_error ? String(r.last_error) : null,
      lastRowCount: Number(r.last_row_count || 0),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Schedules
  // ---------------------------------------------------------------------------

  async listSchedules(): Promise<ScheduleRecord[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM schedules ORDER BY created_at DESC'
    );
    return res.rows.map((r) => this.mapSchedule(r));
  }

  async createSchedule(input: {
    name: string;
    targetType: 'connection' | 'destination' | 'all_sources';
    targetId?: string | null;
    cronExpression: string;
    lookbackDays?: number;
    enabled?: boolean;
  }): Promise<ScheduleRecord> {
    const id = createId('sched');
    await this.db.query(
      `INSERT INTO schedules (id, name, target_type, target_id, cron_expression, lookback_days, enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        id,
        input.name,
        input.targetType,
        input.targetId ?? null,
        input.cronExpression,
        input.lookbackDays ?? 7,
        input.enabled ?? true,
      ]
    );
    const res = await this.db.query<Record<string, unknown>>('SELECT * FROM schedules WHERE id = $1', [id]);
    return this.mapSchedule(res.rows[0]);
  }

  async updateSchedule(
    id: string,
    patch: { enabled?: boolean; cronExpression?: string; lookbackDays?: number; name?: string }
  ): Promise<ScheduleRecord | null> {
    await this.db.query(
      `UPDATE schedules
       SET enabled = COALESCE($2, enabled),
           cron_expression = COALESCE($3, cron_expression),
           lookback_days = COALESCE($4, lookback_days),
           name = COALESCE($5, name),
           updated_at = NOW()
       WHERE id = $1`,
      [id, patch.enabled ?? null, patch.cronExpression ?? null, patch.lookbackDays ?? null, patch.name ?? null]
    );
    const res = await this.db.query<Record<string, unknown>>('SELECT * FROM schedules WHERE id = $1', [id]);
    return res.rows[0] ? this.mapSchedule(res.rows[0]) : null;
  }

  async markScheduleRun(id: string, status: 'success' | 'error' | 'running'): Promise<void> {
    await this.db.query(
      `UPDATE schedules SET last_run_at = NOW(), last_status = $2, updated_at = NOW() WHERE id = $1`,
      [id, status]
    );
  }

  async deleteSchedule(id: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM schedules WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  private mapSchedule(r: Record<string, unknown>): ScheduleRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      targetType: String(r.target_type) as 'connection' | 'destination' | 'all_sources',
      targetId: r.target_id ? String(r.target_id) : null,
      cronExpression: String(r.cron_expression),
      lookbackDays: Number(r.lookback_days || 7),
      enabled: Boolean(r.enabled),
      lastRunAt: toIso(r.last_run_at),
      lastStatus: r.last_status ? (String(r.last_status) as 'success' | 'error' | 'running') : null,
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Sync Runs
  // ---------------------------------------------------------------------------

  async startSyncRun(input: {
    runType: 'source' | 'destination';
    targetId: string;
    targetName: string;
    connectorOrDest: string;
    trigger: 'manual' | 'schedule' | 'oauth_initial';
    dateFrom?: string | null;
    dateTo?: string | null;
  }): Promise<string> {
    const id = createId('run');
    await this.db.query(
      `INSERT INTO sync_runs (
        id, run_type, target_id, target_name, connector_or_dest, trigger, status, date_from, date_to
      ) VALUES ($1,$2,$3,$4,$5,$6,'running',$7,$8)`,
      [
        id,
        input.runType,
        input.targetId,
        input.targetName,
        input.connectorOrDest,
        input.trigger,
        input.dateFrom ?? null,
        input.dateTo ?? null,
      ]
    );
    return id;
  }

  async finishSyncRun(
    id: string,
    result: { status: 'success' | 'error'; rowsProcessed: number; durationMs: number; errorMessage?: string | null }
  ): Promise<void> {
    await this.db.query(
      `UPDATE sync_runs
       SET status = $2,
           rows_processed = $3,
           duration_ms = $4,
           error_message = $5,
           finished_at = NOW()
       WHERE id = $1`,
      [id, result.status, result.rowsProcessed, result.durationMs, result.errorMessage ?? null]
    );
  }

  async listSyncRuns(limit = 50): Promise<SyncRunRecord[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT $1',
      [Math.min(Math.max(limit, 1), 200)]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      runType: String(r.run_type) as 'source' | 'destination',
      targetId: String(r.target_id),
      targetName: String(r.target_name),
      connectorOrDest: String(r.connector_or_dest),
      trigger: String(r.trigger) as 'manual' | 'schedule' | 'oauth_initial',
      status: String(r.status) as 'running' | 'success' | 'error',
      rowsProcessed: Number(r.rows_processed || 0),
      dateFrom: r.date_from ? String(r.date_from) : null,
      dateTo: r.date_to ? String(r.date_to) : null,
      durationMs: r.duration_ms !== null && r.duration_ms !== undefined ? Number(r.duration_ms) : null,
      errorMessage: r.error_message ? String(r.error_message) : null,
      startedAt: toIso(r.started_at) || new Date().toISOString(),
      finishedAt: toIso(r.finished_at),
    }));
  }

  // ---------------------------------------------------------------------------
  // API Keys
  // ---------------------------------------------------------------------------

  async listApiKeys(): Promise<ApiKeySummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT id, name, key_prefix, scopes, last_used_at, created_at, revoked_at FROM api_keys ORDER BY created_at DESC'
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      keyPrefix: String(r.key_prefix),
      scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : ['read'],
      lastUsedAt: toIso(r.last_used_at),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      revokedAt: toIso(r.revoked_at),
    }));
  }

  async createApiKey(name: string, scopes: string[] = ['read']): Promise<{ summary: ApiKeySummary; rawKey: string }> {
    const id = createId('key');
    const { rawKey, prefix, hash } = generateApiKey();
    await this.db.query(
      `INSERT INTO api_keys (id, name, key_prefix, key_hash, scopes)
       VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [id, name, prefix, hash, JSON.stringify(scopes)]
    );
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT id, name, key_prefix, scopes, last_used_at, created_at, revoked_at FROM api_keys WHERE id = $1',
      [id]
    );
    const r = res.rows[0];
    return {
      rawKey,
      summary: {
        id: String(r.id),
        name: String(r.name),
        keyPrefix: String(r.key_prefix),
        scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : scopes,
        lastUsedAt: toIso(r.last_used_at),
        createdAt: toIso(r.created_at) || new Date().toISOString(),
        revokedAt: toIso(r.revoked_at),
      },
    };
  }

  async verifyApiKey(rawKey: string): Promise<{ id: string; scopes: string[] } | null> {
    const hash = hashApiKey(rawKey);
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT id, scopes FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL',
      [hash]
    );
    const row = res.rows[0];
    if (!row) return null;
    await this.db.query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1', [row.id]);
    return {
      id: String(row.id),
      scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : ['read'],
    };
  }

  async revokeApiKey(id: string): Promise<boolean> {
    const res = await this.db.query(
      'UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL',
      [id]
    );
    return res.rowCount > 0;
  }

  async ensureDefaultApiKey(): Promise<{ created: boolean; rawKey?: string }> {
    const existing = await this.db.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM api_keys WHERE revoked_at IS NULL'
    );
    if (Number(existing.rows[0]?.count || 0) > 0) {
      return { created: false };
    }
    const { rawKey } = await this.createApiKey('Default Windsor API Key', ['read']);
    return { created: true, rawKey };
  }

  // ---------------------------------------------------------------------------
  // OAuth State
  // ---------------------------------------------------------------------------

  async createOAuthState(connectorId: ConnectorId, metadata: Record<string, unknown> = {}): Promise<string> {
    const state = createId('oauth');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await this.db.query(
      'INSERT INTO oauth_states (state, connector_id, metadata, expires_at) VALUES ($1,$2,$3::jsonb,$4)',
      [state, connectorId, JSON.stringify(metadata), expiresAt]
    );
    return state;
  }

  async consumeOAuthState(state: string): Promise<{ connectorId: ConnectorId; metadata: Record<string, unknown> } | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'DELETE FROM oauth_states WHERE state = $1 AND expires_at > NOW() RETURNING connector_id, metadata',
      [state]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      connectorId: String(row.connector_id) as ConnectorId,
      metadata: (typeof row.metadata === 'object' && row.metadata !== null ? row.metadata : {}) as Record<string, unknown>,
    };
  }
}
