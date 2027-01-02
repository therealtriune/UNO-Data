import type { NormalizedMetricRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import {
  getGoogleServiceAccountAccessToken,
  refreshGoogleOAuthToken,
} from '../destinations/google-auth.js';
import { parseCsvMatrix } from './google-sheets-source.js';
import {
  type ConnectorAdapter,
  type DiscoveredAccount,
  fetchJsonWithRetry,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

const DV360_SCOPES = [
  'https://www.googleapis.com/auth/doubleclickbidmanager',
  'https://www.googleapis.com/auth/display-video',
];
const DV360_API = 'https://displayvideo.googleapis.com/v3';
const DBM_API = 'https://doubleclickbidmanager.googleapis.com/v2';
const MAX_REPORT_POLL_ATTEMPTS = 24;
const REPORT_POLL_INTERVAL_MS = 2_500;

function parseDateParts(iso: string): { year: number; month: number; day: number } {
  const [y, m, d] = iso.split('-').map((n) => Number(n));
  return { year: y, month: m, day: d };
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function parseNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const clean = raw.replace(/[$,%\s,]/g, '').trim();
  if (!clean || clean === '-' || clean.toLowerCase() === 'unknown') return 0;
  const n = Number(clean);
  return Number.isFinite(n) ? n : 0;
}

function assertAllowedReportDownloadUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('DV360 returned an invalid report download URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== 'storage.googleapis.com' && !host.endsWith('.googleapis.com'))) {
    throw new Error(`Refused DV360 report download from untrusted host: ${host}`);
  }
  return parsed.toString();
}

async function resolveDv360AccessToken(
  credentials: Record<string, unknown>,
  config: AppConfig,
  hooks: TokenRefreshHooks = {}
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  if (credentials.serviceAccountJson) {
    const sa = await getGoogleServiceAccountAccessToken(credentials.serviceAccountJson, DV360_SCOPES);
    return { accessToken: sa.accessToken };
  }

  return runLockedTokenRefresh(credentials, hooks, async (latestCreds) => {
    const refreshToken = String(latestCreds.refreshToken || '').trim();
    const accessToken = String(latestCreds.accessToken || '').trim();
    const expiresAt = Number(latestCreds.expiresAt || 0);

    if (
      refreshToken &&
      config.oauth.google.clientId &&
      config.oauth.google.clientSecret &&
      (!accessToken || (expiresAt > 0 && Date.now() > expiresAt - 5 * 60 * 1000))
    ) {
      const freshToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken,
      });
      return {
        accessToken: freshToken,
        updatedCredentials: {
          ...latestCreds,
          accessToken: freshToken,
          expiresAt: Date.now() + 55 * 60 * 1000,
        },
      };
    }

    if (!accessToken) {
      throw new Error('DV360 requires Google OAuth or a Google Service Account JSON with Bid Manager & DV360 access.');
    }
    return { accessToken };
  });
}

async function listDv360Advertisers(accessToken: string, partnerIdFilter?: string): Promise<DiscoveredAccount[]> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const partnerIds: string[] = [];

  if (partnerIdFilter) {
    partnerIds.push(partnerIdFilter);
  } else {
    const partnersRes = await fetchJsonWithRetry<{
      partners?: Array<{ partnerId?: string; displayName?: string }>;
    }>(`${DV360_API}/partners?pageSize=25`, { headers });
    for (const p of partnersRes.partners || []) {
      if (p.partnerId) partnerIds.push(String(p.partnerId));
    }
  }

  const results: DiscoveredAccount[] = [];
  for (const pid of partnerIds.slice(0, 10)) {
    try {
      const advRes = await fetchJsonWithRetry<{
        advertisers?: Array<{
          advertiserId?: string;
          displayName?: string;
          generalConfig?: { currencyCode?: string; domainUrl?: string };
        }>;
      }>(`${DV360_API}/advertisers?partnerId=${encodeURIComponent(pid)}&pageSize=100`, { headers });
      for (const adv of advRes.advertisers || []) {
        if (!adv.advertiserId) continue;
        results.push({
          id: String(adv.advertiserId),
          name: adv.displayName || `DV360 Advertiser ${adv.advertiserId}`,
          currency: adv.generalConfig?.currencyCode || 'USD',
          extra: `Partner ${pid}${adv.generalConfig?.domainUrl ? ` · ${adv.generalConfig.domainUrl}` : ''}`,
        });
      }
    } catch {
      // Skip partner if lacking advertiser read permissions
    }
  }

  return results;
}

export function parseDv360ReportCsv(params: {
  csvText: string;
  connectionId: string;
  advertiserId: string;
  advertiserName: string;
  defaultCurrency: string;
}): NormalizedMetricRow[] {
  const matrix = parseCsvMatrix(params.csvText);
  if (matrix.length < 2) return [];

  const headers = matrix[0].map(normalizeHeader);
  const idx = (names: string[]) => {
    for (const n of names) {
      const i = headers.indexOf(n);
      if (i !== -1) return i;
    }
    return -1;
  };

  const dateCol = idx(['date']);
  const advIdCol = idx(['advertiser_id']);
  const advNameCol = idx(['advertiser']);
  const curCol = idx(['advertiser_currency', 'currency']);
  const cmpIdCol = idx(['campaign_id', 'media_plan_id']);
  const cmpNameCol = idx(['campaign', 'media_plan']);
  const ioIdCol = idx(['insertion_order_id']);
  const ioNameCol = idx(['insertion_order']);
  const liIdCol = idx(['line_item_id']);
  const liNameCol = idx(['line_item']);
  const imprCol = idx(['impressions']);
  const clicksCol = idx(['clicks']);
  const spendCol = idx(['revenue_adv_currency', 'media_cost_advertiser_currency', 'total_media_cost_advertiser_currency', 'spend']);
  const convCol = idx(['total_conversions', 'conversions']);
  const pccCol = idx(['post_click_conversions']);
  const pvcCol = idx(['post_view_conversions']);
  const pcrCol = idx(['cm360_post_click_revenue', 'cm_post_click_revenue', 'post_click_revenue']);
  const pvrCol = idx(['cm360_post_view_revenue', 'cm_post_view_revenue', 'post_view_revenue']);
  const totalRevCol = idx(['total_conversion_value', 'conversion_value', 'revenue']);
  const vidViewsCol = idx(['starts_video', 'rich_media_video_plays', 'video_plays']);
  const vidP100Col = idx(['complete_views_video', 'rich_media_video_completions', 'video_completions']);
  const reachCol = idx(['unique_reach_impression_reach', 'impression_reach', 'reach']);

  if (dateCol === -1) return [];

  const rows: NormalizedMetricRow[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const line = matrix[i];
    const rawDate = (line[dateCol] || '').trim();
    // DV360 appends metadata/summary lines at the bottom of CSV exports after a blank line; stop on non-date lines
    const dateMatch = rawDate.match(/^(\d{4})[/-](\d{2})[/-](\d{2})/);
    if (!dateMatch) continue;
    const date = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;

    const spend = Number(parseNumber(spendCol >= 0 ? line[spendCol] : undefined).toFixed(2));
    const impressions = Math.round(parseNumber(imprCol >= 0 ? line[imprCol] : undefined));
    const clicks = Math.round(parseNumber(clicksCol >= 0 ? line[clicksCol] : undefined));
    const conversions = Number(parseNumber(convCol >= 0 ? line[convCol] : undefined).toFixed(4));
    const postClickConversions = Number(parseNumber(pccCol >= 0 ? line[pccCol] : undefined).toFixed(4));
    const postViewConversions = Number(parseNumber(pvcCol >= 0 ? line[pvcCol] : undefined).toFixed(4));
    const cmRevenue =
      parseNumber(pcrCol >= 0 ? line[pcrCol] : undefined) +
      parseNumber(pvrCol >= 0 ? line[pvrCol] : undefined);
    const revenue = Number(
      (cmRevenue > 0 || totalRevCol < 0 ? cmRevenue : parseNumber(line[totalRevCol])).toFixed(2)
    );
    const videoViews = Math.round(parseNumber(vidViewsCol >= 0 ? line[vidViewsCol] : undefined));
    const videoP100 = Math.round(parseNumber(vidP100Col >= 0 ? line[vidP100Col] : undefined));
    const reach = Math.round(parseNumber(reachCol >= 0 ? line[reachCol] : undefined));

    if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) {
      continue;
    }

    const accountId = (advIdCol >= 0 ? line[advIdCol] : '')?.trim() || params.advertiserId;
    const accountName = (advNameCol >= 0 ? line[advNameCol] : '')?.trim() || params.advertiserName;
    const currency = ((curCol >= 0 ? line[curCol] : '')?.trim() || params.defaultCurrency || 'USD').toUpperCase();
    const campaignId = (cmpIdCol >= 0 ? line[cmpIdCol] : '')?.trim() || (ioIdCol >= 0 ? line[ioIdCol] : '')?.trim() || accountId;
    const campaign =
      (cmpNameCol >= 0 ? line[cmpNameCol] : '')?.trim() ||
      (ioNameCol >= 0 ? line[ioNameCol] : '')?.trim() ||
      `DV360 Campaign ${campaignId}`;
    const adgroupId = (ioIdCol >= 0 ? line[ioIdCol] : '')?.trim() || '';
    const adgroupName = (ioNameCol >= 0 ? line[ioNameCol] : '')?.trim() || '';
    const adId = (liIdCol >= 0 ? line[liIdCol] : '')?.trim() || '';
    const adName = (liNameCol >= 0 ? line[liNameCol] : '')?.trim() || '';

    rows.push({
      source: 'dv360',
      connectionId: params.connectionId,
      accountId,
      accountName,
      date,
      campaignId,
      campaign,
      adgroupId,
      adgroupName,
      adId,
      adName,
      channel: 'Programmatic DSP',
      currency,
      impressions,
      reach,
      frequency: reach > 0 && impressions > 0 ? Number((impressions / reach).toFixed(4)) : 0,
      clicks,
      linkClicks: clicks,
      videoViews,
      videoP100,
      spend,
      conversions,
      postClickConversions,
      postViewConversions,
      revenue,
      sessions: 0,
      users: 0,
      pageviews: 0,
      leads: 0,
    });
  }

  return rows;
}

export const dv360Connector: ConnectorAdapter = {
  id: 'dv360',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope: DV360_SCOPES.join(' '),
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

    const tokenRes = await fetchJsonWithRetry<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    }>('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let advertiserId: string | null = null;
    let advertiserName: string | null = null;
    let currency = 'USD';
    try {
      const advs = await listDv360Advertisers(tokenRes.access_token);
      if (advs[0]) {
        advertiserId = advs[0].id;
        advertiserName = advs[0].name;
        currency = advs[0].currency || 'USD';
      }
    } catch {
      // User can enter Advertiser ID manually
    }

    return {
      name: advertiserName ? `DV360 — ${advertiserName}` : 'Google DV360',
      accountId: advertiserId,
      accountName: advertiserName,
      currency,
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
        advertiserId: advertiserId || '',
      },
    };
  },

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    const { accessToken } = await resolveDv360AccessToken(connection.credentials, config, {
      onCredentialsUpdated,
      withTokenRefreshLock,
    });
    const partnerId = String(connection.credentials.partnerId || '').trim() || undefined;
    return listDv360Advertisers(accessToken, partnerId);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        replacesDateRange: true,
      };
    }

    const { accessToken, updatedCredentials } = await resolveDv360AccessToken(connection.credentials, config, {
      onCredentialsUpdated,
      withTokenRefreshLock,
    });

    const advertiserId = String(connection.credentials.advertiserId || connection.accountId || '').trim();
    if (!advertiserId) {
      throw new Error('DV360 requires a DV360 Advertiser ID (or select one via Configure → Discover Accounts).');
    }

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };

    const existingQueryId = String(connection.credentials.queryId || '').trim();
    let queryId = existingQueryId;

    if (!queryId) {
      const createdQuery = await fetchJsonWithRetry<{ queryId?: string }>(`${DBM_API}/queries`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          metadata: {
            title: `UNO Data Sync — Advertiser ${advertiserId}`,
            dataRange: {
              range: 'CUSTOM_DATES',
              customStartDate: parseDateParts(dateFrom),
              customEndDate: parseDateParts(dateTo),
            },
            format: 'CSV',
          },
          params: {
            type: 'STANDARD',
            groupBys: [
              'FILTER_DATE',
              'FILTER_ADVERTISER',
              'FILTER_ADVERTISER_NAME',
              'FILTER_ADVERTISER_CURRENCY',
              'FILTER_MEDIA_PLAN',
              'FILTER_MEDIA_PLAN_NAME',
              'FILTER_INSERTION_ORDER',
              'FILTER_INSERTION_ORDER_NAME',
              'FILTER_LINE_ITEM',
              'FILTER_LINE_ITEM_NAME',
            ],
            filters: [{ type: 'FILTER_ADVERTISER', value: advertiserId }],
            metrics: [
              'METRIC_IMPRESSIONS',
              'METRIC_CLICKS',
              'METRIC_REVENUE_ADVERTISER',
              'METRIC_TOTAL_CONVERSIONS',
              'METRIC_POST_CLICK_CONVERSIONS',
              'METRIC_POST_VIEW_CONVERSIONS',
              'METRIC_CM_POST_CLICK_REVENUE',
              'METRIC_CM_POST_VIEW_REVENUE',
              'METRIC_RICH_MEDIA_VIDEO_PLAYS',
              'METRIC_RICH_MEDIA_VIDEO_COMPLETIONS',
            ],
          },
          schedule: { frequency: 'ONE_TIME' },
        }),
      });
      queryId = String(createdQuery.queryId || '').trim();
      if (!queryId) {
        throw new Error('DV360 Bid Manager API did not return a queryId.');
      }
    }

    const runRes = await fetchJsonWithRetry<{
      key?: { queryId?: string; reportId?: string };
      metadata?: { status?: { state?: string }; googleCloudStoragePath?: string };
    }>(`${DBM_API}/queries/${encodeURIComponent(queryId)}:run?synchronous=false`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dataRange: {
          range: 'CUSTOM_DATES',
          customStartDate: parseDateParts(dateFrom),
          customEndDate: parseDateParts(dateTo),
        },
      }),
    });

    const reportId = String(runRes.key?.reportId || '').trim();
    let gcsPath = String(runRes.metadata?.googleCloudStoragePath || '').trim();
    let state = String(runRes.metadata?.status?.state || '').toUpperCase();

    if (reportId && state !== 'DONE') {
      for (let attempt = 0; attempt < MAX_REPORT_POLL_ATTEMPTS; attempt++) {
        if (state === 'FAILED') {
          throw new Error(`DV360 report ${reportId} failed to generate.`);
        }
        const pollRes = await fetchJsonWithRetry<{
          metadata?: { status?: { state?: string }; googleCloudStoragePath?: string };
        }>(`${DBM_API}/queries/${encodeURIComponent(queryId)}/reports/${encodeURIComponent(reportId)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        state = String(pollRes.metadata?.status?.state || '').toUpperCase();
        gcsPath = String(pollRes.metadata?.googleCloudStoragePath || '').trim();
        if (state === 'DONE' && gcsPath) break;
        await new Promise((r) => setTimeout(r, REPORT_POLL_INTERVAL_MS));
      }
    }

    if (!gcsPath) {
      throw new Error('DV360 report did not finish generating within the polling window. Try syncing again.');
    }

    const safeUrl = assertAllowedReportDownloadUrl(gcsPath);
    const csvResp = await fetch(safeUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!csvResp.ok) {
      throw new Error(`Failed to download DV360 report CSV (HTTP ${csvResp.status}).`);
    }
    const csvText = await csvResp.text();

    return {
      rows: parseDv360ReportCsv({
        csvText,
        connectionId: connection.id,
        advertiserId,
        advertiserName: connection.accountName || `DV360 Advertiser ${advertiserId}`,
        defaultCurrency: connection.currency || 'USD',
      }),
      replacesDateRange: true,
      updatedCredentials,
    };
  },
};
