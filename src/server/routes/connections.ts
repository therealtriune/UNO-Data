import { Router } from 'express';
import { z } from 'zod';
import { CONNECTOR_DEFINITIONS, isConnectorComingSoon, isConnectorId } from '../../shared/connectors.js';
import type { ConnectorId } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import { mergeOAuthTokenCredentials, type Repository } from '../db/repository.js';
import { getConnectorAdapter } from '../connectors/registry.js';
import type { SyncEngine } from '../services/sync-engine.js';
import { requireNonClient, requireWriteAccess } from './auth.js';

const createManualSchema = z.object({
  connectorId: z.string(),
  name: z.string().min(1).max(120).optional(),
  authMode: z.enum(['token', 'demo']),
  accountId: z.string().optional(),
  accountName: z.string().optional(),
  clientName: z.string().max(120).optional(),
  includeBreakdowns: z.boolean().optional(),
  currency: z.string().max(8).optional(),
  lookbackDays: z.number().int().min(1).max(1095).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  syncNow: z.boolean().optional(),
  background: z.boolean().optional(),
});

export function createConnectionsRouter(
  repo: Repository,
  syncEngine: SyncEngine,
  config: AppConfig
): Router {
  const router = Router();
  let lastStaleSweepAt = 0;

  router.use((req, res, next) => {
    if (req.path.startsWith('/oauth/') && req.path.endsWith('/callback')) {
      return next();
    }
    return requireNonClient()(req, res, next);
  });

  router.get('/', async (req, res) => {
    const now = Date.now();
    if (now - lastStaleSweepAt > 20_000) {
      lastStaleSweepAt = now;
      await syncEngine.recoverStaleSyncs(5).catch(() => {});
    }
    const connections = (await repo.listConnections(req.auth?.workspaceId)).filter(
      (c) => !isConnectorComingSoon(c.connectorId)
    );
    res.json({ connections });
  });

  router.get('/grants', async (req, res) => {
    try {
      const grants = await repo.listOAuthGrants(req.auth?.workspaceId);
      return res.json({ grants });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/grants/:grantId', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const force = req.query.force === 'true';
      const result = await repo.deleteOAuthGrant(req.params.grantId, workspaceId, force);
      if (!result.deleted) {
        if (result.inUseCount > 0) {
          return res.status(409).json({
            error: `Auth profile is still linked to ${result.inUseCount} active connection(s). Remove those connections first or pass ?force=true.`,
            inUseCount: result.inUseCount,
          });
        }
        return res.status(404).json({ error: 'OAuth grant not found' });
      }
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.put('/reorder', requireWriteAccess(), async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]).filter(Boolean) : [];
      if (ids.length === 0) {
        return res.status(400).json({ error: 'ids array is required' });
      }
      await repo.reorderConnections(ids, req.auth?.workspaceId);
      const connections = await repo.listConnections(req.auth?.workspaceId);
      return res.json({ ok: true, connections });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/', requireWriteAccess(), async (req, res) => {
    try {
      const parsed = createManualSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid connection payload' });
      }
      const data = parsed.data;
      if (!isConnectorId(data.connectorId)) {
        return res.status(400).json({ error: `Unsupported connector: ${data.connectorId}` });
      }
      if (isConnectorComingSoon(data.connectorId)) {
        const soonDef = CONNECTOR_DEFINITIONS[data.connectorId];
        return res.status(400).json({ error: `${soonDef.name} is coming soon and is not currently available.` });
      }

      const workspaceId = req.auth?.workspaceId;
      const def = CONNECTOR_DEFINITIONS[data.connectorId];
      const creds = data.credentials || {};
      const rawStoreHost = creds.storeUrl
        ? String(creds.storeUrl)
            .trim()
            .replace(/^https?:\/\//i, '')
            .replace(/\/.*$/, '')
        : '';
      const derivedAccountId =
        data.accountId ||
        String(
          creds.accountId ||
            creds.businessUnitMid ||
            creds.siteId ||
            creds.siteUrl ||
            creds.customerId ||
            creds.propertyId ||
            creds.advertiserId ||
            creds.spreadsheetId ||
            creds.networkId ||
            creds.shopDomain ||
            rawStoreHost ||
            ''
        ) ||
        null;

      let conn = await repo.createConnection({
        workspaceId,
        connectorId: data.connectorId,
        name:
          data.name?.trim() ||
          (data.authMode === 'demo' ? `${def.name} (Sandbox Demo)` : `${def.name}${derivedAccountId ? ` — ${derivedAccountId}` : ''}`),
        authMode: data.authMode,
        accountId: derivedAccountId,
        accountName: data.accountName || derivedAccountId,
        clientName: data.clientName?.trim() || null,
        includeBreakdowns:
          data.includeBreakdowns !== undefined
            ? data.includeBreakdowns
            : data.connectorId === 'google_search_console' ||
              data.connectorId === 'siteimprove' ||
              data.connectorId === 'tiktok_organic',
        currency: data.currency || 'USD',
        lookbackDays: data.lookbackDays ?? def.defaultLookbackDays,
        credentials: creds,
      });

      // If no account/property ID was provided, attempt automatic discovery (e.g. GA4 / GSC Service Account / Siteimprove / SFMC / CTM / Sheets)
      if (!derivedAccountId && data.authMode === 'token') {
        const adapter = getConnectorAdapter(data.connectorId);
        if (adapter.discoverAccounts) {
          try {
            const discovered = await adapter.discoverAccounts({ connection: conn, config });
            if (discovered.length > 0) {
              const first = discovered[0];
              const credPatch: Record<string, unknown> =
                data.connectorId === 'ga4'
                  ? { propertyId: first.id }
                  : data.connectorId === 'google_search_console'
                  ? { siteUrl: first.id }
                  : data.connectorId === 'google_sheets_source'
                  ? { spreadsheetId: first.id }
                  : data.connectorId === 'dv360' || data.connectorId === 'the_trade_desk'
                  ? { advertiserId: first.id }
                  : data.connectorId === 'invoca'
                  ? { networkId: first.id }
                  : data.connectorId === 'siteimprove'
                  ? { siteId: first.id }
                  : data.connectorId === 'sfmc'
                  ? { businessUnitMid: first.id }
                  : data.connectorId === 'google_ads'
                  ? { customerId: first.id }
                  : { accountId: first.id };
              await repo.updateConnectionSettings(
                conn.id,
                {
                  name: data.name?.trim() ? undefined : `${def.shortName} — ${first.name}`,
                  accountId: first.id,
                  accountName: first.name,
                  credentials: credPatch,
                },
                workspaceId
              );
              const refreshed = await repo.getConnectionWithSecrets(conn.id, workspaceId);
              if (refreshed) conn = refreshed;
            }
          } catch {
            // User can grant access and click Select Account anytime
          }
        }
      }

      let syncResult: { runId: string; rowsProcessed: number } | null = null;
      let syncWarning: string | null = null;

      if (data.syncNow !== false) {
        if (data.background) {
          await repo.updateConnectionStatus(conn.id, 'syncing', { lastError: null });
          void syncEngine
            .syncConnection(conn.id, {
              trigger: 'manual',
              lookbackDays: data.authMode === 'demo' ? 90 : conn.lookbackDays,
            })
            .catch(() => {});
          const { credentials: _hidden, workspaceId: _ws, ...summary } = conn;
          return res.status(201).json({ connection: summary, queued: true });
        }
        try {
          syncResult = await syncEngine.syncConnection(conn.id, {
            trigger: 'manual',
            lookbackDays: data.authMode === 'demo' ? 90 : conn.lookbackDays,
          });
        } catch (err) {
          syncWarning = err instanceof Error ? err.message : String(err);
        }
      }

      const { credentials: _hidden, workspaceId: _ws, ...summary } = conn;
      return res.status(201).json({
        connection: summary,
        syncResult,
        syncWarning,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // One-click sandbox stack (Meta Ads, Google Ads, GA4, TikTok Ads, Shopify, HubSpot)
  router.post('/demo-suite', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const existing = await repo.listConnections(workspaceId);
      const existingByConnector = new Set(existing.map((c) => c.connectorId));
      const targets: ConnectorId[] = ['meta_ads', 'google_ads', 'ga4', 'tiktok_ads', 'shopify', 'hubspot'];
      let createdCount = 0;
      let totalRows = 0;

      for (const connectorId of targets) {
        if (existingByConnector.has(connectorId)) continue;
        const def = CONNECTOR_DEFINITIONS[connectorId];
        const conn = await repo.createConnection({
          workspaceId,
          connectorId,
          name: `${def.name} (Sandbox Demo)`,
          includeBreakdowns: Boolean(def.supportsBreakdowns),
          authMode: 'demo',
          lookbackDays: 90,
          credentials: { demo: true },
        });
        const sync = await syncEngine.syncConnection(conn.id, { trigger: 'manual', lookbackDays: 90 });
        createdCount += 1;
        totalRows += sync.rowsProcessed;
      }

      const connections = await repo.listConnections(workspaceId);
      res.json({ createdCount, totalRows, connections });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/sync-all', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const lookbackDays = req.body?.lookbackDays ? Number(req.body.lookbackDays) : undefined;
      if (req.body?.background === true) {
        const connections = await repo.listConnections(workspaceId);
        const count = await syncEngine.enqueueConnectionsSync(
          connections.map((c) => c.id),
          { trigger: 'manual', lookbackDays, concurrency: 4 }
        );
        return res.status(202).json({ queued: true, count });
      }
      const result = await syncEngine.syncAllConnections('manual', lookbackDays, workspaceId);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/sync', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const existing = await repo.getConnectionWithSecrets(req.params.id, workspaceId);
      if (!existing) {
        return res.status(404).json({ error: 'Connection not found' });
      }
      const lookbackDays = req.body?.lookbackDays ? Number(req.body.lookbackDays) : undefined;
      const dateFrom = typeof req.body?.dateFrom === 'string' ? req.body.dateFrom : undefined;
      const dateTo = typeof req.body?.dateTo === 'string' ? req.body.dateTo : undefined;
      if (req.body?.background) {
        await repo.updateConnectionStatus(req.params.id, 'syncing', { lastError: null });
        void syncEngine
          .syncConnection(req.params.id, { trigger: 'manual', lookbackDays, dateFrom, dateTo })
          .catch(() => {});
        return res.status(202).json({ queued: true });
      }
      const result = await syncEngine.syncConnection(req.params.id, {
        trigger: 'manual',
        lookbackDays,
        dateFrom,
        dateTo,
      });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/:id/accounts', async (req, res) => {
    try {
      const conn = await repo.getConnectionWithSecrets(req.params.id, req.auth?.workspaceId);
      if (!conn) return res.status(404).json({ error: 'Connection not found' });
      const adapter = getConnectorAdapter(conn.connectorId);
      if (!adapter.discoverAccounts) {
        return res.json({ accounts: [], supported: false });
      }
      const refreshHooks = syncEngine.createTokenRefreshHooks(conn);
      const accounts = await adapter.discoverAccounts({
        connection: conn,
        config,
        onCredentialsUpdated: refreshHooks.onCredentialsUpdated,
        withTokenRefreshLock: refreshHooks.withTokenRefreshLock,
      });
      return res.json({ accounts, supported: true });
    } catch (err) {
      return res.status(400).json({
        accounts: [],
        supported: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.patch('/:id', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const conn = await repo.getConnectionWithSecrets(req.params.id, workspaceId);
      if (!conn) return res.status(404).json({ error: 'Connection not found' });

      const body = (req.body || {}) as Record<string, unknown>;
      const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : undefined;
      const accountName = typeof body.accountName === 'string' ? body.accountName.trim() : undefined;
      const clientName = typeof body.clientName === 'string' ? body.clientName.trim() : undefined;
      const includeBreakdowns = typeof body.includeBreakdowns === 'boolean' ? body.includeBreakdowns : undefined;
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
      const lookbackDays = typeof body.lookbackDays === 'number' ? body.lookbackDays : undefined;
      const loginCustomerId = typeof body.loginCustomerId === 'string' ? body.loginCustomerId.trim() : undefined;

      const credPatch: Record<string, unknown> = {};
      if (accountId !== undefined) {
        if (conn.connectorId === 'ga4') credPatch.propertyId = accountId.replace(/^properties\//, '');
        else if (conn.connectorId === 'google_search_console') credPatch.siteUrl = accountId;
        else if (conn.connectorId === 'google_sheets_source') credPatch.spreadsheetId = accountId;
        else if (conn.connectorId === 'dv360' || conn.connectorId === 'the_trade_desk') credPatch.advertiserId = accountId;
        else if (conn.connectorId === 'invoca') credPatch.networkId = accountId;
        else if (conn.connectorId === 'siteimprove') credPatch.siteId = accountId;
        else if (conn.connectorId === 'sfmc') credPatch.businessUnitMid = accountId;
        else if (conn.connectorId === 'google_business_profile') credPatch.locationId = accountId.replace(/^locations\//, '');
        else if (conn.connectorId === 'youtube_analytics') credPatch.channelId = accountId;
        else if (conn.connectorId === 'meta_organic') credPatch.pageId = accountId;
        else if (conn.connectorId === 'amazon_ads') credPatch.profileId = accountId;
        else if (conn.connectorId === 'amazon_dsp') {
          if (accountId.includes('::')) {
            const [dspProfileId, dspAdvertiserId] = accountId.split('::');
            credPatch.profileId = dspProfileId?.trim() || '';
            credPatch.advertiserId = dspAdvertiserId?.trim() || '';
          } else {
            credPatch.profileId = '';
            credPatch.advertiserId = accountId;
          }
        } else if (conn.connectorId === 'apple_ads') credPatch.orgId = accountId;
        else if (conn.connectorId === 'adroll') credPatch.advertisableEid = accountId;
        else if (conn.connectorId === 'stackadapt') credPatch.advertiserId = accountId;
        else if (conn.connectorId === 'google_ads') credPatch.customerId = accountId;
        else if (conn.connectorId === 'tiktok_ads') credPatch.advertiserId = accountId;
        else if (conn.connectorId === 'shopify') credPatch.shopDomain = accountId;
        else credPatch.accountId = accountId;
      }
      if (loginCustomerId !== undefined) {
        credPatch.loginCustomerId = loginCustomerId;
      }

      const updated = await repo.updateConnectionSettings(
        conn.id,
        {
          name,
          accountId: accountId !== undefined ? accountId.replace(/^properties\//, '') : undefined,
          accountName,
          clientName,
          includeBreakdowns,
          lookbackDays,
          credentials: Object.keys(credPatch).length > 0 ? credPatch : undefined,
        },
        workspaceId
      );

      let syncResult: { runId: string; rowsProcessed: number } | null = null;
      let syncWarning: string | null = null;

      if (body.syncNow) {
        if (body.background) {
          await repo.updateConnectionStatus(conn.id, 'syncing', { lastError: null });
          void syncEngine.syncConnection(conn.id, { trigger: 'manual' }).catch(() => {});
          return res.json({ connection: updated, queued: true });
        }
        try {
          syncResult = await syncEngine.syncConnection(conn.id, { trigger: 'manual' });
        } catch (err) {
          syncWarning = err instanceof Error ? err.message : String(err);
        }
      }

      return res.json({ connection: updated, syncResult, syncWarning });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/clone-account', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const sourceConn = await repo.getConnectionWithSecrets(req.params.id, workspaceId);
      if (!sourceConn) return res.status(404).json({ error: 'Connection not found' });

      const body = (req.body || {}) as Record<string, unknown>;
      const rawAccountId = String(body.accountId || '').trim().replace(/^properties\//, '');
      if (!rawAccountId) {
        return res.status(400).json({ error: 'accountId is required' });
      }
      const accountName = String(body.accountName || rawAccountId).trim();
      const def = CONNECTOR_DEFINITIONS[sourceConn.connectorId];
      const name = String(body.name || `${def.shortName}: ${accountName}`).trim();

      // Prevent accidental duplicates for the same connector + accountId within this workspace
      const existing = await repo.listConnections(workspaceId);
      const duplicate = existing.find(
        (c) => c.connectorId === sourceConn.connectorId && c.accountId === rawAccountId
      );
      if (duplicate) {
        return res.status(200).json({ connection: duplicate, alreadyExists: true });
      }

      const nextCreds: Record<string, unknown> = { ...sourceConn.credentials };
      if (sourceConn.connectorId === 'ga4') nextCreds.propertyId = rawAccountId;
      else if (sourceConn.connectorId === 'google_search_console') nextCreds.siteUrl = rawAccountId;
      else if (sourceConn.connectorId === 'google_sheets_source') nextCreds.spreadsheetId = rawAccountId;
      else if (sourceConn.connectorId === 'dv360' || sourceConn.connectorId === 'the_trade_desk') nextCreds.advertiserId = rawAccountId;
      else if (sourceConn.connectorId === 'invoca') nextCreds.networkId = rawAccountId;
      else if (sourceConn.connectorId === 'siteimprove') nextCreds.siteId = rawAccountId;
      else if (sourceConn.connectorId === 'sfmc') nextCreds.businessUnitMid = rawAccountId;
      else if (sourceConn.connectorId === 'google_business_profile') nextCreds.locationId = rawAccountId.replace(/^locations\//, '');
      else if (sourceConn.connectorId === 'youtube_analytics') nextCreds.channelId = rawAccountId;
      else if (sourceConn.connectorId === 'meta_organic') nextCreds.pageId = rawAccountId;
      else if (sourceConn.connectorId === 'amazon_ads') nextCreds.profileId = rawAccountId;
      else if (sourceConn.connectorId === 'google_ads') {
        nextCreds.customerId = rawAccountId;
        if (typeof body.loginCustomerId === 'string' && body.loginCustomerId.trim()) {
          nextCreds.loginCustomerId = body.loginCustomerId.trim();
        }
      } else if (sourceConn.connectorId === 'tiktok_ads') nextCreds.advertiserId = rawAccountId;
      else if (sourceConn.connectorId === 'shopify') nextCreds.shopDomain = rawAccountId;
      else nextCreds.accountId = rawAccountId;

      const sharedGrantId =
        sourceConn.authMode === 'oauth'
          ? await repo.ensureOAuthGrantForConnection(sourceConn)
          : sourceConn.oauthGrantId ?? null;

      const created = await repo.createConnection({
        workspaceId,
        connectorId: sourceConn.connectorId,
        name,
        authMode: sourceConn.authMode,
        oauthGrantId: sharedGrantId,
        accountId: rawAccountId,
        accountName,
        clientName: typeof body.clientName === 'string' ? body.clientName.trim() || null : sourceConn.clientName ?? null,
        includeBreakdowns: sourceConn.includeBreakdowns,
        currency: sourceConn.currency,
        lookbackDays: sourceConn.lookbackDays,
        credentials: nextCreds,
      });

      const { credentials: _hidden, workspaceId: _ws, ...summary } = created;
      if (body.background !== false) {
        await repo.updateConnectionStatus(created.id, 'syncing', { lastError: null });
        void syncEngine.syncConnection(created.id, { trigger: 'manual' }).catch(() => {});
        return res.status(201).json({ connection: summary, queued: true });
      }

      let syncResult: { runId: string; rowsProcessed: number } | null = null;
      let syncWarning: string | null = null;
      try {
        syncResult = await syncEngine.syncConnection(created.id, { trigger: 'manual' });
      } catch (err) {
        syncWarning = err instanceof Error ? err.message : String(err);
      }

      return res.status(201).json({ connection: summary, syncResult, syncWarning });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/clone-bulk', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const sourceConn = await repo.getConnectionWithSecrets(req.params.id, workspaceId);
      if (!sourceConn) return res.status(404).json({ error: 'Connection not found' });

      const items = Array.isArray(req.body?.accounts)
        ? (req.body.accounts as Array<{ accountId?: string; accountName?: string; name?: string; loginCustomerId?: string }>)
        : [];
      if (items.length === 0) {
        return res.status(400).json({ error: 'No accounts provided.' });
      }

      const existing = await repo.listConnections(workspaceId);
      const existingAccountIds = new Set(
        existing.filter((c) => c.connectorId === sourceConn.connectorId && c.accountId).map((c) => c.accountId)
      );

      const def = CONNECTOR_DEFINITIONS[sourceConn.connectorId];
      const sharedGrantId =
        sourceConn.authMode === 'oauth'
          ? await repo.ensureOAuthGrantForConnection(sourceConn)
          : sourceConn.oauthGrantId ?? null;
      const createdIds: string[] = [];

      for (const item of items) {
        const rawAccountId = String(item.accountId || '').trim().replace(/^properties\//, '');
        if (!rawAccountId || existingAccountIds.has(rawAccountId)) continue;
        existingAccountIds.add(rawAccountId);

        const accountName = String(item.accountName || rawAccountId).trim();
        const name = String(item.name || `${def.shortName}: ${accountName}`).trim();
        const nextCreds: Record<string, unknown> = { ...sourceConn.credentials };
        if (sourceConn.connectorId === 'ga4') nextCreds.propertyId = rawAccountId;
        else if (sourceConn.connectorId === 'google_search_console') nextCreds.siteUrl = rawAccountId;
        else if (sourceConn.connectorId === 'google_sheets_source') nextCreds.spreadsheetId = rawAccountId;
        else if (sourceConn.connectorId === 'dv360' || sourceConn.connectorId === 'the_trade_desk') nextCreds.advertiserId = rawAccountId;
        else if (sourceConn.connectorId === 'invoca') nextCreds.networkId = rawAccountId;
        else if (sourceConn.connectorId === 'siteimprove') nextCreds.siteId = rawAccountId;
        else if (sourceConn.connectorId === 'sfmc') nextCreds.businessUnitMid = rawAccountId;
        else if (sourceConn.connectorId === 'google_business_profile') nextCreds.locationId = rawAccountId.replace(/^locations\//, '');
        else if (sourceConn.connectorId === 'youtube_analytics') nextCreds.channelId = rawAccountId;
        else if (sourceConn.connectorId === 'meta_organic') nextCreds.pageId = rawAccountId;
        else if (sourceConn.connectorId === 'amazon_ads') nextCreds.profileId = rawAccountId;
        else if (sourceConn.connectorId === 'google_ads') {
          nextCreds.customerId = rawAccountId;
          if (typeof item.loginCustomerId === 'string' && item.loginCustomerId.trim()) {
            nextCreds.loginCustomerId = item.loginCustomerId.trim();
          }
        } else if (sourceConn.connectorId === 'tiktok_ads') nextCreds.advertiserId = rawAccountId;
        else if (sourceConn.connectorId === 'shopify') nextCreds.shopDomain = rawAccountId;
        else nextCreds.accountId = rawAccountId;

        const created = await repo.createConnection({
          workspaceId,
          connectorId: sourceConn.connectorId,
          name,
          authMode: sourceConn.authMode,
          oauthGrantId: sharedGrantId,
          accountId: rawAccountId,
          accountName,
          clientName: sourceConn.clientName ?? null,
          includeBreakdowns: sourceConn.includeBreakdowns,
          currency: sourceConn.currency,
          lookbackDays: sourceConn.lookbackDays,
          credentials: nextCreds,
        });
        createdIds.push(created.id);
      }

      // Background worker queue with concurrency = 2 to respect platform rate limits
      await syncEngine.enqueueConnectionsSync(createdIds, { trigger: 'manual', concurrency: 2 });

      return res.status(201).json({ addedCount: createdIds.length, oauthGrantId: sharedGrantId, queued: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/:id', requireWriteAccess(), async (req, res) => {
    const deleted = await repo.deleteConnection(req.params.id, req.auth?.workspaceId);
    if (!deleted) return res.status(404).json({ error: 'Connection not found' });
    return res.json({ ok: true });
  });

  // OAuth Start (supports initial connect OR 1-click in-place reconnect via ?reconnectGrantId or ?reconnectConnectionId)
  router.get('/oauth/:connector/start', requireWriteAccess(), async (req, res) => {
    try {
      const connectorId = req.params.connector;
      if (!isConnectorId(connectorId)) {
        return res.status(400).json({ error: `Unsupported connector: ${connectorId}` });
      }
      if (isConnectorComingSoon(connectorId)) {
        const soonDef = CONNECTOR_DEFINITIONS[connectorId];
        return res.status(400).json({ error: `${soonDef.name} is coming soon and is not currently available.` });
      }
      const adapter = getConnectorAdapter(connectorId);
      if (!adapter.getOAuthUrl) {
        return res.status(400).json({ error: `${connectorId} does not support OAuth; use API token authentication.` });
      }

      const metadata: Record<string, unknown> = {};
      if (typeof req.query.shopDomain === 'string' && req.query.shopDomain.trim()) {
        metadata.shopDomain = req.query.shopDomain.trim();
      }
      if (typeof req.query.spreadsheetId === 'string' && req.query.spreadsheetId.trim()) {
        metadata.spreadsheetId = req.query.spreadsheetId.trim();
      }
      if (typeof req.query.sheetRange === 'string' && req.query.sheetRange.trim()) {
        metadata.sheetRange = req.query.sheetRange.trim();
      }

      const reconnectGrantId =
        typeof req.query.reconnectGrantId === 'string' ? req.query.reconnectGrantId.trim() : '';
      if (reconnectGrantId) {
        const grant = await repo.getOAuthGrantWithTokens(reconnectGrantId, req.auth?.workspaceId);
        if (!grant) {
          return res.status(404).json({ error: 'OAuth auth profile was not found in this workspace.' });
        }
        if (grant.connectorId !== connectorId) {
          return res.status(400).json({
            error: `OAuth auth profile ${reconnectGrantId} belongs to ${grant.connectorId}, not ${connectorId}.`,
          });
        }
        metadata.reconnectGrantId = grant.id;
      }

      const reconnectConnectionId =
        typeof req.query.reconnectConnectionId === 'string' ? req.query.reconnectConnectionId.trim() : '';
      if (reconnectConnectionId) {
        const existing = await repo.getConnectionWithSecrets(reconnectConnectionId, req.auth?.workspaceId);
        if (!existing) {
          return res.status(404).json({ error: 'Connection to reconnect was not found in this workspace.' });
        }
        if (existing.connectorId !== connectorId) {
          return res.status(400).json({
            error: `Connection ${reconnectConnectionId} belongs to ${existing.connectorId}, not ${connectorId}.`,
          });
        }
        metadata.reconnectConnectionId = existing.id;
        metadata.propagateSiblings = req.query.propagateSiblings !== 'false';
        if (existing.oauthGrantId && !metadata.reconnectGrantId) {
          metadata.reconnectGrantId = existing.oauthGrantId;
        }
        if (!metadata.shopDomain && typeof existing.credentials.shopDomain === 'string' && existing.credentials.shopDomain.trim()) {
          metadata.shopDomain = existing.credentials.shopDomain.trim();
        }
      }

      const state = await repo.createOAuthState(connectorId, metadata, req.auth?.workspaceId);
      const redirectUri = `${config.appUrl}/api/connections/oauth/${connectorId}/callback`;
      const url = adapter.getOAuthUrl({ config, state, redirectUri, metadata });

      if (req.query.mode === 'json') {
        return res.json({ url, redirectUri });
      }
      return res.redirect(url);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // OAuth Callback
  router.get('/oauth/:connector/callback', async (req, res) => {
    const connectorId = req.params.connector;
    try {
      if (isConnectorComingSoon(connectorId)) {
        const soonDef = CONNECTOR_DEFINITIONS[connectorId as ConnectorId];
        return res.redirect(`/sources?oauth_error=${encodeURIComponent(`${soonDef.name} is coming soon and is not currently available.`)}`);
      }
      const code = String(req.query.code || req.query.auth_code || '');
      const state = String(req.query.state || '');
      if (!code || !state) {
        return res.redirect(`/sources?oauth_error=${encodeURIComponent('Missing OAuth code or state')}`);
      }

      const stateRecord = await repo.consumeOAuthState(state);
      if (!stateRecord || stateRecord.connectorId !== connectorId) {
        return res.redirect(`/sources?oauth_error=${encodeURIComponent('OAuth state expired or invalid')}`);
      }

      const adapter = getConnectorAdapter(stateRecord.connectorId);
      if (!adapter.exchangeOAuthCode) {
        return res.redirect(`/sources?oauth_error=${encodeURIComponent('Connector does not support OAuth callback')}`);
      }

      const redirectUri = `${config.appUrl}/api/connections/oauth/${connectorId}/callback`;
      const exchanged = await adapter.exchangeOAuthCode({
        config,
        code,
        redirectUri,
        metadata: stateRecord.metadata,
      });

      const reconnectGrantId =
        typeof stateRecord.metadata?.reconnectGrantId === 'string'
          ? stateRecord.metadata.reconnectGrantId.trim()
          : '';
      const reconnectConnectionId =
        typeof stateRecord.metadata?.reconnectConnectionId === 'string'
          ? stateRecord.metadata.reconnectConnectionId.trim()
          : '';

      if (reconnectGrantId) {
        const grant = await repo.getOAuthGrantWithTokens(reconnectGrantId, stateRecord.workspaceId);
        if (grant && grant.connectorId === stateRecord.connectorId) {
          const previousGrantTokens = { ...grant.tokens };
          const { healedConnectionIds } = await repo.updateOAuthGrantTokens(grant.id, exchanged.credentials, {
            workspaceId: stateRecord.workspaceId,
            healLinkedConnections: true,
          });
          // Also adopt & heal any legacy unlinked connections (e.g. previously single-cloned) that shared this token
          await repo
            .propagateSiblingCredentials({
              workspaceId: stateRecord.workspaceId,
              connectorId: stateRecord.connectorId,
              previousCredentials: previousGrantTokens,
              nextCredentials: exchanged.credentials,
              attachGrantId: grant.id,
            })
            .catch(() => {});
          const linkedIds = await repo.listConnectionIdsByGrant(grant.id, stateRecord.workspaceId);
          for (const cid of linkedIds) {
            syncEngine.cancelScheduledRetry(cid);
          }
          if (linkedIds.length > 0) {
            void syncEngine
              .enqueueConnectionsSync(linkedIds, { trigger: 'manual', concurrency: 2 })
              .catch(() => {});
          }
          const siblingCount = Math.max(0, (linkedIds.length > 1 ? linkedIds.length - 1 : healedConnectionIds.length));
          return res.redirect(
            `/sources?oauth_reconnected=${encodeURIComponent(grant.label || exchanged.name)}&healed=${siblingCount}`
          );
        }
      }

      if (reconnectConnectionId) {
        const existing = await repo.getConnectionWithSecrets(reconnectConnectionId, stateRecord.workspaceId);
        if (existing && existing.connectorId === stateRecord.connectorId) {
          const previousCredentials = { ...existing.credentials };
          const mergedCredentials = mergeOAuthTokenCredentials(previousCredentials, exchanged.credentials);
          await repo.updateConnectionCredentials(existing.id, mergedCredentials);
          syncEngine.cancelScheduledRetry(existing.id);
          await repo.updateConnectionStatus(existing.id, 'connected', {
            lastError: null,
            consecutiveFailures: 0,
            nextRetryAt: null,
          });

          let healedIds: string[] = [];
          if (stateRecord.metadata?.propagateSiblings !== false) {
            const prop = await repo.propagateSiblingCredentials({
              workspaceId: stateRecord.workspaceId,
              connectorId: stateRecord.connectorId,
              sourceConnectionId: existing.id,
              previousCredentials,
              nextCredentials: mergedCredentials,
            });
            healedIds = prop.updatedIds;
            for (const sibId of healedIds) {
              syncEngine.cancelScheduledRetry(sibId);
            }
          }

          // Promote legacy connection (and its siblings) to a shared oauth_grant automatically
          const refreshedConn = await repo.getConnectionWithSecrets(existing.id, stateRecord.workspaceId);
          if (refreshedConn && !refreshedConn.oauthGrantId) {
            await repo.ensureOAuthGrantForConnection(refreshedConn).catch(() => {});
          }

          void syncEngine
            .enqueueConnectionsSync([existing.id, ...healedIds], { trigger: 'manual', concurrency: 2 })
            .catch(() => {});

          return res.redirect(
            `/sources?oauth_reconnected=${encodeURIComponent(existing.name)}&healed=${healedIds.length}`
          );
        }
      }

      const def = CONNECTOR_DEFINITIONS[stateRecord.connectorId];
      const grant = await repo.createOAuthGrant({
        workspaceId: stateRecord.workspaceId,
        connectorId: stateRecord.connectorId,
        label: exchanged.name,
        accountHint: exchanged.accountName || exchanged.accountId || null,
        credentials: exchanged.credentials,
      });
      const conn = await repo.createConnection({
        workspaceId: stateRecord.workspaceId,
        connectorId: stateRecord.connectorId,
        name: exchanged.name,
        authMode: 'oauth',
        oauthGrantId: grant.id,
        accountId: exchanged.accountId,
        accountName: exchanged.accountName,
        currency: exchanged.currency || 'USD',
        lookbackDays: def.defaultLookbackDays,
        credentials: exchanged.credentials,
      });

      // Kick off initial sync asynchronously so redirect is instant (skip if Google Sheets user hasn't pasted a Sheet URL yet)
      if (!(stateRecord.connectorId === 'google_sheets_source' && !exchanged.accountId)) {
        void syncEngine.syncConnection(conn.id, { trigger: 'oauth_initial' }).catch(() => {});
      }

      return res.redirect(`/sources?oauth_connected=${encodeURIComponent(conn.name)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.redirect(`/sources?oauth_error=${encodeURIComponent(msg)}`);
    }
  });

  return router;
}
