import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

function parseMailchimpKey(apiKey: string): { key: string; baseUrl: string } {
  const trimmed = apiKey.trim();
  const dashIdx = trimmed.lastIndexOf('-');
  if (dashIdx === -1 || dashIdx === trimmed.length - 1) {
    throw new Error('Invalid Mailchimp API Key format. Expected "<key>-<dc>" (e.g. abc123...-us21).');
  }
  const dc = trimmed.slice(dashIdx + 1).replace(/[^a-z0-9]/gi, '');
  if (!dc) {
    throw new Error('Could not determine Mailchimp datacenter prefix from API Key.');
  }
  return { key: trimmed, baseUrl: `https://${dc}.api.mailchimp.com/3.0` };
}

function mailchimpHeaders(apiKey: string): Record<string, string> {
  const auth = Buffer.from(`anystring:${apiKey}`).toString('base64');
  return {
    Authorization: `Basic ${auth}`,
    Accept: 'application/json',
  };
}

interface MailchimpRootInfo {
  account_id?: string;
  account_name?: string;
  contact?: { company?: string };
}

interface MailchimpReportItem {
  id: string;
  campaign_title?: string;
  subject_line?: string;
  list_id?: string;
  list_name?: string;
  type?: string;
  send_time?: string;
  emails_sent?: number;
  opens?: { opens_total?: number; unique_opens?: number };
  clicks?: { clicks_total?: number; unique_clicks?: number; unique_subscriber_clicks?: number };
  ecommerce?: { total_orders?: number; total_spent?: number; total_revenue?: number };
}

async function fetchAccountInfo(apiKey: string): Promise<{ id: string; name: string }> {
  const { key, baseUrl } = parseMailchimpKey(apiKey);
  try {
    const root = await fetchJsonWithRetry<MailchimpRootInfo>(`${baseUrl}/`, {
      headers: mailchimpHeaders(key),
    });
    return {
      id: root.account_id || 'mailchimp',
      name: root.account_name || root.contact?.company || 'Mailchimp Account',
    };
  } catch {
    return { id: 'mailchimp', name: 'Mailchimp Account' };
  }
}

export const mailchimpConnector: ConnectorAdapter = {
  id: 'mailchimp',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!apiKey) return [];
    const info = await fetchAccountInfo(apiKey);
    return [{ id: info.id, name: info.name, currency: 'USD' }];
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('Mailchimp requires an API Key (format: <key>-<dc>, e.g. ...-us21).');
    }

    const { key, baseUrl } = parseMailchimpKey(apiKey);
    const headers = mailchimpHeaders(key);
    const accountInfo = await fetchAccountInfo(key);
    const accountId = connection.accountId || accountInfo.id;
    const accountName = connection.accountName || accountInfo.name;
    const currency = connection.currency || 'USD';

    const rows: NormalizedMetricRow[] = [];
    const pageSize = 100;

    for (let page = 0; page < 15; page++) {
      const params = new URLSearchParams({
        count: String(pageSize),
        offset: String(page * pageSize),
        since_send_time: `${dateFrom}T00:00:00+00:00`,
        before_send_time: `${dateTo}T23:59:59+00:00`,
      });

      const res = await fetchJsonWithRetry<{ reports?: MailchimpReportItem[]; total_items?: number }>(
        `${baseUrl}/reports?${params.toString()}`,
        { headers }
      );
      const reports = res.reports || [];
      if (reports.length === 0) break;

      for (const rpt of reports) {
        const sendDate = rpt.send_time ? String(rpt.send_time).slice(0, 10) : dateTo;
        if (sendDate < dateFrom || sendDate > dateTo) continue;

        const sends = Math.round(Number(rpt.emails_sent || 0));
        const opens = Math.round(Number(rpt.opens?.unique_opens ?? rpt.opens?.opens_total ?? 0));
        const clicks = Math.round(Number(rpt.clicks?.clicks_total ?? rpt.clicks?.unique_clicks ?? 0));
        const uniqueClicks = Math.round(Number(rpt.clicks?.unique_subscriber_clicks ?? rpt.clicks?.unique_clicks ?? 0));
        const conversions = Number(rpt.ecommerce?.total_orders || 0);
        const revenue = Number((rpt.ecommerce?.total_revenue ?? rpt.ecommerce?.total_spent ?? 0).toFixed(2));

        rows.push({
          source: 'mailchimp',
          connectionId: connection.id,
          accountId,
          accountName,
          date: sendDate,
          campaignId: rpt.id,
          campaign: rpt.campaign_title || rpt.subject_line || `Campaign ${rpt.id}`,
          adgroupId: rpt.list_id || '',
          adgroupName: rpt.list_name || 'Email Audience',
          adId: '',
          adName: rpt.subject_line || '',
          channel: 'Email Marketing',
          currency,
          impressions: sends,
          clicks,
          uniqueClicks,
          linkClicks: clicks,
          spend: 0,
          sends,
          opens,
          conversions,
          revenue,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: rpt as unknown as Record<string, unknown>,
        });
      }

      if (reports.length < pageSize) break;
    }

    return { rows };
  },
};
