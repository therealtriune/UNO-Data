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

    const advertiserId = res.data.advertiser_ids?.[0] || null;
    return {
      name: advertiserId ? `TikTok Ads — ${advertiserId}` : 'TikTok Ads Account',
      accountId: advertiserId,
      accountName: advertiserId ? `Advertiser ${advertiserId}` : 'TikTok Ads',
      currency: 'USD',
      credentials: {
        accessToken: res.data.access_token,
        advertiserId: advertiserId || '',
      },
    };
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

    const rows: NormalizedMetricRow[] = [];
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
        start_date: dateFrom,
        end_date: dateTo,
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

    return { rows };
  },
};
