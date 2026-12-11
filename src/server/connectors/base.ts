import type { ConnectorId, NormalizedMetricRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { StoredConnection } from '../db/repository.js';
import { formatIsoDate } from '../../shared/fields.js';

export interface OAuthExchangeResult {
  name: string;
  accountId: string | null;
  accountName: string | null;
  currency?: string;
  credentials: Record<string, unknown>;
}

export interface ConnectorSyncResult {
  rows: NormalizedMetricRow[];
  updatedCredentials?: Record<string, unknown>;
}

export interface DiscoveredAccount {
  id: string;
  name: string;
  currency?: string;
  extra?: string;
}

export interface ConnectorAdapter {
  readonly id: ConnectorId;
  getOAuthUrl?(params: {
    config: AppConfig;
    state: string;
    redirectUri: string;
    metadata?: Record<string, unknown>;
  }): string;
  exchangeOAuthCode?(params: {
    config: AppConfig;
    code: string;
    redirectUri: string;
    metadata?: Record<string, unknown>;
  }): Promise<OAuthExchangeResult>;
  discoverAccounts?(params: {
    connection: StoredConnection;
    config: AppConfig;
  }): Promise<DiscoveredAccount[]>;
  fetchMetrics(params: {
    connection: StoredConnection;
    config: AppConfig;
    dateFrom: string;
    dateTo: string;
  }): Promise<ConnectorSyncResult>;
}

export async function fetchJsonWithRetry<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {},
  maxRetries = 3
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, init);
      const text = await res.text();
      let parsed: unknown = {};
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { raw: text };
        }
      }

      if (res.ok) {
        return parsed as T;
      }

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : Math.min(8000, 400 * Math.pow(2, attempt));
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}: ${text.slice(0, 320)}`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries && !lastError.message.startsWith('HTTP 4')) {
        await new Promise((resolve) => setTimeout(resolve, 400 * Math.pow(2, attempt)));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError || new Error('Request failed');
}

export function enumerateDates(dateFrom: string, dateTo: string): string[] {
  const result: string[] = [];
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const cursor = new Date(start.getTime());
  while (cursor <= end && result.length < 400) {
    result.push(formatIsoDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

function seededRand(seedStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

interface DemoCampaignBlueprint {
  id: string;
  name: string;
  adgroup: string;
  ad: string;
  channel: string;
  dailySpend: number;
  ctr: number;
  cpc: number;
  cvr: number;
  aov: number;
  sessionsBase?: number;
  leadsRatio?: number;
}

const DEMO_BLUEPRINTS: Record<ConnectorId, { accountId: string; accountName: string; campaigns: DemoCampaignBlueprint[] }> = {
  meta_ads: {
    accountId: 'act_884201933',
    accountName: 'UNO Main Ad Account (Meta)',
    campaigns: [
      { id: 'meta_cmp_1', name: 'Prospecting — Broad Video UGC', adgroup: 'Lookalike 2% Purchasers', ad: 'Hook_A_9x16', channel: 'Paid Social', dailySpend: 420, ctr: 0.018, cpc: 1.15, cvr: 0.042, aov: 128 },
      { id: 'meta_cmp_2', name: 'Retargeting — 30d Site Visitors', adgroup: 'DPA Catalog', ad: 'Carousel_Bestsellers', channel: 'Paid Social', dailySpend: 165, ctr: 0.031, cpc: 0.85, cvr: 0.088, aov: 145 },
      { id: 'meta_cmp_3', name: 'Advantage+ Shopping — Core', adgroup: 'Auto Placements', ad: 'Static_Offer_Q4', channel: 'Paid Social', dailySpend: 310, ctr: 0.022, cpc: 1.05, cvr: 0.056, aov: 136 },
    ],
  },
  google_ads: {
    accountId: '492-810-3341',
    accountName: 'UNO Search & PMax (Google)',
    campaigns: [
      { id: 'gads_cmp_1', name: 'Search — Brand Exact', adgroup: 'Brand Core', ad: 'RSA_Brand_v2', channel: 'Paid Search', dailySpend: 140, ctr: 0.145, cpc: 0.62, cvr: 0.115, aov: 152 },
      { id: 'gads_cmp_2', name: 'Search — Non-Brand High Intent', adgroup: 'Category Exact', ad: 'RSA_Solution_v4', channel: 'Paid Search', dailySpend: 380, ctr: 0.052, cpc: 2.35, cvr: 0.068, aov: 168 },
      { id: 'gads_cmp_3', name: 'Performance Max — All Products', adgroup: 'Feed Only', ad: 'PMax_Asset_Main', channel: 'Paid Search', dailySpend: 290, ctr: 0.026, cpc: 1.12, cvr: 0.059, aov: 142 },
    ],
  },
  ga4: {
    accountId: 'prop_391044821',
    accountName: 'unoent.com — GA4 Production',
    campaigns: [
      { id: 'ga4_organic', name: 'google / organic', adgroup: 'Organic Search', ad: '(not set)', channel: 'Organic Search', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.034, aov: 132, sessionsBase: 1450 },
      { id: 'ga4_direct', name: '(direct) / (none)', adgroup: 'Direct', ad: '(not set)', channel: 'Direct', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.048, aov: 146, sessionsBase: 860 },
      { id: 'ga4_email', name: 'klaviyo / email — Weekly Digest', adgroup: 'Lifecycle', ad: 'Newsletter', channel: 'Email', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.064, aov: 158, sessionsBase: 410 },
    ],
  },
  tiktok_ads: {
    accountId: '729840112239481',
    accountName: 'UNO TikTok Ads Manager',
    campaigns: [
      { id: 'tt_cmp_1', name: 'TikTok — Spark Ads Creators', adgroup: 'Interest + Broad 18-44', ad: 'Creator_Alex_03', channel: 'Paid Social', dailySpend: 230, ctr: 0.015, cpc: 0.78, cvr: 0.032, aov: 118 },
      { id: 'tt_cmp_2', name: 'TikTok — Retargeting Video', adgroup: 'Engaged 14d', ad: 'Demo_Clip_15s', channel: 'Paid Social', dailySpend: 95, ctr: 0.024, cpc: 0.64, cvr: 0.061, aov: 125 },
    ],
  },
  linkedin_ads: {
    accountId: '509223814',
    accountName: 'UNO B2B Sponsored (LinkedIn)',
    campaigns: [
      { id: 'li_cmp_1', name: 'ABM — VP Marketing & RevOps', adgroup: 'Enterprise US/CA', ad: 'CaseStudy_LeadGen', channel: 'Paid Social', dailySpend: 210, ctr: 0.0085, cpc: 6.4, cvr: 0.095, aov: 640, leadsRatio: 1.4 },
      { id: 'li_cmp_2', name: 'Thought Leadership — Retargeting', adgroup: 'Website Visitors 90d', ad: 'Founder_Post_02', channel: 'Paid Social', dailySpend: 90, ctr: 0.014, cpc: 4.1, cvr: 0.072, aov: 520, leadsRatio: 1.2 },
    ],
  },
  linkedin_organic: {
    accountId: '98204115',
    accountName: 'UNO Marketing Creative (LinkedIn Page)',
    campaigns: [
      { id: 'li_org_98204115', name: 'UNO Marketing Creative — Organic Page', adgroup: 'Company Page', ad: '', channel: 'Organic Social', dailySpend: 0, ctr: 0.032, cpc: 0, cvr: 0, aov: 0, sessionsBase: 2600 },
    ],
  },
  shopify: {
    accountId: 'uno-store.myshopify.com',
    accountName: 'UNO Flagship Store (Shopify)',
    campaigns: [
      { id: 'shop_online', name: 'Online Store — Checkout', adgroup: 'Web', ad: 'Direct Checkout', channel: 'Ecommerce', dailySpend: 0, ctr: 0, cpc: 0, cvr: 1, aov: 144, sessionsBase: 48 },
      { id: 'shop_sub', name: 'Subscriptions — Recurring', adgroup: 'Recharge', ad: 'Monthly Renewal', channel: 'Ecommerce', dailySpend: 0, ctr: 0, cpc: 0, cvr: 1, aov: 89, sessionsBase: 26 },
    ],
  },
  woocommerce: {
    accountId: 'shop.unomarketing.net',
    accountName: 'UNO Store (WooCommerce)',
    campaigns: [
      { id: 'woo_checkout', name: 'WooCommerce — Paid Social UTM', adgroup: 'meta / paid_social', ad: 'Store Checkout', channel: 'Ecommerce', dailySpend: 0, ctr: 0, cpc: 0, cvr: 1, aov: 132, sessionsBase: 34 },
      { id: 'woo_organic', name: 'WooCommerce (google / organic)', adgroup: 'google / organic', ad: 'Store Checkout', channel: 'Ecommerce', dailySpend: 0, ctr: 0, cpc: 0, cvr: 1, aov: 118, sessionsBase: 22 },
    ],
  },
  stripe: {
    accountId: 'acct_1UNOProdLive',
    accountName: 'UNO Billing (Stripe)',
    campaigns: [
      { id: 'stripe_pro', name: 'Pro Plan Subscriptions', adgroup: 'Monthly Recurring', ad: 'Invoice Paid', channel: 'Billing', dailySpend: 0, ctr: 0, cpc: 0, cvr: 1, aov: 199, sessionsBase: 19 },
      { id: 'stripe_ent', name: 'Enterprise Annual Contracts', adgroup: 'Annual Invoices', ad: 'Wire/Card', channel: 'Billing', dailySpend: 0, ctr: 0, cpc: 0, cvr: 1, aov: 1200, sessionsBase: 3 },
    ],
  },
  hubspot: {
    accountId: 'hub_24198201',
    accountName: 'UNO Revenue Hub (HubSpot)',
    campaigns: [
      { id: 'hs_inbound', name: 'Inbound Demo Requests', adgroup: 'Organic & Paid', ad: 'Demo Funnel', channel: 'CRM', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.24, aov: 1850, sessionsBase: 14, leadsRatio: 1 },
      { id: 'hs_outbound', name: 'Outbound Enterprise SDR', adgroup: 'Sequence Q4', ad: 'Cold Email', channel: 'CRM', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.16, aov: 2600, sessionsBase: 9, leadsRatio: 1 },
    ],
  },
  salesforce: {
    accountId: '00D5f00000UNOOrg',
    accountName: 'UNO Enterprise CRM (Salesforce)',
    campaigns: [
      { id: 'sf_ent', name: 'Enterprise Direct Pipeline', adgroup: 'Mid-Market & Ent', ad: 'Closed Won', channel: 'CRM', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.28, aov: 3400, sessionsBase: 7, leadsRatio: 1 },
      { id: 'sf_partner', name: 'Agency Partner Referrals', adgroup: 'Channel Sales', ad: 'Closed Won', channel: 'CRM', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0.35, aov: 2150, sessionsBase: 5, leadsRatio: 1 },
    ],
  },
};

export function generateDemoMetrics(
  connection: StoredConnection,
  dateFrom: string,
  dateTo: string
): NormalizedMetricRow[] {
  const blueprint = DEMO_BLUEPRINTS[connection.connectorId];
  const dates = enumerateDates(dateFrom, dateTo);
  const rows: NormalizedMetricRow[] = [];

  for (const date of dates) {
    const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();
    const weekdayFactor = dayOfWeek === 0 || dayOfWeek === 6 ? 0.84 : 1.07;

    for (const cmp of blueprint.campaigns) {
      const r1 = seededRand(`${connection.id}:${date}:${cmp.id}:1`);
      const r2 = seededRand(`${connection.id}:${date}:${cmp.id}:2`);
      const variance = 0.78 + r1 * 0.46;
      const qualityVar = 0.85 + r2 * 0.32;

      if (cmp.dailySpend > 0) {
        const spend = Number((cmp.dailySpend * weekdayFactor * variance).toFixed(2));
        const clicks = Math.max(1, Math.round(spend / (cmp.cpc * (0.9 + r2 * 0.2))));
        const impressions = Math.max(clicks, Math.round(clicks / (cmp.ctr * qualityVar)));
        const conversions = Number((clicks * cmp.cvr * qualityVar).toFixed(2));
        const revenue = Number((conversions * cmp.aov * (0.9 + r1 * 0.2)).toFixed(2));
        const leads = cmp.leadsRatio ? Math.round(conversions * cmp.leadsRatio) : 0;

        rows.push({
          source: connection.connectorId,
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignId: cmp.id,
          campaign: cmp.name,
          adgroupId: `${cmp.id}_ag`,
          adgroupName: cmp.adgroup,
          adId: `${cmp.id}_ad`,
          adName: cmp.ad,
          channel: cmp.channel,
          currency: connection.currency || 'USD',
          impressions,
          clicks,
          spend,
          conversions,
          revenue,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads,
          raw: { demo: true },
        });
      } else if (connection.connectorId === 'ga4') {
        const sessions = Math.max(10, Math.round((cmp.sessionsBase || 500) * weekdayFactor * variance));
        const users = Math.round(sessions * (0.76 + r2 * 0.1));
        const pageviews = Math.round(sessions * (2.3 + r1 * 0.8));
        const conversions = Number((sessions * cmp.cvr * qualityVar).toFixed(2));
        const revenue = Number((conversions * cmp.aov).toFixed(2));

        rows.push({
          source: 'ga4',
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignId: cmp.id,
          campaign: cmp.name,
          adgroupId: `${cmp.id}_ag`,
          adgroupName: cmp.adgroup,
          adId: '',
          adName: '',
          channel: cmp.channel,
          currency: connection.currency || 'USD',
          impressions: 0,
          clicks: 0,
          spend: 0,
          conversions,
          revenue,
          sessions,
          users,
          pageviews,
          leads: 0,
          raw: { demo: true },
        });
      } else if (connection.connectorId === 'linkedin_organic') {
        const impressions = Math.max(100, Math.round((cmp.sessionsBase || 2000) * weekdayFactor * variance));
        const reach = Math.round(impressions * (0.64 + r2 * 0.14));
        const clicks = Math.max(1, Math.round(impressions * (cmp.ctr || 0.03) * qualityVar));
        const reactions = Math.max(1, Math.round(impressions * (0.014 + r1 * 0.01)));
        const comments = Math.round(reactions * (0.12 + r2 * 0.08));
        const shares = Math.round(reactions * (0.09 + r1 * 0.06));
        const follows = Math.max(0, Math.round(impressions * (0.002 + r2 * 0.002)));
        const pageviews = Math.round(clicks * (1.3 + r1 * 0.5));
        const users = Math.round(pageviews * 0.72);

        rows.push({
          source: 'linkedin_organic',
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignGroup: 'Organic Social',
          campaignId: cmp.id,
          campaign: cmp.name,
          objective: 'COMMUNITY_MANAGEMENT',
          buyingType: 'ORGANIC',
          adgroupId: `${cmp.id}_ag`,
          adgroupName: cmp.adgroup,
          adId: '',
          adName: '',
          channel: cmp.channel,
          currency: connection.currency || 'USD',
          impressions,
          reach,
          frequency: reach > 0 ? Number((impressions / reach).toFixed(4)) : 0,
          clicks,
          linkClicks: clicks,
          spend: 0,
          engagements: clicks + reactions + comments + shares,
          reactions,
          comments,
          shares,
          follows,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users,
          pageviews,
          leads: 0,
          raw: { demo: true },
        });
      } else {
        // Shopify, Stripe, HubSpot, Salesforce
        const volume = Math.max(1, Math.round((cmp.sessionsBase || 15) * weekdayFactor * variance));
        const isCrm = connection.connectorId === 'hubspot' || connection.connectorId === 'salesforce';
        const leads = isCrm ? volume : 0;
        const conversions = isCrm ? Math.max(1, Math.round(volume * cmp.cvr * qualityVar)) : volume;
        const revenue = Number((conversions * cmp.aov * (0.88 + r2 * 0.25)).toFixed(2));

        rows.push({
          source: connection.connectorId,
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignId: cmp.id,
          campaign: cmp.name,
          adgroupId: `${cmp.id}_ag`,
          adgroupName: cmp.adgroup,
          adId: `${cmp.id}_ad`,
          adName: cmp.ad,
          channel: cmp.channel,
          currency: connection.currency || 'USD',
          impressions: 0,
          clicks: 0,
          spend: 0,
          conversions,
          revenue,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads,
          raw: { demo: true },
        });
      }
    }
  }

  return rows;
}
