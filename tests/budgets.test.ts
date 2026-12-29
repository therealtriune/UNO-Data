import { describe, expect, it, beforeAll } from 'vitest';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import {
  isGreyBackgroundHex,
  parseBudgetSheetMatrix,
  parseCsvToMatrix,
  parseCurrencyCell,
  parseDailyUploadMatrix,
  parseMonthHeader,
} from '../src/server/services/budget-sync-service.js';
import { executeAiSdkQuery } from '../src/server/services/ai-sdk-query.js';

describe('budget-sync-service parsing', () => {
  it('parses currency and month header formats cleanly', () => {
    expect(parseCurrencyCell(' $ 15,000.50 ')).toBe(15000.5);
    expect(parseCurrencyCell(' $ -  .00 ')).toBe(0);
    expect(parseCurrencyCell('')).toBe(0);
    expect(parseCurrencyCell(2500)).toBe(2500);

    expect(parseMonthHeader('July 26')).toBe('2026-07');
    expect(parseMonthHeader('Sept 26')).toBe('2026-09');
    expect(parseMonthHeader("Dec '26")).toBe('2026-12');
    expect(parseMonthHeader('Jan 27')).toBe('2027-01');
    expect(parseMonthHeader('2027-06')).toBe('2027-06');
    expect(parseMonthHeader('Total')).toBeNull();
  });

  it('distinguishes neutral grey backgrounds from white and warm highlights', () => {
    expect(isGreyBackgroundHex('#B7B7B7')).toBe(true);
    expect(isGreyBackgroundHex('#CCCCCC')).toBe(true);
    expect(isGreyBackgroundHex('#FFFFFF')).toBe(false);
    expect(isGreyBackgroundHex('#FFF2CC')).toBe(false);
    expect(isGreyBackgroundHex('#F4CCCC')).toBe(false);
    expect(isGreyBackgroundHex(null)).toBe(false);
  });

  it('parses FY27 matrix with greyed-out cells, endsAfterMonth, Meta source override, and daily upload merge', () => {
    const matrix = [
      [{ value: 'USC Keck FY27 Budget' }, { value: 'Q2' }, { value: '' }, { value: 'Q3' }],
      [{ value: '' }, { value: 'Nov 26' }, { value: 'Dec 26' }, { value: 'Jan 27' }],
      [
        { value: 'Arcadia Brand' },
        { value: '$ 1,252.50' },
        { value: '$ 1,250', bgHex: '#FFF2CC' },
        { value: '', bgHex: '#B7B7B7' },
      ],
      [
        { value: 'Brand [YouTube]' },
        { value: '', bgHex: '#B7B7B7' },
        { value: '', bgHex: '#B7B7B7' },
        { value: '', bgHex: '#B7B7B7' },
      ],
      [
        { value: 'Neuro FB' },
        { value: '', bgHex: '#B7B7B7' },
        { value: '$ 1,500', bgHex: '#FFF2CC' },
        { value: '$ 1,500', bgHex: '#FFF2CC' },
      ],
      [
        { value: 'Recommended Budget Total' },
        { value: '$ 162,248.86' },
        { value: '$ 173,250.00' },
        { value: '$ 171,000.00' },
      ],
    ];

    const dailyUpload = parseDailyUploadMatrix(
      parseCsvToMatrix('Campaign,Daily Budget\nkeck_arcadia_brand,"$37.03"\nkeck_cvi,"$1,590.25"\n')
    );
    expect(dailyUpload.keck_arcadia_brand).toBe(37.03);
    expect(dailyUpload.keck_cvi).toBe(1590.25);

    const rows = parseBudgetSheetMatrix({
      matrix,
      dailyUploadMap: dailyUpload,
      campaignMap: {
        'Arcadia Brand': 'keck_arcadia_brand',
        'Brand [YouTube]': 'keck_brand_youtube',
        'Neuro FB': { campaign: 'FY27 | Neuro | Dec - Jun', source: 'meta_ads', channelType: 'Meta Awareness' },
      },
      defaultSource: 'google_ads',
      defaultAccountName: 'Keck - Google Ads',
    });

    // Total rows skipped -> 3 campaigns * 3 months = 9 rows
    expect(rows.length).toBe(9);

    const arcDec = rows.find((r) => r.campaign === 'keck_arcadia_brand' && r.month === '2026-12');
    expect(arcDec?.monthlyBudget).toBe(1250);
    expect(arcDec?.sheetDailyUpload).toBe(37.03);
    expect(arcDec?.isActive).toBe(true);
    expect(arcDec?.endsAfterMonth).toBe('2026-12');

    const arcJan = rows.find((r) => r.campaign === 'keck_arcadia_brand' && r.month === '2027-01');
    expect(arcJan?.monthlyBudget).toBe(0);
    expect(arcJan?.isActive).toBe(false);

    const ytDec = rows.find((r) => r.campaign === 'keck_brand_youtube' && r.month === '2026-12');
    expect(ytDec?.monthlyBudget).toBe(0);
    expect(ytDec?.isActive).toBe(false);
    expect(ytDec?.channelType).toBe('YouTube');

    const neuroDec = rows.find((r) => r.campaign === 'FY27 | Neuro | Dec - Jun' && r.month === '2026-12');
    expect(neuroDec?.source).toBe('meta_ads');
    expect(neuroDec?.monthlyBudget).toBe(1500);
    expect(neuroDec?.endsAfterMonth).toBeNull();
  });
});

describe('budget repository & SDK integration', () => {
  let db: Database;
  let repo: Repository;

  beforeAll(async () => {
    db = await createDatabase('');
    await runMigrations(db);
    repo = new Repository(db, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  });

  it('merges Google Sheets monthly budgets with Google Ads API daily budgets and enforces workspace isolation', async () => {
    await repo.upsertBudgetSheet({
      id: 'bsh_keck_fy27',
      workspaceId: 'ws_keck',
      name: 'Keck FY27',
      spreadsheetId: '14KFcOVHlippOBUPcSif-f8womr_mBa9RzM8WNGyl0tM',
      sheetTab: 'USC Keck Recommended Budgets FY27',
      dailyUploadTab: 'Daily Budget (Upload)',
      authMode: 'service_account',
      secretConfig: { serviceAccountJson: '{"client_email":"test@example.com","private_key":"k"}' },
    });

    // Verify secret is redacted in listBudgetSheets
    const listed = await repo.listBudgetSheets('ws_keck');
    expect(listed).toHaveLength(1);
    expect(listed[0].hasSecret).toBe(true);
    expect((listed[0] as unknown as Record<string, unknown>).secretConfig).toBeUndefined();

    // Upsert monthly sheet budget
    await repo.upsertCampaignBudgets('ws_keck', [
      {
        source: 'google_ads',
        accountName: 'Keck - Google Ads',
        campaign: 'keck_cvi',
        sheetName: 'CVI',
        month: '2026-12',
        monthlyBudget: 25000,
        sheetDailyUpload: 1590.25,
        isActive: true,
        budgetSource: 'google_sheet',
      },
      {
        source: 'google_ads',
        accountName: 'Keck - Google Ads',
        campaign: 'keck_cvi',
        sheetName: 'CVI',
        month: '2027-01',
        monthlyBudget: 25000,
        sheetDailyUpload: 1590.25,
        isActive: true,
        budgetSource: 'google_sheet',
      },
    ]);

    // Upsert live Google Ads API daily budget snapshot (month='')
    await repo.upsertCampaignBudgets('ws_keck', [
      {
        source: 'google_ads',
        accountId: '9416142445',
        accountName: 'Keck - Google Ads',
        campaign: 'keck_cvi',
        month: '',
        platformDailyBudget: 1625.5,
        channelType: 'Paid Search',
        isActive: true,
        budgetSource: 'google_ads_api',
      },
    ]);

    // Re-query via SDK dispatcher
    const sdkRes = (await executeAiSdkQuery(
      repo,
      { action: 'budgets', month: '2026-12', sources: ['google_ads'] },
      {
        workspaceId: 'ws_keck',
        dashboard: {
          id: 'dash_1',
          workspaceId: 'ws_keck',
          slug: 'test',
          title: 'Keck',
          description: '',
          clientScope: null,
          accountScope: ['Keck - Google Ads'],
          defaultDatePreset: 'this_month',
          layoutMode: 'landscape_16_9',
        },
      }
    )) as { months: string[]; selectedMonth: string; rows: Array<Record<string, unknown>> };

    expect(sdkRes.months).toEqual(['2026-12', '2027-01']);
    expect(sdkRes.selectedMonth).toBe('2026-12');
    expect(sdkRes.rows).toHaveLength(1);
    expect(sdkRes.rows[0].monthlyBudget).toBe(25000);
    expect(sdkRes.rows[0].sheetDailyUpload).toBe(1590.25);
    expect(sdkRes.rows[0].platformDailyBudget).toBe(1625.5);

    // Confirm workspace isolation: another workspace sees zero rows
    const otherRes = await repo.queryBudgets({ workspaceId: 'ws_other', month: '2026-12' });
    expect(otherRes.rows).toHaveLength(0);
    expect(otherRes.sheets).toHaveLength(0);
  });
});
