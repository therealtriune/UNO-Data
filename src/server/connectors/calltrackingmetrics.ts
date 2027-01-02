import { createHash } from 'node:crypto';
import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const CTM_API_BASE = 'https://api.calltrackingmetrics.com/api/v1';
const CALLS_PER_PAGE = 100;
const MAX_CALL_PAGES = 250;

function stableId(prefix: string, name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
  return `${prefix}${slug}_${createHash('sha256').update(name).digest('hex').slice(0, 10)}`;
}

function ctmAuthHeader(accessKey: string, secretKey: string): string {
  const encoded = Buffer.from(`${accessKey}:${secretKey}`).toString('base64');
  return `Basic ${encoded}`;
}

function redactSecrets(message: string, secrets: string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

interface CtmAccount {
  id: number | string;
  name?: string;
  status?: string;
}

/**
 * Strictly non-PII subset of CTM Call objects used for aggregate daily rollups.
 * Never reads or stores caller phone numbers, names, addresses, or audio recordings.
 */
interface CtmCall {
  id?: number | string;
  called_at?: string;
  source?: string;
  campaign?: string;
  medium?: string;
  tracking_label?: string;
  talk_time?: number | string | null;
  duration?: number | string | null;
  dial_status?: string;
  is_new_caller?: boolean;
  sale?: {
    conversion?: boolean | number;
    score?: number;
    value?: number | string | null;
  } | null;
}

export const calltrackingmetricsConnector: ConnectorAdapter = {
  id: 'calltrackingmetrics',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const accessKey = String(connection.credentials.accessKey || '').trim();
    const secretKey = String(connection.credentials.secretKey || '').trim();
    if (!accessKey || !secretKey) return [];

    const auth = ctmAuthHeader(accessKey, secretKey);
    try {
      const res = await fetchJsonWithRetry<{ accounts?: CtmAccount[] }>(`${CTM_API_BASE}/accounts.json`, {
        headers: { Authorization: auth, Accept: 'application/json' },
      });
      return (res.accounts || []).map((a) => ({
        id: String(a.id),
        name: a.name || `CTM Account ${a.id}`,
        currency: 'USD',
        extra: a.status ? `Status: ${a.status}` : 'CallTrackingMetrics',
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(redactSecrets(msg, [accessKey, secretKey, auth]));
    }
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const accessKey = String(connection.credentials.accessKey || '').trim();
    const secretKey = String(connection.credentials.secretKey || '').trim();
    if (!accessKey || !secretKey) {
      throw new Error(
        'CallTrackingMetrics requires an Access Key and Secret Key (Account Settings → API Integration).'
      );
    }

    const auth = ctmAuthHeader(accessKey, secretKey);
    const headers = { Authorization: auth, Accept: 'application/json' };
    const secrets = [accessKey, secretKey, auth];

    let accountId = String(connection.credentials.accountId || connection.accountId || '').trim();
    let accountName = connection.accountName || '';

    if (!accountId) {
      let accountsRes: { accounts?: CtmAccount[] };
      try {
        accountsRes = await fetchJsonWithRetry<{ accounts?: CtmAccount[] }>(`${CTM_API_BASE}/accounts.json`, {
          headers,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, secrets));
      }
      const first = accountsRes.accounts?.[0];
      if (!first) throw new Error('No CallTrackingMetrics accounts found for these API credentials.');
      accountId = String(first.id);
      accountName = accountName || first.name || `CTM ${accountId}`;
    } else if (!accountName) {
      accountName = `CTM ${accountId}`;
    }

    const currency = connection.currency || 'USD';

    const buckets = new Map<
      string,
      {
        date: string;
        campaign: string;
        sourceName: string;
        medium: string;
        totalCalls: number;
        answeredCalls: number;
        firstCalls: number;
        qualifiedCalls: number;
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
      });

      let res: { calls?: CtmCall[]; total_pages?: number; page?: number };
      try {
        res = await fetchJsonWithRetry<{ calls?: CtmCall[]; total_pages?: number; page?: number }>(
          `${CTM_API_BASE}/accounts/${encodeURIComponent(accountId)}/calls.json?${params.toString()}`,
          { headers }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, secrets));
      }

      if ((res.total_pages || 1) > MAX_CALL_PAGES) {
        throw new Error(
          `CallTrackingMetrics returned more than ${(MAX_CALL_PAGES * CALLS_PER_PAGE).toLocaleString('en-US')} calls for ${dateFrom} to ${dateTo}. Sync a shorter date range.`
        );
      }

      const calls = res.calls || [];
      if (calls.length === 0) break;

      for (const c of calls) {
        const callId = c.id !== undefined ? String(c.id) : '';
        if (callId && seenCalls.has(callId)) continue;
        if (callId) seenCalls.add(callId);

        const date = c.called_at ? String(c.called_at).slice(0, 10) : dateTo;
        if (date < dateFrom || date > dateTo) continue;

        const sourceName = String(c.source || c.tracking_label || '').trim() || 'Direct / Organic';
        const campaign = String(c.campaign || '').trim() || sourceName;
        const medium = String(c.medium || '').trim() || 'Phone Call';
        const key = `${date}||${campaign}||${sourceName}||${medium}`;

        const entry = buckets.get(key) || {
          date,
          campaign,
          sourceName,
          medium,
          totalCalls: 0,
          answeredCalls: 0,
          firstCalls: 0,
          qualifiedCalls: 0,
          calls60Plus: 0,
          durUnder30: 0,
          dur30to120: 0,
          dur120to300: 0,
          dur300Plus: 0,
          revenue: 0,
          totalDurationSec: 0,
        };

        const talkTime = Math.max(0, Number(c.talk_time || 0));
        const dur = Math.max(0, Number(c.duration ?? talkTime));
        const dialStatus = String(c.dial_status || '').toLowerCase();
        const isAnswered = dialStatus === 'answered' || talkTime > 0;
        const isNew = Boolean(c.is_new_caller);
        const saleVal = Number(c.sale?.value || 0);
        const isConverted =
          Boolean(c.sale?.conversion) ||
          (Number(c.sale?.score || 0) >= 3) ||
          (Number.isFinite(saleVal) && saleVal > 0) ||
          (isAnswered && isNew);

        entry.totalCalls += 1;
        if (isAnswered) entry.answeredCalls += 1;
        if (isNew) entry.firstCalls += 1;
        if (isConverted) entry.qualifiedCalls += 1;
        if (dur >= 60) entry.calls60Plus += 1;
        if (dur < 30) entry.durUnder30 += 1;
        else if (dur < 120) entry.dur30to120 += 1;
        else if (dur < 300) entry.dur120to300 += 1;
        else entry.dur300Plus += 1;
        if (Number.isFinite(saleVal) && saleVal > 0) entry.revenue += saleVal;
        entry.totalDurationSec += dur;
        buckets.set(key, entry);
      }

      if (page >= (res.total_pages || 1)) break;
    }

    const rows: NormalizedMetricRow[] = Array.from(buckets.values()).map((b) => ({
      source: 'calltrackingmetrics',
      connectionId: connection.id,
      accountId,
      accountName,
      date: b.date,
      campaignGroup: accountName,
      campaignId: stableId('ctm_', b.campaign),
      campaign: b.campaign,
      adgroupId: stableId('src_', b.sourceName),
      adgroupName: b.sourceName,
      adId: stableId('med_', `${accountId}||${b.medium}`),
      adName: b.medium,
      channel: 'Call Tracking',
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
