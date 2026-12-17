import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import { refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoBreakdowns, generateDemoMetrics } from './base.js';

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

interface YtReportResponse {
  columnHeaders?: Array<{ name: string }>;
  rows?: Array<Array<string | number>>;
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
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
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
    const currency = connection.currency || 'USD';

    const params = new URLSearchParams({
      ids: idsParam,
      startDate: dateFrom,
      endDate: dateTo,
      dimensions: 'day',
      metrics: 'views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares,subscribersGained,subscribersLost',
      sort: 'day',
    });

    const res = await fetchJsonWithRetry<YtReportResponse>(
      `https://youtubeanalytics.googleapis.com/v2/reports?${params.toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    const cols = (res.columnHeaders || []).map((h) => h.name);
    const idx = (name: string) => cols.indexOf(name);

    let totalChannelViews = 0;
    const rows: NormalizedMetricRow[] = (res.rows || []).map((r) => {
      const date = String(r[idx('day')] || dateTo);
      const views = Math.round(Number(r[idx('views')] || 0));
      totalChannelViews += views;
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
        currency,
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

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      await Promise.allSettled([
        // 1. Country / Geo breakdown (YouTube Analytics API v2 supports dimensions=country across date range)
        (async () => {
          try {
            const geoParams = new URLSearchParams({
              ids: idsParam,
              startDate: dateFrom,
              endDate: dateTo,
              dimensions: 'country',
              metrics: 'views,estimatedMinutesWatched,likes,comments,shares,subscribersGained',
              sort: '-views',
              maxResults: '100',
            });
            const geoRes = await fetchJsonWithRetry<YtReportResponse>(
              `https://youtubeanalytics.googleapis.com/v2/reports?${geoParams.toString()}`,
              { headers: { Authorization: `Bearer ${accessToken}` } },
              2,
              15_000
            );
            const gCols = (geoRes.columnHeaders || []).map((h) => h.name);
            const gIdx = (name: string) => gCols.indexOf(name);
            for (const r of geoRes.rows || []) {
              const country = String(r[gIdx('country')] || '').trim().toUpperCase();
              if (!country) continue;
              const views = Math.round(Number(r[gIdx('views')] || 0));
              const likes = Math.round(Number(r[gIdx('likes')] || 0));
              const comments = Math.round(Number(r[gIdx('comments')] || 0));
              const shares = Math.round(Number(r[gIdx('shares')] || 0));
              const subs = Math.round(Number(r[gIdx('subscribersGained')] || 0));
              breakdowns.push({
                source: 'youtube_analytics',
                connectionId: connection.id,
                accountId,
                accountName,
                date: dateTo,
                breakdownType: 'geo',
                dimension1: country,
                dimension2: '',
                campaignId: `yt_${accountId}_geo_agg`,
                campaign: accountName,
                currency,
                impressions: views,
                reach: views,
                pageviews: views,
                clicks: likes + comments + shares,
                conversions: subs,
                users: views,
              });
            }
          } catch (err) {
            console.warn('[youtube_analytics] Geo breakdown skipped:', err instanceof Error ? err.message : String(err));
          }
        })(),

        // 2. Device Type breakdown (MOBILE, DESKTOP, TV, TABLET, GAME_CONSOLE)
        (async () => {
          try {
            const devParams = new URLSearchParams({
              ids: idsParam,
              startDate: dateFrom,
              endDate: dateTo,
              dimensions: 'deviceType',
              metrics: 'views,estimatedMinutesWatched',
              sort: '-views',
              maxResults: '25',
            });
            const devRes = await fetchJsonWithRetry<YtReportResponse>(
              `https://youtubeanalytics.googleapis.com/v2/reports?${devParams.toString()}`,
              { headers: { Authorization: `Bearer ${accessToken}` } },
              2,
              15_000
            );
            const dCols = (devRes.columnHeaders || []).map((h) => h.name);
            const dIdx = (name: string) => dCols.indexOf(name);
            for (const r of devRes.rows || []) {
              const device = String(r[dIdx('deviceType')] || '').trim().toLowerCase();
              if (!device) continue;
              const views = Math.round(Number(r[dIdx('views')] || 0));
              breakdowns.push({
                source: 'youtube_analytics',
                connectionId: connection.id,
                accountId,
                accountName,
                date: dateTo,
                breakdownType: 'device',
                dimension1: device,
                dimension2: '',
                campaignId: `yt_${accountId}_device_agg`,
                campaign: accountName,
                currency,
                impressions: views,
                reach: views,
                pageviews: views,
                users: views,
              });
            }
          } catch (err) {
            console.warn('[youtube_analytics] Device breakdown skipped:', err instanceof Error ? err.message : String(err));
          }
        })(),

        // 3. Age & Gender demographics (viewerPercentage scaled by channel views)
        (async () => {
          try {
            const demoParams = new URLSearchParams({
              ids: idsParam,
              startDate: dateFrom,
              endDate: dateTo,
              dimensions: 'ageGroup,gender',
              metrics: 'viewerPercentage',
              sort: '-viewerPercentage',
              maxResults: '50',
            });
            const demoRes = await fetchJsonWithRetry<YtReportResponse>(
              `https://youtubeanalytics.googleapis.com/v2/reports?${demoParams.toString()}`,
              { headers: { Authorization: `Bearer ${accessToken}` } },
              2,
              15_000
            );
            const aCols = (demoRes.columnHeaders || []).map((h) => h.name);
            const aIdx = (name: string) => aCols.indexOf(name);
            for (const r of demoRes.rows || []) {
              const rawAge = String(r[aIdx('ageGroup')] || '').trim();
              const gender = String(r[aIdx('gender')] || '').trim().toLowerCase();
              if (!rawAge) continue;
              const ageLabel = rawAge.replace(/^age/i, '');
              const pct = Number(r[aIdx('viewerPercentage')] || 0);
              const estViews = totalChannelViews > 0 ? Math.round((totalChannelViews * pct) / 100) : Math.round(pct * 10);
              breakdowns.push({
                source: 'youtube_analytics',
                connectionId: connection.id,
                accountId,
                accountName,
                date: dateTo,
                breakdownType: 'age_gender',
                dimension1: ageLabel,
                dimension2: gender,
                campaignId: `yt_${accountId}_demo_agg`,
                campaign: accountName,
                currency,
                impressions: estViews,
                reach: estViews,
                users: estViews,
              });
            }
          } catch (err) {
            console.warn('[youtube_analytics] Age/Gender breakdown skipped:', err instanceof Error ? err.message : String(err));
          }
        })(),

        // 4. Individual Video & Shorts Performance (top 200 videos in date range + chunked batch title hydration)
        (async () => {
          try {
            const vidParams = new URLSearchParams({
              ids: idsParam,
              startDate: dateFrom,
              endDate: dateTo,
              dimensions: 'video',
              metrics: 'views,estimatedMinutesWatched,likes,comments,shares,subscribersGained',
              sort: '-views',
              maxResults: '200',
            });
            const vidRes = await fetchJsonWithRetry<YtReportResponse>(
              `https://youtubeanalytics.googleapis.com/v2/reports?${vidParams.toString()}`,
              { headers: { Authorization: `Bearer ${accessToken}` } },
              2,
              20_000
            );
            const vCols = (vidRes.columnHeaders || []).map((h) => h.name);
            const vIdx = (name: string) => vCols.indexOf(name);
            const vidRows = vidRes.rows || [];

            // Batch-fetch titles, thumbnails, and durations via YouTube Data API v3 (50 IDs max per request)
            const videoMeta = new Map<string, { title: string; isShort: boolean; thumbnailUrl: string }>();
            const videoIds = vidRows
              .map((r) => String(r[vIdx('video')] || '').trim())
              .filter(Boolean)
              .slice(0, 200);

            if (videoIds.length > 0) {
              const idChunks: string[][] = [];
              for (let i = 0; i < videoIds.length; i += 50) {
                idChunks.push(videoIds.slice(i, i + 50));
              }
              await Promise.allSettled(
                idChunks.map(async (chunk) => {
                  try {
                    const metaRes = await fetchJsonWithRetry<{
                      items?: Array<{
                        id: string;
                        snippet?: {
                          title?: string;
                          thumbnails?: {
                            medium?: { url?: string };
                            high?: { url?: string };
                            standard?: { url?: string };
                            default?: { url?: string };
                          };
                        };
                        contentDetails?: { duration?: string };
                      }>;
                    }>(
                      `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${encodeURIComponent(
                        chunk.join(',')
                      )}`,
                      { headers: { Authorization: `Bearer ${accessToken}` } },
                      2,
                      15_000
                    );
                    for (const item of metaRes.items || []) {
                      const title = (item.snippet?.title || item.id).trim().slice(0, 140);
                      const thumbs = item.snippet?.thumbnails;
                      const thumbnailUrl =
                        thumbs?.medium?.url ||
                        thumbs?.high?.url ||
                        thumbs?.standard?.url ||
                        thumbs?.default?.url ||
                        `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
                      // Parse ISO-8601 duration (e.g. PT58S, PT1M2S) to detect YouTube Shorts (<= 65s)
                      const dur = item.contentDetails?.duration || '';
                      const dm = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(dur);
                      const totalSec = dm
                        ? Number(dm[1] || 0) * 3600 + Number(dm[2] || 0) * 60 + Number(dm[3] || 0)
                        : 0;
                      const isShort = (totalSec > 0 && totalSec <= 65) || /#shorts?\b/i.test(title);
                      videoMeta.set(item.id, { title, isShort, thumbnailUrl });
                    }
                  } catch (metaErr) {
                    console.warn(
                      '[youtube_analytics] Video title lookup skipped:',
                      metaErr instanceof Error ? metaErr.message : String(metaErr)
                    );
                  }
                })
              );
            }

            for (const r of vidRows) {
              const videoId = String(r[vIdx('video')] || '').trim();
              if (!videoId) continue;
              const views = Math.round(Number(r[vIdx('views')] || 0));
              const likes = Math.round(Number(r[vIdx('likes')] || 0));
              const comments = Math.round(Number(r[vIdx('comments')] || 0));
              const shares = Math.round(Number(r[vIdx('shares')] || 0));
              const subs = Math.round(Number(r[vIdx('subscribersGained')] || 0));
              const eng = likes + comments + shares;
              const meta = videoMeta.get(videoId);
              const title = meta?.title || `YouTube Video (${videoId})`;
              const url = meta?.isShort
                ? `https://www.youtube.com/shorts/${videoId}`
                : `https://www.youtube.com/watch?v=${videoId}`;
              const thumbnailUrl = meta?.thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

              breakdowns.push({
                source: 'youtube_analytics',
                connectionId: connection.id,
                accountId,
                accountName,
                date: dateTo,
                breakdownType: 'content',
                dimension1: title,
                dimension2: url,
                thumbnailUrl,
                campaignId: `yt_${accountId}_content_agg`,
                campaign: meta?.isShort ? 'YouTube Short' : 'YouTube Video',
                currency,
                impressions: views,
                reach: views,
                videoViews: views,
                pageviews: views,
                users: views,
                engagements: eng,
                reactions: likes,
                comments,
                shares,
                clicks: eng,
                conversions: subs,
              });
            }
          } catch (err) {
            console.warn('[youtube_analytics] Video content breakdown skipped:', err instanceof Error ? err.message : String(err));
          }
        })(),
      ]);
    }

    return { rows, breakdowns };
  },
};
