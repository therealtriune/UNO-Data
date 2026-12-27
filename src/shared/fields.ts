import type { DatePreset } from './types.js';

export type FieldCategory = 'dimensions' | 'paid' | 'organic' | 'video' | 'commerce' | 'derived';

export interface FieldSpec {
  id: string;
  label: string;
  kind: 'dimension' | 'metric' | 'derived';
  category: FieldCategory;
  dataType: 'string' | 'date' | 'number' | 'currency' | 'percent';
  description: string;
}

export const FIELD_CATALOG: FieldSpec[] = [
  // Dimensions
  { id: 'date', label: 'Date', kind: 'dimension', category: 'dimensions', dataType: 'date', description: 'Calendar date (YYYY-MM-DD)' },
  { id: 'source', label: 'Source', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Connector slug (meta_ads, google_ads, ga4, linkedin_ads, linkedin_organic, etc.)' },
  { id: 'channel', label: 'Channel', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Marketing or revenue channel grouping' },
  { id: 'client_name', label: 'Client', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Client / workspace tag assigned to the connection' },
  { id: 'account_id', label: 'Account ID', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Platform account or property identifier' },
  { id: 'account_name', label: 'Account Name', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Human-readable account name' },
  { id: 'campaign_group', label: 'Campaign Group', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'LinkedIn Campaign Group name' },
  { id: 'campaign_id', label: 'Campaign ID', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Campaign identifier' },
  { id: 'campaign', label: 'Campaign', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Campaign or source/medium name' },
  { id: 'objective', label: 'Objective', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Campaign objective (Meta / LinkedIn)' },
  { id: 'buying_type', label: 'Buying Type', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Meta buying type (AUCTION / RESERVED)' },
  { id: 'adgroup_id', label: 'Ad Set / Group ID', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Meta Ad Set or ad group identifier' },
  { id: 'adgroup_name', label: 'Ad Set / Group', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Meta Ad Set or ad group name' },
  { id: 'ad_id', label: 'Ad ID', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Individual ad identifier' },
  { id: 'ad_name', label: 'Ad Name', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'Individual ad creative name' },
  { id: 'currency', label: 'Currency', kind: 'dimension', category: 'dimensions', dataType: 'string', description: 'ISO 4217 currency code (e.g. USD)' },

  // Core Delivery & Traffic Metrics
  { id: 'spend', label: 'Spend', kind: 'metric', category: 'paid', dataType: 'currency', description: 'Total ad spend / cost' },
  { id: 'impressions', label: 'Impressions', kind: 'metric', category: 'paid', dataType: 'number', description: 'Ad or organic post impressions served' },
  { id: 'reach', label: 'Reach', kind: 'metric', category: 'paid', dataType: 'number', description: 'Unique accounts / members reached (Meta & LinkedIn)' },
  { id: 'frequency', label: 'Frequency', kind: 'metric', category: 'paid', dataType: 'number', description: 'Average impressions per reached person (impressions / reach)' },
  { id: 'clicks', label: 'Clicks', kind: 'metric', category: 'paid', dataType: 'number', description: 'Total clicks recorded' },
  { id: 'unique_clicks', label: 'Unique Clicks', kind: 'metric', category: 'paid', dataType: 'number', description: 'Unique people who clicked (Meta)' },
  { id: 'link_clicks', label: 'Link Clicks', kind: 'metric', category: 'paid', dataType: 'number', description: 'Inline link clicks (Meta) or Landing Page Clicks (LinkedIn)' },
  { id: 'outbound_clicks', label: 'Outbound Clicks', kind: 'metric', category: 'paid', dataType: 'number', description: 'Clicks taking users off Meta properties' },
  { id: 'landing_page_views', label: 'Landing Page Views', kind: 'metric', category: 'paid', dataType: 'number', description: 'Landing page views (Meta) / landing page clicks (LinkedIn)' },

  // Social & Engagement Metrics
  { id: 'engagements', label: 'Engagements', kind: 'metric', category: 'organic', dataType: 'number', description: 'Post engagements (Meta) / Total engagements (LinkedIn)' },
  { id: 'reactions', label: 'Reactions / Likes', kind: 'metric', category: 'organic', dataType: 'number', description: 'Post reactions (Meta) / Likes + Reactions (LinkedIn)' },
  { id: 'comments', label: 'Comments', kind: 'metric', category: 'organic', dataType: 'number', description: 'Post / ad comments (Meta & LinkedIn)' },
  { id: 'shares', label: 'Shares', kind: 'metric', category: 'organic', dataType: 'number', description: 'Post / ad shares (Meta & LinkedIn)' },
  { id: 'saves', label: 'Saves', kind: 'metric', category: 'organic', dataType: 'number', description: 'Post saves (Meta)' },
  { id: 'follows', label: 'Follows / Page Likes', kind: 'metric', category: 'organic', dataType: 'number', description: 'Page likes (Meta) / Company follows (LinkedIn)' },
  { id: 'company_page_clicks', label: 'Company Page Clicks', kind: 'metric', category: 'organic', dataType: 'number', description: 'LinkedIn Company Page clicks / Meta page engagement' },
  { id: 'other_engagements', label: 'Other Engagements', kind: 'metric', category: 'organic', dataType: 'number', description: 'Other social / carousel card clicks (LinkedIn)' },
  { id: 'sessions', label: 'Sessions', kind: 'metric', category: 'organic', dataType: 'number', description: 'Web analytics sessions (GA4)' },
  { id: 'users', label: 'Users', kind: 'metric', category: 'organic', dataType: 'number', description: 'Active/total users (GA4 / LinkedIn unique page visitors)' },
  { id: 'pageviews', label: 'Pageviews', kind: 'metric', category: 'organic', dataType: 'number', description: 'Screen or page views (GA4 / LinkedIn Company Page)' },

  // Video Metrics
  { id: 'video_views', label: 'Video Views', kind: 'metric', category: 'video', dataType: 'number', description: '3-second video plays (Meta) / 2-second views (LinkedIn)' },
  { id: 'video_thruplays', label: 'Video ThruPlays', kind: 'metric', category: 'video', dataType: 'number', description: 'Meta ThruPlays (15s or complete) / LinkedIn completions' },
  { id: 'video_p25', label: 'Video 25% Watched', kind: 'metric', category: 'video', dataType: 'number', description: 'Video plays reaching 25% (first quartile)' },
  { id: 'video_p50', label: 'Video 50% Watched', kind: 'metric', category: 'video', dataType: 'number', description: 'Video plays reaching 50% (midpoint)' },
  { id: 'video_p75', label: 'Video 75% Watched', kind: 'metric', category: 'video', dataType: 'number', description: 'Video plays reaching 75% (third quartile)' },
  { id: 'video_p100', label: 'Video 100% Completed', kind: 'metric', category: 'video', dataType: 'number', description: 'Video plays reaching 100% completion' },

  // Conversions, Leads, Funnel & Messaging
  { id: 'conversions', label: 'Conversions', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Conversions, purchases, orders, or closed-won deals' },
  { id: 'post_click_conversions', label: 'Post-Click Conversions', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Website conversions attributed to ad clicks (LinkedIn)' },
  { id: 'post_view_conversions', label: 'Post-View Conversions', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Website conversions attributed to ad views (LinkedIn)' },
  { id: 'revenue', label: 'Revenue', kind: 'metric', category: 'commerce', dataType: 'currency', description: 'Attributed or collected revenue / conversion value' },
  { id: 'leads', label: 'Leads', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Meta leads / LinkedIn One-Click Leads / CRM contacts' },
  { id: 'lead_form_opens', label: 'Lead Form Opens', kind: 'metric', category: 'commerce', dataType: 'number', description: 'LinkedIn One-Click Lead Gen Form opens' },
  { id: 'add_to_cart', label: 'Add to Cart', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Meta Add to Cart actions' },
  { id: 'initiate_checkout', label: 'Initiate Checkout', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Meta Initiate Checkout actions' },
  { id: 'complete_registration', label: 'Complete Registration', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Meta Complete Registration actions' },
  { id: 'messaging_conversations', label: 'Messaging Conversations', kind: 'metric', category: 'commerce', dataType: 'number', description: 'Meta messaging conversations started' },
  { id: 'sends', label: 'Message Sends', kind: 'metric', category: 'commerce', dataType: 'number', description: 'LinkedIn Message Ad sends' },
  { id: 'opens', label: 'Message Opens', kind: 'metric', category: 'commerce', dataType: 'number', description: 'LinkedIn Message Ad opens' },
  { id: 'dci_score', label: 'DCI Score', kind: 'metric', category: 'organic', dataType: 'number', description: 'Siteimprove Digital Certainty Index overall score (0-100, averaged across dates)' },
  { id: 'a11y_score', label: 'Accessibility Score', kind: 'metric', category: 'organic', dataType: 'number', description: 'Siteimprove Accessibility score (0-100, averaged across dates)' },
  { id: 'qa_score', label: 'Quality Assurance Score', kind: 'metric', category: 'organic', dataType: 'number', description: 'Siteimprove Quality Assurance score (0-100, averaged across dates)' },
  { id: 'seo_score', label: 'SEO Score', kind: 'metric', category: 'organic', dataType: 'number', description: 'Siteimprove SEO health score (0-100, averaged across dates)' },
  { id: 'issue_count', label: 'Open Issues', kind: 'metric', category: 'organic', dataType: 'number', description: 'Siteimprove confirmed Accessibility/quality issue count (averaged across snapshots)' },

  // Derived Metrics
  { id: 'ctr', label: 'CTR (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Click-through rate (clicks / impressions * 100)' },
  { id: 'link_ctr', label: 'Link CTR (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Link click-through rate (link_clicks / impressions * 100)' },
  { id: 'outbound_ctr', label: 'Outbound CTR (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Outbound click-through rate (outbound_clicks / impressions * 100)' },
  { id: 'unique_ctr', label: 'Unique CTR (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Unique clicks / reach * 100' },
  { id: 'cpc', label: 'CPC', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Cost per click (spend / clicks)' },
  { id: 'cost_per_unique_click', label: 'Cost per Unique Click', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / unique_clicks' },
  { id: 'cost_per_link_click', label: 'Cost per Link Click', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / link_clicks' },
  { id: 'cost_per_outbound_click', label: 'Cost per Outbound Click', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / outbound_clicks' },
  { id: 'cost_per_lpv', label: 'Cost per LPV', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Cost per landing page view (spend / landing_page_views)' },
  { id: 'lpv_rate', label: 'Click-to-LPV Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Landing page views / link clicks * 100' },
  { id: 'cpm', label: 'CPM', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Cost per 1,000 impressions' },
  { id: 'cpr', label: 'Cost per 1K Reach', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Cost per 1,000 unique people reached (spend / reach * 1000)' },
  { id: 'cpa', label: 'CPA', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Cost per acquisition (spend / conversions)' },
  { id: 'cpl', label: 'CPL', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Cost per lead (spend / leads)' },
  { id: 'roas', label: 'ROAS', kind: 'derived', category: 'derived', dataType: 'number', description: 'Return on ad spend (revenue / spend)' },
  { id: 'net_profit', label: 'Gross Profit (Rev - Spend)', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Attributed revenue minus ad spend' },
  { id: 'roi', label: 'ROI (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Return on investment ((revenue - spend) / spend * 100)' },
  { id: 'conversion_rate', label: 'Conv. Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Conversions per click or session (%)' },
  { id: 'aov', label: 'AOV', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Average order / deal value (revenue / conversions)' },
  { id: 'revenue_per_click', label: 'Revenue per Click', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Attributed revenue / clicks' },
  { id: 'revenue_per_session', label: 'Revenue per Session', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Revenue / sessions' },
  { id: 'cost_per_atc', label: 'Cost per Add to Cart', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / add_to_cart' },
  { id: 'cost_per_checkout', label: 'Cost per Checkout', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / initiate_checkout' },
  { id: 'cost_per_registration', label: 'Cost per Registration', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / complete_registration' },
  { id: 'cost_per_message', label: 'Cost per Conversation', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / messaging_conversations' },
  { id: 'atc_to_checkout_rate', label: 'Cart-to-Checkout Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Initiate checkout / add_to_cart * 100' },
  { id: 'checkout_to_purchase_rate', label: 'Checkout-to-Purchase Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Conversions / initiate_checkout * 100' },
  { id: 'engagement_rate', label: 'Engagement Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Engagements / impressions * 100' },
  { id: 'cost_per_engagement', label: 'Cost per Engagement', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / engagements' },
  { id: 'cost_per_follower', label: 'Cost per Follower', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / follows' },
  { id: 'thumbstop_rate', label: 'Video View / Hook Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Video views / impressions * 100' },
  { id: 'thruplay_rate', label: 'ThruPlay Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Video ThruPlays / impressions * 100' },
  { id: 'video_completion_rate', label: 'Video Completion Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Video 100% completions / video_views * 100' },
  { id: 'cost_per_video_view', label: 'Cost per Video View', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / video_views' },
  { id: 'cost_per_thruplay', label: 'Cost per ThruPlay', kind: 'derived', category: 'derived', dataType: 'currency', description: 'Spend / video_thruplays' },
  { id: 'lead_form_completion_rate', label: 'Lead Form Completion Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Leads / lead_form_opens * 100' },
  { id: 'open_rate', label: 'Open Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Unique opens / sends * 100' },
  { id: 'click_to_open_rate', label: 'Click-to-Open Rate (%)', kind: 'derived', category: 'derived', dataType: 'percent', description: 'Clicks / unique opens * 100' },
  { id: 'pages_per_session', label: 'Pages / Session', kind: 'derived', category: 'derived', dataType: 'number', description: 'Pageviews / sessions' },
  { id: 'sessions_per_user', label: 'Sessions / User', kind: 'derived', category: 'derived', dataType: 'number', description: 'Sessions / users' },
];

export const DEFAULT_WINDSOR_FIELDS = [
  'date',
  'source',
  'account_name',
  'campaign',
  'spend',
  'impressions',
  'clicks',
  'conversions',
  'revenue',
  'roas',
  'cpc',
  'ctr',
];

export const FIELD_PRESETS: Array<{ id: string; label: string; fields: string[] }> = [
  { id: 'default', label: 'Default Paid', fields: DEFAULT_WINDSOR_FIELDS },
  {
    id: 'executive',
    label: 'Executive Summary',
    fields: ['date', 'client_name', 'source', 'account_name', 'spend', 'impressions', 'clicks', 'leads', 'conversions', 'revenue', 'roas', 'cpa'],
  },
  {
    id: 'paid_social_full',
    label: 'Meta / LinkedIn Full',
    fields: [
      'date', 'source', 'account_name', 'campaign_group', 'campaign', 'adgroup_name', 'ad_name',
      'spend', 'impressions', 'reach', 'frequency', 'clicks', 'link_clicks', 'engagements',
      'reactions', 'comments', 'shares', 'video_views', 'leads', 'conversions', 'revenue', 'ctr', 'cpc', 'cpl', 'roas',
    ],
  },
  {
    id: 'linkedin_organic',
    label: 'LinkedIn Organic',
    fields: [
      'date', 'account_name', 'impressions', 'reach', 'clicks', 'engagements',
      'reactions', 'comments', 'shares', 'follows', 'pageviews', 'users', 'engagement_rate',
    ],
  },
];

export const DATE_PRESETS: Array<{ id: DatePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last_7d', label: 'Last 7 days' },
  { id: 'last_14d', label: 'Last 14 days' },
  { id: 'last_30d', label: 'Last 30 days' },
  { id: 'last_90d', label: 'Last 90 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'this_year', label: 'Year to date' },
  { id: 'last_12m', label: 'Last 12 months' },
  { id: 'last_year', label: 'Last year' },
  { id: 'all_time', label: 'All time' },
];

/** Earliest date used for the "All time" preset (predates any synced platform data). */
export const ALL_TIME_START_DATE = '2010-01-01';

export function formatIsoDate(d: Date): string {
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const PRESET_ALIASES: Record<string, string> = {
  mtd: 'this_month',
  month_to_date: 'this_month',
  current_month: 'this_month',
  prior_month: 'last_month',
  prev_month: 'last_month',
  previous_month: 'last_month',
  ytd: 'this_year',
  year_to_date: 'this_year',
  current_year: 'this_year',
  prior_year: 'last_year',
  prev_year: 'last_year',
  previous_year: 'last_year',
  '7d': 'last_7d',
  last_7_days: 'last_7d',
  '14d': 'last_14d',
  last_14_days: 'last_14d',
  '30d': 'last_30d',
  last_30_days: 'last_30d',
  '90d': 'last_90d',
  last_90_days: 'last_90d',
  '12m': 'last_12m',
  last_12_months: 'last_12m',
  last_3_months: 'last_3m',
  last_6_months: 'last_6m',
  qtd: 'this_quarter',
  quarter_to_date: 'this_quarter',
  current_quarter: 'this_quarter',
  prior_quarter: 'last_quarter',
  prev_quarter: 'last_quarter',
  previous_quarter: 'last_quarter',
  wtd: 'this_week',
  week_to_date: 'this_week',
  current_week: 'this_week',
  prior_week: 'last_week',
  prev_week: 'last_week',
  previous_week: 'last_week',
  all: 'all_time',
  lifetime: 'all_time',
};

/** Accepted by resolveDateRange but not offered in the app's date menus. */
const EXTRA_PRESETS = new Set(['last_3m', 'last_6m', 'this_quarter', 'last_quarter', 'this_week', 'last_week']);
const ROLLING_DAYS_PRESET = /^(?:last_)?(\d{1,4})_?d(?:ays)?$/;

function canonicalizePreset(preset?: string): string {
  const raw = typeof preset === 'string' ? preset.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  return Object.prototype.hasOwnProperty.call(PRESET_ALIASES, raw) ? PRESET_ALIASES[raw] : raw;
}

export function isKnownDatePreset(preset?: string): boolean {
  const canonical = canonicalizePreset(preset);
  const rolling = ROLLING_DAYS_PRESET.exec(canonical);
  return (
    DATE_PRESETS.some((p) => p.id === canonical) ||
    EXTRA_PRESETS.has(canonical) ||
    Boolean(rolling && Number(rolling[1]) > 0)
  );
}

export function resolveDateRange(
  preset?: string,
  dateFrom?: string,
  dateTo?: string,
  now: Date = new Date()
): { dateFrom: string; dateTo: string } {
  if (dateFrom && dateTo) {
    return { dateFrom, dateTo };
  }

  const utcToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const addDays = (base: Date, delta: number) => {
    const copy = new Date(base.getTime());
    copy.setUTCDate(copy.getUTCDate() + delta);
    return copy;
  };

  let from: Date;
  let to: Date = utcToday;

  const canonicalPreset = canonicalizePreset(preset);
  const rollingDays = Number(ROLLING_DAYS_PRESET.exec(canonicalPreset)?.[1] || 0);
  const quarterStartMonth = Math.floor(utcToday.getUTCMonth() / 3) * 3;
  // Weeks start on Monday
  const weekStart = addDays(utcToday, -((utcToday.getUTCDay() + 6) % 7));
  const monthsBack = (months: number) => {
    const firstOfMonth = new Date(Date.UTC(utcToday.getUTCFullYear(), utcToday.getUTCMonth() - months, 1));
    const daysInMonth = new Date(
      Date.UTC(firstOfMonth.getUTCFullYear(), firstOfMonth.getUTCMonth() + 1, 0)
    ).getUTCDate();
    return addDays(firstOfMonth, Math.min(utcToday.getUTCDate(), daysInMonth));
  };

  switch (canonicalPreset) {
    case 'today':
      from = utcToday;
      break;
    case 'yesterday':
      from = addDays(utcToday, -1);
      to = addDays(utcToday, -1);
      break;
    case 'last_7d':
      from = addDays(utcToday, -6);
      break;
    case 'last_14d':
      from = addDays(utcToday, -13);
      break;
    case 'last_90d':
      from = addDays(utcToday, -89);
      break;
    case 'this_month':
      from = new Date(Date.UTC(utcToday.getUTCFullYear(), utcToday.getUTCMonth(), 1));
      break;
    case 'last_month':
      from = new Date(Date.UTC(utcToday.getUTCFullYear(), utcToday.getUTCMonth() - 1, 1));
      to = new Date(Date.UTC(utcToday.getUTCFullYear(), utcToday.getUTCMonth(), 0));
      break;
    case 'this_year':
      from = new Date(Date.UTC(utcToday.getUTCFullYear(), 0, 1));
      break;
    case 'last_12m':
      from = addDays(new Date(Date.UTC(utcToday.getUTCFullYear() - 1, utcToday.getUTCMonth(), utcToday.getUTCDate())), 1);
      break;
    case 'last_year':
      from = new Date(Date.UTC(utcToday.getUTCFullYear() - 1, 0, 1));
      to = new Date(Date.UTC(utcToday.getUTCFullYear() - 1, 11, 31));
      break;
    case 'all_time':
      from = new Date(`${ALL_TIME_START_DATE}T00:00:00Z`);
      break;
    case 'last_3m':
      from = monthsBack(3);
      break;
    case 'last_6m':
      from = monthsBack(6);
      break;
    case 'this_quarter':
      from = new Date(Date.UTC(utcToday.getUTCFullYear(), quarterStartMonth, 1));
      break;
    case 'last_quarter':
      from = new Date(Date.UTC(utcToday.getUTCFullYear(), quarterStartMonth - 3, 1));
      to = new Date(Date.UTC(utcToday.getUTCFullYear(), quarterStartMonth, 0));
      break;
    case 'this_week':
      from = weekStart;
      break;
    case 'last_week':
      from = addDays(weekStart, -7);
      to = addDays(weekStart, -1);
      break;
    case 'last_30d':
    default:
      from = addDays(utcToday, rollingDays > 0 ? -(rollingDays - 1) : -29);
      break;
  }

  return {
    dateFrom: dateFrom || formatIsoDate(from),
    dateTo: dateTo || formatIsoDate(to),
  };
}
