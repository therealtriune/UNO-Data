import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONNECTOR_LIST } from '../src/shared/connectors.js';
import { isOAuthConfigured, type AppConfig } from '../src/server/config.js';
import { getConnectorAdapter } from '../src/server/connectors/registry.js';
import {
  chatgptAdsConnector,
  OPENAI_ADS_API_BASE,
  splitDateWindows,
} from '../src/server/connectors/chatgpt-ads.js';
import { PAID_MEDIA_SOURCES } from '../src/server/services/attribution-service.js';
import { resolveAttributedChannel } from '../src/server/services/utm-parser.js';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository, type StoredConnection } from '../src/server/db/repository.js';
import { QueryService } from '../src/server/services/query-service.js';

const testConfig: AppConfig = {
  port: 0,
  appUrl: 'http://localhost:3000',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'c'.repeat(64),
  piiHashKey: 'test-pii-hash-chatgpt-ads',
  retention: { expiredAuthDays: 30, waitlistDays: 365 },
  adminPassword: null,
  superAdminEmail: 'owner@unomarketing.net',
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  webauthn: { rpId: 'localhost', rpName: 'UNO Data', origin: 'http://localhost:3000' },
  email: { resendApiKey: null, fromEmail: 'UNO Data <reports@unomarketing.net>' },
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

function makeConn(overrides: Partial<StoredConnection> = {}): StoredConnection {
  return {
    id: 'conn_chatgpt_test',
    workspaceId: 'ws_default',
    connectorId: 'chatgpt_ads',
    name: 'ChatGPT Ads — Test',
    authMode: 'token',
    status: 'connected',
    oauthGrantId: null,
    accountId: null,
    accountName: null,
    clientName: 'UNO Test Client',
    includeBreakdowns: false,
    tokenExpiresAt: null,
    consecutiveFailures: 0,
    nextRetryAt: null,
    currency: 'USD',
    lookbackDays: 30,
    lastSyncedAt: null,
    lastError: null,
    rowCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    credentials: {
      apiKey: 'oai_ads_secret_key_never_leak_999',
    },
    ...overrides,
  };
}

describe('ChatGPT Ads (OpenAI Ads API v1) Connector', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers chatgpt_ads in catalog, registry, paid media attribution, and UTM parser', () => {
    const def = CONNECTOR_LIST.find((c) => c.id === 'chatgpt_ads');
    expect(def).toBeDefined();
    expect(def?.category).toBe('paid_media');
    expect(def?.supportsOAuth).toBe(false);
    expect(def?.supportsToken).toBe(true);
    expect(def?.supportsBreakdowns).toBe(true);
    expect(def?.supportedBreakdownTypes).toEqual(['geo', 'device', 'placement']);
    expect(isOAuthConfigured(testConfig, 'chatgpt_ads')).toBe(false);
    expect(getConnectorAdapter('chatgpt_ads')).toBe(chatgptAdsConnector);
    expect(PAID_MEDIA_SOURCES).toContain('chatgpt_ads');

    expect(resolveAttributedChannel({ utmSource: 'chatgpt', utmMedium: 'cpc' })).toBe('ChatGPT Ads');
    expect(resolveAttributedChannel({ utmSource: 'chatgpt_ads', utmMedium: 'sponsored' })).toBe('ChatGPT Ads');
    expect(resolveAttributedChannel({ utmSource: 'chatgpt', utmMedium: 'referral' })).toBe('Referral');
  });

  it('chunks date ranges into <=90-day windows and clamps future end dates', () => {
    const windows = splitDateWindows('2026-01-01', '2026-07-15', 90, '2026-05-10');
    expect(windows).toEqual([
      { since: '2026-01-01', until: '2026-03-31' },
      { since: '2026-04-01', until: '2026-05-10' },
    ]);

    expect(splitDateWindows('2026-06-01', '2026-06-15', 90, '2026-05-10')).toEqual([]);
  });

  it('discovers the ad account via /v1/ad_account and redacts the API key on auth error', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'adacct_98765',
          account_name: 'Keck Medicine ChatGPT',
          name: 'Keck Medicine Legal',
          url: 'https://www.keckmedicine.org',
          status: 'active',
          timezone: 'America/Los_Angeles',
          currency_code: 'USD',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const conn = makeConn();
    const accounts = await chatgptAdsConnector.discoverAccounts!({ connection: conn, config: testConfig });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(`${OPENAI_ADS_API_BASE}/ad_account`);
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer oai_ads_secret_key_never_leak_999'
    );
    expect(accounts).toEqual([
      {
        id: 'adacct_98765',
        name: 'Keck Medicine ChatGPT',
        currency: 'USD',
        extra: 'active · America/Los_Angeles · https://www.keckmedicine.org',
      },
    ]);

    fetchMock.mockResolvedValueOnce(
      new Response('Unauthorized token oai_ads_secret_key_never_leak_999 rejected', { status: 401 })
    );
    let caughtError = '';
    try {
      await chatgptAdsConnector.discoverAccounts!({ connection: conn, config: testConfig });
    } catch (err) {
      caughtError = err instanceof Error ? err.message : String(err);
    }
    expect(caughtError).toContain('HTTP 401');
    expect(caughtError).toContain('[redacted]');
    expect(caughtError).not.toContain('oai_ads_secret_key_never_leak_999');
  });

  it('fetches paginated daily insights, parses spend/conversions/sales/reach, and handles ad->campaign fallback', async () => {
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url === `${OPENAI_ADS_API_BASE}/ad_account`) {
        return new Response(
          JSON.stringify({
            id: 'adacct_live_1',
            account_name: 'UNO AI Growth',
            timezone: 'America/New_York',
            currency_code: 'USD',
          }),
          { status: 200 }
        );
      }

      const parsed = new URL(url);
      if (parsed.pathname === '/v1/ad_account/insights') {
        const aggLevel = parsed.searchParams.get('aggregation_level');
        const after = parsed.searchParams.get('after');

        // Simulate ad-level rejection on first call so campaign-level fallback is exercised
        if (aggLevel === 'ad') {
          return new Response(JSON.stringify({ error: { message: 'ad level unsupported' } }), { status: 400 });
        }

        if (!after) {
          return new Response(
            JSON.stringify({
              count: 2,
              has_more: true,
              last_id: 'cursor_page_2',
              data: [
                {
                  id: 'row_1',
                  readable_time: '2026-10-01',
                  campaign_id: 'cmpn_101',
                  campaign_name: 'Neuro Awareness ChatGPT',
                  campaign_status: 'active',
                  impressions: 12500,
                  reach: 9800,
                  clicks: 410,
                  spend: 312.45,
                  conversions: 19,
                  order_created_attributed_sales: 2840.5,
                  order_created_attributed_sales_currency: 'USD',
                },
                {
                  // Zero-activity row should be filtered out
                  id: 'row_zero',
                  readable_time: '2026-10-01',
                  campaign_id: 'cmpn_empty',
                  campaign_name: 'Paused Campaign',
                  impressions: 0,
                  clicks: 0,
                  spend: 0,
                  conversions: null,
                  order_created_attributed_sales: null,
                },
              ],
            }),
            { status: 200 }
          );
        }

        return new Response(
          JSON.stringify({
            count: 1,
            has_more: false,
            last_id: 'cursor_page_2',
            data: [
              {
                id: 'row_2',
                // Exercise start_time Unix fallback when readable_time is absent (2026-10-02 12:00:00 UTC)
                start_time: 1790942400,
                campaign_id: 'cmpn_102',
                campaign_name: 'Specialty Care Search',
                impressions: 4000,
                reach: 2000,
                clicks: 120,
                spend_micros: 95_500_000,
                click_through_conversions: 4,
                view_through_conversions: 2,
                order_created_attributed_sales: null,
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response('Not found', { status: 404 });
    });

    const conn = makeConn({
      credentials: {
        apiKey: 'oai_ads_secret_key_never_leak_999',
        attributionWindow: '14',
      },
    });

    const result = await chatgptAdsConnector.fetchMetrics({
      connection: conn,
      config: testConfig,
      dateFrom: '2026-10-01',
      dateTo: '2026-10-05',
    });

    expect(result.replacesDateRange).toBe(true);
    expect(result.rows).toHaveLength(2);

    const row1 = result.rows.find((r) => r.campaignId === 'cmpn_101')!;
    expect(row1.source).toBe('chatgpt_ads');
    expect(row1.channel).toBe('AI Ads');
    expect(row1.accountId).toBe('adacct_live_1');
    expect(row1.accountName).toBe('UNO AI Growth');
    expect(row1.date).toBe('2026-10-01');
    expect(row1.impressions).toBe(12500);
    expect(row1.reach).toBe(9800);
    expect(row1.frequency).toBeCloseTo(12500 / 9800, 3);
    expect(row1.clicks).toBe(410);
    expect(row1.spend).toBe(312.45);
    expect(row1.conversions).toBe(19);
    expect(row1.revenue).toBe(2840.5);

    const row2 = result.rows.find((r) => r.campaignId === 'cmpn_102')!;
    expect(row2.date).toBe('2026-10-02');
    expect(row2.spend).toBe(95.5);
    expect(row2.conversions).toBe(6);
    expect(row2.postClickConversions).toBe(4);
    expect(row2.postViewConversions).toBe(2);
    expect(row2.revenue).toBe(0);
    expect(row2.frequency).toBe(2);

    // Verify attribution_window_days and pagination cursor were passed
    const insightUrls = requestedUrls.filter((u) => u.includes('/ad_account/insights'));
    expect(insightUrls.some((u) => u.includes('attribution_window_days=14'))).toBe(true);
    expect(insightUrls.some((u) => u.includes('after=cursor_page_2'))).toBe(true);
  });

  it('fetches country, device, and platform breakdowns when includeBreakdowns is enabled and skips unsupported segments gracefully', async () => {
    const platformUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === `${OPENAI_ADS_API_BASE}/ad_account`) {
        return new Response(
          JSON.stringify({ id: 'adacct_bd_1', account_name: 'UNO BD', timezone: 'UTC', currency_code: 'USD' }),
          { status: 200 }
        );
      }
      const parsed = new URL(url);
      const seg = parsed.searchParams.get('segments[]');

      if (!seg) {
        return new Response(
          JSON.stringify({
            has_more: false,
            data: [
              {
                readable_time: '2026-11-10',
                campaign_id: 'cmp_1',
                campaign_name: 'AI Core',
                ad_group_id: 'ag_1',
                ad_group_name: 'Main Group',
                ad_id: 'ad_1',
                ad_name: 'Card A',
                impressions: 2000,
                clicks: 90,
                spend: 120.0,
                conversions: 5,
                order_created_attributed_sales: 600.0,
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (seg === 'country') {
        return new Response(
          JSON.stringify({
            has_more: false,
            data: [
              {
                readable_time: '2026-11-10',
                campaign_id: 'cmp_1',
                campaign_name: 'AI Core',
                country_name: 'US',
                country_impressions: 1600,
                country_reach: 1300,
                country_clicks: 75,
                country_spend: 98.5,
                conversions: 4,
                order_created_attributed_sales: 490,
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (seg === 'device') {
        return new Response(
          JSON.stringify({
            has_more: false,
            data: [
              {
                readable_time: '2026-11-10',
                campaign_id: 'cmp_1',
                campaign_name: 'AI Core',
                device_type: 'MOBILE_PHONE',
                device_impressions: 1100,
                device_clicks: 52,
                device_spend: 66.25,
                conversions: 3,
                order_created_attributed_sales: 340,
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (seg === 'platform') {
        platformUrls.push(url);
        return new Response(
          JSON.stringify({
            has_more: false,
            data: [
              {
                readable_time: '2026-11-10',
                campaign_id: 'cmp_1',
                campaign_name: 'AI Core',
                platform: 'ios',
                platform_impressions: 900,
                platform_reach: 780,
                platform_clicks: 44,
                platform_spend: 54.0,
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response('Not found', { status: 404 });
    });

    const conn = makeConn({
      includeBreakdowns: true,
      credentials: { apiKey: 'oai_ads_secret_key_never_leak_999', attributionWindow: '30' },
    });

    const result = await chatgptAdsConnector.fetchMetrics({
      connection: conn,
      config: testConfig,
      dateFrom: '2026-11-10',
      dateTo: '2026-11-10',
    });

    expect(result.rows).toHaveLength(1);
    expect(result.breakdowns).toHaveLength(3);

    const geo = result.breakdowns!.find((b) => b.breakdownType === 'geo')!;
    expect(geo.dimension1).toBe('US');
    expect(geo.spend).toBe(98.5);
    expect(geo.conversions).toBe(4);

    const dev = result.breakdowns!.find((b) => b.breakdownType === 'device')!;
    expect(dev.dimension1).toBe('mobile');
    expect(dev.spend).toBe(66.25);

    const plat = result.breakdowns!.find((b) => b.breakdownType === 'placement')!;
    expect(plat.dimension1).toBe('chatgpt');
    expect(plat.dimension2).toBe('ios');
    expect(plat.spend).toBe(54);
    expect(plat.conversions).toBe(0);

    // Platform segment must NOT send attribution_window_days (platform doesn't support conversions)
    expect(platformUrls[0]).not.toContain('attribution_window_days');
  });

  it('persists and queries ChatGPT Ads demo metrics and breakdowns through PostgreSQL end-to-end', async () => {
    const db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    const repo = new Repository(db, testConfig.encryptionKey);
    const queryService = new QueryService(repo);

    const conn = await repo.createConnection({
      connectorId: 'chatgpt_ads',
      name: 'ChatGPT Ads (Sandbox Demo)',
      authMode: 'demo',
      includeBreakdowns: true,
      lookbackDays: 14,
      credentials: { demo: true },
    });

    const demoResult = await chatgptAdsConnector.fetchMetrics({
      connection: conn,
      config: testConfig,
      dateFrom: '2026-11-01',
      dateTo: '2026-11-07',
    });

    expect(demoResult.rows.length).toBe(14); // 7 days * 2 campaigns
    expect(demoResult.breakdowns?.length).toBeGreaterThan(0);

    await repo.upsertMetrics(demoResult.rows);
    await repo.upsertBreakdowns(demoResult.breakdowns!);

    const queried = await queryService.queryMetrics({
      workspaceId: 'ws_default',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-07',
      sources: ['chatgpt_ads'],
      fields: ['source', 'campaign', 'impressions', 'clicks', 'spend', 'conversions', 'revenue', 'roas'],
      groupBy: ['source', 'campaign'],
    });

    expect(queried.rows.length).toBe(2);
    expect(queried.rows.every((r) => r.source === 'chatgpt_ads')).toBe(true);
    expect(Number(queried.rows[0].spend)).toBeGreaterThan(0);
    expect(Number(queried.rows[0].impressions)).toBeGreaterThan(0);

    const bd = await queryService.queryBreakdowns({
      workspaceId: 'ws_default',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-07',
      sources: ['chatgpt_ads'],
      breakdownTypes: ['placement'],
    });
    expect(bd.rows.length).toBeGreaterThan(0);
    expect(bd.rows.every((r) => r.dimension_1 === 'chatgpt')).toBe(true);

    await db.close();
  });

  it('clamps to account local date and steps back automatically if OpenAI rejects time_ranges.end as in the future', async () => {
    const requestedUntils: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === `${OPENAI_ADS_API_BASE}/ad_account`) {
        return new Response(
          JSON.stringify({
            id: 'adacct_tz_test',
            account_name: 'UNO Marketing - ChatGPT Ads',
            timezone: 'America/Los_Angeles',
            currency_code: 'USD',
          }),
          { status: 200 }
        );
      }

      const parsed = new URL(url);
      const rawRange = parsed.searchParams.get('time_ranges[]') || '{}';
      const range = JSON.parse(rawRange) as { since?: string; until?: string };
      requestedUntils.push(range.until || '');

      // Simulate OpenAI rejecting the first requested inclusive until date as in the future
      if (requestedUntils.length === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: '400: time_ranges.end cannot be in the future.',
              type: 'server_error',
              param: null,
              code: null,
            },
          }),
          { status: 400 }
        );
      }

      return new Response(
        JSON.stringify({
          has_more: false,
          data: [
            {
              readable_time: '2026-12-30',
              campaign_id: 'cmp_tz',
              campaign_name: 'AI Awareness',
              impressions: 1500,
              clicks: 45,
              spend: 55.2,
              conversions: 2,
              order_created_attributed_sales: 240,
            },
          ],
        }),
        { status: 200 }
      );
    });

    const result = await chatgptAdsConnector.fetchMetrics({
      connection: makeConn(),
      config: testConfig,
      dateFrom: '2026-11-04',
      dateTo: '2029-12-31', // far future date should be clamped to accountToday, then stepped back 1 day on 400
    });

    expect(requestedUntils.length).toBe(2);
    expect(requestedUntils[1] < requestedUntils[0]).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].spend).toBe(55.2);
  });
});
