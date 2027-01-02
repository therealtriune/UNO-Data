import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TIKTOK_API_BASE = 'https://open.tiktokapis.com/v2';
const TIKTOK_ORGANIC_SCOPES = 'user.info.basic,user.info.profile,user.info.stats,video.list';
const USER_INFO_FIELDS = 'open_id,union_id,display_name,username,follower_count,likes_count,video_count';
const VIDEO_LIST_FIELDS =
  'id,create_time,title,video_description,cover_image_url,share_url,duration,view_count,like_count,comment_count,share_count';
const MAX_VIDEO_PAGES = 50;

interface TikTokTokenResponse {
  access_token?: string;
  refresh_token?: string;
  open_id?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface TikTokUserInfo {
  open_id?: string;
  union_id?: string;
  display_name?: string;
  username?: string;
  follower_count?: number;
  likes_count?: number;
  video_count?: number;
}

interface TikTokVideoItem {
  id?: string;
  create_time?: number;
  title?: string;
  video_description?: string;
  cover_image_url?: string;
  share_url?: string;
  duration?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
}

interface TikTokApiEnvelope<T> {
  data?: T;
  error?: {
    code?: string;
    message?: string;
    log_id?: string;
  };
}

function redactSecrets(message: string, secrets: string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

function assertTikTokOk<T>(res: TikTokApiEnvelope<T>, context: string): T {
  const errCode = res.error?.code;
  if (errCode && errCode !== 'ok') {
    throw new Error(`TikTok Display API ${context} failed (${errCode}): ${res.error?.message || 'Unknown error'}`);
  }
  return (res.data || {}) as T;
}

function unixSecondsToIsoDate(sec: number): string {
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

async function resolveTikTokOrganicAccessToken(
  credentials: Record<string, unknown>,
  oauthConfig: { clientKey?: string; clientSecret?: string } | undefined,
  hooks: TokenRefreshHooks
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  const accessToken = String(credentials.accessToken || '').trim();
  const refreshToken = String(credentials.refreshToken || '').trim();
  const expiresAt = Number(credentials.expiresAt || 0);
  const clientKey = String(oauthConfig?.clientKey || '').trim();
  const clientSecret = String(oauthConfig?.clientSecret || '').trim();

  // Reuse cached access token if it is valid for at least 5 more minutes
  const needsRefresh = !accessToken || (expiresAt > 0 && Date.now() >= expiresAt - 5 * 60_000);
  if (!needsRefresh && accessToken) {
    return { accessToken };
  }

  if (refreshToken && clientKey && clientSecret) {
    return runLockedTokenRefresh(credentials, hooks, async (latestCreds) => {
      const latestAccess = String(latestCreds.accessToken || '').trim();
      const latestExpiresAt = Number(latestCreds.expiresAt || 0);
      if (latestAccess && latestExpiresAt > Date.now() + 5 * 60_000) {
        return { accessToken: latestAccess };
      }

      const latestRefresh = String(latestCreds.refreshToken || refreshToken).trim();
      const body = new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: latestRefresh,
      });

      let tokenRes: TikTokTokenResponse;
      try {
        tokenRes = await fetchJsonWithRetry<TikTokTokenResponse>(`${TIKTOK_API_BASE}/oauth/token/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, [clientSecret, latestRefresh]));
      }

      if (!tokenRes.access_token) {
        throw new Error(
          redactSecrets(
            `TikTok Organic token refresh failed: ${tokenRes.error_description || tokenRes.error || 'no access_token returned'}`,
            [clientSecret, latestRefresh]
          )
        );
      }

      const nextExpiresAt = tokenRes.expires_in ? Date.now() + Number(tokenRes.expires_in) * 1000 : 0;
      const updatedCredentials: Record<string, unknown> = {
        ...latestCreds,
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || latestRefresh,
        expiresAt: nextExpiresAt,
      };
      return { accessToken: tokenRes.access_token, updatedCredentials };
    });
  }

  if (!accessToken) {
    throw new Error('TikTok Organic requires OAuth sign-in or a TikTok Display API v2 Access Token.');
  }
  return { accessToken };
}

async function fetchTikTokUserInfo(accessToken: string): Promise<TikTokUserInfo> {
  const url = `${TIKTOK_API_BASE}/user/info/?fields=${encodeURIComponent(USER_INFO_FIELDS)}`;
  const res = await fetchJsonWithRetry<TikTokApiEnvelope<{ user?: TikTokUserInfo }>>(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = assertTikTokOk(res, 'user/info');
  return data.user || {};
}

export const tiktokOrganicConnector: ConnectorAdapter = {
  id: 'tiktok_organic',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientKey = String(config.oauth.tiktokOrganic?.clientKey || '').trim();
    if (!clientKey) {
      throw new Error(
        'TIKTOK_ORGANIC_CLIENT_KEY (or TIKTOK_CLIENT_KEY) is not configured in environment variables.'
      );
    }
    const params = new URLSearchParams({
      client_key: clientKey,
      response_type: 'code',
      scope: TIKTOK_ORGANIC_SCOPES,
      redirect_uri: redirectUri,
      state,
    });
    return `${TIKTOK_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const clientKey = String(config.oauth.tiktokOrganic?.clientKey || '').trim();
    const clientSecret = String(config.oauth.tiktokOrganic?.clientSecret || '').trim();
    if (!clientKey || !clientSecret) {
      throw new Error(
        'TIKTOK_ORGANIC_CLIENT_KEY and TIKTOK_ORGANIC_CLIENT_SECRET (or TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET) must be set.'
      );
    }

    const body = new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });

    let tokenRes: TikTokTokenResponse;
    try {
      tokenRes = await fetchJsonWithRetry<TikTokTokenResponse>(`${TIKTOK_API_BASE}/oauth/token/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(redactSecrets(msg, [clientSecret, code]));
    }

    if (!tokenRes.access_token) {
      throw new Error(
        redactSecrets(
          `TikTok Organic OAuth exchange failed: ${tokenRes.error_description || tokenRes.error || 'missing access_token'}`,
          [clientSecret, code]
        )
      );
    }

    let openId = tokenRes.open_id || null;
    let displayName: string | null = null;
    let username: string | null = null;
    try {
      const user = await fetchTikTokUserInfo(tokenRes.access_token);
      openId = user.open_id || openId;
      username = user.username ? `@${user.username.replace(/^@/, '')}` : null;
      displayName = user.display_name || username;
    } catch (err) {
      console.warn('[tiktok_organic] Profile lookup skipped:', err instanceof Error ? err.message : String(err));
    }

    const expiresAt = tokenRes.expires_in ? Date.now() + Number(tokenRes.expires_in) * 1000 : 0;

    return {
      name: displayName ? `TikTok Organic: ${displayName}` : 'TikTok Organic',
      accountId: openId,
      accountName: displayName || openId,
      currency: 'USD',
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt,
        accountId: openId || '',
        username: username || '',
      },
    };
  },

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    const { accessToken } = await resolveTikTokOrganicAccessToken(
      connection.credentials,
      config.oauth.tiktokOrganic,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    const user = await fetchTikTokUserInfo(accessToken);
    const id = String(user.open_id || connection.accountId || 'tiktok_profile');
    const handle = user.username ? `@${user.username.replace(/^@/, '')}` : '';
    const name = user.display_name || handle || id;
    return [
      {
        id,
        name,
        currency: 'USD',
        extra:
          user.follower_count !== undefined
            ? `${handle ? `${handle} · ` : ''}${Number(user.follower_count).toLocaleString('en-US')} followers`
            : handle || 'TikTok Account',
      },
    ];
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
    }

    const tokenResult = await resolveTikTokOrganicAccessToken(
      connection.credentials,
      config.oauth.tiktokOrganic,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    const accessToken = tokenResult.accessToken;
    const authHeaders = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };

    let profile: TikTokUserInfo = {};
    try {
      profile = await fetchTikTokUserInfo(accessToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(redactSecrets(msg, [accessToken]));
    }

    const accountId = String(
      profile.open_id || connection.credentials.accountId || connection.accountId || 'tiktok_profile'
    );
    const handle = profile.username ? `@${profile.username.replace(/^@/, '')}` : '';
    const accountName = connection.accountName || profile.display_name || handle || `TikTok ${accountId}`;
    const currency = connection.currency || 'USD';
    const followerCount = Math.max(0, Math.round(Number(profile.follower_count || 0)));

    // Paginate video list (TikTok returns videos in reverse chronological order)
    const videosInRange: Array<{ date: string; video: TikTokVideoItem }> = [];
    let cursor: number | undefined;

    for (let page = 0; page < MAX_VIDEO_PAGES; page++) {
      const reqBody: Record<string, unknown> = { max_count: 20 };
      if (cursor !== undefined) reqBody.cursor = cursor;

      let res: TikTokApiEnvelope<{
        videos?: TikTokVideoItem[];
        cursor?: number;
        has_more?: boolean;
      }>;
      try {
        res = await fetchJsonWithRetry(
          `${TIKTOK_API_BASE}/video/list/?fields=${encodeURIComponent(VIDEO_LIST_FIELDS)}`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify(reqBody),
          }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, [accessToken]));
      }

      const data = assertTikTokOk(res, 'video/list');
      const videos = data.videos || [];
      if (videos.length === 0) break;

      let oldestDateInPage = '';
      for (const v of videos) {
        const pubDate = v.create_time ? unixSecondsToIsoDate(Number(v.create_time)) : '';
        if (!pubDate) continue;
        if (!oldestDateInPage || pubDate < oldestDateInPage) oldestDateInPage = pubDate;
        if (pubDate >= dateFrom && pubDate <= dateTo) {
          videosInRange.push({ date: pubDate, video: v });
        }
      }

      if (!data.has_more || !data.cursor) break;
      // Stop paging once we have moved past dateFrom
      if (oldestDateInPage && oldestDateInPage < dateFrom) break;
      cursor = data.cursor;
    }

    // Aggregate videos by publish date
    const dailyBuckets = new Map<
      string,
      {
        views: number;
        likes: number;
        comments: number;
        shares: number;
        videoCount: number;
      }
    >();

    for (const { date, video } of videosInRange) {
      const entry = dailyBuckets.get(date) || { views: 0, likes: 0, comments: 0, shares: 0, videoCount: 0 };
      entry.views += Math.max(0, Math.round(Number(video.view_count || 0)));
      entry.likes += Math.max(0, Math.round(Number(video.like_count || 0)));
      entry.comments += Math.max(0, Math.round(Number(video.comment_count || 0)));
      entry.shares += Math.max(0, Math.round(Number(video.share_count || 0)));
      entry.videoCount += 1;
      dailyBuckets.set(date, entry);
    }

    // If no videos were published inside [dateFrom, dateTo], still emit a single snapshot row on dateTo
    // so profile followers and account health are visible in dashboards.
    if (dailyBuckets.size === 0 && (followerCount > 0 || Number(profile.video_count || 0) > 0)) {
      dailyBuckets.set(dateTo, { views: 0, likes: 0, comments: 0, shares: 0, videoCount: 0 });
    }

    const sortedDates = Array.from(dailyBuckets.keys()).sort();
    const latestDate = sortedDates[sortedDates.length - 1];

    const rows: NormalizedMetricRow[] = sortedDates.map((date) => {
      const b = dailyBuckets.get(date)!;
      const engagements = b.likes + b.comments + b.shares;
      return {
        source: 'tiktok_organic',
        connectionId: connection.id,
        accountId,
        accountName,
        date,
        campaignId: `tt_org_${accountId}`,
        campaign: accountName,
        adgroupId: 'profile_videos',
        adgroupName: 'TikTok Organic Videos',
        adId: '',
        adName: '',
        channel: 'Organic Social',
        currency,
        impressions: b.views,
        videoViews: b.views,
        videoThruplays: b.views,
        reactions: b.likes,
        comments: b.comments,
        shares: b.shares,
        engagements,
        follows: date === latestDate ? followerCount : 0,
        clicks: 0,
        spend: 0,
        conversions: 0,
        revenue: 0,
        sessions: 0,
        users: 0,
        pageviews: b.views,
        leads: 0,
        raw: {
          handle,
          followerCount,
          totalProfileLikes: Number(profile.likes_count || 0),
          totalProfileVideos: Number(profile.video_count || 0),
          videosPublished: b.videoCount,
        },
      };
    });

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      for (const { date, video } of videosInRange) {
        const videoId = String(video.id || '').trim();
        if (!videoId) continue;
        const views = Math.max(0, Math.round(Number(video.view_count || 0)));
        const likes = Math.max(0, Math.round(Number(video.like_count || 0)));
        const comments = Math.max(0, Math.round(Number(video.comment_count || 0)));
        const shares = Math.max(0, Math.round(Number(video.share_count || 0)));
        const label =
          String(video.title || video.video_description || '').trim().slice(0, 140) || `TikTok Video ${videoId}`;

        breakdowns.push({
          source: 'tiktok_organic',
          connectionId: connection.id,
          accountId,
          accountName,
          date,
          breakdownType: 'content',
          dimension1: label,
          dimension2: video.share_url || '',
          thumbnailUrl: video.cover_image_url || '',
          campaignId: `tt_vid_${videoId}`,
          campaign: 'TikTok Video',
          currency,
          impressions: views,
          clicks: likes + comments + shares,
          spend: 0,
          conversions: 0,
          revenue: 0,
          videoViews: views,
          engagements: likes + comments + shares,
          reactions: likes,
          comments,
          shares,
        });
      }
    }

    return {
      rows,
      breakdowns,
      replacesDateRange: true,
      updatedCredentials: tokenResult.updatedCredentials,
    };
  },
};
