import { describe, expect, it } from 'vitest';
import { buildMonthlyBreakdownWindows } from '../src/server/connectors/youtube-analytics.js';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';

describe('YouTube Analytics monthly breakdown windows & snapshot cleanup', () => {
  it('builds 12 clean monthly windows for a 365-day sync without partial earliest stub', () => {
    const wins = buildMonthlyBreakdownWindows('2025-12-30', '2026-12-29');
    expect(wins.length).toBe(12);
    expect(wins[0]).toEqual({
      ym: '2026-01',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      stampDate: '2026-01-01',
    });
    expect(wins[wins.length - 1]).toEqual({
      ym: '2026-12',
      startDate: '2026-12-01',
      endDate: '2026-12-29',
      stampDate: '2026-12-01',
    });
  });

  it('refreshes full MTD for a 7-day incremental sync without touching prior months', () => {
    const wins = buildMonthlyBreakdownWindows('2026-12-23', '2026-12-29');
    expect(wins).toEqual([
      {
        ym: '2026-12',
        startDate: '2026-12-01',
        endDate: '2026-12-29',
        stampDate: '2026-12-01',
      },
    ]);
  });

  it('finalizes prior month during early-month incremental rollover (days 1-7)', () => {
    const wins = buildMonthlyBreakdownWindows('2026-12-28', '2027-01-03');
    expect(wins).toEqual([
      {
        ym: '2026-12',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        stampDate: '2026-12-01',
      },
      {
        ym: '2027-01',
        startDate: '2027-01-01',
        endDate: '2027-01-03',
        stampDate: '2027-01-01',
      },
    ]);
  });

  it('purges legacy un-month-tagged _agg rows when upserting monthly _YYYY-MM_agg rows', async () => {
    const db = await createDatabase({ pgliteDir: 'memory://' });
    try {
      await runMigrations(db);
      const repo = new Repository(db, 'd'.repeat(64));
      const conn = await repo.createConnection({
        connectorId: 'youtube_analytics',
        name: 'YouTube Test',
        authMode: 'oauth',
        accountId: 'UC_TEST',
        accountName: 'Test Channel',
        credentials: {},
        includeBreakdowns: true,
      });

      // Seed legacy single-date 365-day aggregate
      await repo.upsertBreakdowns([
        {
          source: 'youtube_analytics',
          connectionId: conn.id,
          accountId: 'UC_TEST',
          accountName: 'Test Channel',
          date: '2026-12-29',
          breakdownType: 'device',
          dimension1: 'tv',
          dimension2: '',
          campaignId: 'yt_UC_TEST_device_agg',
          campaign: 'Test Channel',
          currency: 'USD',
          impressions: 7_600_000,
        },
      ]);

      // Upsert monthly bucket -> should remove legacy yt_UC_TEST_device_agg
      await repo.upsertBreakdowns([
        {
          source: 'youtube_analytics',
          connectionId: conn.id,
          accountId: 'UC_TEST',
          accountName: 'Test Channel',
          date: '2026-12-01',
          breakdownType: 'device',
          dimension1: 'tv',
          dimension2: '',
          campaignId: 'yt_UC_TEST_device_2026-12_agg',
          campaign: 'Test Channel',
          currency: 'USD',
          impressions: 120_000,
        },
      ]);

      const remaining = await db.query<{ date: string; campaign_id: string; impressions: number }>(
        'SELECT date, campaign_id, impressions FROM metrics_breakdowns WHERE connection_id = $1',
        [conn.id]
      );
      expect(remaining.rows).toHaveLength(1);
      expect(remaining.rows[0].date).toBe('2026-12-01');
      expect(remaining.rows[0].campaign_id).toBe('yt_UC_TEST_device_2026-12_agg');
      expect(Number(remaining.rows[0].impressions)).toBe(120_000);
    } finally {
      await db.close();
    }
  });
});
