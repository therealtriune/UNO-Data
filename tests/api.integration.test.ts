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
      .query({ api_key: apiKey, date_preset: 'last_7d', fields: 'date,source,campaign,spend,revenue,roas,ctr' });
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
      .query({ api_key: apiKey, date_preset: 'last_7d', fields: 'date,source,spend,revenue', format: 'csv' });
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

    // API key lifecycle
    const keyRes = await request(app).post('/api/api-keys').send({ name: 'Test BI Key' });
    expect(keyRes.status).toBe(201);
    const createdRaw = keyRes.body.rawKey as string;
    const createdId = keyRes.body.key.id as string;

    const authed = await request(app).get(`/api/v1/all?api_key=${createdRaw}&limit=2`);
    expect(authed.status).toBe(200);

    await request(app).delete(`/api/api-keys/${createdId}`);
    const revoked = await request(app).get(`/api/v1/all?api_key=${createdRaw}&limit=2`);
    expect(revoked.status).toBe(401);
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
      .query({
        api_key: apiKey,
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
      .query({ api_key: apiKey, date_preset: 'last_14d', fields: 'date,source,campaign,sends,opens,clicks,revenue' });
    expect(klRes.status).toBe(200);
    expect(klRes.body.data.length).toBeGreaterThan(0);
    expect(klRes.body.data[0].sends).toBeGreaterThan(0);
    expect(klRes.body.data[0].opens).toBeGreaterThan(0);

    // Verify /api/v1/breakdowns returns search_term with avg_position for GSC
    const gscBdRes = await request(app)
      .get('/api/v1/breakdowns')
      .query({
        api_key: apiKey,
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
      .query({ api_key: apiKey, date_preset: 'last_14d', format: 'csv' });
    expect(csvBdRes.status).toBe(200);
    expect(csvBdRes.headers['content-type']).toContain('text/csv');
    expect(csvBdRes.text).toContain('breakdown_type');
    expect(csvBdRes.text).toContain('dimension_1');
  });
});
