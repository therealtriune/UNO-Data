import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import {
  extractSurveyPayloads,
  normalizeSurveyChannel,
} from '../src/server/services/survey-service.js';
import {
  AnomalyAndMmmService,
  toIsoWeekMonday,
} from '../src/server/services/anomaly-service.js';

describe('UNO Data Phase 4: HDYHAU Survey Webhooks, Anomaly/Pacing Digests & Meridian/Robyn MMM Export', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let readKey: string;
  let writeKey: string;
  let scopedOtherWriteKey: string;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'b'.repeat(64),
    adminPassword: 'phase4-admin-password',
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
    const ctx = createApp(repo, testConfig);
    app = ctx.app;

    const rKey = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ name: 'P4 Read Key', scopes: ['metrics:read'] });
    expect(rKey.status).toBe(201);
    readKey = rKey.body.rawKey;

    const wKey = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ name: 'P4 Write Key', scopes: ['metrics:read', 'sync:write'] });
    expect(wKey.status).toBe(201);
    writeKey = wKey.body.rawKey;

    const otherKey = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        name: 'Other Client Write Key',
        scopes: ['metrics:read', 'sync:write'],
        allowedClients: ['Other Client'],
      });
    expect(otherKey.status).toBe(201);
    scopedOtherWriteKey = otherKey.body.rawKey;
  });

  afterAll(async () => {
    await db.close();
  });

  it('normalizes HDYHAU free-text answers, enforces write scope/client isolation, and enriches revenue from commerce_orders', async () => {
    expect(normalizeSurveyChannel('Heard you on Huberman podcast')).toBe('Podcast / Audio');
    expect(normalizeSurveyChannel('My friend told me about it')).toBe('Word of Mouth');
    expect(normalizeSurveyChannel('Saw a TikTok video')).toBe('TikTok');
    expect(normalizeSurveyChannel('Found via ChatGPT recommendation')).toBe('AI Search (LLM)');
    expect(normalizeSurveyChannel('Instagram reel ad')).toBe('Meta (IG / FB)');

    const typeformParsed = extractSurveyPayloads({
      client_name: 'Pulse Brand',
      form_response: { answers: [{ choice: { label: 'YouTube review' } }] },
    });
    expect(typeformParsed[0].answer).toBe('YouTube review');

    // Seed a Shopify order to verify automatic revenue + client enrichment on order_id match
    const shopConn = await repo.createConnection({
      connectorId: 'shopify',
      name: 'Pulse Shopify',
      clientName: 'Pulse Brand',
      authMode: 'token',
      accountId: 'pulse.myshopify.com',
      accountName: 'Pulse Store',
      currency: 'USD',
      credentials: { shopDomain: 'pulse.myshopify.com', accessToken: 'shpat_tok' },
    });
    await repo.upsertCommerceOrders([
      {
        connectionId: shopConn.id,
        source: 'shopify',
        accountId: 'pulse.myshopify.com',
        accountName: 'Pulse Store',
        orderId: 'ORD-555',
        orderDate: '2026-10-15',
        currency: 'USD',
        grossRevenue: 185,
        netRevenue: 185,
        isNewCustomer: true,
        attributedChannel: 'Direct / Unattributed',
      },
    ]);

    // Read-only key cannot ingest surveys (403)
    const readBlocked = await request(app)
      .post('/api/v1/surveys/ingest')
      .set('Authorization', `Bearer ${readKey}`)
      .send({ client_name: 'Pulse Brand', answer: 'Podcast' });
    expect(readBlocked.status).toBe(403);

    // Cross-client write key cannot ingest for Pulse Brand (403)
    const crossClientBlocked = await request(app)
      .post('/api/v1/surveys/ingest')
      .set('Authorization', `Bearer ${scopedOtherWriteKey}`)
      .send({ client_name: 'Pulse Brand', answer: 'Podcast' });
    expect(crossClientBlocked.status).toBe(403);

    // Valid write key ingests batch (first enriches $185 from ORD-555, second uses explicit $120)
    const ingestRes = await request(app)
      .post('/api/v1/surveys/ingest')
      .set('Authorization', `Bearer ${writeKey}`)
      .send({
        responses: [
          {
            client_name: 'Pulse Brand',
            order_id: 'ORD-555',
            response_id: 'resp_1',
            response_date: '2026-10-15',
            answer: 'Heard on Joe Rogan podcast',
          },
          {
            client_name: 'Pulse Brand',
            response_id: 'resp_2',
            response_date: '2026-10-15',
            answer: 'My sister recommended it',
            revenue: 120,
          },
        ],
      });
    expect(ingestRes.status).toBe(201);
    expect(ingestRes.body.ingested).toBe(2);
    expect(ingestRes.body.enrichedFromOrders).toBe(1);
    expect(ingestRes.body.channels.sort()).toEqual(['Podcast / Audio', 'Word of Mouth']);

    // Attribution summary includes surveyAttribution breakdown with enriched $185 + $120 = $305
    const attrRes = await request(app)
      .get('/api/v1/attribution')
      .set('Authorization', `Bearer ${readKey}`)
      .query({ date_from: '2026-10-01', date_to: '2026-10-31', client: 'Pulse Brand' });
    expect(attrRes.status).toBe(200);
    expect(attrRes.body.surveyAttribution.totalResponses).toBe(2);
    expect(attrRes.body.surveyAttribution.totalSurveyRevenue).toBe(305);
    const podcast = attrRes.body.surveyAttribution.byChannel.find(
      (c: { channel: string }) => c.channel === 'Podcast / Audio'
    );
    expect(podcast.attributedRevenue).toBe(185);
    expect(podcast.sharePct).toBe(50);
  });

  it('detects zero-spend outages, spend spikes, CPA spikes, and computes MTD pacing via REST and MCP', async () => {
    const zeroConn = await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'Outage Meta',
      clientName: 'Alert Co',
      authMode: 'token',
      accountId: 'act_outage',
      accountName: 'Alert Co Meta',
      currency: 'USD',
      credentials: { accessToken: 'tok', accountId: 'act_outage' },
    });
    const spikeConn = await repo.createConnection({
      connectorId: 'google_ads',
      name: 'Spike Google',
      clientName: 'Alert Co',
      authMode: 'token',
      accountId: 'gads_spike',
      accountName: 'Alert Co Google',
      currency: 'USD',
      credentials: { refreshToken: 'rt', customerId: '5556667777' },
    });

    // Baseline days: Oct 10..13 (4 active days)
    // Outage Meta spends $100/day on baseline, then $0 on Oct 14 -> critical zero_spend
    // Spike Google spends $100/day (5 conv = $20 CPA) on baseline, then $200 (2 conv = $100 CPA) on Oct 14 -> critical spend_spike + cpa_spike
    const baseDates = ['2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13'];
    await repo.upsertMetrics([
      ...baseDates.map((date) => ({
        source: 'meta_ads' as const,
        connectionId: zeroConn.id,
        accountId: 'act_outage',
        accountName: 'Alert Co Meta',
        date,
        campaignId: 'c_z',
        campaign: 'Always On',
        adgroupId: 'ag_z',
        adgroupName: 'Broad',
        adId: 'ad_z',
        adName: 'Ad Z',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 10000,
        clicks: 200,
        spend: 100,
        conversions: 4,
        revenue: 400,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      })),
      ...baseDates.map((date) => ({
        source: 'google_ads' as const,
        connectionId: spikeConn.id,
        accountId: 'gads_spike',
        accountName: 'Alert Co Google',
        date,
        campaignId: 'c_s',
        campaign: 'Search NonBrand',
        adgroupId: 'ag_s',
        adgroupName: 'Generic',
        adId: 'ad_s',
        adName: 'Ad S',
        channel: 'Paid Search',
        currency: 'USD',
        impressions: 8000,
        clicks: 160,
        spend: 100,
        conversions: 5,
        revenue: 500,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      })),
      // Evaluated day Oct 14: Spike Google jumps +100% spend ($200), CPA jumps +400% ($100 vs $20)
      {
        source: 'google_ads',
        connectionId: spikeConn.id,
        accountId: 'gads_spike',
        accountName: 'Alert Co Google',
        date: '2026-10-14',
        campaignId: 'c_s',
        campaign: 'Search NonBrand',
        adgroupId: 'ag_s',
        adgroupName: 'Generic',
        adId: 'ad_s',
        adName: 'Ad S',
        channel: 'Paid Search',
        currency: 'USD',
        impressions: 9000,
        clicks: 150,
        spend: 200,
        conversions: 2,
        revenue: 150,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
    ]);

    const anomRes = await request(app)
      .get('/api/v1/anomalies')
      .set('Authorization', `Bearer ${readKey}`)
      .query({ as_of_date: '2026-10-14', client: 'Alert Co' });
    expect(anomRes.status).toBe(200);
    const categories = anomRes.body.anomalies.map((a: { category: string }) => a.category);
    expect(categories).toContain('zero_spend');
    expect(categories).toContain('spend_spike');
    expect(categories).toContain('cpa_spike');
    expect(anomRes.body.summary.criticalCount).toBeGreaterThanOrEqual(2);
    expect(anomRes.body.pacingByClient.length).toBe(1);
    expect(anomRes.body.pacingByClient[0].mtdSpend).toBe(1000); // 4*100 + 4*100 + 200

    // MCP tool get_anomalies_and_pacing works cleanly
    const mcpRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readKey}`)
      .send({
        jsonrpc: '2.0',
        id: 41,
        method: 'tools/call',
        params: {
          name: 'get_anomalies_and_pacing',
          arguments: { as_of_date: '2026-10-14', clients: ['Alert Co'] },
        },
      });
    expect(mcpRes.status).toBe(200);
    const parsed = JSON.parse(mcpRes.body.result.content[0].text);
    expect(parsed.summary.criticalCount).toBeGreaterThanOrEqual(2);

    // Digest formatter returns readable preview when webhook URL is unset
    const svc = new AnomalyAndMmmService(repo);
    const digest = await svc.sendAnomalyDigest(testConfig, { asOfDate: '2026-10-14', clients: ['Alert Co'] });
    expect(digest.sent).toBe(false);
    expect(digest.anomalyCount).toBeGreaterThanOrEqual(3);
    expect(digest.message).toContain('Alert Co');
  });

  it('exports a weekly wide-format Meridian/Robyn MMM dataset in JSON and CSV via REST and MCP', async () => {
    expect(toIsoWeekMonday('2026-10-14')).toBe('2026-10-12'); // Wed Oct 14 -> Mon Oct 12
    expect(toIsoWeekMonday('2026-10-18')).toBe('2026-10-12'); // Sun Oct 18 -> Mon Oct 12

    const mmmJson = await request(app)
      .get('/api/v1/mmm-export')
      .set('Authorization', `Bearer ${readKey}`)
      .query({
        date_from: '2026-10-10',
        date_to: '2026-10-18',
        granularity: 'weekly',
        client: 'Alert Co',
      });
    expect(mmmJson.status).toBe(200);
    expect(mmmJson.body.granularity).toBe('weekly');
    expect(mmmJson.body.columns).toContain('meta_ads_spend');
    expect(mmmJson.body.columns).toContain('meta_ads_impressions');
    expect(mmmJson.body.columns).toContain('google_ads_spend');
    expect(mmmJson.body.columns).toContain('google_ads_impressions');
    expect(mmmJson.body.columns).toContain('ga4_sessions');
    expect(mmmJson.body.rowCount).toBe(2); // Week of Oct 5 (Sat Oct 10 + Sun Oct 11) & Week of Oct 12 (Oct 12..14)

    const mmmCsv = await request(app)
      .get('/api/v1/mmm-export')
      .set('Authorization', `Bearer ${readKey}`)
      .query({
        date_from: '2026-10-10',
        date_to: '2026-10-18',
        granularity: 'weekly',
        client: 'Alert Co',
        format: 'csv',
      });
    expect(mmmCsv.status).toBe(200);
    expect(mmmCsv.headers['content-type']).toContain('text/csv');
    const lines = mmmCsv.text.trim().split('\n');
    expect(lines[0]).toContain('date,revenue,orders');
    expect(lines[0]).toContain('meta_ads_spend');
    expect(lines.length).toBe(3); // header + 2 weekly rows

    // MCP export_mmm_dataset returns identical structure
    const mcpMmm = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readKey}`)
      .send({
        jsonrpc: '2.0',
        id: 42,
        method: 'tools/call',
        params: {
          name: 'export_mmm_dataset',
          arguments: { date_from: '2026-10-10', date_to: '2026-10-18', granularity: 'weekly', clients: ['Alert Co'] },
        },
      });
    expect(mcpMmm.status).toBe(200);
    const parsedMmm = JSON.parse(mcpMmm.body.result.content[0].text);
    expect(parsedMmm.rowCount).toBe(2);
  });
});
