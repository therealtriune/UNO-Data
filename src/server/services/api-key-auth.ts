import type { ApiKeyScope } from '../../shared/types.js';

export interface VerifiedApiKey {
  id: string;
  workspaceId: string;
  scopes: string[];
  allowedClients: string[];
  allowedAccounts: string[];
}

export type RequiredPermission =
  | 'metrics:read'
  | 'dashboards:read'
  | 'dashboards:write'
  | 'sync:write';

const SCOPE_GRANT_MAP: Record<string, ReadonlySet<RequiredPermission>> = {
  '*': new Set(['metrics:read', 'dashboards:read', 'dashboards:write', 'sync:write']),
  admin: new Set(['metrics:read', 'dashboards:read', 'dashboards:write', 'sync:write']),
  read: new Set(['metrics:read', 'dashboards:read']),
  'mcp:read': new Set(['metrics:read', 'dashboards:read']),
  'metrics:read': new Set(['metrics:read']),
  'dashboards:read': new Set(['dashboards:read']),
  'mcp:write': new Set(['dashboards:write', 'sync:write']),
  'dashboards:write': new Set(['dashboards:write']),
  'sync:write': new Set(['sync:write']),
};

export function hasApiKeyPermission(scopes: string[], required: RequiredPermission): boolean {
  for (const raw of scopes) {
    const scope = String(raw || '').trim().toLowerCase();
    const granted = SCOPE_GRANT_MAP[scope];
    if (granted?.has(required)) return true;
  }
  return false;
}

export function normalizeScopeList(scopes: string[] | undefined): ApiKeyScope[] {
  const valid = new Set([
    'read',
    'metrics:read',
    'dashboards:read',
    'dashboards:write',
    'sync:write',
    'mcp:read',
    'mcp:write',
    'admin',
    '*',
  ]);
  const cleaned = (scopes || [])
    .map((s) => String(s).trim().toLowerCase())
    .filter((s): s is ApiKeyScope => valid.has(s));
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : ['read'];
}

export function normalizeRestrictionList(items: string[] | undefined): string[] {
  if (!Array.isArray(items)) return [];
  return Array.from(
    new Set(
      items
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );
}

/**
 * Enforces an API key's allowedClients / allowedAccounts restrictions against a caller's requested filters.
 * Returns { ok: false, error } if the caller explicitly requests a client/account outside the key's scope.
 */
export function enforceApiKeyDataScope(
  key: VerifiedApiKey,
  requested: { clients?: string[]; accounts?: string[] }
): { ok: true; clients?: string[]; accounts?: string[] } | { ok: false; error: string } {
  let effectiveClients = requested.clients;
  let effectiveAccounts = requested.accounts;

  if (key.allowedClients.length > 0) {
    const allowedMap = new Map(key.allowedClients.map((c) => [c.toLowerCase(), c]));
    if (requested.clients && requested.clients.length > 0) {
      const matched: string[] = [];
      for (const reqClient of requested.clients) {
        const hit = allowedMap.get(reqClient.trim().toLowerCase());
        if (!hit) {
          return {
            ok: false,
            error: `API key is restricted to specific clients and cannot access client "${reqClient}".`,
          };
        }
        matched.push(hit);
      }
      effectiveClients = matched;
    } else {
      effectiveClients = [...key.allowedClients];
    }
  }

  if (key.allowedAccounts.length > 0) {
    const allowedMap = new Map(key.allowedAccounts.map((a) => [a.toLowerCase(), a]));
    if (requested.accounts && requested.accounts.length > 0) {
      const matched: string[] = [];
      for (const reqAcc of requested.accounts) {
        const hit = allowedMap.get(reqAcc.trim().toLowerCase());
        if (!hit) {
          return {
            ok: false,
            error: `API key is restricted to specific accounts and cannot access account "${reqAcc}".`,
          };
        }
        matched.push(hit);
      }
      effectiveAccounts = matched;
    } else {
      effectiveAccounts = [...key.allowedAccounts];
    }
  }

  return { ok: true, clients: effectiveClients, accounts: effectiveAccounts };
}

export function isRecordAllowedByKey(
  key: VerifiedApiKey,
  record: { clientName?: string | null; accountId?: string | null; accountName?: string | null }
): boolean {
  if (key.allowedClients.length > 0) {
    const allowed = new Set(key.allowedClients.map((c) => c.toLowerCase()));
    const client = (record.clientName || '').trim().toLowerCase();
    if (!client || !allowed.has(client)) return false;
  }
  if (key.allowedAccounts.length > 0) {
    const allowed = new Set(key.allowedAccounts.map((a) => a.toLowerCase()));
    const accId = (record.accountId || '').trim().toLowerCase();
    const accName = (record.accountName || '').trim().toLowerCase();
    if ((!accId || !allowed.has(accId)) && (!accName || !allowed.has(accName))) {
      return false;
    }
  }
  return true;
}

export function isDashboardAllowedByKey(
  key: VerifiedApiKey,
  dashboard: { clientScope?: string | null; accountScope?: string[] }
): boolean {
  if (key.allowedClients.length > 0) {
    const allowed = new Set(key.allowedClients.map((c) => c.toLowerCase()));
    const dashClient = (dashboard.clientScope || '').trim().toLowerCase();
    if (!dashClient || !allowed.has(dashClient)) return false;
  }
  if (key.allowedAccounts.length > 0) {
    const allowed = new Set(key.allowedAccounts.map((a) => a.toLowerCase()));
    const dashAccounts = (dashboard.accountScope || []).map((a) => a.trim().toLowerCase()).filter(Boolean);
    if (dashAccounts.length === 0 || !dashAccounts.every((a) => allowed.has(a))) {
      return false;
    }
  }
  return true;
}
