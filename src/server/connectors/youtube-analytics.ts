import type { NormalizedMetricRow } from '../../shared/types.js';
import { refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const YT_SCOPES = [
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/youtube.readonly',
].join(' ');

async function resolveYoutubeAccessToken(
  credentials: Record<string, unknown>,
  googleOAuth: { clientId?: string; clientSecret?: string }
): Promise<string> {
  if (credentials.refreshToken && googleOAuth.clientId && googleOAuth.clientSecret) {
    return refreshGoogleOAuthToken({
      clientId: googleOAuth.clientId,
      clientSecret: googleOAuth.clientSecret,
      refreshToken: String(credentials.refreshToken),
    });
  }
  return String(credentials.accessToken || '');
}

interface YtChannelItem {
  id: string;
  snippet?: { title?: string; customUrl?: string };
}

export const youtubeAnalyticsConnector: ConnectorAdapter = {
  id: 'youtube_analytics',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: YT_SCOPES,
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

    let channelId: string | null = null;
    let channelTitle: string | null = null;
    try {
      const chRes = await fetchJsonWithRetry<{ items?: YtChannelItem[] }>(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        { headers: { Authorization: `Bearer ${tokenRes.access_token}` } }
      );
      const first = chRes.items?.[0];
      if (first) {
        channelId = first.id;
        channelTitle = first.snippet?.title || first.snippet?.customUrl || first.id;
      }
    } catch (err) {
      console.warn('[youtube_analytics] Channel discovery skipped:', err instanceof Error ? err.message : String(err));
    }

    return {
      name: channelTitle ? `YouTube: ${channelTitle}` : 'YouTube Analytics',
      accountId: channelId,
      accountName: channelTitle,
      currency: 'USD',
      credentials: {
        refreshToken: tokenRes.refresh_token || '',
        accessToken: tokenRes.access_token,
        channelId: channelId || '',
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const accessToken = await resolveYoutubeAccessToken(connection.credentials, config.oauth.google);
    if (!accessToken) throw new Error('No YouTube access token available.');

    const chRes = await fetchJsonWithRetry<{ items?: YtChannelItem[] }>(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    return (chRes.items || []).map((c) => ({
      id: c.id,
      name: c.snippet?.title || c.id,
      extra: c.snippet?.customUrl || 'YouTube Channel',
    }));
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const accessToken = await resolveYoutubeAccessToken(connection.credentials, config.oauth.google);
    if (!accessToken) {
      throw new Error('YouTube Analytics requires Google OAuth credentials.');
    }

    const channelId = String(
      connection.credentials.channelId || connection.credentials.accountId || connection.accountId || ''
    ).trim();
    const idsParam = channelId ? `channel==${channelId}` : 'channel==MINE';
    const accountId = channelId || 'MINE';
    const accountName = connection.accountName || 'YouTube Channel';

    const params = new URLSearchParams({
      ids: idsParam,
      startDate: dateFrom,
      endDate: dateTo,
      dimensions: 'day',
      metrics: 'views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares,subscribersGained,subscribersLost',
      sort: 'day',
    });

    const res = await fetchJsonWithRetry<{
      columnHeaders?: Array<{ name: string }>;
      rows?: Array<Array<string | number>>;
    }>(`https://youtubeanalytics.googleapis.com/v2/reports?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const cols = (res.columnHeaders || []).map((h) => h.name);
    const idx = (name: string) => cols.indexOf(name);

    const rows: NormalizedMetricRow[] = (res.rows || []).map((r) => {
      const date = String(r[idx('day')] || dateTo);
      const views = Math.round(Number(r[idx('views')] || 0));
      const minutesWatched = Number(r[idx('estimatedMinutesWatched')] || 0);
      const likes = Math.round(Number(r[idx('likes')] || 0));
      const comments = Math.round(Number(r[idx('comments')] || 0));
      const shares = Math.round(Number(r[idx('shares')] || 0));
      const subsGained = Math.round(Number(r[idx('subscribersGained')] || 0));
      const subsLost = Math.round(Number(r[idx('subscribersLost')] || 0));

      return {
        source: 'youtube_analytics',
        connectionId: connection.id,
        accountId,
        accountName,
        date,
        campaignId: `yt_${accountId}`,
        campaign: accountName,
        adgroupId: 'channel_daily',
        adgroupName: 'YouTube Channel',
        adId: '',
        adName: '',
        channel: 'Organic Video',
        currency: connection.currency || 'USD',
        impressions: views,
        videoViews: views,
        videoThruplays: views,
        reactions: likes,
        comments,
        shares,
        follows: subsGained,
        engagements: likes + comments + shares,
        clicks: 0,
        spend: 0,
        conversions: 0,
        revenue: 0,
        sessions: 0,
        users: 0,
        pageviews: views,
        leads: 0,
        raw: {
          views,
          estimatedMinutesWatched: minutesWatched,
          averageViewDuration: Number(r[idx('averageViewDuration')] || 0),
          subscribersGained: subsGained,
          subscribersLost: subsLost,
        },
      };
    });

    return { rows };
  },
};
