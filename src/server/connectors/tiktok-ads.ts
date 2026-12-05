import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const TIKTOK_API = 'https://business-api.tiktok.com/open_api/v1.3';

export const tiktokAdsConnector: ConnectorAdapter = {
  id: 'tiktok_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const appId = config.oauth.tiktok.appId;
    if (!appId) throw new Error('TIKTOK_APP_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      app_id: appId,
      state,
      redirect_uri: redirectUri,
    });
    return `https://business-api.tiktok.com/portal/auth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code }) {
    const { appId, appSecret } = config.oauth.tiktok;
    if (!appId || !appSecret) {
      throw new Error('TIKTOK_APP_ID and TIKTOK_APP_SECRET must be set.');
    }

    const res = await fetchJsonWithRetry<{
      code: number;
      message?: string;
      data?: { access_token: string; advertiser_ids?: string[] };
    }>(`${TIKTOK_API}/oauth2/access_token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: appId,
        secret: appSecret,
        auth_code: code,
      }),
    });

    if (res.code !== 0 || !res.data?.access_token) {
      throw new Error(`TikTok OAuth failed: ${res.message || 'Unknown error'}`);
    }

    const advertiserIds = res.data.advertiser_ids || [];
    const advertiserId = advertiserIds[0] || null;
    let advertiserName = advertiserId ? `Advertiser ${advertiserId}` : 'TikTok Ads';

    // Attempt to fetch human-readable advertiser name
    try {
      const advRes = await fetchJsonWithRetry<{
        code: number;
        data?: { list?: Array<{ advertiser_id: string; advertiser_name: string }> };
      }>(
        `${TIKTOK_API}/oauth2/advertiser/get/?app_id=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}`,
        { headers: { 'Access-Token': res.data.access_token } }
      );
      const match = advRes.data?.list?.find((a) => String(a.advertiser_id) === String(advertiserId));
      if (match?.advertiser_name) advertiserName = match.advertiser_name;
    } catch {
      // Optional name lookup
    }

    return {
      name: advertiserId ? `TikTok Ads — ${advertiserName}` : 'TikTok Ads Account',
      accountId: advertiserId,
      accountName: advertiserName,
      currency: 'USD',
      credentials: {
        accessToken: res.data.access_token,
        advertiserId: advertiserId || '',
        advertiserIds,
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const accessToken = String(connection.credentials.accessToken || '');
    if (!accessToken) throw new Error('No TikTok access token available.');

    const { appId, appSecret } = config.oauth.tiktok;
    if (appId && appSecret) {
      const advRes = await fetchJsonWithRetry<{
        code: number;
        message?: string;
        data?: { list?: Array<{ advertiser_id: string; advertiser_name: string }> };
      }>(
        `${TIKTOK_API}/oauth2/advertiser/get/?app_id=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}`,
        { headers: { 'Access-Token': accessToken } }
      );
      if (advRes.code === 0 && advRes.data?.list) {
        return advRes.data.list.map((a) => ({
          id: String(a.advertiser_id),
          name: a.advertiser_name || `Advertiser ${a.advertiser_id}`,
        }));
      }
    }

    const storedIds = Array.isArray(connection.credentials.advertiserIds)
      ? (connection.credentials.advertiserIds as string[])
      : [];
    return storedIds.map((id) => ({ id: String(id), name: `Advertiser ${id}` }));
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const accessToken = String(connection.credentials.accessToken || '');
    const advertiserId = String(connection.credentials.advertiserId || connection.accountId || '');
    if (!accessToken || !advertiserId) {
      throw new Error('TikTok Ads requires accessToken and advertiserId.');
    }

    // TikTok daily integrated reports require max 30-day spans per request
    const startDt = new Date(`${dateFrom}T00:00:00Z`);
    const endDt = new Date(`${dateTo}T00:00:00Z`);
    const windows: Array<{ start: string; end: string }> = [];
    const cursor = new Date(startDt.getTime());
    while (cursor <= endDt) {
      const chunkEnd = new Date(cursor.getTime());
      chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 29);
      const effectiveEnd = chunkEnd < endDt ? chunkEnd : endDt;
      windows.push({
        start: cursor.toISOString().slice(0, 10),
        end: effectiveEnd.toISOString().slice(0, 10),
      });
      cursor.setUTCDate(cursor.getUTCDate() + 30);
    }

    const rows: NormalizedMetricRow[] = [];

    for (const win of windows) {
      let page = 1;
      let totalPages = 1;

      while (page <= totalPages) {
        const params = new URLSearchParams({
          advertiser_id: advertiserId,
          report_type: 'BASIC',
          data_level: 'AUCTION_CAMPAIGN',
          dimensions: JSON.stringify(['campaign_id', 'stat_time_day']),
          metrics: JSON.stringify([
            'campaign_name',
            'spend',
            'impressions',
            'clicks',
            'conversion',
            'total_complete_payment_rate',
            'value_per_complete_payment',
            'complete_payment',
          ]),
          start_date: win.start,
          end_date: win.end,
          page: String(page),
          page_size: '500',
        });

        const res = await fetchJsonWithRetry<{
          code: number;
          message?: string;
          data?: {
            list?: Array<{
              dimensions: { campaign_id: string; stat_time_day: string };
              metrics: Record<string, string>;
            }>;
            page_info?: { total_page: number };
          };
        }>(`${TIKTOK_API}/report/integrated/get/?${params.toString()}`, {
          headers: { 'Access-Token': accessToken },
        });

        if (res.code !== 0) {
          throw new Error(`TikTok API error (${res.code}): ${res.message || 'Unknown error'}`);
        }

        totalPages = res.data?.page_info?.total_page || 1;
        for (const item of res.data?.list || []) {
          const m = item.metrics || {};
          const date = String(item.dimensions.stat_time_day || '').slice(0, 10);
          const completePayments = Number(m.complete_payment || 0);
          const valuePerPayment = Number(m.value_per_complete_payment || 0);

          rows.push({
            source: 'tiktok_ads',
            connectionId: connection.id,
            accountId: advertiserId,
            accountName: connection.accountName || `Advertiser ${advertiserId}`,
            date,
            campaignId: String(item.dimensions.campaign_id || ''),
            campaign: String(m.campaign_name || item.dimensions.campaign_id || ''),
            adgroupId: '',
            adgroupName: '',
            adId: '',
            adName: '',
            channel: 'Paid Social',
            currency: connection.currency || 'USD',
            impressions: Number(m.impressions || 0),
            clicks: Number(m.clicks || 0),
            spend: Number(m.spend || 0),
            conversions: Number(m.conversion || completePayments || 0),
            revenue: Number((completePayments * valuePerPayment).toFixed(2)),
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads: 0,
            raw: item as unknown as Record<string, unknown>,
          });
        }
        page += 1;
      }
    }

    return { rows };
  },
};
