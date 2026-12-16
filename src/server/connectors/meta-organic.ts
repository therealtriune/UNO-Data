import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const META_GRAPH = 'https://graph.facebook.com/v21.0';

interface MetaPageItem {
  id: string;
  name?: string;
  access_token?: string;
  fan_count?: number;
  instagram_business_account?: {
    id: string;
    username?: string;
    name?: string;
    followers_count?: number;
  };
}

interface InsightValuePoint {
  value: number | Record<string, number>;
  end_time?: string;
}

interface InsightMetricSeries {
  name: string;
  values?: InsightValuePoint[];
  total_value?: { value?: number };
}

function numericInsight(v: number | Record<string, number> | undefined): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v && typeof v === 'object') {
    return Object.values(v).reduce((s, n) => s + (Number(n) || 0), 0);
  }
  return 0;
}

export const metaOrganicConnector: ConnectorAdapter = {
  id: 'meta_organic',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.meta.clientId;
    if (!clientId) throw new Error('META_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: 'pages_show_list,pages_read_engagement,read_insights,instagram_basic,instagram_manage_insights',
      response_type: 'code',
    });
    return `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.meta;
    if (!clientId || !clientSecret) {
      throw new Error('META_CLIENT_ID and META_CLIENT_SECRET must be set.');
    }

    const tokenUrl = new URL(`${META_GRAPH}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', clientId);
    tokenUrl.searchParams.set('client_secret', clientSecret);
    tokenUrl.searchParams.set('redirect_uri', redirectUri);
    tokenUrl.searchParams.set('code', code);

    const shortToken = await fetchJsonWithRetry<{ access_token: string }>(tokenUrl.toString());

    const longUrl = new URL(`${META_GRAPH}/oauth/access_token`);
    longUrl.searchParams.set('grant_type', 'fb_exchange_token');
    longUrl.searchParams.set('client_id', clientId);
    longUrl.searchParams.set('client_secret', clientSecret);
    longUrl.searchParams.set('fb_exchange_token', shortToken.access_token);

    let accessToken = shortToken.access_token;
    let expiresIn = 5184000;
    try {
      const longToken = await fetchJsonWithRetry<{ access_token: string; expires_in?: number }>(longUrl.toString());
      accessToken = longToken.access_token;
      expiresIn = longToken.expires_in || expiresIn;
    } catch {
      // Fallback to short-lived token
    }

    let accountId: string | null = null;
    let accountName: string | null = null;
    let pageAccessToken: string | undefined;
    let igBusinessId: string | undefined;

    try {
      const pagesUrl = new URL(`${META_GRAPH}/me/accounts`);
      pagesUrl.searchParams.set('fields', 'id,name,access_token,instagram_business_account{id,username,name}');
      pagesUrl.searchParams.set('limit', '50');
      pagesUrl.searchParams.set('access_token', accessToken);
      const pages = await fetchJsonWithRetry<{ data?: MetaPageItem[] }>(pagesUrl.toString());
      const first = pages.data?.[0];
      if (first) {
        accountId = first.id;
        accountName = first.instagram_business_account?.username
          ? `${first.name || first.id} (@${first.instagram_business_account.username})`
          : first.name || `Page ${first.id}`;
        pageAccessToken = first.access_token;
        igBusinessId = first.instagram_business_account?.id;
      }
    } catch {
      // User can pick via Configure
    }

    return {
      name: accountName ? `Meta Organic: ${accountName}` : 'Instagram & Facebook Organic',
      accountId,
      accountName,
      currency: 'USD',
      credentials: {
        accessToken,
        pageAccessToken: pageAccessToken || '',
        pageId: accountId || '',
        igBusinessId: igBusinessId || '',
        expiresAt: Date.now() + expiresIn * 1000,
      },
    };
  },

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const accessToken = String(connection.credentials.accessToken || '');
    if (!accessToken) throw new Error('No Meta access token stored on this connection.');

    const url = new URL(`${META_GRAPH}/me/accounts`);
    url.searchParams.set('fields', 'id,name,instagram_business_account{id,username,name}');
    url.searchParams.set('limit', '100');
    url.searchParams.set('access_token', accessToken);

    const res = await fetchJsonWithRetry<{ data?: MetaPageItem[] }>(url.toString());
    const out: Array<{ id: string; name: string; extra?: string }> = [];
    for (const p of res.data || []) {
      const ig = p.instagram_business_account;
      out.push({
        id: p.id,
        name: ig?.username ? `${p.name || p.id} (@${ig.username})` : p.name || `Page ${p.id}`,
        extra: ig ? `FB Page + IG @${ig.username || ig.id}` : 'Facebook Page',
      });
    }
    return out;
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const userToken = String(connection.credentials.accessToken || '');
    const pageId = String(connection.credentials.pageId || connection.credentials.accountId || connection.accountId || '').trim();
    if (!userToken || !pageId) {
      throw new Error('Instagram & Facebook Organic requires a Meta access token and Page ID.');
    }

    // Resolve fresh Page Access Token + linked Instagram Business Account ID
    let pageToken = String(connection.credentials.pageAccessToken || '') || userToken;
    let igId = String(connection.credentials.igBusinessId || '').trim();
    let pageName = connection.accountName || `Page ${pageId}`;
    let igLabel = 'Instagram Organic';

    try {
      const metaUrl = new URL(`${META_GRAPH}/${encodeURIComponent(pageId)}`);
      metaUrl.searchParams.set('fields', 'id,name,access_token,instagram_business_account{id,username,name}');
      metaUrl.searchParams.set('access_token', userToken);
      const metaInfo = await fetchJsonWithRetry<MetaPageItem>(metaUrl.toString());
      if (metaInfo.access_token) pageToken = metaInfo.access_token;
      if (metaInfo.name && !connection.accountName) pageName = metaInfo.name;
      if (metaInfo.instagram_business_account?.id) {
        igId = metaInfo.instagram_business_account.id;
        igLabel = metaInfo.instagram_business_account.username
          ? `Instagram (@${metaInfo.instagram_business_account.username})`
          : 'Instagram Organic';
      }
    } catch {
      // Continue with stored tokens
    }

    const sinceUnix = Math.floor(new Date(`${dateFrom}T00:00:00Z`).getTime() / 1000);
    const untilUnix = Math.floor(new Date(`${dateTo}T23:59:59Z`).getTime() / 1000);
    const rows: NormalizedMetricRow[] = [];

    // 1. Facebook Page Daily Insights
    try {
      const fbUrl = new URL(`${META_GRAPH}/${encodeURIComponent(pageId)}/insights`);
      fbUrl.searchParams.set(
        'metric',
        'page_impressions,page_impressions_unique,page_post_engagements,page_fan_adds_unique,page_views_total,page_video_views'
      );
      fbUrl.searchParams.set('period', 'day');
      fbUrl.searchParams.set('since', String(sinceUnix));
      fbUrl.searchParams.set('until', String(untilUnix));
      fbUrl.searchParams.set('access_token', pageToken);

      const fbRes = await fetchJsonWithRetry<{ data?: InsightMetricSeries[] }>(fbUrl.toString());
      const byDate = new Map<string, Record<string, number>>();
      for (const series of fbRes.data || []) {
        for (const pt of series.values || []) {
          const dt = pt.end_time ? pt.end_time.slice(0, 10) : dateTo;
          const bucket = byDate.get(dt) || {};
          bucket[series.name] = numericInsight(pt.value);
          byDate.set(dt, bucket);
        }
      }

      for (const [date, m] of byDate.entries()) {
        if (date < dateFrom || date > dateTo) continue;
        rows.push({
          source: 'meta_organic',
          connectionId: connection.id,
          accountId: pageId,
          accountName: pageName,
          date,
          campaignId: `fb_page_${pageId}`,
          campaign: 'Facebook Page Organic',
          adgroupId: 'facebook',
          adgroupName: 'Facebook Organic',
          adId: '',
          adName: '',
          channel: 'Organic Social',
          currency: connection.currency || 'USD',
          impressions: Math.round(m.page_impressions || 0),
          reach: Math.round(m.page_impressions_unique || 0),
          engagements: Math.round(m.page_post_engagements || 0),
          follows: Math.round(m.page_fan_adds_unique || 0),
          pageviews: Math.round(m.page_views_total || 0),
          videoViews: Math.round(m.page_video_views || 0),
          clicks: 0,
          spend: 0,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: 0,
          leads: 0,
          raw: { platform: 'facebook', metrics: m },
        });
      }
    } catch (err) {
      console.warn('[meta_organic] Facebook Page insights skipped:', err instanceof Error ? err.message : String(err));
    }

    // 2. Instagram Business Account Daily Insights (when linked)
    if (igId) {
      try {
        const igUrl = new URL(`${META_GRAPH}/${encodeURIComponent(igId)}/insights`);
        igUrl.searchParams.set('metric', 'reach,follower_count,profile_views,website_clicks,accounts_engaged,total_interactions');
        igUrl.searchParams.set('period', 'day');
        igUrl.searchParams.set('since', String(sinceUnix));
        igUrl.searchParams.set('until', String(untilUnix));
        igUrl.searchParams.set('access_token', pageToken);

        const igRes = await fetchJsonWithRetry<{ data?: InsightMetricSeries[] }>(igUrl.toString());
        const byDate = new Map<string, Record<string, number>>();
        for (const series of igRes.data || []) {
          for (const pt of series.values || []) {
            const dt = pt.end_time ? pt.end_time.slice(0, 10) : dateTo;
            const bucket = byDate.get(dt) || {};
            bucket[series.name] = numericInsight(pt.value);
            byDate.set(dt, bucket);
          }
        }

        for (const [date, m] of byDate.entries()) {
          if (date < dateFrom || date > dateTo) continue;
          const reach = Math.round(m.reach || 0);
          rows.push({
            source: 'meta_organic',
            connectionId: connection.id,
            accountId: pageId,
            accountName: pageName,
            date,
            campaignId: `ig_acct_${igId}`,
            campaign: igLabel,
            adgroupId: 'instagram',
            adgroupName: 'Instagram Organic',
            adId: '',
            adName: '',
            channel: 'Organic Social',
            currency: connection.currency || 'USD',
            impressions: Math.round(m.impressions || reach),
            reach,
            engagements: Math.round(m.total_interactions || m.accounts_engaged || 0),
            follows: Math.round(m.follower_count || 0),
            clicks: Math.round(m.website_clicks || 0),
            linkClicks: Math.round(m.website_clicks || 0),
            companyPageClicks: Math.round(m.profile_views || 0),
            pageviews: Math.round(m.profile_views || 0),
            spend: 0,
            conversions: 0,
            revenue: 0,
            sessions: 0,
            users: 0,
            leads: 0,
            raw: { platform: 'instagram', metrics: m },
          });
        }
      } catch (err) {
        console.warn('[meta_organic] Instagram insights skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    return { rows };
  },
};
