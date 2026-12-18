import type { NormalizedCommerceOrder, NormalizedMetricRow } from '../../shared/types.js';
import { safeFetch, validatePublicUrlSyntax } from '../services/ssrf-guard.js';
import {
  generateDemoCommerceOrders,
  hashCustomerIdentifier,
  parseAttributionFromUrl,
} from '../services/utm-parser.js';
import { type ConnectorAdapter, generateDemoMetrics } from './base.js';

export function normalizeStoreUrl(input: string): string {
  let raw = input.trim();
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }
  raw = raw.replace(/\/(wp-admin|wp-json)(\/.*)?$/i, '').replace(/\/+$/, '');
  const parsed = validatePublicUrlSyntax(raw, { requireHttps: false });
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function extractStoreHostname(input: string): string {
  const normalized = normalizeStoreUrl(input);
  if (!normalized) return '';
  try {
    return new URL(normalized).hostname;
  } catch {
    return normalized.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  }
}

interface WooOrderMeta {
  key?: string;
  value?: unknown;
}

interface WooRefund {
  total?: string | number;
}

interface WooOrder {
  id: number;
  status?: string;
  currency?: string;
  date_created_gmt?: string;
  date_created?: string;
  total?: string | number;
  created_via?: string;
  customer_id?: number;
  billing?: { email?: string };
  refunds?: WooRefund[];
  meta_data?: WooOrderMeta[];
}

const EXCLUDED_STATUSES = new Set(['cancelled', 'failed', 'trash', 'auto-draft', 'checkout-draft']);

function getMetaValue(meta: WooOrderMeta[] | undefined, keys: string[]): string {
  if (!Array.isArray(meta)) return '';
  for (const k of keys) {
    const found = meta.find((m) => m.key === k);
    if (found && found.value !== undefined && found.value !== null && String(found.value).trim()) {
      return String(found.value).trim();
    }
  }
  return '';
}

async function fetchWooOrdersPage(
  storeUrl: string,
  consumerKey: string,
  consumerSecret: string,
  params: URLSearchParams,
  preferQueryAuth: boolean
): Promise<{ orders: WooOrder[]; totalPages: number; usedQueryAuth: boolean }> {
  const baseEndpoint = `${storeUrl}/wp-json/wc/v3/orders`;

  const doFetch = async (useQueryAuth: boolean): Promise<Response> => {
    const reqParams = new URLSearchParams(params);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (useQueryAuth) {
      reqParams.set('consumer_key', consumerKey);
      reqParams.set('consumer_secret', consumerSecret);
    } else {
      const encoded = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      headers.Authorization = `Basic ${encoded}`;
    }
    return safeFetch(`${baseEndpoint}?${reqParams.toString()}`, {
      headers,
      timeoutMs: 30_000,
      maxRedirects: 3,
    });
  };

  let usedQueryAuth = preferQueryAuth;
  let res = await doFetch(usedQueryAuth);

  // Some WordPress hosts (Apache CGI / managed WP) strip Authorization headers — retry with HTTPS query params
  if (res.status === 401 && !usedQueryAuth && storeUrl.startsWith('https://')) {
    usedQueryAuth = true;
    res = await doFetch(true);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WooCommerce API HTTP ${res.status}: ${text.slice(0, 240)}`);
  }

  const orders = (await res.json()) as WooOrder[];
  const totalPages = Math.max(1, Number(res.headers.get('x-wp-totalpages') || '1'));
  return { orders: Array.isArray(orders) ? orders : [], totalPages, usedQueryAuth };
}

export const woocommerceConnector: ConnectorAdapter = {
  id: 'woocommerce',

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        orders: generateDemoCommerceOrders(connection, 'woocommerce', dateFrom, dateTo),
      };
    }

    const storeUrl = normalizeStoreUrl(String(connection.credentials.storeUrl || connection.accountId || ''));
    const consumerKey = String(connection.credentials.consumerKey || '').trim();
    const consumerSecret = String(connection.credentials.consumerSecret || '').trim();
    if (!storeUrl || !consumerKey || !consumerSecret) {
      throw new Error('WooCommerce requires Store URL, Consumer Key (ck_...), and Consumer Secret (cs_...).');
    }

    const host = extractStoreHostname(storeUrl) || storeUrl;
    const buckets = new Map<string, NormalizedMetricRow>();
    const orders: NormalizedCommerceOrder[] = [];
    const seenCustomerCounts = new Map<string, number>();

    // Chunk into 90-day windows so multi-year backfills stay fast and reliable
    const startDt = new Date(`${dateFrom}T00:00:00Z`);
    const endDt = new Date(`${dateTo}T00:00:00Z`);
    const windows: Array<{ after: string; before: string }> = [];
    const cursor = new Date(startDt.getTime());
    while (cursor <= endDt) {
      const chunkEnd = new Date(cursor.getTime());
      chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 89);
      const effectiveEnd = chunkEnd < endDt ? chunkEnd : endDt;
      windows.push({
        after: `${cursor.toISOString().slice(0, 10)}T00:00:00`,
        before: `${effectiveEnd.toISOString().slice(0, 10)}T23:59:59`,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 90);
    }

    let preferQueryAuth = false;

    for (const win of windows) {
      let page = 1;
      let totalPages = 1;

      while (page <= totalPages && page <= 100) {
        const params = new URLSearchParams({
          after: win.after,
          before: win.before,
          per_page: '100',
          page: String(page),
          orderby: 'date',
          order: 'asc',
        });

        const result = await fetchWooOrdersPage(storeUrl, consumerKey, consumerSecret, params, preferQueryAuth);
        preferQueryAuth = result.usedQueryAuth;
        totalPages = result.totalPages;

        for (const order of result.orders) {
          const status = String(order.status || '').toLowerCase();
          if (EXCLUDED_STATUSES.has(status)) continue;

          const dateRaw = String(order.date_created_gmt || order.date_created || '');
          const date = dateRaw.slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

          const utmCampaign = getMetaValue(order.meta_data, [
            '_wc_order_attribution_utm_campaign',
            'utm_campaign',
          ]);
          const utmSource = getMetaValue(order.meta_data, [
            '_wc_order_attribution_utm_source',
            'utm_source',
          ]);
          const utmMedium = getMetaValue(order.meta_data, [
            '_wc_order_attribution_utm_medium',
            'utm_medium',
          ]);
          const utmContent = getMetaValue(order.meta_data, [
            '_wc_order_attribution_utm_content',
            'utm_content',
          ]);
          const utmTerm = getMetaValue(order.meta_data, [
            '_wc_order_attribution_utm_term',
            'utm_term',
          ]);
          const sourceType = getMetaValue(order.meta_data, ['_wc_order_attribution_source_type']);
          const sessionEntry = getMetaValue(order.meta_data, ['_wc_order_attribution_session_entry']);
          const referrer = getMetaValue(order.meta_data, ['_wc_order_attribution_referrer']);
          const sessionCount = Number(getMetaValue(order.meta_data, ['_wc_order_attribution_session_count']) || 0);

          const attr = parseAttributionFromUrl(sessionEntry, referrer, {
            utmSource,
            utmMedium,
            utmCampaign,
            utmContent,
            utmTerm,
          });

          let campaign = attr.utmCampaign;
          if (!campaign) {
            if (attr.utmSource || attr.utmMedium) {
              campaign = `WooCommerce (${[attr.utmSource, attr.utmMedium].filter(Boolean).join(' / ')})`;
            } else {
              campaign = `WooCommerce (${sourceType || order.created_via || 'store'})`;
            }
          }

          const adgroupName =
            [attr.utmSource, attr.utmMedium].filter(Boolean).join(' / ') ||
            sourceType ||
            String(order.created_via || 'checkout');

          const gross = Number(order.total || 0);
          const refunded = Array.isArray(order.refunds)
            ? order.refunds.reduce((sum, r) => sum + Math.abs(Number(r.total || 0)), 0)
            : 0;
          const netRevenue = Math.max(0, gross - refunded);
          const currency = String(order.currency || connection.currency || 'USD').toUpperCase();

          const customerHash = hashCustomerIdentifier(
            order.billing?.email || (order.customer_id ? `woo_${order.customer_id}` : '')
          );
          const priorSeen = customerHash ? seenCustomerCounts.get(customerHash) || 0 : 0;
          if (customerHash) seenCustomerCounts.set(customerHash, priorSeen + 1);
          const isNewCustomer = priorSeen === 0 && (sessionCount <= 1 || !order.customer_id);

          orders.push({
            connectionId: connection.id,
            source: 'woocommerce',
            accountId: host,
            accountName: connection.accountName || host,
            orderId: String(order.id),
            orderDate: date,
            orderedAt: dateRaw || undefined,
            currency,
            grossRevenue: Number(gross.toFixed(2)),
            netRevenue: Number(netRevenue.toFixed(2)),
            refundedAmount: Number(refunded.toFixed(2)),
            customerHash,
            isNewCustomer,
            utmSource: attr.utmSource,
            utmMedium: attr.utmMedium,
            utmCampaign: attr.utmCampaign,
            utmContent: attr.utmContent,
            utmTerm: attr.utmTerm,
            clickIdType: attr.clickIdType,
            clickId: attr.clickId,
            referringDomain: attr.referringDomain,
            attributedChannel: attr.attributedChannel,
          });

          const key = `${date}|${campaign}|${adgroupName}`;
          const existing = buckets.get(key);

          if (existing) {
            existing.conversions += 1;
            existing.revenue = Number((existing.revenue + netRevenue).toFixed(2));
          } else {
            buckets.set(key, {
              source: 'woocommerce',
              connectionId: connection.id,
              accountId: host,
              accountName: connection.accountName || host,
              date,
              campaignId: campaign.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 64),
              campaign,
              adgroupId: adgroupName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 64),
              adgroupName,
              adId: '',
              adName: '',
              channel: 'Ecommerce',
              currency,
              impressions: 0,
              clicks: 0,
              spend: 0,
              conversions: 1,
              revenue: Number(netRevenue.toFixed(2)),
              sessions: 0,
              users: 0,
              pageviews: 0,
              leads: 0,
            });
          }
        }

        if (result.orders.length < 100) break;
        page += 1;
      }
    }

    return { rows: Array.from(buckets.values()), orders };
  },
};
