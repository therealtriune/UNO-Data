import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const ADROLL_AUTH_URL = 'https://services.adroll.com/auth/authorize';
const ADROLL_TOKEN_URL = 'https://services.adroll.com/auth/token';
const ADROLL_GRAPHQL_URL = 'https://services.adroll.com/reporting/api/v1/query';
const ADROLL_REST_API = 'https://services.adroll.com/api/v1';

interface AdRollAuthContext {
  authHeader: string;
  apiKeyQuery?: string;
  updatedCredentials?: Record<string, unknown>;
}

async function refreshAdRollToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number }> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });
  const res = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
    ADROLL_TOKEN_URL,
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

async function adrollGraphql<T>(
  auth: AdRollAuthContext,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const url = auth.apiKeyQuery
    ? `${ADROLL_GRAPHQL_URL}?apikey=${encodeURIComponent(auth.apiKeyQuery)}`
    : ADROLL_GRAPHQL_URL;

  const res = await fetchJsonWithRetry<{
    data?: T;
    has_errors?: boolean;
    errors?: Array<{ message?: string; msg?: string }>;
  }>(url, {
    method: 'POST',
    headers: {
      Authorization: auth.authHeader,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, ...(variables ? { variables } : {}) }),
  });

  if (!res.data && res.errors && res.errors.length > 0) {
    const first = res.errors[0];
    throw new Error(`AdRoll GraphQL error: ${first.msg || first.message || 'Unknown error'}`);
  }
  return (res.data || {}) as T;
}

async function resolveAdRollAuth(
  credentials: Record<string, unknown>,
  oauthCfg: { clientId?: string; clientSecret?: string },
  forceRefresh = false
): Promise<AdRollAuthContext> {
  const accessToken = String(credentials.accessToken || '').trim();
  const refreshToken = String(credentials.refreshToken || '').trim();
  const personalToken = String(credentials.personalAccessToken || '').trim();
  const apiKey = String(credentials.apiKey || '').trim();
  const tokenExpiresAt = Number(credentials.tokenExpiresAt || 0);

  // Manual Personal Access Token + Consumer Key flow
  if (personalToken) {
    return {
      authHeader: `Token ${personalToken}`,
      apiKeyQuery: apiKey || undefined,
    };
  }

  // NextRoll refresh tokens are SINGLE-USE and access tokens last 24h.
  // Always reuse the stored access token while valid so we never burn the refresh token unnecessarily.
  const isExpired = tokenExpiresAt > 0 && Date.now() >= tokenExpiresAt;
  if (accessToken && !forceRefresh && !isExpired) {
    return { authHeader: `Bearer ${accessToken}`, apiKeyQuery: apiKey || undefined };
  }

  if (refreshToken && oauthCfg.clientId && oauthCfg.clientSecret) {
    const refreshed = await refreshAdRollToken({
      clientId: oauthCfg.clientId,
      clientSecret: oauthCfg.clientSecret,
      refreshToken,
    });
    if (refreshed.accessToken) {
      const nextExpiresAt = Date.now() + Math.max(300, Number(refreshed.expiresIn || 86400) - 300) * 1000;
      const nextCreds: Record<string, unknown> = {
        ...credentials,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken || refreshToken,
        tokenExpiresAt: nextExpiresAt,
      };
      return {
        authHeader: `Bearer ${refreshed.accessToken}`,
        apiKeyQuery: apiKey || undefined,
        updatedCredentials: nextCreds,
      };
    }
  }

  if (accessToken) {
    return { authHeader: `Bearer ${accessToken}`, apiKeyQuery: apiKey || undefined };
  }

  throw new Error('AdRoll requires OAuth authorization or a Personal Access Token + Consumer Key.');
}

async function listAdRollAdvertisables(
  auth: AdRollAuthContext
): Promise<Array<{ id: string; name: string; currency: string }>> {
  // 1. Primary: NextRoll GraphQL Reporting API
  try {
    const data = await adrollGraphql<{
      organization?: {
        current?: {
          advertisables?: Array<{ eid?: string; name?: string }>;
        };
      };
    }>(
      auth,
      'query AdvertisablesForUser { organization { current { advertisables { eid name } } } }'
    );

    const items = data.organization?.current?.advertisables || [];
    if (items.length > 0) {
      return items
        .filter((a): a is { eid: string; name?: string } => Boolean(a?.eid))
        .map((a) => ({
          id: a.eid,
          name: a.name || `AdRoll ${a.eid}`,
          currency: 'USD',
        }));
    }
  } catch (gqlErr) {
    // 2. Fallback: Organization REST API (works even while Reporting API is still activating)
    try {
      const restUrl = auth.apiKeyQuery
        ? `${ADROLL_REST_API}/organization/get_advertisables?apikey=${encodeURIComponent(auth.apiKeyQuery)}`
        : `${ADROLL_REST_API}/organization/get_advertisables`;
      const restRes = await fetchJsonWithRetry<{
        results?: Array<{ eid?: string; name?: string }>;
      }>(restUrl, {
        headers: { Authorization: auth.authHeader, Accept: 'application/json' },
      });
      const restItems = restRes.results || [];
      if (restItems.length > 0) {
        return restItems
          .filter((a): a is { eid: string; name?: string } => Boolean(a?.eid))
          .map((a) => ({
            id: a.eid,
            name: a.name || `AdRoll ${a.eid}`,
            currency: 'USD',
          }));
      }
    } catch {
      // Throw the primary GraphQL error so the user sees the clear auth/API message
      throw gqlErr;
    }
  }

  return [];
}

export const adrollConnector: ConnectorAdapter = {
  id: 'adroll',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.adroll.clientId;
    if (!clientId) throw new Error('ADROLL_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'all',
      state,
    });
    return `${ADROLL_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.adroll;
    if (!clientId || !clientSecret) {
      throw new Error('ADROLL_CLIENT_ID and ADROLL_CLIENT_SECRET must be set.');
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
      refresh_token?: string;
      expires_in?: number;
    }>(ADROLL_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const tokenExpiresAt = Date.now() + Math.max(300, Number(tokenRes.expires_in || 86400) - 300) * 1000;
    let accountId: string | null = null;
    let accountName: string | null = null;

    try {
      const advertisables = await listAdRollAdvertisables({
        authHeader: `Bearer ${tokenRes.access_token}`,
      });
      const first = advertisables[0];
      if (first) {
        accountId = first.id;
        accountName = first.name;
      }
    } catch {
      // User can pick advertisable via Select Account / Configure
    }

    return {
      name: accountName ? `AdRoll: ${accountName}` : 'AdRoll Account',
      accountId,
      accountName,
      currency: 'USD',
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        tokenExpiresAt,
        advertisableEid: accountId || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const auth = await resolveAdRollAuth(connection.credentials, config.oauth.adroll, false);
    return listAdRollAdvertisables(auth);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    let auth = await resolveAdRollAuth(connection.credentials, config.oauth.adroll, false);
    let advertisableEid = String(
      connection.credentials.advertisableEid || connection.credentials.accountId || connection.accountId || ''
    ).trim();

    if (!advertisableEid) {
      try {
        const list = await listAdRollAdvertisables(auth);
        advertisableEid = list[0]?.id || '';
      } catch (err) {
        if (String(err).includes('401') && connection.credentials.refreshToken) {
          auth = await resolveAdRollAuth(connection.credentials, config.oauth.adroll, true);
          const list = await listAdRollAdvertisables(auth);
          advertisableEid = list[0]?.id || '';
        } else {
          throw err;
        }
      }
    }
    if (!advertisableEid) {
      throw new Error('AdRoll requires an Advertisable EID. Click Select Account / Configure to choose one.');
    }

    // 1. Fetch campaigns for the advertisable
    const fetchCampaigns = (a: AdRollAuthContext) =>
      adrollGraphql<{
        advertisable?: {
          byEID?: {
            eid?: string;
            name?: string;
            campaigns?: Array<{ eid?: string; name?: string; type?: string; channel?: string; status?: string }>;
          };
        };
      }>(
        a,
        `query CampaignsForAdvertisable($eid: String!) {
          flags(enableProxyCampaigns: true)
          advertisable {
            byEID(advertisable: $eid) {
              eid
              name
              campaigns { eid name type channel status }
            }
          }
        }`,
        { eid: advertisableEid }
      );

    let cmpData;
    try {
      cmpData = await fetchCampaigns(auth);
    } catch (err) {
      if (String(err).includes('401') && connection.credentials.refreshToken && !auth.updatedCredentials) {
        auth = await resolveAdRollAuth(connection.credentials, config.oauth.adroll, true);
        cmpData = await fetchCampaigns(auth);
      } else {
        throw err;
      }
    }

    const advName = cmpData.advertisable?.byEID?.name || connection.accountName || `AdRoll ${advertisableEid}`;
    const campaigns = (cmpData.advertisable?.byEID?.campaigns || []).filter(
      (c): c is { eid: string; name?: string; type?: string; channel?: string; status?: string } => Boolean(c?.eid)
    );
    if (campaigns.length === 0) return { rows: [], updatedCredentials: auth.updatedCredentials };

    const campaignMeta = new Map(campaigns.map((c) => [c.eid, c]));
    const rows: NormalizedMetricRow[] = [];

    // 2. Batch-query daily metrics (20 campaigns per GraphQL call per NextRoll best practices)
    const fetchBatch = async (eids: string[], includeRevenue: boolean) =>
      adrollGraphql<{
        campaign?: {
          byEIDs?: Array<{
            eid?: string;
            name?: string;
            metrics?: {
              byDate?: Array<Record<string, unknown>>;
            };
          }>;
        };
      }>(
        auth,
        `query CampaignDailyMetrics($eids: [String!]!, $start: String!, $end: String!) {
          flags(enableProxyCampaigns: true)
          campaign {
            byEIDs(eids: $eids) {
              eid
              name
              metrics(start: $start, end: $end) {
                byDate {
                  date
                  cost
                  impressions
                  clicks
                  conversions
                  clickThroughs
                  viewThroughs
                  ${includeRevenue ? 'attributedRevenue' : ''}
                }
              }
            }
          }
        }`,
        { eids, start: dateFrom, end: dateTo }
      );

    for (let i = 0; i < campaigns.length; i += 20) {
      const batchEids = campaigns.slice(i, i + 20).map((c) => c.eid);
      let metricsData;
      try {
        metricsData = await fetchBatch(batchEids, true);
      } catch {
        metricsData = await fetchBatch(batchEids, false);
      }

      for (const cmp of metricsData.campaign?.byEIDs || []) {
        const cmpId = String(cmp.eid || '');
        if (!cmpId) continue;
        const meta = campaignMeta.get(cmpId);
        const cmpName = cmp.name || meta?.name || `Campaign ${cmpId}`;

        for (const day of cmp.metrics?.byDate || []) {
          const date = String(day.date || '').slice(0, 10);
          if (!date) continue;
          const spend = Number(Number(day.cost || 0).toFixed(2));
          const impressions = Math.round(Number(day.impressions || 0));
          const clicks = Math.round(Number(day.clicks || 0));
          const conversions = Number(day.conversions || 0);
          const postClickConversions = Number(day.clickThroughs || 0);
          const postViewConversions = Number(day.viewThroughs || 0);
          const revenue = Number(Number(day.attributedRevenue || 0).toFixed(2));

          if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) continue;

          rows.push({
            source: 'adroll',
            connectionId: connection.id,
            accountId: advertisableEid,
            accountName: advName,
            date,
            campaignId: cmpId,
            campaign: cmpName,
            objective: meta?.type || '',
            adgroupId: '',
            adgroupName: '',
            adId: '',
            adName: '',
            channel: meta?.channel || 'Programmatic Display',
            currency: connection.currency || 'USD',
            impressions,
            clicks,
            linkClicks: clicks,
            spend,
            conversions,
            postClickConversions,
            postViewConversions,
            revenue,
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads: 0,
            raw: day,
          });
        }
      }
    }

    return { rows, updatedCredentials: auth.updatedCredentials };
  },
};
