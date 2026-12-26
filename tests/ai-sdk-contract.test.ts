import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import {
  buildAiDashboardEditSystemPrompt,
  buildAiDashboardSystemPrompt,
  type AiPromptContext,
} from '../src/server/services/ai-dashboard-prompt.js';
import { resolveQueryFields, resolveQueryGroupBy } from '../src/server/services/ai-sdk-normalize.js';
import { isKnownDatePreset, resolveDateRange } from '../src/shared/fields.js';
import { compileSandboxedHtml } from '../src/web/components/AiDashboardFrame.js';

type Row = Record<string, any>;

const config: AppConfig = {
  port: 0,
  appUrl: 'http://localhost:3001',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'a'.repeat(64),
  adminPassword: null,
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  email: { resendApiKey: null, fromEmail: 'UNO Data Reports <reports@example.com>' },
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

const promptContext: AiPromptContext = {
  dashboardTitle: 'Contract',
  layoutMode: 'landscape_16_9',
  clientScope: null,
  accountScope: [],
  availableAccounts: [],
};

const sum = (rows: Row[], key: string) => rows.reduce((total, r) => total + Number(r[key] || 0), 0);

describe('window.UNO data contract', () => {
  let db: Database;
  let app: Express;
  let dashboardId: string;

  const post = (body: Row) => request(app).post(`/api/dashboards/${dashboardId}/sdk-query`).send(body);
  const sdk = async (body: Row): Promise<Row> => {
    const res = await post(body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data;
  };
  const rejects = async (body: Row, message: RegExp) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
  };

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    app = createApp(new Repository(db, config.encryptionKey), config).app;
    expect((await request(app).post('/api/connections/demo-suite')).status).toBe(200);
    const created = await request(app).post('/api/dashboards').send({ title: 'Contract', renderMode: 'ai_html' });
    dashboardId = created.body.dashboard.id;
  }, 60_000);

  afterAll(async () => {
    await db.close();
  });

  describe('prompt matches the responses', () => {
    const prompt = buildAiDashboardSystemPrompt(promptContext);

    it('documents only reportData fields that exist', async () => {
      const report = await sdk({ action: 'reportData' });
      for (const section of ['meta', 'kpis', 'byDate', 'bySource', 'byAccount', 'byCampaign', 'byContent', 'pacing', 'diagnostics']) {
        const line = prompt.split('\n').find((l) => l.startsWith(`  - \`${section}\`:`));
        expect(line, section).toBeTruthy();
        const body = line!.slice(line!.indexOf('{') + 1, line!.lastIndexOf('}'));
        const names = body
          .replace(/\{[^{}]*\}/g, '')
          .split(',')
          .map((part) => part.trim().split(':')[0])
          .filter((name) => /^\w+$/.test(name));
        expect(names.length, section).toBeGreaterThan(4);
        const sample = Array.isArray(report[section]) ? report[section][0] : report[section];
        // The demo data may hold no posts
        if (section === 'byContent' && !sample) continue;
        for (const name of names) expect(sample, `${section}.${name}`).toHaveProperty(name);
      }
    });

    it('documents the row shape of query and breakdowns in both prompts', async () => {
      const breakdowns = await sdk({ action: 'breakdowns', breakdownType: 'device' });
      const query = await sdk({ action: 'query', metrics: ['spend'], groupBy: ['source'] });
      for (const text of [prompt, buildAiDashboardEditSystemPrompt(promptContext)]) {
        expect(text).toContain('Read `result.rows`');
        const listed = (method: string) =>
          text
            .split('\n')
            .find((l) => l.startsWith(`- \`${method}\` rows hold`))!
            .match(/`(\w+(?:, \w+)+)`/)![1]
            .split(', ');
        for (const name of listed('query')) expect(query.rows[0]).toHaveProperty(name);
        for (const name of listed('breakdowns')) expect(breakdowns.rows[0]).toHaveProperty(name);
      }
    });

    it('lists only date presets, metrics and dimensions the server accepts', () => {
      const presets = prompt.match(/datePreset\?: ('[^,]+)/)![1].match(/\w+/g)!;
      expect(presets.length).toBeGreaterThan(8);
      for (const preset of presets) expect(isKnownDatePreset(preset), preset).toBe(true);

      const metricLines = prompt.split('### Available Metric IDs')[1].split('### Available Dimensions')[0];
      const metrics = Array.from(metricLines.matchAll(/(\w+) \(\w+\)/g), (m) => m[1]);
      expect(metrics.length).toBeGreaterThan(20);
      expect(() => resolveQueryFields(metrics)).not.toThrow();

      const dims = Array.from(prompt.matchAll(/(\w+) \[metrics\]/g), (m) => m[1]);
      expect(dims.length).toBeGreaterThan(5);
      expect(() => resolveQueryGroupBy(dims)).not.toThrow();
    });
  });

  describe('query', () => {
    it('adds derived metrics to every row', async () => {
      const { rows } = await sdk({ action: 'query', metrics: ['spend', 'clicks'], groupBy: ['campaign'] });
      const row = rows.find((r: Row) => r.spend > 0 && r.clicks > 0);
      expect(row.cpc).toBeCloseTo(row.spend / row.clicks, 3);
      expect(row.ctr).toBeGreaterThan(0);
    });

    it('accepts camelCase and common names, and returns values under the requested name', async () => {
      const { rows } = await sdk({ action: 'query', metrics: ['videoViews', 'cost'], groupBy: ['platform'] });
      expect(rows.length).toBeGreaterThan(1);
      for (const row of rows) {
        expect(row.videoViews).toBe(row.video_views);
        expect(row.cost).toBe(row.spend);
        expect(row.platform).toBe(row.source);
      }
    });

    it('returns one total row without groupBy', async () => {
      const report = await sdk({ action: 'reportData' });
      const { rows, rowCount } = await sdk({ action: 'query', metrics: ['spend', 'conversions'] });
      expect(rowCount).toBe(1);
      expect(rows[0].spend).toBeCloseTo(report.kpis.spend, 0);
      expect(rows[0].cpa).toBeCloseTo(report.kpis.cpa, 1);
    });

    it('skips avg_position, which older prompts offered for query', async () => {
      const { rows } = await sdk({ action: 'query', metrics: ['clicks', 'avg_position'], groupBy: ['source'] });
      expect(rows[0]).toHaveProperty('clicks');
    });

    it('returns no rows when the range has no data', async () => {
      const data = await sdk({ action: 'query', metrics: ['spend'], dateFrom: '2001-01-01', dateTo: '2001-01-31' });
      expect(data.rows).toEqual([]);
    });

    it('uses dimensions named in metrics as labels', async () => {
      const { rows } = await sdk({ action: 'query', metrics: ['date', 'spend'] });
      expect(new Set(rows.map((r: Row) => r.date)).size).toBe(rows.length);
    });

    it('labels rows when only groupBy is given', async () => {
      const { rows } = await sdk({ action: 'query', groupBy: ['objective'] });
      expect(rows[0]).toHaveProperty('objective');
      expect(rows[0]).toHaveProperty('spend');
    });

    it('sorts by a metric that was not requested, across all rows', async () => {
      const all = await sdk({ action: 'query', metrics: ['clicks'], groupBy: ['campaign'], limit: 1000 });
      const lowest = Math.min(...all.rows.map((r: Row) => r.clicks));
      const top = await sdk({
        action: 'query',
        metrics: ['spend'],
        groupBy: ['campaign'],
        sortBy: 'clicks',
        sortDir: 'asc',
        limit: 1,
      });
      expect(top.rows[0].clicks).toBe(lowest);
      expect(top.truncated).toBe(true);
    });

    it('applies the campaign filter, ignoring case', async () => {
      const report = await sdk({ action: 'reportData' });
      const { campaign } = report.byCampaign[0];
      const expected = sum(report.byCampaign.filter((c: Row) => c.campaign === campaign), 'spend');
      for (const name of [campaign, campaign.toUpperCase()]) {
        const { rows } = await sdk({ action: 'query', metrics: ['spend'], groupBy: ['source'], campaign: name });
        expect(sum(rows, 'spend')).toBeCloseTo(expected, 0);
        expect((await sdk({ action: 'reportData', campaign: name })).kpis.spend).toBeCloseTo(expected, 0);
      }
    });
  });

  describe('breakdowns', () => {
    it.each([
      ['country', 'geo'],
      ['gender', 'age_gender'],
      ['keywords', 'search_term'],
      ['Device', 'device'],
    ])('reads breakdownType %s as %s', async (alias, type) => {
      const { rows } = await sdk({ action: 'breakdowns', breakdownType: alias, groupBy: ['breakdown_type', 'dimension_1'] });
      expect(rows.length).toBeGreaterThan(0);
      expect(new Set(rows.map((r: Row) => r.breakdown_type))).toEqual(new Set([type]));
    });

    it('groups by the name of the breakdown', async () => {
      const { rows } = await sdk({ action: 'breakdowns', breakdownType: 'device', groupBy: ['device'] });
      expect(rows.length).toBeGreaterThan(0);
      expect(new Set(rows.map((r: Row) => r.device)).size).toBe(rows.length);
      expect(rows[0].device).toBe(rows[0].dimension_1);
    });

    it('labels rows by type when no type is given', async () => {
      const { rows } = await sdk({ action: 'breakdowns', limit: 1000 });
      expect(new Set(rows.map((r: Row) => r.breakdown_type)).size).toBeGreaterThan(1);
    });

    it('sorts search terms by average position', async () => {
      await db.query(
        "UPDATE metrics_breakdowns SET position_sum = impressions * LENGTH(dimension_1) WHERE breakdown_type = 'search_term'"
      );
      const { rows } = await sdk({ action: 'breakdowns', breakdownType: 'search_term', sortBy: 'avg_position', sortDir: 'asc' });
      const positions = rows.map((r: Row) => r.avg_position);
      expect(positions.length).toBeGreaterThan(1);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    });

    it('applies the campaign filter', async () => {
      const data = await sdk({ action: 'breakdowns', breakdownType: 'device', campaign: 'No such campaign' });
      expect(data.rows).toEqual([]);
    });
  });

  describe('filters', () => {
    it.each(['Meta Ads', 'META_ADS', 'meta', 'metaAds'])('reads source %s as meta_ads', async (name) => {
      const report = await sdk({ action: 'reportData', sources: [name] });
      expect(report.bySource.map((s: Row) => s.source)).toEqual(['meta_ads']);
    });

    it('keeps every platform and account available while filtered', async () => {
      const all = await sdk({ action: 'reportData' });
      const filtered = await sdk({ action: 'reportData', sources: ['meta_ads'], campaign: all.byCampaign[0].campaign });
      expect(all.meta.availableSources.length).toBeGreaterThan(1);
      expect(filtered.meta.availableSources).toEqual(all.meta.availableSources);
      expect(filtered.meta.availableAccounts).toEqual(all.meta.availableAccounts);
    });

    it('never lists accounts outside the dashboard scope', async () => {
      const all = await sdk({ action: 'reportData' });
      const { accountName } = all.meta.availableAccounts[0];
      const scoped = await sdk({ action: 'reportData', accountFilter: [accountName], sources: ['ga4'] });
      expect(new Set(scoped.meta.availableAccounts.map((a: Row) => a.accountName))).toEqual(new Set([accountName]));
    });

    it.each(['All Platforms', 'all_campaigns', '__all__', 'any'])('reads campaign %s as no filter', async (campaign) => {
      const all = await sdk({ action: 'reportData' });
      const report = await sdk({ action: 'reportData', campaign });
      expect(report.kpis.spend).toBe(all.kpis.spend);
      expect(report.meta.campaign).toBeNull();
    });

    it('swaps reversed dates', async () => {
      const { from, to } = (await sdk({ action: 'reportData' })).meta.dateRange;
      const report = await sdk({ action: 'reportData', dateFrom: to, dateTo: from });
      expect(report.meta.dateRange).toMatchObject({ from, to });
      expect(report.kpis.spend).toBeGreaterThan(0);
    });

    it('rejects values that do not exist and says what to use', async () => {
      await rejects({ action: 'reportData', sources: ['nonsense'] }, /Unknown source "nonsense"/);
      await rejects({ action: 'reportData', sources: ['constructor'] }, /Unknown source/);
      await rejects({ action: 'reportData', datePreset: 'last_fortnight' }, /Unknown datePreset/);
      await rejects({ action: 'breakdowns', breakdownType: 'weather' }, /Use one of: content, geo, device/);
      await rejects({ action: 'breakdowns', breakdownType: 'geo', groupBy: ['weather'] }, /Unknown breakdown groupBy/);
      await rejects({ action: 'query', metrics: ['vibes'] }, /Unknown metric "vibes"/);
      await rejects({ action: 'query', metrics: ['spend'], groupBy: ['device'] }, /Use UNO\.breakdowns/);
    });

    it('matches client and account names the same way in every method', async () => {
      const { accountName } = (await sdk({ action: 'meta' })).availableAccounts[0];
      await db.query('UPDATE connections SET client_name = $1', ['Acme Health']);
      const scopes = [
        { accountFilter: [accountName] },
        { accountFilter: [` ${accountName.toUpperCase()} `] },
        { clientFilter: 'Acme Health' },
        { clientFilter: 'acme health' },
      ];
      for (const scope of scopes) {
        const report = await sdk({ action: 'reportData', ...scope });
        const query = await sdk({ action: 'query', metrics: ['spend'], groupBy: ['source'], ...scope });
        expect(report.bySource.length).toBeGreaterThan(0);
        expect(query.rows.length).toBe(report.bySource.length);
        expect(sum(query.rows, 'spend')).toBeCloseTo(report.kpis.spend, 0);
      }
      const upper = await sdk({ action: 'breakdowns', breakdownType: 'device', clientFilter: 'ACME HEALTH' });
      const exact = await sdk({ action: 'breakdowns', breakdownType: 'device', clientFilter: 'Acme Health' });
      expect(exact.rows.length).toBeGreaterThan(0);
      expect(upper.rows).toEqual(exact.rows);
    });
  });
});

describe('date presets', () => {
  const range = (preset: string, today = '2026-12-26') => resolveDateRange(preset, undefined, undefined, new Date(`${today}T12:00:00Z`));

  it.each([
    ['last_60d', '2026-10-28', '2026-12-26'],
    ['last_180_days', '2026-06-30', '2026-12-26'],
    ['last_6m', '2026-06-27', '2026-12-26'],
    ['this_quarter', '2026-10-01', '2026-12-26'],
    ['last_quarter', '2026-07-01', '2026-09-30'],
    ['this_week', '2026-12-21', '2026-12-26'],
    ['last_week', '2026-12-14', '2026-12-20'],
  ])('resolves %s', (preset, dateFrom, dateTo) => {
    expect(range(preset)).toEqual({ dateFrom, dateTo });
  });

  it('handles year and month edges', () => {
    expect(range('last_quarter', '2026-02-10')).toEqual({ dateFrom: '2025-10-01', dateTo: '2025-12-31' });
    expect(range('last_3m', '2026-05-31')).toEqual({ dateFrom: '2026-03-01', dateTo: '2026-05-31' });
    expect(range('this_week', '2026-12-27').dateFrom).toBe('2026-12-21');
  });
});

describe('sandbox SDK row results', () => {
  /** Runs the injected bootstrap in a fake window and answers its query with `data`. */
  async function call(method: 'query' | 'breakdowns', data: unknown): Promise<any> {
    const html = compileSandboxedHtml('<html><head></head><body></body></html>', 'tok');
    const start = html.indexOf('<script>') + '<script>'.length;
    const script = html.slice(start, html.indexOf('</script>', start));
    const listeners: Array<(e: unknown) => void> = [];
    const window: Row = {
      addEventListener: (type: string, fn: (e: unknown) => void) => type === 'message' && listeners.push(fn),
      parent: {
        postMessage: (msg: Row) => {
          if (msg.type !== 'uno:sdk-query') return;
          const reply = { type: 'uno:sdk-response', token: 'tok', requestId: msg.requestId, ok: true, data };
          queueMicrotask(() => listeners.forEach((fn) => fn({ data: reply })));
        },
      },
    };
    vm.runInNewContext(script, { window, document: { addEventListener() {}, cookie: '' }, setTimeout, clearTimeout });
    return window.UNO[method]({});
  }

  it.each(['query', 'breakdowns'] as const)('lets %s results be read as an array or through .rows', async (method) => {
    const rows = [{ dimension_1: 'mobile', video_views: 4 }];
    const result = await call(method, { rows, rowCount: 1, dateRange: { from: 'a', to: 'b' } });
    expect(result.map((r: Row) => r.dimension_1)).toEqual(['mobile']);
    expect(result.rows.map((r: Row) => r.video_views)).toEqual([4]);
    expect(result.rowCount).toBe(1);
    expect(result.dateRange.from).toBe('a');
    expect([result[0].dimension1, result[0].videoViews]).toEqual(['mobile', 4]);
    expect(Object.keys(result[0])).toEqual(['dimension_1', 'video_views']);
  });
});
