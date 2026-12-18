import crypto from 'node:crypto';
import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  type DiscoveredAccount,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
  mapWithConcurrency,
} from './base.js';

const APPLE_OAUTH_TOKEN_URL = 'https://appleid.apple.com/auth/oauth2/token';
const APPLE_ADS_API_BASES = [
  'https://api.searchads.apple.com/api/v1',
  'https://api.searchads.apple.com/api/v5',
] as const;

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Normalizes a pasted ECDSA P-256 PEM private key even when newlines were
 * escaped as "\n" or collapsed to spaces by single-line inputs.
 */
export function normalizeApplePrivateKeyPem(raw: string): string {
  let cleaned = raw.trim().replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\\n/g, '\n');
  const match = cleaned.match(
    /(-----BEGIN [A-Z0-9 ]+-----)([\s\S]*?)(-----END [A-Z0-9 ]+-----)/
  );
  if (match) {
    const header = match[1].trim();
    const body = match[2].replace(/\s+/g, '');
    const footer = match[3].trim();
    const wrapped = body.match(/.{1,64}/g)?.join('\n') || body;
    cleaned = `${header}\n${wrapped}\n${footer}\n`;
  }
  return cleaned;
}

/**
 * Signs an Apple Ads OAuth 2.0 client_secret JWT using ES256 (ECDSA P-256 + SHA-256)
 * with Node's built-in crypto module (IEEE P1363 signature encoding per RFC 7515).
 */
export function signAppleClientSecret(params: {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  nowSec?: number;
}): string {
  const now = params.nowSec ?? Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', kid: params.keyId.trim() };
  const payload = {
    sub: params.clientId.trim(),
    aud: 'https://appleid.apple.com',
    iat: now,
    exp: now + 3600,
    iss: params.teamId.trim(),
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const pem = normalizeApplePrivateKeyPem(params.privateKey);
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: pem,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

interface AppleTokenResponse {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function resolveAppleAccessToken(
  creds: Record<string, unknown>,
  forceRefresh = false
): Promise<{
  accessToken: string;
  updatedCredentials?: Record<string, unknown>;
}> {
  const cachedToken = String(creds.accessToken || '').trim();
  const expiresAt = Number(creds.tokenExpiresAt || 0);
  const nowMs = Date.now();

  if (!forceRefresh && cachedToken && expiresAt > nowMs + 5 * 60_000) {
    return { accessToken: cachedToken };
  }

  const clientId = String(creds.clientId || '').trim();
  const teamId = String(creds.teamId || '').trim();
  const keyId = String(creds.keyId || '').trim();
  const privateKey = String(creds.privateKey || '').trim();
  const preSignedSecret = String(creds.clientSecret || '').trim();

  if (!clientId) {
    if (cachedToken) return { accessToken: cachedToken };
    throw new Error('Apple Ads Client ID is required (e.g. SEARCHADS.xxxxxxxx-xxxx-...).');
  }

  let clientSecret = preSignedSecret;
  if (privateKey) {
    if (!teamId || !keyId) {
      throw new Error('Apple Ads Team ID and Key ID are required when signing with a Private Key.');
    }
    try {
      clientSecret = signAppleClientSecret({ clientId, teamId, keyId, privateKey });
    } catch (err) {
      throw new Error(
        `Failed to sign Apple Ads client secret JWT. Verify your P-256 Private Key PEM: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  if (!clientSecret) {
    if (cachedToken) return { accessToken: cachedToken };
    throw new Error('Apple Ads Private Key PEM (or a pre-signed client secret JWT) is required.');
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'searchadsorg',
  });

  const tokenRes = await fetchJsonWithRetry<AppleTokenResponse>(APPLE_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Host: 'appleid.apple.com',
    },
    body: body.toString(),
  });

  if (!tokenRes.access_token) {
    throw new Error(
      `Apple Ads OAuth token exchange failed: ${tokenRes.error_description || tokenRes.error || 'no access_token returned'}`
    );
  }

  const ttlSec = Math.max(60, Number(tokenRes.expires_in || 3600));
  const nextExpiresAt = Date.now() + ttlSec * 1000;
  return {
    accessToken: tokenRes.access_token,
    updatedCredentials: {
      ...creds,
      accessToken: tokenRes.access_token,
      tokenExpiresAt: nextExpiresAt,
    },
  };
}

interface AppleAclEntry {
  orgId?: number | string;
  orgName?: string;
  currency?: string;
  paymentModel?: string;
  roleNames?: string[];
}

interface AppleApiEnvelope<T> {
  data?: T;
  pagination?: {
    totalResults?: number;
    startIndex?: number;
    itemsPerPage?: number;
  };
  error?: {
    errors?: Array<{ message?: string; messageCode?: string; field?: string }>;
  } | null;
}

class AppleAdsClient {
  private preferredBaseIndex = 0;

  constructor(private accessToken: string) {}

  async request<T>(
    path: string,
    opts: { method?: 'GET' | 'POST'; orgId?: string; body?: unknown } = {}
  ): Promise<AppleApiEnvelope<T>> {
    const order =
      this.preferredBaseIndex === 0
        ? [0, 1]
        : [1, 0];

    let lastError: Error | null = null;

    for (const idx of order) {
      const base = APPLE_ADS_API_BASES[idx];
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.accessToken}`,
        Accept: 'application/json',
      };
      if (opts.orgId) {
        headers['X-AP-Context'] = `orgId=${opts.orgId}`;
      }
      if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      try {
        const res = await fetchJsonWithRetry<AppleApiEnvelope<T>>(`${base}${path}`, {
          method: opts.method || 'GET',
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
        this.preferredBaseIndex = idx;
        return res;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const msg = lastError.message;
        // Retry on the alternate API version (v1 <-> v5) for 404/410/405/400 path issues
        if (/\b(404|405|410)\b/.test(msg) || msg.includes('Not Found') || msg.includes('NOT_FOUND')) {
          continue;
        }
        throw lastError;
      }
    }

    throw lastError || new Error(`Apple Ads request failed for ${path}`);
  }
}

interface AppleMoney {
  amount?: string | number;
  currency?: string;
}

interface AppleGranularityPoint {
  date?: string;
  localSpend?: AppleMoney;
  impressions?: number;
  taps?: number;
  totalInstalls?: number;
  tapInstalls?: number;
  viewInstalls?: number;
  installs?: number;
  totalNewDownloads?: number;
  totalRedownloads?: number;
  newDownloads?: number;
  redownloads?: number;
  tapNewDownloads?: number;
  viewNewDownloads?: number;
}

interface AppleCampaignReportRow {
  metadata?: {
    campaignId?: number | string;
    campaignName?: string;
    adamId?: number | string;
    adChannelType?: string;
    campaignStatus?: string;
    servingStatus?: string;
    countriesOrRegions?: string[];
  };
  granularity?: AppleGranularityPoint[];
  total?: AppleGranularityPoint;
}

interface AppleSearchTermReportRow {
  metadata?: {
    campaignId?: number | string;
    adGroupId?: number | string;
    adGroupName?: string;
    searchTermText?: string;
    matchType?: string;
    searchTermSource?: string;
  };
  granularity?: AppleGranularityPoint[];
  total?: AppleGranularityPoint;
}

interface AppleReportingData<TRow> {
  reportingDataResponse?: {
    row?: TRow[];
  };
}

function splitDateChunks(dateFrom: string, dateTo: string, maxDays = 89): Array<{ from: string; to: string }> {
  const chunks: Array<{ from: string; to: string }> = [];
  let cursor = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);

  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + (maxDays - 1));
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
    chunks.push({
      from: cursor.toISOString().slice(0, 10),
      to: chunkEnd.toISOString().slice(0, 10),
    });
    cursor = new Date(chunkEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return chunks;
}

function parseAppleInstalls(g: AppleGranularityPoint): {
  total: number;
  postClick: number;
  postView: number;
} {
  const tapInstalls = Number(g.tapInstalls ?? g.tapNewDownloads ?? 0);
  const viewInstalls = Number(g.viewInstalls ?? g.viewNewDownloads ?? 0);
  const downloadsSum =
    Number(g.totalNewDownloads ?? g.newDownloads ?? 0) +
    Number(g.totalRedownloads ?? g.redownloads ?? 0);
  const total = Number(
    g.totalInstalls ?? g.installs ?? (tapInstalls + viewInstalls > 0 ? tapInstalls + viewInstalls : downloadsSum)
  );
  return {
    total: Number.isFinite(total) ? total : 0,
    postClick: Number.isFinite(tapInstalls) ? tapInstalls : 0,
    postView: Number.isFinite(viewInstalls) ? viewInstalls : 0,
  };
}

export const appleAdsConnector: ConnectorAdapter = {
  id: 'apple_ads',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo' || connection.credentials.demo) {
      return [
        {
          id: '3910482',
          name: 'UNO Mobile Apps US (Apple Ads)',
          currency: 'USD',
          extra: 'API Account Read Only',
        },
      ];
    }

    const { accessToken } = await resolveAppleAccessToken(connection.credentials, false);
    const client = new AppleAdsClient(accessToken);
    const res = await client.request<AppleAclEntry[]>('/acls');
    const acls = Array.isArray(res.data) ? res.data : [];

    return acls
      .filter((entry) => entry.orgId !== undefined && entry.orgId !== null)
      .map(
        (entry): DiscoveredAccount => ({
          id: String(entry.orgId),
          name: entry.orgName || `Apple Ads Org ${entry.orgId}`,
          currency: entry.currency || 'USD',
          extra: entry.roleNames?.length ? entry.roleNames.join(', ') : entry.paymentModel,
        })
      );
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo' || connection.credentials.demo) {
      const rows = generateDemoMetrics(connection, dateFrom, dateTo);
      const breakdowns = connection.includeBreakdowns
        ? generateDemoBreakdowns(connection, dateFrom, dateTo)
        : undefined;
      return { rows, breakdowns };
    }

    const auth = await resolveAppleAccessToken(connection.credentials, false);
    const client = new AppleAdsClient(auth.accessToken);

    let orgId = String(connection.credentials.orgId || connection.accountId || '').trim();
    let orgName = connection.accountName || connection.name;
    let orgCurrency = connection.currency || 'USD';

    // Auto-discover organization ID from /acls if not explicitly set
    if (!orgId) {
      const aclRes = await client.request<AppleAclEntry[]>('/acls');
      const acls = Array.isArray(aclRes.data) ? aclRes.data : [];
      if (acls.length === 0 || !acls[0]?.orgId) {
        throw new Error(
          'No Apple Ads organizations found for these API credentials. Check that your API user has Read Only (or Admin) access to at least one campaign group.'
        );
      }
      orgId = String(acls[0].orgId);
      orgName = acls[0].orgName || orgName;
      orgCurrency = acls[0].currency || orgCurrency;
    }

    const rows: NormalizedMetricRow[] = [];
    const campaignSpendTotals = new Map<string, { name: string; spend: number }>();
    const chunks = splitDateChunks(dateFrom, dateTo, 89);

    for (const chunk of chunks) {
      let offset = 0;
      const limit = 1000;

      for (let page = 0; page < 20; page++) {
        const reportRes = await client.request<AppleReportingData<AppleCampaignReportRow>>(
          '/reports/campaigns',
          {
            method: 'POST',
            orgId,
            body: {
              startTime: chunk.from,
              endTime: chunk.to,
              timeZone: 'UTC',
              granularity: 'DAILY',
              returnRecordsWithNoMetrics: false,
              returnRowTotals: false,
              returnGrandTotals: false,
              selector: {
                orderBy: [{ field: 'localSpend', sortOrder: 'DESCENDING' }],
                pagination: { offset, limit },
              },
            },
          }
        );

        const reportRows = reportRes.data?.reportingDataResponse?.row || [];
        for (const item of reportRows) {
          const meta = item.metadata || {};
          const campaignId = String(meta.campaignId || 'unknown');
          const campaignName = meta.campaignName || `Campaign ${campaignId}`;
          const channel =
            String(meta.adChannelType || '').toUpperCase() === 'DISPLAY'
              ? 'App Store Display'
              : 'App Store Search';

          const points =
            item.granularity && item.granularity.length > 0
              ? item.granularity
              : item.total
                ? [{ ...item.total, date: chunk.to }]
                : [];

          for (const g of points) {
            const date = String(g.date || '').slice(0, 10);
            if (!date) continue;

            const spend = Number(g.localSpend?.amount || 0);
            const impressions = Number(g.impressions || 0);
            const clicks = Number(g.taps || 0);
            const installs = parseAppleInstalls(g);
            const currency = g.localSpend?.currency || orgCurrency;

            if (spend === 0 && impressions === 0 && clicks === 0 && installs.total === 0) {
              continue;
            }

            rows.push({
              source: 'apple_ads',
              connectionId: connection.id,
              accountId: orgId,
              accountName: orgName,
              date,
              campaignId,
              campaign: campaignName,
              adgroupId: campaignId,
              adgroupName: 'All Ad Groups',
              adId: meta.adamId ? `app_${meta.adamId}` : campaignId,
              adName: meta.adamId ? `App ID ${meta.adamId}` : campaignName,
              channel,
              currency,
              impressions,
              clicks,
              linkClicks: clicks,
              spend: Number(spend.toFixed(2)),
              conversions: Number(installs.total.toFixed(2)),
              postClickConversions: Number(installs.postClick.toFixed(2)),
              postViewConversions: Number(installs.postView.toFixed(2)),
              revenue: 0,
              sessions: 0,
              users: 0,
              pageviews: 0,
              leads: 0,
            });

            const prev = campaignSpendTotals.get(campaignId) || { name: campaignName, spend: 0 };
            prev.spend += spend;
            campaignSpendTotals.set(campaignId, prev);
          }
        }

        const totalResults = Number(reportRes.pagination?.totalResults || 0);
        offset += reportRows.length;
        if (reportRows.length < limit || (totalResults > 0 && offset >= totalResults)) {
          break;
        }
      }
    }

    // Optional search-term breakdowns for top 20 campaigns by spend
    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns && campaignSpendTotals.size > 0) {
      const topCampaigns = Array.from(campaignSpendTotals.entries())
        .sort((a, b) => b[1].spend - a[1].spend)
        .slice(0, 20);

      const recentChunk = chunks[chunks.length - 1];
      if (recentChunk) {
        await mapWithConcurrency(topCampaigns, 4, async ([campaignId, info]) => {
          try {
            const stRes = await client.request<AppleReportingData<AppleSearchTermReportRow>>(
              `/reports/campaigns/${encodeURIComponent(campaignId)}/searchterms`,
              {
                method: 'POST',
                orgId,
                body: {
                  startTime: recentChunk.from,
                  endTime: recentChunk.to,
                  timeZone: 'UTC',
                  granularity: 'DAILY',
                  returnRecordsWithNoMetrics: false,
                  returnRowTotals: false,
                  returnGrandTotals: false,
                  selector: {
                    orderBy: [{ field: 'localSpend', sortOrder: 'DESCENDING' }],
                    pagination: { offset: 0, limit: 250 },
                  },
                },
              }
            );
            const stRows = stRes.data?.reportingDataResponse?.row || [];
            for (const st of stRows) {
              const term = String(st.metadata?.searchTermText || '').trim();
              if (!term) continue;
              const matchType = String(st.metadata?.matchType || st.metadata?.searchTermSource || '');
              for (const g of st.granularity || []) {
                const date = String(g.date || '').slice(0, 10);
                if (!date) continue;
                const spend = Number(g.localSpend?.amount || 0);
                const impressions = Number(g.impressions || 0);
                const clicks = Number(g.taps || 0);
                const installs = parseAppleInstalls(g);
                if (spend === 0 && impressions === 0 && clicks === 0 && installs.total === 0) continue;

                breakdowns.push({
                  source: 'apple_ads',
                  connectionId: connection.id,
                  accountId: orgId,
                  accountName: orgName,
                  date,
                  breakdownType: 'search_term',
                  dimension1: term,
                  dimension2: matchType,
                  campaignId,
                  campaign: info.name,
                  currency: g.localSpend?.currency || orgCurrency,
                  spend: Number(spend.toFixed(2)),
                  impressions,
                  clicks,
                  conversions: Number(installs.total.toFixed(2)),
                });
              }
            }
          } catch {
            // Search term reports are only available for Search Results campaigns
          }
        });
      }
    }

    return {
      rows,
      breakdowns: breakdowns.length > 0 ? breakdowns : undefined,
      updatedCredentials: auth.updatedCredentials,
    };
  },
};
