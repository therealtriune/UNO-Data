import crypto from 'node:crypto';
import type { Database } from './index.js';
import type {
  ApiKeySummary,
  BudgetQueryResponse,
  BudgetSheetAuthMode,
  BudgetSheetSummary,
  ConnectionAuthMode,
  ConnectionStatus,
  ConnectionSummary,
  ConnectorId,
  DatePreset,
  DestinationSummary,
  DestinationType,
  NormalizedBreakdownRow,
  NormalizedBudgetRow,
  NormalizedCommerceOrder,
  NormalizedMetricRow,
  NormalizedPeriodRollup,
  OAuthGrantStatus,
  OAuthGrantSummary,
  ScheduleRecord,
  SyncMode,
  SyncRunRecord,
} from '../../shared/types.js';
import {
  DEFAULT_DASHBOARD_THEME,
  type DashboardLayoutMode,
  type DashboardPage,
  type DashboardShareRecord,
  type DashboardSummary,
  type DashboardTheme,
} from '../../shared/dashboards.js';
import type {
  AiChatMessage,
  AiDashboardVersion,
  DashboardRenderMode,
  LlmAuthMode,
  LlmProviderConfigSummary,
  LlmProviderId,
} from '../../shared/ai-dashboards.js';
import { createId, decryptJson, encryptJson, generateApiKey, hashApiKey } from '../crypto.js';
import { AuthRepository, DEFAULT_WORKSPACE_ID } from './auth-repository.js';
import { McpOAuthRepository } from './mcp-oauth-repository.js';
import { appendScopeFilters } from '../services/scope-filters.js';

export interface StoredConnection extends ConnectionSummary {
  workspaceId: string;
  credentials: Record<string, unknown>;
}

export interface StoredOAuthGrant extends OAuthGrantSummary {
  tokens: Record<string, unknown>;
}

export interface StoredDestination extends DestinationSummary {
  workspaceId: string;
  secretConfig: Record<string, unknown>;
}

export interface StoredBudgetSheet extends BudgetSheetSummary {
  secretConfig: Record<string, unknown>;
}

export interface StoredLlmOAuthData {
  accessToken: string;
  refreshToken: string;
  idToken?: string;
  clientId: string;
  extAgentHostId: string;
  scopes: string[];
  expiresAt: string;
  subject?: string;
  email?: string;
}

export interface StoredLlmProvider extends LlmProviderConfigSummary {
  workspaceId: string;
  apiKey: string;
  oauth?: StoredLlmOAuthData | null;
}

function maskApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

function toIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function shouldStoreRawMetricsJson(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.STORE_RAW_METRICS_JSON === 'true';
}

const OAUTH_TOKEN_KEYS = new Set([
  'accessToken',
  'refreshToken',
  'expiresAt',
  'tokenExpiresAt',
  'tokenType',
  'scope',
  'idToken',
  'instanceUrl',
]);

/**
 * Extracts only OAuth token fields from a connection credential bag so shared oauth_grants
 * never store per-account identifiers (`accountId`, `propertyId`, `customerId`, etc.).
 */
export function extractOAuthTokensOnly(credentials: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of OAUTH_TOKEN_KEYS) {
    const val = credentials[key];
    if (val === undefined || val === null) continue;
    if (typeof val === 'string' && val.trim() === '') continue;
    out[key] = val;
  }
  return out;
}

/**
 * Computes a deterministic, non-reversible fingerprint of a connection's primary OAuth credential
 * (`refreshToken` when present, otherwise `accessToken`) for locking and sibling propagation.
 */
export function computeTokenFingerprint(credentials: Record<string, unknown> | null | undefined): string | null {
  if (!credentials) return null;
  const primary =
    (typeof credentials.refreshToken === 'string' && credentials.refreshToken.trim()) ||
    (typeof credentials.accessToken === 'string' && credentials.accessToken.trim()) ||
    '';
  if (!primary) return null;
  return crypto.createHash('sha256').update(primary).digest('hex').slice(0, 24);
}

/**
 * Merges only OAuth token fields from `freshCredentials` onto `existingCredentials`,
 * preserving per-account identifiers (`accountId`, `customerId`, `propertyId`, `siteUrl`, etc.).
 */
export function mergeOAuthTokenCredentials(
  existingCredentials: Record<string, unknown>,
  freshCredentials: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existingCredentials };
  for (const key of OAUTH_TOKEN_KEYS) {
    const val = freshCredentials[key];
    if (val === undefined || val === null) continue;
    if (typeof val === 'string' && val.trim() === '') continue;
    merged[key] = val;
  }
  return merged;
}

export class Repository {
  public readonly auth: AuthRepository;
  public readonly mcpOAuth: McpOAuthRepository;

  constructor(
    public readonly db: Database,
    private readonly encryptionKey: string | null
  ) {
    this.auth = new AuthRepository(db);
    this.mcpOAuth = new McpOAuthRepository(db);
  }

  // ---------------------------------------------------------------------------
  // Workspace Alert Webhooks & Enumeration
  // ---------------------------------------------------------------------------

  async listWorkspaceIds(): Promise<string[]> {
    const res = await this.db.query<{ id: string }>('SELECT id FROM workspaces ORDER BY created_at ASC');
    return res.rows.map((r) => String(r.id)).filter(Boolean);
  }

  async getWorkspaceAlertWebhook(workspaceId: string): Promise<string | null> {
    if (!workspaceId) return null;
    const res = await this.db.query<{ encrypted_alert_webhook_url: string | null }>(
      'SELECT encrypted_alert_webhook_url FROM workspaces WHERE id = $1 LIMIT 1',
      [workspaceId]
    );
    const enc = res.rows[0]?.encrypted_alert_webhook_url;
    if (!enc) return null;
    try {
      const parsed = decryptJson<{ url?: string }>(enc, this.encryptionKey);
      const url = typeof parsed?.url === 'string' ? parsed.url.trim() : '';
      return url || null;
    } catch {
      return null;
    }
  }

  async setWorkspaceAlertWebhook(workspaceId: string, webhookUrl: string | null): Promise<void> {
    const clean = (webhookUrl || '').trim();
    if (!clean) {
      await this.db.query(
        'UPDATE workspaces SET encrypted_alert_webhook_url = NULL, alert_webhook_hint = NULL, updated_at = NOW() WHERE id = $1',
        [workspaceId]
      );
      return;
    }
    let hint: string | null = null;
    try {
      hint = new URL(clean).hostname.toLowerCase() || null;
    } catch {
      hint = null;
    }
    const encrypted = encryptJson({ url: clean }, this.encryptionKey);
    await this.db.query(
      'UPDATE workspaces SET encrypted_alert_webhook_url = $2, alert_webhook_hint = $3, updated_at = NOW() WHERE id = $1',
      [workspaceId, encrypted, hint]
    );
  }

  /**
   * Resolves the outbound alert webhook URL strictly for the given workspace.
   * Falls back to legacy global SYNC_ALERT_WEBHOOK_URL ONLY for ws_default so
   * multi-tenant alerts can never leak across workspace boundaries.
   */
  async resolveAlertWebhookUrl(workspaceId: string, legacyGlobalUrl: string | null): Promise<string | null> {
    const targetWs = workspaceId || DEFAULT_WORKSPACE_ID;
    const workspaceUrl = await this.getWorkspaceAlertWebhook(targetWs);
    if (workspaceUrl) return workspaceUrl;
    if (targetWs === DEFAULT_WORKSPACE_ID && legacyGlobalUrl) {
      return legacyGlobalUrl;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Shared OAuth Grants (Auth Profiles)
  // ---------------------------------------------------------------------------

  private mapOAuthGrantSummary(r: Record<string, unknown>): OAuthGrantSummary {
    const rawStatus = String(r.status || 'active');
    const status: OAuthGrantStatus =
      rawStatus === 'needs_reauth' || rawStatus === 'error' ? rawStatus : 'active';
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id || DEFAULT_WORKSPACE_ID),
      connectorId: String(r.connector_id) as ConnectorId,
      label: String(r.label || ''),
      accountHint: r.account_hint ? String(r.account_hint) : null,
      status,
      expiresAt: toIso(r.expires_at),
      lastRefreshedAt: toIso(r.last_refreshed_at),
      lastError: r.last_error ? String(r.last_error) : null,
      connectionCount: Number(r.connection_count || 0),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  private resolveGrantExpiryDate(tokens: Record<string, unknown>): Date | null {
    const hasAutoRefresh = Boolean(tokens.refreshToken || (tokens.clientId && tokens.clientSecret));
    if (hasAutoRefresh) return null;
    const expMs = Number(tokens.expiresAt || tokens.tokenExpiresAt || 0);
    return Number.isFinite(expMs) && expMs > 0 ? new Date(expMs) : null;
  }

  async createOAuthGrant(input: {
    workspaceId?: string;
    connectorId: ConnectorId;
    label: string;
    accountHint?: string | null;
    credentials: Record<string, unknown>;
  }): Promise<StoredOAuthGrant> {
    const id = createId('grant');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    const tokens = extractOAuthTokensOnly(input.credentials);
    const encrypted = encryptJson(tokens, this.encryptionKey);
    const fp = computeTokenFingerprint(tokens);
    const expiresAt = this.resolveGrantExpiryDate(tokens);
    await this.db.query(
      `INSERT INTO oauth_grants (
         id, workspace_id, connector_id, label, account_hint, token_fingerprint,
         encrypted_tokens, expires_at, status, last_refreshed_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',NOW())`,
      [
        id,
        workspaceId,
        input.connectorId,
        input.label.trim() || input.connectorId,
        input.accountHint?.trim() || null,
        fp,
        encrypted,
        expiresAt,
      ]
    );
    const created = await this.getOAuthGrantWithTokens(id, workspaceId);
    if (!created) throw new Error('Failed to load newly created OAuth grant');
    return created;
  }

  async listOAuthGrants(workspaceId = DEFAULT_WORKSPACE_ID): Promise<OAuthGrantSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT g.*,
              (SELECT COUNT(*)::int FROM connections c WHERE c.oauth_grant_id = g.id) AS connection_count
       FROM oauth_grants g
       WHERE g.workspace_id = $1
       ORDER BY g.updated_at DESC, g.created_at DESC`,
      [workspaceId]
    );
    return res.rows.map((r) => this.mapOAuthGrantSummary(r));
  }

  async getOAuthGrantWithTokens(grantId: string, workspaceId?: string): Promise<StoredOAuthGrant | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          `SELECT g.*,
                  (SELECT COUNT(*)::int FROM connections c WHERE c.oauth_grant_id = g.id) AS connection_count
           FROM oauth_grants g WHERE g.id = $1 AND g.workspace_id = $2 LIMIT 1`,
          [grantId, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT g.*,
                  (SELECT COUNT(*)::int FROM connections c WHERE c.oauth_grant_id = g.id) AS connection_count
           FROM oauth_grants g WHERE g.id = $1 LIMIT 1`,
          [grantId]
        );
    const row = res.rows[0];
    if (!row) return null;
    let tokens: Record<string, unknown> = {};
    try {
      tokens = decryptJson<Record<string, unknown>>(String(row.encrypted_tokens), this.encryptionKey);
    } catch {
      tokens = {};
    }
    return {
      ...this.mapOAuthGrantSummary(row),
      tokens,
    };
  }

  async listConnectionIdsByGrant(grantId: string, workspaceId?: string): Promise<string[]> {
    const res = workspaceId
      ? await this.db.query<{ id: string }>(
          'SELECT id FROM connections WHERE oauth_grant_id = $1 AND workspace_id = $2',
          [grantId, workspaceId]
        )
      : await this.db.query<{ id: string }>('SELECT id FROM connections WHERE oauth_grant_id = $1', [grantId]);
    return res.rows.map((r) => String(r.id)).filter(Boolean);
  }

  /**
   * Atomically updates a shared oauth_grant's encrypted tokens, marks it active,
   * and heals all linked connections in `needs_reauth` or `error` back to `connected`.
   */
  async updateOAuthGrantTokens(
    grantId: string,
    freshCredentials: Record<string, unknown>,
    options?: { workspaceId?: string; healLinkedConnections?: boolean; label?: string }
  ): Promise<{ healedConnectionIds: string[] }> {
    const existing = await this.getOAuthGrantWithTokens(grantId, options?.workspaceId);
    if (!existing) return { healedConnectionIds: [] };

    const mergedTokens = extractOAuthTokensOnly(mergeOAuthTokenCredentials(existing.tokens, freshCredentials));
    const encrypted = encryptJson(mergedTokens, this.encryptionKey);
    const fp = computeTokenFingerprint(mergedTokens);
    const expiresAt = this.resolveGrantExpiryDate(mergedTokens);

    await this.db.query(
      `UPDATE oauth_grants
       SET encrypted_tokens = $2,
           token_fingerprint = $3,
           expires_at = $4,
           label = COALESCE($5, label),
           status = 'active',
           last_error = NULL,
           last_refreshed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [grantId, encrypted, fp, expiresAt, options?.label?.trim() || null]
    );

    if (options?.healLinkedConnections === false) {
      return { healedConnectionIds: [] };
    }

    const healed = await this.db.query<{ id: string }>(
      `UPDATE connections
       SET status = 'connected',
           last_error = NULL,
           consecutive_failures = 0,
           next_retry_at = NULL,
           updated_at = NOW()
       WHERE oauth_grant_id = $1 AND status IN ('needs_reauth', 'error')
       RETURNING id`,
      [grantId]
    );
    return { healedConnectionIds: healed.rows.map((r) => String(r.id)) };
  }

  async markOAuthGrantStatus(grantId: string, status: OAuthGrantStatus, lastError: string | null = null): Promise<void> {
    await this.db.query(
      `UPDATE oauth_grants
       SET status = $2,
           last_error = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [grantId, status, lastError]
    );
  }

  /**
   * Ensures an OAuth connection has a shared oauth_grant_id. If legacy unlinked siblings in the same
   * workspace share the same token fingerprint, they are linked to the newly created grant too.
   */
  async ensureOAuthGrantForConnection(conn: StoredConnection): Promise<string> {
    if (conn.oauthGrantId) return conn.oauthGrantId;

    const grant = await this.createOAuthGrant({
      workspaceId: conn.workspaceId,
      connectorId: conn.connectorId,
      label: conn.name,
      accountHint: conn.accountName || conn.accountId || null,
      credentials: conn.credentials,
    });

    await this.db.query('UPDATE connections SET oauth_grant_id = $2, updated_at = NOW() WHERE id = $1', [
      conn.id,
      grant.id,
    ]);

    const fp = computeTokenFingerprint(conn.credentials);
    if (fp) {
      const candidates = await this.db.query<{ id: string; encrypted_credentials: string }>(
        `SELECT id, encrypted_credentials
         FROM connections
         WHERE workspace_id = $1 AND connector_id = $2 AND id <> $3 AND oauth_grant_id IS NULL AND auth_mode <> 'demo'`,
        [conn.workspaceId, conn.connectorId, conn.id]
      );
      for (const row of candidates.rows) {
        try {
          const sibCreds = decryptJson<Record<string, unknown>>(row.encrypted_credentials, this.encryptionKey);
          if (computeTokenFingerprint(sibCreds) === fp) {
            await this.db.query('UPDATE connections SET oauth_grant_id = $2, updated_at = NOW() WHERE id = $1', [
              row.id,
              grant.id,
            ]);
          }
        } catch {
          // Skip malformed legacy row
        }
      }
    }

    return grant.id;
  }

  async deleteOAuthGrant(grantId: string, workspaceId: string, force = false): Promise<{ deleted: boolean; inUseCount: number }> {
    const existing = await this.getOAuthGrantWithTokens(grantId, workspaceId);
    if (!existing) return { deleted: false, inUseCount: 0 };
    if (existing.connectionCount > 0 && !force) {
      return { deleted: false, inUseCount: existing.connectionCount };
    }
    const res = await this.db.query('DELETE FROM oauth_grants WHERE id = $1 AND workspace_id = $2', [
      grantId,
      workspaceId,
    ]);
    return { deleted: res.rowCount > 0, inUseCount: existing.connectionCount };
  }

  // ---------------------------------------------------------------------------
  // Connections
  // ---------------------------------------------------------------------------

  async listConnections(workspaceId = DEFAULT_WORKSPACE_ID): Promise<ConnectionSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT
        c.*,
        g.encrypted_tokens AS grant_encrypted_tokens,
        COALESCE(m.row_count, 0)::int AS row_count
      FROM connections c
      LEFT JOIN oauth_grants g ON g.id = c.oauth_grant_id
      LEFT JOIN (
        SELECT connection_id, COUNT(*) AS row_count
        FROM metrics_daily
        GROUP BY connection_id
      ) m ON m.connection_id = c.id
      WHERE c.workspace_id = $1
      ORDER BY c.sort_order ASC, c.created_at DESC`,
      [workspaceId]
    );

    return res.rows.map((r) => this.mapConnectionSummary(r));
  }

  async listAllConnections(): Promise<Array<ConnectionSummary & { workspaceId: string }>> {
    const res = await this.db.query<Record<string, unknown>>(`
      SELECT
        c.*,
        g.encrypted_tokens AS grant_encrypted_tokens,
        COALESCE(m.row_count, 0)::int AS row_count
      FROM connections c
      LEFT JOIN oauth_grants g ON g.id = c.oauth_grant_id
      LEFT JOIN (
        SELECT connection_id, COUNT(*) AS row_count
        FROM metrics_daily
        GROUP BY connection_id
      ) m ON m.connection_id = c.id
      ORDER BY c.sort_order ASC, c.created_at DESC
    `);

    return res.rows.map((r) => ({
      ...this.mapConnectionSummary(r),
      workspaceId: String(r.workspace_id || DEFAULT_WORKSPACE_ID),
    }));
  }

  async getConnectionWithSecrets(id: string, workspaceId?: string): Promise<StoredConnection | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          `SELECT c.*, g.encrypted_tokens AS grant_encrypted_tokens,
                  COALESCE((SELECT COUNT(*)::int FROM metrics_daily WHERE connection_id = c.id), 0) AS row_count
           FROM connections c
           LEFT JOIN oauth_grants g ON g.id = c.oauth_grant_id
           WHERE c.id = $1 AND c.workspace_id = $2`,
          [id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT c.*, g.encrypted_tokens AS grant_encrypted_tokens,
                  COALESCE((SELECT COUNT(*)::int FROM metrics_daily WHERE connection_id = c.id), 0) AS row_count
           FROM connections c
           LEFT JOIN oauth_grants g ON g.id = c.oauth_grant_id
           WHERE c.id = $1`,
          [id]
        );
    const row = res.rows[0];
    if (!row) return null;
    const summary = this.mapConnectionSummary(row);
    const baseCreds = decryptJson<Record<string, unknown>>(
      String(row.encrypted_credentials),
      this.encryptionKey
    );
    let credentials = baseCreds;
    if (typeof row.grant_encrypted_tokens === 'string' && row.grant_encrypted_tokens) {
      try {
        const grantTokens = decryptJson<Record<string, unknown>>(row.grant_encrypted_tokens, this.encryptionKey);
        credentials = mergeOAuthTokenCredentials(baseCreds, grantTokens);
      } catch {
        credentials = baseCreds;
      }
    }
    return {
      ...summary,
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
      credentials,
    };
  }

  async createConnection(input: {
    workspaceId?: string;
    connectorId: ConnectorId;
    name: string;
    authMode: ConnectionAuthMode;
    oauthGrantId?: string | null;
    accountId?: string | null;
    accountName?: string | null;
    clientName?: string | null;
    includeBreakdowns?: boolean;
    currency?: string;
    lookbackDays?: number;
    credentials: Record<string, unknown>;
  }): Promise<StoredConnection> {
    const id = createId('conn');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    const encrypted = encryptJson(input.credentials, this.encryptionKey);
    const maxRes = await this.db.query<{ next_order: number }>(
      'SELECT COALESCE(MAX(sort_order), -1)::int + 1 AS next_order FROM connections WHERE workspace_id = $1',
      [workspaceId]
    );
    const sortOrder = Number(maxRes.rows[0]?.next_order ?? 0);
    const cleanClient = input.clientName?.trim() || null;
    const includeBreakdowns =
      input.includeBreakdowns !== undefined
        ? Boolean(input.includeBreakdowns)
        : input.connectorId === 'google_search_console' || input.connectorId === 'siteimprove';
    await this.db.query(
      `INSERT INTO connections (
        id, workspace_id, connector_id, name, auth_mode, oauth_grant_id, status, account_id, account_name, client_name,
        include_breakdowns, currency, lookback_days, encrypted_credentials, sort_order
      ) VALUES ($1,$2,$3,$4,$5,$6,'connected',$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        id,
        workspaceId,
        input.connectorId,
        input.name,
        input.authMode,
        input.oauthGrantId ?? null,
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

  async reorderConnections(orderedIds: string[], workspaceId = DEFAULT_WORKSPACE_ID): Promise<void> {
    for (let i = 0; i < orderedIds.length; i++) {
      await this.db.query(
        'UPDATE connections SET sort_order = $2, updated_at = NOW() WHERE id = $1 AND workspace_id = $3',
        [orderedIds[i], i, workspaceId]
      );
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
    },
    workspaceId?: string
  ): Promise<ConnectionSummary | null> {
    const existing = await this.getConnectionWithSecrets(id, workspaceId);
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

    const updated = await this.getConnectionWithSecrets(id, workspaceId);
    if (!updated) return null;
    const { credentials: _hidden, workspaceId: _ws, ...summary } = updated;
    return summary;
  }

  async updateConnectionStatus(
    id: string,
    status: ConnectionStatus,
    options?: {
      lastSyncedAt?: Date;
      lastError?: string | null;
      consecutiveFailures?: number;
      nextRetryAt?: Date | null;
    }
  ): Promise<void> {
    const hasConsecutive = options?.consecutiveFailures !== undefined;
    const hasRetry = options?.nextRetryAt !== undefined;
    const resetCounters = status === 'connected' && !hasConsecutive && !hasRetry;
    const res = await this.db.query<{ oauth_grant_id: string | null }>(
      `UPDATE connections
       SET status = $2,
           last_synced_at = COALESCE($3, last_synced_at),
           last_error = $4,
           consecutive_failures = CASE WHEN $5 THEN 0 WHEN $6 THEN $7 ELSE consecutive_failures END,
           next_retry_at = CASE WHEN $5 THEN NULL WHEN $8 THEN $9 ELSE next_retry_at END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING oauth_grant_id`,
      [
        id,
        status,
        options?.lastSyncedAt ?? null,
        options?.lastError ?? null,
        resetCounters,
        hasConsecutive,
        options?.consecutiveFailures ?? 0,
        hasRetry,
        options?.nextRetryAt ?? null,
      ]
    );
    const grantId = res.rows[0]?.oauth_grant_id;
    if (grantId) {
      if (status === 'needs_reauth') {
        await this.markOAuthGrantStatus(grantId, 'needs_reauth', options?.lastError ?? null).catch(() => {});
      } else if (status === 'connected' && options?.lastSyncedAt) {
        await this.markOAuthGrantStatus(grantId, 'active', null).catch(() => {});
      }
    }
  }

  /**
   * Propagates freshly rotated or reconnected OAuth tokens to sibling connections in the SAME
   * workspace and connector that shared the previous token, while preserving each sibling's
   * account/property/customer identifiers. Heals any sibling in `needs_reauth` or `error`.
   */
  async propagateSiblingCredentials(input: {
    workspaceId: string;
    connectorId: ConnectorId;
    sourceConnectionId?: string;
    previousCredentials: Record<string, unknown>;
    nextCredentials: Record<string, unknown>;
    attachGrantId?: string;
  }): Promise<{ updatedIds: string[] }> {
    const prevFp = computeTokenFingerprint(input.previousCredentials);
    if (!prevFp) return { updatedIds: [] };

    const excludeId = input.sourceConnectionId || '';
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, status, oauth_grant_id, encrypted_credentials
       FROM connections
       WHERE workspace_id = $1 AND connector_id = $2 AND id <> $3 AND auth_mode <> 'demo'`,
      [input.workspaceId, input.connectorId, excludeId]
    );

    const updatedIds: string[] = [];
    for (const row of res.rows) {
      const siblingId = String(row.id);
      if (input.attachGrantId && row.oauth_grant_id && row.oauth_grant_id !== input.attachGrantId) {
        continue;
      }
      const rawEnc = row.encrypted_credentials;
      if (typeof rawEnc !== 'string' || !rawEnc) continue;
      let siblingCreds: Record<string, unknown>;
      try {
        siblingCreds = decryptJson<Record<string, unknown>>(rawEnc, this.encryptionKey);
      } catch {
        continue;
      }
      if (computeTokenFingerprint(siblingCreds) !== prevFp) continue;

      const merged = mergeOAuthTokenCredentials(siblingCreds, input.nextCredentials);
      const encrypted = encryptJson(merged, this.encryptionKey);
      const status = String(row.status || '');
      const shouldHeal = status === 'needs_reauth' || status === 'error';
      await this.db.query(
        `UPDATE connections
         SET encrypted_credentials = $2,
             oauth_grant_id = COALESCE(oauth_grant_id, $4),
             status = CASE WHEN $3 THEN 'connected' ELSE status END,
             last_error = CASE WHEN $3 THEN NULL ELSE last_error END,
             consecutive_failures = CASE WHEN $3 THEN 0 ELSE consecutive_failures END,
             next_retry_at = CASE WHEN $3 THEN NULL ELSE next_retry_at END,
             updated_at = NOW()
         WHERE id = $1`,
        [siblingId, encrypted, shouldHeal, input.attachGrantId || null]
      );
      updatedIds.push(siblingId);
    }

    return { updatedIds };
  }

  async listWorkspaceAdminEmails(workspaceId: string): Promise<string[]> {
    const res = await this.db.query<{ email: string }>(
      `SELECT DISTINCT LOWER(u.email) AS email
       FROM workspace_members wm
       INNER JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1 AND wm.role IN ('owner', 'admin') AND u.email IS NOT NULL AND TRIM(u.email) <> ''`,
      [workspaceId]
    );
    return res.rows.map((r) => String(r.email)).filter(Boolean);
  }

  async listStaleScheduledConnections(
    workspaceId: string,
    staleHours = 36
  ): Promise<Array<{ id: string; name: string; connectorId: ConnectorId; clientName: string | null; lastSyncedAt: string; hoursSinceSync: number }>> {
    const schedRes = await this.db.query<{ target_type: string; target_id: string | null }>(
      `SELECT target_type, target_id FROM schedules WHERE workspace_id = $1 AND enabled = TRUE`,
      [workspaceId]
    );
    if (schedRes.rows.length === 0) return [];
    const hasAllSources = schedRes.rows.some((r) => r.target_type === 'all_sources');
    const scheduledConnIds = new Set(
      schedRes.rows
        .filter((r) => r.target_type === 'connection' && r.target_id)
        .map((r) => String(r.target_id))
    );
    if (!hasAllSources && scheduledConnIds.size === 0) return [];

    const cutoffMs = Date.now() - staleHours * 3600 * 1000;
    const conns = await this.listConnections(workspaceId);
    const stale: Array<{ id: string; name: string; connectorId: ConnectorId; clientName: string | null; lastSyncedAt: string; hoursSinceSync: number }> = [];
    for (const c of conns) {
      if (c.authMode === 'demo' || c.status !== 'connected' || !c.lastSyncedAt) continue;
      if (!hasAllSources && !scheduledConnIds.has(c.id)) continue;
      const syncedMs = Date.parse(c.lastSyncedAt);
      if (Number.isFinite(syncedMs) && syncedMs < cutoffMs) {
        stale.push({
          id: c.id,
          name: c.name,
          connectorId: c.connectorId,
          clientName: c.clientName ?? null,
          lastSyncedAt: c.lastSyncedAt,
          hoursSinceSync: Math.round((Date.now() - syncedMs) / 3600_000),
        });
      }
    }
    return stale;
  }

  async recoverStaleSyncingConnections(options?: {
    staleMinutes?: number;
    excludeIds?: string[];
  }): Promise<number> {
    const staleMinutes = options?.staleMinutes ?? 0;
    const excludeIds = (options?.excludeIds || []).filter(Boolean);

    const connWhere: string[] = [`status = 'syncing'`];
    const connParams: unknown[] = [];
    if (staleMinutes > 0) {
      connParams.push(new Date(Date.now() - staleMinutes * 60_000));
      connWhere.push(`updated_at < $${connParams.length}`);
    }
    if (excludeIds.length > 0) {
      connParams.push(excludeIds);
      connWhere.push(`NOT (id = ANY($${connParams.length}::text[]))`);
    }

    const connRes = await this.db.query(
      `UPDATE connections
       SET status = CASE WHEN last_error IS NOT NULL AND last_error <> '' THEN 'error' ELSE 'connected' END,
           last_error = CASE
             WHEN $1 THEN COALESCE(last_error, 'Previous sync timed out or was interrupted. Click Sync to retry.')
             ELSE last_error
           END,
           updated_at = NOW()
       WHERE ${connWhere.map((clause) => clause.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`)).join(' AND ')}`,
      [staleMinutes > 0, ...connParams]
    );

    const runWhere: string[] = [`status = 'running'`];
    const runParams: unknown[] = [];
    if (staleMinutes > 0) {
      runParams.push(new Date(Date.now() - staleMinutes * 60_000));
      runWhere.push(`started_at < $${runParams.length}`);
    }
    if (excludeIds.length > 0) {
      runParams.push(excludeIds);
      runWhere.push(`NOT (target_id = ANY($${runParams.length}::text[]))`);
    }

    await this.db.query(
      `UPDATE sync_runs
       SET status = 'error',
           error_message = COALESCE(error_message, $1),
           finished_at = NOW()
       WHERE ${runWhere.map((clause) => clause.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`)).join(' AND ')}`,
      [
        staleMinutes > 0 ? 'Sync timed out after exceeding maximum wait window' : 'Interrupted by server restart',
        ...runParams,
      ]
    );
    return connRes.rowCount;
  }

  async deleteConnection(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query<{ oauth_grant_id: string | null }>(
          'DELETE FROM connections WHERE id = $1 AND workspace_id = $2 RETURNING oauth_grant_id',
          [id, workspaceId]
        )
      : await this.db.query<{ oauth_grant_id: string | null }>(
          'DELETE FROM connections WHERE id = $1 RETURNING oauth_grant_id',
          [id]
        );
    const grantId = res.rows[0]?.oauth_grant_id;
    if (grantId) {
      await this.db
        .query(
          `DELETE FROM oauth_grants
           WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM connections WHERE oauth_grant_id = $1)`,
          [grantId]
        )
        .catch(() => {});
    }
    return res.rowCount > 0;
  }

  private extractTokenExpiry(encryptedCredentials: unknown, grantEncryptedTokens?: unknown): number | null {
    const source =
      typeof grantEncryptedTokens === 'string' && grantEncryptedTokens ? grantEncryptedTokens : encryptedCredentials;
    if (!source || typeof source !== 'string') return null;
    try {
      const creds = decryptJson<Record<string, unknown>>(source, this.encryptionKey);
      // Only flag token expiry if there is no refreshToken/clientSecret auto-rotation available
      const hasAutoRefresh = Boolean(creds.refreshToken || (creds.clientId && creds.clientSecret));
      if (hasAutoRefresh) return null;
      const exp = Number(creds.expiresAt || creds.tokenExpiresAt || 0);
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
      oauthGrantId: r.oauth_grant_id ? String(r.oauth_grant_id) : null,
      accountId: r.account_id ? String(r.account_id) : null,
      accountName: r.account_name ? String(r.account_name) : null,
      clientName: r.client_name ? String(r.client_name) : null,
      includeBreakdowns: Boolean(r.include_breakdowns),
      tokenExpiresAt: this.extractTokenExpiry(r.encrypted_credentials, r.grant_encrypted_tokens),
      consecutiveFailures: Number(r.consecutive_failures || 0),
      nextRetryAt: toIso(r.next_retry_at),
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
    const colsPerRow = 60;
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
          Number(row.dciScore || 0),
          Number(row.a11yScore || 0),
          Number(row.qaScore || 0),
          Number(row.seoScore || 0),
          Number(row.issueCount || 0),
          shouldStoreRawMetricsJson() && row.raw ? JSON.stringify(row.raw) : null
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
          sends, opens, dci_score, a11y_score, qa_score, seo_score, issue_count, raw_json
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
          dci_score = EXCLUDED.dci_score,
          a11y_score = EXCLUDED.a11y_score,
          qa_score = EXCLUDED.qa_score,
          seo_score = EXCLUDED.seo_score,
          issue_count = EXCLUDED.issue_count,
          raw_json = EXCLUDED.raw_json,
          synced_at = NOW()`,
        values
      );
      total += chunk.length;
    }

    return total;
  }

  /** The database clock, which also sets `synced_at`. Text keeps its microseconds. */
  async databaseNow(): Promise<string> {
    const res = await this.db.query<{ now: string }>('SELECT clock_timestamp()::text AS now');
    return res.rows[0].now;
  }

  /** Removes a connection's rows in the date range that the sync started at `syncedSince` did not write. */
  async deleteStaleMetrics(connectionId: string, dateFrom: string, dateTo: string, syncedSince: string): Promise<void> {
    await this.db.query(
      `DELETE FROM metrics_daily
       WHERE connection_id = $1 AND date >= $2 AND date <= $3 AND synced_at < $4::timestamptz`,
      [connectionId, dateFrom, dateTo, syncedSince]
    );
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

    // For window-aggregate breakdown snapshots (e.g. YouTube country/device/demographics or Meta Organic lifetime demographics),
    // clear prior snapshot dates for the same (connection_id, breakdown_type, campaign_id) so daily syncs never double-count.
    const aggKeys = new Map<string, { connectionId: string; breakdownType: string; campaignId: string }>();
    for (const r of batchList) {
      if (r.campaignId && r.campaignId.endsWith('_agg')) {
        const key = `${r.connectionId}|${r.breakdownType}|${r.campaignId}`;
        if (!aggKeys.has(key)) {
          aggKeys.set(key, {
            connectionId: r.connectionId,
            breakdownType: r.breakdownType,
            campaignId: r.campaignId,
          });
        }
        // When migrating to monthly _YYYY-MM_agg buckets, also purge the legacy un-month-tagged _agg snapshot.
        const monthlyMatch = /^(.+)_(\d{4}-\d{2})_agg$/.exec(r.campaignId);
        if (monthlyMatch) {
          const legacyCampaignId = `${monthlyMatch[1]}_agg`;
          const legacyKey = `${r.connectionId}|${r.breakdownType}|${legacyCampaignId}`;
          if (!aggKeys.has(legacyKey)) {
            aggKeys.set(legacyKey, {
              connectionId: r.connectionId,
              breakdownType: r.breakdownType,
              campaignId: legacyCampaignId,
            });
          }
        }
      }
    }
    for (const k of aggKeys.values()) {
      await this.db.query(
        'DELETE FROM metrics_breakdowns WHERE connection_id = $1 AND breakdown_type = $2 AND campaign_id = $3',
        [k.connectionId, k.breakdownType, k.campaignId]
      );
    }

    const chunkSize = 80;
    const colsPerRow = 28;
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
          row.thumbnailUrl || '',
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
          Number(row.engagements || 0),
          Number(row.reactions || 0),
          Number(row.comments || 0),
          Number(row.shares || 0),
          Number(row.videoViews || 0),
          Number(row.positionSum || 0)
        );
      });

      await this.db.query(
        `INSERT INTO metrics_breakdowns (
          connection_id, source, account_id, account_name, date,
          breakdown_type, dimension_1, dimension_2, thumbnail_url, campaign_id, campaign, currency,
          spend, impressions, reach, clicks, conversions, revenue, leads,
          sessions, users, pageviews, engagements, reactions, comments, shares, video_views, position_sum
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT (connection_id, source, account_id, date, breakdown_type, dimension_1, dimension_2, campaign_id)
        DO UPDATE SET
          account_name = EXCLUDED.account_name,
          thumbnail_url = CASE WHEN EXCLUDED.thumbnail_url <> '' THEN EXCLUDED.thumbnail_url ELSE metrics_breakdowns.thumbnail_url END,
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
          engagements = EXCLUDED.engagements,
          reactions = EXCLUDED.reactions,
          comments = EXCLUDED.comments,
          shares = EXCLUDED.shares,
          video_views = EXCLUDED.video_views,
          position_sum = EXCLUDED.position_sum,
          synced_at = NOW()`,
        values
      );
      total += chunk.length;
    }

    return total;
  }

  async upsertPeriodRollups(rows: NormalizedPeriodRollup[]): Promise<number> {
    if (rows.length === 0) return 0;
    let count = 0;
    for (const row of rows) {
      await this.db.query(
        `INSERT INTO metrics_period_rollups (
           connection_id, source, account_id, account_name,
           date_from, date_to, reach, users, unique_clicks, frequency, synced_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
         ON CONFLICT (connection_id, source, account_id, date_from, date_to)
         DO UPDATE SET
           account_name = EXCLUDED.account_name,
           reach = EXCLUDED.reach,
           users = EXCLUDED.users,
           unique_clicks = EXCLUDED.unique_clicks,
           frequency = EXCLUDED.frequency,
           synced_at = NOW()`,
        [
          row.connectionId,
          row.source,
          row.accountId || '',
          row.accountName || '',
          row.dateFrom,
          row.dateTo,
          Number(row.reach || 0),
          Number(row.users || 0),
          Number(row.uniqueClicks || 0),
          Number(row.frequency || 0),
        ]
      );
      count += 1;
    }
    return count;
  }

  async queryPeriodRollups(params: {
    workspaceId?: string;
    dateFrom: string;
    dateTo: string;
    sources?: string[];
    accounts?: string[];
    clients?: string[];
  }): Promise<Array<{ source: string; accountId: string; accountName: string; reach: number; users: number; uniqueClicks: number }>> {
    const workspaceId = params.workspaceId || DEFAULT_WORKSPACE_ID;
    const where: string[] = ['r.date_from = $1', 'r.date_to = $2', 'c.workspace_id = $3'];
    const values: unknown[] = [params.dateFrom, params.dateTo, workspaceId];

    appendScopeFilters(where, values, 'r', params);

    const res = await this.db.query<Record<string, unknown>>(
      `SELECT r.source, r.account_id, r.account_name, r.reach, r.users, r.unique_clicks
       FROM metrics_period_rollups r
       INNER JOIN connections c ON c.id = r.connection_id
       WHERE ${where.join(' AND ')}`,
      values
    );

    return res.rows.map((r) => ({
      source: String(r.source),
      accountId: String(r.account_id || ''),
      accountName: String(r.account_name || ''),
      reach: Number(r.reach || 0),
      users: Number(r.users || 0),
      uniqueClicks: Number(r.unique_clicks || 0),
    }));
  }

  async upsertCommerceOrders(orders: NormalizedCommerceOrder[]): Promise<number> {
    if (orders.length === 0) return 0;

    const deduped = new Map<string, NormalizedCommerceOrder>();
    for (const o of orders) {
      if (!o.orderId || !o.orderDate) continue;
      deduped.set(`${o.connectionId}|${o.source}|${o.orderId}`, o);
    }

    const batchList = Array.from(deduped.values());
    const chunkSize = 80;
    const colsPerRow = 22;
    let total = 0;

    for (let i = 0; i < batchList.length; i += chunkSize) {
      const chunk = batchList.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders: string[] = [];

      chunk.forEach((o, idx) => {
        const base = idx * colsPerRow;
        const p = Array.from({ length: colsPerRow }, (_, k) => `$${base + k + 1}`).join(',');
        placeholders.push(`(${p}, NOW())`);
        values.push(
          o.connectionId,
          o.source,
          o.accountId || '',
          o.accountName || '',
          o.orderId,
          o.orderDate,
          o.orderedAt || null,
          (o.currency || 'USD').toUpperCase(),
          Number(o.grossRevenue || 0),
          Number(o.netRevenue || 0),
          Number(o.refundedAmount || 0),
          o.customerHash || '',
          Boolean(o.isNewCustomer),
          o.utmSource || '',
          o.utmMedium || '',
          o.utmCampaign || '',
          o.utmContent || '',
          o.utmTerm || '',
          o.clickIdType || '',
          o.clickId || '',
          o.referringDomain || '',
          o.attributedChannel || 'Direct / Unattributed'
        );
      });

      await this.db.query(
        `INSERT INTO commerce_orders (
           connection_id, source, account_id, account_name,
           order_id, order_date, ordered_at, currency,
           gross_revenue, net_revenue, refunded_amount,
           customer_hash, is_new_customer,
           utm_source, utm_medium, utm_campaign, utm_content, utm_term,
           click_id_type, click_id, referring_domain, attributed_channel,
           synced_at
         ) VALUES ${placeholders.join(',')}
         ON CONFLICT (connection_id, source, order_id)
         DO UPDATE SET
           account_name = EXCLUDED.account_name,
           order_date = EXCLUDED.order_date,
           ordered_at = EXCLUDED.ordered_at,
           currency = EXCLUDED.currency,
           gross_revenue = EXCLUDED.gross_revenue,
           net_revenue = EXCLUDED.net_revenue,
           refunded_amount = EXCLUDED.refunded_amount,
           customer_hash = EXCLUDED.customer_hash,
           is_new_customer = EXCLUDED.is_new_customer,
           utm_source = EXCLUDED.utm_source,
           utm_medium = EXCLUDED.utm_medium,
           utm_campaign = EXCLUDED.utm_campaign,
           utm_content = EXCLUDED.utm_content,
           utm_term = EXCLUDED.utm_term,
           click_id_type = EXCLUDED.click_id_type,
           click_id = EXCLUDED.click_id,
           referring_domain = EXCLUDED.referring_domain,
           attributed_channel = EXCLUDED.attributed_channel,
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

  async listDestinations(workspaceId = DEFAULT_WORKSPACE_ID): Promise<DestinationSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM destinations WHERE workspace_id = $1 ORDER BY created_at DESC',
      [workspaceId]
    );
    return res.rows.map((r) => this.mapDestinationSummary(r));
  }

  async getDestinationWithSecrets(id: string, workspaceId?: string): Promise<StoredDestination | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          'SELECT * FROM destinations WHERE id = $1 AND workspace_id = $2',
          [id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>('SELECT * FROM destinations WHERE id = $1', [id]);
    const row = res.rows[0];
    if (!row) return null;
    const summary = this.mapDestinationSummary(row);
    const secretConfig = decryptJson<Record<string, unknown>>(
      String(row.encrypted_config),
      this.encryptionKey
    );
    return {
      ...summary,
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
      secretConfig,
    };
  }

  async createDestination(input: {
    workspaceId?: string;
    type: DestinationType;
    name: string;
    publicConfig: Record<string, unknown>;
    secretConfig: Record<string, unknown>;
    sourceFilter: ConnectorId[];
    datePreset: DatePreset;
    syncMode: SyncMode;
  }): Promise<DestinationSummary> {
    const id = createId('dest');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    const encrypted = encryptJson(input.secretConfig, this.encryptionKey);
    await this.db.query(
      `INSERT INTO destinations (
        id, workspace_id, type, name, status, encrypted_config, public_config,
        source_filter, date_preset, sync_mode
      ) VALUES ($1,$2,$3,$4,'active',$5,$6::jsonb,$7::jsonb,$8,$9)`,
      [
        id,
        workspaceId,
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
    const { secretConfig: _secret, workspaceId: _ws, ...summary } = created;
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

  async deleteDestination(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query('DELETE FROM destinations WHERE id = $1 AND workspace_id = $2', [id, workspaceId])
      : await this.db.query('DELETE FROM destinations WHERE id = $1', [id]);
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

  async listSchedules(workspaceId?: string): Promise<Array<ScheduleRecord & { workspaceId?: string }>> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          'SELECT * FROM schedules WHERE workspace_id = $1 ORDER BY created_at DESC',
          [workspaceId]
        )
      : await this.db.query<Record<string, unknown>>('SELECT * FROM schedules ORDER BY created_at DESC');
    return res.rows.map((r) => this.mapSchedule(r));
  }

  async createSchedule(input: {
    workspaceId?: string;
    name: string;
    targetType: 'connection' | 'destination' | 'all_sources';
    targetId?: string | null;
    cronExpression: string;
    lookbackDays?: number;
    enabled?: boolean;
  }): Promise<ScheduleRecord & { workspaceId?: string }> {
    const id = createId('sched');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    await this.db.query(
      `INSERT INTO schedules (id, workspace_id, name, target_type, target_id, cron_expression, lookback_days, enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        workspaceId,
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
    patch: { enabled?: boolean; cronExpression?: string; lookbackDays?: number; name?: string },
    workspaceId?: string
  ): Promise<ScheduleRecord | null> {
    if (workspaceId) {
      await this.db.query(
        `UPDATE schedules
         SET enabled = COALESCE($2, enabled),
             cron_expression = COALESCE($3, cron_expression),
             lookback_days = COALESCE($4, lookback_days),
             name = COALESCE($5, name),
             updated_at = NOW()
         WHERE id = $1 AND workspace_id = $6`,
        [id, patch.enabled ?? null, patch.cronExpression ?? null, patch.lookbackDays ?? null, patch.name ?? null, workspaceId]
      );
      const res = await this.db.query<Record<string, unknown>>(
        'SELECT * FROM schedules WHERE id = $1 AND workspace_id = $2',
        [id, workspaceId]
      );
      return res.rows[0] ? this.mapSchedule(res.rows[0]) : null;
    }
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

  async deleteSchedule(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query('DELETE FROM schedules WHERE id = $1 AND workspace_id = $2', [id, workspaceId])
      : await this.db.query('DELETE FROM schedules WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  private mapSchedule(r: Record<string, unknown>): ScheduleRecord & { workspaceId?: string } {
    return {
      id: String(r.id),
      workspaceId: r.workspace_id ? String(r.workspace_id) : DEFAULT_WORKSPACE_ID,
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
    workspaceId?: string;
    runType: 'source' | 'destination';
    targetId: string;
    targetName: string;
    connectorOrDest: string;
    trigger: 'manual' | 'schedule' | 'oauth_initial';
    dateFrom?: string | null;
    dateTo?: string | null;
  }): Promise<string> {
    const id = createId('run');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    await this.db.query(
      `INSERT INTO sync_runs (
        id, workspace_id, run_type, target_id, target_name, connector_or_dest, trigger, status, date_from, date_to
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,'running',$8,$9)`,
      [
        id,
        workspaceId,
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

  async listSyncRuns(limit = 50, workspaceId = DEFAULT_WORKSPACE_ID): Promise<SyncRunRecord[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM sync_runs WHERE workspace_id = $1 ORDER BY started_at DESC LIMIT $2',
      [workspaceId, Math.min(Math.max(limit, 1), 200)]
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

  private mapApiKeySummary(r: Record<string, unknown>, fallbackScopes: string[] = ['read']): ApiKeySummary {
    return {
      id: String(r.id),
      name: String(r.name),
      keyPrefix: String(r.key_prefix),
      scopes: Array.isArray(r.scopes) ? (r.scopes as string[]) : fallbackScopes,
      allowedClients: Array.isArray(r.allowed_clients) ? (r.allowed_clients as string[]) : [],
      allowedAccounts: Array.isArray(r.allowed_accounts) ? (r.allowed_accounts as string[]) : [],
      lastUsedAt: toIso(r.last_used_at),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      revokedAt: toIso(r.revoked_at),
    };
  }

  async listApiKeys(workspaceId = DEFAULT_WORKSPACE_ID): Promise<ApiKeySummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, name, key_prefix, scopes, allowed_clients, allowed_accounts, last_used_at, created_at, revoked_at
       FROM api_keys WHERE workspace_id = $1 ORDER BY created_at DESC`,
      [workspaceId]
    );
    return res.rows.map((r) => this.mapApiKeySummary(r));
  }

  async createApiKey(
    name: string,
    scopes: string[] = ['read'],
    restrictions?: { allowedClients?: string[]; allowedAccounts?: string[]; workspaceId?: string }
  ): Promise<{ summary: ApiKeySummary; rawKey: string }> {
    const id = createId('key');
    const workspaceId = restrictions?.workspaceId || DEFAULT_WORKSPACE_ID;
    const { rawKey, prefix, hash } = generateApiKey();
    const allowedClients = restrictions?.allowedClients || [];
    const allowedAccounts = restrictions?.allowedAccounts || [];
    await this.db.query(
      `INSERT INTO api_keys (id, workspace_id, name, key_prefix, key_hash, scopes, allowed_clients, allowed_accounts)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
      [id, workspaceId, name, prefix, hash, JSON.stringify(scopes), JSON.stringify(allowedClients), JSON.stringify(allowedAccounts)]
    );
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT id, name, key_prefix, scopes, allowed_clients, allowed_accounts, last_used_at, created_at, revoked_at FROM api_keys WHERE id = $1',
      [id]
    );
    const r = res.rows[0];
    return {
      rawKey,
      summary: this.mapApiKeySummary(r, scopes),
    };
  }

  async verifyApiKey(rawKey: string): Promise<{
    id: string;
    workspaceId: string;
    scopes: string[];
    allowedClients: string[];
    allowedAccounts: string[];
  } | null> {
    const hash = hashApiKey(rawKey);
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT id, workspace_id, scopes, allowed_clients, allowed_accounts FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL',
      [hash]
    );
    const row = res.rows[0];
    if (!row) return null;
    await this.db.query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1', [row.id]);
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
      scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : ['read'],
      allowedClients: Array.isArray(row.allowed_clients) ? (row.allowed_clients as string[]) : [],
      allowedAccounts: Array.isArray(row.allowed_accounts) ? (row.allowed_accounts as string[]) : [],
    };
  }

  async updateApiKey(
    id: string,
    patch: { name?: string; scopes?: string[]; allowedClients?: string[]; allowedAccounts?: string[] },
    workspaceId?: string
  ): Promise<ApiKeySummary | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.name !== undefined) {
      params.push(patch.name.trim());
      sets.push(`name = $${params.length}`);
    }
    if (patch.scopes !== undefined) {
      params.push(JSON.stringify(patch.scopes));
      sets.push(`scopes = $${params.length}::jsonb`);
    }
    if (patch.allowedClients !== undefined) {
      params.push(JSON.stringify(patch.allowedClients));
      sets.push(`allowed_clients = $${params.length}::jsonb`);
    }
    if (patch.allowedAccounts !== undefined) {
      params.push(JSON.stringify(patch.allowedAccounts));
      sets.push(`allowed_accounts = $${params.length}::jsonb`);
    }
    if (sets.length === 0) return null;
    params.push(id);
    const idIdx = params.length;
    let whereSql = `id = $${idIdx}`;
    if (workspaceId) {
      params.push(workspaceId);
      whereSql += ` AND workspace_id = $${params.length}`;
    }
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE api_keys SET ${sets.join(', ')} WHERE ${whereSql}
       RETURNING id, name, key_prefix, scopes, allowed_clients, allowed_accounts, last_used_at, created_at, revoked_at`,
      params
    );
    const r = res.rows[0];
    if (!r) return null;
    return this.mapApiKeySummary(r);
  }

  async rotateApiKey(id: string, workspaceId?: string): Promise<{ summary: ApiKeySummary; rawKey: string } | null> {
    const { rawKey, prefix, hash } = generateApiKey();
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          `UPDATE api_keys
           SET key_prefix = $1, key_hash = $2, revoked_at = NULL
           WHERE id = $3 AND workspace_id = $4
           RETURNING id, name, key_prefix, scopes, allowed_clients, allowed_accounts, last_used_at, created_at, revoked_at`,
          [prefix, hash, id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>(
          `UPDATE api_keys
           SET key_prefix = $1, key_hash = $2, revoked_at = NULL
           WHERE id = $3
           RETURNING id, name, key_prefix, scopes, allowed_clients, allowed_accounts, last_used_at, created_at, revoked_at`,
          [prefix, hash, id]
        );
    const r = res.rows[0];
    if (!r) return null;
    return {
      rawKey,
      summary: this.mapApiKeySummary(r),
    };
  }

  async revokeApiKey(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query(
          'UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL',
          [id, workspaceId]
        )
      : await this.db.query(
          'UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL',
          [id]
        );
    return res.rowCount > 0;
  }

  async deleteApiKey(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query('DELETE FROM api_keys WHERE id = $1 AND workspace_id = $2', [id, workspaceId])
      : await this.db.query('DELETE FROM api_keys WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  async ensureDefaultApiKey(workspaceId = DEFAULT_WORKSPACE_ID): Promise<{ created: boolean; rawKey?: string }> {
    const existing = await this.db.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM api_keys WHERE workspace_id = $1 AND revoked_at IS NULL',
      [workspaceId]
    );
    if (Number(existing.rows[0]?.count || 0) > 0) {
      return { created: false };
    }
    const { rawKey } = await this.createApiKey('Default UNO Data API Key', ['read'], { workspaceId });
    return { created: true, rawKey };
  }

  // ---------------------------------------------------------------------------
  // OAuth State
  // ---------------------------------------------------------------------------

  async createOAuthState(
    connectorId: ConnectorId,
    metadata: Record<string, unknown> = {},
    workspaceId = DEFAULT_WORKSPACE_ID
  ): Promise<string> {
    const state = createId('oauth');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await this.db.query(
      'INSERT INTO oauth_states (state, workspace_id, connector_id, metadata, expires_at) VALUES ($1,$2,$3,$4::jsonb,$5)',
      [state, workspaceId, connectorId, JSON.stringify(metadata), expiresAt]
    );
    return state;
  }

  async consumeOAuthState(
    state: string
  ): Promise<{ connectorId: ConnectorId; workspaceId: string; metadata: Record<string, unknown> } | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'DELETE FROM oauth_states WHERE state = $1 AND expires_at > NOW() RETURNING connector_id, workspace_id, metadata',
      [state]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      connectorId: String(row.connector_id) as ConnectorId,
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
      metadata: (typeof row.metadata === 'object' && row.metadata !== null ? row.metadata : {}) as Record<string, unknown>,
    };
  }

  async createAuthOAuthState(metadata: Record<string, unknown> = {}): Promise<string> {
    const state = createId('gauth');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await this.db.query(
      'INSERT INTO oauth_states (state, workspace_id, connector_id, metadata, expires_at) VALUES ($1,$2,$3,$4::jsonb,$5)',
      [state, DEFAULT_WORKSPACE_ID, 'google_user_auth', JSON.stringify(metadata), expiresAt]
    );
    return state;
  }

  async consumeAuthOAuthState(state: string): Promise<Record<string, unknown> | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `DELETE FROM oauth_states WHERE state = $1 AND connector_id = 'google_user_auth' AND expires_at > NOW() RETURNING metadata`,
      [state]
    );
    const row = res.rows[0];
    if (!row) return null;
    return (typeof row.metadata === 'object' && row.metadata !== null ? row.metadata : {}) as Record<string, unknown>;
  }

  async createLlmOAuthState(
    flow: 'llm_chatgpt_oauth' | 'llm_openrouter_oauth',
    metadata: Record<string, unknown> = {},
    workspaceId = DEFAULT_WORKSPACE_ID
  ): Promise<string> {
    const state = createId('llmoauth');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await this.db.query(
      'INSERT INTO oauth_states (state, workspace_id, connector_id, metadata, expires_at) VALUES ($1,$2,$3,$4::jsonb,$5)',
      [state, workspaceId, flow, JSON.stringify(metadata), expiresAt]
    );
    return state;
  }

  async consumeLlmOAuthState(
    state: string,
    expectedFlow: 'llm_chatgpt_oauth' | 'llm_openrouter_oauth'
  ): Promise<(Record<string, unknown> & { workspaceId?: string }) | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'DELETE FROM oauth_states WHERE state = $1 AND connector_id = $2 AND expires_at > NOW() RETURNING workspace_id, metadata',
      [state, expectedFlow]
    );
    const row = res.rows[0];
    if (!row) return null;
    const meta = (typeof row.metadata === 'object' && row.metadata !== null ? row.metadata : {}) as Record<string, unknown>;
    return {
      ...meta,
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
    };
  }

  // ---------------------------------------------------------------------------
  // UNO Studio Dashboards & Sharing
  // ---------------------------------------------------------------------------

  async listSyncedAccounts(workspaceId = DEFAULT_WORKSPACE_ID): Promise<
    Array<{ source: ConnectorId; accountId: string; accountName: string; clientName: string | null }>
  > {
    const res = await this.db.query<{
      source: string;
      account_id: string;
      account_name: string;
      client_name: string;
    }>(
      `SELECT DISTINCT m.source, m.account_id, m.account_name, COALESCE(c.client_name, '') AS client_name
       FROM metrics_daily m
       INNER JOIN connections c ON c.id = m.connection_id
       WHERE c.workspace_id = $1 AND (m.account_name <> '' OR m.account_id <> '')
       ORDER BY m.account_name ASC, m.source ASC`,
      [workspaceId]
    );
    return res.rows.map((r) => ({
      source: String(r.source) as ConnectorId,
      accountId: String(r.account_id || ''),
      accountName: String(r.account_name || r.account_id || ''),
      clientName: r.client_name ? String(r.client_name) : null,
    }));
  }

  /** Campaign names from the last 90 days for the accounts given, largest first. */
  async listRecentCampaignNames(
    workspaceId = DEFAULT_WORKSPACE_ID,
    scope: { accounts?: string[]; clients?: string[] } = {},
    limit = 150
  ): Promise<Array<{ source: ConnectorId; campaign: string }>> {
    const where = ['c.workspace_id = $1', "m.campaign <> ''", 'm.date >= $2'];
    const params: unknown[] = [workspaceId, new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)];
    appendScopeFilters(where, params, 'm', scope);
    params.push(limit);
    const res = await this.db.query<{ source: string; campaign: string }>(
      `SELECT m.source, m.campaign
       FROM metrics_daily m
       INNER JOIN connections c ON c.id = m.connection_id
       WHERE ${where.join(' AND ')}
       GROUP BY m.source, m.campaign
       ORDER BY SUM(m.spend) DESC, SUM(m.leads) DESC, SUM(m.clicks) DESC, m.campaign ASC
       LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => ({ source: r.source as ConnectorId, campaign: r.campaign }));
  }

  async listDashboards(
    renderMode?: DashboardRenderMode,
    workspaceId = DEFAULT_WORKSPACE_ID,
    clientScopeFilter?: string | null
  ): Promise<DashboardSummary[]> {
    const where: string[] = ['d.workspace_id = $1'];
    const params: unknown[] = [workspaceId];

    if (renderMode) {
      params.push(renderMode);
      where.push(`d.render_mode = $${params.length}`);
    }
    if (clientScopeFilter !== undefined && clientScopeFilter !== null) {
      params.push(clientScopeFilter.trim().toLowerCase());
      where.push(`LOWER(COALESCE(d.client_scope, '')) = $${params.length}`);
    }

    const whereSql = where.join(' AND ');
    const res =
      renderMode === 'ai_html'
        ? await this.db.query<Record<string, unknown>>(
            `SELECT d.id, d.slug, d.title, d.description, d.client_scope, d.account_scope,
                    d.default_date_preset, d.layout_mode, d.is_public_link, d.link_passcode_hash,
                    d.theme_json, d.render_mode, d.total_views, d.last_viewed_at, d.created_at, d.updated_at,
                    COALESCE(jsonb_array_length(d.versions_json), 0)::int AS version_count,
                    (SELECT COUNT(*)::int FROM dashboard_shares s WHERE s.dashboard_id = d.id) AS share_count
             FROM dashboards d
             WHERE ${whereSql}
             ORDER BY d.updated_at DESC`,
            params
          )
        : await this.db.query<Record<string, unknown>>(
            `SELECT d.*,
                    (SELECT COUNT(*)::int FROM dashboard_shares s WHERE s.dashboard_id = d.id) AS share_count
             FROM dashboards d
             WHERE ${whereSql}
             ORDER BY d.updated_at DESC`,
            params
          );
    return res.rows.map((r) => this.mapDashboardSummary(r));
  }

  async getDashboardScopeById(
    id: string,
    workspaceId?: string
  ): Promise<{
    id: string;
    workspaceId: string;
    slug: string;
    title: string;
    description: string;
    clientScope: string | null;
    accountScope: string[];
    defaultDatePreset: DatePreset;
    layoutMode: DashboardLayoutMode;
  } | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          `SELECT id, workspace_id, slug, title, description, client_scope, account_scope, default_date_preset, layout_mode
           FROM dashboards
           WHERE id = $1 AND workspace_id = $2`,
          [id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT id, workspace_id, slug, title, description, client_scope, account_scope, default_date_preset, layout_mode
           FROM dashboards
           WHERE id = $1`,
          [id]
        );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id || DEFAULT_WORKSPACE_ID),
      slug: String(r.slug),
      title: String(r.title),
      description: String(r.description || ''),
      clientScope: r.client_scope ? String(r.client_scope) : null,
      accountScope: Array.isArray(r.account_scope) ? r.account_scope.map((a) => String(a)).filter(Boolean) : [],
      defaultDatePreset: (r.default_date_preset ? String(r.default_date_preset) : 'last_30d') as DatePreset,
      layoutMode: (r.layout_mode === 'portrait_letter' ? 'portrait_letter' : 'landscape_16_9') as DashboardLayoutMode,
    };
  }

  async getDashboardById(id: string, workspaceId?: string): Promise<DashboardSummary | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          `SELECT d.*,
                  (SELECT COUNT(*)::int FROM dashboard_shares s WHERE s.dashboard_id = d.id) AS share_count
           FROM dashboards d
           WHERE d.id = $1 AND d.workspace_id = $2`,
          [id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT d.*,
                  (SELECT COUNT(*)::int FROM dashboard_shares s WHERE s.dashboard_id = d.id) AS share_count
           FROM dashboards d
           WHERE d.id = $1`,
          [id]
        );
    return res.rows[0] ? this.mapDashboardSummary(res.rows[0]) : null;
  }

  async getDashboardBySlug(
    slug: string
  ): Promise<{ dashboard: DashboardSummary; workspaceId: string; passcodeHash: string | null } | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT d.id, d.workspace_id, d.slug, d.title, d.description, d.client_scope, d.account_scope,
              d.default_date_preset, d.layout_mode, d.is_public_link, d.link_passcode_hash,
              d.theme_json, d.pages_json, d.render_mode, d.html_code,
              d.total_views, d.last_viewed_at, d.created_at, d.updated_at,
              COALESCE(jsonb_array_length(d.versions_json), 0)::int AS version_count,
              (SELECT COUNT(*)::int FROM dashboard_shares s WHERE s.dashboard_id = d.id) AS share_count
       FROM dashboards d
       WHERE d.slug = $1`,
      [slug]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      dashboard: this.mapDashboardSummary(row),
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
      passcodeHash: row.link_passcode_hash ? String(row.link_passcode_hash) : null,
    };
  }

  async createDashboard(input: {
    workspaceId?: string;
    title: string;
    description?: string;
    clientScope?: string | null;
    accountScope?: string[];
    defaultDatePreset?: DatePreset;
    layoutMode?: DashboardLayoutMode;
    isPublicLink?: boolean;
    theme: DashboardTheme;
    pages: DashboardPage[];
    renderMode?: DashboardRenderMode;
    htmlCode?: string;
    chatHistory?: AiChatMessage[];
    versions?: AiDashboardVersion[];
  }): Promise<DashboardSummary> {
    const id = createId('dash');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    const slug = crypto.randomBytes(9).toString('base64url');
    await this.db.query(
      `INSERT INTO dashboards (
        id, workspace_id, slug, title, description, client_scope, account_scope, default_date_preset,
        layout_mode, is_public_link, theme_json, pages_json,
        render_mode, html_code, chat_history_json, versions_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15::jsonb,$16::jsonb)`,
      [
        id,
        workspaceId,
        slug,
        input.title,
        input.description || '',
        input.clientScope ?? null,
        JSON.stringify(input.accountScope || []),
        input.defaultDatePreset || 'last_30d',
        input.layoutMode || 'landscape_16_9',
        Boolean(input.isPublicLink),
        JSON.stringify(input.theme),
        JSON.stringify(input.pages),
        input.renderMode || 'studio_widgets',
        input.htmlCode || '',
        JSON.stringify(input.chatHistory || []),
        JSON.stringify(input.versions || []),
      ]
    );
    const created = await this.getDashboardById(id);
    if (!created) throw new Error('Failed to load created dashboard');
    return created;
  }

  async updateDashboard(
    id: string,
    patch: {
      title?: string;
      description?: string;
      clientScope?: string | null;
      accountScope?: string[];
      defaultDatePreset?: DatePreset;
      layoutMode?: DashboardLayoutMode;
      isPublicLink?: boolean;
      passcodeHash?: string | null;
      theme?: DashboardTheme;
      pages?: DashboardPage[];
      renderMode?: DashboardRenderMode;
      htmlCode?: string;
      chatHistory?: AiChatMessage[];
      versions?: AiDashboardVersion[];
    },
    workspaceId?: string
  ): Promise<DashboardSummary | null> {
    const sets: string[] = ['updated_at = NOW()'];
    const params: unknown[] = [id];

    const addField = (col: string, val: unknown, isJson = false) => {
      params.push(val);
      sets.push(`${col} = $${params.length}${isJson ? '::jsonb' : ''}`);
    };

    if (patch.title !== undefined) addField('title', patch.title);
    if (patch.description !== undefined) addField('description', patch.description);
    if (patch.clientScope !== undefined) addField('client_scope', patch.clientScope);
    if (patch.accountScope !== undefined) addField('account_scope', JSON.stringify(patch.accountScope), true);
    if (patch.defaultDatePreset !== undefined) addField('default_date_preset', patch.defaultDatePreset);
    if (patch.layoutMode !== undefined) addField('layout_mode', patch.layoutMode);
    if (patch.isPublicLink !== undefined) addField('is_public_link', patch.isPublicLink);
    if (patch.passcodeHash !== undefined) addField('link_passcode_hash', patch.passcodeHash);
    if (patch.theme !== undefined) addField('theme_json', JSON.stringify(patch.theme), true);
    if (patch.pages !== undefined) addField('pages_json', JSON.stringify(patch.pages), true);
    if (patch.renderMode !== undefined) addField('render_mode', patch.renderMode);
    if (patch.htmlCode !== undefined) addField('html_code', patch.htmlCode);
    if (patch.chatHistory !== undefined) addField('chat_history_json', JSON.stringify(patch.chatHistory), true);
    if (patch.versions !== undefined) addField('versions_json', JSON.stringify(patch.versions), true);

    let whereSql = 'id = $1';
    if (workspaceId) {
      params.push(workspaceId);
      whereSql += ` AND workspace_id = $${params.length}`;
    }

    const res = await this.db.query(`UPDATE dashboards SET ${sets.join(', ')} WHERE ${whereSql}`, params);
    if (res.rowCount === 0) return null;
    return this.getDashboardById(id, workspaceId);
  }

  async deleteDashboard(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query('DELETE FROM dashboards WHERE id = $1 AND workspace_id = $2', [id, workspaceId])
      : await this.db.query('DELETE FROM dashboards WHERE id = $1', [id]);
    return res.rowCount > 0;
  }

  async listDashboardShares(dashboardId: string): Promise<DashboardShareRecord[]> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM dashboard_shares WHERE dashboard_id = $1 ORDER BY invited_at DESC',
      [dashboardId]
    );
    return res.rows.map((r) => this.mapDashboardShare(r));
  }

  async findDashboardShareByEmail(dashboardId: string, email: string): Promise<DashboardShareRecord | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM dashboard_shares WHERE dashboard_id = $1 AND LOWER(email) = LOWER($2)',
      [dashboardId, email.trim()]
    );
    return res.rows[0] ? this.mapDashboardShare(res.rows[0]) : null;
  }

  async upsertDashboardShare(input: {
    dashboardId: string;
    email: string;
    role: 'viewer' | 'editor';
    clientScopeOverride?: string | null;
  }): Promise<DashboardShareRecord> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const id = createId('dsh');
    await this.db.query(
      `INSERT INTO dashboard_shares (id, dashboard_id, email, role, client_scope_override)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (dashboard_id, email) DO UPDATE SET
         role = EXCLUDED.role,
         client_scope_override = EXCLUDED.client_scope_override,
         invited_at = NOW()`,
      [id, input.dashboardId, normalizedEmail, input.role, input.clientScopeOverride ?? null]
    );
    const saved = await this.findDashboardShareByEmail(input.dashboardId, normalizedEmail);
    if (!saved) throw new Error('Failed to load saved dashboard share');
    return saved;
  }

  async deleteDashboardShare(dashboardId: string, shareId: string): Promise<boolean> {
    const res = await this.db.query(
      'DELETE FROM dashboard_shares WHERE dashboard_id = $1 AND id = $2',
      [dashboardId, shareId]
    );
    return res.rowCount > 0;
  }

  async recordDashboardView(dashboardId: string, viewerEmail?: string): Promise<void> {
    await this.db.query(
      'UPDATE dashboards SET total_views = total_views + 1, last_viewed_at = NOW() WHERE id = $1',
      [dashboardId]
    );
    if (viewerEmail) {
      await this.db.query(
        'UPDATE dashboard_shares SET view_count = view_count + 1, last_viewed_at = NOW() WHERE dashboard_id = $1 AND LOWER(email) = LOWER($2)',
        [dashboardId, viewerEmail]
      );
    }
  }

  async createDashboardAuthCode(input: {
    dashboardId: string;
    email: string;
    codeHash: string;
    magicTokenHash: string;
    ttlMinutes?: number;
  }): Promise<void> {
    const id = createId('dcode');
    const normalizedEmail = input.email.trim().toLowerCase();
    const expiresAt = new Date(Date.now() + (input.ttlMinutes || 15) * 60 * 1000);
    // Invalidate any previously issued unused codes for this dashboard + email
    await this.db.query(
      `UPDATE dashboard_auth_codes
       SET used_at = NOW()
       WHERE dashboard_id = $1 AND LOWER(email) = LOWER($2) AND used_at IS NULL`,
      [input.dashboardId, normalizedEmail]
    );
    await this.db.query(
      `INSERT INTO dashboard_auth_codes (id, dashboard_id, email, code_hash, magic_token_hash, failed_attempts, expires_at)
       VALUES ($1,$2,$3,$4,$5,0,$6)`,
      [id, input.dashboardId, normalizedEmail, input.codeHash, input.magicTokenHash, expiresAt]
    );
  }

  async consumeDashboardAuthCode(input: {
    dashboardId: string;
    email?: string;
    codeHash?: string;
    magicTokenHash?: string;
    maxAttempts?: number;
  }): Promise<{ email: string | null; locked?: boolean }> {
    const maxAttempts = input.maxAttempts ?? 5;

    if (input.magicTokenHash) {
      const res = await this.db.query<Record<string, unknown>>(
        `UPDATE dashboard_auth_codes
         SET used_at = NOW()
         WHERE id = (
           SELECT id FROM dashboard_auth_codes
           WHERE dashboard_id = $1 AND magic_token_hash = $2 AND used_at IS NULL AND expires_at > NOW() AND failed_attempts < $3
           ORDER BY created_at DESC LIMIT 1
         )
         RETURNING email`,
        [input.dashboardId, input.magicTokenHash, maxAttempts]
      );
      return { email: res.rows[0]?.email ? String(res.rows[0].email) : null };
    }

    if (input.email && input.codeHash) {
      const latestRes = await this.db.query<{
        id: string;
        email: string;
        code_hash: string;
        failed_attempts: number;
      }>(
        `SELECT id, email, code_hash, failed_attempts
         FROM dashboard_auth_codes
         WHERE dashboard_id = $1 AND LOWER(email) = LOWER($2) AND used_at IS NULL AND expires_at > NOW()
         ORDER BY created_at DESC
         LIMIT 1`,
        [input.dashboardId, input.email.trim()]
      );
      const record = latestRes.rows[0];
      if (!record) return { email: null };
      if (record.failed_attempts >= maxAttempts) {
        await this.db.query('UPDATE dashboard_auth_codes SET used_at = NOW() WHERE id = $1', [record.id]);
        return { email: null, locked: true };
      }

      const providedBuf = Buffer.from(input.codeHash);
      const storedBuf = Buffer.from(record.code_hash);
      const matches = providedBuf.length === storedBuf.length && crypto.timingSafeEqual(providedBuf, storedBuf);

      if (!matches) {
        const nextAttempts = record.failed_attempts + 1;
        const locked = nextAttempts >= maxAttempts;
        await this.db.query(
          `UPDATE dashboard_auth_codes
           SET failed_attempts = $1, used_at = CASE WHEN $2 THEN NOW() ELSE used_at END
           WHERE id = $3`,
          [nextAttempts, locked, record.id]
        );
        return { email: null, locked };
      }

      const consumed = await this.db.query<{ email: string }>(
        `UPDATE dashboard_auth_codes
         SET used_at = NOW()
         WHERE id = $1 AND used_at IS NULL
         RETURNING email`,
        [record.id]
      );
      return { email: consumed.rows[0]?.email ? String(consumed.rows[0].email) : null };
    }

    return { email: null };
  }

  private mapDashboardSummary(r: Record<string, unknown>): DashboardSummary {
    const rawTheme = (typeof r.theme_json === 'object' && r.theme_json !== null
      ? r.theme_json
      : {}) as Partial<DashboardTheme>;
    const rawPages = Array.isArray(r.pages_json) ? (r.pages_json as DashboardPage[]) : [];
    const rawChat = Array.isArray(r.chat_history_json) ? (r.chat_history_json as AiChatMessage[]) : [];
    const rawVersions = Array.isArray(r.versions_json) ? (r.versions_json as AiDashboardVersion[]) : [];
    return {
      id: String(r.id),
      slug: String(r.slug),
      title: String(r.title),
      description: String(r.description || ''),
      clientScope: r.client_scope ? String(r.client_scope) : null,
      accountScope: Array.isArray(r.account_scope) ? r.account_scope.map((a) => String(a)).filter(Boolean) : [],
      defaultDatePreset: (r.default_date_preset ? String(r.default_date_preset) : 'last_30d') as DatePreset,
      layoutMode: (r.layout_mode === 'portrait_letter' ? 'portrait_letter' : 'landscape_16_9') as DashboardLayoutMode,
      isPublicLink: Boolean(r.is_public_link),
      hasPasscode: Boolean(r.link_passcode_hash),
      theme: { ...DEFAULT_DASHBOARD_THEME, ...rawTheme },
      pages: rawPages,
      renderMode: r.render_mode === 'ai_html' ? 'ai_html' : 'studio_widgets',
      htmlCode: r.html_code ? String(r.html_code) : '',
      chatHistory: rawChat,
      versions: rawVersions,
      versionCount: r.version_count !== undefined ? Number(r.version_count || 0) : rawVersions.length,
      shareCount: Number(r.share_count || 0),
      totalViews: Number(r.total_views || 0),
      lastViewedAt: toIso(r.last_viewed_at),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  private mapDashboardShare(r: Record<string, unknown>): DashboardShareRecord {
    return {
      id: String(r.id),
      dashboardId: String(r.dashboard_id),
      email: String(r.email),
      role: r.role === 'editor' ? 'editor' : 'viewer',
      clientScopeOverride: r.client_scope_override ? String(r.client_scope_override) : null,
      invitedAt: toIso(r.invited_at) || new Date().toISOString(),
      lastViewedAt: toIso(r.last_viewed_at),
      viewCount: Number(r.view_count || 0),
    };
  }

  // ---------------------------------------------------------------------------
  // App Settings (e.g., persisted opaque ext_agent_host_id for Sign in with ChatGPT)
  // ---------------------------------------------------------------------------

  async getOrCreateAppSetting(key: string, generator: () => string): Promise<string> {
    const existing = await this.db.query<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', [key]);
    if (existing.rows[0]?.value) return String(existing.rows[0].value);
    const val = generator();
    await this.db.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO NOTHING`,
      [key, val]
    );
    const reread = await this.db.query<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', [key]);
    return String(reread.rows[0]?.value || val);
  }

  // ---------------------------------------------------------------------------
  // LLM Providers (Server-side AES-256-GCM Encrypted API Keys & OAuth Tokens)
  // ---------------------------------------------------------------------------

  async listLlmProviders(workspaceId = DEFAULT_WORKSPACE_ID): Promise<LlmProviderConfigSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, provider, auth_mode, label, model, base_url, key_hint,
              account_email, token_expires_at, is_default,
              last_tested_at, last_test_status, last_test_error, created_at, updated_at
       FROM llm_providers
       WHERE workspace_id = $1
       ORDER BY is_default DESC, updated_at DESC`,
      [workspaceId]
    );
    return res.rows.map((r) => this.mapLlmProviderSummary(r));
  }

  async getLlmProviderSummary(id: string, workspaceId?: string): Promise<LlmProviderConfigSummary | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          `SELECT id, provider, auth_mode, label, model, base_url, key_hint,
                  account_email, token_expires_at, is_default,
                  last_tested_at, last_test_status, last_test_error, created_at, updated_at
           FROM llm_providers
           WHERE id = $1 AND workspace_id = $2`,
          [id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>(
          `SELECT id, provider, auth_mode, label, model, base_url, key_hint,
                  account_email, token_expires_at, is_default,
                  last_tested_at, last_test_status, last_test_error, created_at, updated_at
           FROM llm_providers
           WHERE id = $1`,
          [id]
        );
    return res.rows[0] ? this.mapLlmProviderSummary(res.rows[0]) : null;
  }

  private hydrateStoredLlmProvider(row: Record<string, unknown>): StoredLlmProvider {
    const decrypted = decryptJson<{ apiKey?: string; oauth?: StoredLlmOAuthData | null }>(
      String(row.encrypted_api_key),
      this.encryptionKey
    );
    return {
      ...this.mapLlmProviderSummary(row),
      workspaceId: String(row.workspace_id || DEFAULT_WORKSPACE_ID),
      apiKey: String(decrypted.apiKey || ''),
      oauth: decrypted.oauth || null,
    };
  }

  async getLlmProviderWithSecret(id: string, workspaceId?: string): Promise<StoredLlmProvider | null> {
    const res = workspaceId
      ? await this.db.query<Record<string, unknown>>(
          'SELECT * FROM llm_providers WHERE id = $1 AND workspace_id = $2',
          [id, workspaceId]
        )
      : await this.db.query<Record<string, unknown>>('SELECT * FROM llm_providers WHERE id = $1', [id]);
    const row = res.rows[0];
    if (!row) return null;
    return this.hydrateStoredLlmProvider(row);
  }

  async getDefaultLlmProviderWithSecret(workspaceId = DEFAULT_WORKSPACE_ID): Promise<StoredLlmProvider | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM llm_providers WHERE workspace_id = $1 ORDER BY is_default DESC, updated_at DESC LIMIT 1',
      [workspaceId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return this.hydrateStoredLlmProvider(row);
  }

  async createLlmProvider(input: {
    workspaceId?: string;
    provider: LlmProviderId;
    authMode?: LlmAuthMode;
    label: string;
    model: string;
    baseUrl?: string | null;
    apiKey?: string;
    oauth?: StoredLlmOAuthData | null;
    accountEmail?: string | null;
    tokenExpiresAt?: string | null;
    keyHint?: string;
    isDefault?: boolean;
    markVerified?: boolean;
  }): Promise<LlmProviderConfigSummary> {
    const id = createId('llm');
    const workspaceId = input.workspaceId || DEFAULT_WORKSPACE_ID;
    const authMode: LlmAuthMode = input.authMode || 'api_key';
    const cleanKey = (input.apiKey || '').trim();
    const encrypted = encryptJson(
      input.oauth ? { apiKey: cleanKey, oauth: input.oauth } : { apiKey: cleanKey },
      this.encryptionKey
    );
    const keyHint =
      input.keyHint ||
      (authMode === 'oauth_chatgpt'
        ? input.accountEmail || 'ChatGPT Plan'
        : maskApiKey(cleanKey));

    const existingCount = await this.db.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM llm_providers WHERE workspace_id = $1',
      [workspaceId]
    );
    const shouldBeDefault = Boolean(input.isDefault) || Number(existingCount.rows[0]?.count || 0) === 0;
    if (shouldBeDefault) {
      await this.db.query('UPDATE llm_providers SET is_default = FALSE WHERE workspace_id = $1 AND is_default = TRUE', [
        workspaceId,
      ]);
    }

    await this.db.query(
      `INSERT INTO llm_providers (
        id, workspace_id, provider, auth_mode, label, model, base_url, encrypted_api_key, key_hint,
        account_email, token_expires_at, is_default, last_tested_at, last_test_status
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        id,
        workspaceId,
        input.provider,
        authMode,
        input.label.trim(),
        input.model.trim(),
        input.baseUrl?.trim() || null,
        encrypted,
        keyHint,
        input.accountEmail || null,
        input.tokenExpiresAt || input.oauth?.expiresAt || null,
        shouldBeDefault,
        input.markVerified ? new Date().toISOString() : null,
        input.markVerified ? 'ok' : null,
      ]
    );
    const created = await this.getLlmProviderSummary(id);
    if (!created) throw new Error('Failed to load created LLM provider');
    return created;
  }

  async updateLlmProvider(
    id: string,
    patch: {
      provider?: LlmProviderId;
      label?: string;
      model?: string;
      baseUrl?: string | null;
      apiKey?: string;
      isDefault?: boolean;
    },
    workspaceId?: string
  ): Promise<LlmProviderConfigSummary | null> {
    if (patch.isDefault) {
      if (workspaceId) {
        await this.db.query(
          'UPDATE llm_providers SET is_default = FALSE WHERE workspace_id = $2 AND is_default = TRUE AND id <> $1',
          [id, workspaceId]
        );
      } else {
        await this.db.query('UPDATE llm_providers SET is_default = FALSE WHERE is_default = TRUE AND id <> $1', [id]);
      }
    }
    const sets: string[] = ['updated_at = NOW()'];
    const params: unknown[] = [id];
    const addField = (col: string, val: unknown) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (patch.provider !== undefined) addField('provider', patch.provider);
    if (patch.label !== undefined) addField('label', patch.label.trim());
    if (patch.model !== undefined) addField('model', patch.model.trim());
    if (patch.baseUrl !== undefined) addField('base_url', patch.baseUrl?.trim() || null);
    if (patch.apiKey !== undefined && patch.apiKey.trim().length > 0) {
      const cleanKey = patch.apiKey.trim();
      addField('encrypted_api_key', encryptJson({ apiKey: cleanKey }, this.encryptionKey));
      addField('key_hint', maskApiKey(cleanKey));
    }
    if (patch.isDefault !== undefined) addField('is_default', Boolean(patch.isDefault));

    let whereSql = 'id = $1';
    if (workspaceId) {
      params.push(workspaceId);
      whereSql += ` AND workspace_id = $${params.length}`;
    }

    const res = await this.db.query(`UPDATE llm_providers SET ${sets.join(', ')} WHERE ${whereSql}`, params);
    if (res.rowCount === 0) return null;
    return this.getLlmProviderSummary(id, workspaceId);
  }

  async updateLlmProviderOAuthTokens(
    id: string,
    oauth: StoredLlmOAuthData,
    options?: {
      model?: string;
      label?: string;
      accountEmail?: string | null;
      keyHint?: string;
      markVerified?: boolean;
    }
  ): Promise<LlmProviderConfigSummary | null> {
    const encrypted = encryptJson({ apiKey: '', oauth }, this.encryptionKey);
    const sets: string[] = ['encrypted_api_key = $2', 'token_expires_at = $3', 'updated_at = NOW()'];
    const params: unknown[] = [id, encrypted, oauth.expiresAt];
    const addField = (col: string, val: unknown) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (options?.model) addField('model', options.model.trim());
    if (options?.label) addField('label', options.label.trim());
    if (options?.accountEmail !== undefined) addField('account_email', options.accountEmail);
    if (options?.keyHint) addField('key_hint', options.keyHint);
    if (options?.markVerified) {
      addField('last_tested_at', new Date().toISOString());
      addField('last_test_status', 'ok');
      addField('last_test_error', null);
    }

    const res = await this.db.query(`UPDATE llm_providers SET ${sets.join(', ')} WHERE id = $1`, params);
    if (res.rowCount === 0) return null;
    return this.getLlmProviderSummary(id);
  }

  async recordLlmProviderTest(id: string, status: 'ok' | 'error', errorMessage?: string | null): Promise<void> {
    await this.db.query(
      `UPDATE llm_providers
       SET last_tested_at = NOW(),
           last_test_status = $2,
           last_test_error = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [id, status, errorMessage ?? null]
    );
  }

  async deleteLlmProvider(id: string, workspaceId?: string): Promise<boolean> {
    const res = workspaceId
      ? await this.db.query('DELETE FROM llm_providers WHERE id = $1 AND workspace_id = $2 RETURNING workspace_id', [
          id,
          workspaceId,
        ])
      : await this.db.query('DELETE FROM llm_providers WHERE id = $1 RETURNING workspace_id', [id]);
    if (res.rowCount > 0) {
      const ws = String((res.rows[0] as Record<string, unknown> | undefined)?.workspace_id || workspaceId || DEFAULT_WORKSPACE_ID);
      // Ensure at least one remaining provider in this workspace is marked default if any exist
      const hasDef = await this.db.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM llm_providers WHERE workspace_id = $1 AND is_default = TRUE',
        [ws]
      );
      if (Number(hasDef.rows[0]?.count || 0) === 0) {
        await this.db.query(
          `UPDATE llm_providers SET is_default = TRUE
           WHERE id = (SELECT id FROM llm_providers WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1)`,
          [ws]
        );
      }
      return true;
    }
    return false;
  }

  private mapLlmProviderSummary(r: Record<string, unknown>): LlmProviderConfigSummary {
    const rawAuthMode = String(r.auth_mode || 'api_key');
    const authMode: LlmAuthMode =
      rawAuthMode === 'oauth_chatgpt' || rawAuthMode === 'oauth_openrouter' ? rawAuthMode : 'api_key';
    return {
      id: String(r.id),
      provider: String(r.provider) as LlmProviderId,
      authMode,
      label: String(r.label),
      model: String(r.model),
      baseUrl: r.base_url ? String(r.base_url) : null,
      keyHint: String(r.key_hint || '••••••••'),
      accountEmail: r.account_email ? String(r.account_email) : null,
      tokenExpiresAt: toIso(r.token_expires_at),
      isDefault: Boolean(r.is_default),
      lastTestedAt: toIso(r.last_tested_at),
      lastTestStatus:
        r.last_test_status === 'ok' || r.last_test_status === 'error'
          ? (r.last_test_status as 'ok' | 'error')
          : null,
      lastTestError: r.last_test_error ? String(r.last_test_error) : null,
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  /* ==================== BUDGET SHEETS & CAMPAIGN BUDGETS ==================== */

  private mapBudgetSheetRow(r: Record<string, unknown>, includeSecrets = false): StoredBudgetSheet {
    let secretConfig: Record<string, unknown> = {};
    if (includeSecrets && r.secret_config_enc) {
      try {
        secretConfig = decryptJson<Record<string, unknown>>(String(r.secret_config_enc), this.encryptionKey);
      } catch {
        secretConfig = {};
      }
    }
    const rawMap = r.campaign_map_json;
    const campaignMap =
      rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)
        ? (rawMap as BudgetSheetSummary['campaignMap'])
        : typeof rawMap === 'string'
        ? (JSON.parse(rawMap) as BudgetSheetSummary['campaignMap'])
        : {};
    const rawAuth = String(r.auth_mode || 'service_account');
    const authMode: BudgetSheetAuthMode =
      rawAuth === 'oauth' || rawAuth === 'public_csv' ? rawAuth : 'service_account';
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id || DEFAULT_WORKSPACE_ID),
      name: String(r.name),
      spreadsheetId: String(r.spreadsheet_id),
      sheetTab: String(r.sheet_tab),
      dailyUploadTab: r.daily_upload_tab ? String(r.daily_upload_tab) : null,
      defaultSource: String(r.default_source || 'google_ads') as ConnectorId,
      defaultAccountName: r.default_account_name ? String(r.default_account_name) : null,
      campaignMap,
      authMode,
      hasSecret: Boolean(r.secret_config_enc),
      syncEnabled: Boolean(r.sync_enabled),
      lastSyncedAt: toIso(r.last_synced_at),
      lastError: r.last_error ? String(r.last_error) : null,
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
      secretConfig,
    };
  }

  async listBudgetSheets(workspaceId?: string): Promise<BudgetSheetSummary[]> {
    const ws = workspaceId || DEFAULT_WORKSPACE_ID;
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, workspace_id, name, spreadsheet_id, sheet_tab, daily_upload_tab, default_source,
              default_account_name, campaign_map_json, auth_mode, (secret_config_enc IS NOT NULL) AS secret_config_enc,
              sync_enabled, last_synced_at, last_error, created_at, updated_at
       FROM budget_sheets
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [ws]
    );
    return res.rows.map((r) => {
      const { secretConfig: _omit, ...summary } = this.mapBudgetSheetRow(r, false);
      return summary;
    });
  }

  async listStoredBudgetSheets(workspaceId?: string, enabledOnly = false): Promise<StoredBudgetSheet[]> {
    const params: unknown[] = [];
    const where: string[] = [];
    if (workspaceId) {
      params.push(workspaceId);
      where.push(`workspace_id = $${params.length}`);
    }
    if (enabledOnly) {
      where.push('sync_enabled = TRUE');
    }
    const sql = `SELECT * FROM budget_sheets ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`;
    const res = await this.db.query<Record<string, unknown>>(sql, params);
    return res.rows.map((r) => this.mapBudgetSheetRow(r, true));
  }

  async getBudgetSheetById(id: string, workspaceId?: string): Promise<StoredBudgetSheet | null> {
    const ws = workspaceId || DEFAULT_WORKSPACE_ID;
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM budget_sheets WHERE id = $1 AND workspace_id = $2',
      [id, ws]
    );
    return res.rows[0] ? this.mapBudgetSheetRow(res.rows[0], true) : null;
  }

  async upsertBudgetSheet(input: {
    id?: string;
    workspaceId?: string;
    name: string;
    spreadsheetId: string;
    sheetTab: string;
    dailyUploadTab?: string | null;
    defaultSource?: ConnectorId;
    defaultAccountName?: string | null;
    campaignMap?: BudgetSheetSummary['campaignMap'];
    authMode?: BudgetSheetAuthMode;
    secretConfig?: Record<string, unknown>;
    syncEnabled?: boolean;
  }): Promise<StoredBudgetSheet> {
    const ws = input.workspaceId || DEFAULT_WORKSPACE_ID;
    const id = input.id?.trim() || createId('bsh');
    const existing = input.id ? await this.getBudgetSheetById(input.id, ws) : null;
    const mergedSecrets =
      input.secretConfig !== undefined
        ? Object.keys(input.secretConfig).length > 0
          ? input.secretConfig
          : null
        : existing && existing.hasSecret
        ? existing.secretConfig
        : null;
    const secretEnc = mergedSecrets ? encryptJson(mergedSecrets, this.encryptionKey) : null;
    const campaignMapJson = JSON.stringify(input.campaignMap ?? existing?.campaignMap ?? {});
    const authMode = input.authMode || existing?.authMode || 'service_account';
    const defaultSource = input.defaultSource || existing?.defaultSource || 'google_ads';
    const syncEnabled = input.syncEnabled !== undefined ? input.syncEnabled : existing?.syncEnabled ?? true;

    await this.db.query(
      `INSERT INTO budget_sheets (
         id, workspace_id, name, spreadsheet_id, sheet_tab, daily_upload_tab, default_source,
         default_account_name, campaign_map_json, auth_mode, secret_config_enc, sync_enabled, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         spreadsheet_id = EXCLUDED.spreadsheet_id,
         sheet_tab = EXCLUDED.sheet_tab,
         daily_upload_tab = EXCLUDED.daily_upload_tab,
         default_source = EXCLUDED.default_source,
         default_account_name = EXCLUDED.default_account_name,
         campaign_map_json = EXCLUDED.campaign_map_json,
         auth_mode = EXCLUDED.auth_mode,
         secret_config_enc = EXCLUDED.secret_config_enc,
         sync_enabled = EXCLUDED.sync_enabled,
         updated_at = NOW()
       WHERE budget_sheets.workspace_id = EXCLUDED.workspace_id`,
      [
        id,
        ws,
        input.name.trim(),
        input.spreadsheetId.trim(),
        input.sheetTab.trim(),
        input.dailyUploadTab?.trim() || null,
        defaultSource,
        input.defaultAccountName?.trim() || null,
        campaignMapJson,
        authMode,
        secretEnc,
        syncEnabled,
      ]
    );
    const saved = await this.getBudgetSheetById(id, ws);
    if (!saved) throw new Error('Failed to persist budget sheet configuration');
    return saved;
  }

  async markBudgetSheetSync(
    id: string,
    update: { status: 'success' | 'error'; lastError: string | null }
  ): Promise<void> {
    if (update.status === 'success') {
      await this.db.query(
        'UPDATE budget_sheets SET last_synced_at = NOW(), last_error = NULL, updated_at = NOW() WHERE id = $1',
        [id]
      );
    } else {
      await this.db.query(
        'UPDATE budget_sheets SET last_error = $2, updated_at = NOW() WHERE id = $1',
        [id, update.lastError]
      );
    }
  }

  async deleteBudgetSheet(id: string, workspaceId?: string): Promise<boolean> {
    const ws = workspaceId || DEFAULT_WORKSPACE_ID;
    const res = await this.db.query(
      'DELETE FROM budget_sheets WHERE id = $1 AND workspace_id = $2',
      [id, ws]
    );
    return (res.rowCount || 0) > 0;
  }

  async upsertCampaignBudgets(workspaceId: string, rows: NormalizedBudgetRow[]): Promise<number> {
    if (!rows.length) return 0;
    const ws = workspaceId || DEFAULT_WORKSPACE_ID;
    let count = 0;
    for (const r of rows) {
      const id = createId('cbd');
      const month = String(r.month || '').trim();
      const rawJson = JSON.stringify(r.raw || {});
      await this.db.query(
        `INSERT INTO campaign_budgets (
           id, workspace_id, source, account_id, account_name, campaign, sheet_name, month,
           monthly_budget, sheet_daily_upload, platform_daily_budget, currency, channel_type,
           is_active, ends_after_month, budget_source, raw_json, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,NOW())
         ON CONFLICT (workspace_id, source, campaign, month) DO UPDATE SET
           account_id = COALESCE(NULLIF(EXCLUDED.account_id, ''), campaign_budgets.account_id),
           account_name = COALESCE(NULLIF(EXCLUDED.account_name, ''), campaign_budgets.account_name),
           sheet_name = COALESCE(EXCLUDED.sheet_name, campaign_budgets.sheet_name),
           monthly_budget = CASE
             WHEN EXCLUDED.budget_source = 'google_ads_api' THEN campaign_budgets.monthly_budget
             ELSE EXCLUDED.monthly_budget
           END,
           sheet_daily_upload = CASE
             WHEN EXCLUDED.budget_source = 'google_ads_api' THEN campaign_budgets.sheet_daily_upload
             ELSE EXCLUDED.sheet_daily_upload
           END,
           platform_daily_budget = COALESCE(EXCLUDED.platform_daily_budget, campaign_budgets.platform_daily_budget),
           currency = COALESCE(NULLIF(EXCLUDED.currency, ''), campaign_budgets.currency),
           channel_type = COALESCE(EXCLUDED.channel_type, campaign_budgets.channel_type),
           is_active = EXCLUDED.is_active,
           ends_after_month = CASE
             WHEN EXCLUDED.budget_source = 'google_ads_api' THEN campaign_budgets.ends_after_month
             ELSE EXCLUDED.ends_after_month
           END,
           budget_source = CASE
             WHEN campaign_budgets.budget_source <> EXCLUDED.budget_source THEN 'merged'
             ELSE EXCLUDED.budget_source
           END,
           raw_json = EXCLUDED.raw_json,
           updated_at = NOW()`,
        [
          id,
          ws,
          r.source,
          r.accountId || '',
          r.accountName || '',
          r.campaign,
          r.sheetName ?? null,
          month,
          Number(r.monthlyBudget ?? 0),
          Number(r.sheetDailyUpload ?? 0),
          r.platformDailyBudget === undefined ? null : r.platformDailyBudget,
          r.currency || 'USD',
          r.channelType ?? null,
          r.isActive !== undefined ? r.isActive : true,
          r.endsAfterMonth ?? null,
          r.budgetSource,
          rawJson,
        ]
      );
      count++;
    }
    return count;
  }

  async queryBudgets(params: {
    workspaceId?: string;
    month?: string;
    sources?: string[];
    accountNames?: string[];
  }): Promise<BudgetQueryResponse> {
    const ws = params.workspaceId || DEFAULT_WORKSPACE_ID;

    const [monthsRes, sheetsRes] = await Promise.all([
      this.db.query<{ month: string }>(
        `SELECT DISTINCT month FROM campaign_budgets
         WHERE workspace_id = $1 AND month <> ''
         ORDER BY month ASC`,
        [ws]
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT id, name, spreadsheet_id, sheet_tab, daily_upload_tab, last_synced_at, last_error
         FROM budget_sheets
         WHERE workspace_id = $1
         ORDER BY created_at DESC`,
        [ws]
      ),
    ]);

    const months = monthsRes.rows.map((r) => String(r.month));
    const currentYm = new Date().toISOString().slice(0, 7);
    const selectedMonth =
      params.month && /^\d{4}-\d{2}$/.test(params.month)
        ? params.month
        : months.includes(currentYm)
        ? currentYm
        : months[months.length - 1] || currentYm;

    const where: string[] = ['workspace_id = $1'];
    const sqlParams: unknown[] = [ws];

    if (params.sources && params.sources.length > 0) {
      sqlParams.push(params.sources);
      where.push(`source = ANY($${sqlParams.length})`);
    }
    if (params.accountNames && params.accountNames.length > 0) {
      const lowered = params.accountNames.map((a) => a.toLowerCase());
      sqlParams.push(lowered);
      where.push(
        `(account_name = '' OR LOWER(account_name) = ANY($${sqlParams.length}) OR LOWER(account_id) = ANY($${sqlParams.length}))`
      );
    }

    const monthlyParams = [...sqlParams, selectedMonth];
    const [monthlyRes, platformRes] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT * FROM campaign_budgets
         WHERE ${where.join(' AND ')} AND month = $${monthlyParams.length}
         ORDER BY monthly_budget DESC, campaign ASC`,
        monthlyParams
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT source, account_id, account_name, campaign, platform_daily_budget, currency, channel_type, is_active, updated_at
         FROM campaign_budgets
         WHERE ${where.join(' AND ')} AND month = ''`,
        sqlParams
      ),
    ]);

    const platformMap = new Map<string, Record<string, unknown>>();
    for (const p of platformRes.rows) {
      platformMap.set(`${String(p.source)}|${String(p.campaign)}`, p);
    }

    let lastSyncedAt: string | null = null;
    const sheets = sheetsRes.rows.map((s) => {
      const ts = toIso(s.last_synced_at);
      if (ts && (!lastSyncedAt || ts > lastSyncedAt)) lastSyncedAt = ts;
      return {
        id: String(s.id),
        name: String(s.name),
        spreadsheetId: String(s.spreadsheet_id),
        sheetTab: String(s.sheet_tab),
        dailyUploadTab: s.daily_upload_tab ? String(s.daily_upload_tab) : null,
        lastSyncedAt: ts,
        lastError: s.last_error ? String(s.last_error) : null,
      };
    });

    const rows = monthlyRes.rows.map((r) => {
      const src = String(r.source);
      const camp = String(r.campaign);
      const plat = platformMap.get(`${src}|${camp}`);
      const upd = toIso(r.updated_at) || new Date().toISOString();
      if (!lastSyncedAt || upd > lastSyncedAt) lastSyncedAt = upd;
      const platDailyRaw = r.platform_daily_budget ?? plat?.platform_daily_budget;
      const rawObj =
        r.raw_json && typeof r.raw_json === 'object'
          ? (r.raw_json as Record<string, unknown>)
          : typeof r.raw_json === 'string'
          ? (JSON.parse(r.raw_json) as Record<string, unknown>)
          : {};
      return {
        source: src,
        accountId: String(r.account_id || plat?.account_id || ''),
        accountName: String(r.account_name || plat?.account_name || ''),
        campaign: camp,
        sheetName: r.sheet_name ? String(r.sheet_name) : null,
        month: String(r.month),
        monthlyBudget: Number(r.monthly_budget || 0),
        sheetDailyUpload: Number(r.sheet_daily_upload || 0),
        platformDailyBudget: platDailyRaw !== null && platDailyRaw !== undefined ? Number(platDailyRaw) : null,
        currency: String(r.currency || plat?.currency || 'USD'),
        channelType: r.channel_type ? String(r.channel_type) : plat?.channel_type ? String(plat.channel_type) : null,
        isActive: Boolean(r.is_active),
        endsAfterMonth: r.ends_after_month ? String(r.ends_after_month) : null,
        budgetSource: plat && r.budget_source === 'google_sheet' ? 'merged' : String(r.budget_source || 'google_sheet'),
        raw: rawObj,
        updatedAt: upd,
      };
    });

    // If no monthly rows exist yet, still return live platform daily budgets (e.g. Google Ads API)
    if (rows.length === 0 && platformRes.rows.length > 0) {
      for (const p of platformRes.rows) {
        const upd = toIso(p.updated_at) || new Date().toISOString();
        if (!lastSyncedAt || upd > lastSyncedAt) lastSyncedAt = upd;
        rows.push({
          source: String(p.source),
          accountId: String(p.account_id || ''),
          accountName: String(p.account_name || ''),
          campaign: String(p.campaign),
          sheetName: null,
          month: '',
          monthlyBudget: 0,
          sheetDailyUpload: 0,
          platformDailyBudget: p.platform_daily_budget !== null && p.platform_daily_budget !== undefined ? Number(p.platform_daily_budget) : null,
          currency: String(p.currency || 'USD'),
          channelType: p.channel_type ? String(p.channel_type) : null,
          isActive: Boolean(p.is_active),
          endsAfterMonth: null,
          budgetSource: 'google_ads_api',
          raw: {},
          updatedAt: upd,
        });
      }
    }

    return {
      months,
      selectedMonth,
      lastSyncedAt,
      sheets,
      rows,
    };
  }
}
