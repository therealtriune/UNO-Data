import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const LINKEDIN_VERSION = '202409';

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

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(
      'https://www.linkedin.com/oauth/v2/accessToken',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }
    );

    let accountId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';
    try {
      const accounts = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string; currency?: string }>;
      }>('https://api.linkedin.com/rest/adAccounts?q=search&count=10', {
        headers: {
          Authorization: `Bearer ${tokenRes.access_token}`,
          'LinkedIn-Version': LINKEDIN_VERSION,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      });
      const first = accounts.elements?.[0];
      if (first) {
        accountId = String(first.id);
        accountName = first.name || `Account ${first.id}`;
        currency = first.currency || 'USD';
      }
    } catch {
      // Optional discovery
    }

    return {
      name: accountName ? `LinkedIn Ads — ${accountName}` : 'LinkedIn Ads Account',
      accountId,
      accountName,
      currency,
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        accountId: accountId || '',
      },
    };
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const accessToken = String(connection.credentials.accessToken || '');
    const accountId = String(connection.credentials.accountId || connection.accountId || '');
    if (!accessToken || !accountId) {
      throw new Error('LinkedIn Ads requires accessToken and accountId.');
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
    }>(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'LinkedIn-Version': LINKEDIN_VERSION,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });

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
        campaign: `Campaign ${campaignId}`,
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

    return { rows };
  },
};
