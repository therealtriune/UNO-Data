import zlib from 'node:zlib';
import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const LWA_AUTH_URL = 'https://www.amazon.com/ap/oa';
const LWA_TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
const AMAZON_ADS_API = 'https://advertising-api.amazon.com';

async function refreshAmazonToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
  });
  const res = await fetchJsonWithRetry<{ access_token: string }>(LWA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  return res.access_token;
}

interface AmazonProfile {
  profileId: number;
  countryCode?: string;
  currencyCode?: string;
  accountInfo?: { id?: string; name?: string; type?: string };
}

export const amazonAdsConnector: ConnectorAdapter = {
  id: 'amazon_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.amazonAds.clientId;
    if (!clientId) throw new Error('AMAZON_ADS_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'advertising::campaign_management',
      state,
    });
    return `${LWA_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.amazonAds;
    if (!clientId || !clientSecret) {
      throw new Error('AMAZON_ADS_CLIENT_ID and AMAZON_ADS_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(LWA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let profileId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';

    try {
      const profiles = await fetchJsonWithRetry<AmazonProfile[]>(`${AMAZON_ADS_API}/v2/profiles`, {
        headers: {
          Authorization: `Bearer ${tokenRes.access_token}`,
          'Amazon-Advertising-API-ClientId': clientId,
        },
      });
      const first = profiles?.[0];
      if (first) {
        profileId = String(first.profileId);
        accountName = first.accountInfo?.name
          ? `${first.accountInfo.name} (${first.countryCode || 'US'})`
          : `Amazon Profile ${profileId}`;
        currency = first.currencyCode || 'USD';
      }
    } catch {
      // Pick via Configure
    }

    return {
      name: accountName ? `Amazon Ads: ${accountName}` : 'Amazon Ads Account',
      accountId: profileId,
      accountName,
      currency,
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        profileId: profileId || '',
        clientId,
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const clientId = String(connection.credentials.clientId || config.oauth.amazonAds.clientId || '');
    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && clientId && config.oauth.amazonAds.clientSecret) {
      accessToken = await refreshAmazonToken({
        clientId,
        clientSecret: config.oauth.amazonAds.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    if (!accessToken || !clientId) throw new Error('Amazon Ads requires OAuth credentials and Client ID.');

    const profiles = await fetchJsonWithRetry<AmazonProfile[]>(`${AMAZON_ADS_API}/v2/profiles`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Amazon-Advertising-API-ClientId': clientId,
      },
    });
    return (profiles || []).map((p) => ({
      id: String(p.profileId),
      name: p.accountInfo?.name
        ? `${p.accountInfo.name} (${p.countryCode || 'US'})`
        : `Amazon Profile ${p.profileId}`,
      currency: p.currencyCode || 'USD',
      extra: p.accountInfo?.type || p.countryCode,
    }));
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const clientId = String(connection.credentials.clientId || config.oauth.amazonAds.clientId || '');
    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && clientId && config.oauth.amazonAds.clientSecret) {
      accessToken = await refreshAmazonToken({
        clientId,
        clientSecret: config.oauth.amazonAds.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    const profileId = String(connection.credentials.profileId || connection.credentials.accountId || connection.accountId || '').trim();
    if (!accessToken || !clientId || !profileId) {
      throw new Error('Amazon Ads requires an Access Token, Client ID, and Profile ID.');
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Amazon-Advertising-API-ClientId': clientId,
      'Amazon-Advertising-API-Scope': profileId,
      'Content-Type': 'application/vnd.createasyncreportrequest.v3+json',
    };

    // Amazon Reporting API v3 allows up to 31 days per async report
    const startDt = new Date(`${dateFrom}T00:00:00Z`);
    const endDt = new Date(`${dateTo}T00:00:00Z`);
    const maxStart = new Date(endDt.getTime() - 30 * 86_400_000);
    const effectiveStart = startDt < maxStart ? maxStart.toISOString().slice(0, 10) : dateFrom;

    const createRes = await fetchJsonWithRetry<{ reportId?: string }>(`${AMAZON_ADS_API}/reporting/reports`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: `UNO Data SP Campaigns ${effectiveStart}..${dateTo}`,
        startDate: effectiveStart,
        endDate: dateTo,
        configuration: {
          adProduct: 'SPONSORED_PRODUCTS',
          groupBy: ['campaign'],
          columns: ['date', 'campaignId', 'campaignName', 'impressions', 'clicks', 'cost', 'purchases14d', 'sales14d'],
          reportTypeId: 'spCampaigns',
          timeUnit: 'DAILY',
          format: 'GZIP_JSON',
        },
      }),
    });

    const reportId = createRes.reportId;
    if (!reportId) throw new Error('Amazon Ads did not return a reportId.');

    let downloadUrl: string | null = null;
    for (let attempt = 0; attempt < 24; attempt++) {
      await new Promise((r) => setTimeout(r, 2500));
      const poll = await fetchJsonWithRetry<{ status?: string; url?: string; failureReason?: string }>(
        `${AMAZON_ADS_API}/reporting/reports/${encodeURIComponent(reportId)}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Amazon-Advertising-API-ClientId': clientId,
            'Amazon-Advertising-API-Scope': profileId,
          },
        }
      );
      if (poll.status === 'COMPLETED' && poll.url) {
        downloadUrl = poll.url;
        break;
      }
      if (poll.status === 'FAILED') {
        throw new Error(`Amazon Ads report failed: ${poll.failureReason || 'Unknown error'}`);
      }
    }

    if (!downloadUrl) {
      throw new Error('Timed out waiting for Amazon Ads report to complete.');
    }

    const dlRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(45_000) });
    if (!dlRes.ok) throw new Error(`Failed to download Amazon Ads report (HTTP ${dlRes.status}).`);
    const rawBuf = Buffer.from(await dlRes.arrayBuffer());
    const text =
      rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b
        ? zlib.gunzipSync(rawBuf).toString('utf8')
        : rawBuf.toString('utf8');

    const records = JSON.parse(text) as Array<Record<string, unknown>>;
    const rows: NormalizedMetricRow[] = [];

    for (const r of records) {
      const date = String(r.date || dateTo);
      const spend = Number(Number(r.cost || 0).toFixed(2));
      const impressions = Math.round(Number(r.impressions || 0));
      const clicks = Math.round(Number(r.clicks || 0));
      const conversions = Number(r.purchases14d || 0);
      const revenue = Number(Number(r.sales14d || 0).toFixed(2));
      if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0) continue;

      rows.push({
        source: 'amazon_ads',
        connectionId: connection.id,
        accountId: profileId,
        accountName: connection.accountName || `Amazon ${profileId}`,
        date,
        campaignId: String(r.campaignId || ''),
        campaign: String(r.campaignName || `Campaign ${r.campaignId || ''}`),
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Retail Media',
        currency: connection.currency || 'USD',
        impressions,
        clicks,
        linkClicks: clicks,
        spend,
        conversions,
        revenue,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
        raw: r,
      });
    }

    return { rows };
  },
};
