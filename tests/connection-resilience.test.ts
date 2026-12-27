import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { AppConfig } from '../src/server/config.js';
import { createApp } from '../src/server/app.js';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import {
  computeTokenFingerprint,
  mergeOAuthTokenCredentials,
  Repository,
} from '../src/server/db/repository.js';
import { classifyConnectionError, computeRetryDelayMs } from '../src/server/services/connection-health.js';
import { metaAdsConnector } from '../src/server/connectors/meta-ads.js';
import { hubspotConnector } from '../src/server/connectors/hubspot.js';
import type { SyncEngine } from '../src/server/services/sync-engine.js';

const testConfig: AppConfig = {
  port: 0,
  appUrl: 'https://data.unomarketing.net',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'a'.repeat(64),
  adminPassword: null,
  allowLegacyAdmin: false,
  allowQueryApiKey: false,
  sessionTtlDays: 7,
  sessionIdleHours: 24,
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  email: {
    resendApiKey: null,
    fromEmail: 'UNO Data <noreply@unomarketing.net>',
  },
  oauth: {
    meta: { clientId: 'meta_client_id_test', clientSecret: 'meta_client_secret_test' },
    google: {},
    microsoftAds: { clientId: 'ms_client', clientSecret: 'ms_secret', developerToken: 'ms_dev' },
    tiktok: {},
    linkedin: {},
    linkedinOrganic: {},
    shopify: {},
    hubspot: {},
    salesforce: { loginUrl: 'https://login.salesforce.com' },
    pinterest: {},
    snapchat: {},
    reddit: {},
    amazonAds: {},
    adroll: {},
  },
};

describe('Connection Drop Resilience (Sprint 1)', () => {
  let db: Database;
  let repo: Repository;
  let app: ReturnType<typeof createApp>['app'];
  let syncEngine: SyncEngine;
  let wsAId: string;
  let wsBId: string;
  let cookieA: string[];
  let cookieB: string[];

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, testConfig.encryptionKey);
    const created = createApp(repo, testConfig);
    app = created.app;
    syncEngine = created.syncEngine;

    const userA = await repo.auth.createUser({
      email: 'owner-a@agency-a.com',
      name: 'Owner A',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    const wsA = await repo.auth.createWorkspace({ name: 'Agency A', ownerUserId: userA.id });
    wsAId = wsA.id;

    const userB = await repo.auth.createUser({
      email: 'owner-b@agency-b.com',
      name: 'Owner B',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    const wsB = await repo.auth.createWorkspace({ name: 'Agency B', ownerUserId: userB.id });
    wsBId = wsB.id;

    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner-a@agency-a.com', password: 'StrongPassword!123' });
    expect(loginA.status).toBe(200);
    cookieA = loginA.headers['set-cookie'];

    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner-b@agency-b.com', password: 'StrongPassword!123' });
    expect(loginB.status).toBe(200);
    cookieB = loginB.headers['set-cookie'];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    syncEngine.stopAllRetries();
  });

  afterAll(async () => {
    syncEngine.stopAllRetries();
    await db.close();
  });

  it('classifies auth drops vs transient blips vs permanent errors and computes exponential backoff', () => {
    expect(classifyConnectionError('invalid_grant: Token has been expired or revoked').kind).toBe('needs_reauth');
    expect(classifyConnectionError('HTTP 401 Unauthorized from API').kind).toBe('needs_reauth');
    expect(classifyConnectionError('OAuthException (code 190): Error validating access token').kind).toBe('needs_reauth');

    expect(classifyConnectionError('HTTP 429 Too Many Requests').kind).toBe('transient');
    expect(classifyConnectionError('503 Service Unavailable').kind).toBe('transient');
    expect(classifyConnectionError('Sync for Meta Ads timed out after 180s').kind).toBe('transient');

    expect(classifyConnectionError('Property 999999 was not found').kind).toBe('permanent');

    expect(computeRetryDelayMs(1)).toBe(5 * 60 * 1000);
    expect(computeRetryDelayMs(2)).toBe(20 * 60 * 1000);
    expect(computeRetryDelayMs(3)).toBe(60 * 60 * 1000);
    expect(computeRetryDelayMs(4)).toBe(0);
  });

  it('immediately persists rotated tokens, propagates to same-workspace siblings while preserving account IDs, and isolates other workspaces', async () => {
    const connA = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'microsoft_ads',
      name: 'MS Ads Client 1',
      authMode: 'oauth',
      accountId: 'ms_acct_1',
      accountName: 'Client 1',
      clientName: 'Client 1',
      credentials: { accessToken: 'ms_at_1', refreshToken: 'ms_rt_shared_v1', accountId: 'ms_acct_1' },
    });
    const connB = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'microsoft_ads',
      name: 'MS Ads Client 2',
      authMode: 'oauth',
      accountId: 'ms_acct_2',
      accountName: 'Client 2',
      clientName: 'Client 2',
      credentials: { accessToken: 'ms_at_1', refreshToken: 'ms_rt_shared_v1', accountId: 'ms_acct_2' },
    });
    const connOtherWs = await repo.createConnection({
      workspaceId: wsBId,
      connectorId: 'microsoft_ads',
      name: 'Other Tenant MS Ads',
      authMode: 'oauth',
      accountId: 'ms_acct_other',
      accountName: 'Other Tenant',
      credentials: { accessToken: 'ms_at_1', refreshToken: 'ms_rt_shared_v1', accountId: 'ms_acct_other' },
    });

    await repo.updateConnectionStatus(connB.id, 'needs_reauth', {
      lastError: 'invalid_grant',
      consecutiveFailures: 2,
    });

    const hooks = syncEngine.createTokenRefreshHooks(connA);
    await hooks.onCredentialsUpdated?.({
      ...connA.credentials,
      accessToken: 'ms_at_v2',
      refreshToken: 'ms_rt_shared_v2',
      expiresAt: Date.now() + 3600_000,
    });

    const reloadedA = await repo.getConnectionWithSecrets(connA.id, wsAId);
    const reloadedB = await repo.getConnectionWithSecrets(connB.id, wsAId);
    const reloadedOther = await repo.getConnectionWithSecrets(connOtherWs.id, wsBId);

    expect(reloadedA?.credentials.refreshToken).toBe('ms_rt_shared_v2');
    expect(reloadedA?.credentials.accountId).toBe('ms_acct_1');

    // Sibling received rotated token, kept its own accountId, and healed back to connected
    expect(reloadedB?.credentials.refreshToken).toBe('ms_rt_shared_v2');
    expect(reloadedB?.credentials.accessToken).toBe('ms_at_v2');
    expect(reloadedB?.credentials.accountId).toBe('ms_acct_2');
    expect(reloadedB?.status).toBe('connected');
    expect(reloadedB?.lastError).toBeNull();
    expect(reloadedB?.consecutiveFailures).toBe(0);

    // Other workspace MUST NOT be affected
    expect(reloadedOther?.credentials.refreshToken).toBe('ms_rt_shared_v1');

    // Verify helper behavior directly
    expect(computeTokenFingerprint({ refreshToken: 'abc' })).toBeTruthy();
    const merged = mergeOAuthTokenCredentials(
      { accountId: 'keep_me', accessToken: 'old' },
      { accountId: 'wrong_overwrite', accessToken: 'new', expiresAt: 12345 }
    );
    expect(merged.accountId).toBe('keep_me');
    expect(merged.accessToken).toBe('new');
    expect(merged.expiresAt).toBe(12345);
  });

  it('performs 1-click in-place OAuth reconnect without creating duplicate connections and heals cloned siblings', async () => {
    const conn1 = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'meta_ads',
      name: 'Meta — Acme',
      authMode: 'oauth',
      accountId: 'act_111',
      accountName: 'Acme Ad Account',
      clientName: 'Acme',
      credentials: { accessToken: 'meta_expired_tok', accountId: 'act_111', expiresAt: Date.now() - 1000 },
    });
    const conn2Sibling = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'meta_ads',
      name: 'Meta — Beta',
      authMode: 'oauth',
      accountId: 'act_222',
      accountName: 'Beta Ad Account',
      clientName: 'Beta',
      credentials: { accessToken: 'meta_expired_tok', accountId: 'act_222', expiresAt: Date.now() - 1000 },
    });
    const conn3Unrelated = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'meta_ads',
      name: 'Meta — Different Login',
      authMode: 'oauth',
      accountId: 'act_333',
      accountName: 'Unrelated',
      credentials: { accessToken: 'meta_different_tok', accountId: 'act_333' },
    });

    await repo.updateConnectionStatus(conn1.id, 'needs_reauth', { lastError: 'OAuthException (code 190)' });
    await repo.updateConnectionStatus(conn2Sibling.id, 'needs_reauth', { lastError: 'OAuthException (code 190)' });

    // Cross-tenant attempt from Workspace B to reconnect Workspace A's connection must be 404
    const crossTenantRes = await request(app)
      .get(`/api/connections/oauth/meta_ads/start?mode=json&reconnectConnectionId=${conn1.id}`)
      .set('Cookie', cookieB);
    expect(crossTenantRes.status).toBe(404);

    // Owner A initiates in-place reconnect
    const startRes = await request(app)
      .get(`/api/connections/oauth/meta_ads/start?mode=json&reconnectConnectionId=${conn1.id}`)
      .set('Cookie', cookieA);
    expect(startRes.status).toBe(200);
    const state = new URL(startRes.body.url).searchParams.get('state');
    expect(state).toBeTruthy();

    vi.spyOn(metaAdsConnector, 'exchangeOAuthCode').mockResolvedValue({
      name: 'Meta Ads — Primary',
      accountId: 'act_999_ignored_on_reconnect',
      accountName: 'Primary',
      currency: 'USD',
      credentials: {
        accessToken: 'meta_fresh_60d_tok',
        accountId: 'act_999_ignored_on_reconnect',
        expiresAt: Date.now() + 60 * 86_400_000,
      },
    });
    vi.spyOn(metaAdsConnector, 'fetchMetrics').mockResolvedValue({ rows: [] });

    const cbRes = await request(app).get(`/api/connections/oauth/meta_ads/callback?code=fake_code&state=${state}`);
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.location).toContain('oauth_reconnected=');
    expect(cbRes.headers.location).toContain('healed=1');

    // Still exactly 3 meta_ads connections in Workspace A (no duplicate created!)
    const allMeta = (await repo.listConnections(wsAId)).filter((c) => c.connectorId === 'meta_ads');
    expect(allMeta).toHaveLength(3);

    const after1 = await repo.getConnectionWithSecrets(conn1.id, wsAId);
    const after2 = await repo.getConnectionWithSecrets(conn2Sibling.id, wsAId);
    const after3 = await repo.getConnectionWithSecrets(conn3Unrelated.id, wsAId);

    expect(after1?.credentials.accessToken).toBe('meta_fresh_60d_tok');
    expect(after1?.credentials.accountId).toBe('act_111');
    expect(after1?.clientName).toBe('Acme');
    expect(after1?.status).not.toBe('needs_reauth');

    expect(after2?.credentials.accessToken).toBe('meta_fresh_60d_tok');
    expect(after2?.credentials.accountId).toBe('act_222');
    expect(after2?.clientName).toBe('Beta');
    expect(after2?.status).not.toBe('needs_reauth');

    expect(after3?.credentials.accessToken).toBe('meta_different_tok');
  });

  it('marks needs_reauth on auth errors and schedules exponential backoff on transient 429/503 errors', async () => {
    const conn = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'hubspot',
      name: 'HubSpot Resilience Test',
      authMode: 'oauth',
      accountId: 'portal_1',
      accountName: 'Portal 1',
      credentials: { accessToken: 'hs_tok' },
    });

    // 1st transient 429 blip -> soft connected + nextRetryAt ~5m + consecutiveFailures = 1
    vi.spyOn(hubspotConnector, 'fetchMetrics').mockRejectedValueOnce(new Error('HTTP 429 Too Many Requests'));
    await expect(syncEngine.syncConnection(conn.id, { trigger: 'schedule' })).rejects.toThrow(/429/);

    let current = await repo.getConnectionWithSecrets(conn.id, wsAId);
    expect(current?.status).toBe('connected');
    expect(current?.consecutiveFailures).toBe(1);
    expect(current?.nextRetryAt).toBeTruthy();

    // 2nd consecutive transient blip -> status flips to error + consecutiveFailures = 2 + nextRetryAt ~20m
    vi.spyOn(hubspotConnector, 'fetchMetrics').mockRejectedValueOnce(new Error('503 Service Unavailable'));
    await expect(syncEngine.syncConnection(conn.id, { trigger: 'schedule' })).rejects.toThrow(/503/);

    current = await repo.getConnectionWithSecrets(conn.id, wsAId);
    expect(current?.status).toBe('error');
    expect(current?.consecutiveFailures).toBe(2);
    expect(current?.nextRetryAt).toBeTruthy();

    // Auth failure -> immediately flips to needs_reauth and clears nextRetryAt
    vi.spyOn(hubspotConnector, 'fetchMetrics').mockRejectedValueOnce(new Error('invalid_grant: refresh token revoked'));
    await expect(syncEngine.syncConnection(conn.id, { trigger: 'schedule' })).rejects.toThrow(/invalid_grant/);

    current = await repo.getConnectionWithSecrets(conn.id, wsAId);
    expect(current?.status).toBe('needs_reauth');
    expect(current?.nextRetryAt).toBeNull();
  });

  it('extracts tokenExpiresAt fallback and detects stale scheduled connections', async () => {
    const soonExp = Date.now() + 2 * 86_400_000;
    const conn = await repo.createConnection({
      workspaceId: wsBId,
      connectorId: 'apple_ads',
      name: 'Apple Ads Token Check',
      authMode: 'token',
      accountId: 'org_42',
      accountName: 'Org 42',
      credentials: { accessToken: 'apple_tok', tokenExpiresAt: soonExp },
    });

    const listed = await repo.listConnections(wsBId);
    const found = listed.find((c) => c.id === conn.id);
    expect(found?.tokenExpiresAt).toBe(soonExp);

    // Enable an all_sources schedule and backdate last_synced_at to 48 hours ago
    await repo.createSchedule({
      workspaceId: wsBId,
      name: 'Daily All Sources',
      targetType: 'all_sources',
      cronExpression: '0 6 * * *',
      lookbackDays: 7,
      enabled: true,
    });
    const staleDate = new Date(Date.now() - 48 * 3600_000);
    await repo.updateConnectionStatus(conn.id, 'connected', { lastSyncedAt: staleDate });

    const stale = await repo.listStaleScheduledConnections(wsBId, 36);
    expect(stale.some((s) => s.id === conn.id && s.hoursSinceSync >= 47)).toBe(true);
    expect(await repo.listWorkspaceAdminEmails(wsBId)).toContain('owner-b@agency-b.com');
  });
});
