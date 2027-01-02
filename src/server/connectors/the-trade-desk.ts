import type { NormalizedMetricRow } from '../../shared/types.js';
import { parseCsvMatrix } from './google-sheets-source.js';
import {
  type ConnectorAdapter,
  type DiscoveredAccount,
  fetchJsonWithRetry,
  generateDemoMetrics,
} from './base.js';

const TTD_API_BASE = 'https://api.thetradedesk.com/v3';
const REQUEST_TIMEOUT_MS = 30_000;

interface CachedTtdToken {
  token: string;
  expiresAtMs: number;
}

const ttdTokenCache = new Map<string, CachedTtdToken>();

export function clearTtdTokenCacheForTests(): void {
  ttdTokenCache.clear();
}

function sanitizeSecrets(raw: string, secrets: string[]): string {
  let clean = raw;
  for (const s of secrets) {
    if (s && s.length >= 6) {
      clean = clean.split(s).join('[redacted]');
    }
  }
  return clean.replace(/\s+/g, ' ').trim().slice(0, 400);
}

function assertAllowedTtdDownloadUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('The Trade Desk returned an invalid report download URL.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed =
    parsed.protocol === 'https:' &&
    (host.endsWith('.thetradedesk.com') ||
      host === 'thetradedesk.com' ||
      host.endsWith('.amazonaws.com') ||
      host.endsWith('.blob.core.windows.net'));
  if (!allowed) {
    throw new Error(`Refused Trade Desk report download from untrusted host: ${host}`);
  }
  return parsed;
}

async function resolveTtdAuthToken(credentials: Record<string, unknown>): Promise<string> {
  const directToken = String(credentials.apiToken || credentials.accessToken || '').trim();
  if (directToken) return directToken;

  const login = String(credentials.login || credentials.username || '').trim();
  const password = String(credentials.password || '').trim();
  if (!login || !password) {
    throw new Error(
      'The Trade Desk requires either an API Token (TTD-Auth) or API Login + Password.'
    );
  }

  const cacheKey = login.toLowerCase();
  const cached = ttdTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.token;
  }

  try {
    const res = await fetchJsonWithRetry<{ Token?: string }>(
      `${TTD_API_BASE}/authentication`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          Login: login,
          Password: password,
          TokenExpirationInMinutes: 60,
        }),
      },
      2,
      REQUEST_TIMEOUT_MS
    );
    const token = String(res.Token || '').trim();
    if (!token) {
      throw new Error('The Trade Desk /v3/authentication did not return a Token.');
    }
    ttdTokenCache.set(cacheKey, { token, expiresAtMs: Date.now() + 50 * 60 * 1000 });
    return token;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`The Trade Desk authentication failed: ${sanitizeSecrets(msg, [password])}`);
  }
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function parseNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const clean = raw.replace(/[$,%\s,]/g, '').trim();
  if (!clean) return 0;
  const num = Number(clean);
  return Number.isFinite(num) ? num : 0;
}

export function parseTtdReportText(params: {
  reportText: string;
  connectionId: string;
  advertiserId: string;
  advertiserName: string;
  defaultCurrency: string;
  dateFrom: string;
  dateTo: string;
}): NormalizedMetricRow[] {
  const firstLine = params.reportText.split(/\r?\n/, 1)[0] || '';
  const isTsv = firstLine.includes('\t') && !firstLine.includes(',');
  const matrix = isTsv
    ? params.reportText
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map((line) => line.split('\t').map((c) => c.trim()))
        .filter((r) => r.some((v) => v.length > 0))
    : parseCsvMatrix(params.reportText);

  if (matrix.length < 2) return [];
  const headers = matrix[0].map(normalizeHeader);
  const idx = (names: string[]) => {
    for (const n of names) {
      const pos = headers.indexOf(n);
      if (pos !== -1) return pos;
    }
    return -1;
  };

  const dateCol = idx(['date', 'report_date', 'day', 'date_utc']);
  const advIdCol = idx(['advertiser_id', 'advertiserid']);
  const advNameCol = idx(['advertiser', 'advertiser_name']);
  const cmpIdCol = idx(['campaign_id', 'campaignid']);
  const cmpNameCol = idx(['campaign', 'campaign_name']);
  const agIdCol = idx(['ad_group_id', 'adgroupid']);
  const agNameCol = idx(['ad_group', 'ad_group_name', 'adgroup']);
  const curCol = idx(['advertiser_currency_code', 'currency', 'currency_code']);
  const spendCol = idx([
    'advertiser_cost_adv_currency',
    'advertiser_cost_usd',
    'advertiser_cost',
    'spend',
    'cost',
  ]);
  const imprCol = idx(['impressions', 'bids_won']);
  const clicksCol = idx(['clicks']);
  const convCol = idx(['total_conversions', 'conversions', 'total_attributed_conversions']);
  const revCol = idx(['total_conversion_revenue', 'conversion_revenue', 'revenue', 'sales']);
  const vidStartsCol = idx(['video_starts', 'player_starts', 'video_plays']);
  const vidCompletesCol = idx(['video_completes', 'player_completed_views', 'video_completions']);
  const reachCol = idx(['unique_reach', 'reach', 'unique_users']);

  if (dateCol === -1) return [];

  const buckets = new Map<string, NormalizedMetricRow>();

  for (let i = 1; i < matrix.length; i++) {
    const line = matrix[i];
    const rawDate = (line[dateCol] || '').trim();
    const isoMatch = rawDate.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    const usMatch = !isoMatch ? rawDate.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/) : null;
    const date = isoMatch
      ? `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`
      : usMatch
      ? `${usMatch[3]}-${usMatch[1].padStart(2, '0')}-${usMatch[2].padStart(2, '0')}`
      : '';

    if (!date || date < params.dateFrom || date > params.dateTo) continue;

    const spend = Number(parseNumber(spendCol >= 0 ? line[spendCol] : undefined).toFixed(2));
    const impressions = Math.round(parseNumber(imprCol >= 0 ? line[imprCol] : undefined));
    const clicks = Math.round(parseNumber(clicksCol >= 0 ? line[clicksCol] : undefined));
    const conversions = Number(parseNumber(convCol >= 0 ? line[convCol] : undefined).toFixed(4));
    const revenue = Number(parseNumber(revCol >= 0 ? line[revCol] : undefined).toFixed(2));
    const videoViews = Math.round(parseNumber(vidStartsCol >= 0 ? line[vidStartsCol] : undefined));
    const videoP100 = Math.round(parseNumber(vidCompletesCol >= 0 ? line[vidCompletesCol] : undefined));
    const reach = Math.round(parseNumber(reachCol >= 0 ? line[reachCol] : undefined));

    if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) {
      continue;
    }

    const accountId = (advIdCol >= 0 ? line[advIdCol] : '')?.trim() || params.advertiserId;
    const accountName = (advNameCol >= 0 ? line[advNameCol] : '')?.trim() || params.advertiserName;
    const campaignId = (cmpIdCol >= 0 ? line[cmpIdCol] : '')?.trim() || accountId;
    const campaign = (cmpNameCol >= 0 ? line[cmpNameCol] : '')?.trim() || `TTD Campaign ${campaignId}`;
    const adgroupId = (agIdCol >= 0 ? line[agIdCol] : '')?.trim() || '';
    const adgroupName = (agNameCol >= 0 ? line[agNameCol] : '')?.trim() || '';
    const currency = ((curCol >= 0 ? line[curCol] : '')?.trim() || params.defaultCurrency || 'USD').toUpperCase();

    const key = `${date}|${campaignId}|${adgroupId}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.spend = Number((existing.spend + spend).toFixed(2));
      existing.impressions += impressions;
      existing.clicks += clicks;
      existing.linkClicks = (existing.linkClicks || 0) + clicks;
      existing.reach = (existing.reach || 0) + reach;
      existing.videoViews = (existing.videoViews || 0) + videoViews;
      existing.videoP100 = (existing.videoP100 || 0) + videoP100;
      existing.conversions = Number((existing.conversions + conversions).toFixed(4));
      existing.revenue = Number((existing.revenue + revenue).toFixed(2));
    } else {
      buckets.set(key, {
        source: 'the_trade_desk',
        connectionId: params.connectionId,
        accountId,
        accountName,
        date,
        campaignId,
        campaign,
        adgroupId,
        adgroupName,
        adId: '',
        adName: '',
        channel: 'Programmatic DSP',
        currency,
        impressions,
        reach,
        clicks,
        linkClicks: clicks,
        videoViews,
        videoP100,
        spend,
        conversions,
        revenue,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      });
    }
  }

  return Array.from(buckets.values());
}

export const theTradeDeskConnector: ConnectorAdapter = {
  id: 'the_trade_desk',

  async discoverAccounts({ connection }): Promise<DiscoveredAccount[]> {
    if (connection.authMode === 'demo') return [];
    const token = await resolveTtdAuthToken(connection.credentials);
    const partnerId = String(connection.credentials.partnerId || '').trim();
    if (!partnerId) {
      const advId = String(connection.credentials.advertiserId || connection.accountId || '').trim();
      return advId
        ? [{ id: advId, name: connection.accountName || `TTD Advertiser ${advId}`, currency: connection.currency || 'USD' }]
        : [];
    }

    const res = await fetchJsonWithRetry<{
      Result?: Array<{ AdvertiserId?: string; AdvertiserName?: string; CurrencyCode?: string }>;
    }>(
      `${TTD_API_BASE}/advertiser/query/partner`,
      {
        method: 'POST',
        headers: { 'TTD-Auth': token, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ PartnerId: partnerId, PageStartIndex: 0, PageSize: 100 }),
      },
      2,
      REQUEST_TIMEOUT_MS
    );

    return (res.Result || [])
      .filter((a) => Boolean(a.AdvertiserId))
      .map((a) => ({
        id: String(a.AdvertiserId),
        name: a.AdvertiserName || `TTD Advertiser ${a.AdvertiserId}`,
        currency: (a.CurrencyCode || 'USD').toUpperCase(),
      }));
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        replacesDateRange: true,
      };
    }

    const token = await resolveTtdAuthToken(connection.credentials);
    const advertiserId = String(connection.credentials.advertiserId || connection.accountId || '').trim();
    const reportScheduleId = String(connection.credentials.reportScheduleId || '').trim();

    if (!advertiserId && !reportScheduleId) {
      throw new Error(
        'The Trade Desk requires an Advertiser ID (or a My Reports Schedule ID).'
      );
    }

    const headers = {
      'TTD-Auth': token,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    interface TtdReportExecution {
      ReportExecutionId?: number;
      ReportExecutionState?: string;
      ReportScheduleName?: string;
      ReportDeliveries?: Array<{ DownloadURL?: string; DeliveredPath?: string }>;
    }

    const scheduleNameFilter = String(connection.credentials.reportScheduleName || '').trim().toLowerCase();

    let executions: TtdReportExecution[] = [];
    if (reportScheduleId) {
      const res = await fetchJsonWithRetry<{ Result?: TtdReportExecution[] }>(
        `${TTD_API_BASE}/myreports/reportexecution/query/reportschedules`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ReportScheduleIds: [Number(reportScheduleId) || reportScheduleId],
            ExecutionStates: ['Complete'],
            PageStartIndex: 0,
            PageSize: 10,
            SortFields: [{ FieldId: 'ReportStartDateExclusive', Ascending: false }],
          }),
        },
        2,
        REQUEST_TIMEOUT_MS
      );
      executions = res.Result || [];
    } else {
      const res = await fetchJsonWithRetry<{ Result?: TtdReportExecution[] }>(
        `${TTD_API_BASE}/myreports/reportexecution/query/advertisers`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            AdvertiserIds: [advertiserId],
            ExecutionStates: ['Complete'],
            PageStartIndex: 0,
            PageSize: 10,
            SortFields: [{ FieldId: 'ReportStartDateExclusive', Ascending: false }],
          }),
        },
        2,
        REQUEST_TIMEOUT_MS
      );
      executions = res.Result || [];
    }

    const matchingExecutions = scheduleNameFilter
      ? executions.filter((ex) => String(ex.ReportScheduleName || '').toLowerCase().includes(scheduleNameFilter))
      : executions;

    const downloadUrl = matchingExecutions
      .flatMap((ex) => ex.ReportDeliveries || [])
      .map((d) => {
        const direct = String(d.DownloadURL || '').trim();
        if (direct) return direct;
        const delivered = String(d.DeliveredPath || '').trim();
        return delivered.startsWith('https://') ? delivered : '';
      })
      .find(Boolean);

    if (!downloadUrl) {
      return { rows: [], replacesDateRange: false };
    }

    const parsedUrl = assertAllowedTtdDownloadUrl(downloadUrl);
    const dlHeaders: Record<string, string> = {};
    if (parsedUrl.hostname.toLowerCase().endsWith('thetradedesk.com')) {
      dlHeaders['TTD-Auth'] = token;
    }

    const reportResp = await fetch(parsedUrl.toString(), { headers: dlHeaders });
    if (!reportResp.ok) {
      throw new Error(`Failed to download The Trade Desk report (HTTP ${reportResp.status}).`);
    }
    const reportText = await reportResp.text();

    return {
      rows: parseTtdReportText({
        reportText,
        connectionId: connection.id,
        advertiserId: advertiserId || `schedule_${reportScheduleId}`,
        advertiserName: connection.accountName || `The Trade Desk (${advertiserId || reportScheduleId})`,
        defaultCurrency: connection.currency || 'USD',
        dateFrom,
        dateTo,
      }),
      replacesDateRange: true,
    };
  },
};
