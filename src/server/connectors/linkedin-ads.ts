import type { NormalizedMetricRow } from '../../shared/types.js';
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
  // Use 2 months prior to current UTC month so the YYYYMM version is always published and active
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

async function resolveLinkedInAccessToken(
  credentials: Record<string, unknown>,
  config: AppConfig,
  hooks: TokenRefreshHooks = {}
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  return runLockedTokenRefresh(credentials, hooks, async (latestCreds) => {
    const currentToken = String(latestCreds.accessToken || '');
    const refreshToken = String(latestCreds.refreshToken || '');
    const expiresAt = Number(latestCreds.expiresAt || 0);

    if (
      refreshToken &&
      config.oauth.linkedin.clientId &&
      config.oauth.linkedin.clientSecret &&
      (!currentToken || (expiresAt > 0 && Date.now() > expiresAt - 5 * 60 * 1000))
    ) {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: config.oauth.linkedin.clientId,
        client_secret: config.oauth.linkedin.clientSecret,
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

export const linkedinAdsConnector: ConnectorAdapter = {
  id: 'linkedin_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.linkedin.clientId;
    if (!clientId) throw new Error('LINKEDIN_CLIENT_ID is not configured in environment variables.');
    const sharesOrganicApp =
      !config.oauth.linkedinOrganic.clientId || config.oauth.linkedinOrganic.clientId === clientId;
    const scope = sharesOrganicApp
      ? 'r_ads r_ads_reporting rw_organization_admin r_organization_social'
      : 'r_ads r_ads_reporting';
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
    const { clientId, clientSecret } = config.oauth.linkedin;
    if (!clientId || !clientSecret) {
      throw new Error('LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET must be set.');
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

    let accountId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';
    try {
      const accounts = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string; currency?: string }>;
      }>('https://api.linkedin.com/rest/adAccounts?q=search&pageSize=25', {
        headers: linkedInHeaders(tokenRes.access_token),
      });
      const first = accounts.elements?.[0];
      if (first) {
        accountId = String(first.id);
        accountName = first.name || `Account ${first.id}`;
        currency = first.currency || 'USD';
      }
    } catch (err) {
      console.warn('[linkedin_ads] Initial account discovery skipped:', err instanceof Error ? err.message : String(err));
    }

    return {
      name: accountName ? `LinkedIn Ads — ${accountName}` : 'LinkedIn Ads Account',
      accountId,
      accountName,
      currency,
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
        accountId: accountId || '',
      },
    };
  },

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    const { accessToken } = await resolveLinkedInAccessToken(connection.credentials, config, {
      onCredentialsUpdated,
      withTokenRefreshLock,
    });
    if (!accessToken) throw new Error('No LinkedIn access token available.');

    const results: Array<{ id: string; name: string; currency?: string; extra?: string }> = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 10; page++) {
      const url = `https://api.linkedin.com/rest/adAccounts?q=search&pageSize=100${
        pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
      }`;
      const res = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string; currency?: string; status?: string }>;
        metadata?: { nextPageToken?: string };
      }>(url, { headers: linkedInHeaders(accessToken) });

      for (const acc of res.elements || []) {
        results.push({
          id: String(acc.id),
          name: acc.name || `Account ${acc.id}`,
          currency: acc.currency,
          extra: [acc.currency, acc.status].filter(Boolean).join(' · ') || undefined,
        });
      }

      pageToken = res.metadata?.nextPageToken;
      if (!pageToken) break;
    }

    return results;
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const { accessToken, updatedCredentials } = await resolveLinkedInAccessToken(connection.credentials, config, {
      onCredentialsUpdated,
      withTokenRefreshLock,
    });
    const accountId = String(connection.credentials.accountId || connection.accountId || '');
    if (!accessToken || !accountId) {
      throw new Error('LinkedIn Ads requires accessToken and accountId.');
    }

    // Best-effort Campaign Group ID -> Name lookup
    const campaignGroupNames = new Map<string, string>();
    try {
      const grpRes = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string }>;
      }>(
        `https://api.linkedin.com/rest/adAccounts/${encodeURIComponent(accountId)}/adCampaignGroups?q=search&pageSize=500`,
        { headers: linkedInHeaders(accessToken) }
      );
      for (const grp of grpRes.elements || []) {
        if (grp.name) campaignGroupNames.set(String(grp.id), grp.name);
      }
    } catch {
      // Optional enrichment
    }

    // Best-effort Campaign ID -> Name, Campaign Group, Objective lookup
    const campaignMeta = new Map<string, { name: string; campaignGroup: string; objective: string }>();
    try {
      const cmpRes = await fetchJsonWithRetry<{
        elements?: Array<{ id: number; name?: string; campaignGroup?: string; objectiveType?: string }>;
      }>(`https://api.linkedin.com/rest/adAccounts/${encodeURIComponent(accountId)}/adCampaigns?q=search&pageSize=500`, {
        headers: linkedInHeaders(accessToken),
      });
      for (const cmp of cmpRes.elements || []) {
        const grpId = cmp.campaignGroup ? cmp.campaignGroup.split(':').pop() || '' : '';
        campaignMeta.set(String(cmp.id), {
          name: cmp.name || `Campaign ${cmp.id}`,
          campaignGroup: campaignGroupNames.get(grpId) || (grpId ? `Group ${grpId}` : ''),
          objective: cmp.objectiveType || '',
        });
      }
    } catch {
      // Fall back to Campaign <id>
    }

    const [sy, sm, sd] = dateFrom.split('-').map(Number);
    const [ey, em, ed] = dateTo.split('-').map(Number);
    const accountUrn = encodeURIComponent(`urn:li:sponsoredAccount:${accountId}`);
    const baseAnalyticsUrl =
      `https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=DAILY` +
      `&dateRange=(start:(year:${sy},month:${sm},day:${sd}),end:(year:${ey},month:${em},day:${ed}))` +
      `&accounts=List(${accountUrn})`;

    type LinkedInAnalyticsElement = {
      dateRange?: { start?: { year: number; month: number; day: number } };
      pivotValues?: string[];
      impressions?: number;
      clicks?: number;
      costInLocalCurrency?: string;
      landingPageClicks?: number;
      companyPageClicks?: number;
      cardClicks?: number;
      approximateMemberReach?: number;
      externalWebsiteConversions?: number;
      externalWebsitePostClickConversions?: number;
      externalWebsitePostViewConversions?: number;
      conversionValueInLocalCurrency?: string;
      oneClickLeads?: number;
      oneClickLeadFormOpens?: number;
      sends?: number;
      opens?: number;
      totalEngagements?: number;
      likes?: number;
      reactions?: number;
      comments?: number;
      shares?: number;
      follows?: number;
      otherEngagements?: number;
      videoStarts?: number;
      videoViews?: number;
      videoFirstQuartileCompletions?: number;
      videoMidpointCompletions?: number;
      videoThirdQuartileCompletions?: number;
      videoCompletions?: number;
      fullScreenPlays?: number;
    };

    const fetchAnalyticsBatch = async (fieldsList: string[]): Promise<LinkedInAnalyticsElement[]> => {
      const res = await fetchJsonWithRetry<{ elements?: LinkedInAnalyticsElement[] }>(
        `${baseAnalyticsUrl}&fields=${fieldsList.join(',')}`,
        { headers: linkedInHeaders(accessToken) }
      );
      return res.elements || [];
    };

    // LinkedIn enforces a 20-field maximum per /rest/adAnalytics call — split cleanly into two <=17-field calls
    const batch1Fields = [
      'dateRange',
      'pivotValues',
      'impressions',
      'clicks',
      'costInLocalCurrency',
      'landingPageClicks',
      'companyPageClicks',
      'cardClicks',
      'approximateMemberReach',
      'externalWebsiteConversions',
      'externalWebsitePostClickConversions',
      'externalWebsitePostViewConversions',
      'conversionValueInLocalCurrency',
      'oneClickLeads',
      'oneClickLeadFormOpens',
      'sends',
      'opens',
    ];

    let batch1Elements: LinkedInAnalyticsElement[];
    try {
      batch1Elements = await fetchAnalyticsBatch(batch1Fields);
    } catch {
      // Fallback without approximateMemberReach if unsupported for the requested range/account
      try {
        batch1Elements = await fetchAnalyticsBatch(batch1Fields.filter((f) => f !== 'approximateMemberReach'));
      } catch {
        batch1Elements = await fetchAnalyticsBatch([
          'dateRange',
          'pivotValues',
          'impressions',
          'clicks',
          'costInLocalCurrency',
          'externalWebsiteConversions',
          'oneClickLeads',
          'conversionValueInLocalCurrency',
        ]);
      }
    }

    const batch2Fields = [
      'dateRange',
      'pivotValues',
      'totalEngagements',
      'likes',
      'reactions',
      'comments',
      'shares',
      'follows',
      'otherEngagements',
      'videoStarts',
      'videoViews',
      'videoFirstQuartileCompletions',
      'videoMidpointCompletions',
      'videoThirdQuartileCompletions',
      'videoCompletions',
      'fullScreenPlays',
    ];

    let batch2Elements: LinkedInAnalyticsElement[] = [];
    try {
      batch2Elements = await fetchAnalyticsBatch(batch2Fields);
    } catch (err) {
      console.warn('[linkedin_ads] Secondary engagement/video batch skipped:', err instanceof Error ? err.message : String(err));
    }

    const keyFor = (el: LinkedInAnalyticsElement): { key: string; date: string; campaignId: string } => {
      const start = el.dateRange?.start;
      const date = start
        ? `${start.year}-${String(start.month).padStart(2, '0')}-${String(start.day).padStart(2, '0')}`
        : dateFrom;
      const pivotUrn = el.pivotValues?.[0] || '';
      const campaignId = pivotUrn.split(':').pop() || pivotUrn;
      return { key: `${date}|${campaignId}`, date, campaignId };
    };

    const merged = new Map<string, { date: string; campaignId: string; el: LinkedInAnalyticsElement }>();
    for (const el of batch1Elements) {
      const { key, date, campaignId } = keyFor(el);
      merged.set(key, { date, campaignId, el: { ...el } });
    }
    for (const el of batch2Elements) {
      const { key, date, campaignId } = keyFor(el);
      const existing = merged.get(key);
      if (existing) {
        existing.el = { ...existing.el, ...el };
      } else {
        merged.set(key, { date, campaignId, el: { ...el } });
      }
    }

    const rows: NormalizedMetricRow[] = Array.from(merged.values()).map(({ date, campaignId, el }) => {
      const meta = campaignMeta.get(campaignId);
      const impressions = Number(el.impressions || 0);
      const reach = Number(el.approximateMemberReach || 0);
      const frequency = reach > 0 ? Number((impressions / reach).toFixed(4)) : 0;
      const landingPageClicks = Number(el.landingPageClicks || 0);
      const likes = Number(el.likes || 0);
      const otherReactions = Number(el.reactions || 0);
      const videoCompletions = Number(el.videoCompletions || 0);

      return {
        source: 'linkedin_ads',
        connectionId: connection.id,
        accountId,
        accountName: connection.accountName || `Account ${accountId}`,
        date,
        campaignGroup: meta?.campaignGroup || '',
        campaignId,
        campaign: meta?.name || `Campaign ${campaignId}`,
        objective: meta?.objective || '',
        buyingType: '',
        adgroupId: '',
        adgroupName: meta?.campaignGroup || '',
        adId: '',
        adName: '',
        channel: 'Paid Social',
        currency: connection.currency || 'USD',
        impressions,
        reach,
        frequency,
        clicks: Number(el.clicks || 0),
        uniqueClicks: 0,
        linkClicks: landingPageClicks,
        outboundClicks: landingPageClicks,
        landingPageViews: landingPageClicks,
        spend: Number(el.costInLocalCurrency || 0),
        engagements: Number(el.totalEngagements || 0),
        reactions: likes + otherReactions,
        comments: Number(el.comments || 0),
        shares: Number(el.shares || 0),
        saves: 0,
        follows: Number(el.follows || 0),
        companyPageClicks: Number(el.companyPageClicks || 0),
        otherEngagements: Number(el.otherEngagements || 0) + Number(el.cardClicks || 0),
        videoViews: Number(el.videoViews || 0),
        videoThruplays: videoCompletions,
        videoP25: Number(el.videoFirstQuartileCompletions || 0),
        videoP50: Number(el.videoMidpointCompletions || 0),
        videoP75: Number(el.videoThirdQuartileCompletions || 0),
        videoP100: videoCompletions,
        conversions: Number(el.externalWebsiteConversions || 0),
        postClickConversions: Number(el.externalWebsitePostClickConversions || 0),
        postViewConversions: Number(el.externalWebsitePostViewConversions || 0),
        revenue: Number(el.conversionValueInLocalCurrency || 0),
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: Number(el.oneClickLeads || 0),
        leadFormOpens: Number(el.oneClickLeadFormOpens || 0),
        addToCart: 0,
        initiateCheckout: 0,
        completeRegistration: 0,
        messagingConversations: 0,
        sends: Number(el.sends || 0),
        opens: Number(el.opens || 0),
        raw: el as unknown as Record<string, unknown>,
      };
    });

    return { rows, updatedCredentials };
  },
};
