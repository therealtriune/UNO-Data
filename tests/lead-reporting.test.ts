import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { Repository } from '../src/server/db/repository.js';
import { runMigrations } from '../src/server/db/schema.js';
import {
  buildAiDashboardEditSystemPrompt,
  buildAiDashboardSystemPrompt,
  type AiPromptContext,
} from '../src/server/services/ai-dashboard-prompt.js';
import { executeAiSdkQuery, type AiSdkQueryContext } from '../src/server/services/ai-sdk-query.js';
import { SyncEngine } from '../src/server/services/sync-engine.js';
import type { AppConfig } from '../src/server/config.js';

type Row = Record<string, any>;

const call = (id: string, date: string, campaign: string, extra: Row = {}) => ({
  id,
  start_time: `${date}T10:00:00.000-08:00`,
  answered: true,
  first_call: true,
  source_name: 'Google Ads',
  campaign,
  ...extra,
});

describe('lead reporting', () => {
  let db: Database;
  let repo: Repository;
  let engine: SyncEngine;
  let connectionId: string;
  let calls: Row[] = [];
  let totalPages: number | undefined;

  const sync = (dateFrom: string, dateTo: string) => engine.syncConnection(connectionId, { dateFrom, dateTo });
  const leadsByCampaign = async () => {
    const res = await db.query<{ campaign: string; leads: number }>(
      `SELECT campaign, SUM(leads)::int AS leads FROM metrics_daily WHERE connection_id = $1 GROUP BY campaign ORDER BY campaign`,
      [connectionId]
    );
    return Object.fromEntries(res.rows.map((r) => [r.campaign, Number(r.leads)]));
  };
  const sdk = (req: Row) =>
    executeAiSdkQuery(repo, req as any, {
      dashboard: {
        id: 'd', slug: 'd', title: 'Leads', description: '', clientScope: null, accountScope: [],
        layoutMode: 'landscape_16_9', defaultDatePreset: 'last_30d',
      },
      dateFrom: '2026-11-04',
      dateTo: '2026-11-17',
    } as unknown as AiSdkQueryContext) as Promise<Row>;

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, 'a'.repeat(64));
    engine = new SyncEngine(repo, { syncAlertWebhookUrl: null } as AppConfig);
    const conn = await repo.createConnection({
      connectorId: 'callrail',
      name: 'Calls',
      accountId: 'ACC1',
      accountName: 'Calls',
      authMode: 'api_key',
      credentials: { apiKey: 'test' },
    } as any);
    connectionId = conn.id;
    vi.stubGlobal('fetch', async (url: string) => {
      const page = Number(new URL(url).searchParams.get('page'));
      const body = { calls: calls.slice((page - 1) * 250, page * 250), total_pages: totalPages ?? Math.ceil(calls.length / 250) };
      return new Response(JSON.stringify(body), { status: 200 });
    });
  }, 60_000);

  afterEach(() => {
    totalPages = undefined;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.close();
  });

  it('counts each call once when calls arrive in a new order on the next sync', async () => {
    calls = [call('1', '2026-11-04', 'acme_ortho'), call('2', '2026-11-04', 'acme_cvi'), call('3', '2026-11-05', 'acme_ortho')];
    await sync('2026-11-04', '2026-11-17');
    calls = [call('4', '2026-11-06', 'acme_spine'), ...calls.reverse()];
    await sync('2026-11-04', '2026-11-17');
    await sync('2026-11-04', '2026-11-17');
    expect(await leadsByCampaign()).toEqual({ acme_cvi: 1, acme_ortho: 2, acme_spine: 1 });
  });

  it('clears the duplicates earlier syncs left, only inside the synced dates', async () => {
    const legacy = (date: string, n: number) =>
      db.query(
        `INSERT INTO metrics_daily (connection_id, source, account_id, account_name, date, campaign_id, campaign, leads, synced_at)
         VALUES ($1, 'callrail', 'ACC1', 'Calls', $2, $3, 'acme_ortho', 1, NOW() - INTERVAL '1 hour')`,
        [connectionId, date, `cr_${n}_acme_ortho`]
      );
    for (let n = 0; n < 5; n++) await legacy('2026-11-04', n);
    await legacy('2026-10-01', 9);
    await sync('2026-11-04', '2026-11-17');
    expect(await leadsByCampaign()).toEqual({ acme_cvi: 1, acme_ortho: 3, acme_spine: 1 });
    await db.query(`DELETE FROM metrics_daily WHERE date = '2026-10-01'`);
  });

  it('keeps campaigns apart when their names differ only by case', async () => {
    const before = calls;
    calls = [...before, call('5', '2026-11-04', 'acme_CVI')];
    await sync('2026-11-04', '2026-11-17');
    expect(await leadsByCampaign()).toMatchObject({ acme_cvi: 1, acme_CVI: 1 });
    calls = before;
    await sync('2026-11-04', '2026-11-17');
  });

  it('counts a call once when two pages repeat it', async () => {
    const before = calls;
    calls = [...before, before[0]];
    await sync('2026-11-04', '2026-11-17');
    expect(await leadsByCampaign()).toEqual({ acme_cvi: 1, acme_ortho: 2, acme_spine: 1 });
    calls = before;
  });

  it('keeps saved calls when the reply is empty or too large to read in full', async () => {
    const before = calls;
    calls = [];
    await sync('2026-11-04', '2026-11-17');
    calls = before;
    totalPages = 201;
    await expect(sync('2026-11-04', '2026-11-17')).rejects.toThrow(/shorter date range/);
    expect(await leadsByCampaign()).toEqual({ acme_cvi: 1, acme_ortho: 2, acme_spine: 1 });
  });

  describe('weekly and campaign leads', () => {
    beforeAll(async () => {
      calls = [
        call('a', '2026-11-04', 'acme_ortho'),
        call('b', '2026-11-08', 'acme_ortho'),
        call('c', '2026-11-09', 'acme_ortho'),
        call('d', '2026-11-10', 'acme_cvi'),
        call('e', '2026-11-17', 'acme_cvi'),
      ];
      await sync('2026-11-04', '2026-11-17');
    });

    it('returns Monday weeks from reportData and marks partial ones', async () => {
      const report = await sdk({ action: 'reportData' });
      expect(report.byWeek.map((w: Row) => [w.weekStart, w.weekEnd, w.isPartial, w.leads])).toEqual([
        ['2026-11-02', '2026-11-08', true, 2],
        ['2026-11-09', '2026-11-15', false, 2],
        ['2026-11-16', '2026-11-22', true, 1],
      ]);
      expect(report.byCampaign.find((c: Row) => c.campaign === 'acme_ortho').leads).toBe(3);
    });

    it('groups query rows by week, alone and with another column', async () => {
      const weekly = await sdk({ action: 'query', metrics: ['leads'], groupBy: ['week'] });
      expect(weekly.rows.map((r: Row) => [r.week, r.leads])).toEqual([
        ['2026-11-02', 2],
        ['2026-11-09', 2],
        ['2026-11-16', 1],
      ]);
      expect(weekly.truncated).toBe(false);
      const split = await sdk({ action: 'query', metrics: ['leads'], groupBy: ['weekly', 'campaign'] });
      expect(split.rows).toHaveLength(4);
      expect(split.rows).toContainEqual(expect.objectContaining({ weekly: '2026-11-09', campaign: 'acme_cvi', leads: 1 }));
    });

    it('lists campaign names inside the scope only', async () => {
      await db.query(`UPDATE metrics_daily SET date = to_char(NOW(), 'YYYY-MM-DD') WHERE campaign = 'acme_cvi' AND date = '2026-11-17'`);
      const names = await repo.listRecentCampaignNames(undefined, { accounts: ['calls'] });
      expect(names).toContainEqual({ source: 'callrail', campaign: 'acme_cvi' });
      expect(await repo.listRecentCampaignNames(undefined, { accounts: ['someone else'] })).toEqual([]);
    });
  });

  describe('prompts', () => {
    const account = (source: string, accountName: string) => ({ source, accountId: accountName, accountName, clientName: null });
    const ctx = (accountScope: string[]): AiPromptContext => ({
      dashboardTitle: 'Leads',
      layoutMode: 'landscape_16_9',
      clientScope: null,
      accountScope,
      availableAccounts: [account('google_ads', 'Ads'), account('callrail', 'Private Calls')] as AiPromptContext['availableAccounts'],
      campaignNames: [{ source: 'google_ads', campaign: 'acme_ortho' }],
    });

    it.each([
      ['build', buildAiDashboardSystemPrompt],
      ['edit', buildAiDashboardEditSystemPrompt],
    ])('tells the %s prompt where leads come from', (_name, build) => {
      const without = build(ctx(['Ads']));
      expect(without).toContain('Sources in scope that can record `leads`: NONE');
      expect(without).toContain("OUTSIDE this report's scope: callrail");
      expect(without).not.toContain('Private Calls');
      expect(without).toContain('google_ads: acme_ortho');
      const withCalls = build(ctx(['Ads', 'Private Calls']));
      expect(withCalls).toContain('can record `leads`: callrail (every tracked phone call');
      expect(withCalls).not.toContain("OUTSIDE this report's scope");
    });
  });
});
