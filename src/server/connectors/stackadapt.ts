import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const STACKADAPT_GRAPHQL_URL = 'https://api.stackadapt.com/graphql';

async function stackAdaptGraphql<T>(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const res = await fetchJsonWithRetry<{
    data?: T;
    errors?: Array<{ message?: string }>;
  }>(STACKADAPT_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, ...(variables ? { variables } : {}) }),
  });

  if (res.errors && res.errors.length > 0 && !res.data) {
    throw new Error(`StackAdapt GraphQL error: ${res.errors[0].message || 'Request failed'}`);
  }
  return (res.data || {}) as T;
}

async function listStackAdaptAdvertisers(
  apiKey: string
): Promise<Array<{ id: string; name: string; currency: string }>> {
  const data = await stackAdaptGraphql<{
    advertisers?: {
      nodes?: Array<{ id?: string | number; name?: string }>;
      edges?: Array<{ node?: { id?: string | number; name?: string } }>;
    };
  }>(
    apiKey,
    `query ListAdvertisers {
      advertisers(first: 100) {
        nodes { id name }
      }
    }`
  );

  const rawNodes =
    data.advertisers?.nodes ||
    (data.advertisers?.edges || []).map((e) => e.node).filter(Boolean);

  return rawNodes
    .filter((a): a is { id: string | number; name?: string } => Boolean(a && a.id !== undefined && a.id !== null))
    .map((a) => ({
      id: String(a.id),
      name: a.name || `StackAdapt ${a.id}`,
      currency: 'USD',
    }));
}

interface DeliveryReportNode {
  period?: { startTime?: string; endTime?: string; date?: string };
  date?: string;
  campaign?: { id?: string | number; name?: string; channel?: string; advertiser?: { id?: string | number; name?: string } };
  advertiser?: { id?: string | number; name?: string };
  impressions?: number;
  uniqueImpressions?: number;
  clicks?: number;
  cost?: number;
  spend?: number;
  conversions?: number;
  conversionRevenue?: number;
  revenue?: number;
  engagements?: number;
  videoStarts?: number;
  videoCompletions?: number;
}

async function fetchStackAdaptCampaignDelivery(
  apiKey: string,
  dateFrom: string,
  dateTo: string,
  advertiserId?: string
): Promise<DeliveryReportNode[]> {
  const filterArg = advertiserId ? `advertiserIds: [${JSON.stringify(advertiserId)}],` : '';

  const query = `query CampaignDeliveryReport {
    campaignDelivery(
      startDate: "${dateFrom}",
      endDate: "${dateTo}",
      granularity: DAILY,
      dataType: TABLE,
      ${filterArg}
      first: 100
    ) {
      status
      nodes {
        period { startTime endTime }
        campaign {
          id
          name
          channel
          advertiser { id name }
        }
        impressions
        uniqueImpressions
        clicks
        cost
        conversions
        conversionRevenue
        engagements
        videoStarts
        videoCompletions
      }
    }
  }`;

  // StackAdapt builds delivery reports asynchronously; poll up to 8 times if status is PENDING/IN_PROGRESS
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const res = await stackAdaptGraphql<{
      campaignDelivery?: {
        status?: string;
        nodes?: DeliveryReportNode[];
        edges?: Array<{ node?: DeliveryReportNode }>;
      };
    }>(apiKey, query);

    const payload = res.campaignDelivery;
    const status = String(payload?.status || '').toUpperCase();
    const nodes =
      payload?.nodes ||
      (payload?.edges || []).map((e) => e.node).filter((n): n is DeliveryReportNode => Boolean(n));

    if (nodes.length > 0 || (status && !['PENDING', 'IN_PROGRESS', 'PROCESSING', 'RUNNING'].includes(status))) {
      return nodes;
    }

    await new Promise((r) => setTimeout(r, 2500));
  }

  return [];
}

export const stackadaptConnector: ConnectorAdapter = {
  id: 'stackadapt',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const apiKey = String(connection.credentials.apiKey || connection.credentials.accessToken || '').trim();
    if (!apiKey) throw new Error('StackAdapt GraphQL API Token is required.');
    return listStackAdaptAdvertisers(apiKey);
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const apiKey = String(connection.credentials.apiKey || connection.credentials.accessToken || '').trim();
    if (!apiKey) {
      throw new Error('StackAdapt requires a GraphQL API Token (issued by StackAdapt support/account rep).');
    }

    const selectedAdvId = String(
      connection.credentials.advertiserId || connection.accountId || ''
    ).trim();

    const deliveryNodes = await fetchStackAdaptCampaignDelivery(
      apiKey,
      dateFrom,
      dateTo,
      selectedAdvId || undefined
    );

    const rows: NormalizedMetricRow[] = [];
    for (const node of deliveryNodes) {
      const rawDate = node.period?.startTime || node.date || dateTo;
      const date = String(rawDate).slice(0, 10);
      const cmpId = String(node.campaign?.id || '');
      const cmpName = node.campaign?.name || (cmpId ? `Campaign ${cmpId}` : 'StackAdapt Campaign');
      const advId = String(node.campaign?.advertiser?.id || node.advertiser?.id || selectedAdvId || 'stackadapt');
      const advName =
        node.campaign?.advertiser?.name ||
        node.advertiser?.name ||
        connection.accountName ||
        `StackAdapt ${advId}`;

      const spend = Number(Number(node.cost ?? node.spend ?? 0).toFixed(2));
      const impressions = Math.round(Number(node.impressions || 0));
      const reach = Math.round(Number(node.uniqueImpressions || 0));
      const clicks = Math.round(Number(node.clicks || 0));
      const engagements = Math.round(Number(node.engagements || 0));
      const videoViews = Math.round(Number(node.videoStarts || 0));
      const videoP100 = Math.round(Number(node.videoCompletions || 0));
      const conversions = Number(node.conversions || 0);
      const revenue = Number(Number(node.conversionRevenue ?? node.revenue ?? 0).toFixed(2));

      if (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && revenue === 0) continue;

      rows.push({
        source: 'stackadapt',
        connectionId: connection.id,
        accountId: advId,
        accountName: advName,
        date,
        campaignId: cmpId,
        campaign: cmpName,
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: node.campaign?.channel || 'Programmatic DSP',
        currency: connection.currency || 'USD',
        impressions,
        reach,
        clicks,
        linkClicks: clicks,
        engagements,
        videoViews,
        videoP100,
        spend,
        conversions,
        revenue,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
        raw: node as unknown as Record<string, unknown>,
      });
    }

    return { rows };
  },
};
