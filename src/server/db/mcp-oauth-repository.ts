import crypto from 'node:crypto';
import type { Database } from './index.js';
import { createId, hashApiKey } from '../crypto.js';
import { normalizeScopeList, type VerifiedApiKey } from '../services/api-key-auth.js';

export interface McpOAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: string;
  createdAt: string;
}

export interface McpOAuthCodeRecord {
  codeHash: string;
  clientId: string;
  userId: string | null;
  workspaceId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  allowedClients: string[];
  resource: string | null;
  expiresAt: string;
  usedAt: string | null;
}

export interface McpOAuthConnectionSummary {
  id: string;
  clientId: string;
  clientName: string;
  workspaceId: string;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  scopes: string[];
  allowedClients: string[];
  lastUsedAt: string | null;
  createdAt: string;
  accessExpiresAt: string;
  refreshExpiresAt: string | null;
}

function toIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function generateSecureToken(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
}

export function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!codeVerifier || !expectedChallenge) return false;
  const computed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const a = Buffer.from(computed);
  const b = Buffer.from(expectedChallenge);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Built-in public OAuth client used by the UNO Data Looker Studio community connector. */
export const LOOKER_STUDIO_CLIENT_ID = 'uno-looker-studio';
export const LOOKER_STUDIO_CLIENT_NAME = 'UNO Data for Looker Studio';
/** Apps Script OAuth2 callback URL: https://script.google.com/macros/d/{SCRIPT_ID}/usercallback */
const APPS_SCRIPT_CALLBACK_RE = /^https:\/\/script\.google\.com\/macros\/d\/[A-Za-z0-9_-]{10,200}\/usercallback$/;
/** Looker Studio reports run unattended for months, so its refresh tokens live much longer. */
const LOOKER_REFRESH_TTL_DAYS = 365;
const DEFAULT_REFRESH_TTL_DAYS = 30;

export function isBuiltInLookerClient(clientId: string | null | undefined): boolean {
  return clientId === LOOKER_STUDIO_CLIENT_ID;
}

export function refreshTtlDaysForClient(clientId: string): number {
  return isBuiltInLookerClient(clientId) ? LOOKER_REFRESH_TTL_DAYS : DEFAULT_REFRESH_TTL_DAYS;
}

export class McpOAuthRepository {
  constructor(private readonly db: Database) {}

  /** Idempotently registers built-in first-party clients (safe to call on every startup). */
  async ensureBuiltInClients(): Promise<void> {
    await this.db.query(
      `INSERT INTO mcp_oauth_clients (
        client_id, client_secret_hash, client_name, redirect_uris,
        grant_types, response_types, token_endpoint_auth_method
      ) VALUES ($1, NULL, $2, '[]'::jsonb, '["authorization_code","refresh_token"]'::jsonb, '["code"]'::jsonb, 'none')
      ON CONFLICT (client_id) DO UPDATE SET client_name = EXCLUDED.client_name`,
      [LOOKER_STUDIO_CLIENT_ID, LOOKER_STUDIO_CLIENT_NAME]
    );
  }

  /** True when the redirect URI is registered for this client (or matches a built-in client's pattern). */
  isRedirectUriAllowed(client: McpOAuthClientRecord, redirectUri: string): boolean {
    if (!redirectUri) return false;
    if (client.redirectUris.includes(redirectUri)) return true;
    if (isBuiltInLookerClient(client.clientId)) return APPS_SCRIPT_CALLBACK_RE.test(redirectUri);
    return false;
  }

  async registerClient(input: {
    clientName: string;
    redirectUris: string[];
    grantTypes?: string[];
    responseTypes?: string[];
    tokenEndpointAuthMethod?: string;
  }): Promise<{ client: McpOAuthClientRecord; clientSecret?: string }> {
    const clientId = createId('mcpc');
    const authMethod =
      input.tokenEndpointAuthMethod === 'client_secret_post' ||
      input.tokenEndpointAuthMethod === 'client_secret_basic'
        ? input.tokenEndpointAuthMethod
        : 'none';

    let rawSecret: string | undefined;
    let secretHash: string | null = null;
    if (authMethod !== 'none') {
      rawSecret = generateSecureToken('mcps');
      secretHash = hashApiKey(rawSecret);
    }

    const grantTypes =
      input.grantTypes && input.grantTypes.length > 0
        ? input.grantTypes
        : ['authorization_code', 'refresh_token'];
    const responseTypes =
      input.responseTypes && input.responseTypes.length > 0 ? input.responseTypes : ['code'];

    await this.db.query(
      `INSERT INTO mcp_oauth_clients (
        client_id, client_secret_hash, client_name, redirect_uris,
        grant_types, response_types, token_endpoint_auth_method
      ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7)`,
      [
        clientId,
        secretHash,
        input.clientName.trim() || 'MCP Client',
        JSON.stringify(input.redirectUris),
        JSON.stringify(grantTypes),
        JSON.stringify(responseTypes),
        authMethod,
      ]
    );

    const client = await this.getClient(clientId);
    if (!client) throw new Error('Failed to load newly registered MCP OAuth client.');
    return { client, ...(rawSecret ? { clientSecret: rawSecret } : {}) };
  }

  async getClient(clientId: string): Promise<McpOAuthClientRecord | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM mcp_oauth_clients WHERE client_id = $1 LIMIT 1',
      [clientId]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      clientId: String(r.client_id),
      clientSecretHash: r.client_secret_hash ? String(r.client_secret_hash) : null,
      clientName: String(r.client_name || 'MCP Client'),
      redirectUris: Array.isArray(r.redirect_uris) ? (r.redirect_uris as string[]) : [],
      grantTypes: Array.isArray(r.grant_types) ? (r.grant_types as string[]) : ['authorization_code'],
      responseTypes: Array.isArray(r.response_types) ? (r.response_types as string[]) : ['code'],
      tokenEndpointAuthMethod: String(r.token_endpoint_auth_method || 'none'),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
    };
  }

  verifyClientSecret(client: McpOAuthClientRecord, suppliedSecret?: string | null): boolean {
    if (client.tokenEndpointAuthMethod === 'none' || !client.clientSecretHash) {
      return true;
    }
    if (!suppliedSecret) return false;
    const computed = hashApiKey(suppliedSecret);
    const a = Buffer.from(computed);
    const b = Buffer.from(client.clientSecretHash);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async createAuthorizationCode(input: {
    clientId: string;
    userId: string | null;
    workspaceId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod?: string;
    scope: string;
    allowedClients?: string[];
    resource?: string | null;
    ttlMinutes?: number;
  }): Promise<string> {
    const rawCode = generateSecureToken('mcpcode');
    const codeHash = hashApiKey(rawCode);
    const expiresAt = new Date(Date.now() + (input.ttlMinutes ?? 10) * 60 * 1000);

    await this.db.query(
      `INSERT INTO mcp_oauth_codes (
        code_hash, client_id, user_id, workspace_id, redirect_uri,
        code_challenge, code_challenge_method, scope, allowed_clients, resource, expires_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
      [
        codeHash,
        input.clientId,
        input.userId,
        input.workspaceId,
        input.redirectUri,
        input.codeChallenge,
        input.codeChallengeMethod || 'S256',
        input.scope,
        JSON.stringify(input.allowedClients || []),
        input.resource || null,
        expiresAt,
      ]
    );
    return rawCode;
  }

  async consumeAuthorizationCode(rawCode: string): Promise<McpOAuthCodeRecord | null> {
    if (!rawCode) return null;
    const codeHash = hashApiKey(rawCode);
    const res = await this.db.query<Record<string, unknown>>(
      `UPDATE mcp_oauth_codes
       SET used_at = NOW()
       WHERE code_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING *`,
      [codeHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      codeHash: String(r.code_hash),
      clientId: String(r.client_id),
      userId: r.user_id ? String(r.user_id) : null,
      workspaceId: String(r.workspace_id),
      redirectUri: String(r.redirect_uri),
      codeChallenge: String(r.code_challenge),
      codeChallengeMethod: String(r.code_challenge_method || 'S256'),
      scope: String(r.scope || 'mcp:read'),
      allowedClients: Array.isArray(r.allowed_clients) ? (r.allowed_clients as string[]) : [],
      resource: r.resource ? String(r.resource) : null,
      expiresAt: toIso(r.expires_at) || new Date().toISOString(),
      usedAt: toIso(r.used_at),
    };
  }

  async issueTokens(input: {
    clientId: string;
    clientName: string;
    userId: string | null;
    workspaceId: string;
    scope: string;
    allowedClients?: string[];
    accessTtlSeconds?: number;
    refreshTtlDays?: number;
  }): Promise<{
    id: string;
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    scope: string;
  }> {
    const id = createId('mcptok');
    const accessTtlSeconds =
      input.accessTtlSeconds ?? (isBuiltInLookerClient(input.clientId) ? 86_400 : 3_600);
    const refreshTtlDays = input.refreshTtlDays ?? refreshTtlDaysForClient(input.clientId);
    const accessToken = generateSecureToken('uno_oat');
    const refreshToken = generateSecureToken('uno_ort');
    const accessHash = hashApiKey(accessToken);
    const refreshHash = hashApiKey(refreshToken);
    const accessExpiresAt = new Date(Date.now() + accessTtlSeconds * 1000);
    const refreshExpiresAt = new Date(Date.now() + refreshTtlDays * 86400 * 1000);

    await this.db.query(
      `INSERT INTO mcp_oauth_tokens (
        id, client_id, client_name, user_id, workspace_id,
        access_token_hash, refresh_token_hash, scope, allowed_clients,
        access_expires_at, refresh_expires_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)`,
      [
        id,
        input.clientId,
        input.clientName,
        input.userId,
        input.workspaceId,
        accessHash,
        refreshHash,
        input.scope,
        JSON.stringify(input.allowedClients || []),
        accessExpiresAt,
        refreshExpiresAt,
      ]
    );

    return {
      id,
      accessToken,
      refreshToken,
      expiresIn: accessTtlSeconds,
      scope: input.scope,
    };
  }

  async verifyAccessToken(rawToken: string): Promise<VerifiedApiKey | null> {
    if (!rawToken || !rawToken.startsWith('uno_oat_')) return null;
    const tokenHash = hashApiKey(rawToken);
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, workspace_id, user_id, scope, allowed_clients
       FROM mcp_oauth_tokens
       WHERE revoked_at IS NULL
         AND (
           (access_token_hash = $1 AND access_expires_at > NOW())
           OR (prev_access_token_hash = $1 AND prev_access_expires_at > NOW())
         )
       LIMIT 1`,
      [tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;

    const workspaceId = String(r.workspace_id);
    const userId = r.user_id ? String(r.user_id) : null;
    const scopeParts = String(r.scope || 'mcp:read')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let normalizedScopes = normalizeScopeList(scopeParts);
    let allowedClients = Array.isArray(r.allowed_clients)
      ? (r.allowed_clients as string[]).map(String).filter(Boolean)
      : [];

    // Re-check live workspace membership & role so removed or demoted users lose access immediately.
    if (userId) {
      const memRes = await this.db.query<{
        is_super_admin: boolean;
        role: string | null;
        client_scope: string | null;
      }>(
        `SELECT u.is_super_admin, m.role, m.client_scope
         FROM users u
         LEFT JOIN workspace_members m ON m.user_id = u.id AND m.workspace_id = $2
         WHERE u.id = $1
         LIMIT 1`,
        [userId, workspaceId]
      );
      const mem = memRes.rows[0];
      if (!mem) return null;
      if (!mem.is_super_admin) {
        if (!mem.role) return null;
        if (mem.role === 'viewer' || mem.role === 'client') {
          normalizedScopes = normalizedScopes.filter(
            (s) => s !== 'mcp:write' && s !== 'dashboards:write' && s !== 'sync:write' && s !== 'admin'
          );
        }
        if (mem.role === 'client') {
          if (!mem.client_scope) return null;
          allowedClients = [String(mem.client_scope)];
        }
      }
    }

    // Best-effort touch last_used_at
    await this.db
      .query('UPDATE mcp_oauth_tokens SET last_used_at = NOW() WHERE id = $1', [String(r.id)])
      .catch(() => {});

    return {
      id: String(r.id),
      workspaceId,
      scopes: normalizedScopes,
      allowedClients,
      allowedAccounts: [],
    };
  }

  async rotateRefreshToken(
    rawRefreshToken: string,
    clientId: string
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    scope: string;
  } | null> {
    if (!rawRefreshToken) return null;
    const refreshHash = hashApiKey(rawRefreshToken);
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, client_id, client_name, user_id, workspace_id, scope, allowed_clients
       FROM mcp_oauth_tokens
       WHERE refresh_token_hash = $1
         AND client_id = $2
         AND revoked_at IS NULL
         AND (refresh_expires_at IS NULL OR refresh_expires_at > NOW())
       LIMIT 1`,
      [refreshHash, clientId]
    );
    const r = res.rows[0];
    if (!r) return null;

    // Verify user is still an active member (or super admin) before issuing refreshed tokens.
    const userId = r.user_id ? String(r.user_id) : null;
    const workspaceId = String(r.workspace_id);
    if (userId) {
      const memRes = await this.db.query<{ is_super_admin: boolean; role: string | null }>(
        `SELECT u.is_super_admin, m.role
         FROM users u
         LEFT JOIN workspace_members m ON m.user_id = u.id AND m.workspace_id = $2
         WHERE u.id = $1
         LIMIT 1`,
        [userId, workspaceId]
      );
      const mem = memRes.rows[0];
      if (!mem || (!mem.is_super_admin && !mem.role)) {
        return null;
      }
    }

    const isLooker = isBuiltInLookerClient(String(r.client_id));
    const accessTtlSeconds = isLooker ? 86_400 : 3_600;
    const refreshTtlDays = refreshTtlDaysForClient(String(r.client_id));
    const newAccessToken = generateSecureToken('uno_oat');
    const returnedRefreshToken = isLooker ? rawRefreshToken : generateSecureToken('uno_ort');
    const accessExpiresAt = new Date(Date.now() + accessTtlSeconds * 1000);
    const refreshExpiresAt = new Date(Date.now() + refreshTtlDays * 86400 * 1000);

    const updated = await this.db.query(
      `UPDATE mcp_oauth_tokens
       SET prev_access_token_hash = CASE WHEN $6 THEN access_token_hash ELSE NULL END,
           prev_access_expires_at = CASE WHEN $6 THEN LEAST(access_expires_at, NOW() + INTERVAL '2 minutes') ELSE NULL END,
           access_token_hash = $2,
           refresh_token_hash = $3,
           access_expires_at = $4,
           refresh_expires_at = $5,
           last_used_at = NOW()
       WHERE id = $1
         AND refresh_token_hash = $7
         AND revoked_at IS NULL`,
      [
        String(r.id),
        hashApiKey(newAccessToken),
        isLooker ? refreshHash : hashApiKey(returnedRefreshToken),
        accessExpiresAt,
        refreshExpiresAt,
        isLooker,
        refreshHash,
      ]
    );
    if (updated.rowCount === 0) return null;

    return {
      accessToken: newAccessToken,
      refreshToken: returnedRefreshToken,
      expiresIn: accessTtlSeconds,
      scope: String(r.scope || 'mcp:read'),
    };
  }

  async revokeByRawToken(rawToken: string): Promise<boolean> {
    if (!rawToken) return false;
    const hash = hashApiKey(rawToken);
    const res = await this.db.query(
      `UPDATE mcp_oauth_tokens
       SET revoked_at = NOW()
       WHERE (access_token_hash = $1 OR refresh_token_hash = $1) AND revoked_at IS NULL`,
      [hash]
    );
    return res.rowCount > 0;
  }

  async revokeConnectionById(id: string, workspaceId: string): Promise<boolean> {
    const res = await this.db.query(
      'UPDATE mcp_oauth_tokens SET revoked_at = NOW() WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL',
      [id, workspaceId]
    );
    return res.rowCount > 0;
  }

  async listActiveConnections(workspaceId: string): Promise<McpOAuthConnectionSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT t.id, t.client_id, t.client_name, t.workspace_id, t.user_id,
              t.scope, t.allowed_clients, t.last_used_at, t.created_at,
              t.access_expires_at, t.refresh_expires_at,
              u.name AS user_name, u.email AS user_email
       FROM mcp_oauth_tokens t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.workspace_id = $1
         AND t.revoked_at IS NULL
         AND (t.refresh_expires_at IS NULL OR t.refresh_expires_at > NOW() OR t.access_expires_at > NOW())
       ORDER BY COALESCE(t.last_used_at, t.created_at) DESC`,
      [workspaceId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      clientId: String(r.client_id),
      clientName: String(r.client_name || 'MCP Client'),
      workspaceId: String(r.workspace_id),
      userId: r.user_id ? String(r.user_id) : null,
      userName: r.user_name ? String(r.user_name) : null,
      userEmail: r.user_email ? String(r.user_email) : null,
      scopes: String(r.scope || 'mcp:read').split(/\s+/).filter(Boolean),
      allowedClients: Array.isArray(r.allowed_clients) ? (r.allowed_clients as string[]) : [],
      lastUsedAt: toIso(r.last_used_at),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      accessExpiresAt: toIso(r.access_expires_at) || new Date().toISOString(),
      refreshExpiresAt: toIso(r.refresh_expires_at),
    }));
  }
}
