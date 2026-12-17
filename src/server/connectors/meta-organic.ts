import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
  mapWithConcurrency,
} from './base.js';

const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION?.trim() || 'v22.0';
const META_GRAPH = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

interface MetaPageItem {
  id: string;
  name?: string;
  access_token?: string;
  fan_count?: number;
  businessName?: string;
  instagram_business_account?: {
    id: string;
    username?: string;
    name?: string;
    followers_count?: number;
  };
}

interface MetaPagedResponse<T> {
  data?: T[];
  paging?: { next?: string };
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

async function fetchAllMetaPages<T>(initialUrl: string, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  let nextUrl: string | undefined = initialUrl;
  let pageCount = 0;

  while (nextUrl && pageCount < maxPages) {
    const res: MetaPagedResponse<T> = await fetchJsonWithRetry<MetaPagedResponse<T>>(nextUrl);
    if (Array.isArray(res.data)) {
      out.push(...res.data);
    }
    nextUrl = res.paging?.next;
    pageCount += 1;
  }

  return out;
}

async function discoverAllMetaPages(accessToken: string): Promise<MetaPageItem[]> {
  const pageFields = 'id,name,access_token,instagram_business_account{id,username,name}';
  const byId = new Map<string, MetaPageItem>();

  const upsert = (item: MetaPageItem, businessName?: string) => {
    if (!item?.id) return;
    const existing = byId.get(item.id);
    byId.set(item.id, {
      ...existing,
      ...item,
      name: item.name || existing?.name,
      access_token: item.access_token || existing?.access_token,
      businessName: businessName || existing?.businessName,
      instagram_business_account: item.instagram_business_account || existing?.instagram_business_account,
    });
  };

  // 1. Direct user Pages (/me/accounts) with full pagination
  try {
    const meUrl = new URL(`${META_GRAPH}/me/accounts`);
    meUrl.searchParams.set('fields', pageFields);
    meUrl.searchParams.set('limit', '100');
    meUrl.searchParams.set('access_token', accessToken);
    const directPages = await fetchAllMetaPages<MetaPageItem>(meUrl.toString());
    for (const p of directPages) upsert(p);
  } catch (err) {
    console.warn('[meta_organic] /me/accounts failed:', err instanceof Error ? err.message : String(err));
  }

  // 2. Agency Business Manager Portfolios (/me/businesses -> owned_pages & client_pages)
  try {
    const bizUrl = new URL(`${META_GRAPH}/me/businesses`);
    bizUrl.searchParams.set('fields', 'id,name');
    bizUrl.searchParams.set('limit', '100');
    bizUrl.searchParams.set('access_token', accessToken);
    const businesses = await fetchAllMetaPages<{ id: string; name?: string }>(bizUrl.toString(), 5);

    for (const biz of businesses) {
      for (const edge of ['owned_pages', 'client_pages'] as const) {
        try {
          const edgeUrl = new URL(`${META_GRAPH}/${encodeURIComponent(biz.id)}/${edge}`);
          edgeUrl.searchParams.set('fields', pageFields);
          edgeUrl.searchParams.set('limit', '100');
          edgeUrl.searchParams.set('access_token', accessToken);
          const bizPages = await fetchAllMetaPages<MetaPageItem>(edgeUrl.toString(), 10);
          for (const p of bizPages) upsert(p, biz.name);
        } catch {
          // Some Business roles allow owned_pages but not client_pages (or vice versa)
        }
      }
    }
  } catch {
    // Token may not have business_management granted yet
  }

  return Array.from(byId.values()).sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
}

async function fetchInsightSeriesResilient(params: {
  nodeId: string;
  metrics: string[];
  sinceUnix: number;
  untilUnix: number;
  accessToken: string;
  metricType?: 'time_series' | 'total_value';
}): Promise<InsightMetricSeries[]> {
  const buildUrl = (metricList: string[]) => {
    const url = new URL(`${META_GRAPH}/${encodeURIComponent(params.nodeId)}/insights`);
    url.searchParams.set('metric', metricList.join(','));
    url.searchParams.set('period', 'day');
    if (params.metricType) url.searchParams.set('metric_type', params.metricType);
    url.searchParams.set('since', String(params.sinceUnix));
    url.searchParams.set('until', String(params.untilUnix));
    url.searchParams.set('access_token', params.accessToken);
    return url.toString();
  };

  try {
    const res = await fetchJsonWithRetry<{ data?: InsightMetricSeries[] }>(buildUrl(params.metrics), {}, 1);
    return res.data || [];
  } catch {
    // Fallback to querying individually so one deprecated or unsupported metric doesn't block all others
    const combined: InsightMetricSeries[] = [];
    for (const metric of params.metrics) {
      try {
        const res = await fetchJsonWithRetry<{ data?: InsightMetricSeries[] }>(buildUrl([metric]), {}, 0);
        if (Array.isArray(res.data)) combined.push(...res.data);
      } catch {
        // Skip unsupported metric for this account/version
      }
    }
    return combined;
  }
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
      scope: 'pages_show_list,pages_read_engagement,read_insights,instagram_basic,instagram_manage_insights,business_management',
      auth_type: 'rerequest',
      response_type: 'code',
    });
    return `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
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
      const pages = await discoverAllMetaPages(accessToken);
      const first = pages[0];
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

    const pages = await discoverAllMetaPages(accessToken);
    return pages.map((p) => {
      const ig = p.instagram_business_account;
      const parts: string[] = [];
      if (ig) parts.push(`FB Page + IG @${ig.username || ig.id}`);
      else parts.push('Facebook Page');
      if (p.businessName) parts.push(p.businessName);
      return {
        id: p.id,
        name: ig?.username ? `${p.name || p.id} (@${ig.username})` : p.name || `Page ${p.id}`,
        extra: parts.join(' | '),
      };
    });
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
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

    // 1. Facebook Page Daily Insights (resilient across v21+ metric updates)
    try {
      const fbSeries = await fetchInsightSeriesResilient({
        nodeId: pageId,
        metrics: [
          'page_media_view',
          'page_impressions_unique',
          'page_post_engagements',
          'page_daily_follows_unique',
          'page_views_total',
          'page_video_views',
        ],
        sinceUnix,
        untilUnix,
        accessToken: pageToken,
      });

      const byDate = new Map<string, Record<string, number>>();
      for (const series of fbSeries) {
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
          impressions: Math.round(m.page_media_view || m.page_impressions || m.page_impressions_unique || 0),
          reach: Math.round(m.page_impressions_unique || 0),
          engagements: Math.round(m.page_post_engagements || 0),
          follows: Math.round(m.page_daily_follows_unique || m.page_fan_adds_unique || 0),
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
        const igSeries = await fetchInsightSeriesResilient({
          nodeId: igId,
          metrics: ['reach', 'follower_count', 'views', 'accounts_engaged', 'total_interactions', 'profile_views', 'website_clicks'],
          sinceUnix,
          untilUnix,
          accessToken: pageToken,
          metricType: 'time_series',
        });

        const byDate = new Map<string, Record<string, number>>();
        for (const series of igSeries) {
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
            impressions: Math.round(m.views || reach),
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

    // 3. Audience Geo, Demographics & Individual Posts Performance (parallelized with bounded concurrency)
    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const currency = connection.currency || 'USD';

      const fetchIgDemo = async (
        breakdown: 'country' | 'age,gender',
        bdType: 'geo' | 'age_gender'
      ): Promise<boolean> => {
        if (!igId) return false;
        const metricAttempts: Array<{ metric: string; timeframe?: string }> = [
          { metric: 'reached_audience_demographics', timeframe: 'this_month' },
          { metric: 'engaged_audience_demographics', timeframe: 'this_month' },
          { metric: 'follower_demographics' },
        ];

        for (const attempt of metricAttempts) {
          try {
            const url = new URL(`${META_GRAPH}/${encodeURIComponent(igId)}/insights`);
            url.searchParams.set('metric', attempt.metric);
            url.searchParams.set('period', 'lifetime');
            url.searchParams.set('metric_type', 'total_value');
            url.searchParams.set('breakdown', breakdown);
            if (attempt.timeframe) url.searchParams.set('timeframe', attempt.timeframe);
            url.searchParams.set('access_token', pageToken);

            const res = await fetchJsonWithRetry<{
              data?: Array<{
                total_value?: {
                  breakdowns?: Array<{
                    results?: Array<{ dimension_values?: string[]; value?: number }>;
                  }>;
                };
              }>;
            }>(url.toString(), {}, 0, 15_000);

            const results = res.data?.[0]?.total_value?.breakdowns?.[0]?.results || [];
            if (results.length === 0) continue;

            for (const item of results) {
              const vals = item.dimension_values || [];
              const val = Math.round(Number(item.value || 0));
              if (val <= 0 || vals.length === 0) continue;
              const d1 = bdType === 'geo' ? String(vals[0] || '').trim().toUpperCase() : String(vals[0] || '').trim();
              const d2 = bdType === 'age_gender' ? String(vals[1] || '').trim().toLowerCase() : '';
              if (!d1) continue;
              breakdowns.push({
                source: 'meta_organic',
                connectionId: connection.id,
                accountId: pageId,
                accountName: pageName,
                date: dateTo,
                breakdownType: bdType,
                dimension1: d1,
                dimension2: d2 === 'm' ? 'male' : d2 === 'f' ? 'female' : d2,
                campaignId: `ig_${igId}_${bdType}_agg`,
                campaign: igLabel,
                currency,
                impressions: val,
                reach: val,
                users: val,
              });
            }
            return true;
          } catch {
            // Try next demographic metric
          }
        }
        return false;
      };

      const fetchFbGeo = async () => {
        const fbGeoMetrics = ['page_follows_country', 'page_fans_country'];
        for (const fbMetric of fbGeoMetrics) {
          try {
            const url = new URL(`${META_GRAPH}/${encodeURIComponent(pageId)}/insights`);
            url.searchParams.set('metric', fbMetric);
            url.searchParams.set('period', 'lifetime');
            url.searchParams.set('access_token', pageToken);
            const res = await fetchJsonWithRetry<{ data?: InsightMetricSeries[] }>(url.toString(), {}, 0, 15_000);
            const values = res.data?.[0]?.values || [];
            const latest = values[values.length - 1]?.value;
            if (latest && typeof latest === 'object') {
              const entries = Object.entries(latest);
              if (entries.length > 0) {
                for (const [countryRaw, countRaw] of entries) {
                  const country = String(countryRaw || '').trim().toUpperCase();
                  const val = Math.round(Number(countRaw || 0));
                  if (!country || val <= 0) continue;
                  breakdowns.push({
                    source: 'meta_organic',
                    connectionId: connection.id,
                    accountId: pageId,
                    accountName: pageName,
                    date: dateTo,
                    breakdownType: 'geo',
                    dimension1: country,
                    dimension2: '',
                    campaignId: `fb_${pageId}_geo_agg`,
                    campaign: 'Facebook Page Organic',
                    currency,
                    impressions: val,
                    reach: val,
                    users: val,
                  });
                }
                break;
              }
            }
          } catch {
            // Try next FB country metric
          }
        }
      };

      const fetchIgPosts = async () => {
        if (!igId) return;
        try {
          const mediaUrl = new URL(`${META_GRAPH}/${encodeURIComponent(igId)}/media`);
          mediaUrl.searchParams.set(
            'fields',
            'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count'
          );
          mediaUrl.searchParams.set('limit', '100');
          mediaUrl.searchParams.set('access_token', pageToken);
          const mediaRes = await fetchJsonWithRetry<{
            data?: Array<{
              id: string;
              caption?: string;
              media_type?: string;
              media_product_type?: string;
              media_url?: string;
              thumbnail_url?: string;
              permalink?: string;
              timestamp?: string;
              like_count?: number;
              comments_count?: number;
            }>;
          }>(mediaUrl.toString(), {}, 0, 15_000);

          const items = (mediaRes.data || []).slice(0, 100);
          await mapWithConcurrency(items, 6, async (item) => {
            let views = 0;
            let reach = 0;
            let shares = 0;
            let saved = 0;
            let totalInteractions = 0;

            try {
              const insUrl = new URL(`${META_GRAPH}/${encodeURIComponent(item.id)}/insights`);
              insUrl.searchParams.set('metric', 'views,reach,saved,shares,total_interactions');
              insUrl.searchParams.set('access_token', pageToken);
              const insRes = await fetchJsonWithRetry<{
                data?: Array<{ name: string; values?: Array<{ value?: number }> }>;
              }>(insUrl.toString(), {}, 0, 12_000);
              for (const m of insRes.data || []) {
                const v = Math.round(Number(m.values?.[0]?.value || 0));
                if (m.name === 'views') views = v;
                else if (m.name === 'reach') reach = v;
                else if (m.name === 'shares') shares = v;
                else if (m.name === 'saved') saved = v;
                else if (m.name === 'total_interactions') totalInteractions = v;
              }
            } catch {
              try {
                const insUrl = new URL(`${META_GRAPH}/${encodeURIComponent(item.id)}/insights`);
                insUrl.searchParams.set('metric', 'reach,saved,shares');
                insUrl.searchParams.set('access_token', pageToken);
                const insRes = await fetchJsonWithRetry<{
                  data?: Array<{ name: string; values?: Array<{ value?: number }> }>;
                }>(insUrl.toString(), {}, 0, 12_000);
                for (const m of insRes.data || []) {
                  const v = Math.round(Number(m.values?.[0]?.value || 0));
                  if (m.name === 'reach') reach = v;
                  else if (m.name === 'shares') shares = v;
                  else if (m.name === 'saved') saved = v;
                }
              } catch {
                // Keep direct like_count & comments_count from media object
              }
            }

            const likes = Math.round(Number(item.like_count || 0));
            const comments = Math.round(Number(item.comments_count || 0));
            const engagements = Math.max(totalInteractions, likes + comments + shares + saved);
            const impressions = Math.max(views, reach);
            const rawCaption = (item.caption || '').replace(/\s+/g, ' ').trim();
            const isReel = item.media_product_type === 'REELS' || item.media_type === 'VIDEO';
            const formatLabel = isReel
              ? 'Instagram Reel'
              : item.media_type === 'CAROUSEL_ALBUM'
              ? 'Instagram Carousel'
              : 'Instagram Post';
            const pubDate = item.timestamp ? item.timestamp.slice(0, 10) : dateTo;
            const rowDate = pubDate >= dateFrom && pubDate <= dateTo ? pubDate : dateTo;
            const title = rawCaption ? rawCaption.slice(0, 140) : `${formatLabel} (${pubDate})`;
            const igThumb = item.thumbnail_url || (item.media_type !== 'VIDEO' ? item.media_url : '') || '';

            breakdowns.push({
              source: 'meta_organic',
              connectionId: connection.id,
              accountId: pageId,
              accountName: pageName,
              date: rowDate,
              breakdownType: 'content',
              dimension1: title,
              dimension2: item.permalink || '',
              thumbnailUrl: igThumb,
              campaignId: `ig_${igId}_content_agg`,
              campaign: formatLabel,
              currency,
              impressions,
              reach,
              videoViews: isReel ? views : 0,
              engagements,
              reactions: likes,
              comments,
              shares,
              clicks: engagements,
              users: reach,
            });
          });
        } catch (err) {
          console.warn(
            '[meta_organic] Instagram post breakdown skipped:',
            err instanceof Error ? err.message : String(err)
          );
        }
      };

      const fetchFbPosts = async () => {
        try {
          type FbPostItem = {
            id: string;
            message?: string;
            story?: string;
            full_picture?: string;
            created_time?: string;
            permalink_url?: string;
            shares?: { count?: number };
            reactions?: { summary?: { total_count?: number } };
            comments?: { summary?: { total_count?: number } };
          };

          let fbPosts: FbPostItem[] = [];
          const endpoints = [
            {
              path: `${META_GRAPH}/${encodeURIComponent(pageId)}/posts`,
              fields:
                'id,message,story,full_picture,created_time,permalink_url,shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)',
            },
            {
              path: `${META_GRAPH}/${encodeURIComponent(pageId)}/published_posts`,
              fields: 'id,message,story,full_picture,created_time,permalink_url,shares',
            },
            {
              path: `${META_GRAPH}/${encodeURIComponent(pageId)}/posts`,
              fields: 'id,message,story,full_picture,created_time,permalink_url',
            },
          ];

          for (const ep of endpoints) {
            try {
              const postsUrl = new URL(ep.path);
              postsUrl.searchParams.set('fields', ep.fields);
              postsUrl.searchParams.set('limit', '100');
              postsUrl.searchParams.set('access_token', pageToken);
              const postsRes = await fetchJsonWithRetry<{ data?: FbPostItem[] }>(
                postsUrl.toString(),
                {},
                0,
                15_000
              );
              if (Array.isArray(postsRes.data)) {
                fbPosts = postsRes.data.slice(0, 100);
                break;
              }
            } catch {
              // Try next endpoint / lighter field set
            }
          }

          await mapWithConcurrency(fbPosts, 6, async (post) => {
            let postViews = 0;
            let postReach = 0;
            const insightAttempts = [
              'post_media_view,post_impressions_unique',
              'post_media_view',
              'post_impressions_unique',
              'post_impressions',
            ];
            for (const metricList of insightAttempts) {
              try {
                const pInsUrl = new URL(`${META_GRAPH}/${encodeURIComponent(post.id)}/insights`);
                pInsUrl.searchParams.set('metric', metricList);
                pInsUrl.searchParams.set('access_token', pageToken);
                const pInsRes = await fetchJsonWithRetry<{
                  data?: Array<{ name: string; values?: Array<{ value?: number }> }>;
                }>(pInsUrl.toString(), {}, 0, 12_000);
                for (const m of pInsRes.data || []) {
                  const v = Math.round(Number(m.values?.[0]?.value || 0));
                  if (m.name === 'post_media_view') postViews = Math.max(postViews, v);
                  else if (m.name === 'post_impressions_unique') postReach = Math.max(postReach, v);
                  else if (m.name === 'post_impressions') postViews = Math.max(postViews, v);
                }
                if (postViews > 0 || postReach > 0) break;
              } catch {
                // Try next supported post insight metric
              }
            }

            const likes = Math.round(Number(post.reactions?.summary?.total_count || 0));
            const comments = Math.round(Number(post.comments?.summary?.total_count || 0));
            const shares = Math.round(Number(post.shares?.count || 0));
            const engagements = likes + comments + shares;
            const impressions = Math.max(postViews, postReach);
            const pubDate = post.created_time ? post.created_time.slice(0, 10) : dateTo;
            const rowDate = pubDate >= dateFrom && pubDate <= dateTo ? pubDate : dateTo;
            const rawMsg = (post.message || post.story || '').replace(/\s+/g, ' ').trim();
            const title = rawMsg ? rawMsg.slice(0, 140) : `Facebook Post (${pubDate})`;

            breakdowns.push({
              source: 'meta_organic',
              connectionId: connection.id,
              accountId: pageId,
              accountName: pageName,
              date: rowDate,
              breakdownType: 'content',
              dimension1: title,
              dimension2: post.permalink_url || '',
              thumbnailUrl: post.full_picture || '',
              campaignId: `fb_${pageId}_content_agg`,
              campaign: 'Facebook Post',
              currency,
              impressions,
              reach: postReach,
              videoViews: postViews,
              engagements,
              reactions: likes,
              comments,
              shares,
              clicks: engagements,
              users: postReach,
            });
          });
        } catch (err) {
          console.warn(
            '[meta_organic] Facebook post breakdown skipped:',
            err instanceof Error ? err.message : String(err)
          );
        }
      };

      await Promise.allSettled([
        fetchIgDemo('country', 'geo'),
        fetchIgDemo('age,gender', 'age_gender'),
        fetchFbGeo(),
        fetchIgPosts(),
        fetchFbPosts(),
      ]);
    }

    return { rows, breakdowns };
  },
};
