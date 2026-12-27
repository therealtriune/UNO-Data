import type { NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoMetrics,
  runLockedTokenRefresh,
} from './base.js';

export const hubspotConnector: ConnectorAdapter = {
  id: 'hubspot',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.hubspot.clientId;
    if (!clientId) throw new Error('HUBSPOT_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'crm.objects.deals.read crm.objects.contacts.read',
      state,
    });
    return `https://app.hubspot.com/oauth/authorize?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.hubspot;
    if (!clientId || !clientSecret) {
      throw new Error('HUBSPOT_CLIENT_ID and HUBSPOT_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      'https://api.hubapi.com/oauth/v1/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }
    );

    let portalId: string | null = null;
    try {
      const info = await fetchJsonWithRetry<{ hub_id?: number; hub_domain?: string }>(
        `https://api.hubapi.com/oauth/v1/access-tokens/${tokenRes.access_token}`
      );
      if (info.hub_id) portalId = String(info.hub_id);
    } catch {
      // Optional
    }

    return {
      name: portalId ? `HubSpot — Portal ${portalId}` : 'HubSpot CRM',
      accountId: portalId,
      accountName: portalId ? `Portal ${portalId}` : 'HubSpot CRM',
      currency: 'USD',
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
      },
    };
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const { accessToken } = await runLockedTokenRefresh(
      connection.credentials,
      { onCredentialsUpdated, withTokenRefreshLock },
      async (latestCreds) => {
        const current = String(latestCreds.accessToken || '');
        const refreshToken = String(latestCreds.refreshToken || '');
        const expiresAt = Number(latestCreds.expiresAt || 0);
        if (current && expiresAt > Date.now() + 5 * 60 * 1000) {
          return { accessToken: current };
        }
        if (refreshToken && config.oauth.hubspot.clientId && config.oauth.hubspot.clientSecret) {
          const body = new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: config.oauth.hubspot.clientId,
            client_secret: config.oauth.hubspot.clientSecret,
            refresh_token: refreshToken,
          });
          const refreshed = await fetchJsonWithRetry<{
            access_token: string;
            refresh_token?: string;
            expires_in?: number;
          }>('https://api.hubapi.com/oauth/v1/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
          });
          return {
            accessToken: refreshed.access_token,
            updatedCredentials: {
              ...latestCreds,
              accessToken: refreshed.access_token,
              refreshToken: refreshed.refresh_token || refreshToken,
              expiresAt: refreshed.expires_in ? Date.now() + refreshed.expires_in * 1000 : Date.now() + 25 * 60 * 1000,
            },
          };
        }
        return { accessToken: current };
      }
    );

    if (!accessToken) {
      throw new Error('HubSpot requires an OAuth or Private App Access Token.');
    }

    const fromMs = new Date(`${dateFrom}T00:00:00Z`).getTime();
    const toMs = new Date(`${dateTo}T23:59:59Z`).getTime();
    const buckets = new Map<string, NormalizedMetricRow>();
    let after: string | undefined;

    do {
      const res = await fetchJsonWithRetry<{
        results?: Array<{ properties: Record<string, string | null> }>;
        paging?: { next?: { after?: string } };
      }>('https://api.hubapi.com/crm/v3/objects/deals/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          filterGroups: [
            {
              filters: [
                { propertyName: 'closedate', operator: 'GTE', value: String(fromMs) },
                { propertyName: 'closedate', operator: 'LTE', value: String(toMs) },
              ],
            },
          ],
          properties: ['amount', 'closedate', 'dealstage', 'pipeline', 'hs_analytics_source', 'deal_currency_code'],
          limit: 100,
          after,
        }),
      });

      for (const deal of res.results || []) {
        const p = deal.properties || {};
        const date = String(p.closedate || dateFrom).slice(0, 10);
        const source = p.hs_analytics_source || p.pipeline || 'Direct CRM';
        const isWon = String(p.dealstage || '').toLowerCase().includes('closedwon');
        const amount = isWon ? Number(p.amount || 0) : 0;
        const key = `${date}|${source}`;
        const existing = buckets.get(key);

        if (existing) {
          existing.leads += 1;
          if (isWon) {
            existing.conversions += 1;
            existing.revenue = Number((existing.revenue + amount).toFixed(2));
          }
        } else {
          buckets.set(key, {
            source: 'hubspot',
            connectionId: connection.id,
            accountId: connection.accountId || 'hubspot_crm',
            accountName: connection.accountName || 'HubSpot CRM',
            date,
            campaignId: source.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
            campaign: source,
            adgroupId: String(p.pipeline || 'default'),
            adgroupName: String(p.pipeline || 'Default Pipeline'),
            adId: '',
            adName: '',
            channel: 'CRM',
            currency: p.deal_currency_code || connection.currency || 'USD',
            impressions: 0,
            clicks: 0,
            spend: 0,
            conversions: isWon ? 1 : 0,
            revenue: Number(amount.toFixed(2)),
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads: 1,
          });
        }
      }

      after = res.paging?.next?.after;
    } while (after);

    return { rows: Array.from(buckets.values()) };
  },
};
