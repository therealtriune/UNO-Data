import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import {
  AttributionService,
  evaluateCreativeFatigue,
} from '../src/server/services/attribution-service.js';
import {
  hashCustomerIdentifier,
  parseAttributionFromUrl,
} from '../src/server/services/utm-parser.js';
import { executeAiSdkQuery } from '../src/server/services/ai-sdk-query.js';

describe('UNO Data Phase 3: Attribution Lite (MER/aMER/nCAC, UTM Orders & Creative Fatigue Radar)', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let attrService: AttributionService;
  let readKey: string;
  let scopedOtherClientKey: string;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'a'.repeat(64),
    adminPassword: 'phase3-admin-password',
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
    attrService = new AttributionService(repo);
    const ctx = createApp(repo, testConfig);
    app = ctx.app;

    const k1 = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ name: 'Phase3 Read Key', scopes: ['metrics:read', 'dashboards:read'] });
    expect(k1.status).toBe(201);
    readKey = k1.body.rawKey;

    const k2 = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        name: 'Other Client Scoped Key',
        scopes: ['metrics:read'],
        allowedClients: ['Other Brand'],
      });
    expect(k2.status).toBe(201);
    scopedOtherClientKey = k2.body.rawKey;
  });

  afterAll(async () => {
    await db.close();
  });

  it('parses UTM parameters, Click-IDs (fbclid/gclid/ttclid), referrers, and hashes customer PII', () => {
    const metaClick = parseAttributionFromUrl(
      '/products/serum?utm_source=fb&utm_medium=paid_social&utm_campaign=Fall_Scale&fbclid=IwAR123456',
      'https://l.instagram.com/'
    );
    expect(metaClick.clickIdType).toBe('fbclid');
    expect(metaClick.clickId).toBe('IwAR123456');
    expect(metaClick.utmCampaign).toBe('Fall_Scale');
    expect(metaClick.attributedChannel).toBe('Meta Ads');

    const googleClick = parseAttributionFromUrl('/?gclid=EAIaIQobChMI123&utm_campaign=Brand_Exact', '');
    expect(googleClick.clickIdType).toBe('gclid');
    expect(googleClick.attributedChannel).toBe('Google Ads');

    const emailClick = parseAttributionFromUrl('/?utm_source=klaviyo&utm_medium=email&utm_campaign=Winback', '');
    expect(emailClick.attributedChannel).toBe('Email & SMS');

    const organicRef = parseAttributionFromUrl('/blog/guide', 'https://www.google.com/search?q=serum');
    expect(organicRef.attributedChannel).toBe('Organic Search');
    expect(organicRef.referringDomain).toBe('google.com');

    const h1 = hashCustomerIdentifier('Buyer@Example.com');
    const h2 = hashCustomerIdentifier('  buyer@example.com ');
    expect(h1).toBe(h2);
    expect(h1).not.toContain('buyer');
    expect(h1.length).toBe(24);
  });

  it('computes accurate MER, aMER, nCAC, Platform Over-Reporting Gap, and Channel/Campaign reconciliation', async () => {
    const metaConn = await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'DTC Meta',
      clientName: 'Glow Co',
      authMode: 'token',
      accountId: 'act_glow_1',
      accountName: 'Glow Meta',
      currency: 'USD',
      credentials: { accessToken: 'tok', accountId: 'act_glow_1' },
    });
    const gadsConn = await repo.createConnection({
      connectorId: 'google_ads',
      name: 'DTC Google',
      clientName: 'Glow Co',
      authMode: 'token',
      accountId: 'gads_glow_1',
      accountName: 'Glow Google',
      currency: 'USD',
      credentials: { refreshToken: 'rt', customerId: '1112223333' },
    });
    const shopConn = await repo.createConnection({
      connectorId: 'shopify',
      name: 'DTC Shopify',
      clientName: 'Glow Co',
      authMode: 'token',
      accountId: 'glow-co.myshopify.com',
      accountName: 'Glow Store',
      currency: 'USD',
      credentials: { shopDomain: 'glow-co.myshopify.com', accessToken: 'shpat_tok' },
    });

    // Paid media spend: Meta $600 (claims $2400 rev) + Google $400 (claims $1600 rev) => $1000 spend, $4000 platform-reported rev (4.0x)
    await repo.upsertMetrics([
      {
        source: 'meta_ads',
        connectionId: metaConn.id,
        accountId: 'act_glow_1',
        accountName: 'Glow Meta',
        date: '2026-10-10',
        campaignId: 'c_meta_1',
        campaign: 'Fall_Scale',
        adgroupId: 'ag1',
        adgroupName: 'Broad',
        adId: 'ad_meta_1',
        adName: 'UGC Hook 1',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 50000,
        reach: 30000,
        clicks: 900,
        spend: 600,
        conversions: 24,
        revenue: 2400,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
      {
        source: 'google_ads',
        connectionId: gadsConn.id,
        accountId: 'gads_glow_1',
        accountName: 'Glow Google',
        date: '2026-10-10',
        campaignId: 'c_gads_1',
        campaign: 'Brand_Exact',
        adgroupId: 'ag2',
        adgroupName: 'Exact',
        adId: 'ad_gads_1',
        adName: 'RSA Brand',
        channel: 'Paid Search',
        currency: 'USD',
        impressions: 20000,
        reach: 0,
        clicks: 600,
        spend: 400,
        conversions: 16,
        revenue: 1600,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
    ]);

    // First-party Shopify orders: Total verified rev = $2500 across 10 orders (5 new = $1500, 5 returning = $1000)
    // Platforms claimed $4000 vs $2500 verified => +60% over-reporting gap!
    await repo.upsertCommerceOrders([
      // 4 Meta orders (3 new @ $300 = $900, 1 returning @ $200 = $200 -> $1100 verified)
      ...Array.from({ length: 3 }, (_, i) => ({
        connectionId: shopConn.id,
        source: 'shopify' as const,
        accountId: 'glow-co.myshopify.com',
        accountName: 'Glow Store',
        orderId: `ord_meta_new_${i}`,
        orderDate: '2026-10-10',
        currency: 'USD',
        grossRevenue: 300,
        netRevenue: 300,
        isNewCustomer: true,
        utmSource: 'facebook',
        utmMedium: 'paid_social',
        utmCampaign: 'Fall_Scale',
        clickIdType: 'fbclid',
        clickId: `fb_${i}`,
        attributedChannel: 'Meta Ads',
      })),
      {
        connectionId: shopConn.id,
        source: 'shopify',
        accountId: 'glow-co.myshopify.com',
        accountName: 'Glow Store',
        orderId: 'ord_meta_ret_1',
        orderDate: '2026-10-10',
        currency: 'USD',
        grossRevenue: 200,
        netRevenue: 200,
        isNewCustomer: false,
        utmSource: 'facebook',
        utmMedium: 'paid_social',
        utmCampaign: 'Fall_Scale',
        clickIdType: 'fbclid',
        clickId: 'fb_ret',
        attributedChannel: 'Meta Ads',
      },
      // 3 Google orders (2 new @ $300 = $600, 1 returning @ $200 = $200 -> $800 verified)
      ...Array.from({ length: 2 }, (_, i) => ({
        connectionId: shopConn.id,
        source: 'shopify' as const,
        accountId: 'glow-co.myshopify.com',
        accountName: 'Glow Store',
        orderId: `ord_gads_new_${i}`,
        orderDate: '2026-10-10',
        currency: 'USD',
        grossRevenue: 300,
        netRevenue: 300,
        isNewCustomer: true,
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'Brand_Exact',
        clickIdType: 'gclid',
        clickId: `gc_${i}`,
        attributedChannel: 'Google Ads',
      })),
      {
        connectionId: shopConn.id,
        source: 'shopify',
        accountId: 'glow-co.myshopify.com',
        accountName: 'Glow Store',
        orderId: 'ord_gads_ret_1',
        orderDate: '2026-10-10',
        currency: 'USD',
        grossRevenue: 200,
        netRevenue: 200,
        isNewCustomer: false,
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'Brand_Exact',
        clickIdType: 'gclid',
        clickId: 'gc_ret',
        attributedChannel: 'Google Ads',
      },
      // 3 Email returning orders ($200 each = $600)
      ...Array.from({ length: 3 }, (_, i) => ({
        connectionId: shopConn.id,
        source: 'shopify' as const,
        accountId: 'glow-co.myshopify.com',
        accountName: 'Glow Store',
        orderId: `ord_email_${i}`,
        orderDate: '2026-10-10',
        currency: 'USD',
        grossRevenue: 200,
        netRevenue: 200,
        isNewCustomer: false,
        utmSource: 'klaviyo',
        utmMedium: 'email',
        utmCampaign: 'VIP_Drop',
        attributedChannel: 'Email & SMS',
      })),
    ]);

    const summary = await attrService.getAttributionSummary({
      datePreset: 'custom',
      dateFrom: '2026-10-10',
      dateTo: '2026-10-10',
      clients: ['Glow Co'],
    });

    expect(summary.revenueSource).toBe('commerce_orders');
    expect(summary.kpis.paidSpend).toBe(1000);
    expect(summary.kpis.verifiedRevenue).toBe(2500);
    expect(summary.kpis.platformReportedRevenue).toBe(4000);
    expect(summary.kpis.mer).toBe(2.5);
    expect(summary.kpis.amer).toBe(1.5); // $1500 new rev / $1000 spend
    expect(summary.kpis.platformRoas).toBe(4);
    expect(summary.kpis.overReportingDelta).toBe(1500);
    expect(summary.kpis.overReportingPct).toBe(60);
    expect(summary.kpis.totalOrders).toBe(10);
    expect(summary.kpis.newCustomerOrders).toBe(5);
    expect(summary.kpis.returningCustomerOrders).toBe(5);
    expect(summary.kpis.newCustomerPct).toBe(50);
    expect(summary.kpis.cac).toBe(100);
    expect(summary.kpis.ncac).toBe(200); // $1000 / 5 new customers

    // Channel reconciliation
    const metaCh = summary.byChannel.find((c) => c.channel === 'Meta Ads');
    expect(metaCh).toBeDefined();
    expect(metaCh?.paidSpend).toBe(600);
    expect(metaCh?.verifiedRevenue).toBe(1100);
    expect(metaCh?.platformReportedRevenue).toBe(2400);
    expect(metaCh?.newCustomerOrders).toBe(3);
    expect(metaCh?.ncac).toBe(200);

    // Campaign UTM matching
    const fallCamp = summary.byCampaign.find((c) => c.campaign === 'Fall_Scale');
    expect(fallCamp?.paidSpend).toBe(600);
    expect(fallCamp?.verifiedRevenue).toBe(1100);
    expect(fallCamp?.verifiedOrders).toBe(4);

    // REST /api/v1/attribution enforces client isolation!
    const apiOk = await request(app)
      .get('/api/v1/attribution')
      .set('Authorization', `Bearer ${readKey}`)
      .query({ date_from: '2026-10-10', date_to: '2026-10-10', client: 'Glow Co' });
    expect(apiOk.status).toBe(200);
    expect(apiOk.body.kpis.mer).toBe(2.5);

    const apiForbidden = await request(app)
      .get('/api/v1/attribution')
      .set('Authorization', `Bearer ${scopedOtherClientKey}`)
      .query({ date_from: '2026-10-10', date_to: '2026-10-10', client: 'Glow Co' });
    expect(apiForbidden.status).toBe(403);

    // MCP get_attribution_summary returns the same verified metrics
    const mcpRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readKey}`)
      .send({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'get_attribution_summary',
          arguments: { date_from: '2026-10-10', date_to: '2026-10-10', clients: ['Glow Co'] },
        },
      });
    expect(mcpRes.status).toBe(200);
    const parsedMcp = JSON.parse(mcpRes.body.result.content[0].text);
    expect(parsedMcp.kpis.ncac).toBe(200);

    // AI Dashboard SDK action='attribution' works with enforced client scope
    const sdkRes = (await executeAiSdkQuery(
      repo,
      { action: 'attribution', datePreset: 'custom', dateFrom: '2026-10-10', dateTo: '2026-10-10' },
      {
        dashboard: {
          id: 'd_attr',
          slug: 'attr-dash',
          title: 'Glow Attribution',
          description: '',
          clientScope: 'Glow Co',
          accountScope: [],
          defaultDatePreset: 'last_30d',
          layoutMode: 'executive',
        },
        enforcedClientScope: 'Glow Co',
      }
    )) as { kpis: { mer: number; ncac: number } };
    expect(sdkRes.kpis.mer).toBe(2.5);
    expect(sdkRes.kpis.ncac).toBe(200);
  });

  it('detects fatigued paid creatives via CTR drop, CPM rise, and high frequency in Creative Fatigue Radar', async () => {
    // Unit scorer test
    const fatiguedScore = evaluateCreativeFatigue({
      recentSpend: 450,
      priorSpend: 400,
      recentImpressions: 20000,
      priorImpressions: 25000,
      recentReach: 4500, // 4.44x frequency
      recentClicks: 220, // 1.1% CTR
      priorClicks: 550, // 2.2% CTR (-50% drop)
      recentConversions: 3, // $150 CPA
      priorConversions: 8, // $50 CPA (+200% rise)
    });
    expect(fatiguedScore.status).toBe('fatigued');
    expect(fatiguedScore.fatigueScore).toBeGreaterThanOrEqual(70);
    expect(fatiguedScore.reasons.length).toBeGreaterThanOrEqual(3);

    // End-to-end DB + API + MCP test
    const metaConn = await repo.createConnection({
      connectorId: 'meta_ads',
      name: 'Radar Meta',
      clientName: 'Radar Brand',
      authMode: 'token',
      accountId: 'act_radar_1',
      accountName: 'Radar Acct',
      currency: 'USD',
      credentials: { accessToken: 'tok', accountId: 'act_radar_1' },
    });

    await repo.upsertMetrics([
      // Prior window (Oct 1 - Oct 7): healthy 2.5% CTR, $10 CPM, 10 conversions
      {
        source: 'meta_ads',
        connectionId: metaConn.id,
        accountId: 'act_radar_1',
        accountName: 'Radar Acct',
        date: '2026-10-04',
        campaignId: 'cmp_r',
        campaign: 'Prospecting Video',
        adgroupId: 'ag_r',
        adgroupName: 'Broad',
        adId: 'ad_tired',
        adName: 'Founder Story V1',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 20000,
        reach: 12000,
        clicks: 500,
        spend: 200,
        conversions: 10,
        revenue: 1000,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
      // Recent window (Oct 8 - Oct 14): CTR drops to 1.0% (-60%), CPM jumps to $20 (+100%), frequency 4.5x
      {
        source: 'meta_ads',
        connectionId: metaConn.id,
        accountId: 'act_radar_1',
        accountName: 'Radar Acct',
        date: '2026-10-12',
        campaignId: 'cmp_r',
        campaign: 'Prospecting Video',
        adgroupId: 'ag_r',
        adgroupName: 'Broad',
        adId: 'ad_tired',
        adName: 'Founder Story V1',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 18000,
        reach: 4000,
        clicks: 180,
        spend: 360,
        conversions: 3,
        revenue: 300,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
    ]);

    const res = await request(app)
      .get('/api/v1/creative-fatigue')
      .set('Authorization', `Bearer ${readKey}`)
      .query({ date_from: '2026-10-01', date_to: '2026-10-14', client: 'Radar Brand' });
    expect(res.status).toBe(200);
    expect(res.body.summary.fatiguedCount).toBe(1);
    expect(res.body.summary.spendAtRisk).toBe(360);
    expect(res.body.items[0].adName).toBe('Founder Story V1');
    expect(res.body.items[0].status).toBe('fatigued');
    expect(res.body.items[0].recentFrequency).toBe(4.5);

    const mcpFatigue = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readKey}`)
      .send({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'get_creative_fatigue',
          arguments: { date_from: '2026-10-01', date_to: '2026-10-14', clients: ['Radar Brand'] },
        },
      });
    expect(mcpFatigue.status).toBe(200);
    const parsedFatigue = JSON.parse(mcpFatigue.body.result.content[0].text);
    expect(parsedFatigue.summary.fatiguedCount).toBe(1);
  });

  it('populates demo commerce orders automatically when syncing Shopify in sandbox demo mode', async () => {
    const createRes = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'shopify',
        name: 'Sandbox Shopify Store',
        clientName: 'Sandbox Client',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(createRes.status).toBe(201);

    const attrRes = await request(app)
      .get('/api/attribution/summary')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .query({ date_preset: 'last_7d', client: 'Sandbox Client' });
    expect(attrRes.status).toBe(200);
    expect(attrRes.body.revenueSource).toBe('commerce_orders');
    expect(attrRes.body.kpis.totalOrders).toBeGreaterThan(0);
    expect(attrRes.body.kpis.newCustomerOrders).toBeGreaterThan(0);
    expect(attrRes.body.byChannel.length).toBeGreaterThan(0);
  });
});
