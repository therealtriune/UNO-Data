import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONNECTOR_DEFINITIONS, CONNECTOR_LIST } from '../src/shared/connectors.js';
import { DASHBOARD_METRICS } from '../src/shared/dashboards.js';
import { FIELD_CATALOG } from '../src/shared/fields.js';
import type { ConnectionWithSecrets } from '../src/shared/types.js';
import type { AppConfig } from '../src/server/config.js';
import { getConnectorAdapter } from '../src/server/connectors/registry.js';
import { siteimproveConnector } from '../src/server/connectors/siteimprove.js';
import { createDatabase } from '../src/server/db/index.js';
import { Repository } from '../src/server/db/repository.js';
import { runMigrations } from '../src/server/db/schema.js';
import { executeDashboardWidgets } from '../src/server/services/dashboard-query.js';
import { QueryService } from '../src/server/services/query-service.js';

const dummyConfig = {
  port: 0,
  appUrl: 'http://localhost:3001',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'e'.repeat(64),
  adminPassword: null,
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  email: { resendApiKey: null, fromEmail: 'test@example.com' },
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
} as AppConfig;

function makeConnection(overrides?: Partial<ConnectionWithSecrets>): ConnectionWithSecrets {
  return {
    id: 'conn_si_test',
    workspaceId: 'ws_default',
    connectorId: 'siteimprove',
    name: 'Siteimprove — Keck',
    authMode: 'token',
    status: 'connected',
    accountId: '1042',
    accountName: 'keckmedicine.org',
    clientName: 'Keck Medicine',
    includeBreakdowns: true,
    currency: 'USD',
    lookbackDays: 30,
    lastSyncedAt: null,
    lastError: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    credentials: {
      username: 'analytics@keck.example',
      apiKey: 'secret_si_key_123',
      siteId: '1042',
      region: 'us',
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Siteimprove connector metadata & registration', () => {
  it('registers siteimprove in definitions, list, adapter registry, fields, and dashboard metrics', () => {
    const def = CONNECTOR_DEFINITIONS.siteimprove;
    expect(def).toBeDefined();
    expect(def.comingSoon).toBeFalsy();
    expect(def.supportsToken).toBe(true);
    expect(def.supportsOAuth).toBe(false);
    expect(def.supportedBreakdownTypes).toEqual(['content', 'device']);
    expect(CONNECTOR_LIST.some((c) => c.id === 'siteimprove')).toBe(true);
    expect(getConnectorAdapter('siteimprove')).toBe(siteimproveConnector);

    const fieldIds = new Set(FIELD_CATALOG.map((f) => f.id));
    for (const id of ['dci_score', 'a11y_score', 'qa_score', 'seo_score', 'issue_count']) {
      expect(fieldIds.has(id)).toBe(true);
    }

    const issueMetric = DASHBOARD_METRICS.find((m) => m.id === 'issue_count');
    expect(issueMetric?.invertDelta).toBe(true);
  });
});

describe('Siteimprove API v2 adapter', () => {
  it('uses HTTP Basic Auth and selects US vs EU base URLs', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seen.push({ url, auth: headers.get('Authorization') });
      return jsonResponse({
        items: [{ id: 1042, site_name: 'keckmedicine.org', product: ['dci', 'a11y'] }],
      });
    });

    const expectedAuth = `Basic ${Buffer.from('analytics@keck.example:secret_si_key_123', 'utf8').toString('base64')}`;

    const usSites = await siteimproveConnector.discoverAccounts!({
      connection: makeConnection({ credentials: { username: 'analytics@keck.example', apiKey: 'secret_si_key_123', region: 'us' } }),
      config: dummyConfig,
    });
    const euSites = await siteimproveConnector.discoverAccounts!({
      connection: makeConnection({ credentials: { username: 'analytics@keck.example', apiKey: 'secret_si_key_123', region: 'eu' } }),
      config: dummyConfig,
    });

    expect(usSites).toEqual([{ id: '1042', name: 'keckmedicine.org', currency: 'USD' }]);
    expect(euSites).toEqual([{ id: '1042', name: 'keckmedicine.org', currency: 'USD' }]);
    expect(seen[0]).toEqual({ url: 'https://api.siteimprove.com/v2/sites?page_size=100', auth: expectedAuth });
    expect(seen[1]).toEqual({ url: 'https://api.eu.siteimprove.com/v2/sites?page_size=100', auth: expectedAuth });
  });

  it('fetches DCI overview, history, fallback A11y summary, and Analytics traffic', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/sites?page_size=100')) {
        return jsonResponse({
          items: [{ id: 1042, site_name: 'keckmedicine.org', product: ['dci', 'a11y', 'analytics'] }],
        });
      }
      if (url.includes('/dci/overview')) {
        return jsonResponse({
          total: 84.5,
          a11y: { total: 88.2 },
          qa: { total: 83.1 },
          seo: { total: 82.2 },
        });
      }
      if (url.includes('/a11y/overview/summary')) {
        return jsonResponse({ error: 'Not Found' }, 404);
      }
      if (url.includes('/accessibility/overview/summary')) {
        return jsonResponse({ issues: { confirmed: 37 } });
      }
      if (url.includes('/dci/history')) {
        return jsonResponse({
          items: [
            { timestamp: '2026-12-24T00:00:00Z', total: 80, a11y: 84, qa: 80, seo: 76 },
            { timestamp: '2026-12-25T00:00:00Z', total: 82, a11y: 86, qa: 82, seo: 78 },
          ],
        });
      }
      if (url.includes('/analytics/overview/history')) {
        return jsonResponse({
          items: [
            { timestamp: '2026-12-24', visits: 1200, page_views: 3100, unique_visitors: 950 },
            { timestamp: '2026-12-26', visits: 1500, page_views: 3900, unique_visitors: 1180 },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const result = await siteimproveConnector.fetchMetrics({
      connection: makeConnection(),
      dateFrom: '2026-12-24',
      dateTo: '2026-12-26',
      config: dummyConfig,
    });

    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({
      source: 'siteimprove',
      date: '2026-12-24',
      dciScore: 80,
      a11yScore: 84,
      qaScore: 80,
      seoScore: 76,
      sessions: 1200,
      pageviews: 3100,
      users: 950,
    });
    expect(result.rows[2]).toMatchObject({
      source: 'siteimprove',
      date: '2026-12-26',
      dciScore: 84.5,
      a11yScore: 88.2,
      qaScore: 83.1,
      seoScore: 82.2,
      issueCount: 37,
      sessions: 1500,
      pageviews: 3900,
      users: 1180,
    });
  });

  it('gracefully skips optional Analytics endpoints returning 403/404', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/sites?page_size=100')) {
        return jsonResponse({ items: [{ id: 1042, site_name: 'keckmedicine.org' }] });
      }
      if (url.includes('/dci/overview')) {
        return jsonResponse({ total: 79.5, a11y: { total: 80 }, qa: { total: 81 }, seo: { total: 77.5 } });
      }
      if (url.includes('/a11y/overview/summary')) {
        return jsonResponse({ issues: { confirmed: 19 } });
      }
      if (url.includes('/dci/history')) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }
      if (url.includes('/analytics/')) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }
      return jsonResponse({ error: 'Not Found' }, 404);
    });

    const result = await siteimproveConnector.fetchMetrics({
      connection: makeConnection(),
      dateFrom: '2026-12-25',
      dateTo: '2026-12-26',
      config: dummyConfig,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      date: '2026-12-26',
      dciScore: 79.5,
      issueCount: 19,
      sessions: 0,
    });
    expect(result.breakdowns).toEqual([]);
  });

  it('fetches content (confirmed issues + popular pages) and device breakdowns', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/sites?page_size=100')) {
        return jsonResponse({ items: [{ id: 1042, site_name: 'keckmedicine.org', product: ['a11y', 'analytics'] }] });
      }
      if (url.includes('/a11y/issue_kinds/confirmed/issues')) {
        return jsonResponse({
          items: [{ help: 'Images must have alternate text', conformance_level: 'A', occurrences: 14 }],
        });
      }
      if (url.includes('/analytics/content/most_popular_pages')) {
        return jsonResponse({
          items: [{ title: 'Find a Doctor', url: 'https://keckmedicine.org/find-a-doctor', visits: 4200, page_views: 8900 }],
        });
      }
      if (url.includes('/analytics/visitors/devices')) {
        return jsonResponse({
          items: [{ device_type: 'Mobile', visits: 6500, page_views: 13200 }],
        });
      }
      return jsonResponse({}, 404);
    });

    const result = await siteimproveConnector.fetchMetrics({
      connection: makeConnection({ includeBreakdowns: true }),
      dateFrom: '2026-12-20',
      dateTo: '2026-12-26',
      config: dummyConfig,
    });

    const rows = result.breakdowns || [];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      breakdownType: 'content',
      dimension1: 'Images must have alternate text',
      dimension2: 'A',
      campaign: 'Accessibility Issue',
      impressions: 14,
    });
    expect(rows[1]).toMatchObject({
      breakdownType: 'content',
      dimension1: 'Find a Doctor',
      campaign: 'Popular Page',
      sessions: 4200,
      pageviews: 8900,
    });
    expect(rows[2]).toMatchObject({
      breakdownType: 'device',
      dimension1: 'Mobile',
      campaign: 'Visitor Devices',
      sessions: 6500,
      pageviews: 13200,
    });
  });

  it('supports sandbox demo mode for metrics and breakdowns', async () => {
    const conn = makeConnection({ authMode: 'demo', accountId: null, accountName: null, includeBreakdowns: true });
    const metrics = await siteimproveConnector.fetchMetrics({
      connection: conn,
      dateFrom: '2026-12-24',
      dateTo: '2026-12-26',
      config: dummyConfig,
    });
    expect(metrics.rows).toHaveLength(3);
    expect(metrics.rows[0].dciScore).toBeGreaterThan(0);
    expect(metrics.rows[0].issueCount).toBeGreaterThan(0);

    const breakdowns = metrics.breakdowns || [];
    expect(breakdowns.some((r) => r.breakdownType === 'content')).toBe(true);
    expect(breakdowns.some((r) => r.breakdownType === 'device')).toBe(true);
  });
});

describe('Siteimprove database & AVG aggregation round-trip', () => {
  it('stores all 5 columns, exposes them in uno_looker_metrics, and averages across days', async () => {
    const db = await createDatabase(dummyConfig);
    try {
      await runMigrations(db);
      const repo = new Repository(db, dummyConfig.encryptionKey);
      const conn = await repo.createConnection({
        connectorId: 'siteimprove',
        name: 'Siteimprove Test',
        authMode: 'demo',
        accountId: '1042',
        accountName: 'keckmedicine.org',
        credentials: { demo: true },
      });
      expect(conn.includeBreakdowns).toBe(true);

      await repo.upsertMetrics([
        {
          source: 'siteimprove',
          connectionId: conn.id,
          accountId: '1042',
          accountName: 'keckmedicine.org',
          date: '2026-12-24',
          campaignId: 'si_site_health',
          campaign: 'Site Health',
          adgroupId: 'all',
          adgroupName: 'All Pages',
          adId: 'site_overview',
          adName: 'Site Overview',
          channel: 'Web Quality & Analytics',
          currency: 'USD',
          sessions: 1000,
          users: 800,
          pageviews: 2500,
          dciScore: 80,
          a11yScore: 82,
          qaScore: 84,
          seoScore: 74,
          issueCount: 40,
        },
        {
          source: 'siteimprove',
          connectionId: conn.id,
          accountId: '1042',
          accountName: 'keckmedicine.org',
          date: '2026-12-25',
          campaignId: 'si_site_health',
          campaign: 'Site Health',
          adgroupId: 'all',
          adgroupName: 'All Pages',
          adId: 'site_overview',
          adName: 'Site Overview',
          channel: 'Web Quality & Analytics',
          currency: 'USD',
          sessions: 1500,
          users: 1100,
          pageviews: 3500,
          dciScore: 90,
          a11yScore: 88,
          qaScore: 92,
          seoScore: 90,
          issueCount: 20,
        },
      ]);

      const viewRes = await db.query<{
        dci_score: number;
        a11y_score: number;
        qa_score: number;
        seo_score: number;
        issue_count: number;
      }>(
        `SELECT dci_score, a11y_score, qa_score, seo_score, issue_count
         FROM uno_looker_metrics
         WHERE source = 'siteimprove'
         ORDER BY date ASC`
      );
      expect(viewRes.rows).toHaveLength(2);
      expect(Number(viewRes.rows[0].dci_score)).toBe(80);
      expect(Number(viewRes.rows[1].issue_count)).toBe(20);

      const qs = new QueryService(repo);
      const grouped = await qs.queryMetrics({
        sources: ['siteimprove'],
        dateFrom: '2026-12-24',
        dateTo: '2026-12-25',
        groupBy: ['source'],
        fields: ['source', 'dci_score', 'a11y_score', 'qa_score', 'seo_score', 'issue_count', 'sessions'],
      });
      expect(grouped.rows).toHaveLength(1);
      expect(grouped.rows[0]).toEqual({
        source: 'siteimprove',
        dci_score: 85,
        a11y_score: 85,
        qa_score: 88,
        seo_score: 82,
        issue_count: 30,
        sessions: 2500,
      });

      const widgetRes = await executeDashboardWidgets(
        repo,
        [
          {
            id: 'w_dci',
            type: 'kpi',
            title: 'Avg DCI Score',
            colSpan: 3,
            config: {
              dataset: 'metrics',
              metrics: ['dci_score', 'issue_count', 'sessions'],
            },
          },
        ],
        {
          dateFrom: '2026-12-24',
          dateTo: '2026-12-25',
        }
      );
      expect(widgetRes.w_dci.error).toBeUndefined();
      expect(widgetRes.w_dci.totals).toEqual({
        dci_score: 85,
        issue_count: 30,
        sessions: 2500,
      });
    } finally {
      await db.close();
    }
  });
});
