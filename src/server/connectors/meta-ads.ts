import type { BreakdownType, NormalizedBreakdownRow, NormalizedMetricRow, NormalizedPeriodRollup } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
} from './base.js';

export const GRAPH_VERSION = process.env.META_GRAPH_VERSION?.trim() || 'v22.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export interface MetaConversionMappingConfig {
  conversionEvent?: string;
  leadEvent?: string;
  attributionWindow?: string;
}

const DEFAULT_PURCHASE_EVENTS = [
  'purchase',
  'omni_purchase',
  'offsite_conversion.fb_pixel_purchase',
];
const DEFAULT_LEAD_EVENTS = [
  'lead',
  'onsite_conversion.lead_grouped',
  'offsite_conversion.fb_pixel_lead',
];
const VALID_ATTRIBUTION_WINDOWS = new Set([
  '1d_click',
  '7d_click',
  '28d_click',
  '1d_view',
  '7d_view',
  '28d_view',
  'default',
]);

function parseEventPriority(custom: string | undefined, defaults: string[]): string[] {
  const extras = (custom || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...extras, ...defaults]));
}

export function pickMetaAction(
  rawList: unknown,
  preferredTypes?: string[],
  attributionWindow?: string
): number {
  if (!Array.isArray(rawList)) return 0;
  const list = rawList as Array<Record<string, unknown>>;
  const win =
    attributionWindow && VALID_ATTRIBUTION_WINDOWS.has(attributionWindow) && attributionWindow !== 'default'
      ? attributionWindow
      : undefined;
  const readVal = (entry: Record<string, unknown>): number => {
    if (win && entry[win] !== undefined) return Number(entry[win] || 0);
    return Number(entry.value || 0);
  };
  if (preferredTypes && preferredTypes.length > 0) {
    for (const t of preferredTypes) {
      const match = list.find((a) => a.action_type === t);
      if (match && ((win && match[win] !== undefined) || match.value !== undefined)) {
        return readVal(match);
      }
    }
    return 0;
  }
  return list.reduce((sum, a) => sum + readVal(a), 0);
}

export function resolveMetaConversions(
  item: Record<string, unknown>,
  config?: MetaConversionMappingConfig
): { conversions: number; revenue: number; leads: number } {
  const convTypes = parseEventPriority(config?.conversionEvent, DEFAULT_PURCHASE_EVENTS);
  const leadTypes = parseEventPriority(config?.leadEvent, DEFAULT_LEAD_EVENTS);
  const win = config?.attributionWindow?.trim();
  return {
    conversions: pickMetaAction(item.actions, convTypes, win),
    revenue: pickMetaAction(item.action_values, convTypes, win),
    leads: pickMetaAction(item.actions, leadTypes, win),
  };
}

export const metaAdsConnector: ConnectorAdapter = {
  id: 'meta_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.meta.clientId;
    if (!clientId) throw new Error('META_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      scope: 'ads_read',
      response_type: 'code',
    });
    return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.meta;
    if (!clientId || !clientSecret) {
      throw new Error('META_CLIENT_ID and META_CLIENT_SECRET must be set.');
    }

    const tokenParams = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
    });
    const shortRes = await fetchJsonWithRetry<{ access_token: string }>(
      `${GRAPH_BASE}/oauth/access_token?${tokenParams.toString()}`
    );

    // Exchange for long-lived 60-day token
    const longParams = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: clientId,
      client_secret: clientSecret,
      fb_exchange_token: shortRes.access_token,
    });
    const longRes = await fetchJsonWithRetry<{ access_token: string; expires_in?: number }>(
      `${GRAPH_BASE}/oauth/access_token?${longParams.toString()}`
    );

    const accessToken = longRes.access_token || shortRes.access_token;
    const accountsRes = await fetchJsonWithRetry<{
      data?: Array<{ id: string; name?: string; currency?: string }>;
    }>(`${GRAPH_BASE}/me/adaccounts?fields=id,name,currency&access_token=${encodeURIComponent(accessToken)}`);

    const primary = accountsRes.data?.[0];
    return {
      name: primary?.name ? `Meta Ads — ${primary.name}` : 'Meta Ads Account',
      accountId: primary?.id || null,
      accountName: primary?.name || null,
      currency: primary?.currency || 'USD',
      credentials: {
        accessToken,
        accountId: primary?.id || '',
        expiresAt: longRes.expires_in ? Date.now() + longRes.expires_in * 1000 : null,
      },
    };
  },

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const accessToken = String(connection.credentials.accessToken || '');
    if (!accessToken) throw new Error('No Meta access token available.');

    const results: Array<{ id: string; name: string; currency?: string; extra?: string }> = [];
    let nextUrl: string | null =
      `${GRAPH_BASE}/me/adaccounts?fields=id,name,currency,account_status&limit=100&access_token=${encodeURIComponent(accessToken)}`;

    const STATUS_LABELS: Record<number, string> = {
      1: 'Active',
      2: 'Disabled',
      3: 'Unsettled',
      7: 'Pending Review',
      9: 'In Grace Period',
      100: 'Pending Closure',
      101: 'Closed',
    };

    while (nextUrl && results.length < 500) {
      const page: {
        data?: Array<{
          id: string;
          name?: string;
          currency?: string;
          account_status?: number;
        }>;
        paging?: { next?: string };
      } = await fetchJsonWithRetry(nextUrl);

      for (const acc of page.data || []) {
        const statusLabel = acc.account_status ? STATUS_LABELS[acc.account_status] : undefined;
        results.push({
          id: acc.id,
          name: acc.name || acc.id,
          currency: acc.currency,
          extra: [acc.currency, statusLabel].filter(Boolean).join(' · ') || undefined,
        });
      }
      nextUrl = page.paging?.next || null;
    }

    return results;
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
    }

    const accessToken = String(connection.credentials.accessToken || '');
    const rawAccountId = String(connection.credentials.accountId || connection.accountId || '');
    if (!accessToken || !rawAccountId) {
      throw new Error('Meta Ads connection requires accessToken and accountId.');
    }

    const mappingConfig: MetaConversionMappingConfig = {
      conversionEvent: typeof connection.credentials.conversionEvent === 'string'
        ? connection.credentials.conversionEvent.trim()
        : undefined,
      leadEvent: typeof connection.credentials.leadEvent === 'string'
        ? connection.credentials.leadEvent.trim()
        : undefined,
      attributionWindow: typeof connection.credentials.attributionWindow === 'string'
        ? connection.credentials.attributionWindow.trim()
        : undefined,
    };
    const validAttrWin =
      mappingConfig.attributionWindow &&
      VALID_ATTRIBUTION_WINDOWS.has(mappingConfig.attributionWindow) &&
      mappingConfig.attributionWindow !== 'default'
        ? mappingConfig.attributionWindow
        : undefined;

    const actId = rawAccountId.startsWith('act_') ? rawAccountId : `act_${rawAccountId}`;
    const fields = [
      'date_start',
      'account_id',
      'account_name',
      'account_currency',
      'campaign_id',
      'campaign_name',
      'adset_id',
      'adset_name',
      'ad_id',
      'ad_name',
      'objective',
      'buying_type',
      'impressions',
      'reach',
      'frequency',
      'clicks',
      'unique_clicks',
      'inline_link_clicks',
      'outbound_clicks',
      'spend',
      'actions',
      'action_values',
      'video_play_actions',
      'video_thruplay_watched_actions',
      'video_p25_watched_actions',
      'video_p50_watched_actions',
      'video_p75_watched_actions',
      'video_p100_watched_actions',
    ].join(',');

    const pickAction = (rawList: unknown, preferredTypes?: string[]): number =>
      pickMetaAction(rawList, preferredTypes, validAttrWin);

    const rows: NormalizedMetricRow[] = [];

    // Chunk into 90-day windows so multi-year backfills (e.g. 730 days) never hit Meta Insights timeouts
    const startDt = new Date(`${dateFrom}T00:00:00Z`);
    const endDt = new Date(`${dateTo}T00:00:00Z`);
    const windows: Array<{ since: string; until: string }> = [];
    const cursor = new Date(startDt.getTime());
    while (cursor <= endDt) {
      const chunkEnd = new Date(cursor.getTime());
      chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 89);
      const effectiveEnd = chunkEnd < endDt ? chunkEnd : endDt;
      windows.push({
        since: cursor.toISOString().slice(0, 10),
        until: effectiveEnd.toISOString().slice(0, 10),
      });
      cursor.setUTCDate(cursor.getUTCDate() + 90);
    }

    for (const win of windows) {
      const params = new URLSearchParams({
        level: 'ad',
        time_increment: '1',
        time_range: JSON.stringify({ since: win.since, until: win.until }),
        fields,
        limit: '500',
        access_token: accessToken,
      });
      if (validAttrWin) {
        params.set('action_attribution_windows', JSON.stringify([validAttrWin, 'default']));
      }

      let nextUrl: string | null = `${GRAPH_BASE}/${actId}/insights?${params.toString()}`;
      let pageCount = 0;

      while (nextUrl && pageCount < 40) {
        pageCount += 1;
        const page: {
          data?: Array<Record<string, unknown>>;
          paging?: { next?: string };
        } = await fetchJsonWithRetry(nextUrl);

        for (const item of page.data || []) {
          const impressions = Number(item.impressions || 0);
          const reach = Number(item.reach || 0);
          const frequency = Number(item.frequency || (reach > 0 ? impressions / reach : 0));

          const { conversions, revenue, leads } = resolveMetaConversions(item, mappingConfig);
          const linkClicks =
            Number(item.inline_link_clicks || 0) || pickAction(item.actions, ['link_click']);
          const outboundClicks = pickAction(item.outbound_clicks, ['outbound_click']) || pickAction(item.outbound_clicks);
          const landingPageViews = pickAction(item.actions, ['landing_page_view', 'omni_landing_page_view']);
          const engagements = pickAction(item.actions, ['post_engagement']);
          const companyPageClicks = pickAction(item.actions, ['page_engagement']);
          const reactions = pickAction(item.actions, ['post_reaction']);
          const comments = pickAction(item.actions, ['comment']);
          const shares = pickAction(item.actions, ['post']);
          const saves = pickAction(item.actions, ['onsite_conversion.post_save']);
          const follows = pickAction(item.actions, ['like']);
          const videoViews =
            pickAction(item.actions, ['video_view']) ||
            pickAction(item.video_play_actions, ['video_view']) ||
            pickAction(item.video_play_actions);
          const videoThruplays =
            pickAction(item.video_thruplay_watched_actions, ['video_view']) ||
            pickAction(item.video_thruplay_watched_actions);
          const videoP25 =
            pickAction(item.video_p25_watched_actions, ['video_view']) ||
            pickAction(item.video_p25_watched_actions);
          const videoP50 =
            pickAction(item.video_p50_watched_actions, ['video_view']) ||
            pickAction(item.video_p50_watched_actions);
          const videoP75 =
            pickAction(item.video_p75_watched_actions, ['video_view']) ||
            pickAction(item.video_p75_watched_actions);
          const videoP100 =
            pickAction(item.video_p100_watched_actions, ['video_view']) ||
            pickAction(item.video_p100_watched_actions);
          const addToCart = pickAction(item.actions, [
            'add_to_cart',
            'omni_add_to_cart',
            'offsite_conversion.fb_pixel_add_to_cart',
          ]);
          const initiateCheckout = pickAction(item.actions, [
            'initiate_checkout',
            'omni_initiated_checkout',
            'offsite_conversion.fb_pixel_initiate_checkout',
          ]);
          const completeRegistration = pickAction(item.actions, [
            'complete_registration',
            'omni_complete_registration',
            'offsite_conversion.fb_pixel_complete_registration',
          ]);
          const messagingConversations = pickAction(item.actions, [
            'onsite_conversion.messaging_conversation_started_7d',
            'onsite_conversion.messaging_first_reply',
          ]);

          rows.push({
            source: 'meta_ads',
            connectionId: connection.id,
            accountId: String(item.account_id || actId),
            accountName: String(connection.accountName || item.account_name || actId),
            date: String(item.date_start),
            campaignGroup: '',
            campaignId: String(item.campaign_id || ''),
            campaign: String(item.campaign_name || ''),
            objective: String(item.objective || ''),
            buyingType: String(item.buying_type || ''),
            adgroupId: String(item.adset_id || ''),
            adgroupName: String(item.adset_name || ''),
            adId: String(item.ad_id || ''),
            adName: String(item.ad_name || ''),
            channel: 'Paid Social',
            currency: String(item.account_currency || connection.currency || 'USD'),
            impressions,
            reach,
            frequency,
            clicks: Number(item.clicks || 0),
            uniqueClicks: Number(item.unique_clicks || 0),
            linkClicks,
            outboundClicks,
            landingPageViews,
            spend: Number(item.spend || 0),
            engagements,
            reactions,
            comments,
            shares,
            saves,
            follows,
            companyPageClicks,
            otherEngagements: 0,
            videoViews,
            videoThruplays,
            videoP25,
            videoP50,
            videoP75,
            videoP100,
            conversions,
            postClickConversions: 0,
            postViewConversions: 0,
            revenue,
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads,
            leadFormOpens: 0,
            addToCart,
            initiateCheckout,
            completeRegistration,
            messagingConversations,
            sends: 0,
            opens: 0,
            raw: item,
          });
        }

        nextUrl = page.paging?.next || null;
      }
    }

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const bdSpecs: Array<{
        type: BreakdownType;
        param: string;
        dim1: string;
        dim2?: string;
      }> = [
        { type: 'geo', param: 'country', dim1: 'country' },
        { type: 'device', param: 'device_platform', dim1: 'device_platform' },
        { type: 'placement', param: 'publisher_platform,platform_position', dim1: 'publisher_platform', dim2: 'platform_position' },
        { type: 'age_gender', param: 'age,gender', dim1: 'age', dim2: 'gender' },
      ];
      const bdFields =
        'date_start,account_id,account_name,account_currency,campaign_id,campaign_name,impressions,reach,clicks,spend,actions,action_values';

      await Promise.allSettled(
        bdSpecs.map(async (spec) => {
          try {
            for (const win of windows) {
              const params = new URLSearchParams({
                level: 'campaign',
                time_increment: '1',
                time_range: JSON.stringify({ since: win.since, until: win.until }),
                breakdowns: spec.param,
                fields: bdFields,
                limit: '500',
                access_token: accessToken,
              });
              if (validAttrWin) {
                params.set('action_attribution_windows', JSON.stringify([validAttrWin, 'default']));
              }
              let nextUrl: string | null = `${GRAPH_BASE}/${actId}/insights?${params.toString()}`;
              let bdPages = 0;
              while (nextUrl && bdPages < 25) {
                bdPages += 1;
                const page: {
                  data?: Array<Record<string, unknown>>;
                  paging?: { next?: string };
                } = await fetchJsonWithRetry(nextUrl, {}, 2, 25_000);
                for (const item of page.data || []) {
                  const d1 = String(item[spec.dim1] || '').trim();
                  if (!d1) continue;
                  const d2 = spec.dim2 ? String(item[spec.dim2] || '').trim() : '';
                  const bdConv = resolveMetaConversions(item, mappingConfig);
                  breakdowns.push({
                    source: 'meta_ads',
                    connectionId: connection.id,
                    accountId: String(item.account_id || actId),
                    accountName: String(connection.accountName || item.account_name || actId),
                    date: String(item.date_start),
                    breakdownType: spec.type,
                    dimension1: d1,
                    dimension2: d2,
                    campaignId: String(item.campaign_id || ''),
                    campaign: String(item.campaign_name || ''),
                    currency: String(item.account_currency || connection.currency || 'USD'),
                    spend: Number(item.spend || 0),
                    impressions: Number(item.impressions || 0),
                    reach: Number(item.reach || 0),
                    clicks: Number(item.clicks || 0),
                    conversions: bdConv.conversions,
                    revenue: bdConv.revenue,
                    leads: bdConv.leads,
                  });
                }
                nextUrl = page.paging?.next || null;
              }
            }
          } catch (err) {
            console.warn(`[meta_ads] Breakdown ${spec.type} skipped:`, err instanceof Error ? err.message : String(err));
          }
        })
      );
    }

    const periodRollups: NormalizedPeriodRollup[] = [];
    if (dateFrom !== dateTo) {
      try {
        const rollupParams = new URLSearchParams({
          level: 'account',
          time_range: JSON.stringify({ since: dateFrom, until: dateTo }),
          fields: 'account_id,account_name,reach,frequency,unique_clicks',
          limit: '10',
          access_token: accessToken,
        });
        const rollupRes = await fetchJsonWithRetry<{
          data?: Array<{
            account_id?: string;
            account_name?: string;
            reach?: string | number;
            frequency?: string | number;
            unique_clicks?: string | number;
          }>;
        }>(`${GRAPH_BASE}/${actId}/insights?${rollupParams.toString()}`, {}, 2, 20_000);
        const first = rollupRes.data?.[0];
        const exactReach = Number(first?.reach || 0);
        if (exactReach > 0) {
          periodRollups.push({
            connectionId: connection.id,
            source: 'meta_ads',
            accountId: String(first?.account_id || actId),
            accountName: String(connection.accountName || first?.account_name || actId),
            dateFrom,
            dateTo,
            reach: exactReach,
            users: 0,
            frequency: Number(first?.frequency || 0),
            uniqueClicks: Number(first?.unique_clicks || 0),
          });
        }
      } catch (err) {
        console.warn('[meta_ads] Deduplicated period rollup skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    return { rows, breakdowns, periodRollups };
  },
};
