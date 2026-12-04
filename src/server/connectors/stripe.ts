import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

export const stripeConnector: ConnectorAdapter = {
  id: 'stripe',

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const apiKey = String(connection.credentials.apiKey || '');
    if (!apiKey) {
      throw new Error('Stripe requires a Restricted API Key (rk_live_... or sk_...).');
    }

    const gte = Math.floor(new Date(`${dateFrom}T00:00:00Z`).getTime() / 1000);
    const lte = Math.floor(new Date(`${dateTo}T23:59:59Z`).getTime() / 1000);

    const buckets = new Map<string, NormalizedMetricRow>();
    let startingAfter: string | null = null;
    let hasMore = true;

    while (hasMore) {
      const params = new URLSearchParams({
        'created[gte]': String(gte),
        'created[lte]': String(lte),
        limit: '100',
      });
      if (startingAfter) params.set('starting_after', startingAfter);

      const page = await fetchJsonWithRetry<{
        data?: Array<{
          id: string;
          created: number;
          amount: number;
          amount_refunded: number;
          currency: string;
          paid: boolean;
          status: string;
          description?: string;
          invoice?: string | null;
        }>;
        has_more?: boolean;
      }>(`https://api.stripe.com/v1/charges?${params.toString()}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });

      const items = page.data || [];
      for (const charge of items) {
        if (!charge.paid || charge.status !== 'succeeded') continue;
        const date = new Date(charge.created * 1000).toISOString().slice(0, 10);
        const netDollars = (charge.amount - (charge.amount_refunded || 0)) / 100;
        const campaign = charge.invoice ? 'Stripe Subscriptions & Invoices' : 'Stripe One-Time Charges';
        const campaignId = charge.invoice ? 'stripe_invoices' : 'stripe_onetime';
        const key = `${date}|${campaignId}`;
        const existing = buckets.get(key);

        if (existing) {
          existing.conversions += 1;
          existing.revenue = Number((existing.revenue + netDollars).toFixed(2));
        } else {
          buckets.set(key, {
            source: 'stripe',
            connectionId: connection.id,
            accountId: connection.accountId || 'stripe_account',
            accountName: connection.accountName || 'Stripe Account',
            date,
            campaignId,
            campaign,
            adgroupId: 'billing',
            adgroupName: 'Stripe Billing',
            adId: '',
            adName: '',
            channel: 'Billing',
            currency: (charge.currency || 'usd').toUpperCase(),
            impressions: 0,
            clicks: 0,
            spend: 0,
            conversions: 1,
            revenue: Number(netDollars.toFixed(2)),
            sessions: 0,
            users: 0,
            pageviews: 0,
            leads: 0,
          });
        }
      }

      hasMore = Boolean(page.has_more && items.length > 0);
      startingAfter = items.length > 0 ? items[items.length - 1].id : null;
    }

    return { rows: Array.from(buckets.values()) };
  },
};
