import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

function getLinkedInVersion(): string {
  if (process.env.LINKEDIN_API_VERSION?.trim()) {
    return process.env.LINKEDIN_API_VERSION.trim();
  }
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 2);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function linkedInHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'LinkedIn-Version': getLinkedInVersion(),
    'X-Restli-Protocol-Version': '2.0.0',
  };
}

function getOrganicOAuthCreds(config: AppConfig): { clientId?: string; clientSecret?: string } {
  return {
    clientId: config.oauth.linkedinOrganic.clientId || config.oauth.linkedin.clientId,
    clientSecret: config.oauth.linkedinOrganic.clientSecret || config.oauth.linkedin.clientSecret,
  };
}

async function resolveAccessToken(
  credentials: Record<string, unknown>,
  config: AppConfig,
  hooks: TokenRefreshHooks = {}
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  return runLockedTokenRefresh(credentials, hooks, async (latestCreds) => {
    const currentToken = String(latestCreds.accessToken || '');
    const refreshToken = String(latestCreds.refreshToken || '');
    const expiresAt = Number(latestCreds.expiresAt || 0);
    const { clientId, clientSecret } = getOrganicOAuthCreds(config);

    if (
      refreshToken &&
      clientId &&
      clientSecret &&
      (!currentToken || (expiresAt > 0 && Date.now() > expiresAt - 5 * 60 * 1000))
    ) {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      });
      const refreshed = await fetchJsonWithRetry<{
        access_token: string;
        expires_in?: number;
        refresh_token?: string;
      }>('https://www.linkedin.com/oauth/v2/accessToken', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const updatedCredentials = {
        ...latestCreds,
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token || refreshToken,
        expiresAt: refreshed.expires_in ? Date.now() + refreshed.expires_in * 1000 : null,
      };
      return { accessToken: refreshed.access_token, updatedCredentials };
    }

    return { accessToken: currentToken };
  });
}

async function listAdministeredPages(
  accessToken: string
): Promise<Array<{ id: string; name: string; extra?: string }>> {
  const aclRes = await fetchJsonWithRetry<{
    elements?: Array<{ organization?: string; role?: string; state?: string }>;
  }>(
    'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=100',
    { headers: linkedInHeaders(accessToken) }
  );

  const orgIds = Array.from(
    new Set(
      (aclRes.elements || [])
        .map((e) => String(e.organization || '').split(':').pop() || '')
        .filter((id) => /^\d+$/.test(id))
    )
  );

  const results: Array<{ id: string; name: string; extra?: string }> = [];
  for (const orgId of orgIds.slice(0, 50)) {
    try {
      const org = await fetchJsonWithRetry<{ localizedName?: string; vanityName?: string }>(
        `https://api.linkedin.com/rest/organizations/${encodeURIComponent(orgId)}`,
        { headers: linkedInHeaders(accessToken) }
      );
      results.push({
        id: orgId,
        name: org.localizedName || `LinkedIn Page ${orgId}`,
        extra: org.vanityName ? `linkedin.com/company/${org.vanityName}` : undefined,
      });
    } catch {
      results.push({ id: orgId, name: `LinkedIn Page ${orgId}` });
    }
  }

  return results;
}

function msToIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export const linkedinOrganicConnector: ConnectorAdapter = {
  id: 'linkedin_organic',

  getOAuthUrl({ config, state, redirectUri }) {
    const { clientId } = getOrganicOAuthCreds(config);
    if (!clientId) {
      throw new Error('LINKEDIN_ORGANIC_CLIENT_ID is not configured in environment variables.');
    }
    const sharesAdsApp =
      Boolean(config.oauth.linkedin.clientId) &&
      (!config.oauth.linkedinOrganic.clientId ||
        config.oauth.linkedinOrganic.clientId === config.oauth.linkedin.clientId);
    const scope = sharesAdsApp
      ? 'r_ads r_ads_reporting rw_organization_admin r_organization_social'
      : 'rw_organization_admin r_organization_social';
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope,
    });
    return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = getOrganicOAuthCreds(config);
    if (!clientId || !clientSecret) {
      throw new Error('LINKEDIN_ORGANIC_CLIENT_ID and LINKEDIN_ORGANIC_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    });

    const tokenRes = await fetchJsonWithRetry<{
      access_token: string;
      expires_in?: number;
      refresh_token?: string;
    }>('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let orgId: string | null = null;
    let orgName: string | null = null;
    try {
      const pages = await listAdministeredPages(tokenRes.access_token);
      if (pages[0]) {
        orgId = pages[0].id;
        orgName = pages[0].name;
      }
    } catch (err) {
      console.warn(
        '[linkedin_organic] Initial page discovery skipped:',
        err instanceof Error ? err.message : String(err)
      );
    }

    return {
      name: orgName ? `LinkedIn Organic — ${orgName}` : 'LinkedIn Company Page',
      accountId: orgId,
      accountName: orgName,
      currency: 'USD',
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
        accountId: orgId || '',
      },
    };
  },

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    const { accessToken } = await resolveAccessToken(connection.credentials, config, {
      onCredentialsUpdated,
      withTokenRefreshLock,
    });
    if (!accessToken) throw new Error('No LinkedIn Community Management access token available.');
    return listAdministeredPages(accessToken);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const { accessToken, updatedCredentials } = await resolveAccessToken(connection.credentials, config, {
      onCredentialsUpdated,
      withTokenRefreshLock,
    });
    const rawOrgId = String(connection.credentials.accountId || connection.accountId || '').trim();
    const orgId = rawOrgId.split(':').pop() || '';
    if (!accessToken || !orgId) {
      throw new Error('LinkedIn Organic requires an access token and Organization (Company Page) ID.');
    }

    // LinkedIn Community Management rolling analytics window is 12 months max;
    // end time must not exceed current time and must be at least 1 day after start.
    const nowMs = Date.now();
    const maxStartMs = nowMs - 364 * 24 * 60 * 60 * 1000;
    const requestedStartMs = Date.parse(`${dateFrom}T00:00:00Z`);
    const requestedEndMs = Date.parse(`${dateTo}T00:00:00Z`) + 24 * 60 * 60 * 1000; // exclusive end
    const endMs = Math.min(requestedEndMs, nowMs);
    const startMs = Math.min(Math.max(requestedStartMs, maxStartMs), endMs - 24 * 60 * 60 * 1000);
    const orgUrn = encodeURIComponent(`urn:li:organization:${orgId}`);
    const timeRangeQuery = `timeIntervals=(timeRange:(start:${startMs},end:${endMs}),timeGranularityType:DAY)`;

    interface DailyOrganicBucket {
      impressions: number;
      reach: number;
      clicks: number;
      reactions: number;
      comments: number;
      shares: number;
      engagements: number;
      follows: number;
      pageviews: number;
      users: number;
      companyPageClicks: number;
    }

    const byDate = new Map<string, DailyOrganicBucket>();
    const ensureDay = (date: string): DailyOrganicBucket => {
      let b = byDate.get(date);
      if (!b) {
        b = {
          impressions: 0,
          reach: 0,
          clicks: 0,
          reactions: 0,
          comments: 0,
          shares: 0,
          engagements: 0,
          follows: 0,
          pageviews: 0,
          users: 0,
          companyPageClicks: 0,
        };
        byDate.set(date, b);
      }
      return b;
    };

    // 1. Daily Organic Post / Share Statistics
    const shareRes = await fetchJsonWithRetry<{
      elements?: Array<{
        timeRange?: { start?: number };
        totalShareStatistics?: {
          impressionCount?: number;
          uniqueImpressionsCount?: number;
          uniqueImpressionsCounts?: number;
          clickCount?: number;
          likeCount?: number;
          commentCount?: number;
          shareCount?: number;
        };
      }>;
    }>(
      `https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${orgUrn}&${timeRangeQuery}`,
      { headers: linkedInHeaders(accessToken) }
    );

    for (const el of shareRes.elements || []) {
      const start = el.timeRange?.start;
      if (!start) continue;
      const b = ensureDay(msToIsoDate(start));
      const s = el.totalShareStatistics || {};
      const impressions = Number(s.impressionCount || 0);
      const reach = Number(s.uniqueImpressionsCount ?? s.uniqueImpressionsCounts ?? 0);
      const clicks = Number(s.clickCount || 0);
      const reactions = Number(s.likeCount || 0);
      const comments = Number(s.commentCount || 0);
      const shares = Number(s.shareCount || 0);
      b.impressions += impressions;
      b.reach += reach;
      b.clicks += clicks;
      b.reactions += reactions;
      b.comments += comments;
      b.shares += shares;
      b.engagements += clicks + reactions + comments + shares;
    }

    // 2. Daily Follower Gains (best-effort)
    try {
      const followerRes = await fetchJsonWithRetry<{
        elements?: Array<{
          timeRange?: { start?: number };
          followerGains?: { organicFollowerGain?: number; paidFollowerGain?: number };
        }>;
      }>(
        `https://api.linkedin.com/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${orgUrn}&${timeRangeQuery}`,
        { headers: linkedInHeaders(accessToken) }
      );
      for (const el of followerRes.elements || []) {
        const start = el.timeRange?.start;
        if (!start) continue;
        const b = ensureDay(msToIsoDate(start));
        const g = el.followerGains || {};
        b.follows += Number(g.organicFollowerGain || 0) + Number(g.paidFollowerGain || 0);
      }
    } catch (err) {
      console.warn('[linkedin_organic] Follower stats skipped:', err instanceof Error ? err.message : String(err));
    }

    // 3. Daily Company Page Views & Button Clicks (best-effort)
    try {
      const pageRes = await fetchJsonWithRetry<{
        elements?: Array<{
          timeRange?: { start?: number };
          totalPageStatistics?: {
            views?: {
              allPageViews?: { pageViews?: number; uniquePageViews?: number };
            };
            clicks?: {
              careersPageClicks?: {
                careersPageBannerPromoClicks?: number;
                careersPageEmployeesClicks?: number;
                careersPageJobsClicks?: number;
                careersPagePromoLinksClicks?: number;
              };
              mobileCareersPageClicks?: {
                careersPageEmployeesClicks?: number;
                careersPageJobsClicks?: number;
                careersPagePromoLinksClicks?: number;
              };
            };
          };
        }>;
      }>(
        `https://api.linkedin.com/rest/organizationPageStatistics?q=organization&organization=${orgUrn}&${timeRangeQuery}`,
        { headers: linkedInHeaders(accessToken) }
      );
      for (const el of pageRes.elements || []) {
        const start = el.timeRange?.start;
        if (!start) continue;
        const b = ensureDay(msToIsoDate(start));
        const views = el.totalPageStatistics?.views?.allPageViews;
        b.pageviews += Number(views?.pageViews || 0);
        b.users += Number(views?.uniquePageViews || 0);
        const c = el.totalPageStatistics?.clicks?.careersPageClicks;
        const mc = el.totalPageStatistics?.clicks?.mobileCareersPageClicks;
        const pageClicks =
          Number(c?.careersPageBannerPromoClicks || 0) +
          Number(c?.careersPageEmployeesClicks || 0) +
          Number(c?.careersPageJobsClicks || 0) +
          Number(c?.careersPagePromoLinksClicks || 0) +
          Number(mc?.careersPageEmployeesClicks || 0) +
          Number(mc?.careersPageJobsClicks || 0) +
          Number(mc?.careersPagePromoLinksClicks || 0);
        b.companyPageClicks += pageClicks;
      }
    } catch (err) {
      console.warn('[linkedin_organic] Page view stats skipped:', err instanceof Error ? err.message : String(err));
    }

    const pageName = connection.accountName || `LinkedIn Page ${orgId}`;
    const rows: NormalizedMetricRow[] = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, b]) => ({
        source: 'linkedin_organic',
        connectionId: connection.id,
        accountId: orgId,
        accountName: pageName,
        date,
        campaignGroup: 'Organic Social',
        campaignId: `li_org_${orgId}`,
        campaign: `${pageName} — Organic Page`,
        objective: 'COMMUNITY_MANAGEMENT',
        buyingType: 'ORGANIC',
        adgroupId: '',
        adgroupName: 'Company Page',
        adId: '',
        adName: '',
        channel: 'Organic Social',
        currency: connection.currency || 'USD',
        impressions: b.impressions,
        reach: b.reach,
        frequency: b.reach > 0 ? Number((b.impressions / b.reach).toFixed(4)) : 0,
        clicks: b.clicks,
        linkClicks: b.clicks,
        spend: 0,
        engagements: b.engagements,
        reactions: b.reactions,
        comments: b.comments,
        shares: b.shares,
        follows: b.follows,
        companyPageClicks: b.companyPageClicks,
        conversions: 0,
        revenue: 0,
        sessions: 0,
        users: b.users,
        pageviews: b.pageviews,
        leads: 0,
      }));

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      try {
        interface LinkedInPostElement {
          id?: string;
          commentary?: string;
          lifecycleState?: string;
          publishedAt?: number;
          createdAt?: number;
          lastModifiedAt?: number;
          reshareContext?: { parent?: string };
          content?: {
            media?: { id?: string; title?: string; altText?: string };
            multiImage?: { images?: Array<{ id?: string; altText?: string }> };
            article?: { source?: string; title?: string; description?: string; thumbnail?: string };
            poll?: { question?: string };
          };
        }

        const posts: LinkedInPostElement[] = [];
        const MAX_PAGES = 3;
        const PAGE_SIZE = 50;
        for (let page = 0; page < MAX_PAGES; page++) {
          const start = page * PAGE_SIZE;
          const postRes = await fetchJsonWithRetry<{ elements?: LinkedInPostElement[] }>(
            `https://api.linkedin.com/rest/posts?q=author&author=${orgUrn}&count=${PAGE_SIZE}&start=${start}&sortBy=LAST_MODIFIED`,
            { headers: linkedInHeaders(accessToken) },
            2,
            15_000
          );
          const batch = postRes.elements || [];
          if (batch.length === 0) break;
          let oldestInBatch = Infinity;
          for (const p of batch) {
            const ts = Number(p.publishedAt || p.createdAt || p.lastModifiedAt || 0);
            if (ts > 0 && ts < oldestInBatch) oldestInBatch = ts;
            if (p.lifecycleState && p.lifecycleState !== 'PUBLISHED') continue;
            if (!p.id) continue;
            // Keep posts published inside the sync window (with 7-day buffer for posts updated inside window)
            if (ts > 0 && ts < startMs - 7 * 24 * 60 * 60 * 1000) continue;
            posts.push(p);
          }
          if (batch.length < PAGE_SIZE || (oldestInBatch < startMs - 7 * 24 * 60 * 60 * 1000)) {
            break;
          }
        }

        // Batch-fetch per-post lifetime organic statistics via organizationalEntityShareStatistics
        interface PostStats {
          impressions: number;
          reach: number;
          clicks: number;
          likes: number;
          comments: number;
          shares: number;
        }
        const statsByUrn = new Map<string, PostStats>();
        const shareUrns = posts.map((p) => String(p.id || '')).filter((id) => id.startsWith('urn:li:share:'));
        const ugcUrns = posts.map((p) => String(p.id || '')).filter((id) => id.startsWith('urn:li:ugcPost:'));

        interface ShareStatEl {
          share?: string;
          ugcPost?: string;
          totalShareStatistics?: {
            impressionCount?: number;
            uniqueImpressionsCount?: number;
            uniqueImpressionsCounts?: number;
            clickCount?: number;
            likeCount?: number;
            commentCount?: number;
            shareCount?: number;
          };
        }

        const ingestStatElements = (elements: ShareStatEl[] | undefined) => {
          for (const el of elements || []) {
            const urn = String(el.share || el.ugcPost || '').trim();
            if (!urn) continue;
            const s = el.totalShareStatistics || {};
            statsByUrn.set(urn, {
              impressions: Math.max(0, Math.round(Number(s.impressionCount || 0))),
              reach: Math.max(0, Math.round(Number(s.uniqueImpressionsCount ?? s.uniqueImpressionsCounts ?? 0))),
              clicks: Math.max(0, Math.round(Number(s.clickCount || 0))),
              likes: Math.max(0, Math.round(Number(s.likeCount || 0))),
              comments: Math.max(0, Math.round(Number(s.commentCount || 0))),
              shares: Math.max(0, Math.round(Number(s.shareCount || 0))),
            });
          }
        };

        const STAT_CHUNK = 20;
        for (let i = 0; i < shareUrns.length; i += STAT_CHUNK) {
          const chunk = shareUrns.slice(i, i + STAT_CHUNK);
          try {
            const listParam = chunk.map((u) => encodeURIComponent(u)).join(',');
            const statRes = await fetchJsonWithRetry<{ elements?: ShareStatEl[] }>(
              `https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${orgUrn}&shares=List(${listParam})`,
              { headers: linkedInHeaders(accessToken) },
              2,
              15_000
            );
            ingestStatElements(statRes.elements);
          } catch (err) {
            console.warn(
              '[linkedin_organic] Per-share stats chunk skipped:',
              err instanceof Error ? err.message : String(err)
            );
          }
        }

        for (let i = 0; i < ugcUrns.length; i += STAT_CHUNK) {
          const chunk = ugcUrns.slice(i, i + STAT_CHUNK);
          try {
            const listParam = chunk.map((u) => encodeURIComponent(u)).join(',');
            const statRes = await fetchJsonWithRetry<{ elements?: ShareStatEl[] }>(
              `https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${orgUrn}&ugcPosts=List(${listParam})`,
              { headers: linkedInHeaders(accessToken) },
              2,
              15_000
            );
            ingestStatElements(statRes.elements);
          } catch (err) {
            console.warn(
              '[linkedin_organic] Per-ugcPost stats chunk skipped:',
              err instanceof Error ? err.message : String(err)
            );
          }
        }

        // Best-effort thumbnail hydration for image/carousel/article posts via /rest/images
        const imageUrns = Array.from(
          new Set(
            posts
              .map((p) => extractLinkedInImageUrn(p))
              .filter((u): u is string => Boolean(u && u.startsWith('urn:li:image:')))
          )
        );
        const thumbByImageUrn = new Map<string, string>();
        const IMG_CHUNK = 25;
        for (let i = 0; i < imageUrns.length; i += IMG_CHUNK) {
          const chunk = imageUrns.slice(i, i + IMG_CHUNK);
          try {
            const listParam = chunk.map((u) => encodeURIComponent(u)).join(',');
            const imgRes = await fetchJsonWithRetry<{
              results?: Record<string, { downloadUrl?: string }>;
            }>(
              `https://api.linkedin.com/rest/images?ids=List(${listParam})`,
              { headers: linkedInHeaders(accessToken) },
              1,
              10_000
            );
            const resultsMap = imgRes.results || {};
            for (const [urn, info] of Object.entries(resultsMap)) {
              if (info?.downloadUrl) {
                thumbByImageUrn.set(urn, info.downloadUrl);
              }
            }
          } catch (err) {
            console.warn(
              '[linkedin_organic] Post thumbnail lookup skipped:',
              err instanceof Error ? err.message : String(err)
            );
          }
        }

        for (const p of posts) {
          const urn = String(p.id || '').trim();
          if (!urn) continue;
          const ts = Number(p.publishedAt || p.createdAt || p.lastModifiedAt || endMs);
          const postDate = msToIsoDate(ts);
          const formatLabel = classifyLinkedInPostFormat(p);
          const caption = extractLinkedInPostCaption(p, formatLabel);
          const postUrl = buildLinkedInPostUrl(urn);
          const imgUrn = extractLinkedInImageUrn(p);
          const thumbnailUrl = (imgUrn && thumbByImageUrn.get(imgUrn)) || '';
          const st = statsByUrn.get(urn) || {
            impressions: 0,
            reach: 0,
            clicks: 0,
            likes: 0,
            comments: 0,
            shares: 0,
          };
          const engagements = st.clicks + st.likes + st.comments + st.shares;

          breakdowns.push({
            source: 'linkedin_organic',
            connectionId: connection.id,
            accountId: orgId,
            accountName: pageName,
            date: postDate,
            breakdownType: 'content',
            dimension1: caption,
            dimension2: postUrl,
            thumbnailUrl,
            campaignId: `li_${orgId}_content`,
            campaign: formatLabel,
            currency: connection.currency || 'USD',
            impressions: st.impressions,
            reach: st.reach || st.impressions,
            clicks: st.clicks,
            engagements,
            reactions: st.likes,
            comments: st.comments,
            shares: st.shares,
            users: st.reach || st.impressions,
            videoViews: formatLabel === 'LinkedIn Video' ? st.impressions : 0,
          });
        }
      } catch (err) {
        console.warn(
          '[linkedin_organic] Post content breakdown skipped:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    return { rows, breakdowns, updatedCredentials };
  },
};

export function buildLinkedInPostUrl(postUrn: string): string {
  const clean = String(postUrn || '').trim();
  if (!clean) return '';
  return `https://www.linkedin.com/feed/update/${clean}/`;
}

export function classifyLinkedInPostFormat(post: {
  reshareContext?: { parent?: string };
  content?: {
    media?: { id?: string };
    multiImage?: { images?: Array<{ id?: string }> };
    article?: { source?: string; title?: string };
    poll?: { question?: string };
  };
}): string {
  const mediaId = String(post.content?.media?.id || '');
  if (mediaId.startsWith('urn:li:video:')) return 'LinkedIn Video';
  if (mediaId.startsWith('urn:li:document:')) return 'LinkedIn Document';
  if ((post.content?.multiImage?.images?.length || 0) > 0) return 'LinkedIn Carousel';
  if (mediaId.startsWith('urn:li:image:')) return 'LinkedIn Image';
  if (post.content?.article) return 'LinkedIn Article';
  if (post.content?.poll) return 'LinkedIn Poll';
  if (post.reshareContext?.parent) return 'LinkedIn Repost';
  return 'LinkedIn Post';
}

export function extractLinkedInImageUrn(post: {
  content?: {
    media?: { id?: string };
    multiImage?: { images?: Array<{ id?: string }> };
    article?: { thumbnail?: string };
  };
}): string | null {
  const mediaId = String(post.content?.media?.id || '');
  if (mediaId.startsWith('urn:li:image:')) return mediaId;
  const firstMulti = String(post.content?.multiImage?.images?.[0]?.id || '');
  if (firstMulti.startsWith('urn:li:image:')) return firstMulti;
  const artThumb = String(post.content?.article?.thumbnail || '');
  if (artThumb.startsWith('urn:li:image:')) return artThumb;
  return null;
}

export function extractLinkedInPostCaption(
  post: {
    commentary?: string;
    content?: {
      media?: { title?: string; altText?: string };
      article?: { title?: string; description?: string };
      poll?: { question?: string };
    };
  },
  fallbackLabel: string
): string {
  const raw =
    post.commentary ||
    post.content?.article?.title ||
    post.content?.media?.title ||
    post.content?.poll?.question ||
    post.content?.article?.description ||
    post.content?.media?.altText ||
    fallbackLabel;
  // Clean LinkedIn @[Name](urn:...) mention tokens & collapse whitespace for clean display
  const cleaned = String(raw)
    .replace(/@\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\{hashtag\|\\#\|([^}]+)\}/g, '#$1')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallbackLabel).slice(0, 160);
}
