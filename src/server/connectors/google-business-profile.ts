import type { NormalizedMetricRow } from '../../shared/types.js';
import { getGoogleServiceAccountAccessToken, refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage';
const GBP_ACCOUNTS_API = 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts';
const GBP_INFO_API = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const GBP_PERF_API = 'https://businessprofileperformance.googleapis.com/v1';

async function resolveGbpAccessToken(
  credentials: Record<string, unknown>,
  googleOAuth: { clientId?: string; clientSecret?: string }
): Promise<string> {
  if (credentials.serviceAccountJson) {
    const saAuth = await getGoogleServiceAccountAccessToken(credentials.serviceAccountJson, [GBP_SCOPE]);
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

interface GbpLocation {
  name: string; // e.g. locations/1234567890
  title?: string;
  storeCode?: string;
}

async function discoverGbpLocations(accessToken: string): Promise<Array<{ id: string; name: string; extra?: string }>> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const accountsRes = await fetchJsonWithRetry<{ accounts?: Array<{ name: string; accountName?: string }> }>(
    GBP_ACCOUNTS_API,
    { headers }
  );
  const out: Array<{ id: string; name: string; extra?: string }> = [];

  for (const acc of (accountsRes.accounts || []).slice(0, 10)) {
    try {
      const locRes = await fetchJsonWithRetry<{ locations?: GbpLocation[] }>(
        `${GBP_INFO_API}/${acc.name}/locations?readMask=name,title,storeCode&pageSize=100`,
        { headers }
      );
      for (const loc of locRes.locations || []) {
        const locId = loc.name.replace(/^locations\//, '');
        out.push({
          id: locId,
          name: loc.title || `Location ${locId}`,
          extra: acc.accountName || loc.storeCode || 'Business Profile',
        });
      }
    } catch {
      // Skip inaccessible account group
    }
  }
  return out;
}

function splitDateParts(iso: string): { year: number; month: number; day: number } {
  const [y, m, d] = iso.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export const googleBusinessProfileConnector: ConnectorAdapter = {
  id: 'google_business_profile',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GBP_SCOPE,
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

    let locationId: string | null = null;
    let locationName: string | null = null;
    try {
      const locs = await discoverGbpLocations(tokenRes.access_token);
      if (locs[0]) {
        locationId = locs[0].id;
        locationName = locs[0].name;
      }
    } catch (err) {
      console.warn('[gbp] Location auto-discovery skipped:', err instanceof Error ? err.message : String(err));
    }

    return {
      name: locationName ? `Google Business: ${locationName}` : 'Google Business Profile',
      accountId: locationId,
      accountName: locationName,
      currency: 'USD',
      credentials: {
        refreshToken: tokenRes.refresh_token || '',
        accessToken: tokenRes.access_token,
        locationId: locationId || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const accessToken = await resolveGbpAccessToken(connection.credentials, config.oauth.google);
    if (!accessToken) throw new Error('No Google Business Profile access token available.');
    return discoverGbpLocations(accessToken);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const accessToken = await resolveGbpAccessToken(connection.credentials, config.oauth.google);
    if (!accessToken) {
      throw new Error('Google Business Profile requires OAuth or a Google Service Account JSON.');
    }

    let locationId = String(
      connection.credentials.locationId || connection.credentials.accountId || connection.accountId || ''
    )
      .trim()
      .replace(/^locations\//, '');
    let accountName = connection.accountName || '';

    if (!locationId) {
      const locs = await discoverGbpLocations(accessToken);
      if (locs[0]) {
        locationId = locs[0].id;
        accountName = accountName || locs[0].name;
      }
    }
    if (!locationId) {
      throw new Error('No Google Business Profile location found. Enter a Location ID in Configure.');
    }

    const start = splitDateParts(dateFrom);
    const end = splitDateParts(dateTo);
    const dailyMetrics = [
      'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
      'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
      'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
      'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
      'WEBSITE_CLICKS',
      'CALL_CLICKS',
      'BUSINESS_DIRECTION_REQUESTS',
      'BUSINESS_CONVERSATIONS',
      'BUSINESS_BOOKINGS',
    ];

    const params = new URLSearchParams({
      'dailyRange.start_date.year': String(start.year),
      'dailyRange.start_date.month': String(start.month),
      'dailyRange.start_date.day': String(start.day),
      'dailyRange.end_date.year': String(end.year),
      'dailyRange.end_date.month': String(end.month),
      'dailyRange.end_date.day': String(end.day),
    });
    for (const m of dailyMetrics) {
      params.append('dailyMetrics', m);
    }

    const res = await fetchJsonWithRetry<{
      multiDailyMetricTimeSeries?: Array<{
        dailyMetricTimeSeries?: Array<{
          dailyMetric?: string;
          timeSeries?: {
            datedValues?: Array<{
              date?: { year?: number; month?: number; day?: number };
              value?: string | number;
            }>;
          };
        }>;
      }>;
    }>(`${GBP_PERF_API}/locations/${encodeURIComponent(locationId)}:fetchMultiDailyMetricsTimeSeries?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const byDate = new Map<string, Record<string, number>>();
    for (const group of res.multiDailyMetricTimeSeries || []) {
      for (const series of group.dailyMetricTimeSeries || []) {
        const metricName = series.dailyMetric || '';
        for (const dv of series.timeSeries?.datedValues || []) {
          if (!dv.date?.year || !dv.date?.month || !dv.date?.day) continue;
          const iso = `${dv.date.year}-${String(dv.date.month).padStart(2, '0')}-${String(dv.date.day).padStart(2, '0')}`;
          const bucket = byDate.get(iso) || {};
          bucket[metricName] = Number(dv.value || 0);
          byDate.set(iso, bucket);
        }
      }
    }

    const rows: NormalizedMetricRow[] = [];
    for (const [date, m] of byDate.entries()) {
      const impressions =
        (m.BUSINESS_IMPRESSIONS_DESKTOP_MAPS || 0) +
        (m.BUSINESS_IMPRESSIONS_DESKTOP_SEARCH || 0) +
        (m.BUSINESS_IMPRESSIONS_MOBILE_MAPS || 0) +
        (m.BUSINESS_IMPRESSIONS_MOBILE_SEARCH || 0);
      const websiteClicks = Math.round(m.WEBSITE_CLICKS || 0);
      const callClicks = Math.round(m.CALL_CLICKS || 0);
      const directions = Math.round(m.BUSINESS_DIRECTION_REQUESTS || 0);
      const conversations = Math.round(m.BUSINESS_CONVERSATIONS || 0);
      const bookings = Math.round(m.BUSINESS_BOOKINGS || 0);

      rows.push({
        source: 'google_business_profile',
        connectionId: connection.id,
        accountId: locationId,
        accountName: accountName || `Location ${locationId}`,
        date,
        campaignId: `gbp_${locationId}`,
        campaign: accountName || 'Google Business Profile',
        adgroupId: 'local_search_maps',
        adgroupName: 'Search & Maps',
        adId: '',
        adName: '',
        channel: 'Local SEO',
        currency: connection.currency || 'USD',
        impressions: Math.round(impressions),
        clicks: websiteClicks,
        linkClicks: websiteClicks,
        spend: 0,
        leads: callClicks,
        conversions: directions + bookings,
        messagingConversations: conversations,
        engagements: websiteClicks + callClicks + directions + conversations + bookings,
        revenue: 0,
        sessions: 0,
        users: 0,
        pageviews: 0,
        raw: m,
      });
    }

    return { rows };
  },
};
