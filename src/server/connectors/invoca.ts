import { createHash } from 'node:crypto';
import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const INVOCA_API_VERSION = '2020-10-01';
const TRANSACTIONS_PER_PAGE = 1000;
const MAX_TRANSACTION_PAGES = 100;

/**
 * Strictly non-PII transaction columns requested from the Invoca Transactions API.
 * Never requests phone numbers, caller names, transcripts, or audio recordings.
 */
const AGGREGATE_SAFE_COLUMNS = [
  'transaction_id',
  'start_time_utc',
  'transaction_type',
  'advertiser_name',
  'campaign_name',
  'advertiser_campaign_id_from_network',
  'media_type',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'duration',
  'connected_duration',
  'repeat_calling_phone_number',
  'sale_amount',
  'signal_name',
  'signal_value',
].join(',');

/**
 * Validates and extracts an Invoca tenant subdomain (e.g. `acme` from `acme` or `https://acme.invoca.net`).
 * Prevents SSRF by pinning all API requests strictly to `https://<subdomain>.invoca.net`.
 */
export function normalizeInvocaSubdomain(input: string): string {
  let raw = String(input || '').trim().toLowerCase();
  if (!raw) {
    throw new Error('Invoca requires your Invoca subdomain (e.g. "acme" from acme.invoca.net).');
  }

  if (raw.includes('://')) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error('Invalid Invoca subdomain URL. Enter only your subdomain (e.g. "acme").');
    }
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.invoca.net')) {
      throw new Error('Invoca host must end with ".invoca.net" over HTTPS.');
    }
    raw = parsed.hostname.slice(0, -'.invoca.net'.length);
  } else if (raw.endsWith('.invoca.net')) {
    raw = raw.slice(0, -'.invoca.net'.length);
  }

  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(raw)) {
    throw new Error(
      `Invalid Invoca subdomain "${input}". Use letters, numbers, and hyphens only (e.g. "acme").`
    );
  }
  return raw;
}

function stableId(prefix: string, name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
  return `${prefix}${slug}_${createHash('sha256').update(name).digest('hex').slice(0, 10)}`;
}

function redactSecret(message: string, secret: string): string {
  if (!secret || secret.length < 6) return message;
  return message.split(secret).join('[REDACTED]');
}

function nextIsoDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

interface InvocaTransaction {
  transaction_id?: string | number;
  start_time_utc?: string;
  transaction_type?: string;
  advertiser_name?: string;
  campaign_name?: string;
  advertiser_campaign_id_from_network?: string;
  media_type?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  duration?: number | string | null;
  connected_duration?: number | string | null;
  repeat_calling_phone_number?: boolean | string | null;
  sale_amount?: number | string | null;
  signal_name?: string | null;
  signal_value?: string | boolean | number | null;
}

function isTruthyFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val > 0;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1';
}

export const invocaConnector: ConnectorAdapter = {
  id: 'invoca',

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const subdomain = normalizeInvocaSubdomain(String(connection.credentials.subdomain || ''));
    const apiToken = String(connection.credentials.apiToken || connection.credentials.accessToken || '').trim();
    const networkId = String(connection.credentials.networkId || connection.accountId || '').trim();
    const advertiserId = String(connection.credentials.advertiserId || '').trim();

    if (!apiToken) {
      throw new Error('Invoca requires an API Token (Invoca Integrations → API Credentials).');
    }
    if (!networkId && !advertiserId) {
      throw new Error('Invoca requires a Network ID or Advertiser ID.');
    }

    const scopePath =
      advertiserId && !networkId
        ? `/api/${INVOCA_API_VERSION}/advertisers/transactions/${encodeURIComponent(advertiserId)}.json`
        : `/api/${INVOCA_API_VERSION}/networks/transactions/${encodeURIComponent(networkId)}.json`;

    const baseUrl = `https://${subdomain}.invoca.net${scopePath}`;
    const headers = {
      Authorization: `Bearer ${apiToken}`,
      Accept: 'application/json',
    };

    const accountId = networkId || advertiserId;
    const accountName = connection.accountName || `Invoca ${subdomain} (${accountId})`;
    const currency = connection.currency || 'USD';

    const buckets = new Map<
      string,
      {
        date: string;
        advertiserName: string;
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

    const seenTx = new Set<string>();
    let startAfterId = '';
    const toExclusive = nextIsoDay(dateTo);

    for (let page = 0; page < MAX_TRANSACTION_PAGES; page++) {
      const params = new URLSearchParams({
        from: dateFrom,
        to: toExclusive,
        limit: String(TRANSACTIONS_PER_PAGE),
        include_columns: AGGREGATE_SAFE_COLUMNS,
      });
      if (startAfterId) params.set('start_after_transaction_id', startAfterId);

      let payload: InvocaTransaction[] | { transactions?: InvocaTransaction[] };
      try {
        payload = await fetchJsonWithRetry<InvocaTransaction[] | { transactions?: InvocaTransaction[] }>(
          `${baseUrl}?${params.toString()}`,
          { headers }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecret(msg, apiToken));
      }

      const items = Array.isArray(payload) ? payload : payload.transactions || [];
      if (items.length === 0) break;

      let lastId = '';
      for (const tx of items) {
        const txId = tx.transaction_id ? String(tx.transaction_id) : '';
        if (txId) {
          lastId = txId;
          if (seenTx.has(txId)) continue;
          seenTx.add(txId);
        }

        const date = tx.start_time_utc ? String(tx.start_time_utc).slice(0, 10) : dateTo;
        if (date < dateFrom || date > dateTo) continue;

        const advertiserName = String(tx.advertiser_name || '').trim() || subdomain;
        const sourceName = String(tx.utm_source || tx.media_type || '').trim() || 'Direct / Organic';
        const campaign =
          String(tx.utm_campaign || tx.campaign_name || '').trim() || sourceName;
        const medium = String(tx.utm_medium || tx.media_type || '').trim() || 'Phone Call';
        const key = `${date}||${advertiserName}||${campaign}||${sourceName}||${medium}`;

        const entry = buckets.get(key) || {
          date,
          advertiserName,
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

        const dur = Math.max(0, Number(tx.duration || 0));
        const connectedDur = Math.max(0, Number(tx.connected_duration || 0));
        const isAnswered = connectedDur > 0 || dur > 0;
        const isRepeat = isTruthyFlag(tx.repeat_calling_phone_number);
        const saleAmt = Number(tx.sale_amount || 0);
        const hasSignal = Boolean(tx.signal_name && isTruthyFlag(tx.signal_value ?? true));
        const isSignalTx = String(tx.transaction_type || '').toLowerCase() === 'signal';

        // Signal-only rows increment qualifiedCalls/revenue without double-counting the underlying call
        if (isSignalTx) {
          if (hasSignal || saleAmt > 0) entry.qualifiedCalls += 1;
          if (Number.isFinite(saleAmt) && saleAmt > 0) entry.revenue += saleAmt;
        } else {
          entry.totalCalls += 1;
          if (isAnswered) entry.answeredCalls += 1;
          if (!isRepeat) entry.firstCalls += 1;
          if (dur >= 60) entry.calls60Plus += 1;
          if (dur < 30) entry.durUnder30 += 1;
          else if (dur < 120) entry.dur30to120 += 1;
          else if (dur < 300) entry.dur120to300 += 1;
          else entry.dur300Plus += 1;

          if (hasSignal || (Number.isFinite(saleAmt) && saleAmt > 0) || (isAnswered && connectedDur >= 60)) {
            entry.qualifiedCalls += 1;
          }
          if (Number.isFinite(saleAmt) && saleAmt > 0) entry.revenue += saleAmt;
          entry.totalDurationSec += dur;
        }

        buckets.set(key, entry);
      }

      if (items.length < TRANSACTIONS_PER_PAGE) break;
      if (!lastId || lastId === startAfterId) break;
      if (page === MAX_TRANSACTION_PAGES - 1) {
        throw new Error(
          `Invoca returned more than ${(MAX_TRANSACTION_PAGES * TRANSACTIONS_PER_PAGE).toLocaleString('en-US')} transactions for ${dateFrom} to ${dateTo}. Sync a shorter date range.`
        );
      }
      startAfterId = lastId;
    }

    const rows: NormalizedMetricRow[] = Array.from(buckets.values()).map((b) => ({
      source: 'invoca',
      connectionId: connection.id,
      accountId,
      accountName,
      date: b.date,
      campaignGroup: b.advertiserName,
      campaignId: stableId('inv_', b.campaign),
      campaign: b.campaign,
      adgroupId: stableId('src_', b.sourceName),
      adgroupName: b.sourceName,
      adId: stableId('med_', `${b.advertiserName}||${b.medium}`),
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
        advertiserName: b.advertiserName,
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
