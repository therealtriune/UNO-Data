import { createHash } from 'node:crypto';
import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const CALLRAIL_API = 'https://api.callrail.com/v3';

const CALLS_PER_PAGE = 250;
const MAX_CALL_PAGES = 200;

/** Same name, same ID on every sync. The hash keeps names apart that only differ by case or punctuation. */
function stableId(prefix: string, name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
  return `${prefix}${slug}_${createHash('sha256').update(name).digest('hex').slice(0, 10)}`;
}

function callrailHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Token token=${apiKey}`,
    Accept: 'application/json',
  };
}

interface CallRailAccount {
  id: string;
  name?: string;
  numeric_id?: number;
}

interface CallRailCall {
  id: string;
  start_time?: string;
  company_id?: string;
  company_name?: string;
  answered?: boolean;
  first_call?: boolean;
  duration?: number;
  source?: string;
  source_name?: string;
  campaign?: string;
  medium?: string;
  tracking_phone_number?: string;
  value?: string | number | null;
  lead_status?: string | null;
}

export const callrailConnector: ConnectorAdapter = {
  id: 'callrail',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!apiKey) return [];

    const res = await fetchJsonWithRetry<{ accounts?: CallRailAccount[] }>(`${CALLRAIL_API}/a.json`, {
      headers: callrailHeaders(apiKey),
    });
    return (res.accounts || []).map((a) => ({
      id: String(a.id),
      name: a.name || `CallRail ${a.id}`,
      currency: 'USD',
    }));
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('CallRail requires an API v3 Key (Settings → Integrations → API Keys).');
    }

    const headers = callrailHeaders(apiKey);
    let accountId = String(connection.credentials.accountId || connection.accountId || '').trim();
    let accountName = connection.accountName || '';

    if (!accountId) {
      const accountsRes = await fetchJsonWithRetry<{ accounts?: CallRailAccount[] }>(`${CALLRAIL_API}/a.json`, {
        headers,
      });
      const first = accountsRes.accounts?.[0];
      if (!first) throw new Error('No CallRail accounts found for this API key.');
      accountId = String(first.id);
      accountName = accountName || first.name || `CallRail ${accountId}`;
    } else if (!accountName) {
      accountName = `CallRail ${accountId}`;
    }

    const currency = connection.currency || 'USD';
    const companyId = String(connection.credentials.companyId || '').trim();

    // Aggregate daily calls by (date, company, campaign, tracking source, medium)
    const buckets = new Map<
      string,
      {
        date: string;
        companyName: string;
        campaign: string;
        sourceName: string;
        medium: string;
        totalCalls: number;
        qualifiedCalls: number;
        answeredCalls: number;
        firstCalls: number;
        calls60Plus: number;
        durUnder30: number;
        dur30to120: number;
        dur120to300: number;
        dur300Plus: number;
        revenue: number;
        totalDurationSec: number;
      }
    >();

    const seenCalls = new Set<string>();
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({
        start_date: dateFrom,
        end_date: dateTo,
        per_page: String(CALLS_PER_PAGE),
        page: String(page),
        fields: 'company_id,company_name,source,source_name,campaign,medium,first_call,answered,duration,value,lead_status,tracking_phone_number',
      });
      if (companyId) params.set('company_id', companyId);

      const res = await fetchJsonWithRetry<{
        calls?: CallRailCall[];
        total_pages?: number;
      }>(`${CALLRAIL_API}/a/${encodeURIComponent(accountId)}/calls.json?${params.toString()}`, { headers });

      // A partial read must never replace complete days
      if ((res.total_pages || 1) > MAX_CALL_PAGES) {
        throw new Error(
          `CallRail returned more than ${(MAX_CALL_PAGES * CALLS_PER_PAGE).toLocaleString('en-US')} calls for ${dateFrom} to ${dateTo}. Sync a shorter date range.`
        );
      }

      const calls = res.calls || [];
      if (calls.length === 0) break;

      for (const c of calls) {
        // A call that arrives mid-sync shifts the pages, which can repeat one
        if (c.id && seenCalls.has(c.id)) continue;
        if (c.id) seenCalls.add(c.id);
        const date = c.start_time ? String(c.start_time).slice(0, 10) : dateTo;
        if (date < dateFrom || date > dateTo) continue;

        const companyName = String(c.company_name || '').trim() || 'Default Company';
        const sourceName = String(c.source_name || c.source || '').trim() || 'Direct / Organic';
        const campaign = String(c.campaign || '').trim() || sourceName;
        const medium = String(c.medium || '').trim() || 'Phone Call';
        const key = `${date}||${companyName}||${campaign}||${sourceName}||${medium}`;

        const entry = buckets.get(key) || {
          date,
          companyName,
          campaign,
          sourceName,
          medium,
          totalCalls: 0,
          qualifiedCalls: 0,
          answeredCalls: 0,
          firstCalls: 0,
          calls60Plus: 0,
          durUnder30: 0,
          dur30to120: 0,
          dur120to300: 0,
          dur300Plus: 0,
          revenue: 0,
          totalDurationSec: 0,
        };

        const dur = Math.max(0, Number(c.duration || 0));
        entry.totalCalls += 1;
        if (c.answered) entry.answeredCalls += 1;
        if (c.first_call) entry.firstCalls += 1;
        if (dur >= 60) entry.calls60Plus += 1;
        if (dur < 30) entry.durUnder30 += 1;
        else if (dur < 120) entry.dur30to120 += 1;
        else if (dur < 300) entry.dur120to300 += 1;
        else entry.dur300Plus += 1;
        if (c.lead_status === 'good_lead' || (c.answered && c.first_call)) {
          entry.qualifiedCalls += 1;
        }
        const val = Number(c.value || 0);
        if (Number.isFinite(val) && val > 0) entry.revenue += val;
        entry.totalDurationSec += dur;
        buckets.set(key, entry);
      }

      if (page >= (res.total_pages || 1)) break;
    }

    const rows: NormalizedMetricRow[] = Array.from(buckets.values()).map((b) => ({
      source: 'callrail',
      connectionId: connection.id,
      accountId,
      accountName,
      date: b.date,
      campaignGroup: b.companyName,
      campaignId: stableId('cr_', b.campaign),
      campaign: b.campaign,
      adgroupId: stableId('', b.sourceName),
      adgroupName: b.sourceName,
      adId: stableId('co_', `${b.companyName}||${b.medium}`),
      adName: b.medium,
      channel: b.companyName,
      currency,
      impressions: b.totalCalls,
      clicks: b.answeredCalls,
      spend: 0,
      leads: b.totalCalls,
      conversions: b.qualifiedCalls,
      revenue: Number(b.revenue.toFixed(2)),
      sessions: b.firstCalls,
      users: b.firstCalls,
      pageviews: Math.round(b.totalDurationSec),
      engagements: b.answeredCalls,
      videoViews: b.calls60Plus,
      videoP25: b.durUnder30,
      videoP50: b.dur30to120,
      videoP75: b.dur120to300,
      videoP100: b.dur300Plus,
      raw: {
        companyName: b.companyName,
        totalCalls: b.totalCalls,
        answeredCalls: b.answeredCalls,
        firstCalls: b.firstCalls,
        qualifiedCalls: b.qualifiedCalls,
        totalDurationSec: Math.round(b.totalDurationSec),
        avgDurationSec: b.totalCalls > 0 ? Math.round(b.totalDurationSec / b.totalCalls) : 0,
      },
    }));

    return { rows, replacesDateRange: true };
  },
};
