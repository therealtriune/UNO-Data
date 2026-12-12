import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const KLAVIYO_API = 'https://a.klaviyo.com/api';
const KLAVIYO_REVISION = '2026-10-15';

function klaviyoHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Klaviyo-API-Key ${apiKey}`,
    revision: KLAVIYO_REVISION,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

function chunkDateWindows(dateFrom: string, dateTo: string, maxDays: number): Array<{ from: string; to: string }> {
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const windows: Array<{ from: string; to: string }> = [];
  const cursor = new Date(start.getTime());

  while (cursor <= end) {
    const chunkEnd = new Date(cursor.getTime());
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + maxDays - 1);
    const effectiveEnd = chunkEnd < end ? chunkEnd : end;
    windows.push({
      from: cursor.toISOString().slice(0, 10),
      to: effectiveEnd.toISOString().slice(0, 10),
    });
    cursor.setUTCDate(cursor.getUTCDate() + maxDays);
  }
  return windows;
}

async function resolveConversionMetricId(apiKey: string, explicitId?: string): Promise<string | null> {
  if (explicitId?.trim()) return explicitId.trim();
  const headers = klaviyoHeaders(apiKey);
  let nextUrl: string | null = `${KLAVIYO_API}/metrics/`;
  let fallbackId: string | null = null;

  for (let page = 0; page < 5 && nextUrl; page++) {
    const res: {
      data?: Array<{ id: string; attributes?: { name?: string } }>;
      links?: { next?: string };
    } = await fetchJsonWithRetry(nextUrl, { headers });

    for (const metric of res.data || []) {
      const name = String(metric.attributes?.name || '');
      if (name.toLowerCase() === 'placed order') return metric.id;
      if (!fallbackId && /order|purchase|checkout/i.test(name)) {
        fallbackId = metric.id;
      }
    }
    nextUrl = res.links?.next || null;
  }
  return fallbackId;
}

async function fetchKlaviyoAccountInfo(apiKey: string): Promise<{ id: string; name: string; currency: string }> {
  try {
    const res = await fetchJsonWithRetry<{
      data?: Array<{
        id: string;
        attributes?: {
          contact_information?: { organization_name?: string };
          preferred_currency?: string;
        };
      }>;
    }>(`${KLAVIYO_API}/accounts/`, { headers: klaviyoHeaders(apiKey) });
    const acc = res.data?.[0];
    return {
      id: acc?.id || 'klaviyo',
      name: acc?.attributes?.contact_information?.organization_name || 'Klaviyo Account',
      currency: acc?.attributes?.preferred_currency || 'USD',
    };
  } catch {
    return { id: 'klaviyo', name: 'Klaviyo Account', currency: 'USD' };
  }
}

export const klaviyoConnector: ConnectorAdapter = {
  id: 'klaviyo',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!apiKey) return [];
    const acc = await fetchKlaviyoAccountInfo(apiKey);
    return [{ id: acc.id, name: acc.name, currency: acc.currency }];
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('Klaviyo requires a Private API Key (pk_...).');
    }

    const headers = klaviyoHeaders(apiKey);
    const accountInfo = await fetchKlaviyoAccountInfo(apiKey);
    const accountId = connection.accountId || accountInfo.id;
    const accountName = connection.accountName || accountInfo.name;
    const currency = connection.currency || accountInfo.currency || 'USD';

    const conversionMetricId = await resolveConversionMetricId(
      apiKey,
      String(connection.credentials.conversionMetricId || '')
    );

    // 1) Fetch Campaign metadata (Email & SMS) for readable names & send dates
    const campaignMeta = new Map<string, { name: string; channel: string; sendDate: string }>();
    for (const channel of ['email', 'sms']) {
      try {
        let nextUrl: string | null = `${KLAVIYO_API}/campaigns/?filter=${encodeURIComponent(
          `equals(messages.channel,'${channel}')`
        )}`;
        for (let p = 0; p < 10 && nextUrl; p++) {
          const res: {
            data?: Array<{
              id: string;
              attributes?: { name?: string; send_time?: string; updated_at?: string };
            }>;
            links?: { next?: string };
          } = await fetchJsonWithRetry(nextUrl, { headers });
          for (const cmp of res.data || []) {
            const rawDt = cmp.attributes?.send_time || cmp.attributes?.updated_at || dateTo;
            campaignMeta.set(cmp.id, {
              name: cmp.attributes?.name || `Campaign ${cmp.id}`,
              channel: channel === 'sms' ? 'SMS Campaign' : 'Email Campaign',
              sendDate: String(rawDt).slice(0, 10),
            });
          }
          nextUrl = res.links?.next || null;
        }
      } catch (err) {
        console.warn(`[klaviyo] ${channel} campaign catalog skipped:`, err instanceof Error ? err.message : String(err));
      }
    }

    // 2) Fetch Flow metadata for readable names
    const flowMeta = new Map<string, string>();
    try {
      let nextUrl: string | null = `${KLAVIYO_API}/flows/`;
      for (let p = 0; p < 10 && nextUrl; p++) {
        const res: {
          data?: Array<{ id: string; attributes?: { name?: string } }>;
          links?: { next?: string };
        } = await fetchJsonWithRetry(nextUrl, { headers });
        for (const flow of res.data || []) {
          flowMeta.set(flow.id, flow.attributes?.name || `Flow ${flow.id}`);
        }
        nextUrl = res.links?.next || null;
      }
    } catch (err) {
      console.warn('[klaviyo] Flow catalog skipped:', err instanceof Error ? err.message : String(err));
    }

    const rows: NormalizedMetricRow[] = [];
    const baseStats = ['recipients', 'opens_unique', 'clicks_unique'];
    const statsWithConversions = conversionMetricId
      ? [...baseStats, 'conversions', 'conversion_value']
      : baseStats;

    // 3) Campaign Values Report
    try {
      const reportBody: Record<string, unknown> = {
        data: {
          type: 'campaign-values-report',
          attributes: {
            statistics: statsWithConversions,
            timeframe: {
              start: `${dateFrom}T00:00:00+00:00`,
              end: `${dateTo}T23:59:59+00:00`,
            },
            ...(conversionMetricId ? { conversion_metric_id: conversionMetricId } : {}),
          },
        },
      };

      const cmpRes = await fetchJsonWithRetry<{
        data?: {
          attributes?: {
            results?: Array<{
              groupings?: { campaign_id?: string; send_channel?: string };
              statistics?: Record<string, number>;
            }>;
          };
        };
      }>(`${KLAVIYO_API}/campaign-values-reports/`, {
        method: 'POST',
        headers,
        body: JSON.stringify(reportBody),
      });

      for (const item of cmpRes.data?.attributes?.results || []) {
        const cmpId = item.groupings?.campaign_id || 'unknown';
        const meta = campaignMeta.get(cmpId);
        const sendDate =
          meta?.sendDate && meta.sendDate >= dateFrom && meta.sendDate <= dateTo ? meta.sendDate : dateTo;
        const stats = item.statistics || {};
        const sends = Math.round(Number(stats.recipients || 0));
        const opens = Math.round(Number(stats.opens_unique || 0));
        const clicks = Math.round(Number(stats.clicks_unique || 0));
        const conversions = Number(stats.conversions || 0);
        const revenue = Number(stats.conversion_value || 0);
        if (sends === 0 && clicks === 0 && conversions === 0 && revenue === 0) continue;

        const channelLabel =
          meta?.channel ||
          (item.groupings?.send_channel === 'sms' ? 'SMS Campaign' : 'Email Campaign');

        rows.push({
          source: 'klaviyo',
          connectionId: connection.id,
          accountId,
          accountName,
          date: sendDate,
          campaignId: `cmp_${cmpId}`,
          campaign: meta?.name || `Campaign ${cmpId}`,
          adgroupId: channelLabel.toLowerCase().replace(/\s+/g, '_'),
          adgroupName: channelLabel,
          adId: '',
          adName: '',
          channel: 'Email & SMS',
          currency,
          impressions: sends,
          clicks,
          spend: 0,
          sends,
          opens,
          conversions,
          revenue,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: { type: 'campaign', groupings: item.groupings, statistics: stats },
        });
      }
    } catch (err) {
      console.warn('[klaviyo] Campaign values report skipped:', err instanceof Error ? err.message : String(err));
    }

    // 4) Daily Flow Series Report (chunked into 55-day windows because Klaviyo caps daily interval at 60d)
    const windows = chunkDateWindows(dateFrom, dateTo, 55);
    for (let wIdx = 0; wIdx < windows.length; wIdx++) {
      const win = windows[wIdx];
      if (wIdx > 0) {
        // Respect Klaviyo's strict reporting endpoint burst limit
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      try {
        const flowBody: Record<string, unknown> = {
          data: {
            type: 'flow-series-report',
            attributes: {
              statistics: statsWithConversions,
              timeframe: {
                start: `${win.from}T00:00:00+00:00`,
                end: `${win.to}T23:59:59+00:00`,
              },
              interval: 'daily',
              ...(conversionMetricId ? { conversion_metric_id: conversionMetricId } : {}),
            },
          },
        };

        const flowRes = await fetchJsonWithRetry<{
          data?: {
            attributes?: {
              date_times?: string[];
              results?: Array<{
                groupings?: { flow_id?: string; send_channel?: string };
                statistics?: Record<string, number[]>;
              }>;
            };
          };
        }>(`${KLAVIYO_API}/flow-series-reports/`, {
          method: 'POST',
          headers,
          body: JSON.stringify(flowBody),
        });

        const dateTimes = flowRes.data?.attributes?.date_times || [];
        for (const item of flowRes.data?.attributes?.results || []) {
          const flowId = item.groupings?.flow_id || 'unknown';
          const flowName = flowMeta.get(flowId) || `Flow ${flowId}`;
          const stats = item.statistics || {};
          const sendsArr = stats.recipients || [];
          const opensArr = stats.opens_unique || [];
          const clicksArr = stats.clicks_unique || [];
          const convArr = stats.conversions || [];
          const revArr = stats.conversion_value || [];
          const channelLabel = item.groupings?.send_channel === 'sms' ? 'SMS Flow' : 'Email Flow';

          for (let i = 0; i < dateTimes.length; i++) {
            const date = String(dateTimes[i] || '').slice(0, 10);
            if (!date) continue;
            const sends = Math.round(Number(sendsArr[i] || 0));
            const opens = Math.round(Number(opensArr[i] || 0));
            const clicks = Math.round(Number(clicksArr[i] || 0));
            const conversions = Number(convArr[i] || 0);
            const revenue = Number(revArr[i] || 0);
            if (sends === 0 && opens === 0 && clicks === 0 && conversions === 0 && revenue === 0) continue;

            rows.push({
              source: 'klaviyo',
              connectionId: connection.id,
              accountId,
              accountName,
              date,
              campaignId: `flow_${flowId}_${item.groupings?.send_channel || 'email'}`,
              campaign: `Flow — ${flowName}`,
              adgroupId: channelLabel.toLowerCase().replace(/\s+/g, '_'),
              adgroupName: channelLabel,
              adId: '',
              adName: '',
              channel: 'Email & SMS',
              currency,
              impressions: sends,
              clicks,
              spend: 0,
              sends,
              opens,
              conversions,
              revenue,
              sessions: 0,
              users: 0,
              pageviews: 0,
              leads: 0,
              raw: { type: 'flow', flowId, channel: item.groupings?.send_channel },
            });
          }
        }
      } catch (err) {
        console.warn(`[klaviyo] Flow series report (${win.from}..${win.to}) skipped:`, err instanceof Error ? err.message : String(err));
      }
    }

    return { rows };
  },
};
