import type { NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

const SNAP_AUTH_URL = 'https://accounts.snapchat.com/login/oauth2/authorize';
const SNAP_TOKEN_URL = 'https://accounts.snapchat.com/login/oauth2/access_token';
const SNAP_API = 'https://adsapi.snapchat.com/v1';

async function refreshSnapToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number }> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
  });
  const res = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
    SNAP_TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }
  );
  return {
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    expiresIn: res.expires_in,
  };
}

async function resolveSnapAccessToken(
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
      const refreshed = await refreshSnapToken({ clientId, clientSecret, refreshToken });
      return {
        accessToken: refreshed.accessToken,
        updatedCredentials: {
          ...latestCreds,
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken || refreshToken,
          expiresAt: refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : Date.now() + 25 * 60 * 1000,
        },
      };
    }
    return { accessToken: current };
  });
}

async function listSnapAdAccounts(accessToken: string): Promise<Array<{ id: string; name: string; currency: string }>> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const orgsRes = await fetchJsonWithRetry<{
    organizations?: Array<{ organization?: { id: string; name?: string } }>;
  }>(`${SNAP_API}/me/organizations`, { headers });

  const out: Array<{ id: string; name: string; currency: string }> = [];
  for (const wrapper of (orgsRes.organizations || []).slice(0, 10)) {
    const orgId = wrapper.organization?.id;
    if (!orgId) continue;
    try {
      const accsRes = await fetchJsonWithRetry<{
        adaccounts?: Array<{ adaccount?: { id: string; name?: string; currency?: string } }>;
      }>(`${SNAP_API}/organizations/${encodeURIComponent(orgId)}/adaccounts`, { headers });
      for (const aWrap of accsRes.adaccounts || []) {
        const a = aWrap.adaccount;
        if (!a?.id) continue;
        out.push({ id: a.id, name: a.name || `Snapchat ${a.id}`, currency: a.currency || 'USD' });
      }
    } catch {
      // Skip inaccessible org
    }
  }
  return out;
}

export const snapchatAdsConnector: ConnectorAdapter = {
  id: 'snapchat_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.snapchat.clientId;
    if (!clientId) throw new Error('SNAPCHAT_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'snapchat-marketing-api',
      state,
    });
    return `${SNAP_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.snapchat;
    if (!clientId || !clientSecret) {
      throw new Error('SNAPCHAT_CLIENT_ID and SNAPCHAT_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      SNAP_TOKEN_URL,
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
      const accs = await listSnapAdAccounts(tokenRes.access_token);
      if (accs[0]) {
        accountId = accs[0].id;
        accountName = accs[0].name;
        currency = accs[0].currency;
      }
    } catch {
      // User can pick via Configure
    }

    return {
      name: accountName ? `Snapchat Ads: ${accountName}` : 'Snapchat Ads Account',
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
    const { accessToken } = await resolveSnapAccessToken(
      connection.credentials,
      config.oauth.snapchat.clientId,
      config.oauth.snapchat.clientSecret,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    if (!accessToken) throw new Error('No Snapchat access token available.');
    return listSnapAdAccounts(accessToken);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const { accessToken } = await resolveSnapAccessToken(
      connection.credentials,
      config.oauth.snapchat.clientId,
      config.oauth.snapchat.clientSecret,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    const accountId = String(connection.credentials.accountId || connection.accountId || '').trim();
    if (!accessToken || !accountId) {
      throw new Error('Snapchat Ads requires an Access Token and Ad Account ID.');
    }

    const headers = { Authorization: `Bearer ${accessToken}` };
    const cmpRes = await fetchJsonWithRetry<{
      campaigns?: Array<{ campaign?: { id: string; name?: string; objective?: string } }>;
    }>(`${SNAP_API}/adaccounts/${encodeURIComponent(accountId)}/campaigns`, { headers });

    const campaigns = (cmpRes.campaigns || []).map((w) => w.campaign).filter((c): c is { id: string; name?: string; objective?: string } => Boolean(c?.id));
    if (campaigns.length === 0) return { rows: [] };

    // Snapchat requires end_time to be start of the NEXT day in ISO-8601
    const endNext = new Date(`${dateTo}T00:00:00Z`);
    endNext.setUTCDate(endNext.getUTCDate() + 1);
    const startIso = `${dateFrom}T00:00:00.000Z`;
    const endIso = endNext.toISOString();

    const rows: NormalizedMetricRow[] = [];
    for (const cmp of campaigns.slice(0, 60)) {
      try {
        const params = new URLSearchParams({
          granularity: 'DAY',
          start_time: startIso,
          end_time: endIso,
          fields:
            'impressions,swipes,spend,video_views,quartile_1,quartile_2,quartile_3,view_completion,conversion_purchases,conversion_purchases_value,conversion_add_cart,conversion_start_checkout,conversion_sign_ups,shares,saves',
        });

        const statRes = await fetchJsonWithRetry<{
          timeseries_stats?: Array<{
            timeseries_stat?: {
              timeseries?: Array<{ start_time?: string; stats?: Record<string, number> }>;
            };
          }>;
        }>(`${SNAP_API}/campaigns/${encodeURIComponent(cmp.id)}/stats?${params.toString()}`, { headers });

        const series = statRes.timeseries_stats?.[0]?.timeseries_stat?.timeseries || [];
        for (const pt of series) {
          const date = pt.start_time ? pt.start_time.slice(0, 10) : dateTo;
          const s = pt.stats || {};
          const spend = Number((Number(s.spend || 0) / 1_000_000).toFixed(2));
          const impressions = Math.round(Number(s.impressions || 0));
          const clicks = Math.round(Number(s.swipes || 0));
          const conversions = Number(s.conversion_purchases || 0);
          const revenue = Number((Number(s.conversion_purchases_value || 0) / 1_000_000).toFixed(2));
          if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0) continue;

          rows.push({
            source: 'snapchat_ads',
            connectionId: connection.id,
            accountId,
            accountName: connection.accountName || `Snapchat ${accountId}`,
            date,
            campaignId: cmp.id,
            campaign: cmp.name || `Campaign ${cmp.id}`,
            objective: cmp.objective || '',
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
            videoViews: Math.round(Number(s.video_views || 0)),
            videoP25: Math.round(Number(s.quartile_1 || 0)),
            videoP50: Math.round(Number(s.quartile_2 || 0)),
            videoP75: Math.round(Number(s.quartile_3 || 0)),
            videoP100: Math.round(Number(s.view_completion || 0)),
            shares: Math.round(Number(s.shares || 0)),
            saves: Math.round(Number(s.saves || 0)),
            conversions,
            revenue,
            addToCart: Math.round(Number(s.conversion_add_cart || 0)),
            initiateCheckout: Math.round(Number(s.conversion_start_checkout || 0)),
            completeRegistration: Math.round(Number(s.conversion_sign_ups || 0)),
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads: Math.round(Number(s.conversion_sign_ups || 0)),
            raw: s,
          });
        }
      } catch (err) {
        console.warn(`[snapchat_ads] Campaign ${cmp.id} stats skipped:`, err instanceof Error ? err.message : String(err));
      }
    }

    return { rows };
  },
};
