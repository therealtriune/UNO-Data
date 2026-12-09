import type { NormalizedMetricRow } from '../../shared/types.js';
import { refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const GOOGLE_ADS_VERSION = process.env.GOOGLE_ADS_API_VERSION?.trim() || 'v26';
const GOOGLE_ADS_API = `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}`;

function buildGoogleAdsHeaders(
  accessToken: string,
  developerToken?: string,
  loginCustomerId?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  // Developer tokens were sunset by Google on Sep 9, 2026 (access now lives on the GCP project);
  // keep sending the header only if explicitly provided for legacy setups.
  if (developerToken?.trim()) {
    headers['developer-token'] = developerToken.trim();
  }
  if (loginCustomerId?.trim()) {
    headers['login-customer-id'] = loginCustomerId.replace(/-/g, '').trim();
  }
  return headers;
}

export const googleAdsConnector: ConnectorAdapter = {
  id: 'google_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/adwords',
      access_type: 'offline',
      prompt: 'select_account consent',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret, developerToken } = config.oauth.google;
    if (!clientId || !clientSecret) {
      throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }
    );

    let customerId: string | null = null;
    try {
      const listRes = await fetchJsonWithRetry<{ resourceNames?: string[] }>(
        `${GOOGLE_ADS_API}/customers:listAccessibleCustomers`,
        { headers: buildGoogleAdsHeaders(tokenRes.access_token, developerToken) }
      );
      const first = listRes.resourceNames?.[0];
      if (first) customerId = first.replace('customers/', '');
    } catch {
      // User can pick customerId via Select Account modal
    }

    return {
      name: customerId ? `Google Ads — ${customerId}` : 'Google Ads Account',
      accountId: customerId,
      accountName: customerId ? `Customer ${customerId}` : 'Google Ads',
      currency: 'USD',
      credentials: {
        refreshToken: tokenRes.refresh_token || '',
        accessToken: tokenRes.access_token,
        customerId: customerId || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const developerToken = String(connection.credentials.developerToken || config.oauth.google.developerToken || '');

    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && config.oauth.google.clientId && config.oauth.google.clientSecret) {
      accessToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    if (!accessToken) throw new Error('No Google access token available.');

    const listRes = await fetchJsonWithRetry<{ resourceNames?: string[] }>(
      `${GOOGLE_ADS_API}/customers:listAccessibleCustomers`,
      { headers: buildGoogleAdsHeaders(accessToken, developerToken) }
    );

    const rootIds = (listRes.resourceNames || []).map((rn) => rn.replace('customers/', '')).filter(Boolean);
    const seen = new Map<string, { id: string; name: string; currency?: string; extra?: string }>();

    // Inspect each accessible customer (and any MCC child accounts) for human-readable names & currency
    for (const rootId of rootIds.slice(0, 25)) {
      try {
        const chunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
          `${GOOGLE_ADS_API}/customers/${rootId}/googleAds:searchStream`,
          {
            method: 'POST',
            headers: buildGoogleAdsHeaders(accessToken, developerToken, rootId),
            body: JSON.stringify({
              query: `SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.status = 'ENABLED'`,
            }),
          }
        );

        for (const chunk of Array.isArray(chunks) ? chunks : []) {
          for (const entry of chunk.results || []) {
            const cc = (entry.customerClient || {}) as Record<string, unknown>;
            const id = String(cc.id || '');
            if (!id) continue;
            const isMgr = Boolean(cc.manager);
            const name = String(cc.descriptiveName || `Google Ads ${id}`);
            const currency = cc.currencyCode ? String(cc.currencyCode) : undefined;
            const extraParts = [currency, isMgr ? 'Manager (MCC)' : id !== rootId ? `MCC ${rootId}` : 'Direct'].filter(
              Boolean
            );
            if (!seen.has(id) || (!isMgr && seen.get(id)?.extra?.includes('Manager'))) {
              seen.set(id, { id, name, currency, extra: extraParts.join(' · ') });
            }
          }
        }
      } catch {
        if (!seen.has(rootId)) {
          seen.set(rootId, { id: rootId, name: `Google Ads Customer ${rootId}` });
        }
      }
    }

    return Array.from(seen.values());
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const customerId = String(connection.credentials.customerId || connection.accountId || '').replace(/-/g, '');
    const developerToken = String(connection.credentials.developerToken || config.oauth.google.developerToken || '');
    const loginCustomerId = String(connection.credentials.loginCustomerId || '').replace(/-/g, '');
    const refreshToken = String(connection.credentials.refreshToken || '');

    if (!customerId) {
      throw new Error('Google Ads requires a 10-digit Customer ID. Open Configure to select an account.');
    }

    let accessToken = String(connection.credentials.accessToken || '');
    if (refreshToken && config.oauth.google.clientId && config.oauth.google.clientSecret) {
      accessToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken,
      });
    }

    if (!accessToken) {
      throw new Error('Google Ads requires an OAuth access or refresh token.');
    }

    // Query at campaign level so Search, Performance Max (PMax), Display, Shopping, and YouTube campaigns are all included
    const gaql = `
      SELECT
        segments.date,
        customer.id,
        customer.descriptive_name,
        customer.currency_code,
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        metrics.interactions,
        metrics.video_views
      FROM campaign
      WHERE segments.date BETWEEN '${dateFrom}' AND '${dateTo}'
        AND metrics.impressions > 0
    `.trim();

    const headers = buildGoogleAdsHeaders(accessToken, developerToken, loginCustomerId || undefined);

    const chunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
      `${GOOGLE_ADS_API}/customers/${customerId}/googleAds:searchStream`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: gaql }),
      }
    );

    const CHANNEL_MAP: Record<string, string> = {
      SEARCH: 'Paid Search',
      PERFORMANCE_MAX: 'Performance Max',
      VIDEO: 'YouTube Ads',
      DISPLAY: 'Display',
      SHOPPING: 'Shopping',
      DEMAND_GEN: 'Demand Gen',
    };

    const rows: NormalizedMetricRow[] = [];
    for (const chunk of Array.isArray(chunks) ? chunks : []) {
      for (const entry of chunk.results || []) {
        const segments = (entry.segments || {}) as Record<string, unknown>;
        const customer = (entry.customer || {}) as Record<string, unknown>;
        const campaign = (entry.campaign || {}) as Record<string, unknown>;
        const metrics = (entry.metrics || {}) as Record<string, unknown>;
        const channelType = String(campaign.advertisingChannelType || '');

        rows.push({
          source: 'google_ads',
          connectionId: connection.id,
          accountId: String(customer.id || customerId),
          accountName: String(connection.accountName || customer.descriptiveName || customerId),
          date: String(segments.date),
          campaignId: String(campaign.id || ''),
          campaign: String(campaign.name || ''),
          objective: channelType,
          adgroupId: '',
          adgroupName: channelType || 'Campaign',
          adId: '',
          adName: '',
          channel: CHANNEL_MAP[channelType] || 'Paid Search',
          currency: String(customer.currencyCode || connection.currency || 'USD'),
          impressions: Number(metrics.impressions || 0),
          clicks: Number(metrics.clicks || 0),
          engagements: Number(metrics.interactions || 0),
          videoViews: Number(metrics.videoViews || 0),
          spend: Number((Number(metrics.costMicros || 0) / 1_000_000).toFixed(4)),
          conversions: Number(metrics.conversions || 0),
          revenue: Number(metrics.conversionsValue || 0),
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: entry,
        });
      }
    }

    return { rows };
  },
};
