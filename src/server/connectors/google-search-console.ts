import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import { getGoogleServiceAccountAccessToken, refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
} from './base.js';

const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

async function resolveGscAccessToken(
  credentials: Record<string, unknown>,
  googleOAuth: { clientId?: string; clientSecret?: string }
): Promise<string> {
  if (credentials.serviceAccountJson) {
    const saAuth = await getGoogleServiceAccountAccessToken(credentials.serviceAccountJson, [GSC_SCOPE]);
    return saAuth.accessToken;
  }
  if (credentials.refreshToken && googleOAuth.clientId && googleOAuth.clientSecret) {
    return refreshGoogleOAuthToken({
      clientId: googleOAuth.clientId,
      clientSecret: googleOAuth.clientSecret,
      refreshToken: String(credentials.refreshToken),
    });
  }
  return String(credentials.accessToken || '');
}

interface SearchAnalyticsRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

async function querySearchAnalytics(
  siteUrl: string,
  accessToken: string,
  body: {
    startDate: string;
    endDate: string;
    dimensions: string[];
    rowLimit?: number;
    dataState?: string;
  }
): Promise<SearchAnalyticsRow[]> {
  const res = await fetchJsonWithRetry<{ rows?: SearchAnalyticsRow[] }>(
    `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        rowLimit: 25000,
        dataState: 'all',
        ...body,
      }),
    }
  );
  return res.rows || [];
}

export const googleSearchConsoleConnector: ConnectorAdapter = {
  id: 'google_search_console',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GSC_SCOPE,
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

    let siteUrl: string | null = null;
    try {
      const sites = await fetchJsonWithRetry<{
        siteEntry?: Array<{ siteUrl: string; permissionLevel?: string }>;
      }>('https://www.googleapis.com/webmasters/v3/sites', {
        headers: { Authorization: `Bearer ${tokenRes.access_token}` },
      });
      const verified = (sites.siteEntry || []).find((s) => s.permissionLevel !== 'siteUnverifiedUser');
      siteUrl = verified?.siteUrl || sites.siteEntry?.[0]?.siteUrl || null;
    } catch (err) {
      console.warn('[gsc] Site auto-discovery skipped:', err instanceof Error ? err.message : String(err));
    }

    const cleanLabel = siteUrl ? siteUrl.replace(/^sc-domain:|^https?:\/\//, '').replace(/\/$/, '') : null;
    return {
      name: cleanLabel ? `Search Console — ${cleanLabel}` : 'Google Search Console',
      accountId: siteUrl,
      accountName: cleanLabel || siteUrl,
      currency: 'USD',
      credentials: {
        refreshToken: tokenRes.refresh_token || '',
        accessToken: tokenRes.access_token,
        siteUrl: siteUrl || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const accessToken = await resolveGscAccessToken(connection.credentials, config.oauth.google);
    if (!accessToken) throw new Error('No Google Search Console access token available.');

    const sites = await fetchJsonWithRetry<{
      siteEntry?: Array<{ siteUrl: string; permissionLevel?: string }>;
    }>('https://www.googleapis.com/webmasters/v3/sites', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return (sites.siteEntry || [])
      .filter((s) => s.siteUrl && s.permissionLevel !== 'siteUnverifiedUser')
      .map((s) => ({
        id: s.siteUrl,
        name: s.siteUrl.replace(/^sc-domain:|^https?:\/\//, '').replace(/\/$/, '') || s.siteUrl,
        extra: s.siteUrl.startsWith('sc-domain:')
          ? `Domain property · ${s.permissionLevel || 'verified'}`
          : s.permissionLevel || 'URL prefix',
      }));
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
    }

    const accessToken = await resolveGscAccessToken(connection.credentials, config.oauth.google);
    if (!accessToken) {
      throw new Error('Google Search Console requires a Service Account JSON key or Google OAuth credentials.');
    }

    let siteUrl = String(connection.credentials.siteUrl || connection.accountId || '').trim();
    if (!siteUrl) {
      const discovered = await this.discoverAccounts?.({ connection, config });
      siteUrl = discovered?.[0]?.id || '';
    }
    if (!siteUrl) {
      throw new Error(
        'No verified Search Console site property found. Enter a Site Property URL (e.g. sc-domain:example.com) or grant the Service Account access in Search Console.'
      );
    }

    const accountName =
      connection.accountName || siteUrl.replace(/^sc-domain:|^https?:\/\//, '').replace(/\/$/, '') || siteUrl;

    // Daily landing-page performance (falls back to site-level daily totals if page breakdown is empty)
    let pageRows = await querySearchAnalytics(siteUrl, accessToken, {
      startDate: dateFrom,
      endDate: dateTo,
      dimensions: ['date', 'page'],
    });

    const rows: NormalizedMetricRow[] = [];
    if (pageRows.length > 0) {
      for (const r of pageRows) {
        const date = r.keys?.[0] || '';
        const page = r.keys?.[1] || siteUrl;
        if (!date) continue;
        const impressions = Math.round(Number(r.impressions || 0));
        const clicks = Math.round(Number(r.clicks || 0));
        const position = Number(r.position || 0);
        rows.push({
          source: 'google_search_console',
          connectionId: connection.id,
          accountId: siteUrl,
          accountName,
          date,
          campaignId: page.slice(0, 180),
          campaign: page,
          adgroupId: 'organic_search',
          adgroupName: 'Organic Search',
          adId: '',
          adName: '',
          channel: 'Organic Search',
          currency: connection.currency || 'USD',
          impressions,
          clicks,
          spend: 0,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: {
            ctr: Number(r.ctr || 0),
            position: Number(position.toFixed(2)),
          },
        });
      }
    } else {
      pageRows = await querySearchAnalytics(siteUrl, accessToken, {
        startDate: dateFrom,
        endDate: dateTo,
        dimensions: ['date'],
      });
      for (const r of pageRows) {
        const date = r.keys?.[0] || '';
        if (!date) continue;
        rows.push({
          source: 'google_search_console',
          connectionId: connection.id,
          accountId: siteUrl,
          accountName,
          date,
          campaignId: 'site_total',
          campaign: accountName,
          adgroupId: 'organic_search',
          adgroupName: 'Organic Search',
          adId: '',
          adName: '',
          channel: 'Organic Search',
          currency: connection.currency || 'USD',
          impressions: Math.round(Number(r.impressions || 0)),
          clicks: Math.round(Number(r.clicks || 0)),
          spend: 0,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: {
            ctr: Number(r.ctr || 0),
            position: Number(Number(r.position || 0).toFixed(2)),
          },
        });
      }
    }

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const queries: Array<{
        type: 'search_term' | 'geo' | 'device';
        dim: string;
        normalize?: (val: string) => string;
      }> = [
        { type: 'search_term', dim: 'query' },
        { type: 'geo', dim: 'country', normalize: (v) => v.toUpperCase() },
        { type: 'device', dim: 'device', normalize: (v) => v.toLowerCase() },
      ];

      for (const q of queries) {
        try {
          const bdRows = await querySearchAnalytics(siteUrl, accessToken, {
            startDate: dateFrom,
            endDate: dateTo,
            dimensions: ['date', q.dim],
          });
          for (const r of bdRows) {
            const date = r.keys?.[0] || '';
            const rawDim = r.keys?.[1] || '';
            if (!date || !rawDim) continue;
            const impressions = Math.round(Number(r.impressions || 0));
            const clicks = Math.round(Number(r.clicks || 0));
            const position = Number(r.position || 0);
            breakdowns.push({
              source: 'google_search_console',
              connectionId: connection.id,
              accountId: siteUrl,
              accountName,
              date,
              breakdownType: q.type,
              dimension1: q.normalize ? q.normalize(rawDim) : rawDim,
              currency: connection.currency || 'USD',
              impressions,
              clicks,
              positionSum: Number((impressions * position).toFixed(4)),
            });
          }
        } catch (err) {
          console.warn(
            `[gsc] Breakdown ${q.type} skipped for ${siteUrl}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }

    return { rows, breakdowns };
  },
};
