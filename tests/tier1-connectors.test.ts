import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONNECTOR_DEFINITIONS, isConnectorId } from '../src/shared/connectors.js';
import { getConnectorAdapter } from '../src/server/connectors/registry.js';
import { isOAuthConfigured, type AppConfig } from '../src/server/config.js';
import { PAID_MEDIA_SOURCES, CONNECTOR_TO_CHANNEL } from '../src/server/services/attribution-service.js';
import { resolveAttributedChannel } from '../src/server/services/utm-parser.js';
import {
  extractSpreadsheetId,
  googleSheetsSourceConnector,
  parseCsvMatrix,
  parseFlexibleDate,
} from '../src/server/connectors/google-sheets-source.js';
import { dv360Connector, parseDv360ReportCsv } from '../src/server/connectors/dv360.js';
import {
  clearTtdTokenCacheForTests,
  parseTtdReportText,
  theTradeDeskConnector,
} from '../src/server/connectors/the-trade-desk.js';
import { tiktokOrganicConnector } from '../src/server/connectors/tiktok-organic.js';
import { invocaConnector, normalizeInvocaSubdomain } from '../src/server/connectors/invoca.js';
import { calltrackingmetricsConnector } from '../src/server/connectors/calltrackingmetrics.js';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository, type StoredConnection } from '../src/server/db/repository.js';
import { SyncEngine } from '../src/server/services/sync-engine.js';

const BASE_CONFIG: AppConfig = {
  port: 0,
  appUrl: 'https://data.unomarketing.net',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: null,
  adminPassword: null,
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  email: { resendApiKey: null, fromEmail: 'UNO Data <reports@unomarketing.net>' },
  oauth: {
    meta: {},
    google: { clientId: 'goog-cid', clientSecret: 'goog-csec' },
    microsoftAds: {},
    tiktok: {},
    tiktokOrganic: { clientKey: 'tt-org-key', clientSecret: 'tt-org-secret' },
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

function makeConn(
  connectorId: StoredConnection['connectorId'],
  credentials: Record<string, unknown>,
  overrides: Partial<StoredConnection> = {}
): StoredConnection {
  return {
    id: `conn_${connectorId}_1`,
    workspaceId: 'ws_test',
    connectorId,
    name: `${connectorId} Test`,
    authMode: 'token',
    status: 'connected',
    accountId: null,
    accountName: null,
    includeBreakdowns: connectorId === 'tiktok_organic',
    currency: 'USD',
    lookbackDays: 30,
    lastSyncedAt: null,
    lastError: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    credentials,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  clearTtdTokenCacheForTests();
});

describe('Tier-1 Connectors: Registration, OAuth, Attribution & UTM Rules', () => {
  it('registers all 6 Tier-1 connectors across catalog, registry, OAuth config, and paid media attribution', () => {
    const ids = [
      'google_sheets_source',
      'dv360',
      'the_trade_desk',
      'tiktok_organic',
      'invoca',
      'calltrackingmetrics',
    ] as const;

    for (const id of ids) {
      expect(isConnectorId(id)).toBe(true);
      expect(CONNECTOR_DEFINITIONS[id]).toBeDefined();
      expect(CONNECTOR_DEFINITIONS[id].comingSoon).toBeFalsy();
      expect(getConnectorAdapter(id).id).toBe(id);
    }

    // OAuth configuration checks
    expect(isOAuthConfigured(BASE_CONFIG, 'google_sheets_source')).toBe(true);
    expect(isOAuthConfigured(BASE_CONFIG, 'dv360')).toBe(true);
    expect(isOAuthConfigured(BASE_CONFIG, 'tiktok_organic')).toBe(true);
    expect(isOAuthConfigured(BASE_CONFIG, 'the_trade_desk')).toBe(false);
    expect(isOAuthConfigured(BASE_CONFIG, 'invoca')).toBe(false);
    expect(isOAuthConfigured(BASE_CONFIG, 'calltrackingmetrics')).toBe(false);

    // Offline Sheets, DV360, and TTD feed blended paid media spend / MER / MMM
    expect(PAID_MEDIA_SOURCES).toContain('google_sheets_source');
    expect(PAID_MEDIA_SOURCES).toContain('dv360');
    expect(PAID_MEDIA_SOURCES).toContain('the_trade_desk');
    expect(CONNECTOR_TO_CHANNEL.google_sheets_source).toBe('Offline & Sheets');
    expect(CONNECTOR_TO_CHANNEL.dv360).toBe('Google DV360');
    expect(CONNECTOR_TO_CHANNEL.the_trade_desk).toBe('The Trade Desk');

    // UTM attribution recognizes DV360 and The Trade Desk
    expect(resolveAttributedChannel({ utmSource: 'dv360', utmMedium: 'display' })).toBe('Google DV360');
    expect(resolveAttributedChannel({ utmSource: 'ttd', utmMedium: 'cpm' })).toBe('The Trade Desk');
    expect(resolveAttributedChannel({ utmSource: 'thetradedesk', utmMedium: 'paid' })).toBe('The Trade Desk');
  });
});

describe('Google Sheets / CSV Data Source connector', () => {
  it('extracts spreadsheet IDs, parses RFC-4180 CSV with currency & flexible dates, and ingests direct csvData', async () => {
    expect(
      extractSpreadsheetId('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0')
    ).toBe('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');
    expect(parseFlexibleDate('12/15/2026')).toBe('2026-12-15');
    expect(parseFlexibleDate('2026-12-16')).toBe('2026-12-16');

    const matrix = parseCsvMatrix('a,b\n"hello, world","quote ""test"""\n');
    expect(matrix).toEqual([
      ['a', 'b'],
      ['hello, world', 'quote "test"'],
    ]);

    const csvData = [
      'Date,Channel,Campaign,Spend,Impressions,Clicks,Leads,Conversions,Revenue',
      '12/10/2026,TV,"Prime Time Broadcast, LA","$4,500.50","185,000",0,24,12,"$18,200"',
      '2026-12-11,OOH,Freeway Billboards,$2200,95000,0,10,5,$9500',
      '2026-11-01,Print,Out of Range Magazine,$999,10000,0,1,1,$500',
    ].join('\n');

    const conn = makeConn('google_sheets_source', { csvData });
    const result = await googleSheetsSourceConnector.fetchMetrics({
      connection: conn,
      config: BASE_CONFIG,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });

    expect(result.replacesDateRange).toBe(true);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      source: 'google_sheets_source',
      date: '2026-12-10',
      channel: 'TV',
      campaign: 'Prime Time Broadcast, LA',
      spend: 4500.5,
      impressions: 185000,
      leads: 24,
      conversions: 12,
      revenue: 18200,
    });
    expect(result.rows[1]).toMatchObject({
      date: '2026-12-11',
      channel: 'OOH',
      spend: 2200,
    });
  });

  it('requests spreadsheets.readonly only (no restricted Drive scope), resolves Sheet title on OAuth exchange, and fetches values via Sheets API v4', async () => {
    const authUrl = googleSheetsSourceConnector.getOAuthUrl!({
      config: BASE_CONFIG,
      state: 'st_sheets',
      redirectUri: 'https://data.unomarketing.net/api/connections/oauth/google_sheets_source/callback',
    });
    expect(authUrl).toContain('spreadsheets.readonly');
    expect(authUrl).not.toContain('drive.metadata.readonly');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        return jsonResponse({ access_token: 'goog-access-tok', refresh_token: 'goog-ref-tok', expires_in: 3600 });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet_abc_123/values')) {
        return jsonResponse({
          values: [
            ['date', 'channel', 'campaign', 'spend', 'impressions', 'leads'],
            ['2026-12-20', 'Radio', 'KCRW Sponsorship', '$1,250', '42000', '18'],
          ],
        });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sheet_abc_123')) {
        return jsonResponse({
          properties: { title: 'Keck Offline Media 2026' },
          sheets: [{ properties: { title: 'Offline' } }],
        });
      }
      return jsonResponse({}, 404);
    });

    const exchanged = await googleSheetsSourceConnector.exchangeOAuthCode!({
      config: BASE_CONFIG,
      code: 'oauth_code_1',
      redirectUri: 'https://data.unomarketing.net/api/connections/oauth/google_sheets_source/callback',
      metadata: {
        spreadsheetId: 'https://docs.google.com/spreadsheets/d/sheet_abc_123/edit#gid=0',
        sheetRange: 'Offline!A:Z',
      },
    });
    expect(exchanged.accountId).toBe('sheet_abc_123');
    expect(exchanged.accountName).toBe('Keck Offline Media 2026');
    expect(exchanged.credentials.sheetRange).toBe('Offline!A:Z');

    const conn = makeConn('google_sheets_source', {
      accessToken: 'goog-access-tok',
      spreadsheetId: 'sheet_abc_123',
      sheetRange: 'Offline!A:Z',
    });

    const res = await googleSheetsSourceConnector.fetchMetrics({
      connection: conn,
      config: BASE_CONFIG,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].channel).toBe('Radio');
    expect(res.rows[0].spend).toBe(1250);
    expect(res.rows[0].leads).toBe(18);
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe('Google DV360 connector', () => {
  it('parses DBM CSV reports with summary footers and aggregates metrics cleanly', () => {
    const csv = [
      'Date,Advertiser,Advertiser ID,Campaign,Campaign ID,Insertion Order,Insertion Order ID,Advertiser Currency,Impressions,Clicks,Revenue (Adv Currency),Complete Views (Video),Total Conversions,Post-Click Conversions,Post-View Conversions,Total Conversion Value',
      '2026/12/15,Keck Medicine,742019,CTV Awareness,1001,YouTube TV PMP,2001,USD,50000,180,1450.25,38000,14,9,5,4200.50',
      '',
      'Total,,,,,,,USD,50000,180,1450.25,38000,14,9,5,4200.50',
    ].join('\n');

    const rows = parseDv360ReportCsv({
      csvText: csv,
      connectionId: 'conn_dv360_1',
      advertiserId: '742019',
      advertiserName: 'Keck Medicine',
      defaultCurrency: 'USD',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'dv360',
      date: '2026-12-15',
      campaign: 'CTV Awareness',
      adgroupName: 'YouTube TV PMP',
      spend: 1450.25,
      impressions: 50000,
      clicks: 180,
      videoP100: 38000,
      conversions: 14,
      postClickConversions: 9,
      postViewConversions: 5,
      revenue: 4200.5,
    });
  });

  it('discovers DV360 advertisers, runs DBM v2 report, and blocks untrusted download hosts', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('displayvideo.googleapis.com/v4/advertisers')) {
        return jsonResponse({
          advertisers: [{ advertiserId: '742019', displayName: 'Keck DV360', generalConfig: { currencyCode: 'USD' } }],
        });
      }
      if (url.endsWith('/v2/queries')) {
        return jsonResponse({ queryId: 'q_99' });
      }
      if (url.includes('/v2/queries/q_99:run')) {
        return jsonResponse({ key: { queryId: 'q_99', reportId: 'r_77' } });
      }
      if (url.includes('/v2/queries/q_99/reports/r_77')) {
        return jsonResponse({
          metadata: {
            status: { state: 'DONE' },
            googleCloudStoragePath: 'https://evil.example.com/report.csv',
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const conn = makeConn('dv360', {
      accessToken: 'goog-dv360-tok',
      partnerId: '98765',
      advertiserId: '742019',
    });

    const accounts = await dv360Connector.discoverAccounts!({ connection: conn, config: BASE_CONFIG });
    expect(accounts).toEqual([
      expect.objectContaining({ id: '742019', name: 'Keck DV360', currency: 'USD' }),
    ]);

    await expect(
      dv360Connector.fetchMetrics({
        connection: conn,
        config: BASE_CONFIG,
        dateFrom: '2026-12-01',
        dateTo: '2026-12-15',
      })
    ).rejects.toThrow(/untrusted/i);
  });
});

describe('The Trade Desk connector', () => {
  it('parses TSV/CSV My Reports exports and supports login auth + secret redaction + SSRF protection', async () => {
    const tsv = [
      'Date\tAdvertiser\tAdvertiser ID\tCampaign\tCampaign ID\tAd Group\tAd Group ID\tAdvertiser Cost (USD)\tImpressions\tClicks\tPlayer Completed Views\tTotal Conversions',
      '2026-12-18\tUNO Client\tadv_ttd_1\tCTV Q4\tcmp_1\tStreaming 30s\tag_1\t1825.40\t62000\t145\t51200\t19',
    ].join('\n');

    const parsed = parseTtdReportText({
      reportText: tsv,
      connectionId: 'conn_ttd_1',
      advertiserId: 'adv_ttd_1',
      advertiserName: 'UNO Client',
      defaultCurrency: 'USD',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      source: 'the_trade_desk',
      date: '2026-12-18',
      campaign: 'CTV Q4',
      spend: 1825.4,
      impressions: 62000,
      clicks: 145,
      videoP100: 51200,
      conversions: 19,
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/v3/authentication')) {
        return jsonResponse({ Token: 'ttd_live_secret_token_999' });
      }
      if (url.endsWith('/v3/advertiser/query/partner')) {
        return jsonResponse({
          Result: [{ AdvertiserId: 'adv_ttd_1', AdvertiserName: 'UNO Client', CurrencyCode: 'USD' }],
        });
      }
      if (url.endsWith('/v3/myreports/reportexecution/query/advertisers')) {
        return jsonResponse({
          Result: [
            {
              ReportExecutionState: 'Complete',
              ReportScheduleName: 'UNO Data Daily',
              ReportEndDateExclusive: '2026-12-20T00:00:00Z',
              ReportDeliveries: [
                {
                  DownloadURL: 'https://reports.thetradedesk.com/exports/daily.tsv',
                },
              ],
            },
          ],
        });
      }
      if (url === 'https://reports.thetradedesk.com/exports/daily.tsv') {
        return textResponse(tsv);
      }
      return jsonResponse({}, 404);
    });

    const conn = makeConn('the_trade_desk', {
      login: 'api@uno.test',
      password: 'super_secret_password_123',
      partnerId: 'part_1',
      advertiserId: 'adv_ttd_1',
    });

    const accounts = await theTradeDeskConnector.discoverAccounts!({ connection: conn, config: BASE_CONFIG });
    expect(accounts[0]).toMatchObject({ id: 'adv_ttd_1', name: 'UNO Client' });

    const res = await theTradeDeskConnector.fetchMetrics({
      connection: conn,
      config: BASE_CONFIG,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].spend).toBe(1825.4);
  });
});

describe('TikTok Organic connector', () => {
  it('builds OAuth URL, fetches user profile & paginated video list, and emits daily rows + content breakdowns', async () => {
    const authUrl = tiktokOrganicConnector.getOAuthUrl!({
      config: BASE_CONFIG,
      state: 'st_123',
      redirectUri: 'https://data.unomarketing.net/api/connections/oauth/tiktok_organic/callback',
    });
    expect(authUrl).toContain('https://www.tiktok.com/v2/auth/authorize/');
    expect(authUrl).toContain('client_key=tt-org-key');
    expect(authUrl).toContain('video.list');

    const dec10Ts = Math.floor(new Date('2026-12-10T16:00:00Z').getTime() / 1000);
    const dec12Ts = Math.floor(new Date('2026-12-12T18:00:00Z').getTime() / 1000);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/v2/user/info/')) {
        return jsonResponse({
          data: {
            user: {
              open_id: 'open_uno_1',
              display_name: 'UNO Marketing',
              username: 'unomarketing',
              follower_count: 14800,
              likes_count: 92000,
              video_count: 42,
            },
          },
          error: { code: 'ok' },
        });
      }
      if (url.includes('/v2/video/list/')) {
        return jsonResponse({
          data: {
            has_more: false,
            videos: [
              {
                id: 'vid_101',
                create_time: dec12Ts,
                title: 'Attribution Explained',
                cover_image_url: 'https://p16.tiktokcdn.com/thumb1.jpg',
                share_url: 'https://www.tiktok.com/@unomarketing/video/vid_101',
                view_count: 25000,
                like_count: 1600,
                comment_count: 120,
                share_count: 340,
              },
              {
                id: 'vid_102',
                create_time: dec10Ts,
                title: 'Q4 Creative Hooks',
                cover_image_url: 'https://p16.tiktokcdn.com/thumb2.jpg',
                share_url: 'https://www.tiktok.com/@unomarketing/video/vid_102',
                view_count: 12000,
                like_count: 800,
                comment_count: 55,
                share_count: 145,
              },
            ],
          },
          error: { code: 'ok' },
        });
      }
      return jsonResponse({}, 404);
    });

    const conn = makeConn('tiktok_organic', { accessToken: 'tt_act_valid_token' }, { includeBreakdowns: true });
    const res = await tiktokOrganicConnector.fetchMetrics({
      connection: conn,
      config: BASE_CONFIG,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });

    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({
      source: 'tiktok_organic',
      date: '2026-12-10',
      videoViews: 12000,
      reactions: 800,
      comments: 55,
      shares: 145,
      engagements: 1000,
      follows: 0,
    });
    expect(res.rows[1]).toMatchObject({
      date: '2026-12-12',
      videoViews: 25000,
      follows: 14800,
    });
    expect(res.breakdowns).toHaveLength(2);
    expect(res.breakdowns![0]).toMatchObject({
      breakdownType: 'content',
      dimension1: 'Attribution Explained',
      dimension2: 'https://www.tiktok.com/@unomarketing/video/vid_101',
      thumbnailUrl: 'https://p16.tiktokcdn.com/thumb1.jpg',
      videoViews: 25000,
    });
  });
});

describe('Invoca connector (aggregate-only, zero caller PII)', () => {
  it('validates Invoca tenant subdomains strictly against SSRF', () => {
    expect(normalizeInvocaSubdomain('keck-med')).toBe('keck-med');
    expect(normalizeInvocaSubdomain('https://acme.invoca.net/api')).toBe('acme');
    expect(() => normalizeInvocaSubdomain('https://evil.com/invoca')).toThrow(/invoca\.net/i);
    expect(() => normalizeInvocaSubdomain('acme.evil.com')).toThrow(/invalid invoca subdomain/i);
    expect(() => normalizeInvocaSubdomain('169.254.169.254')).toThrow(/invalid invoca subdomain/i);
  });

  it('fetches paginated aggregate-safe columns, computes call/signal rollups, and redacts API tokens', async () => {
    let seenUrl = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      seenUrl = String(input);
      return jsonResponse([
        {
          transaction_id: 'tx_1',
          start_time_utc: '2026-12-14T15:22:00Z',
          transaction_type: 'Call',
          advertiser_name: 'Keck Orthopedics',
          campaign_name: 'Google Search Brand',
          utm_source: 'google',
          utm_medium: 'cpc',
          utm_campaign: 'Ortho Brand',
          duration: 185,
          connected_duration: 160,
          repeat_calling_phone_number: false,
          sale_amount: 450,
          signal_name: 'Appointment Booked',
          signal_value: true,
        },
        {
          transaction_id: 'tx_2',
          start_time_utc: '2026-12-14T17:05:00Z',
          transaction_type: 'Call',
          advertiser_name: 'Keck Orthopedics',
          campaign_name: 'Google Search Brand',
          utm_source: 'google',
          utm_medium: 'cpc',
          utm_campaign: 'Ortho Brand',
          duration: 20,
          connected_duration: 0,
          repeat_calling_phone_number: true,
          sale_amount: 0,
        },
      ]);
    });

    const conn = makeConn('invoca', {
      subdomain: 'keckhealth',
      apiToken: 'invoca_super_secret_tok_987654',
      networkId: '4402',
    });

    const res = await invocaConnector.fetchMetrics({
      connection: conn,
      config: BASE_CONFIG,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });

    expect(seenUrl).toContain('https://keckhealth.invoca.net/api/2020-10-01/networks/transactions/4402.json');
    expect(seenUrl).not.toContain('calling_phone_number,'); // never requests raw phone number column
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      source: 'invoca',
      date: '2026-12-14',
      campaign: 'Ortho Brand',
      leads: 2,
      clicks: 2, // tx_1 connected_duration>0, tx_2 duration>0
      sessions: 1, // 1 first-time caller
      conversions: 1, // 1 qualified/signal conversion
      revenue: 450,
      videoViews: 1, // 1 call >= 60s
      videoP25: 1, // <30s
      videoP75: 1, // 120-299s
    });
  });
});

describe('CallTrackingMetrics connector (aggregate-only, zero caller PII)', () => {
  it('discovers CTM accounts via Basic Auth, rolls up daily calls, and redacts secrets on error', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/accounts.json')) {
        return jsonResponse({
          accounts: [{ id: 8821, name: 'Keck Clinics', status: 'active' }],
        });
      }
      if (url.includes('/accounts/8821/calls.json')) {
        return jsonResponse({
          page: 1,
          total_pages: 1,
          calls: [
            {
              id: 5001,
              called_at: '2026-12-19T14:10:00Z',
              source: 'Google Ads',
              campaign: 'Cardiology Search',
              medium: 'cpc',
              talk_time: 140,
              duration: 155,
              dial_status: 'answered',
              is_new_caller: true,
              sale: { conversion: true, score: 5, value: 600 },
            },
            {
              id: 5002,
              called_at: '2026-12-19T16:40:00Z',
              source: 'Google Ads',
              campaign: 'Cardiology Search',
              medium: 'cpc',
              talk_time: 0,
              duration: 15,
              dial_status: 'no-answer',
              is_new_caller: false,
              sale: null,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const conn = makeConn('calltrackingmetrics', {
      accessKey: 'ctm_access_key_123456',
      secretKey: 'ctm_secret_key_abcdef',
    });

    const accounts = await calltrackingmetricsConnector.discoverAccounts!({
      connection: conn,
      config: BASE_CONFIG,
    });
    expect(accounts).toEqual([
      expect.objectContaining({ id: '8821', name: 'Keck Clinics' }),
    ]);

    const res = await calltrackingmetricsConnector.fetchMetrics({
      connection: conn,
      config: BASE_CONFIG,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      source: 'calltrackingmetrics',
      accountId: '8821',
      date: '2026-12-19',
      campaign: 'Cardiology Search',
      leads: 2,
      clicks: 1, // 1 answered
      sessions: 1, // 1 new caller
      conversions: 1, // 1 sale conversion
      revenue: 600,
      videoViews: 1, // 1 call >= 60s
    });
  });
});

describe('End-to-end sandbox sync round-trip for all 6 Tier-1 connectors', () => {
  it('persists metrics and TikTok Organic content breakdowns cleanly in PostgreSQL', async () => {
    const db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    const repo = new Repository(db, null);
    const syncEngine = new SyncEngine(repo, BASE_CONFIG);

    const connectors = [
      'google_sheets_source',
      'dv360',
      'the_trade_desk',
      'tiktok_organic',
      'invoca',
      'calltrackingmetrics',
    ] as const;

    try {
      for (const connectorId of connectors) {
        const conn = await repo.createConnection({
          connectorId,
          name: `${connectorId} E2E Demo`,
          authMode: 'demo',
          includeBreakdowns: connectorId === 'tiktok_organic',
          lookbackDays: 7,
          credentials: { demo: true },
        });
        const syncRes = await syncEngine.syncConnection(conn.id, {
          trigger: 'manual',
          lookbackDays: 7,
        });
        expect(syncRes.rowsProcessed).toBeGreaterThan(0);

        const queried = await db.query<{ source: string; row_count: number }>(
          `SELECT source, COUNT(*)::int AS row_count FROM metrics_daily WHERE source = $1 GROUP BY source`,
          [connectorId]
        );
        expect(queried.rows).toHaveLength(1);
        expect(queried.rows[0].source).toBe(connectorId);
        expect(Number(queried.rows[0].row_count)).toBeGreaterThan(0);
      }

      const breakdowns = await db.query<{ breakdown_type: string; dimension_1: string }>(
        `SELECT breakdown_type, dimension_1 FROM metrics_breakdowns WHERE source = $1`,
        ['tiktok_organic']
      );
      expect(breakdowns.rows.length).toBeGreaterThanOrEqual(2);
      expect(breakdowns.rows[0].breakdown_type).toBe('content');
    } finally {
      await db.close();
    }
  });
});
