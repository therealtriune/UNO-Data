import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, hashAdvisoryKey32, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { QueryService } from '../src/server/services/query-service.js';
import { executeAiSdkQuery } from '../src/server/services/ai-sdk-query.js';
import { upsertFxRates } from '../src/server/services/fx-service.js';
import { SyncEngine } from '../src/server/services/sync-engine.js';
import { SyncScheduler } from '../src/server/services/scheduler.js';
import {
  POSTGRES_EXPORT_COLUMNS,
  extractPostgresRowValues,
} from '../src/server/destinations/postgres.js';
import { BQ_SCHEMA_FIELDS, serializeBigQueryRow } from '../src/server/destinations/bigquery.js';
import { GRAPH_VERSION, resolveMetaConversions } from '../src/server/connectors/meta-ads.js';

describe('UNO Data Phase 2: Data Accuracy, FX, Rollups, Warehouse Parity & HA Scheduler', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let qs: QueryService;
  let syncEngine: SyncEngine;
  let adminKey: string;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'f'.repeat(64),
    adminPassword: 'phase2-admin-password',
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
    repo = new Repository(db, testConfig.encryptionKey);
    qs = new QueryService(repo);
    const ctx = createApp(repo, testConfig);
    app = ctx.app;
    syncEngine = ctx.syncEngine;

    const keyRes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ name: 'Phase2 Test Key', scopes: ['metrics:read', 'dashboards:read'] });
    expect(keyRes.status).toBe(201);
    adminKey = keyRes.body.rawKey;
  });

  afterAll(async () => {
    await db.close();
  });

  it('normalizes multi-currency spend & revenue via fx_rates across Overview, QueryService, /api/v1/all, and AI SDK', async () => {
    // Deterministic FX rates: 1 EUR = 1.20 USD, 1 CAD = 0.75 USD
    await upsertFxRates(db, { EUR: 1.2, CAD: 0.75 }, 'test_seed');

    const eurConn = await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'EU Meta Account',
      clientName: 'Global Brand',
      authMode: 'token',
      accountId: 'act_eu_1',
      accountName: 'Global EU',
      currency: 'EUR',
      credentials: { accessToken: 'tok_eu', accountId: 'act_eu_1' },
    });

    const cadConn = await repo.createConnection({
      connectorId: 'google_ads',
      name: 'CA Google Account',
      clientName: 'Global Brand',
      authMode: 'token',
      accountId: 'gads_ca_1',
      accountName: 'Global CA',
      currency: 'CAD',
      credentials: { refreshToken: 'rt_ca', customerId: '1234567890' },
    });

    await repo.upsertMetrics([
      {
        source: 'meta_ads',
        connectionId: eurConn.id,
        accountId: 'act_eu_1',
        accountName: 'Global EU',
        date: '2026-10-01',
        campaignId: 'cmp_eu',
        campaign: 'EU Prospecting',
        adgroupId: 'ag_eu',
        adgroupName: 'Broad EU',
        adId: 'ad_eu',
        adName: 'Ad EU',
        channel: 'Paid Social',
        currency: 'EUR',
        impressions: 10000,
        reach: 6000,
        clicks: 200,
        spend: 100, // 100 EUR * 1.20 = 120 USD
        conversions: 5,
        revenue: 500, // 500 EUR * 1.20 = 600 USD
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
      {
        source: 'google_ads',
        connectionId: cadConn.id,
        accountId: 'gads_ca_1',
        accountName: 'Global CA',
        date: '2026-10-02',
        campaignId: 'cmp_ca',
        campaign: 'CA Search',
        adgroupId: 'ag_ca',
        adgroupName: 'Brand CA',
        adId: 'ad_ca',
        adName: 'Ad CA',
        channel: 'Paid Search',
        currency: 'CAD',
        impressions: 5000,
        reach: 0,
        clicks: 100,
        spend: 200, // 200 CAD * 0.75 = 150 USD
        conversions: 4,
        revenue: 400, // 400 CAD * 0.75 = 300 USD
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
    ]);

    // 1. Overview auto-normalizes mixed currencies (EUR + CAD) to USD: spend = 120 + 150 = 270, revenue = 600 + 300 = 900
    const overview = await qs.getOverview('custom', {
      clients: ['Global Brand'],
      dateFrom: '2026-10-01',
      dateTo: '2026-10-02',
    });
    expect(overview.currency?.fxApplied).toBe(true);
    expect(overview.currency?.reportingCurrency).toBe('USD');
    expect(overview.currency?.currenciesDetected.sort()).toEqual(['CAD', 'EUR']);
    expect(overview.kpis.spend).toBe(270);
    expect(overview.kpis.revenue).toBe(900);

    // 2. Explicit reportingCurrency = EUR: (120 + 150) / 1.2 = 225 EUR
    const overviewEur = await qs.getOverview('custom', {
      clients: ['Global Brand'],
      dateFrom: '2026-10-01',
      dateTo: '2026-10-02',
      reportingCurrency: 'EUR',
    });
    expect(overviewEur.currency?.reportingCurrency).toBe('EUR');
    expect(overviewEur.kpis.spend).toBe(225);
    expect(overviewEur.kpis.revenue).toBe(750);

    // 3. Single-currency filter does NOT trigger FX conversion (zero drift, native EUR preserved)
    const euOnly = await qs.getOverview('custom', {
      clients: ['Global Brand'],
      accounts: ['act_eu_1'],
      dateFrom: '2026-10-01',
      dateTo: '2026-10-02',
    });
    expect(euOnly.currency?.fxApplied).toBe(false);
    expect(euOnly.currency?.reportingCurrency).toBe('EUR');
    expect(euOnly.kpis.spend).toBe(100);

    // 4. REST /api/v1/all with reporting_currency=USD
    const apiRes = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${adminKey}`)
      .query({
        date_from: '2026-10-01',
        date_to: '2026-10-02',
        select_clients: 'Global Brand',
        group_by: 'source',
        fields: 'source,currency,spend,revenue',
        reporting_currency: 'USD',
      });
    expect(apiRes.status).toBe(200);
    expect(apiRes.body.meta.fx_applied).toBe(true);
    expect(apiRes.body.meta.reporting_currency).toBe('USD');
    const totalApiSpend = apiRes.body.data.reduce((s: number, r: { spend: number }) => s + Number(r.spend), 0);
    expect(totalApiSpend).toBeCloseTo(270, 2);

    // 5. AI SDK reportData applies the exact same FX conversion
    const aiReport = (await executeAiSdkQuery(
      repo,
      {
        action: 'reportData',
        datePreset: 'custom',
        dateFrom: '2026-10-01',
        dateTo: '2026-10-02',
      },
      {
        dashboard: {
          id: 'dash_fx',
          slug: 'fx-test',
          title: 'FX Test',
          description: '',
          clientScope: 'Global Brand',
          accountScope: [],
          defaultDatePreset: 'last_30d',
          layoutMode: 'executive',
        },
        enforcedClientScope: 'Global Brand',
      }
    )) as {
      kpis: { spend: number; revenue: number };
      currency: { reportingCurrency: string; fxApplied: boolean };
    };
    expect(aiReport.currency.fxApplied).toBe(true);
    expect(aiReport.currency.reportingCurrency).toBe('USD');
    expect(aiReport.kpis.spend).toBe(270);
    expect(aiReport.kpis.revenue).toBe(900);
  });

  it('overrides multi-day reach & users with exact deduplicated period rollups and reports metricAccuracy', async () => {
    const metaConn = await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'Rollup Meta',
      clientName: 'Rollup Client',
      authMode: 'token',
      accountId: 'act_roll_1',
      accountName: 'Rollup Meta Acct',
      currency: 'USD',
      credentials: { accessToken: 'tok', accountId: 'act_roll_1' },
    });

    const ga4Conn = await repo.createConnection({
      connectorId: 'ga4',
      name: 'Rollup GA4',
      clientName: 'Rollup Client',
      authMode: 'token',
      accountId: '999888',
      accountName: 'Rollup GA4 Prop',
      currency: 'USD',
      credentials: { propertyId: '999888', accessToken: 'tok' },
    });

    // Two days where naive daily sum would overcount reach (6000 + 6000 = 12000) and users (400 + 400 = 800)
    await repo.upsertMetrics([
      {
        source: 'meta_ads',
        connectionId: metaConn.id,
        accountId: 'act_roll_1',
        accountName: 'Rollup Meta Acct',
        date: '2026-11-01',
        campaignId: 'c1',
        campaign: 'Camp 1',
        adgroupId: 'a1',
        adgroupName: 'Ag 1',
        adId: 'ad1',
        adName: 'Ad 1',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 10000,
        reach: 6000,
        clicks: 100,
        spend: 50,
        conversions: 1,
        revenue: 100,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
      {
        source: 'meta_ads',
        connectionId: metaConn.id,
        accountId: 'act_roll_1',
        accountName: 'Rollup Meta Acct',
        date: '2026-11-02',
        campaignId: 'c1',
        campaign: 'Camp 1',
        adgroupId: 'a1',
        adgroupName: 'Ag 1',
        adId: 'ad1',
        adName: 'Ad 1',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 10000,
        reach: 6000,
        clicks: 100,
        spend: 50,
        conversions: 1,
        revenue: 100,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
      {
        source: 'ga4',
        connectionId: ga4Conn.id,
        accountId: '999888',
        accountName: 'Rollup GA4 Prop',
        date: '2026-11-01',
        campaignId: 'organic',
        campaign: 'google / organic',
        adgroupId: 'Organic Search',
        adgroupName: 'google / organic',
        adId: '',
        adName: '',
        channel: 'Organic Search',
        currency: 'USD',
        impressions: 0,
        reach: 0,
        clicks: 0,
        spend: 0,
        conversions: 2,
        revenue: 0,
        sessions: 500,
        users: 400,
        pageviews: 1200,
        leads: 0,
      },
      {
        source: 'ga4',
        connectionId: ga4Conn.id,
        accountId: '999888',
        accountName: 'Rollup GA4 Prop',
        date: '2026-11-02',
        campaignId: 'organic',
        campaign: 'google / organic',
        adgroupId: 'Organic Search',
        adgroupName: 'google / organic',
        adId: '',
        adName: '',
        channel: 'Organic Search',
        currency: 'USD',
        impressions: 0,
        reach: 0,
        clicks: 0,
        spend: 0,
        conversions: 2,
        revenue: 0,
        sessions: 500,
        users: 400,
        pageviews: 1200,
        leads: 0,
      },
    ]);

    // Before rollups: flagged as summed_daily_estimate
    const before = await qs.getOverview('custom', {
      clients: ['Rollup Client'],
      dateFrom: '2026-11-01',
      dateTo: '2026-11-02',
    });
    expect(before.kpis.reach).toBe(12000);
    expect(before.kpis.users).toBe(800);
    expect(before.metricAccuracy?.reach).toBe('daily_sum_estimate');
    expect(before.metricAccuracy?.users).toBe('daily_sum_estimate');

    // Persist exact deduplicated period rollups from Meta + GA4
    await repo.upsertPeriodRollups([
      {
        connectionId: metaConn.id,
        source: 'meta_ads',
        accountId: 'act_roll_1',
        accountName: 'Rollup Meta Acct',
        dateFrom: '2026-11-01',
        dateTo: '2026-11-02',
        reach: 8450,
        users: 0,
        frequency: 2.37,
      },
      {
        connectionId: ga4Conn.id,
        source: 'ga4',
        accountId: '999888',
        accountName: 'Rollup GA4 Prop',
        dateFrom: '2026-11-01',
        dateTo: '2026-11-02',
        reach: 0,
        users: 615,
      },
    ]);

    // After rollups: exact deduplicated values applied in both Overview and AI SDK
    const after = await qs.getOverview('custom', {
      clients: ['Rollup Client'],
      dateFrom: '2026-11-01',
      dateTo: '2026-11-02',
    });
    expect(after.kpis.reach).toBe(8450);
    expect(after.kpis.users).toBe(615);
    expect(after.metricAccuracy?.reach).toBe('exact_period');
    expect(after.metricAccuracy?.users).toBe('exact_period');

    const aiSummary = (await executeAiSdkQuery(
      repo,
      { action: 'summary', datePreset: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-02' },
      {
        dashboard: {
          id: 'dash_rollup',
          slug: 'rollup-test',
          title: 'Rollup Test',
          description: '',
          clientScope: 'Rollup Client',
          accountScope: [],
          defaultDatePreset: 'last_30d',
          layoutMode: 'executive',
        },
        enforcedClientScope: 'Rollup Client',
      }
    )) as {
      kpis: { reach: number; users: number };
      metricAccuracy: { reach: string; users: string };
    };
    expect(aiSummary.kpis.reach).toBe(8450);
    expect(aiSummary.kpis.users).toBe(615);
    expect(aiSummary.metricAccuracy.reach).toBe('exact_period');
    expect(aiSummary.metricAccuracy.users).toBe('exact_period');
  });

  it('maintains 63-column warehouse export parity across PostgreSQL and BigQuery serializers', () => {
    expect(POSTGRES_EXPORT_COLUMNS.length).toBe(63);
    expect(BQ_SCHEMA_FIELDS.length).toBe(63);

    const pgNames = new Set(POSTGRES_EXPORT_COLUMNS.map((c) => c.name));
    const bqNames = new Set(BQ_SCHEMA_FIELDS.map((f) => f.name));
    expect(pgNames).toEqual(bqNames);

    const sampleRow: Record<string, unknown> = {
      source: 'meta_ads',
      account_id: 'act_1',
      account_name: 'Client Acct',
      client_name: 'Acme Agency',
      date: '2026-10-15',
      campaign_id: 'cmp_1',
      campaign: 'Fall Launch',
      currency: 'USD',
      spend: 125.5,
      impressions: 10000,
      reach: 7500,
      engagements: 420,
      video_views: 1500,
      conversions: 12,
      revenue: 600,
      roas: 4.78,
    };

    const pgValues = extractPostgresRowValues(sampleRow);
    expect(pgValues.length).toBe(63);
    const clientIdx = POSTGRES_EXPORT_COLUMNS.findIndex((c) => c.name === 'client_name');
    const reachIdx = POSTGRES_EXPORT_COLUMNS.findIndex((c) => c.name === 'reach');
    const roasIdx = POSTGRES_EXPORT_COLUMNS.findIndex((c) => c.name === 'roas');
    expect(pgValues[clientIdx]).toBe('Acme Agency');
    expect(pgValues[reachIdx]).toBe(7500);
    expect(pgValues[roasIdx]).toBe(4.78);

    const bqRow = serializeBigQueryRow(sampleRow);
    expect(Object.keys(bqRow).length).toBe(63);
    expect(bqRow.client_name).toBe('Acme Agency');
    expect(bqRow.reach).toBe(7500);
    expect(bqRow.engagements).toBe(420);
    expect(bqRow.video_views).toBe(1500);
    expect(bqRow.roas).toBe(4.78);
  });

  it('upgrades Meta API default to v22.0 and supports custom conversionEvent, leadEvent, and attributionWindow mapping', () => {
    expect(GRAPH_VERSION).toBe('v22.0');

    const metaRow = {
      actions: [
        { action_type: 'purchase', value: '2', '7d_click': '1', '1d_view': '1' },
        { action_type: 'offsite_conversion.custom.9911', value: '18', '7d_click': '14', '1d_view': '4' },
        { action_type: 'submit_application', value: '9', '7d_click': '7' },
      ],
      action_values: [
        { action_type: 'purchase', value: '200', '7d_click': '100' },
        { action_type: 'offsite_conversion.custom.9911', value: '1800', '7d_click': '1400' },
      ],
    };

    // Default behavior picks purchase
    const def = resolveMetaConversions(metaRow);
    expect(def.conversions).toBe(2);
    expect(def.revenue).toBe(200);
    expect(def.leads).toBe(0);

    // Custom event + 7d_click attribution window
    const custom = resolveMetaConversions(metaRow, {
      conversionEvent: 'offsite_conversion.custom.9911',
      leadEvent: 'submit_application',
      attributionWindow: '7d_click',
    });
    expect(custom.conversions).toBe(14);
    expect(custom.revenue).toBe(1400);
    expect(custom.leads).toBe(7);
  });

  it('reports OAuth tokens expiring within 7 days in /api/system/status and SyncEngine.checkExpiringTokens()', async () => {
    const soonExpiry = Date.now() + 3 * 86_400_000;
    const farExpiry = Date.now() + 45 * 86_400_000;

    await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'Expiring Meta Token',
      clientName: 'Alert Client',
      authMode: 'oauth',
      accountId: 'act_exp_1',
      accountName: 'Expiring Acct',
      credentials: { accessToken: 'tok_exp', accountId: 'act_exp_1', expiresAt: soonExpiry },
    });

    await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'Healthy Meta Token',
      clientName: 'Alert Client',
      authMode: 'oauth',
      accountId: 'act_ok_1',
      accountName: 'Healthy Acct',
      credentials: { accessToken: 'tok_ok', accountId: 'act_ok_1', expiresAt: farExpiry },
    });

    const expiring = await syncEngine.checkExpiringTokens(7);
    expect(expiring.some((e) => e.name === 'Expiring Meta Token')).toBe(true);
    expect(expiring.some((e) => e.name === 'Healthy Meta Token')).toBe(false);

    const statusRes = await request(app)
      .get('/api/system/status')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`);
    expect(statusRes.status).toBe(200);
    expect(Array.isArray(statusRes.body.expiringTokens)).toBe(true);
    expect(
      statusRes.body.expiringTokens.some((t: { name: string }) => t.name === 'Expiring Meta Token')
    ).toBe(true);
  });

  it('prevents overlapping duplicate cron runs via Database.withAdvisoryLock', async () => {
    expect(hashAdvisoryKey32('uno_schedule:abc')).toBe(hashAdvisoryKey32('uno_schedule:abc'));

    let releaseFirst!: () => void;
    const firstHold = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstRun = db.withAdvisoryLock('test_lock_key', async () => {
      await firstHold;
      return 'done';
    });

    // While first lock is held, a concurrent contender must immediately fail to acquire
    const secondRun = await db.withAdvisoryLock('test_lock_key', async () => 'should_not_run');
    expect(secondRun.acquired).toBe(false);

    releaseFirst();
    const firstResult = await firstRun;
    expect(firstResult.acquired).toBe(true);
    expect(firstResult.result).toBe('done');

    // Lock is cleanly released afterward
    const thirdRun = await db.withAdvisoryLock('test_lock_key', async () => 'reacquired');
    expect(thirdRun.acquired).toBe(true);
    expect(thirdRun.result).toBe('reacquired');

    // Verify SyncScheduler instantiates and cleans up without error
    const scheduler = new SyncScheduler(repo, syncEngine);
    expect(scheduler.activeCount()).toBe(0);
    scheduler.stopAll();
  });

  it('uses OAuth2, Bearer auth, server-driven schema (with client_name), and multi-channel config in Looker Studio Code.gs', async () => {
    const gsPath = path.resolve(process.cwd(), 'apps-script/looker-studio-connector/Code.gs');
    const source = fs.readFileSync(gsPath, 'utf8');
    expect(source).toContain('AuthType.OAUTH2');
    expect(source).toContain('Authorization');
    expect(source).toContain('/api/v1/connector/schema');
    expect(source).toContain('/api/v1/connector/options');
    expect(source).toContain('/api/v1/connector/data');
    expect(source).toContain('PLATFORM_ALL_PAID');
    expect(source).toContain('setDateRangeRequired(true)');
    const { LOOKER_CONNECTOR_FIELDS } = await import('../src/shared/looker-fields.js');
    expect(LOOKER_CONNECTOR_FIELDS.some((f) => f.id === 'client_name')).toBe(true);
  });
});
