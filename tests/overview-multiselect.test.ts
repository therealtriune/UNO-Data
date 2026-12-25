import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';

describe('Overview Multi-Select Platform & Account Filtering', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let cookie = '';

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'f'.repeat(64),
    adminPassword: 'ov-multi-password',
    superAdminEmail: 'founder@unomarketing.net',
    enableEmbeddedWorker: false,
    syncAlertWebhookUrl: null,
    email: {
      resendApiKey: null,
      fromEmail: 'UNO Data <reports@unomarketing.net>',
    },
    oauth: {
      meta: {},
      google: {},
      googleAuth: {},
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
    repo = new Repository(db, testConfig.encryptionKey);
    app = createApp(repo, testConfig).app;

    const owner = await repo.auth.createUser({
      email: 'owner@example.com',
      name: 'Owner',
      password: 'owner-password-123',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: owner.id,
      role: 'owner',
    });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@example.com', password: 'owner-password-123' });
    cookie = (loginRes.headers['set-cookie'] as string[])[0].split(';')[0];

    const today = new Date().toISOString().slice(0, 10);

    const connMeta = await repo.createConnection({
      workspaceId: 'ws_default',
      connectorId: 'meta_ads',
      name: 'Meta Main',
      authMode: 'sandbox',
      accountId: 'act_meta_1',
      accountName: 'Acme, LLC - Meta',
      clientName: 'Acme',
      credentials: {},
    });
    const connGoogle = await repo.createConnection({
      workspaceId: 'ws_default',
      connectorId: 'google_ads',
      name: 'Google Main',
      authMode: 'sandbox',
      accountId: 'gads_1',
      accountName: 'Beta Search',
      clientName: 'Beta',
      credentials: {},
    });
    const connGa4 = await repo.createConnection({
      workspaceId: 'ws_default',
      connectorId: 'ga4',
      name: 'GA4 Main',
      authMode: 'sandbox',
      accountId: 'ga4_1',
      accountName: 'Gamma Web',
      clientName: 'Gamma',
      credentials: {},
    });

    await repo.upsertMetrics([
      {
        connectionId: connMeta.id,
        date: today,
        source: 'meta_ads',
        accountId: 'act_meta_1',
        accountName: 'Acme, LLC - Meta',
        campaignId: 'c1',
        campaign: 'Meta C1',
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 1000,
        clicks: 20,
        spend: 100,
        conversions: 2,
        revenue: 300,
        sessions: 0,
        leads: 0,
      },
      {
        connectionId: connGoogle.id,
        date: today,
        source: 'google_ads',
        accountId: 'gads_1',
        accountName: 'Beta Search',
        campaignId: 'c2',
        campaign: 'Google C2',
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Paid Search',
        currency: 'USD',
        impressions: 2000,
        clicks: 50,
        spend: 250,
        conversions: 5,
        revenue: 750,
        sessions: 0,
        leads: 0,
      },
      {
        connectionId: connGa4.id,
        date: today,
        source: 'ga4',
        accountId: 'ga4_1',
        accountName: 'Gamma Web',
        campaignId: 'c3',
        campaign: 'GA4 C3',
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Analytics',
        currency: 'USD',
        impressions: 0,
        clicks: 0,
        spend: 0,
        conversions: 0,
        revenue: 0,
        sessions: 400,
        leads: 0,
      },
    ]);
  });

  afterAll(async () => {
    await db.close();
  });

  it('filters by multiple platforms via repeated query params and comma-separated params', async () => {
    const repeated = await request(app)
      .get('/api/overview?date_preset=last_30d&source=meta_ads&source=google_ads')
      .set('Cookie', cookie);
    expect(repeated.status).toBe(200);
    expect(repeated.body.kpis.spend).toBe(350);
    expect(repeated.body.kpis.sessions).toBe(0);
    expect(repeated.body.bySource.map((r: { source: string }) => r.source).sort()).toEqual([
      'google_ads',
      'meta_ads',
    ]);

    const comma = await request(app)
      .get('/api/overview?date_preset=last_30d&source=meta_ads,ga4')
      .set('Cookie', cookie);
    expect(comma.status).toBe(200);
    expect(comma.body.kpis.spend).toBe(100);
    expect(comma.body.kpis.sessions).toBe(400);
  });

  it('filters by multiple accounts and preserves commas inside account names when accounts_exact=1', async () => {
    const singleWithComma = await request(app)
      .get('/api/overview?date_preset=last_30d&accounts_exact=1&account=Acme%2C%20LLC%20-%20Meta')
      .set('Cookie', cookie);
    expect(singleWithComma.status).toBe(200);
    expect(singleWithComma.body.kpis.spend).toBe(100);
    expect(singleWithComma.body.counts.filteredRows).toBe(1);

    const multi = await request(app)
      .get(
        '/api/overview?date_preset=last_30d&accounts_exact=1&account=Acme%2C%20LLC%20-%20Meta&account=Gamma%20Web'
      )
      .set('Cookie', cookie);
    expect(multi.status).toBe(200);
    expect(multi.body.kpis.spend).toBe(100);
    expect(multi.body.kpis.sessions).toBe(400);
    expect(multi.body.counts.filteredRows).toBe(2);
  });
});
