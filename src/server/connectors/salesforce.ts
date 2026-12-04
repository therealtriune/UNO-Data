import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

export const salesforceConnector: ConnectorAdapter = {
  id: 'salesforce',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.salesforce.clientId;
    if (!clientId) throw new Error('SALESFORCE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'api refresh_token',
      state,
    });
    return `${config.oauth.salesforce.loginUrl}/services/oauth2/authorize?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret, loginUrl } = config.oauth.salesforce;
    if (!clientId || !clientSecret) {
      throw new Error('SALESFORCE_CLIENT_ID and SALESFORCE_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    });

    const tokenRes = await fetchJsonWithRetry<{
      access_token: string;
      refresh_token?: string;
      instance_url: string;
      id?: string;
    }>(`${loginUrl}/services/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const hostname = new URL(tokenRes.instance_url).hostname;
    return {
      name: `Salesforce — ${hostname}`,
      accountId: hostname,
      accountName: hostname,
      currency: 'USD',
      credentials: {
        instanceUrl: tokenRes.instance_url,
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
      },
    };
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const instanceUrl = String(connection.credentials.instanceUrl || '').replace(/\/+$/, '');
    let accessToken = String(connection.credentials.accessToken || '');
    const refreshToken = String(connection.credentials.refreshToken || '');

    if (refreshToken && config.oauth.salesforce.clientId && config.oauth.salesforce.clientSecret) {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: config.oauth.salesforce.clientId,
        client_secret: config.oauth.salesforce.clientSecret,
        refresh_token: refreshToken,
      });
      const refreshed = await fetchJsonWithRetry<{ access_token: string }>(
        `${config.oauth.salesforce.loginUrl}/services/oauth2/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }
      );
      accessToken = refreshed.access_token;
    }

    if (!instanceUrl || !accessToken) {
      throw new Error('Salesforce requires instanceUrl and accessToken (or OAuth refreshToken).');
    }

    const soql =
      `SELECT CloseDate, LeadSource, Campaign.Name, IsWon, Amount FROM Opportunity ` +
      `WHERE CloseDate >= ${dateFrom} AND CloseDate <= ${dateTo}`;

    const buckets = new Map<string, NormalizedMetricRow>();
    let nextPath: string | null = `/services/data/v61.0/query/?q=${encodeURIComponent(soql)}`;

    while (nextPath) {
      const res: {
        records?: Array<{
          CloseDate: string;
          LeadSource?: string | null;
          Campaign?: { Name?: string | null } | null;
          IsWon?: boolean;
          Amount?: number | null;
        }>;
        nextRecordsUrl?: string;
      } = await fetchJsonWithRetry(`${instanceUrl}${nextPath}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      for (const opp of res.records || []) {
        const date = String(opp.CloseDate || dateFrom).slice(0, 10);
        const campaign = opp.Campaign?.Name || opp.LeadSource || 'Salesforce Direct';
        const key = `${date}|${campaign}`;
        const existing = buckets.get(key);
        const isWon = Boolean(opp.IsWon);
        const amount = isWon ? Number(opp.Amount || 0) : 0;

        if (existing) {
          existing.leads += 1;
          if (isWon) {
            existing.conversions += 1;
            existing.revenue = Number((existing.revenue + amount).toFixed(2));
          }
        } else {
          buckets.set(key, {
            source: 'salesforce',
            connectionId: connection.id,
            accountId: connection.accountId || new URL(instanceUrl).hostname,
            accountName: connection.accountName || new URL(instanceUrl).hostname,
            date,
            campaignId: campaign.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
            campaign,
            adgroupId: opp.LeadSource || 'direct',
            adgroupName: opp.LeadSource || 'Direct',
            adId: '',
            adName: '',
            channel: 'CRM',
            currency: connection.currency || 'USD',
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

      nextPath = res.nextRecordsUrl || null;
    }

    return { rows: Array.from(buckets.values()) };
  },
};
