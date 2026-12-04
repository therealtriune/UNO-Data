import type { NormalizedMetricRow } from '../../shared/types.js';
import { refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const GOOGLE_ADS_API = 'https://googleads.googleapis.com/v18';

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
    if (developerToken) {
      try {
        const listRes = await fetchJsonWithRetry<{ resourceNames?: string[] }>(
          `${GOOGLE_ADS_API}/customers:listAccessibleCustomers`,
          {
            headers: {
              Authorization: `Bearer ${tokenRes.access_token}`,
              'developer-token': developerToken,
            },
          }
        );
        const first = listRes.resourceNames?.[0];
        if (first) customerId = first.replace('customers/', '');
      } catch {
        // User can set customerId manually if MCC discovery fails
      }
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
    if (!developerToken) throw new Error('GOOGLE_ADS_DEVELOPER_TOKEN is required to list Google Ads accounts.');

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
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'developer-token': developerToken,
        },
      }
    );

    return (listRes.resourceNames || []).map((rn) => {
      const id = rn.replace('customers/', '');
      return { id, name: `Google Ads Customer ${id}` };
    });
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const customerId = String(connection.credentials.customerId || connection.accountId || '').replace(/-/g, '');
    const developerToken = String(connection.credentials.developerToken || config.oauth.google.developerToken || '');
    const loginCustomerId = String(connection.credentials.loginCustomerId || '').replace(/-/g, '');
    const refreshToken = String(connection.credentials.refreshToken || '');

    if (!customerId || !developerToken) {
      throw new Error('Google Ads requires customerId and GOOGLE_ADS_DEVELOPER_TOKEN.');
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

    const gaql = `
      SELECT
        segments.date,
        customer.id,
        customer.descriptive_name,
        customer.currency_code,
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM ad_group
      WHERE segments.date BETWEEN '${dateFrom}' AND '${dateTo}'
        AND metrics.impressions > 0
    `.trim();

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'developer-token': developerToken,
      'Content-Type': 'application/json',
    };
    if (loginCustomerId) {
      headers['login-customer-id'] = loginCustomerId;
    }

    const chunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
      `${GOOGLE_ADS_API}/customers/${customerId}/googleAds:searchStream`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: gaql }),
      }
    );

    const rows: NormalizedMetricRow[] = [];
    for (const chunk of Array.isArray(chunks) ? chunks : []) {
      for (const entry of chunk.results || []) {
        const segments = (entry.segments || {}) as Record<string, unknown>;
        const customer = (entry.customer || {}) as Record<string, unknown>;
        const campaign = (entry.campaign || {}) as Record<string, unknown>;
        const adGroup = (entry.adGroup || {}) as Record<string, unknown>;
        const metrics = (entry.metrics || {}) as Record<string, unknown>;

        rows.push({
          source: 'google_ads',
          connectionId: connection.id,
          accountId: String(customer.id || customerId),
          accountName: String(customer.descriptiveName || connection.accountName || customerId),
          date: String(segments.date),
          campaignId: String(campaign.id || ''),
          campaign: String(campaign.name || ''),
          adgroupId: String(adGroup.id || ''),
          adgroupName: String(adGroup.name || ''),
          adId: '',
          adName: '',
          channel: 'Paid Search',
          currency: String(customer.currencyCode || connection.currency || 'USD'),
          impressions: Number(metrics.impressions || 0),
          clicks: Number(metrics.clicks || 0),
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
