import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const PINTEREST_API = 'https://api.pinterest.com/v5';
const PINTEREST_SCOPES = 'ads:read,boards:read,user_accounts:read';

async function refreshPinterestToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<string> {
  const basic = Buffer.from(`${params.clientId}:${params.clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });
  const res = await fetchJsonWithRetry<{ access_token: string }>(`${PINTEREST_API}/oauth/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  return res.access_token;
}

export const pinterestAdsConnector: ConnectorAdapter = {
  id: 'pinterest_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.pinterest.clientId;
    if (!clientId) throw new Error('PINTEREST_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: PINTEREST_SCOPES,
      state,
    });
    return `https://www.pinterest.com/oauth/?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.pinterest;
    if (!clientId || !clientSecret) {
      throw new Error('PINTEREST_CLIENT_ID and PINTEREST_CLIENT_SECRET must be set.');
    }

    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(
      `${PINTEREST_API}/oauth/token`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      }
    );

    let accountId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';

    try {
      const accs = await fetchJsonWithRetry<{
        items?: Array<{ id: string; name?: string; currency?: string }>;
      }>(`${PINTEREST_API}/ad_accounts?page_size=50`, {
        headers: { Authorization: `Bearer ${tokenRes.access_token}` },
      });
      const first = accs.items?.[0];
      if (first) {
        accountId = first.id;
        accountName = first.name || `Pinterest ${first.id}`;
        currency = first.currency || 'USD';
      }
    } catch {
      // User can select via Configure
    }

    return {
      name: accountName ? `Pinterest Ads: ${accountName}` : 'Pinterest Ads Account',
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

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && config.oauth.pinterest.clientId && config.oauth.pinterest.clientSecret) {
      accessToken = await refreshPinterestToken({
        clientId: config.oauth.pinterest.clientId,
        clientSecret: config.oauth.pinterest.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    if (!accessToken) throw new Error('No Pinterest access token available.');

    const res = await fetchJsonWithRetry<{
      items?: Array<{ id: string; name?: string; currency?: string }>;
    }>(`${PINTEREST_API}/ad_accounts?page_size=100`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return (res.items || []).map((a) => ({
      id: a.id,
      name: a.name || `Pinterest ${a.id}`,
      currency: a.currency || 'USD',
    }));
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && config.oauth.pinterest.clientId && config.oauth.pinterest.clientSecret) {
      accessToken = await refreshPinterestToken({
        clientId: config.oauth.pinterest.clientId,
        clientSecret: config.oauth.pinterest.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    const accountId = String(connection.credentials.accountId || connection.accountId || '').trim();
    if (!accessToken || !accountId) {
      throw new Error('Pinterest Ads requires an Access Token and Ad Account ID.');
    }

    const headers = { Authorization: `Bearer ${accessToken}` };

    // 1. Fetch campaign IDs and names
    const campaignsRes = await fetchJsonWithRetry<{
      items?: Array<{ id: string; name?: string; objective_type?: string }>;
    }>(`${PINTEREST_API}/ad_accounts/${encodeURIComponent(accountId)}/campaigns?page_size=250`, { headers });

    const campaignMap = new Map<string, { name: string; objective: string }>();
    for (const c of campaignsRes.items || []) {
      campaignMap.set(c.id, { name: c.name || `Campaign ${c.id}`, objective: c.objective_type || '' });
    }
    const campaignIds = Array.from(campaignMap.keys());
    if (campaignIds.length === 0) return { rows: [] };

    const columns = [
      'SPEND_IN_DOLLAR',
      'IMPRESSION_1',
      'CLICKTHROUGH_1',
      'OUTBOUND_CLICK_1',
      'ENGAGEMENT_1',
      'SAVE_1',
      'VIDEO_MRC_VIEWS_1',
      'TOTAL_CONVERSIONS',
      'TOTAL_CONVERSIONS_VALUE_IN_MICRO_DOLLAR',
      'TOTAL_CHECKOUT',
      'TOTAL_ADD_TO_CART',
      'TOTAL_LEAD',
    ].join(',');

    const rows: NormalizedMetricRow[] = [];
    // Pinterest allows up to 250 campaign_ids per analytics call; batch by 50
    for (let i = 0; i < campaignIds.length; i += 50) {
      const batch = campaignIds.slice(i, i + 50);
      const params = new URLSearchParams({
        start_date: dateFrom,
        end_date: dateTo,
        campaign_ids: batch.join(','),
        columns,
        granularity: 'DAY',
      });

      const data = await fetchJsonWithRetry<Array<Record<string, unknown>>>(
        `${PINTEREST_API}/ad_accounts/${encodeURIComponent(accountId)}/campaigns/analytics?${params.toString()}`,
        { headers }
      );

      for (const item of data || []) {
        const cmpId = String(item.CAMPAIGN_ID || '');
        const date = String(item.DATE || dateTo);
        const meta = campaignMap.get(cmpId);
        const spend = Number(Number(item.SPEND_IN_DOLLAR || 0).toFixed(2));
        const impressions = Math.round(Number(item.IMPRESSION_1 || 0));
        const clicks = Math.round(Number(item.CLICKTHROUGH_1 || 0));
        const outboundClicks = Math.round(Number(item.OUTBOUND_CLICK_1 || 0));
        const engagements = Math.round(Number(item.ENGAGEMENT_1 || 0));
        const saves = Math.round(Number(item.SAVE_1 || 0));
        const videoViews = Math.round(Number(item.VIDEO_MRC_VIEWS_1 || 0));
        const conversions = Number(item.TOTAL_CONVERSIONS || item.TOTAL_CHECKOUT || 0);
        const revenue = Number((Number(item.TOTAL_CONVERSIONS_VALUE_IN_MICRO_DOLLAR || 0) / 1_000_000).toFixed(2));
        const addToCart = Math.round(Number(item.TOTAL_ADD_TO_CART || 0));
        const leads = Math.round(Number(item.TOTAL_LEAD || 0));

        if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0) continue;

        rows.push({
          source: 'pinterest_ads',
          connectionId: connection.id,
          accountId,
          accountName: connection.accountName || `Pinterest ${accountId}`,
          date,
          campaignId: cmpId,
          campaign: meta?.name || `Campaign ${cmpId}`,
          objective: meta?.objective || '',
          adgroupId: '',
          adgroupName: '',
          adId: '',
          adName: '',
          channel: 'Paid Social',
          currency: connection.currency || 'USD',
          impressions,
          clicks,
          outboundClicks,
          linkClicks: outboundClicks || clicks,
          engagements,
          saves,
          videoViews,
          spend,
          conversions,
          revenue,
          addToCart,
          leads,
          sessions: 0,
          users: 0,
          pageviews: 0,
          raw: item,
        });
      }
    }

    return { rows };
  },
};
