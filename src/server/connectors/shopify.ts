import type { NormalizedMetricRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import { validateShopifyDomain } from '../services/ssrf-guard.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const SHOPIFY_VERSION = '2026-10';

export function normalizeShopDomain(input: string): string {
  return validateShopifyDomain(input);
}

async function resolveShopifyAccessToken(
  shopDomain: string,
  credentials: Record<string, unknown>,
  config: AppConfig
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  const currentToken = String(credentials.accessToken || '').trim();
  const expiresAt = Number(credentials.expiresAt || 0);
  const needsRefresh = !currentToken || (expiresAt > 0 && Date.now() > expiresAt - 5 * 60 * 1000);

  // 1. Shopify Dev Dashboard (2026+) Client Credentials Grant (auto-mints & refreshes 24h tokens)
  const appClientId = String(credentials.clientId || '').trim();
  const appClientSecret = String(credentials.clientSecret || '').trim();
  if (appClientId && appClientSecret && needsRefresh) {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: appClientId,
      client_secret: appClientSecret,
    });
    const res = await fetchJsonWithRetry<{ access_token: string; expires_in?: number; scope?: string }>(
      `https://${shopDomain}/admin/oauth/access_token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }
    );
    const updatedCredentials = {
      ...credentials,
      accessToken: res.access_token,
      expiresAt: res.expires_in ? Date.now() + res.expires_in * 1000 : Date.now() + 23 * 60 * 60 * 1000,
    };
    return { accessToken: res.access_token, updatedCredentials };
  }

  // 2. Expiring Offline OAuth Token Refresh (Shopify Dec 2026+)
  const refreshToken = String(credentials.refreshToken || '').trim();
  const oauthClientId = appClientId || config.oauth.shopify.clientId;
  const oauthClientSecret = appClientSecret || config.oauth.shopify.clientSecret;
  if (refreshToken && oauthClientId && oauthClientSecret && needsRefresh) {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: oauthClientId,
      client_secret: oauthClientSecret,
      refresh_token: refreshToken,
    });
    const res = await fetchJsonWithRetry<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    }>(`https://${shopDomain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const updatedCredentials = {
      ...credentials,
      accessToken: res.access_token,
      refreshToken: res.refresh_token || refreshToken,
      expiresAt: res.expires_in ? Date.now() + res.expires_in * 1000 : null,
    };
    return { accessToken: res.access_token, updatedCredentials };
  }

  return { accessToken: currentToken };
}

export const shopifyConnector: ConnectorAdapter = {
  id: 'shopify',

  getOAuthUrl({ config, state, redirectUri, metadata }) {
    const clientId = config.oauth.shopify.clientId;
    if (!clientId) throw new Error('SHOPIFY_CLIENT_ID is not configured in environment variables.');
    const shopDomain = normalizeShopDomain(String(metadata?.shopDomain || ''));
    if (!shopDomain) throw new Error('Please provide your Shopify store domain (e.g. my-store.myshopify.com).');

    const params = new URLSearchParams({
      client_id: clientId,
      scope: 'read_orders,read_customers,read_analytics',
      redirect_uri: redirectUri,
      state,
    });
    return `https://${shopDomain}/admin/oauth/authorize?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, metadata }) {
    const { clientId, clientSecret } = config.oauth.shopify;
    const shopDomain = normalizeShopDomain(String(metadata?.shopDomain || ''));
    if (!clientId || !clientSecret || !shopDomain) {
      throw new Error('SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, and shopDomain are required.');
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      expiring: '1',
    });

    const tokenRes = await fetchJsonWithRetry<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    }>(`https://${shopDomain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    return {
      name: `Shopify — ${shopDomain}`,
      accountId: shopDomain,
      accountName: shopDomain,
      currency: 'USD',
      credentials: {
        shopDomain,
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
      },
    };
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const shopDomain = normalizeShopDomain(String(connection.credentials.shopDomain || connection.accountId || ''));
    if (!shopDomain) {
      throw new Error('Shopify requires a Shop Domain (e.g. my-store.myshopify.com).');
    }

    const { accessToken, updatedCredentials } = await resolveShopifyAccessToken(
      shopDomain,
      connection.credentials,
      config
    );
    if (!accessToken) {
      throw new Error('Shopify requires either Dev Dashboard Client ID + Client Secret or an Admin API Access Token.');
    }

    const buckets = new Map<string, NormalizedMetricRow>();
    const params = new URLSearchParams({
      status: 'any',
      created_at_min: `${dateFrom}T00:00:00Z`,
      created_at_max: `${dateTo}T23:59:59Z`,
      limit: '250',
      fields: 'id,created_at,total_price,currency,source_name,referring_site,landing_site,financial_status',
    });

    let nextUrl: string | null = `https://${shopDomain}/admin/api/${SHOPIFY_VERSION}/orders.json?${params.toString()}`;
    let pageCount = 0;

    while (nextUrl && pageCount < 100) {
      pageCount += 1;
      const res: Response = await fetch(nextUrl, {
        headers: { 'X-Shopify-Access-Token': accessToken },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Shopify API HTTP ${res.status}: ${text.slice(0, 240)}`);
      }
      const data = (await res.json()) as { orders?: Array<Record<string, unknown>> };

      for (const order of data.orders || []) {
        if (order.financial_status === 'voided') continue;
        const date = String(order.created_at || '').slice(0, 10);
        const sourceName = String(order.source_name || 'web');
        const landing = String(order.landing_site || '');
        const utmMatch = landing.match(/utm_campaign=([^&]+)/i);
        const campaign = utmMatch ? decodeURIComponent(utmMatch[1]) : `Shopify (${sourceName})`;
        const key = `${date}|${campaign}`;
        const existing = buckets.get(key);
        const amount = Number(order.total_price || 0);

        if (existing) {
          existing.conversions += 1;
          existing.revenue = Number((existing.revenue + amount).toFixed(2));
        } else {
          buckets.set(key, {
            source: 'shopify',
            connectionId: connection.id,
            accountId: shopDomain,
            accountName: connection.accountName || shopDomain,
            date,
            campaignId: campaign.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 64),
            campaign,
            adgroupId: sourceName,
            adgroupName: sourceName,
            adId: '',
            adName: '',
            channel: 'Ecommerce',
            currency: String(order.currency || connection.currency || 'USD'),
            impressions: 0,
            clicks: 0,
            spend: 0,
            conversions: 1,
            revenue: Number(amount.toFixed(2)),
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads: 0,
          });
        }
      }

      const link = res.headers.get('link') || '';
      const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/);
      nextUrl = nextMatch ? nextMatch[1] : null;
    }

    return { rows: Array.from(buckets.values()), updatedCredentials };
  },
};
