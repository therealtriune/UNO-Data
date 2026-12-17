import type { NormalizedBreakdownRow, NormalizedMetricRow, NormalizedPeriodRollup } from '../../shared/types.js';
import { getGoogleServiceAccountAccessToken, refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
} from './base.js';

export const ga4Connector: ConnectorAdapter = {
  id: 'ga4',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/analytics.readonly',
      access_type: 'offline',
      prompt: 'select_account consent',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.google;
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

    let propertyId: string | null = null;
    let propertyName: string | null = null;
    try {
      const summaries = await fetchJsonWithRetry<{
        accountSummaries?: Array<{
          displayName?: string;
          propertySummaries?: Array<{ property: string; displayName: string }>;
        }>;
      }>('https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200', {
        headers: { Authorization: `Bearer ${tokenRes.access_token}` },
      });
      for (const acc of summaries.accountSummaries || []) {
        const firstProp = acc.propertySummaries?.[0];
        if (firstProp) {
          propertyId = firstProp.property.replace('properties/', '');
          propertyName = firstProp.displayName;
          break;
        }
      }
    } catch (err) {
      console.warn('[ga4] Property auto-discovery skipped:', err instanceof Error ? err.message : String(err));
    }

    return {
      name: propertyName ? `GA4 — ${propertyName}` : 'Google Analytics 4',
      accountId: propertyId,
      accountName: propertyName || propertyId,
      currency: 'USD',
      credentials: {
        refreshToken: tokenRes.refresh_token || '',
        accessToken: tokenRes.access_token,
        propertyId: propertyId || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.serviceAccountJson) {
      const saAuth = await getGoogleServiceAccountAccessToken(connection.credentials.serviceAccountJson, [
        'https://www.googleapis.com/auth/analytics.readonly',
      ]);
      accessToken = saAuth.accessToken;
    } else if (
      connection.credentials.refreshToken &&
      config.oauth.google.clientId &&
      config.oauth.google.clientSecret
    ) {
      accessToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    if (!accessToken) throw new Error('No Google access token available.');

    const discovered: Array<{ id: string; name: string; extra?: string }> = [];
    let pageToken: string | undefined;
    do {
      const url = `https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200${
        pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
      }`;
      const summaries = await fetchJsonWithRetry<{
        accountSummaries?: Array<{
          displayName?: string;
          propertySummaries?: Array<{ property: string; displayName: string }>;
        }>;
        nextPageToken?: string;
      }>(url, { headers: { Authorization: `Bearer ${accessToken}` } });

      for (const acc of summaries.accountSummaries || []) {
        for (const prop of acc.propertySummaries || []) {
          discovered.push({
            id: prop.property.replace(/^properties\//, ''),
            name: prop.displayName,
            extra: acc.displayName,
          });
        }
      }
      pageToken = summaries.nextPageToken;
    } while (pageToken);

    return discovered;
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
    }

    const propertyId = String(connection.credentials.propertyId || connection.accountId || '').replace(/^properties\//, '');
    if (!propertyId) {
      throw new Error('GA4 connection requires a numeric propertyId.');
    }

    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.serviceAccountJson) {
      const saAuth = await getGoogleServiceAccountAccessToken(connection.credentials.serviceAccountJson, [
        'https://www.googleapis.com/auth/analytics.readonly',
      ]);
      accessToken = saAuth.accessToken;
    } else if (
      connection.credentials.refreshToken &&
      config.oauth.google.clientId &&
      config.oauth.google.clientSecret
    ) {
      accessToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }

    if (!accessToken) {
      throw new Error('GA4 requires Service Account JSON or Google OAuth credentials.');
    }

    const report = await fetchJsonWithRetry<{
      rows?: Array<{
        dimensionValues: Array<{ value: string }>;
        metricValues: Array<{ value: string }>;
      }>;
    }>(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: dateFrom, endDate: dateTo }],
        dimensions: [
          { name: 'date' },
          { name: 'sessionSourceMedium' },
          { name: 'sessionCampaignName' },
          { name: 'sessionDefaultChannelGroup' },
        ],
        metrics: [
          { name: 'sessions' },
          { name: 'totalUsers' },
          { name: 'screenPageViews' },
          { name: 'conversions' },
          { name: 'totalRevenue' },
        ],
        limit: 100000,
      }),
    });

    const rows: NormalizedMetricRow[] = (report.rows || []).map((row) => {
      const rawDate = row.dimensionValues[0]?.value || '';
      const isoDate =
        rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate;
      const sourceMedium = row.dimensionValues[1]?.value || '(direct) / (none)';
      const campaignName = row.dimensionValues[2]?.value || '(not set)';
      const channelGroup = row.dimensionValues[3]?.value || 'Unassigned';

      return {
        source: 'ga4',
        connectionId: connection.id,
        accountId: propertyId,
        accountName: connection.accountName || `Property ${propertyId}`,
        date: isoDate,
        campaignId: `${sourceMedium}:${campaignName}`.slice(0, 120),
        campaign: campaignName === '(not set)' ? sourceMedium : `${sourceMedium} — ${campaignName}`,
        adgroupId: channelGroup,
        adgroupName: sourceMedium,
        adId: '',
        adName: '',
        channel: channelGroup,
        currency: connection.currency || 'USD',
        impressions: 0,
        clicks: 0,
        spend: 0,
        sessions: Number(row.metricValues[0]?.value || 0),
        users: Number(row.metricValues[1]?.value || 0),
        pageviews: Number(row.metricValues[2]?.value || 0),
        conversions: Number(row.metricValues[3]?.value || 0),
        revenue: Number(row.metricValues[4]?.value || 0),
        leads: 0,
        raw: { sourceMedium, campaignName, channelGroup },
      };
    });

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const accountName = connection.accountName || `Property ${propertyId}`;
      const currency = connection.currency || 'USD';
      const bdReports: Array<{
        type: 'geo' | 'device';
        dimensions: Array<{ name: string }>;
        hasDim2: boolean;
      }> = [
        { type: 'geo', dimensions: [{ name: 'date' }, { name: 'country' }, { name: 'region' }], hasDim2: true },
        { type: 'device', dimensions: [{ name: 'date' }, { name: 'deviceCategory' }], hasDim2: false },
      ];

      for (const spec of bdReports) {
        try {
          const bdRes = await fetchJsonWithRetry<{
            rows?: Array<{
              dimensionValues: Array<{ value: string }>;
              metricValues: Array<{ value: string }>;
            }>;
          }>(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              dateRanges: [{ startDate: dateFrom, endDate: dateTo }],
              dimensions: spec.dimensions,
              metrics: [
                { name: 'sessions' },
                { name: 'totalUsers' },
                { name: 'screenPageViews' },
                { name: 'conversions' },
                { name: 'totalRevenue' },
              ],
              limit: 50000,
            }),
          });

          for (const row of bdRes.rows || []) {
            const rawDate = row.dimensionValues[0]?.value || '';
            const isoDate =
              rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate;
            const d1 = row.dimensionValues[1]?.value || '';
            const d2 = spec.hasDim2 ? row.dimensionValues[2]?.value || '' : '';
            if (!isoDate || !d1) continue;
            breakdowns.push({
              source: 'ga4',
              connectionId: connection.id,
              accountId: propertyId,
              accountName,
              date: isoDate,
              breakdownType: spec.type,
              dimension1: spec.type === 'device' ? d1.toLowerCase() : d1,
              dimension2: d2 === '(not set)' ? '' : d2,
              currency,
              sessions: Number(row.metricValues[0]?.value || 0),
              users: Number(row.metricValues[1]?.value || 0),
              pageviews: Number(row.metricValues[2]?.value || 0),
              conversions: Number(row.metricValues[3]?.value || 0),
              revenue: Number(row.metricValues[4]?.value || 0),
            });
          }
        } catch (err) {
          console.warn(`[ga4] Breakdown ${spec.type} skipped:`, err instanceof Error ? err.message : String(err));
        }
      }
    }

    const periodRollups: NormalizedPeriodRollup[] = [];
    if (dateFrom !== dateTo) {
      try {
        const rollupRes = await fetchJsonWithRetry<{
          rows?: Array<{ metricValues: Array<{ value: string }> }>;
        }>(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            dateRanges: [{ startDate: dateFrom, endDate: dateTo }],
            metrics: [{ name: 'totalUsers' }],
          }),
        });
        const exactUsers = Number(rollupRes.rows?.[0]?.metricValues?.[0]?.value || 0);
        if (exactUsers > 0) {
          periodRollups.push({
            connectionId: connection.id,
            source: 'ga4',
            accountId: propertyId,
            accountName: connection.accountName || `Property ${propertyId}`,
            dateFrom,
            dateTo,
            reach: 0,
            users: exactUsers,
          });
        }
      } catch (err) {
        console.warn('[ga4] Deduplicated period rollup skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    return { rows, breakdowns, periodRollups };
  },
};
