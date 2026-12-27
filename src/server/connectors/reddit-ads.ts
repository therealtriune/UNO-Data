import type { NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

const REDDIT_AUTH_URL = 'https://www.reddit.com/api/v1/authorize';
const REDDIT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const REDDIT_ADS_API = 'https://ads-api.reddit.com/api/v3';
const REDDIT_UA = 'UNOData/1.0 (+https://data.unomarketing.net)';

async function refreshRedditToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number }> {
  const basic = Buffer.from(`${params.clientId}:${params.clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });
  const res = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
    REDDIT_TOKEN_URL,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'User-Agent': REDDIT_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    }
  );
  return {
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    expiresIn: res.expires_in,
  };
}

async function resolveRedditAccessToken(
  credentials: Record<string, unknown>,
  clientId: string | undefined,
  clientSecret: string | undefined,
  hooks: TokenRefreshHooks
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  return runLockedTokenRefresh(credentials, hooks, async (latestCreds) => {
    const current = String(latestCreds.accessToken || '');
    const refreshToken = String(latestCreds.refreshToken || '');
    const expiresAt = Number(latestCreds.expiresAt || 0);
    if (current && expiresAt > Date.now() + 5 * 60 * 1000) {
      return { accessToken: current };
    }
    if (refreshToken && clientId && clientSecret) {
      const refreshed = await refreshRedditToken({ clientId, clientSecret, refreshToken });
      return {
        accessToken: refreshed.accessToken,
        updatedCredentials: {
          ...latestCreds,
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken || refreshToken,
          expiresAt: refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : Date.now() + 50 * 60 * 1000,
        },
      };
    }
    return { accessToken: current };
  });
}

async function listRedditAdAccounts(
  accessToken: string
): Promise<Array<{ id: string; name: string; currency: string }>> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': REDDIT_UA,
    Accept: 'application/json',
  };
  const seen = new Map<string, { id: string; name: string; currency: string }>();

  // Reddit Ads API v3 discovers accounts via /me/businesses -> /businesses/{id}/ad_accounts
  try {
    const bizRes = await fetchJsonWithRetry<{
      data?: Array<{ id: string; name?: string }>;
    }>(`${REDDIT_ADS_API}/me/businesses`, { headers });

    for (const biz of bizRes.data || []) {
      if (!biz?.id) continue;
      try {
        const acctRes = await fetchJsonWithRetry<{
          data?: Array<{ id: string; name?: string; currency?: string }>;
        }>(`${REDDIT_ADS_API}/businesses/${encodeURIComponent(biz.id)}/ad_accounts`, { headers });
        for (const a of acctRes.data || []) {
          if (!a?.id || seen.has(a.id)) continue;
          const label = a.name || `Reddit ${a.id}`;
          seen.set(a.id, {
            id: a.id,
            name: biz.name && !label.toLowerCase().includes(biz.name.toLowerCase()) ? `${biz.name} - ${label}` : label,
            currency: a.currency || 'USD',
          });
        }
      } catch {
        // Continue checking remaining businesses
      }
    }
  } catch {
    // Fall through to legacy /me/ad_accounts fallback
  }

  if (seen.size === 0) {
    try {
      const legacyRes = await fetchJsonWithRetry<{
        data?: Array<{ id: string; name?: string; currency?: string }>;
      }>(`${REDDIT_ADS_API}/me/ad_accounts`, { headers });
      for (const a of legacyRes.data || []) {
        if (!a?.id || seen.has(a.id)) continue;
        seen.set(a.id, {
          id: a.id,
          name: a.name || `Reddit ${a.id}`,
          currency: a.currency || 'USD',
        });
      }
    } catch {
      // Return empty list if no accounts accessible yet
    }
  }

  return Array.from(seen.values());
}

export const redditAdsConnector: ConnectorAdapter = {
  id: 'reddit_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.reddit.clientId;
    if (!clientId) throw new Error('REDDIT_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      duration: 'permanent',
      // Reddit Ads API v3 only accepts Ads scopes (adsread, adsconversions, adsedit, adsdatadeletion)
      scope: 'adsread,adsconversions',
      state,
    });
    return `${REDDIT_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.reddit;
    if (!clientId || !clientSecret) {
      throw new Error('REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET must be set.');
    }

    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      REDDIT_TOKEN_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'User-Agent': REDDIT_UA,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      }
    );

    let accountId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';

    try {
      const accounts = await listRedditAdAccounts(tokenRes.access_token);
      const first = accounts[0];
      if (first) {
        accountId = first.id;
        accountName = first.name;
        currency = first.currency || 'USD';
      }
    } catch {
      // Pick via Configure
    }

    return {
      name: accountName ? `Reddit Ads: ${accountName}` : 'Reddit Ads Account',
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

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    const { accessToken } = await resolveRedditAccessToken(
      connection.credentials,
      config.oauth.reddit.clientId,
      config.oauth.reddit.clientSecret,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    if (!accessToken) throw new Error('No Reddit access token available.');

    return listRedditAdAccounts(accessToken);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const { accessToken } = await resolveRedditAccessToken(
      connection.credentials,
      config.oauth.reddit.clientId,
      config.oauth.reddit.clientSecret,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    const accountId = String(connection.credentials.accountId || connection.accountId || '').trim();
    if (!accessToken || !accountId) {
      throw new Error('Reddit Ads requires an Access Token and Ad Account ID.');
    }

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': REDDIT_UA,
      'Content-Type': 'application/json',
    };

    // Fetch campaign catalog for names
    const campaignMap = new Map<string, string>();
    try {
      const cmpRes = await fetchJsonWithRetry<{ data?: Array<{ id: string; name?: string }> }>(
        `${REDDIT_ADS_API}/ad_accounts/${encodeURIComponent(accountId)}/campaigns`,
        { headers }
      );
      for (const c of cmpRes.data || []) {
        campaignMap.set(c.id, c.name || `Campaign ${c.id}`);
      }
    } catch {
      // Optional name enrichment
    }

    const runReport = async (fields: string[]) =>
      fetchJsonWithRetry<{
        data?: { metrics?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
      }>(`${REDDIT_ADS_API}/ad_accounts/${encodeURIComponent(accountId)}/reports`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          data: {
            starts_at: `${dateFrom}T00:00:00Z`,
            ends_at: `${dateTo}T23:59:59Z`,
            breakdowns: ['DATE', 'CAMPAIGN_ID'],
            fields,
          },
        }),
      });

    let reportRes: { data?: { metrics?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> };
    try {
      reportRes = await runReport([
        'IMPRESSIONS',
        'CLICKS',
        'SPEND',
        'VIDEO_STARTED',
        'VIDEO_WATCHED_100_PERCENT',
        'CONVERSION_PURCHASE_CLICKS',
        'CONVERSION_PURCHASE_TOTAL_VALUE',
        'CONVERSION_LEAD_CLICKS',
        'CONVERSION_ADD_TO_CART_CLICKS',
      ]);
    } catch {
      // Graceful fallback to core delivery metrics if an account rejects any conversion/video field
      reportRes = await runReport(['IMPRESSIONS', 'CLICKS', 'SPEND']);
    }

    const items = Array.isArray(reportRes.data) ? reportRes.data : reportRes.data?.metrics || [];
    const rows: NormalizedMetricRow[] = [];

    for (const m of items) {
      const date = String(m.date || dateTo).slice(0, 10);
      const cmpId = String(m.campaign_id || '');
      const rawSpend = Number(m.spend || 0);
      // Reddit v3 reports spend in micro-currency (1e6)
      const spend = Number((rawSpend / 1_000_000).toFixed(2));
      const impressions = Math.round(Number(m.impressions || 0));
      const clicks = Math.round(Number(m.clicks || 0));
      const conversions = Number(m.conversion_purchase_clicks || 0);
      const revenue = Number((Number(m.conversion_purchase_total_value || 0) / 100).toFixed(2));
      const leads = Math.round(Number(m.conversion_lead_clicks || 0));
      const addToCart = Math.round(Number(m.conversion_add_to_cart_clicks || 0));

      if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0) continue;

      rows.push({
        source: 'reddit_ads',
        connectionId: connection.id,
        accountId,
        accountName: connection.accountName || `Reddit ${accountId}`,
        date,
        campaignId: cmpId,
        campaign: campaignMap.get(cmpId) || `Campaign ${cmpId}`,
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Paid Social',
        currency: connection.currency || 'USD',
        impressions,
        clicks,
        linkClicks: clicks,
        spend,
        videoViews: Math.round(Number(m.video_started || 0)),
        videoP100: Math.round(Number(m.video_watched_100_percent || 0)),
        conversions,
        revenue,
        leads,
        addToCart,
        sessions: 0,
        users: 0,
        pageviews: 0,
        raw: m,
      });
    }

    return { rows };
  },
};
