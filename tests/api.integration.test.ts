import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import type { Express } from 'express';

describe('UNO Data full API integration', () => {
  let db: Database;
  let app: Express;
  let apiKey: string;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'http://localhost:3001',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'f'.repeat(64),
    adminPassword: null,
    enableEmbeddedWorker: false,
    syncAlertWebhookUrl: null,
    email: {
      resendApiKey: null,
      fromEmail: 'UNO Data Reports <reports@unomarketing.net>',
    },
    oauth: {
      meta: {},
      google: {},
      microsoftAds: {},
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

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    const repo = new Repository(db, testConfig.encryptionKey);
    const initial = await repo.ensureDefaultApiKey();
    apiKey = initial.rawKey!;
    const ctx = createApp(repo, testConfig);
    app = ctx.app;
  });

  afterAll(async () => {
    await db.close();
  });

  it('responds healthy on /health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.driver).toBe('pglite');
  });

  it('rejects unauthenticated requests to /api/v1/all', async () => {
    const res = await request(app).get('/api/v1/all');
    expect(res.status).toBe(401);
  });

  it('connects the 6-channel sandbox demo suite and queries blended data via Windsor-compatible API', async () => {
    const suiteRes = await request(app).post('/api/connections/demo-suite');
    expect(suiteRes.status).toBe(200);
    expect(suiteRes.body.createdCount).toBe(6);
    expect(suiteRes.body.totalRows).toBeGreaterThan(500);

    // JSON query on /api/v1/all
    const allRes = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_7d', fields: 'date,source,campaign,spend,revenue,roas,ctr' });
    expect(allRes.status).toBe(200);
    expect(Array.isArray(allRes.body.data)).toBe(true);
    expect(allRes.body.data.length).toBeGreaterThan(10);
    expect(allRes.body.data[0]).toHaveProperty('roas');
    expect(allRes.body.data[0]).toHaveProperty('ctr');

    // Connector-specific endpoint (/api/v1/meta_ads)
    const metaRes = await request(app)
      .get('/api/v1/meta_ads')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_7d', group_by: 'source' });
    expect(metaRes.status).toBe(200);
    expect(metaRes.body.data.length).toBe(1);
    expect(metaRes.body.data[0].source).toBe('meta_ads');
    expect(metaRes.body.data[0].spend).toBeGreaterThan(0);

    // CSV export for Google Sheets =IMPORTDATA()
    const csvRes = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_7d', fields: 'date,source,spend,revenue', format: 'csv' });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text.startsWith('date,source,spend,revenue')).toBe(true);
  });

  it('returns blended KPIs on /api/overview and Looker Studio bundle', async () => {
    const ovRes = await request(app).get('/api/overview?date_preset=last_30d');
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.kpis.spend).toBeGreaterThan(0);
    expect(ovRes.body.kpis.revenue).toBeGreaterThan(0);
    expect(ovRes.body.bySource.length).toBe(6);

    const lookerRes = await request(app).get('/api/destinations/looker-studio/bundle');
    expect(lookerRes.status).toBe(200);
    expect(lookerRes.body.codeGs).toContain('DataStudioApp.createCommunityConnector');
    expect(lookerRes.body.manifestJson).toContain('dataStudio');
  });

  it('creates, toggles, and deletes schedules and API keys', async () => {
    const schedRes = await request(app).post('/api/schedules').send({
      name: 'Morning Refresh',
      targetType: 'all_sources',
      cronExpression: '0 6 * * *',
      lookbackDays: 7,
    });
    expect(schedRes.status).toBe(201);
    const schedId = schedRes.body.schedule.id;

    const patchRes = await request(app).patch(`/api/schedules/${schedId}`).send({ enabled: false });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.schedule.enabled).toBe(false);

    const delSched = await request(app).delete(`/api/schedules/${schedId}`);
    expect(delSched.status).toBe(200);

    // API key lifecycle: create, rename, rotate, revoke, delete
    const keyRes = await request(app).post('/api/api-keys').send({ name: 'Test BI Key' });
    expect(keyRes.status).toBe(201);
    const createdRaw = keyRes.body.rawKey as string;
    const createdId = keyRes.body.key.id as string;

    const authed = await request(app).get('/api/v1/all?limit=2').set('Authorization', `Bearer ${createdRaw}`);
    expect(authed.status).toBe(200);

    const renameRes = await request(app).patch(`/api/api-keys/${createdId}`).send({ name: 'Hermes MCP Key' });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.key.name).toBe('Hermes MCP Key');

    const rotateRes = await request(app).post(`/api/api-keys/${createdId}/rotate`);
    expect(rotateRes.status).toBe(200);
    const rotatedRaw = rotateRes.body.rawKey as string;
    expect(rotatedRaw).not.toBe(createdRaw);

    // Old secret is invalidated immediately; rotated secret works
    const oldRejected = await request(app).get('/api/v1/all?limit=2').set('Authorization', `Bearer ${createdRaw}`);
    expect(oldRejected.status).toBe(401);
    const newAuthed = await request(app).get('/api/v1/all?limit=2').set('Authorization', `Bearer ${rotatedRaw}`);
    expect(newAuthed.status).toBe(200);

    await request(app).delete(`/api/api-keys/${createdId}`);
    const revoked = await request(app).get('/api/v1/all?limit=2').set('Authorization', `Bearer ${rotatedRaw}`);
    expect(revoked.status).toBe(401);

    const permDel = await request(app).delete(`/api/api-keys/${createdId}?permanent=1`);
    expect(permDel.status).toBe(200);
    expect(permDel.body.deleted).toBe(true);
  });

  it('supports client_name tagging, period-over-period KPIs, and custom overview date ranges', async () => {
    const connsRes = await request(app).get('/api/connections');
    expect(connsRes.status).toBe(200);
    const firstConn = connsRes.body.connections[0];
    expect(firstConn).toBeTruthy();

    const patchRes = await request(app)
      .patch(`/api/connections/${firstConn.id}`)
      .send({ clientName: 'Keck Medicine USC' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.connection.clientName).toBe('Keck Medicine USC');

    const ovRes = await request(app).get(
      '/api/overview?date_preset=last_14d&client=Keck%20Medicine%20USC'
    );
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.previousKpis).toBeDefined();
    expect(ovRes.body.dateRange?.days).toBe(14);
    expect(ovRes.body.availableFilters?.clients).toContain('Keck Medicine USC');
    expect(ovRes.body.bySource.length).toBe(1);

    const apiRes = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({
        date_preset: 'last_7d',
        client: 'Keck Medicine USC',
        fields: 'date,client_name,source,spend',
      });
    expect(apiRes.status).toBe(200);
    expect(apiRes.body.data.length).toBeGreaterThan(0);
    expect(apiRes.body.data[0].client_name).toBe('Keck Medicine USC');
  });

  it('syncs Google Search Console, Microsoft Ads, and Klaviyo and queries /api/v1/breakdowns in JSON & CSV', async () => {
    for (const connectorId of ['google_search_console', 'microsoft_ads', 'klaviyo'] as const) {
      const createRes = await request(app).post('/api/connections').send({
        connectorId,
        name: `${connectorId} Sandbox`,
        authMode: 'demo',
        includeBreakdowns: true,
        lookbackDays: 30,
        credentials: { demo: true },
        syncNow: true,
      });
      expect(createRes.status).toBe(201);
      expect(createRes.body.syncResult?.rowsProcessed).toBeGreaterThan(0);
    }

    // Verify Klaviyo sends & opens flow through /api/v1/klaviyo
    const klRes = await request(app)
      .get('/api/v1/klaviyo')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_14d', fields: 'date,source,campaign,sends,opens,clicks,revenue' });
    expect(klRes.status).toBe(200);
    expect(klRes.body.data.length).toBeGreaterThan(0);
    expect(klRes.body.data[0].sends).toBeGreaterThan(0);
    expect(klRes.body.data[0].opens).toBeGreaterThan(0);

    // Verify /api/v1/breakdowns returns search_term with avg_position for GSC
    const gscBdRes = await request(app)
      .get('/api/v1/breakdowns')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({
        source: 'google_search_console',
        breakdown_type: 'search_term',
        date_preset: 'last_14d',
        group_by: 'breakdown_type,dimension_1',
      });
    expect(gscBdRes.status).toBe(200);
    expect(gscBdRes.body.data.length).toBeGreaterThan(0);
    expect(gscBdRes.body.data[0].breakdown_type).toBe('search_term');
    expect(gscBdRes.body.data[0].avg_position).toBeGreaterThan(0);

    // Verify /api/v1/breakdowns CSV export across geo / device / placement / age_gender / search_term
    const csvBdRes = await request(app)
      .get('/api/v1/breakdowns')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_14d', format: 'csv' });
    expect(csvBdRes.status).toBe(200);
    expect(csvBdRes.headers['content-type']).toContain('text/csv');
    expect(csvBdRes.text).toContain('breakdown_type');
    expect(csvBdRes.text).toContain('dimension_1');
  });

  it('creates, customizes, queries, clones, and shares UNO Studio dashboards with account scoping and email access control', async () => {
    const listRes = await request(app).get('/api/dashboards');
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.availableAccounts)).toBe(true);
    const metaAcc = listRes.body.availableAccounts.find((a: { source: string }) => a.source === 'meta_ads');
    const googleAcc = listRes.body.availableAccounts.find((a: { source: string }) => a.source === 'google_ads');
    expect(metaAcc).toBeDefined();
    expect(googleAcc).toBeDefined();
    const metaAccount = metaAcc.accountName || metaAcc.accountId;
    const googleAccount = googleAcc.accountName || googleAcc.accountId;

    // 1. Create blended dashboard first to compare spend against account-scoped dashboard
    const blendedCreateRes = await request(app).post('/api/dashboards').send({
      title: 'All Accounts Executive Deck',
      templateId: 'executive_overview',
      layoutMode: 'landscape_16_9',
    });
    expect(blendedCreateRes.status).toBe(201);
    const blendedDash = blendedCreateRes.body.dashboard;
    expect(blendedDash.accountScope).toEqual([]);

    const blendedQueryRes = await request(app)
      .post(`/api/dashboards/${blendedDash.id}/query`)
      .send({ datePreset: 'last_14d' });
    expect(blendedQueryRes.status).toBe(200);
    const blendedSpend = blendedQueryRes.body.results.w_kpi_spend.totals.spend;
    expect(blendedSpend).toBeGreaterThan(0);

    // 2. Create account-scoped dashboard locked to a single connected account
    const createRes = await request(app).post('/api/dashboards').send({
      title: 'Keck Executive Deck',
      templateId: 'executive_overview',
      accountScope: [metaAccount],
      layoutMode: 'landscape_16_9',
    });
    expect(createRes.status).toBe(201);
    const dash = createRes.body.dashboard;
    expect(dash.title).toBe('Keck Executive Deck');
    expect(dash.accountScope).toEqual([metaAccount]);
    expect(dash.pages.length).toBe(2);
    expect(dash.layoutMode).toBe('landscape_16_9');

    // 3. Query widgets on the account-scoped dashboard — must be strictly less than blended spend
    const queryRes = await request(app)
      .post(`/api/dashboards/${dash.id}/query`)
      .send({ datePreset: 'last_14d' });
    expect(queryRes.status).toBe(200);
    expect(queryRes.body.results.w_kpi_spend).toBeDefined();
    const scopedSpend = queryRes.body.results.w_kpi_spend.totals.spend;
    expect(scopedSpend).toBeGreaterThan(0);
    expect(scopedSpend).toBeLessThan(blendedSpend);
    expect(Array.isArray(queryRes.body.results.w_trend.rows)).toBe(true);
    expect(queryRes.body.results.w_trend.rows.length).toBeGreaterThan(0);

    // 4. Customize theme, layout mode & accountScope
    const patchRes = await request(app).patch(`/api/dashboards/${dash.id}`).send({
      layoutMode: 'portrait_letter',
      accountScope: [metaAccount],
      theme: { ...dash.theme, presetId: 'executive_dark', pageBg: '#0E1117' },
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.dashboard.layoutMode).toBe('portrait_letter');
    expect(patchRes.body.dashboard.theme.pageBg).toBe('#0E1117');
    expect(patchRes.body.dashboard.accountScope).toEqual([metaAccount]);

    // 5. Invite an email address & request passwordless sign-in code
    const shareRes = await request(app)
      .post(`/api/dashboards/${dash.id}/shares`)
      .send({ email: 'client@keck.usc.edu', role: 'viewer', sendEmail: false });
    expect(shareRes.status).toBe(201);
    expect(shareRes.body.share.email).toBe('client@keck.usc.edu');

    // Uninvited email is rejected
    const badCodeRes = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/request-code`)
      .send({ email: 'stranger@example.com' });
    expect(badCodeRes.status).toBe(403);

    // Invited email gets a 6-digit devCode when RESEND_API_KEY is unset and verifies cleanly
    const codeRes = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/request-code`)
      .send({ email: 'client@keck.usc.edu' });
    expect(codeRes.status).toBe(200);
    expect(codeRes.body.devCode).toMatch(/^\d{6}$/);

    const verifyRes = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/verify-code`)
      .send({ email: 'client@keck.usc.edu', code: codeRes.body.devCode });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.viewerEmail).toBe('client@keck.usc.edu');

    // Public viewer query strictly enforces dashboard.accountScope
    const publicQueryRes = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/query`)
      .set('Cookie', verifyRes.headers['set-cookie'] || [])
      .send({ datePreset: 'last_14d' });
    expect(publicQueryRes.status).toBe(200);
    expect(publicQueryRes.body.results.w_kpi_spend.totals.spend).toBeCloseTo(scopedSpend, 2);

    // 6. Clone dashboard for another account
    const cloneRes = await request(app)
      .post(`/api/dashboards/${dash.id}/clone`)
      .send({
        title: 'Spoken Med Spa Deck',
        clientScope: 'Spoken Med Spa',
        accountScope: [googleAccount],
      });
    expect(cloneRes.status).toBe(201);
    expect(cloneRes.body.dashboard.clientScope).toBe('Spoken Med Spa');
    expect(cloneRes.body.dashboard.accountScope).toEqual([googleAccount]);
    expect(cloneRes.body.dashboard.slug).not.toBe(dash.slug);
  });

  it('syncs and queries all 18 active expanded agency connectors in sandbox mode and blocks coming-soon connectors', async () => {
    const expandedConnectors = [
      'mailchimp',
      'meta_organic',
      'callrail',
      'google_business_profile',
      'youtube_analytics',
      'pinterest_ads',
      'snapchat_ads',
      'reddit_ads',
      'apple_ads',
      'adroll',
      'stackadapt',
      'chatgpt_ads',
      'google_sheets_source',
      'dv360',
      'the_trade_desk',
      'tiktok_organic',
      'invoca',
      'calltrackingmetrics',
    ] as const;

    for (const connectorId of expandedConnectors) {
      const createRes = await request(app).post('/api/connections').send({
        connectorId,
        name: `${connectorId} Sandbox`,
        authMode: 'demo',
        lookbackDays: 14,
        credentials: { demo: true },
        syncNow: true,
      });
      expect(createRes.status).toBe(201);
      expect(createRes.body.syncResult?.rowsProcessed).toBeGreaterThan(0);

      const queryRes = await request(app)
        .get(`/api/v1/${connectorId}`)
        .set('Authorization', `Bearer ${apiKey}`)
        .query({ date_preset: 'last_14d', group_by: 'source' });
      expect(queryRes.status).toBe(200);
      expect(queryRes.body.data.length).toBe(1);
      expect(queryRes.body.data[0].source).toBe(connectorId);
    }

    for (const soonId of ['amazon_ads', 'amazon_dsp'] as const) {
      const createRes = await request(app).post('/api/connections').send({
        connectorId: soonId,
        name: `${soonId} Sandbox`,
        authMode: 'demo',
        lookbackDays: 14,
        credentials: { demo: true },
        syncNow: true,
      });
      expect(createRes.status).toBe(400);
      expect(String(createRes.body.error || '')).toMatch(/coming soon/i);

      const oauthRes = await request(app).get(`/api/connections/oauth/${soonId}/start?mode=json`);
      expect(oauthRes.status).toBe(400);
      expect(String(oauthRes.body.error || '')).toMatch(/coming soon/i);
    }

    // Spot-check channel-specific telemetry
    const mcRes = await request(app)
      .get('/api/v1/mailchimp')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_14d', fields: 'source,sends,opens,clicks,revenue', group_by: 'source' });
    expect(mcRes.body.data[0].sends).toBeGreaterThan(0);
    expect(mcRes.body.data[0].opens).toBeGreaterThan(0);

    const crRes = await request(app)
      .get('/api/v1/callrail')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_14d', fields: 'source,leads,clicks,conversions,revenue', group_by: 'source' });
    expect(crRes.body.data[0].leads).toBeGreaterThan(0);
    expect(crRes.body.data[0].conversions).toBeGreaterThan(0);

    const ytRes = await request(app)
      .get('/api/v1/youtube_analytics')
      .set('Authorization', `Bearer ${apiKey}`)
      .query({ date_preset: 'last_14d', fields: 'source,video_views,reactions,follows', group_by: 'source' });
    expect(ytRes.body.data[0].video_views).toBeGreaterThan(0);
    expect(ytRes.body.data[0].follows).toBeGreaterThan(0);
  });

  it('queues Sync All in background mode and rejects background sync for unknown connections', async () => {
    const missingRes = await request(app)
      .post('/api/connections/conn_does_not_exist/sync')
      .send({ background: true });
    expect(missingRes.status).toBe(404);

    const bgRes = await request(app)
      .post('/api/connections/sync-all')
      .send({ background: true, lookbackDays: 7 });
    expect(bgRes.status).toBe(202);
    expect(bgRes.body.queued).toBe(true);
    expect(bgRes.body.count).toBeGreaterThan(0);

    // Wait briefly for demo-mode background batch to settle back to connected
    let allSettled = false;
    for (let i = 0; i < 30; i++) {
      const listRes = await request(app).get('/api/connections');
      const syncing = (listRes.body.connections as Array<{ status: string }>).filter(
        (c) => c.status === 'syncing'
      );
      if (syncing.length === 0) {
        allSettled = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(allSettled).toBe(true);
  });

  it('signs valid ES256 Apple Ads client_secret JWTs even from single-line PEM keys', async () => {
    const crypto = await import('node:crypto');
    const { signAppleClientSecret, normalizeApplePrivateKeyPem } = await import(
      '../src/server/connectors/apple-ads.js'
    );

    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'P-256',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    // Simulate a single-line collapsed PEM paste
    const collapsed = String(privateKey).replace(/\n/g, ' ');
    expect(normalizeApplePrivateKeyPem(collapsed)).toContain('-----BEGIN PRIVATE KEY-----\n');

    const jwt = signAppleClientSecret({
      clientId: 'SEARCHADS.client-123',
      teamId: 'SEARCHADS.team-456',
      keyId: 'key-789',
      privateKey: collapsed,
      nowSec: 1700000000,
    });

    const [h, p, s] = jwt.split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    expect(header).toEqual({ alg: 'ES256', kid: 'key-789' });
    expect(payload).toEqual({
      sub: 'SEARCHADS.client-123',
      aud: 'https://appleid.apple.com',
      iat: 1700000000,
      exp: 1700003600,
      iss: 'SEARCHADS.team-456',
    });

    const verified = crypto.verify(
      'sha256',
      Buffer.from(`${h}.${p}`, 'utf8'),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url')
    );
    expect(verified).toBe(true);
  });
});
