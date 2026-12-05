import type { NormalizedMetricRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

function getLinkedInVersion(): string {
  if (process.env.LINKEDIN_API_VERSION?.trim()) {
    return process.env.LINKEDIN_API_VERSION.trim();
  }
  // Use 2 months prior to current UTC month so the YYYYMM version is always published and active
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 2);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function linkedInHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'LinkedIn-Version': getLinkedInVersion(),
    'X-Restli-Protocol-Version': '2.0.0',
  };
}

async function resolveLinkedInAccessToken(
  credentials: Record<string, unknown>,
  config: AppConfig
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  const currentToken = String(credentials.accessToken || '');
  const refreshToken = String(credentials.refreshToken || '');
  const expiresAt = Number(credentials.expiresAt || 0);

  if (
    refreshToken &&
    config.oauth.linkedin.clientId &&
    config.oauth.linkedin.clientSecret &&
    (!currentToken || (expiresAt > 0 && Date.now() > expiresAt - 5 * 60 * 1000))
  ) {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: config.oauth.linkedin.clientId,
      client_secret: config.oauth.linkedin.clientSecret,
    });
    const refreshed = await fetchJsonWithRetry<{
      access_token: string;
      expires_in?: number;
      refresh_token?: string;
    }>('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const updatedCredentials = {
      ...credentials,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || refreshToken,
      expiresAt: refreshed.expires_in ? Date.now() + refreshed.expires_in * 1000 : null,
    };
    return { accessToken: refreshed.access_token, updatedCredentials };
  }

  return { accessToken: currentToken };
}

export const linkedinAdsConnector: ConnectorAdapter = {
  id: 'linkedin_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.linkedin.clientId;
    if (!clientId) throw new Error('LINKEDIN_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: 'r_ads r_ads_reporting',
    });
    return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.linkedin;
    if (!clientId || !clientSecret) {
      throw new Error('LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    });

    const tokenRes = await fetchJsonWithRetry<{
      access_token: string;
      expires_in?: number;
      refresh_token?: string;
    }>('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let accountId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';
    try {
      const accounts = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string; currency?: string }>;
      }>('https://api.linkedin.com/rest/adAccounts?q=search&pageSize=25', {
        headers: linkedInHeaders(tokenRes.access_token),
      });
      const first = accounts.elements?.[0];
      if (first) {
        accountId = String(first.id);
        accountName = first.name || `Account ${first.id}`;
        currency = first.currency || 'USD';
      }
    } catch (err) {
      console.warn('[linkedin_ads] Initial account discovery skipped:', err instanceof Error ? err.message : String(err));
    }

    return {
      name: accountName ? `LinkedIn Ads — ${accountName}` : 'LinkedIn Ads Account',
      accountId,
      accountName,
      currency,
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
        accountId: accountId || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const { accessToken } = await resolveLinkedInAccessToken(connection.credentials, config);
    if (!accessToken) throw new Error('No LinkedIn access token available.');

    const results: Array<{ id: string; name: string; currency?: string; extra?: string }> = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 10; page++) {
      const url = `https://api.linkedin.com/rest/adAccounts?q=search&pageSize=100${
        pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
      }`;
      const res = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string; currency?: string; status?: string }>;
        metadata?: { nextPageToken?: string };
      }>(url, { headers: linkedInHeaders(accessToken) });

      for (const acc of res.elements || []) {
        results.push({
          id: String(acc.id),
          name: acc.name || `Account ${acc.id}`,
          currency: acc.currency,
          extra: [acc.currency, acc.status].filter(Boolean).join(' · ') || undefined,
        });
      }

      pageToken = res.metadata?.nextPageToken;
      if (!pageToken) break;
    }

    return results;
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const { accessToken, updatedCredentials } = await resolveLinkedInAccessToken(connection.credentials, config);
    const accountId = String(connection.credentials.accountId || connection.accountId || '');
    if (!accessToken || !accountId) {
      throw new Error('LinkedIn Ads requires accessToken and accountId.');
    }

    // Best-effort campaign ID -> Campaign Name lookup
    const campaignNames = new Map<string, string>();
    try {
      const cmpRes = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string }>;
      }>(`https://api.linkedin.com/rest/adAccounts/${encodeURIComponent(accountId)}/adCampaigns?q=search&pageSize=500`, {
        headers: linkedInHeaders(accessToken),
      });
      for (const cmp of cmpRes.elements || []) {
        if (cmp.name) campaignNames.set(String(cmp.id), cmp.name);
      }
    } catch {
      // Fall back to Campaign <id>
    }

    const [sy, sm, sd] = dateFrom.split('-').map(Number);
    const [ey, em, ed] = dateTo.split('-').map(Number);
    const accountUrn = encodeURIComponent(`urn:li:sponsoredAccount:${accountId}`);

    const url =
      `https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY` +
      `&dateRange=(start:(year:${sy},month:${sm},day:${sd}),end:(year:${ey},month:${em},day:${ed}))` +
      `&accounts=List(${accountUrn})` +
      `&fields=dateRange,pivotValues,impressions,clicks,costInLocalCurrency,externalWebsiteConversions,oneClickLeads,conversionValueInLocalCurrency`;

    const res = await fetchJsonWithRetry<{
      elements?: Array<{
        dateRange?: { start?: { year: number; month: number; day: number } };
        pivotValues?: string[];
        impressions?: number;
        clicks?: number;
        costInLocalCurrency?: string;
        externalWebsiteConversions?: number;
        oneClickLeads?: number;
        conversionValueInLocalCurrency?: string;
      }>;
    }>(url, { headers: linkedInHeaders(accessToken) });

    const rows: NormalizedMetricRow[] = (res.elements || []).map((el) => {
      const start = el.dateRange?.start;
      const date = start
        ? `${start.year}-${String(start.month).padStart(2, '0')}-${String(start.day).padStart(2, '0')}`
        : dateFrom;
      const pivotUrn = el.pivotValues?.[0] || '';
      const campaignId = pivotUrn.split(':').pop() || pivotUrn;

      return {
        source: 'linkedin_ads',
        connectionId: connection.id,
        accountId,
        accountName: connection.accountName || `Account ${accountId}`,
        date,
        campaignId,
        campaign: campaignNames.get(campaignId) || `Campaign ${campaignId}`,
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Paid Social',
        currency: connection.currency || 'USD',
        impressions: Number(el.impressions || 0),
        clicks: Number(el.clicks || 0),
        spend: Number(el.costInLocalCurrency || 0),
        conversions: Number(el.externalWebsiteConversions || 0),
        revenue: Number(el.conversionValueInLocalCurrency || 0),
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: Number(el.oneClickLeads || 0),
        raw: el as unknown as Record<string, unknown>,
      };
    });

    return { rows, updatedCredentials };
  },
};
