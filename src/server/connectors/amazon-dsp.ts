import zlib from 'node:zlib';
import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const LWA_AUTH_URL = 'https://www.amazon.com/ap/oa';
const LWA_TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
const AMAZON_ADS_API = 'https://advertising-api.amazon.com';

async function refreshAmazonToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
  });
  const res = await fetchJsonWithRetry<{ access_token: string }>(LWA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  return res.access_token;
}

interface AmazonProfile {
  profileId: number;
  countryCode?: string;
  currencyCode?: string;
  accountInfo?: { id?: string; name?: string; type?: string };
}

interface DspDiscoveredAccount {
  id: string; // either "profileId::advertiserId" (Admin) or "advertiserId" (ADSP Reports)
  name: string;
  currency: string;
  extra?: string;
}

function splitDspScope(rawAccountId: string, fallbackProfileId?: string): {
  profileId?: string;
  advertiserId: string;
} {
  const trimmed = rawAccountId.trim();
  if (trimmed.includes('::')) {
    const [p, a] = trimmed.split('::');
    return { profileId: p?.trim() || undefined, advertiserId: a?.trim() || '' };
  }
  return {
    profileId: fallbackProfileId?.trim() || undefined,
    advertiserId: trimmed,
  };
}

async function discoverDspAdvertisers(
  accessToken: string,
  clientId: string
): Promise<DspDiscoveredAccount[]> {
  const baseHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Amazon-Advertising-API-ClientId': clientId,
  };
  const out = new Map<string, DspDiscoveredAccount>();

  // 1. Admin seats: GET /v2/profiles (agency profiles) -> GET /dsp/advertisers
  try {
    const profiles = await fetchJsonWithRetry<AmazonProfile[]>(`${AMAZON_ADS_API}/v2/profiles`, {
      headers: baseHeaders,
    });
    const agencyProfiles = (profiles || []).filter(
      (p) => String(p.accountInfo?.type || '').toLowerCase() === 'agency'
    );

    for (const prof of agencyProfiles.slice(0, 10)) {
      const profileId = String(prof.profileId);
      try {
        const advRes = await fetchJsonWithRetry<{
          response?: Array<{ advertiserId?: string; name?: string; currency?: string; country?: string }>;
          advertisers?: Array<{ advertiserId?: string; name?: string; currency?: string; country?: string }>;
        }>(`${AMAZON_ADS_API}/dsp/advertisers?count=100`, {
          headers: {
            ...baseHeaders,
            'Amazon-Advertising-API-Scope': profileId,
          },
        });
        const list = advRes.response || advRes.advertisers || [];
        for (const adv of list) {
          const advId = String(adv.advertiserId || '').trim();
          if (!advId) continue;
          const compositeId = `${profileId}::${advId}`;
          if (out.has(compositeId)) continue;
          out.set(compositeId, {
            id: compositeId,
            name: `${adv.name || `DSP Advertiser ${advId}`} (${adv.country || prof.countryCode || 'US'})`,
            currency: adv.currency || prof.currencyCode || 'USD',
            extra: `Admin · Profile ${profileId}`,
          });
        }
      } catch {
        // Profile may not have DSP advertisers enabled
      }
    }
  } catch {
    // Fall through to managerAccounts discovery
  }

  // 2. Linked / Managed Service seats (ADSP Reports permission): GET /managerAccounts
  try {
    const mgrRes = await fetchJsonWithRetry<{
      managerAccounts?: Array<{
        managerAccountId?: string;
        managerAccountName?: string;
        linkedAccounts?: Array<{
          accountId?: string;
          accountName?: string;
          accountType?: string;
          dspAdvertiserId?: string;
          marketplaceId?: string;
          profileId?: string;
        }>;
      }>;
    }>(`${AMAZON_ADS_API}/managerAccounts`, { headers: baseHeaders });

    for (const mgr of mgrRes.managerAccounts || []) {
      for (const acc of mgr.linkedAccounts || []) {
        const isDsp =
          String(acc.accountType || '').toUpperCase().includes('DSP') || Boolean(acc.dspAdvertiserId);
        if (!isDsp) continue;
        const advId = String(acc.dspAdvertiserId || acc.accountId || '').trim();
        if (!advId) continue;
        // Avoid duplicating an advertiser already discovered via an Admin agency profile
        const alreadyHaveAdmin = Array.from(out.keys()).some((k) => k.endsWith(`::${advId}`));
        if (alreadyHaveAdmin || out.has(advId)) continue;
        out.set(advId, {
          id: advId,
          name: acc.accountName || `Amazon DSP ${advId}`,
          currency: 'USD',
          extra: 'ADSP Reports',
        });
      }
    }
  } catch {
    // Optional discovery path
  }

  return Array.from(out.values());
}

function splitDateChunks(dateFrom: string, dateTo: string, maxDays = 30): Array<{ start: string; end: string }> {
  const chunks: Array<{ start: string; end: string }> = [];
  const endDt = new Date(`${dateTo}T00:00:00Z`);
  let cursor = new Date(`${dateFrom}T00:00:00Z`);
  while (cursor <= endDt) {
    const chunkEnd = new Date(cursor.getTime());
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + maxDays - 1);
    const actualEnd = chunkEnd < endDt ? chunkEnd : endDt;
    chunks.push({
      start: cursor.toISOString().slice(0, 10),
      end: actualEnd.toISOString().slice(0, 10),
    });
    cursor = new Date(actualEnd.getTime());
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return chunks;
}

export const amazonDspConnector: ConnectorAdapter = {
  id: 'amazon_dsp',

  getOAuthUrl({ config, state, redirectUri }) {
    // Reuses the exact same Login with Amazon (LWA) app as Amazon Ads
    const clientId = config.oauth.amazonAds.clientId;
    if (!clientId) throw new Error('AMAZON_ADS_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'advertising::campaign_management',
      state,
    });
    return `${LWA_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.amazonAds;
    if (!clientId || !clientSecret) {
      throw new Error('AMAZON_ADS_CLIENT_ID and AMAZON_ADS_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(LWA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let accountId: string | null = null;
    let accountName: string | null = null;
    let currency = 'USD';

    try {
      const advertisers = await discoverDspAdvertisers(tokenRes.access_token, clientId);
      const first = advertisers[0];
      if (first) {
        accountId = first.id;
        accountName = first.name;
        currency = first.currency || 'USD';
      }
    } catch {
      // User can select advertiser via Select Account / Configure
    }

    const parsed = accountId ? splitDspScope(accountId) : { profileId: undefined, advertiserId: '' };

    return {
      name: accountName ? `Amazon DSP: ${accountName}` : 'Amazon DSP Account',
      accountId,
      accountName,
      currency,
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        advertiserId: parsed.advertiserId,
        profileId: parsed.profileId || '',
        clientId,
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const clientId = String(connection.credentials.clientId || config.oauth.amazonAds.clientId || '');
    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && clientId && config.oauth.amazonAds.clientSecret) {
      accessToken = await refreshAmazonToken({
        clientId,
        clientSecret: config.oauth.amazonAds.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    if (!accessToken || !clientId) {
      throw new Error('Amazon DSP requires Login with Amazon OAuth credentials and Client ID.');
    }
    return discoverDspAdvertisers(accessToken, clientId);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const clientId = String(connection.credentials.clientId || config.oauth.amazonAds.clientId || '');
    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && clientId && config.oauth.amazonAds.clientSecret) {
      accessToken = await refreshAmazonToken({
        clientId,
        clientSecret: config.oauth.amazonAds.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }

    const rawId = String(
      connection.credentials.advertiserId || connection.accountId || ''
    ).trim();
    const { profileId, advertiserId } = splitDspScope(
      rawId,
      String(connection.credentials.profileId || '')
    );

    if (!accessToken || !clientId || !advertiserId) {
      throw new Error('Amazon DSP requires an Access Token, Client ID, and DSP Advertiser ID.');
    }

    // Per Amazon DSP Reporting v3 docs:
    // - Admin seat uses Amazon-Advertising-API-Scope: profileId
    // - Linked ADSP Reports seat uses Amazon-Ads-AccountId: dspAdvertiserId
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Amazon-Advertising-API-ClientId': clientId,
      'Content-Type': 'application/vnd.createasyncreportrequest.v3+json',
    };
    if (profileId) {
      headers['Amazon-Advertising-API-Scope'] = profileId;
    } else {
      headers['Amazon-Ads-AccountId'] = advertiserId;
    }

    const pollHeaders: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Amazon-Advertising-API-ClientId': clientId,
      ...(profileId
        ? { 'Amazon-Advertising-API-Scope': profileId }
        : { 'Amazon-Ads-AccountId': advertiserId }),
    };

    const fullColumns = [
      'date',
      'campaignId',
      'campaignName',
      'impressions',
      'clickThroughs',
      'totalCost',
      'totalPurchases',
      'totalSales',
      'totalAddToCart',
      'totalDetailPageViews',
      'videoStart',
      'videoComplete',
    ];
    const coreColumns = [
      'date',
      'campaignId',
      'campaignName',
      'impressions',
      'clickThroughs',
      'totalCost',
      'totalPurchases',
      'totalSales',
    ];

    const rows: NormalizedMetricRow[] = [];
    // Amazon DSP v3 reporting caps each report at 31 days
    const chunks = splitDateChunks(dateFrom, dateTo, 30);

    for (const chunk of chunks) {
      const requestReport = (columns: string[]) =>
        fetchJsonWithRetry<{ reportId?: string }>(`${AMAZON_ADS_API}/reporting/reports`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: `UNO Data DSP ${chunk.start} ${chunk.end}`,
            startDate: chunk.start,
            endDate: chunk.end,
            configuration: {
              adProduct: 'AMAZON_DSP',
              groupBy: ['campaign'],
              columns,
              filters: [{ field: 'advertiserId', values: [advertiserId] }],
              reportTypeId: 'dspCampaign',
              timeUnit: 'DAILY',
              format: 'GZIP_JSON',
            },
          }),
        });

      let createRes: { reportId?: string };
      try {
        createRes = await requestReport(fullColumns);
      } catch {
        createRes = await requestReport(coreColumns);
      }

      if (!createRes.reportId) continue;

      let downloadUrl = '';
      for (let attempt = 0; attempt < 15; attempt += 1) {
        await new Promise((r) => setTimeout(r, 2500));
        const statusRes = await fetchJsonWithRetry<{ status?: string; url?: string }>(
          `${AMAZON_ADS_API}/reporting/reports/${encodeURIComponent(createRes.reportId)}`,
          { headers: pollHeaders }
        );
        if (statusRes.status === 'COMPLETED' && statusRes.url) {
          downloadUrl = statusRes.url;
          break;
        }
        if (statusRes.status === 'FAILED') {
          throw new Error('Amazon DSP async report generation failed.');
        }
      }

      if (!downloadUrl) continue;

      const dlRes = await fetch(downloadUrl);
      if (!dlRes.ok) {
        throw new Error(`Failed to download Amazon DSP report (${dlRes.status}).`);
      }
      const rawBuf = Buffer.from(await dlRes.arrayBuffer());
      const jsonText =
        rawBuf[0] === 0x1f && rawBuf[1] === 0x8b
          ? zlib.gunzipSync(rawBuf).toString('utf8')
          : rawBuf.toString('utf8');
      const items = JSON.parse(jsonText) as Array<Record<string, unknown>>;

      for (const item of items || []) {
        const date = String(item.date || chunk.end).slice(0, 10);
        const cmpId = String(item.campaignId || item.orderId || '');
        const cmpName = String(item.campaignName || item.orderName || `DSP Campaign ${cmpId}`);
        const spend = Number(Number(item.totalCost ?? item.cost ?? 0).toFixed(2));
        const impressions = Math.round(Number(item.impressions || 0));
        const clicks = Math.round(Number(item.clickThroughs ?? item.clicks ?? 0));
        const conversions = Number(item.totalPurchases ?? item.purchases ?? 0);
        const revenue = Number(Number(item.totalSales ?? item.sales ?? 0).toFixed(2));
        const addToCart = Math.round(Number(item.totalAddToCart ?? item.addToCart ?? 0));
        const landingPageViews = Math.round(Number(item.totalDetailPageViews ?? item.detailPageViews ?? 0));
        const videoViews = Math.round(Number(item.videoStart ?? item.videoStarts ?? 0));
        const videoP100 = Math.round(Number(item.videoComplete ?? item.videoCompleted ?? 0));

        if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) continue;

        rows.push({
          source: 'amazon_dsp',
          connectionId: connection.id,
          accountId: advertiserId,
          accountName: connection.accountName || `Amazon DSP ${advertiserId}`,
          date,
          campaignId: cmpId,
          campaign: cmpName,
          adgroupId: '',
          adgroupName: '',
          adId: '',
          adName: '',
          channel: 'Programmatic DSP',
          currency: connection.currency || 'USD',
          impressions,
          clicks,
          linkClicks: clicks,
          landingPageViews,
          videoViews,
          videoP100,
          spend,
          conversions,
          revenue,
          addToCart,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: item,
        });
      }
    }

    return { rows };
  },
};
