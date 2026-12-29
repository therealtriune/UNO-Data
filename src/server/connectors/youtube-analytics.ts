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

    const monthViewsByYm = new Map<string, number>();
    const rows: NormalizedMetricRow[] = (res.rows || []).map((r) => {
      const date = String(r[idx('day')] || dateTo);
      const views = Math.round(Number(r[idx('views')] || 0));
      const ym = date.slice(0, 7);
      monthViewsByYm.set(ym, (monthViewsByYm.get(ym) || 0) + views);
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
      // Build calendar-month windows so MTD, Last Month, Last 90d, YTD, and FY filters return
      // accurate period-scoped video, device, demographic, and geography breakdowns.
      const monthWindows = buildMonthlyBreakdownWindows(dateFrom, dateTo);
      const rawVideoEntries: Array<{
        ym: string;
        stampDate: string;
        videoId: string;
        views: number;
        likes: number;
        comments: number;
        shares: number;
        subs: number;
      }> = [];

      const MONTH_CONCURRENCY = 3;
      for (let i = 0; i < monthWindows.length; i += MONTH_CONCURRENCY) {
        const wave = monthWindows.slice(i, i + MONTH_CONCURRENCY);
        await Promise.allSettled(
          wave.map(async (win) => {
            const monthViews = monthViewsByYm.get(win.ym) || 0;
            await Promise.allSettled([
              // 1. Country / Geo breakdown for this month
              (async () => {
                try {
                  const geoParams = new URLSearchParams({
                    ids: idsParam,
                    startDate: win.startDate,
                    endDate: win.endDate,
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
                      date: win.stampDate,
                      breakdownType: 'geo',
                      dimension1: country,
                      dimension2: '',
                      campaignId: `yt_${accountId}_geo_${win.ym}_agg`,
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
                  console.warn(
                    `[youtube_analytics] Geo breakdown (${win.ym}) skipped:`,
                    err instanceof Error ? err.message : String(err)
                  );
                }
              })(),

              // 2. Device Type breakdown for this month
              (async () => {
                try {
                  const devParams = new URLSearchParams({
                    ids: idsParam,
                    startDate: win.startDate,
                    endDate: win.endDate,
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
                      date: win.stampDate,
                      breakdownType: 'device',
                      dimension1: device,
                      dimension2: '',
                      campaignId: `yt_${accountId}_device_${win.ym}_agg`,
                      campaign: accountName,
                      currency,
                      impressions: views,
                      reach: views,
                      pageviews: views,
                      users: views,
                    });
                  }
                } catch (err) {
                  console.warn(
                    `[youtube_analytics] Device breakdown (${win.ym}) skipped:`,
                    err instanceof Error ? err.message : String(err)
                  );
                }
              })(),

              // 3. Age & Gender demographics for this month (scaled by this month's actual views)
              (async () => {
                try {
                  const demoParams = new URLSearchParams({
                    ids: idsParam,
                    startDate: win.startDate,
                    endDate: win.endDate,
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
                    const estViews = monthViews > 0 ? Math.round((monthViews * pct) / 100) : Math.round(pct * 10);
                    breakdowns.push({
                      source: 'youtube_analytics',
                      connectionId: connection.id,
                      accountId,
                      accountName,
                      date: win.stampDate,
                      breakdownType: 'age_gender',
                      dimension1: ageLabel,
                      dimension2: gender,
                      campaignId: `yt_${accountId}_demo_${win.ym}_agg`,
                      campaign: accountName,
                      currency,
                      impressions: estViews,
                      reach: estViews,
                      users: estViews,
                    });
                  }
                } catch (err) {
                  console.warn(
                    `[youtube_analytics] Age/Gender breakdown (${win.ym}) skipped:`,
                    err instanceof Error ? err.message : String(err)
                  );
                }
              })(),

              // 4. Top Videos & Shorts for this month (metadata hydrated once across all months below)
              (async () => {
                try {
                  const vidParams = new URLSearchParams({
                    ids: idsParam,
                    startDate: win.startDate,
                    endDate: win.endDate,
                    dimensions: 'video',
                    metrics: 'views,estimatedMinutesWatched,likes,comments,shares,subscribersGained',
                    sort: '-views',
                    maxResults: '100',
                  });
                  const vidRes = await fetchJsonWithRetry<YtReportResponse>(
                    `https://youtubeanalytics.googleapis.com/v2/reports?${vidParams.toString()}`,
                    { headers: { Authorization: `Bearer ${accessToken}` } },
                    2,
                    20_000
                  );
                  const vCols = (vidRes.columnHeaders || []).map((h) => h.name);
                  const vIdx = (name: string) => vCols.indexOf(name);
                  for (const r of vidRes.rows || []) {
                    const videoId = String(r[vIdx('video')] || '').trim();
                    if (!videoId) continue;
                    rawVideoEntries.push({
                      ym: win.ym,
                      stampDate: win.stampDate,
                      videoId,
                      views: Math.round(Number(r[vIdx('views')] || 0)),
                      likes: Math.round(Number(r[vIdx('likes')] || 0)),
                      comments: Math.round(Number(r[vIdx('comments')] || 0)),
                      shares: Math.round(Number(r[vIdx('shares')] || 0)),
                      subs: Math.round(Number(r[vIdx('subscribersGained')] || 0)),
                    });
                  }
                } catch (err) {
                  console.warn(
                    `[youtube_analytics] Video content breakdown (${win.ym}) skipped:`,
                    err instanceof Error ? err.message : String(err)
                  );
                }
              })(),
            ]);
          })
        );
      }

      // Deduplicate unique video IDs across all synced months, fetch titles/thumbnails/durations via Data API v3,
      // and verify true YouTube Shorts (vs. 15s/30s/60s widescreen TV/ad spots) via HEAD /shorts/<id>.
      const uniqueVideoIds = Array.from(new Set(rawVideoEntries.map((e) => e.videoId)));
      const videoMeta = new Map<string, { title: string; isShort: boolean; thumbnailUrl: string }>();
      const shortCandidates: Array<{ id: string; title: string }> = [];

      if (uniqueVideoIds.length > 0) {
        const idChunks: string[][] = [];
        for (let i = 0; i < uniqueVideoIds.length; i += 50) {
          idChunks.push(uniqueVideoIds.slice(i, i + 50));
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
                const dur = item.contentDetails?.duration || '';
                const dm = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(dur);
                const totalSec = dm
                  ? Number(dm[1] || 0) * 3600 + Number(dm[2] || 0) * 60 + Number(dm[3] || 0)
                  : 0;
                const hasShortsTag = /#shorts?\b/i.test(title);
                videoMeta.set(item.id, { title, isShort: hasShortsTag, thumbnailUrl });
                // Only videos <= 3 minutes (YouTube Shorts max length) or tagged #shorts can be true Shorts.
                // Verify them against YouTube's /shorts/<id> endpoint so 15s/30s landscape commercials stay YouTube Videos.
                if ((totalSec > 0 && totalSec <= 185) || hasShortsTag) {
                  shortCandidates.push({ id: item.id, title });
                }
              }
            } catch (metaErr) {
              console.warn(
                '[youtube_analytics] Video title lookup skipped:',
                metaErr instanceof Error ? metaErr.message : String(metaErr)
              );
            }
          })
        );

        const SHORT_CHECK_CONCURRENCY = 12;
        for (let i = 0; i < shortCandidates.length; i += SHORT_CHECK_CONCURRENCY) {
          const batch = shortCandidates.slice(i, i + SHORT_CHECK_CONCURRENCY);
          await Promise.allSettled(
            batch.map(async (cand) => {
              const verified = await verifyYoutubeShort(cand.id);
              const existing = videoMeta.get(cand.id);
              if (existing && verified !== null) {
                existing.isShort = verified;
              }
            })
          );
        }
      }

      for (const entry of rawVideoEntries) {
        const eng = entry.likes + entry.comments + entry.shares;
        const meta = videoMeta.get(entry.videoId);
        const title = meta?.title || `YouTube Video (${entry.videoId})`;
        const isShort = Boolean(meta?.isShort);
        const url = isShort
          ? `https://www.youtube.com/shorts/${entry.videoId}`
          : `https://www.youtube.com/watch?v=${entry.videoId}`;
        const thumbnailUrl = meta?.thumbnailUrl || `https://i.ytimg.com/vi/${entry.videoId}/hqdefault.jpg`;

        breakdowns.push({
          source: 'youtube_analytics',
          connectionId: connection.id,
          accountId,
          accountName,
          date: entry.stampDate,
          breakdownType: 'content',
          dimension1: title,
          dimension2: url,
          thumbnailUrl,
          campaignId: `yt_${accountId}_content_${entry.ym}_agg`,
          campaign: isShort ? 'YouTube Short' : 'YouTube Video',
          currency,
          impressions: entry.views,
          reach: entry.views,
          videoViews: entry.views,
          pageviews: entry.views,
          users: entry.views,
          engagements: eng,
          reactions: entry.likes,
          comments: entry.comments,
          shares: entry.shares,
          clicks: eng,
          conversions: entry.subs,
        });
      }
    }

    return { rows, breakdowns };
  },
};

interface MonthlyBreakdownWindow {
  ym: string;
  startDate: string;
  endDate: string;
  stampDate: string;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Splits [dateFrom, dateTo] into calendar-month windows stamped on YYYY-MM-01.
 * The ending month always covers YYYY-MM-01..dateTo so incremental 7-day syncs keep MTD complete.
 * Earlier partial boundary months starting after day 7 are skipped so a 30-day sync on the 29th
 * does not overwrite a previously synced full calendar month with a 1-day stub.
 */
export function buildMonthlyBreakdownWindows(dateFrom: string, dateTo: string): MonthlyBreakdownWindow[] {
  const startDt = new Date(`${dateFrom}T00:00:00Z`);
  const endDt = new Date(`${dateTo}T00:00:00Z`);
  if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime()) || startDt > endDt) {
    return [{ ym: dateTo.slice(0, 7), startDate: dateFrom, endDate: dateTo, stampDate: `${dateTo.slice(0, 7)}-01` }];
  }

  const endYm = `${endDt.getUTCFullYear()}-${pad2(endDt.getUTCMonth() + 1)}`;
  const windows: MonthlyBreakdownWindow[] = [];
  let cursorYear = startDt.getUTCFullYear();
  let cursorMonth = startDt.getUTCMonth(); // 0-indexed

  while (true) {
    const ym = `${cursorYear}-${pad2(cursorMonth + 1)}`;
    const monthStart = `${ym}-01`;
    const lastDayNum = new Date(Date.UTC(cursorYear, cursorMonth + 1, 0)).getUTCDate();
    const monthEnd = `${ym}-${pad2(lastDayNum)}`;

    if (ym === endYm) {
      windows.push({
        ym,
        startDate: monthStart,
        endDate: dateTo,
        stampDate: monthStart,
      });
      break;
    }

    // Include completed months that are fully covered (start within first 7 days) OR finalize
    // the immediately preceding month during the first 7 days of a new month.
    const nextYmYear = cursorMonth === 11 ? cursorYear + 1 : cursorYear;
    const nextYmMonth = cursorMonth === 11 ? 0 : cursorMonth + 1;
    const isPrevOfEndMonth =
      nextYmYear === endDt.getUTCFullYear() && nextYmMonth === endDt.getUTCMonth() && endDt.getUTCDate() <= 7;
    const isEarliestPartial = monthStart < dateFrom && startDt.getUTCDate() > 7 && !isPrevOfEndMonth;
    if (!isEarliestPartial) {
      windows.push({
        ym,
        startDate: monthStart,
        endDate: monthEnd,
        stampDate: monthStart,
      });
    }

    cursorMonth += 1;
    if (cursorMonth > 11) {
      cursorMonth = 0;
      cursorYear += 1;
    }
    if (cursorYear > endDt.getUTCFullYear() || (cursorYear === endDt.getUTCFullYear() && cursorMonth > endDt.getUTCMonth())) {
      break;
    }
  }

  return windows;
}

/**
 * Verifies whether YouTube actually serves a video as a Short (HTTP 200 on /shorts/<id>)
 * versus redirecting to standard landscape /watch?v=<id> (HTTP 303).
 * Returns null if the check could not be completed so caller can keep its fallback.
 */
async function verifyYoutubeShort(videoId: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4_000),
    });
    if (res.status === 200) return true;
    if (res.status >= 300 && res.status < 400) return false;
    return null;
  } catch {
    return null;
  }
}
