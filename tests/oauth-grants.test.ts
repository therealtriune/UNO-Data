import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { AppConfig } from '../src/server/config.js';
import { createApp } from '../src/server/app.js';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { extractOAuthTokensOnly, Repository } from '../src/server/db/repository.js';
import { metaAdsConnector } from '../src/server/connectors/meta-ads.js';
import type { SyncEngine } from '../src/server/services/sync-engine.js';

const testConfig: AppConfig = {
  port: 0,
  appUrl: 'https://data.unomarketing.net',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'b'.repeat(64),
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
    meta: { clientId: 'meta_id', clientSecret: 'meta_secret' },
    google: {},
    microsoftAds: { clientId: 'ms_id', clientSecret: 'ms_secret', developerToken: 'ms_dev' },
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

describe('Sprint 2 — Shared OAuth Grants (Auth Profiles)', () => {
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
      email: 'grants-a@agency.com',
      name: 'Grants Owner A',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    wsAId = (await repo.auth.createWorkspace({ name: 'Agency Grants A', ownerUserId: userA.id })).id;

    const userB = await repo.auth.createUser({
      email: 'grants-b@agency.com',
      name: 'Grants Owner B',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    wsBId = (await repo.auth.createWorkspace({ name: 'Agency Grants B', ownerUserId: userB.id })).id;

    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'grants-a@agency.com', password: 'StrongPassword!123' });
    expect(loginA.status).toBe(200);
    cookieA = loginA.headers['set-cookie'];

    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: 'grants-b@agency.com', password: 'StrongPassword!123' });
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

  it('extracts only OAuth token fields and never stores account IDs inside oauth_grants', () => {
    const tokens = extractOAuthTokensOnly({
      accessToken: 'at_123',
      refreshToken: 'rt_456',
      expiresAt: 999999,
      accountId: 'act_should_not_be_in_grant',
      customerId: 'cust_no',
      propertyId: 'prop_no',
    });
    expect(tokens).toEqual({
      accessToken: 'at_123',
      refreshToken: 'rt_456',
      expiresAt: 999999,
    });
  });

  it('creates a shared oauth_grant on initial OAuth connect, shares it via clone-bulk, and overlays live grant tokens onto all linked connections', async () => {
    // 1. Initial OAuth connect creates 1 oauth_grant + 1 linked connection
    const startRes = await request(app)
      .get('/api/connections/oauth/meta_ads/start?mode=json')
      .set('Cookie', cookieA);
    expect(startRes.status).toBe(200);
    const state = new URL(startRes.body.url).searchParams.get('state')!;

    vi.spyOn(metaAdsConnector, 'exchangeOAuthCode').mockResolvedValueOnce({
      name: 'Meta Ads — Agency Primary',
      accountId: 'act_primary',
      accountName: 'Agency Primary',
      currency: 'USD',
      credentials: {
        accessToken: 'meta_grant_v1',
        accountId: 'act_primary',
        expiresAt: Date.now() + 60 * 86_400_000,
      },
    });
    vi.spyOn(metaAdsConnector, 'fetchMetrics').mockResolvedValue({ rows: [] });

    const cbRes = await request(app).get(`/api/connections/oauth/meta_ads/callback?code=c1&state=${state}`);
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.location).toContain('oauth_connected=');

    const grantsRes = await request(app).get('/api/connections/grants').set('Cookie', cookieA);
    expect(grantsRes.status).toBe(200);
    expect(grantsRes.body.grants).toHaveLength(1);
    const grantId: string = grantsRes.body.grants[0].id;
    expect(grantsRes.body.grants[0].connectionCount).toBe(1);

    const conns = await repo.listConnections(wsAId);
    const primaryConn = conns.find((c) => c.accountId === 'act_primary')!;
    expect(primaryConn.oauthGrantId).toBe(grantId);

    // 2. Clone-bulk links 2 new client accounts to the EXACT SAME oauth_grant_id
    const cloneRes = await request(app)
      .post(`/api/connections/${primaryConn.id}/clone-bulk`)
      .set('Cookie', cookieA)
      .send({
        accounts: [
          { accountId: 'act_client_2', accountName: 'Client Two' },
          { accountId: 'act_client_3', accountName: 'Client Three' },
        ],
      });
    expect(cloneRes.status).toBe(201);
    expect(cloneRes.body.addedCount).toBe(2);
    expect(cloneRes.body.oauthGrantId).toBe(grantId);

    const grantsAfterClone = await request(app).get('/api/connections/grants').set('Cookie', cookieA);
    expect(grantsAfterClone.body.grants[0].connectionCount).toBe(3);

    // 3. Mark one linked connection as needs_reauth -> grant status flips to needs_reauth
    await repo.updateConnectionStatus(primaryConn.id, 'needs_reauth', {
      lastError: 'OAuthException (code 190): expired',
    });
    const grantsAfterDrop = await request(app).get('/api/connections/grants').set('Cookie', cookieA);
    expect(grantsAfterDrop.body.grants[0].status).toBe('needs_reauth');

    // 4. Cross-tenant check: Workspace B cannot list, reconnect, or delete Workspace A's grant
    const grantsB = await request(app).get('/api/connections/grants').set('Cookie', cookieB);
    expect(grantsB.body.grants).toHaveLength(0);

    const crossReconnect = await request(app)
      .get(`/api/connections/oauth/meta_ads/start?mode=json&reconnectGrantId=${grantId}`)
      .set('Cookie', cookieB);
    expect(crossReconnect.status).toBe(404);

    const crossDelete = await request(app)
      .delete(`/api/connections/grants/${grantId}`)
      .set('Cookie', cookieB);
    expect(crossDelete.status).toBe(404);

    // 5. Reconnect the single oauth_grant once -> heals ALL 3 linked accounts while preserving each accountId!
    const reconStart = await request(app)
      .get(`/api/connections/oauth/meta_ads/start?mode=json&reconnectGrantId=${grantId}`)
      .set('Cookie', cookieA);
    expect(reconStart.status).toBe(200);
    const reconState = new URL(reconStart.body.url).searchParams.get('state')!;

    vi.spyOn(metaAdsConnector, 'exchangeOAuthCode').mockResolvedValueOnce({
      name: 'Meta Ads — Agency Primary',
      accountId: 'act_should_not_clobber',
      accountName: 'Agency Primary',
      currency: 'USD',
      credentials: {
        accessToken: 'meta_grant_v2_fresh',
        accountId: 'act_should_not_clobber',
        expiresAt: Date.now() + 60 * 86_400_000,
      },
    });

    const reconCb = await request(app).get(`/api/connections/oauth/meta_ads/callback?code=c2&state=${reconState}`);
    expect(reconCb.status).toBe(302);
    expect(reconCb.headers.location).toContain('oauth_reconnected=');
    expect(reconCb.headers.location).toContain('healed=2');

    // Verify all 3 linked connections transparently read meta_grant_v2_fresh and kept their own accountIds!
    const allLinked = (await repo.listConnections(wsAId)).filter((c) => c.oauthGrantId === grantId);
    expect(allLinked).toHaveLength(3);
    for (const c of allLinked) {
      const full = await repo.getConnectionWithSecrets(c.id, wsAId);
      expect(full?.credentials.accessToken).toBe('meta_grant_v2_fresh');
      expect(['act_primary', 'act_client_2', 'act_client_3']).toContain(full?.credentials.accountId);
      expect(full?.status).not.toBe('needs_reauth');
    }

    const grantsAfterHeal = await request(app).get('/api/connections/grants').set('Cookie', cookieA);
    expect(grantsAfterHeal.body.grants[0].status).toBe('active');

    // 6. Deleting an in-use grant without ?force=true returns 409
    const delBusy = await request(app)
      .delete(`/api/connections/grants/${grantId}`)
      .set('Cookie', cookieA);
    expect(delBusy.status).toBe(409);

    // 7. Deleting all 3 linked connections automatically prunes the now-empty oauth_grant
    for (const c of allLinked) {
      await repo.deleteConnection(c.id, wsAId);
    }
    const grantsAfterPrune = await request(app).get('/api/connections/grants').set('Cookie', cookieA);
    expect(grantsAfterPrune.body.grants).toHaveLength(0);
  });

  it('atomically updates shared oauth_grant when SyncEngine persists a rotated refresh token', async () => {
    const grant = await repo.createOAuthGrant({
      workspaceId: wsBId,
      connectorId: 'microsoft_ads',
      label: 'MS Ads Shared Grant',
      credentials: { accessToken: 'ms_at_1', refreshToken: 'ms_rt_1' },
    });
    const c1 = await repo.createConnection({
      workspaceId: wsBId,
      connectorId: 'microsoft_ads',
      name: 'MS Client A',
      authMode: 'oauth',
      oauthGrantId: grant.id,
      accountId: 'ms_1',
      accountName: 'MS 1',
      credentials: { accountId: 'ms_1' },
    });
    const c2 = await repo.createConnection({
      workspaceId: wsBId,
      connectorId: 'microsoft_ads',
      name: 'MS Client B',
      authMode: 'oauth',
      oauthGrantId: grant.id,
      accountId: 'ms_2',
      accountName: 'MS 2',
      credentials: { accountId: 'ms_2' },
    });

    const hooks = syncEngine.createTokenRefreshHooks(c1);
    await hooks.onCredentialsUpdated?.({
      ...c1.credentials,
      accessToken: 'ms_at_rotated',
      refreshToken: 'ms_rt_rotated',
      expiresAt: Date.now() + 3600_000,
    });

    // Connection 2 immediately sees the rotated refreshToken from the shared grant overlay!
    const reloaded2 = await repo.getConnectionWithSecrets(c2.id, wsBId);
    expect(reloaded2?.credentials.refreshToken).toBe('ms_rt_rotated');
    expect(reloaded2?.credentials.accessToken).toBe('ms_at_rotated');
    expect(reloaded2?.credentials.accountId).toBe('ms_2');
  });

  it('links single-account clone-account connections to the shared oauth_grant and adopts unlinked legacy siblings on grant reconnect', async () => {
    const grant = await repo.createOAuthGrant({
      workspaceId: wsAId,
      connectorId: 'meta_ads',
      label: 'Meta Ads Single-Clone Grant',
      credentials: { accessToken: 'meta_single_v1' },
    });
    const primary = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'meta_ads',
      name: 'Meta Primary',
      authMode: 'oauth',
      oauthGrantId: grant.id,
      accountId: 'act_single_1',
      accountName: 'Single One',
      credentials: { accountId: 'act_single_1', accessToken: 'meta_single_v1' },
    });
    // Simulate a legacy unlinked sibling created before clone-account passed oauthGrantId
    const legacyOrphan = await repo.createConnection({
      workspaceId: wsAId,
      connectorId: 'meta_ads',
      name: 'Meta Legacy Orphan',
      authMode: 'oauth',
      oauthGrantId: null,
      accountId: 'act_legacy_orphan',
      accountName: 'Legacy Orphan',
      credentials: { accountId: 'act_legacy_orphan', accessToken: 'meta_single_v1' },
    });
    await repo.updateConnectionStatus(legacyOrphan.id, 'needs_reauth', { lastError: 'HTTP 401 AUTHENTICATION_FAILED' });

    vi.spyOn(metaAdsConnector, 'fetchMetrics').mockResolvedValue({ rows: [] });

    // 1. Single clone-account must attach to the exact same shared grant
    const cloneRes = await request(app)
      .post(`/api/connections/${primary.id}/clone-account`)
      .set('Cookie', cookieA)
      .send({ accountId: 'act_single_2', accountName: 'Single Two', background: true });
    expect(cloneRes.status).toBe(201);
    expect(cloneRes.body.connection.oauthGrantId).toBe(grant.id);

    // 2. Reconnecting the shared grant heals & adopts the legacy unlinked orphan too
    const reconStart = await request(app)
      .get(`/api/connections/oauth/meta_ads/start?mode=json&reconnectGrantId=${grant.id}`)
      .set('Cookie', cookieA);
    expect(reconStart.status).toBe(200);
    const reconState = new URL(reconStart.body.url).searchParams.get('state')!;

    vi.spyOn(metaAdsConnector, 'exchangeOAuthCode').mockResolvedValueOnce({
      name: 'Meta Primary',
      accountId: 'act_single_1',
      accountName: 'Single One',
      currency: 'USD',
      credentials: { accessToken: 'meta_single_v2_healed', accountId: 'act_single_1' },
    });

    const reconCb = await request(app).get(`/api/connections/oauth/meta_ads/callback?code=c3&state=${reconState}`);
    expect(reconCb.status).toBe(302);

    const healedOrphan = await repo.getConnectionWithSecrets(legacyOrphan.id, wsAId);
    expect(healedOrphan?.oauthGrantId).toBe(grant.id);
    expect(healedOrphan?.credentials.accessToken).toBe('meta_single_v2_healed');
    expect(healedOrphan?.credentials.accountId).toBe('act_legacy_orphan');
    expect(healedOrphan?.status).not.toBe('needs_reauth');
  });
});
