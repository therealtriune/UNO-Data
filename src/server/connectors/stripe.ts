import type { NormalizedCommerceOrder, NormalizedMetricRow } from '../../shared/types.js';
import {
  generateDemoCommerceOrders,
  hashCustomerIdentifier,
  parseAttributionFromUrl,
} from '../services/utm-parser.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

export const stripeConnector: ConnectorAdapter = {
  id: 'stripe',

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        orders: generateDemoCommerceOrders(connection, 'stripe', dateFrom, dateTo),
      };
    }

    const apiKey = String(connection.credentials.apiKey || '');
    if (!apiKey) {
      throw new Error('Stripe requires a Restricted API Key (rk_live_... or sk_...).');
    }

    const gte = Math.floor(new Date(`${dateFrom}T00:00:00Z`).getTime() / 1000);
    const lte = Math.floor(new Date(`${dateTo}T23:59:59Z`).getTime() / 1000);

    const buckets = new Map<string, NormalizedMetricRow>();
    const orders: NormalizedCommerceOrder[] = [];
    const seenCustomers = new Set<string>();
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
          customer?: string | null;
          billing_details?: { email?: string | null };
          metadata?: Record<string, string>;
        }>;
        has_more?: boolean;
      }>(`https://api.stripe.com/v1/charges?${params.toString()}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });

      const items = page.data || [];
      for (const charge of items) {
        if (!charge.paid || charge.status !== 'succeeded') continue;
        const date = new Date(charge.created * 1000).toISOString().slice(0, 10);
        const grossDollars = charge.amount / 100;
        const refundedDollars = (charge.amount_refunded || 0) / 100;
        const netDollars = Math.max(0, grossDollars - refundedDollars);
        const currency = (charge.currency || 'usd').toUpperCase();
        const meta = charge.metadata || {};
        const attr = parseAttributionFromUrl(meta.landing_url || meta.landing_site || '', meta.referrer || '', {
          utmSource: meta.utm_source,
          utmMedium: meta.utm_medium,
          utmCampaign: meta.utm_campaign,
          utmContent: meta.utm_content,
          utmTerm: meta.utm_term,
          clickIdType: meta.fbclid ? 'fbclid' : meta.gclid ? 'gclid' : meta.ttclid ? 'ttclid' : '',
          clickId: meta.fbclid || meta.gclid || meta.ttclid || '',
        });

        const customerHash = hashCustomerIdentifier(charge.customer || charge.billing_details?.email || '');
        const explicitNew = meta.is_new_customer?.toLowerCase();
        const isNewCustomer =
          explicitNew === 'true' || explicitNew === '1'
            ? true
            : explicitNew === 'false' || explicitNew === '0'
            ? false
            : Boolean(!charge.invoice && (!customerHash || !seenCustomers.has(customerHash)));
        if (customerHash) seenCustomers.add(customerHash);

        orders.push({
          connectionId: connection.id,
          source: 'stripe',
          accountId: connection.accountId || 'stripe_account',
          accountName: connection.accountName || 'Stripe Account',
          orderId: charge.id,
          orderDate: date,
          orderedAt: new Date(charge.created * 1000).toISOString(),
          currency,
          grossRevenue: Number(grossDollars.toFixed(2)),
          netRevenue: Number(netDollars.toFixed(2)),
          refundedAmount: Number(refundedDollars.toFixed(2)),
          customerHash,
          isNewCustomer,
          utmSource: attr.utmSource,
          utmMedium: attr.utmMedium,
          utmCampaign: attr.utmCampaign,
          utmContent: attr.utmContent,
          utmTerm: attr.utmTerm,
          clickIdType: attr.clickIdType,
          clickId: attr.clickId,
          referringDomain: attr.referringDomain,
          attributedChannel: attr.attributedChannel,
        });

        const campaign =
          attr.utmCampaign || (charge.invoice ? 'Stripe Subscriptions & Invoices' : 'Stripe One-Time Charges');
        const campaignId = attr.utmCampaign
          ? attr.utmCampaign.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 64)
          : charge.invoice
          ? 'stripe_invoices'
          : 'stripe_onetime';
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
            currency,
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

    return { rows: Array.from(buckets.values()), orders };
  },
};
