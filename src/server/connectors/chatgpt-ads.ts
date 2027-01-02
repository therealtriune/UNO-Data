import type {
  BreakdownType,
  NormalizedBreakdownRow,
  NormalizedMetricRow,
} from '../../shared/types.js';
import { formatIsoDate } from '../../shared/fields.js';
import {
  type ConnectorAdapter,
  type DiscoveredAccount,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
} from './base.js';

export const OPENAI_ADS_API_BASE = 'https://api.ads.openai.com/v1';
const REQUEST_TIMEOUT_MS = 30_000;
const INSIGHTS_PAGE_LIMIT = 500;
const MAX_PAGES_PER_WINDOW = 50;
const MAX_DAYS_PER_WINDOW = 90;

interface OpenAiAdAccountResponse {
  id?: string;
  account_name?: string | null;
  name?: string | null;
  url?: string | null;
  status?: string | null;
  timezone?: string | null;
  currency_code?: string | null;
  review?: { status?: string | null } | null;
}

interface OpenAiInsightsResponse {
  count?: number;
  data?: Array<Record<string, unknown>>;
  first_id?: string | null;
  last_id?: string | null;
  has_more?: boolean;
  timezone?: string | null;
}

interface DateWindow {
  since: string;
  until: string;
}

function sanitizeErrorMessage(raw: string, secrets: string[]): string {
  let clean = raw;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      clean = clean.split(secret).join('[redacted]');
    }
  }
  return clean.replace(/\s+/g, ' ').trim().slice(0, 500);
}

function getApiKey(credentials: Record<string, unknown>): string {
  const apiKey = String(credentials.apiKey || credentials.accessToken || '').trim();
  if (!apiKey) {
    throw new Error(
      'ChatGPT Ads requires an Ads API Key (created in ChatGPT Ads Manager → Settings → API Keys).'
    );
  }
  return apiKey;
}

function parseAttributionWindow(credentials: Record<string, unknown>): '7' | '14' | '30' | null {
  const raw = String(credentials.attributionWindow || credentials.attribution_window_days || '').trim();
  if (raw === '7' || raw === '14' || raw === '30') {
    return raw;
  }
  return null;
}

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };
}

async function openAiAdsGet<T>(url: string, apiKey: string): Promise<T> {
  try {
    return await fetchJsonWithRetry<T>(
      url,
      {
        method: 'GET',
        headers: buildHeaders(apiKey),
      },
      3,
      REQUEST_TIMEOUT_MS
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`ChatGPT Ads API error: ${sanitizeErrorMessage(msg, [apiKey])}`);
  }
}

export function splitDateWindows(
  dateFrom: string,
  dateTo: string,
  maxDays = MAX_DAYS_PER_WINDOW,
  todayIso = formatIsoDate(new Date())
): DateWindow[] {
  const clampedTo = dateTo > todayIso ? todayIso : dateTo;
  if (!dateFrom || !clampedTo || dateFrom > clampedTo) {
    return [];
  }

  const windows: DateWindow[] = [];
  let cursor = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${clampedTo}T00:00:00Z`);
  const stepDays = Math.max(1, maxDays);

  while (cursor <= end && windows.length < 25) {
    const winEnd = new Date(cursor.getTime());
    winEnd.setUTCDate(winEnd.getUTCDate() + stepDays - 1);
    const boundedEnd = winEnd > end ? end : winEnd;
    windows.push({
      since: formatIsoDate(cursor),
      until: formatIsoDate(boundedEnd),
    });
    const next = new Date(boundedEnd.getTime());
    next.setUTCDate(next.getUTCDate() + 1);
    cursor = next;
  }

  return windows;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDate(dt);
}

function isFutureDateRangeError(message: string): boolean {
  return /time_ranges\.end|cannot be in the future|in the future/i.test(message);
}

function pickFiniteNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = record[key];
    if (val === undefined || val === null || val === '') continue;
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function pickString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function formatUnixInTimezone(unixSeconds: number, timezone: string): string {
  const dt = new Date(unixSeconds * 1000);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dt);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fall back to UTC if the account returned an unrecognized IANA timezone string
  }
  return formatIsoDate(dt);
}

function extractInsightDate(
  item: Record<string, unknown>,
  accountTimezone: string,
  fallbackDate: string
): string {
  const readable = pickString(item, ['readable_time', 'date']);
  const isoMatch = readable.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];

  const startTime = pickFiniteNumber(item, ['start_time']);
  if (startTime !== null && startTime > 0) {
    const tz = pickString(item, ['timezone']) || accountTimezone || 'UTC';
    const formatted = formatUnixInTimezone(startTime, tz);
    if (formatted) return formatted;
  }

  return fallbackDate;
}

function extractSpend(item: Record<string, unknown>, prefix?: string): number {
  const directKeys = prefix
    ? [`${prefix}_spend`, 'spend', 'ad_spend', 'ad_group_spend', 'campaign_spend', 'ad_account_spend']
    : ['spend', 'ad_spend', 'ad_group_spend', 'campaign_spend', 'ad_account_spend'];
  const direct = pickFiniteNumber(item, directKeys);
  if (direct !== null) return Number(direct.toFixed(2));

  const microsKeys = prefix
    ? [
        `${prefix}_spend_micros`,
        'spend_micros',
        'ad_spend_micros',
        'ad_group_spend_micros',
        'campaign_spend_micros',
        'ad_account_spend_micros',
      ]
    : [
        'spend_micros',
        'ad_spend_micros',
        'ad_group_spend_micros',
        'campaign_spend_micros',
        'ad_account_spend_micros',
      ];
  const micros = pickFiniteNumber(item, microsKeys);
  if (micros !== null) return Number((micros / 1_000_000).toFixed(2));

  return 0;
}

function extractConversions(item: Record<string, unknown>): number {
  const total = pickFiniteNumber(item, ['conversions']);
  if (total !== null) return Number(total.toFixed(4));
  const ctc = pickFiniteNumber(item, ['click_through_conversions']) ?? 0;
  const vtc = pickFiniteNumber(item, ['view_through_conversions']) ?? 0;
  return Number((ctc + vtc).toFixed(4));
}

function extractRevenue(item: Record<string, unknown>): number {
  const sales = pickFiniteNumber(item, ['order_created_attributed_sales', 'attributed_sales_amount']);
  return sales !== null ? Number(sales.toFixed(2)) : 0;
}

function normalizeDeviceLabel(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return 'unknown';
  if (clean.includes('mobile') || clean.includes('phone') || clean === 'ios' || clean === 'android') {
    return 'mobile';
  }
  if (clean.includes('tablet') || clean.includes('ipad')) {
    return 'tablet';
  }
  if (clean.includes('desktop') || clean.includes('computer') || clean.includes('web')) {
    return 'desktop';
  }
  return clean;
}

async function fetchAdAccountMeta(apiKey: string): Promise<OpenAiAdAccountResponse> {
  return openAiAdsGet<OpenAiAdAccountResponse>(`${OPENAI_ADS_API_BASE}/ad_account`, apiKey);
}

async function fetchPaginatedInsights(params: {
  apiKey: string;
  aggregationLevel: 'ad' | 'ad_group' | 'campaign' | 'ad_account';
  window: DateWindow;
  timezone: string;
  segment?: 'country' | 'device' | 'platform';
  attributionWindow?: '7' | '14' | '30' | null;
}): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  let afterCursor: string | null = null;
  const seenCursors = new Set<string>();

  for (let page = 0; page < MAX_PAGES_PER_WINDOW; page++) {
    const query = new URLSearchParams();
    query.set('aggregation_level', params.aggregationLevel);
    query.set('time_granularity', 'daily');
    query.set('reporting_timezone', 'account');
    query.set('limit', String(INSIGHTS_PAGE_LIMIT));
    query.append(
      'time_ranges[]',
      JSON.stringify({
        type: 'date_range',
        since: params.window.since,
        until: params.window.until,
        timezone: params.timezone || 'UTC',
      })
    );
    if (params.segment) {
      query.append('segments[]', params.segment);
    }
    if (params.attributionWindow && params.segment !== 'platform') {
      query.set('attribution_window_days', params.attributionWindow);
    }
    if (afterCursor) {
      query.set('after', afterCursor);
    }

    const res = await openAiAdsGet<OpenAiInsightsResponse>(
      `${OPENAI_ADS_API_BASE}/ad_account/insights?${query.toString()}`,
      params.apiKey
    );

    const items = Array.isArray(res.data) ? res.data : [];
    rows.push(...items);

    const nextCursor = typeof res.last_id === 'string' && res.last_id.trim() ? res.last_id.trim() : null;
    if (!res.has_more || !nextCursor || seenCursors.has(nextCursor) || items.length === 0) {
      break;
    }
    seenCursors.add(nextCursor);
    afterCursor = nextCursor;
  }

  return rows;
}

export const chatgptAdsConnector: ConnectorAdapter = {
  id: 'chatgpt_ads',

  async discoverAccounts({ connection }): Promise<DiscoveredAccount[]> {
    if (connection.authMode === 'demo') return [];
    const apiKey = getApiKey(connection.credentials);
    const account = await fetchAdAccountMeta(apiKey);
    const id = String(account.id || '').trim();
    if (!id) {
      throw new Error('ChatGPT Ads /v1/ad_account response did not include an account id.');
    }
    const name = String(account.account_name || account.name || id).trim();
    const currency = String(account.currency_code || 'USD').trim().toUpperCase();
    const extraParts = [account.status, account.timezone, account.url].filter(
      (part): part is string => typeof part === 'string' && part.trim().length > 0
    );
    return [
      {
        id,
        name,
        currency,
        extra: extraParts.length > 0 ? extraParts.join(' · ') : undefined,
      },
    ];
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        replacesDateRange: true,
        breakdowns: connection.includeBreakdowns
          ? generateDemoBreakdowns(connection, dateFrom, dateTo)
          : undefined,
      };
    }

    const apiKey = getApiKey(connection.credentials);
    const attributionWindow = parseAttributionWindow(connection.credentials);

    let accountMeta: OpenAiAdAccountResponse = {};
    try {
      accountMeta = await fetchAdAccountMeta(apiKey);
    } catch (err) {
      // Surface auth failures (401/403) immediately; only continue with cached metadata on non-auth lookup issues if accountId exists
      const msg = err instanceof Error ? err.message : String(err);
      if (/HTTP 401|HTTP 403/i.test(msg) || !connection.accountId) {
        throw err;
      }
      console.warn('[chatgpt_ads] Ad account metadata lookup fallback:', sanitizeErrorMessage(msg, [apiKey]));
    }

    const accountId = String(accountMeta.id || connection.accountId || 'chatgpt_ads').trim();
    const accountName = String(
      accountMeta.account_name || accountMeta.name || connection.accountName || `ChatGPT Ads (${accountId})`
    ).trim();
    const accountCurrency = String(accountMeta.currency_code || connection.currency || 'USD')
      .trim()
      .toUpperCase();
    const accountTimezone = String(accountMeta.timezone || 'UTC').trim() || 'UTC';
    const accountToday = formatUnixInTimezone(Math.floor(Date.now() / 1000), accountTimezone) || formatIsoDate(new Date());

    let effectiveMaxUntil = dateTo > accountToday ? accountToday : dateTo;
    const windows = splitDateWindows(dateFrom, effectiveMaxUntil, MAX_DAYS_PER_WINDOW, accountToday);
    const rows: NormalizedMetricRow[] = [];
    let activeAggregationLevel: 'ad' | 'campaign' = 'ad';

    const fetchWindowSafe = async (
      win: DateWindow,
      aggregationLevel: 'ad' | 'campaign',
      segment?: 'country' | 'device' | 'platform',
      attrWindow?: '7' | '14' | '30' | null
    ): Promise<Array<Record<string, unknown>>> => {
      let currentUntil = win.until > effectiveMaxUntil ? effectiveMaxUntil : win.until;
      for (let stepBack = 0; stepBack < 3; stepBack++) {
        if (currentUntil < win.since) return [];
        try {
          return await fetchPaginatedInsights({
            apiKey,
            aggregationLevel,
            window: { since: win.since, until: currentUntil },
            timezone: accountTimezone,
            segment,
            attributionWindow: attrWindow,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (isFutureDateRangeError(msg) && stepBack < 2) {
            currentUntil = shiftIsoDate(currentUntil, -1);
            if (currentUntil < effectiveMaxUntil) {
              effectiveMaxUntil = currentUntil;
            }
            continue;
          }
          throw err;
        }
      }
      return [];
    };

    for (const win of windows) {
      let items: Array<Record<string, unknown>>;
      try {
        items = await fetchWindowSafe(win, activeAggregationLevel, undefined, attributionWindow);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (activeAggregationLevel === 'ad' && /HTTP 400|HTTP 422/i.test(msg) && !isFutureDateRangeError(msg)) {
          activeAggregationLevel = 'campaign';
          items = await fetchWindowSafe(win, 'campaign', undefined, attributionWindow);
        } else {
          throw err;
        }
      }

      for (const item of items) {
        const date = extractInsightDate(item, accountTimezone, win.since);
        const spend = extractSpend(item);
        const impressions = Math.round(
          pickFiniteNumber(item, [
            'impressions',
            'ad_impressions',
            'ad_group_impressions',
            'campaign_impressions',
            'ad_account_impressions',
          ]) ?? 0
        );
        const clicks = Math.round(
          pickFiniteNumber(item, [
            'clicks',
            'ad_clicks',
            'ad_group_clicks',
            'campaign_clicks',
            'ad_account_clicks',
          ]) ?? 0
        );
        const reach = Math.round(
          pickFiniteNumber(item, [
            'reach',
            'impression_reach',
            'total_reach',
            'ad_reach',
            'ad_group_reach',
            'campaign_reach',
            'ad_account_reach',
          ]) ?? 0
        );
        const rawFreq = pickFiniteNumber(item, [
          'frequency',
          'impression_frequency',
          'total_frequency',
          'ad_frequency',
          'ad_group_frequency',
          'campaign_frequency',
          'ad_account_frequency',
        ]);
        const frequency =
          rawFreq !== null
            ? Number(rawFreq.toFixed(4))
            : reach > 0 && impressions > 0
            ? Number((impressions / reach).toFixed(4))
            : 0;
        const conversions = extractConversions(item);
        const revenue = extractRevenue(item);

        if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) {
          continue;
        }

        const postClickConversions = pickFiniteNumber(item, ['click_through_conversions']);
        const postViewConversions = pickFiniteNumber(item, ['view_through_conversions']);
        const uniqueClicks = pickFiniteNumber(item, [
          'click_reach',
          'ad_click_reach',
          'ad_group_click_reach',
          'campaign_click_reach',
          'ad_account_click_reach',
        ]);

        const campaignId = pickString(item, ['campaign_id']) || accountId;
        const campaignName =
          pickString(item, ['campaign_name']) ||
          (campaignId !== accountId ? `Campaign ${campaignId}` : accountName);
        const adgroupId = pickString(item, ['ad_group_id']);
        const adgroupName = pickString(item, ['ad_group_name']);
        const adId = pickString(item, ['ad_id']);
        const adName = pickString(item, ['ad_name', 'ad_title']);
        const rowCurrency =
          pickString(item, ['order_created_attributed_sales_currency', 'attributed_sales_currency']).toUpperCase() ||
          accountCurrency;

        rows.push({
          source: 'chatgpt_ads',
          connectionId: connection.id,
          accountId: pickString(item, ['ad_account_id']) || accountId,
          accountName: pickString(item, ['ad_account_name']) || accountName,
          date,
          campaignId,
          campaign: campaignName,
          adgroupId,
          adgroupName,
          adId,
          adName,
          channel: 'AI Ads',
          currency: rowCurrency,
          impressions,
          reach,
          frequency,
          clicks,
          uniqueClicks: uniqueClicks !== null ? Math.round(uniqueClicks) : undefined,
          linkClicks: clicks,
          spend,
          conversions,
          postClickConversions: postClickConversions !== null ? Number(postClickConversions.toFixed(4)) : undefined,
          postViewConversions: postViewConversions !== null ? Number(postViewConversions.toFixed(4)) : undefined,
          revenue,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
        });
      }
    }

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns && windows.length > 0) {
      const segmentConfigs: Array<{
        segment: 'country' | 'device' | 'platform';
        breakdownType: BreakdownType;
        prefix: string;
        supportsConversions: boolean;
      }> = [
        { segment: 'country', breakdownType: 'geo', prefix: 'country', supportsConversions: true },
        { segment: 'device', breakdownType: 'device', prefix: 'device', supportsConversions: true },
        { segment: 'platform', breakdownType: 'placement', prefix: 'platform', supportsConversions: false },
      ];

      for (const seg of segmentConfigs) {
        try {
          for (const win of windows) {
            const segItems = await fetchWindowSafe(
              win,
              'campaign',
              seg.segment,
              seg.supportsConversions ? attributionWindow : null
            );

            for (const item of segItems) {
              const date = extractInsightDate(item, accountTimezone, win.since);
              const spend = extractSpend(item, seg.prefix);
              const impressions = Math.round(
                pickFiniteNumber(item, [`${seg.prefix}_impressions`, 'impressions', 'campaign_impressions']) ?? 0
              );
              const reach = Math.round(
                pickFiniteNumber(item, [
                  `${seg.prefix}_reach`,
                  `${seg.prefix}_impression_reach`,
                  'reach',
                  'impression_reach',
                ]) ?? 0
              );
              const clicks = Math.round(
                pickFiniteNumber(item, [`${seg.prefix}_clicks`, 'clicks', 'campaign_clicks']) ?? 0
              );
              const conversions = seg.supportsConversions ? extractConversions(item) : 0;
              const revenue = seg.supportsConversions ? extractRevenue(item) : 0;

              if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) {
                continue;
              }

              let dimension1 = '';
              let dimension2 = '';
              if (seg.segment === 'country') {
                dimension1 = pickString(item, ['country_name', 'country']) || 'Unknown';
              } else if (seg.segment === 'device') {
                dimension1 = normalizeDeviceLabel(pickString(item, ['device_type', 'device']) || 'unknown');
              } else {
                const platformVal = pickString(item, ['platform']) || 'unknown';
                dimension1 = 'chatgpt';
                dimension2 = platformVal.toLowerCase();
              }

              const campaignId = pickString(item, ['campaign_id']);
              const campaignName = pickString(item, ['campaign_name']);
              const rowCurrency =
                pickString(item, ['order_created_attributed_sales_currency', 'attributed_sales_currency']).toUpperCase() ||
                accountCurrency;

              breakdowns.push({
                source: 'chatgpt_ads',
                connectionId: connection.id,
                accountId: pickString(item, ['ad_account_id']) || accountId,
                accountName: pickString(item, ['ad_account_name']) || accountName,
                date,
                breakdownType: seg.breakdownType,
                dimension1,
                dimension2,
                campaignId: campaignId || undefined,
                campaign: campaignName || undefined,
                currency: rowCurrency,
                spend,
                impressions,
                reach,
                clicks,
                conversions,
                revenue,
              });
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(
            `[chatgpt_ads] ${seg.segment} breakdown skipped:`,
            sanitizeErrorMessage(msg, [apiKey])
          );
        }
      }
    }

    return {
      rows,
      replacesDateRange: true,
      breakdowns: connection.includeBreakdowns ? breakdowns : undefined,
    };
  },
};
