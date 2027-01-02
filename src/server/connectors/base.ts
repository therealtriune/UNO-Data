import type {
  ConnectorId,
  NormalizedBreakdownRow,
  NormalizedBudgetRow,
  NormalizedCommerceOrder,
  NormalizedMetricRow,
  NormalizedPeriodRollup,
} from '../../shared/types.js';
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
  /** `rows` is everything the connection has for the synced dates, so older rows on those dates are stale. */
  replacesDateRange?: boolean;
  breakdowns?: NormalizedBreakdownRow[];
  budgets?: NormalizedBudgetRow[];
  periodRollups?: NormalizedPeriodRollup[];
  orders?: NormalizedCommerceOrder[];
  updatedCredentials?: Record<string, unknown>;
}

export interface DiscoveredAccount {
  id: string;
  name: string;
  currency?: string;
  extra?: string;
  loginCustomerId?: string;
  isManager?: boolean;
}

export interface TokenRefreshHooks {
  /** Immediately persists rotated OAuth credentials (and propagates to sibling accounts) before metrics requests finish. */
  onCredentialsUpdated?: (updatedCredentials: Record<string, unknown>) => Promise<void>;
  /** Executes the token refresh inside a distributed lock and reloads fresh credentials if a sibling just rotated them. */
  withTokenRefreshLock?: <T>(fn: (latestCredentials: Record<string, unknown>) => Promise<T>) => Promise<T>;
}

export async function runLockedTokenRefresh<
  T extends { accessToken: string; updatedCredentials?: Record<string, unknown> },
>(
  connectionCredentials: Record<string, unknown>,
  hooks: TokenRefreshHooks,
  refreshFn: (latestCredentials: Record<string, unknown>) => Promise<T>
): Promise<T> {
  const execute = async (latestCreds: Record<string, unknown>) => {
    const res = await refreshFn(latestCreds);
    if (res.updatedCredentials && hooks.onCredentialsUpdated) {
      await hooks.onCredentialsUpdated(res.updatedCredentials);
    }
    return res;
  };
  return hooks.withTokenRefreshLock ? hooks.withTokenRefreshLock(execute) : execute(connectionCredentials);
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
  discoverAccounts?(
    params: {
      connection: StoredConnection;
      config: AppConfig;
    } & TokenRefreshHooks
  ): Promise<DiscoveredAccount[]>;
  fetchMetrics(
    params: {
      connection: StoredConnection;
      config: AppConfig;
      dateFrom: string;
      dateTo: string;
    } & TokenRefreshHooks
  ): Promise<ConnectorSyncResult>;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

export async function fetchJsonWithRetry<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {},
  maxRetries = 3,
  timeoutMs = 30_000
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const parentSignal = init.signal;
    const onParentAbort = () => controller.abort();
    if (parentSignal) {
      if (parentSignal.aborted) controller.abort();
      else parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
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
        // Cap retry-after sleep to 10s so a long platform Retry-After header never hangs a sync
        const delayMs =
          retryAfter > 0
            ? Math.min(10_000, retryAfter * 1000)
            : Math.min(8_000, 400 * Math.pow(2, attempt));
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}: ${text.slice(0, 1000)}`);
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = isAbort
        ? new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s from ${new URL(url).hostname}`)
        : err instanceof Error
        ? err
        : new Error(String(err));
      if (attempt < maxRetries && !lastError.message.startsWith('HTTP 4')) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(8_000, 400 * Math.pow(2, attempt))));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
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
  microsoft_ads: {
    accountId: '180945123',
    accountName: 'UNO Bing Search (Microsoft Ads)',
    campaigns: [
      { id: 'ms_cmp_1', name: 'Bing Search — Brand Exact', adgroup: 'Brand Core', ad: 'RSA_Brand', channel: 'Paid Search', dailySpend: 68, ctr: 0.118, cpc: 0.48, cvr: 0.105, aov: 162 },
      { id: 'ms_cmp_2', name: 'Bing Search — High-Intent Desktop', adgroup: 'Non-Brand Exact', ad: 'RSA_Commercial', channel: 'Paid Search', dailySpend: 135, ctr: 0.044, cpc: 1.72, cvr: 0.064, aov: 174 },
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
  google_search_console: {
    accountId: 'sc-domain:unomarketing.net',
    accountName: 'unomarketing.net (Search Console)',
    campaigns: [
      { id: 'gsc_home', name: 'https://www.unomarketing.net/', adgroup: 'Organic Search', ad: '', channel: 'Organic Search', dailySpend: 0, ctr: 0.058, cpc: 0, cvr: 0, aov: 0, sessionsBase: 4800 },
      { id: 'gsc_services', name: 'https://www.unomarketing.net/services', adgroup: 'Organic Search', ad: '', channel: 'Organic Search', dailySpend: 0, ctr: 0.036, cpc: 0, cvr: 0, aov: 0, sessionsBase: 2900 },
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
  klaviyo: {
    accountId: 'klaviyo_prod',
    accountName: 'UNO Lifecycle (Klaviyo)',
    campaigns: [
      { id: 'kl_flow_welcome', name: 'Flow — Welcome Series', adgroup: 'Email Flow', ad: 'Welcome #1', channel: 'Email & SMS', dailySpend: 0, ctr: 0.048, cpc: 0, cvr: 0.032, aov: 138, sessionsBase: 1450 },
      { id: 'kl_flow_cart', name: 'Flow — Abandoned Checkout', adgroup: 'Email Flow', ad: 'Cart Reminder', channel: 'Email & SMS', dailySpend: 0, ctr: 0.068, cpc: 0, cvr: 0.085, aov: 152, sessionsBase: 620 },
      { id: 'kl_cmp_drop', name: 'Campaign — Weekly Drop Newsletter', adgroup: 'Email Campaign', ad: 'Newsletter', channel: 'Email & SMS', dailySpend: 0, ctr: 0.034, cpc: 0, cvr: 0.018, aov: 129, sessionsBase: 3200 },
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
  sfmc: {
    accountId: '514009912',
    accountName: 'UNO Marketing Cloud BU (SFMC)',
    campaigns: [
      { id: 'sfmc_email_newsletter', name: 'Monthly Health & Wellness Digest', adgroup: 'SFMC Email Studio', ad: 'Your Monthly Update', channel: 'Email Marketing', dailySpend: 0, ctr: 0.039, cpc: 0, cvr: 0, aov: 0, sessionsBase: 4200 },
      { id: 'sfmc_email_journey', name: 'Patient Awareness Journey — Email', adgroup: 'SFMC Email Studio', ad: 'Learn More About Our Specialists', channel: 'Email Marketing', dailySpend: 0, ctr: 0.052, cpc: 0, cvr: 0, aov: 0, sessionsBase: 1850 },
      { id: 'sfmc_sms_reminder', name: 'Community Screening Outreach — SMS', adgroup: 'SFMC MobileConnect', ad: 'SMS Alert', channel: 'SMS Marketing', dailySpend: 0, ctr: 0.088, cpc: 0, cvr: 0, aov: 0, sessionsBase: 1120 },
    ],
  },
  mailchimp: {
    accountId: 'mc_us21_9921',
    accountName: 'UNO Newsletter & Lists (Mailchimp)',
    campaigns: [
      { id: 'mc_cmp_weekly', name: 'Weekly Client Digest', adgroup: 'Main Audience', ad: 'Regular Email', channel: 'Email Marketing', dailySpend: 0, ctr: 0.042, cpc: 0, cvr: 0.028, aov: 142, sessionsBase: 2800 },
      { id: 'mc_cmp_promo', name: 'Seasonal Offer Announcement', adgroup: 'VIP Customers', ad: 'Regular Email', channel: 'Email Marketing', dailySpend: 0, ctr: 0.061, cpc: 0, cvr: 0.046, aov: 165, sessionsBase: 1450 },
    ],
  },
  meta_organic: {
    accountId: '104829104821',
    accountName: 'UNO Creative Studio (IG & FB Organic)',
    campaigns: [
      { id: 'fb_page_organic', name: 'UNO Creative Studio (Facebook Page)', adgroup: 'Facebook Page', ad: '', channel: 'Organic Social', dailySpend: 0, ctr: 0.036, cpc: 0, cvr: 0, aov: 0, sessionsBase: 3400 },
      { id: 'ig_profile_organic', name: '@unomarketing (Instagram Business)', adgroup: 'Instagram Business', ad: '', channel: 'Organic Social', dailySpend: 0, ctr: 0.048, cpc: 0, cvr: 0, aov: 0, sessionsBase: 5200 },
    ],
  },
  callrail: {
    accountId: 'ACC881209341',
    accountName: 'UNO Inbound Calls (CallRail)',
    campaigns: [
      { id: 'cr_google_ads', name: 'Google Ads Calls', adgroup: 'google / cpc', ad: 'Call Tracking', channel: 'Call Tracking', dailySpend: 0, ctr: 0.84, cpc: 0, cvr: 0.48, aov: 380, sessionsBase: 24 },
      { id: 'cr_gbp_organic', name: 'Google Business Profile Calls', adgroup: 'google / organic', ad: 'Call Tracking', channel: 'Call Tracking', dailySpend: 0, ctr: 0.79, cpc: 0, cvr: 0.41, aov: 310, sessionsBase: 16 },
    ],
  },
  siteimprove: {
    accountId: 'si_demo_site_01',
    accountName: 'Siteimprove Demo Site',
    campaigns: [
      { id: 'si_site_health', name: 'Digital Quality & Traffic', adgroup: 'All Pages', ad: 'Site Overview', channel: 'Web Quality & Analytics', dailySpend: 0, ctr: 0, cpc: 0, cvr: 0, aov: 0, sessionsBase: 1650 },
    ],
  },
  google_business_profile: {
    accountId: 'locations/9910421882',
    accountName: 'UNO Flagship Clinic (Google Business Profile)',
    campaigns: [
      { id: 'gbp_loc_main', name: 'UNO Flagship Clinic (GBP)', adgroup: 'Google Search & Maps', ad: '', channel: 'Local SEO', dailySpend: 0, ctr: 0.062, cpc: 0, cvr: 0.038, aov: 0, sessionsBase: 2100 },
    ],
  },
  youtube_analytics: {
    accountId: 'UC88210UNOStudio',
    accountName: 'UNO Media Channel (YouTube)',
    campaigns: [
      { id: 'yt_ch_main', name: 'UNO Media Channel (YouTube)', adgroup: 'YouTube Channel', ad: '', channel: 'Organic Video', dailySpend: 0, ctr: 0.055, cpc: 0, cvr: 0, aov: 0, sessionsBase: 4100 },
    ],
  },
  pinterest_ads: {
    accountId: '549761002381',
    accountName: 'UNO Visual Discovery (Pinterest Ads)',
    campaigns: [
      { id: 'pin_cmp_1', name: 'Catalog Sales: Spring Lookbook', adgroup: 'Lifestyle & Decor', ad: 'Idea_Pin_01', channel: 'Paid Social', dailySpend: 145, ctr: 0.012, cpc: 0.68, cvr: 0.038, aov: 134 },
      { id: 'pin_cmp_2', name: 'Retargeting: Pin Engagers 30d', adgroup: 'Site Visitors', ad: 'Shopping_Carousel', channel: 'Paid Social', dailySpend: 75, ctr: 0.019, cpc: 0.54, cvr: 0.064, aov: 148 },
    ],
  },
  snapchat_ads: {
    accountId: 'snap_adacct_40192',
    accountName: 'UNO Snap Growth (Snapchat Ads)',
    campaigns: [
      { id: 'snap_cmp_1', name: 'Snap Story Prospecting 18-34', adgroup: 'Broad US Mobile', ad: 'Vertical_UGC_04', channel: 'Paid Social', dailySpend: 160, ctr: 0.014, cpc: 0.72, cvr: 0.029, aov: 112 },
      { id: 'snap_cmp_2', name: 'Snap Dynamic Retargeting', adgroup: 'Cart Abandoners', ad: 'Collection_Ad_02', channel: 'Paid Social', dailySpend: 65, ctr: 0.023, cpc: 0.58, cvr: 0.058, aov: 124 },
    ],
  },
  reddit_ads: {
    accountId: 't2_uno_ads_902',
    accountName: 'UNO Community Ads (Reddit Ads)',
    campaigns: [
      { id: 'red_cmp_1', name: 'Subreddit Targeting: High Intent', adgroup: 'r/marketing & r/entrepreneur', ad: 'Promoted_Post_AMA', channel: 'Paid Social', dailySpend: 110, ctr: 0.009, cpc: 1.35, cvr: 0.044, aov: 295, leadsRatio: 1.1 },
      { id: 'red_cmp_2', name: 'Reddit Retargeting: Blog Readers', adgroup: 'Pixel Audience 30d', ad: 'Case_Study_Card', channel: 'Paid Social', dailySpend: 55, ctr: 0.015, cpc: 0.92, cvr: 0.068, aov: 320, leadsRatio: 1.2 },
    ],
  },
  amazon_ads: {
    accountId: '2810945520192',
    accountName: 'UNO Marketplace US (Amazon Ads)',
    campaigns: [
      { id: 'amz_sp_brand', name: 'Sponsored Products: Brand Defense', adgroup: 'Exact Keywords', ad: 'B0UNO001', channel: 'Retail Media', dailySpend: 180, ctr: 0.0075, cpc: 0.88, cvr: 0.145, aov: 68 },
      { id: 'amz_sp_cat', name: 'Sponsored Products: Category Conquest', adgroup: 'Phrase & ASIN Targets', ad: 'B0UNO002', channel: 'Retail Media', dailySpend: 240, ctr: 0.0052, cpc: 1.18, cvr: 0.098, aov: 74 },
    ],
  },
  amazon_dsp: {
    accountId: 'ENTITY3DSP99412',
    accountName: 'UNO Programmatic US (Amazon DSP)',
    campaigns: [
      { id: 'adsp_ctv_1', name: 'Prime Video & Fire TV Streaming Awareness', adgroup: 'In-Market Shoppers', ad: 'Streaming_TV_30s', channel: 'Programmatic DSP', dailySpend: 340, ctr: 0.0032, cpc: 2.35, cvr: 0.042, aov: 118 },
      { id: 'adsp_ret_2', name: 'DSP Display Retargeting: Product Viewers', adgroup: 'DPV 30d Lookback', ad: 'REC_Dynamic_300x250', channel: 'Programmatic DSP', dailySpend: 195, ctr: 0.0068, cpc: 1.24, cvr: 0.088, aov: 96 },
    ],
  },
  apple_ads: {
    accountId: '3910482',
    accountName: 'UNO Mobile Apps US (Apple Ads)',
    campaigns: [
      { id: 'asa_brand_1', name: 'App Store Search: Brand Exact US', adgroup: 'Exact Brand Terms', ad: 'App_ID_14902819', channel: 'App Store Search', dailySpend: 165, ctr: 0.092, cpc: 1.48, cvr: 0.42, aov: 0 },
      { id: 'asa_cat_2', name: 'App Store Search: Category Discovery', adgroup: 'Search Match & Broad', ad: 'App_ID_14902819', channel: 'App Store Search', dailySpend: 210, ctr: 0.058, cpc: 2.05, cvr: 0.27, aov: 0 },
    ],
  },
  adroll: {
    accountId: '1B7FE86503D853E1BBA3EE',
    accountName: 'UNO Display & ABM (AdRoll)',
    campaigns: [
      { id: 'adr_cmp_1', name: 'Web Retargeting: Cart & Pricing Visitors', adgroup: '30d High Intent', ad: 'Dynamic_Banner_300x250', channel: 'Programmatic Display', dailySpend: 135, ctr: 0.0062, cpc: 1.45, cvr: 0.056, aov: 245 },
      { id: 'adr_cmp_2', name: 'ABM Display: Target Account List', adgroup: 'Enterprise Decision Makers', ad: 'ABM_Display_728x90', channel: 'Programmatic Display', dailySpend: 95, ctr: 0.0044, cpc: 1.92, cvr: 0.038, aov: 410 },
    ],
  },
  stackadapt: {
    accountId: 'sa_adv_4821',
    accountName: 'UNO Programmatic Seat (StackAdapt)',
    campaigns: [
      { id: 'sa_cmp_1', name: 'CTV & Video Awareness: Regional Reach', adgroup: 'Connected TV 15s/30s', ad: 'CTV_Brand_Spot_30s', channel: 'Programmatic DSP', dailySpend: 260, ctr: 0.0038, cpc: 2.15, cvr: 0.028, aov: 310 },
      { id: 'sa_cmp_2', name: 'Native Content & Display Retargeting', adgroup: 'Contextual + Site Visitors', ad: 'Native_Editorial_01', channel: 'Programmatic DSP', dailySpend: 145, ctr: 0.0081, cpc: 1.12, cvr: 0.052, aov: 265 },
    ],
  },
  chatgpt_ads: {
    accountId: 'adacct_uno_gpt_01',
    accountName: 'UNO AI Search & Discovery (ChatGPT Ads)',
    campaigns: [
      { id: 'gpt_cmp_1', name: 'ChatGPT Sponsored — High-Intent Solutions', adgroup: 'Contextual Prompt Intent', ad: 'Sponsored_Card_Core_v1', channel: 'AI Ads', dailySpend: 225, ctr: 0.042, cpc: 1.65, cvr: 0.068, aov: 185 },
      { id: 'gpt_cmp_2', name: 'ChatGPT Sponsored — Product Comparison', adgroup: 'Category Research Prompts', ad: 'Sponsored_Offer_Compare', channel: 'AI Ads', dailySpend: 140, ctr: 0.031, cpc: 1.42, cvr: 0.054, aov: 162 },
    ],
  },
  google_sheets_source: {
    accountId: 'sheet_offline_media_2026',
    accountName: 'Offline Media & Custom KPIs (Google Sheets)',
    campaigns: [
      { id: 'off_tv_1', name: 'Regional Broadcast TV — Prime Time', adgroup: 'DMA Broadcast', ad: '30s_Brand_Anthem', channel: 'TV', dailySpend: 680, ctr: 0.002, cpc: 4.5, cvr: 0.09, aov: 290, leadsRatio: 0.6 },
      { id: 'off_ooh_2', name: 'Metro Billboards & Transit OOH', adgroup: 'Freeway Digital Boards', ad: 'OOH_Board_Creative_A', channel: 'OOH', dailySpend: 390, ctr: 0.0018, cpc: 3.8, cvr: 0.06, aov: 260, leadsRatio: 0.45 },
      { id: 'off_radio_3', name: 'Drive-Time Radio & Podcast Reads', adgroup: 'Morning Commute', ad: 'Host_Read_60s', channel: 'Radio', dailySpend: 210, ctr: 0.004, cpc: 2.9, cvr: 0.08, aov: 240, leadsRatio: 0.7 },
    ],
  },
  dv360: {
    accountId: 'dv360_adv_742019',
    accountName: 'UNO Enterprise Programmatic (DV360)',
    campaigns: [
      { id: 'dv360_ctv_1', name: 'DV360 CTV — Connected TV Reach', adgroup: 'YouTube TV & Hulu PMP', ad: 'CTV_Brand_30s', channel: 'Programmatic DSP', dailySpend: 410, ctr: 0.0034, cpc: 2.4, cvr: 0.036, aov: 275 },
      { id: 'dv360_disp_2', name: 'DV360 Open Exchange — In-Market Display', adgroup: 'Custom Affinity Segments', ad: 'HTML5_300x250', channel: 'Programmatic DSP', dailySpend: 230, ctr: 0.0065, cpc: 1.35, cvr: 0.052, aov: 215 },
    ],
  },
  the_trade_desk: {
    accountId: 'ttd_adv_9012x',
    accountName: 'UNO Enterprise CTV & Audio (The Trade Desk)',
    campaigns: [
      { id: 'ttd_ctv_1', name: 'TTD CTV — Premium Streaming Deals', adgroup: 'UID2 Household Reach', ad: 'Streaming_Spot_30s', channel: 'Programmatic DSP', dailySpend: 495, ctr: 0.0031, cpc: 2.55, cvr: 0.038, aov: 310 },
      { id: 'ttd_audio_2', name: 'TTD Digital Audio & Native Retargeting', adgroup: 'Spotify & Open Web', ad: 'Audio_Companion_30s', channel: 'Programmatic DSP', dailySpend: 185, ctr: 0.0072, cpc: 1.28, cvr: 0.058, aov: 225 },
    ],
  },
  tiktok_organic: {
    accountId: 'tt_org_uno_01',
    accountName: '@unomarketing (TikTok Organic)',
    campaigns: [
      { id: 'tt_org_vid', name: 'TikTok Organic Profile Videos', adgroup: 'Short-Form Video Feed', ad: '', channel: 'Organic Social', dailySpend: 0, ctr: 0.048, cpc: 0, cvr: 0, aov: 0, sessionsBase: 6200 },
    ],
  },
  invoca: {
    accountId: 'inv_net_4402',
    accountName: 'UNO Enterprise Call Attribution (Invoca)',
    campaigns: [
      { id: 'inv_search_1', name: 'Paid Search — Inbound Appointment Calls', adgroup: 'Google Ads Call Extensions', ad: 'Phone Call', channel: 'Call Tracking', dailySpend: 0, ctr: 0.86, cpc: 0, cvr: 0.52, aov: 420, sessionsBase: 32 },
      { id: 'inv_offline_2', name: 'Direct & TV Response Toll-Free Lines', adgroup: 'Regional TV & Direct', ad: 'Phone Call', channel: 'Call Tracking', dailySpend: 0, ctr: 0.81, cpc: 0, cvr: 0.46, aov: 380, sessionsBase: 19 },
    ],
  },
  calltrackingmetrics: {
    accountId: 'ctm_acct_8821',
    accountName: 'UNO Clinic Lines (CallTrackingMetrics)',
    campaigns: [
      { id: 'ctm_google_1', name: 'Google Search — Dynamic Number Insertion', adgroup: 'Google Organic & Paid', ad: 'Phone Call', channel: 'Call Tracking', dailySpend: 0, ctr: 0.84, cpc: 0, cvr: 0.48, aov: 360, sessionsBase: 26 },
      { id: 'ctm_gbp_2', name: 'Local Maps & Directory Call Lines', adgroup: 'Google Business Profile', ad: 'Phone Call', channel: 'Call Tracking', dailySpend: 0, ctr: 0.79, cpc: 0, cvr: 0.44, aov: 310, sessionsBase: 15 },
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
      } else if (connection.connectorId === 'google_search_console') {
        const impressions = Math.max(120, Math.round((cmp.sessionsBase || 3000) * weekdayFactor * variance));
        const clicks = Math.max(5, Math.round(impressions * (cmp.ctr || 0.04) * qualityVar));
        rows.push({
          source: 'google_search_console',
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignId: cmp.id,
          campaign: cmp.name,
          adgroupId: '',
          adgroupName: cmp.adgroup,
          adId: '',
          adName: '',
          channel: 'Organic Search',
          currency: connection.currency || 'USD',
          impressions,
          clicks,
          spend: 0,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: { demo: true },
        });
      } else if (
        connection.connectorId === 'klaviyo' ||
        connection.connectorId === 'mailchimp' ||
        connection.connectorId === 'sfmc'
      ) {
        const isSms = cmp.channel === 'SMS Marketing';
        const sends = Math.max(50, Math.round((cmp.sessionsBase || 1000) * weekdayFactor * variance));
        const opens = isSms ? 0 : Math.round(sends * (0.36 + r1 * 0.14));
        const clicks = Math.max(1, Math.round(sends * (cmp.ctr || 0.04) * qualityVar));
        const conversions = cmp.aov > 0 ? Number((clicks * (cmp.cvr || 0.04) * qualityVar).toFixed(2)) : 0;
        const revenue = conversions > 0 ? Number((conversions * (cmp.aov || 140)).toFixed(2)) : 0;
        rows.push({
          source: connection.connectorId,
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignId: cmp.id,
          campaign: cmp.name,
          adgroupId: connection.connectorId === 'sfmc' ? (isSms ? 'sms' : 'email') : `${cmp.id}_ag`,
          adgroupName: cmp.adgroup,
          adId: '',
          adName: cmp.ad,
          channel: cmp.channel,
          currency: connection.currency || 'USD',
          impressions: sends,
          clicks,
          uniqueClicks: clicks,
          linkClicks: clicks,
          engagements: opens + clicks,
          spend: 0,
          sends,
          opens,
          conversions,
          revenue,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: { demo: true },
        });
      } else if (connection.connectorId === 'meta_organic') {
        const impressions = Math.max(120, Math.round((cmp.sessionsBase || 3500) * weekdayFactor * variance));
        const reach = Math.round(impressions * (0.68 + r2 * 0.15));
        const reactions = Math.max(2, Math.round(impressions * (0.024 + r1 * 0.015)));
        const comments = Math.round(reactions * (0.1 + r2 * 0.07));
        const shares = Math.round(reactions * (0.08 + r1 * 0.06));
        const saves = Math.round(reactions * (0.14 + r2 * 0.08));
        const clicks = Math.max(1, Math.round(impressions * (cmp.ctr || 0.03) * qualityVar));
        const follows = Math.max(0, Math.round(impressions * (0.003 + r2 * 0.003)));
        const videoViews = Math.round(impressions * (0.32 + r1 * 0.14));
        rows.push({
          source: 'meta_organic',
          connectionId: connection.id,
          accountId: connection.accountId || blueprint.accountId,
          accountName: connection.accountName || blueprint.accountName,
          date,
          campaignGroup: 'Organic Social',
          campaignId: cmp.id,
          campaign: cmp.name,
          objective: 'ORGANIC_SOCIAL',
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
          engagements: clicks + reactions + comments + shares + saves,
          reactions,
          comments,
          shares,
          saves,
          follows,
          videoViews,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: reach,
          pageviews: 0,
          leads: 0,
          raw: { demo: true },
        });
      } else if (
        connection.connectorId === 'callrail' ||
        connection.connectorId === 'invoca' ||
        connection.connectorId === 'calltrackingmetrics'
      ) {
        const totalCalls = Math.max(2, Math.round((cmp.sessionsBase || 18) * weekdayFactor * variance));
        const answeredCalls = Math.max(1, Math.round(totalCalls * (cmp.ctr || 0.8)));
        const qualifiedCalls = Math.max(1, Math.round(answeredCalls * (cmp.cvr || 0.45) * qualityVar));
        const revenue = Number((qualifiedCalls * (cmp.aov || 340) * (0.9 + r1 * 0.2)).toFixed(2));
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
          adId: '',
          adName: cmp.ad,
          channel: 'Call Tracking',
          currency: connection.currency || 'USD',
          impressions: totalCalls,
          clicks: answeredCalls,
          spend: 0,
          conversions: qualifiedCalls,
          revenue,
          sessions: Math.max(1, Math.round(totalCalls * 0.78)),
          users: Math.max(1, Math.round(totalCalls * 0.78)),
          pageviews: Math.round(totalCalls * (145 + r2 * 60)),
          engagements: answeredCalls,
          leads: totalCalls,
          raw: { demo: true, totalCalls, answeredCalls, qualifiedCalls },
        });
      } else if (connection.connectorId === 'tiktok_organic') {
        const views = Math.max(250, Math.round((cmp.sessionsBase || 5500) * weekdayFactor * variance));
        const likes = Math.max(10, Math.round(views * (0.055 + r1 * 0.024)));
        const comments = Math.max(1, Math.round(likes * (0.08 + r2 * 0.05)));
        const shares = Math.max(2, Math.round(likes * (0.12 + r1 * 0.06)));
        const follows = Math.max(1, Math.round(views * (0.005 + r2 * 0.003)));
        rows.push({
          source: 'tiktok_organic',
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
          channel: 'Organic Social',
          currency: connection.currency || 'USD',
          impressions: views,
          clicks: 0,
          spend: 0,
          engagements: likes + comments + shares,
          reactions: likes,
          comments,
          shares,
          follows,
          videoViews: views,
          videoThruplays: views,
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: 0,
          pageviews: views,
          leads: 0,
          raw: { demo: true, views, likes, comments, shares },
        });
      } else if (connection.connectorId === 'google_business_profile') {
        const impressions = Math.max(100, Math.round((cmp.sessionsBase || 2000) * weekdayFactor * variance));
        const websiteClicks = Math.max(4, Math.round(impressions * (cmp.ctr || 0.05) * qualityVar));
        const callClicks = Math.max(2, Math.round(impressions * (0.014 + r1 * 0.008)));
        const directionRequests = Math.max(3, Math.round(impressions * (cmp.cvr || 0.032) * qualityVar));
        rows.push({
          source: 'google_business_profile',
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
          channel: 'Local SEO',
          currency: connection.currency || 'USD',
          impressions,
          clicks: websiteClicks,
          linkClicks: websiteClicks,
          spend: 0,
          engagements: websiteClicks + callClicks + directionRequests,
          conversions: directionRequests,
          revenue: 0,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: callClicks,
          raw: { demo: true, websiteClicks, callClicks, directionRequests },
        });
      } else if (connection.connectorId === 'youtube_analytics') {
        const views = Math.max(150, Math.round((cmp.sessionsBase || 3800) * weekdayFactor * variance));
        const likes = Math.max(4, Math.round(views * (0.038 + r1 * 0.016)));
        const comments = Math.max(1, Math.round(likes * (0.09 + r2 * 0.06)));
        const shares = Math.max(1, Math.round(likes * (0.11 + r1 * 0.05)));
        const subsGained = Math.max(1, Math.round(views * (0.004 + r2 * 0.003)));
        const watchMinutes = Math.round(views * (3.1 + r1 * 1.4));
        rows.push({
          source: 'youtube_analytics',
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
          channel: 'Organic Video',
          currency: connection.currency || 'USD',
          impressions: views,
          clicks: 0,
          spend: 0,
          engagements: likes + comments + shares,
          reactions: likes,
          comments,
          shares,
          follows: subsGained,
          videoViews: views,
          videoThruplays: Math.round(views * (0.42 + r2 * 0.14)),
          conversions: 0,
          revenue: 0,
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: { demo: true, views, estimatedMinutesWatched: watchMinutes, subscribersGained: subsGained },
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
        // Shopify, WooCommerce, Stripe, HubSpot, Salesforce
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

export function generateDemoBreakdowns(
  connection: StoredConnection,
  dateFrom: string,
  dateTo: string
): NormalizedBreakdownRow[] {
  const blueprint = DEMO_BLUEPRINTS[connection.connectorId];
  const dates = enumerateDates(dateFrom, dateTo).slice(-14); // keep demo breakdown payload snappy
  const accountId = connection.accountId || blueprint.accountId;
  const accountName = connection.accountName || blueprint.accountName;
  const currency = connection.currency || 'USD';
  const rows: NormalizedBreakdownRow[] = [];

  const geos = [
    { d1: 'US', d2: 'California', weight: 0.48 },
    { d1: 'US', d2: 'New York', weight: 0.22 },
    { d1: 'US', d2: 'Texas', weight: 0.16 },
    { d1: 'CA', d2: 'Ontario', weight: 0.14 },
  ];
  const devices = [
    { d1: 'mobile', weight: 0.62 },
    { d1: 'desktop', weight: 0.33 },
    { d1: 'tablet', weight: 0.05 },
  ];
  const placements = [
    { d1: 'instagram', d2: 'reels', weight: 0.36 },
    { d1: 'instagram', d2: 'feed', weight: 0.24 },
    { d1: 'facebook', d2: 'feed', weight: 0.28 },
    { d1: 'facebook', d2: 'stories', weight: 0.12 },
  ];
  const ageGenders = [
    { d1: '25-34', d2: 'female', weight: 0.28 },
    { d1: '25-34', d2: 'male', weight: 0.24 },
    { d1: '35-44', d2: 'female', weight: 0.26 },
    { d1: '35-44', d2: 'male', weight: 0.22 },
  ];
  const queries = [
    { d1: 'uno marketing agency', pos: 2.1, weight: 0.32 },
    { d1: 'performance marketing analytics', pos: 5.4, weight: 0.28 },
    { d1: 'looker studio ad reporting', pos: 7.8, weight: 0.22 },
    { d1: 'digital advertising los angeles', pos: 9.2, weight: 0.18 },
  ];

  for (const date of dates) {
    const r = 0.8 + seededRand(`${connection.id}:${date}:bd`) * 0.4;
    if (connection.connectorId === 'meta_ads') {
      for (const g of geos) {
        rows.push({
          source: 'meta_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'geo', dimension1: g.d1, dimension2: g.d2, currency,
          spend: Number((450 * g.weight * r).toFixed(2)),
          impressions: Math.round(22000 * g.weight * r),
          reach: Math.round(16000 * g.weight * r),
          clicks: Math.round(410 * g.weight * r),
          conversions: Number((18 * g.weight * r).toFixed(2)),
          revenue: Number((2400 * g.weight * r).toFixed(2)),
        });
      }
      for (const p of placements) {
        rows.push({
          source: 'meta_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'placement', dimension1: p.d1, dimension2: p.d2, currency,
          spend: Number((450 * p.weight * r).toFixed(2)),
          impressions: Math.round(22000 * p.weight * r),
          clicks: Math.round(410 * p.weight * r),
          conversions: Number((18 * p.weight * r).toFixed(2)),
          revenue: Number((2400 * p.weight * r).toFixed(2)),
        });
      }
      for (const ag of ageGenders) {
        rows.push({
          source: 'meta_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'age_gender', dimension1: ag.d1, dimension2: ag.d2, currency,
          spend: Number((450 * ag.weight * r).toFixed(2)),
          impressions: Math.round(22000 * ag.weight * r),
          clicks: Math.round(410 * ag.weight * r),
          conversions: Number((18 * ag.weight * r).toFixed(2)),
          revenue: Number((2400 * ag.weight * r).toFixed(2)),
        });
      }
    } else if (connection.connectorId === 'google_ads' || connection.connectorId === 'microsoft_ads') {
      for (const dev of devices) {
        rows.push({
          source: connection.connectorId, connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'device', dimension1: dev.d1, currency,
          spend: Number((320 * dev.weight * r).toFixed(2)),
          impressions: Math.round(8500 * dev.weight * r),
          clicks: Math.round(280 * dev.weight * r),
          conversions: Number((14 * dev.weight * r).toFixed(2)),
          revenue: Number((2100 * dev.weight * r).toFixed(2)),
        });
      }
      for (const q of queries) {
        rows.push({
          source: connection.connectorId, connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'search_term', dimension1: q.d1, currency,
          spend: Number((220 * q.weight * r).toFixed(2)),
          impressions: Math.round(4200 * q.weight * r),
          clicks: Math.round(160 * q.weight * r),
          conversions: Number((9 * q.weight * r).toFixed(2)),
          revenue: Number((1450 * q.weight * r).toFixed(2)),
        });
      }
    } else if (connection.connectorId === 'chatgpt_ads') {
      const chatgptPlatforms = [
        { d1: 'chatgpt', d2: 'desktop_web', weight: 0.44 },
        { d1: 'chatgpt', d2: 'ios', weight: 0.31 },
        { d1: 'chatgpt', d2: 'android', weight: 0.17 },
        { d1: 'chatgpt', d2: 'ios_web', weight: 0.08 },
      ];
      for (const g of geos) {
        rows.push({
          source: 'chatgpt_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'geo', dimension1: g.d1, dimension2: '', currency,
          spend: Number((365 * g.weight * r).toFixed(2)),
          impressions: Math.round(7800 * g.weight * r),
          reach: Math.round(6200 * g.weight * r),
          clicks: Math.round(270 * g.weight * r),
          conversions: Number((16 * g.weight * r).toFixed(2)),
          revenue: Number((2850 * g.weight * r).toFixed(2)),
        });
      }
      for (const dev of devices) {
        rows.push({
          source: 'chatgpt_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'device', dimension1: dev.d1, currency,
          spend: Number((365 * dev.weight * r).toFixed(2)),
          impressions: Math.round(7800 * dev.weight * r),
          reach: Math.round(6200 * dev.weight * r),
          clicks: Math.round(270 * dev.weight * r),
          conversions: Number((16 * dev.weight * r).toFixed(2)),
          revenue: Number((2850 * dev.weight * r).toFixed(2)),
        });
      }
      for (const p of chatgptPlatforms) {
        rows.push({
          source: 'chatgpt_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'placement', dimension1: p.d1, dimension2: p.d2, currency,
          spend: Number((365 * p.weight * r).toFixed(2)),
          impressions: Math.round(7800 * p.weight * r),
          reach: Math.round(6200 * p.weight * r),
          clicks: Math.round(270 * p.weight * r),
        });
      }
    } else if (connection.connectorId === 'apple_ads') {
      for (const q of queries) {
        rows.push({
          source: 'apple_ads', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'search_term', dimension1: q.d1, dimension2: 'EXACT', currency,
          spend: Number((140 * q.weight * r).toFixed(2)),
          impressions: Math.round(2800 * q.weight * r),
          clicks: Math.round(210 * q.weight * r),
          conversions: Number((64 * q.weight * r).toFixed(2)),
        });
      }
    } else if (connection.connectorId === 'google_search_console') {
      for (const q of queries) {
        const impr = Math.round(3500 * q.weight * r);
        rows.push({
          source: 'google_search_console', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'search_term', dimension1: q.d1, currency,
          impressions: impr,
          clicks: Math.round(impr * 0.045),
          positionSum: Number((impr * q.pos).toFixed(2)),
        });
      }
      for (const dev of devices) {
        const impr = Math.round(3500 * dev.weight * r);
        rows.push({
          source: 'google_search_console', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'device', dimension1: dev.d1, currency,
          impressions: impr,
          clicks: Math.round(impr * 0.045),
          positionSum: Number((impr * 5.2).toFixed(2)),
        });
      }
    } else if (connection.connectorId === 'ga4') {
      for (const dev of devices) {
        rows.push({
          source: 'ga4', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'device', dimension1: dev.d1, currency,
          sessions: Math.round(2200 * dev.weight * r),
          users: Math.round(1700 * dev.weight * r),
          pageviews: Math.round(5400 * dev.weight * r),
          conversions: Number((65 * dev.weight * r).toFixed(2)),
          revenue: Number((8200 * dev.weight * r).toFixed(2)),
        });
      }
      for (const g of geos) {
        rows.push({
          source: 'ga4', connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'geo', dimension1: g.d1, dimension2: g.d2, currency,
          sessions: Math.round(2200 * g.weight * r),
          users: Math.round(1700 * g.weight * r),
          pageviews: Math.round(5400 * g.weight * r),
        });
      }
    } else if (connection.connectorId === 'youtube_analytics' || connection.connectorId === 'meta_organic') {
      for (const g of geos) {
        const views = Math.round(6400 * g.weight * r);
        rows.push({
          source: connection.connectorId, connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'geo', dimension1: g.d1, dimension2: '', currency,
          impressions: views,
          reach: Math.round(views * 0.8),
          pageviews: views,
          users: Math.round(views * 0.72),
          clicks: Math.round(views * 0.045),
        });
      }
      if (connection.connectorId === 'youtube_analytics') {
        for (const dev of devices) {
          const views = Math.round(6400 * dev.weight * r);
          rows.push({
            source: 'youtube_analytics', connectionId: connection.id, accountId, accountName, date,
            breakdownType: 'device', dimension1: dev.d1, currency,
            impressions: views,
            reach: Math.round(views * 0.8),
            pageviews: views,
            users: Math.round(views * 0.72),
          });
        }
      }
      for (const ag of ageGenders) {
        const views = Math.round(6400 * ag.weight * r);
        rows.push({
          source: connection.connectorId, connectionId: connection.id, accountId, accountName, date,
          breakdownType: 'age_gender', dimension1: ag.d1, dimension2: ag.d2, currency,
          impressions: views,
          reach: Math.round(views * 0.8),
          users: Math.round(views * 0.72),
        });
      }
      if (date === dates[dates.length - 1]) {
        const samplePosts =
          connection.connectorId === 'youtube_analytics'
            ? [
                { title: 'Weekly Episode Highlight Breakdown', fmt: 'YouTube Video', url: 'https://www.youtube.com/watch?v=demo1', views: 48200 },
                { title: 'Hot Take Clip #shorts', fmt: 'YouTube Short', url: 'https://www.youtube.com/shorts/demo2', views: 92400 },
              ]
            : [
                { title: 'Behind the Scenes Studio Reel', fmt: 'Instagram Reel', url: 'https://www.instagram.com/reel/demo1/', views: 18400 },
                { title: 'Game Day Debate Recap Post', fmt: 'Facebook Post', url: 'https://www.facebook.com/demo/posts/1', views: 12900 },
              ];
        for (const p of samplePosts) {
          const likes = Math.round(p.views * 0.042);
          const comments = Math.round(p.views * 0.006);
          const shares = Math.round(p.views * 0.009);
          rows.push({
            source: connection.connectorId, connectionId: connection.id, accountId, accountName, date,
            breakdownType: 'content', dimension1: p.title, dimension2: p.url,
            campaignId: `${connection.connectorId}_demo_content_agg`, campaign: p.fmt, currency,
            impressions: p.views, reach: Math.round(p.views * 0.86), videoViews: p.views,
            engagements: likes + comments + shares, reactions: likes, comments, shares, clicks: likes + comments + shares,
          });
        }
      }
    } else if (connection.connectorId === 'tiktok_organic') {
      if (date === dates[dates.length - 1]) {
        const sampleVideos = [
          {
            id: 'tt_demo_vid_1',
            title: '3 Marketing Attribution Myths Debunked in 45s',
            url: 'https://www.tiktok.com/@unomarketing/video/7400000000000000001',
            views: 68400,
          },
          {
            id: 'tt_demo_vid_2',
            title: 'Behind the Scenes: Media Mix Modeling Live',
            url: 'https://www.tiktok.com/@unomarketing/video/7400000000000000002',
            views: 41200,
          },
        ];
        for (const v of sampleVideos) {
          const likes = Math.round(v.views * 0.062);
          const comments = Math.round(v.views * 0.008);
          const shares = Math.round(v.views * 0.014);
          rows.push({
            source: 'tiktok_organic',
            connectionId: connection.id,
            accountId,
            accountName,
            date,
            breakdownType: 'content',
            dimension1: v.title,
            dimension2: v.url,
            campaignId: v.id,
            campaign: 'TikTok Video',
            currency,
            impressions: v.views,
            videoViews: v.views,
            engagements: likes + comments + shares,
            reactions: likes,
            comments,
            shares,
            clicks: likes + comments + shares,
          });
        }
      }
    }
  }

  return rows;
}
