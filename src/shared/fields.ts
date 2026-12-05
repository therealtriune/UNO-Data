import type { DatePreset } from './types.js';

export interface FieldSpec {
  id: string;
  label: string;
  kind: 'dimension' | 'metric' | 'derived';
  dataType: 'string' | 'date' | 'number' | 'currency' | 'percent';
  description: string;
}

export const FIELD_CATALOG: FieldSpec[] = [
  // Dimensions
  { id: 'date', label: 'Date', kind: 'dimension', dataType: 'date', description: 'Calendar date (YYYY-MM-DD)' },
  { id: 'source', label: 'Source', kind: 'dimension', dataType: 'string', description: 'Connector slug (meta_ads, google_ads, ga4, linkedin_ads, etc.)' },
  { id: 'channel', label: 'Channel', kind: 'dimension', dataType: 'string', description: 'Marketing or revenue channel grouping' },
  { id: 'account_id', label: 'Account ID', kind: 'dimension', dataType: 'string', description: 'Platform account or property identifier' },
  { id: 'account_name', label: 'Account Name', kind: 'dimension', dataType: 'string', description: 'Human-readable account name' },
  { id: 'campaign_group', label: 'Campaign Group', kind: 'dimension', dataType: 'string', description: 'LinkedIn Campaign Group name' },
  { id: 'campaign_id', label: 'Campaign ID', kind: 'dimension', dataType: 'string', description: 'Campaign identifier' },
  { id: 'campaign', label: 'Campaign', kind: 'dimension', dataType: 'string', description: 'Campaign or source/medium name' },
  { id: 'objective', label: 'Objective', kind: 'dimension', dataType: 'string', description: 'Campaign objective (Meta / LinkedIn)' },
  { id: 'buying_type', label: 'Buying Type', kind: 'dimension', dataType: 'string', description: 'Meta buying type (AUCTION / RESERVED)' },
  { id: 'adgroup_id', label: 'Ad Set / Group ID', kind: 'dimension', dataType: 'string', description: 'Meta Ad Set or ad group identifier' },
  { id: 'adgroup_name', label: 'Ad Set / Group', kind: 'dimension', dataType: 'string', description: 'Meta Ad Set or ad group name' },
  { id: 'ad_id', label: 'Ad ID', kind: 'dimension', dataType: 'string', description: 'Individual ad identifier' },
  { id: 'ad_name', label: 'Ad Name', kind: 'dimension', dataType: 'string', description: 'Individual ad creative name' },
  { id: 'currency', label: 'Currency', kind: 'dimension', dataType: 'string', description: 'ISO 4217 currency code (e.g. USD)' },

  // Core Delivery & Traffic Metrics
  { id: 'spend', label: 'Spend', kind: 'metric', dataType: 'currency', description: 'Total ad spend / cost' },
  { id: 'impressions', label: 'Impressions', kind: 'metric', dataType: 'number', description: 'Ad impressions served' },
  { id: 'reach', label: 'Reach', kind: 'metric', dataType: 'number', description: 'Unique accounts / members reached (Meta & LinkedIn)' },
  { id: 'frequency', label: 'Frequency', kind: 'metric', dataType: 'number', description: 'Average impressions per reached person (impressions / reach)' },
  { id: 'clicks', label: 'Clicks', kind: 'metric', dataType: 'number', description: 'Total clicks recorded' },
  { id: 'unique_clicks', label: 'Unique Clicks', kind: 'metric', dataType: 'number', description: 'Unique people who clicked (Meta)' },
  { id: 'link_clicks', label: 'Link Clicks', kind: 'metric', dataType: 'number', description: 'Inline link clicks (Meta) or Landing Page Clicks (LinkedIn)' },
  { id: 'outbound_clicks', label: 'Outbound Clicks', kind: 'metric', dataType: 'number', description: 'Clicks taking users off Meta properties' },
  { id: 'landing_page_views', label: 'Landing Page Views', kind: 'metric', dataType: 'number', description: 'Landing page views (Meta) / landing page clicks (LinkedIn)' },

  // Social & Engagement Metrics
  { id: 'engagements', label: 'Engagements', kind: 'metric', dataType: 'number', description: 'Post engagements (Meta) / Total engagements (LinkedIn)' },
  { id: 'reactions', label: 'Reactions / Likes', kind: 'metric', dataType: 'number', description: 'Post reactions (Meta) / Likes + Reactions (LinkedIn)' },
  { id: 'comments', label: 'Comments', kind: 'metric', dataType: 'number', description: 'Post / ad comments (Meta & LinkedIn)' },
  { id: 'shares', label: 'Shares', kind: 'metric', dataType: 'number', description: 'Post / ad shares (Meta & LinkedIn)' },
  { id: 'saves', label: 'Saves', kind: 'metric', dataType: 'number', description: 'Post saves (Meta)' },
  { id: 'follows', label: 'Follows / Page Likes', kind: 'metric', dataType: 'number', description: 'Page likes (Meta) / Company follows (LinkedIn)' },
  { id: 'company_page_clicks', label: 'Company Page Clicks', kind: 'metric', dataType: 'number', description: 'LinkedIn Company Page clicks / Meta page engagement' },
  { id: 'other_engagements', label: 'Other Engagements', kind: 'metric', dataType: 'number', description: 'Other social / carousel card clicks (LinkedIn)' },

  // Video Metrics
  { id: 'video_views', label: 'Video Views', kind: 'metric', dataType: 'number', description: '3-second video plays (Meta) / 2-second views (LinkedIn)' },
  { id: 'video_thruplays', label: 'Video ThruPlays', kind: 'metric', dataType: 'number', description: 'Meta ThruPlays (15s or complete) / LinkedIn completions' },
  { id: 'video_p25', label: 'Video 25% Watched', kind: 'metric', dataType: 'number', description: 'Video plays reaching 25% (first quartile)' },
  { id: 'video_p50', label: 'Video 50% Watched', kind: 'metric', dataType: 'number', description: 'Video plays reaching 50% (midpoint)' },
  { id: 'video_p75', label: 'Video 75% Watched', kind: 'metric', dataType: 'number', description: 'Video plays reaching 75% (third quartile)' },
  { id: 'video_p100', label: 'Video 100% Completed', kind: 'metric', dataType: 'number', description: 'Video plays reaching 100% completion' },

  // Conversions, Leads, Funnel & Messaging
  { id: 'conversions', label: 'Conversions', kind: 'metric', dataType: 'number', description: 'Conversions, purchases, orders, or closed-won deals' },
  { id: 'post_click_conversions', label: 'Post-Click Conversions', kind: 'metric', dataType: 'number', description: 'Website conversions attributed to ad clicks (LinkedIn)' },
  { id: 'post_view_conversions', label: 'Post-View Conversions', kind: 'metric', dataType: 'number', description: 'Website conversions attributed to ad views (LinkedIn)' },
  { id: 'revenue', label: 'Revenue', kind: 'metric', dataType: 'currency', description: 'Attributed or collected revenue / conversion value' },
  { id: 'leads', label: 'Leads', kind: 'metric', dataType: 'number', description: 'Meta leads / LinkedIn One-Click Leads / CRM contacts' },
  { id: 'lead_form_opens', label: 'Lead Form Opens', kind: 'metric', dataType: 'number', description: 'LinkedIn One-Click Lead Gen Form opens' },
  { id: 'add_to_cart', label: 'Add to Cart', kind: 'metric', dataType: 'number', description: 'Meta Add to Cart actions' },
  { id: 'initiate_checkout', label: 'Initiate Checkout', kind: 'metric', dataType: 'number', description: 'Meta Initiate Checkout actions' },
  { id: 'complete_registration', label: 'Complete Registration', kind: 'metric', dataType: 'number', description: 'Meta Complete Registration actions' },
  { id: 'messaging_conversations', label: 'Messaging Conversations', kind: 'metric', dataType: 'number', description: 'Meta messaging conversations started' },
  { id: 'sends', label: 'Message Sends', kind: 'metric', dataType: 'number', description: 'LinkedIn Message Ad sends' },
  { id: 'opens', label: 'Message Opens', kind: 'metric', dataType: 'number', description: 'LinkedIn Message Ad opens' },

  // Web Analytics (GA4)
  { id: 'sessions', label: 'Sessions', kind: 'metric', dataType: 'number', description: 'Web analytics sessions (GA4)' },
  { id: 'users', label: 'Users', kind: 'metric', dataType: 'number', description: 'Active/total users (GA4)' },
  { id: 'pageviews', label: 'Pageviews', kind: 'metric', dataType: 'number', description: 'Screen or page views (GA4)' },

  // Derived Metrics
  { id: 'ctr', label: 'CTR (%)', kind: 'derived', dataType: 'percent', description: 'Click-through rate (clicks / impressions * 100)' },
  { id: 'link_ctr', label: 'Link CTR (%)', kind: 'derived', dataType: 'percent', description: 'Link click-through rate (link_clicks / impressions * 100)' },
  { id: 'cpc', label: 'CPC', kind: 'derived', dataType: 'currency', description: 'Cost per click (spend / clicks)' },
  { id: 'cost_per_link_click', label: 'Cost per Link Click', kind: 'derived', dataType: 'currency', description: 'Spend / link_clicks' },
  { id: 'cpm', label: 'CPM', kind: 'derived', dataType: 'currency', description: 'Cost per 1,000 impressions' },
  { id: 'cpa', label: 'CPA', kind: 'derived', dataType: 'currency', description: 'Cost per acquisition (spend / conversions)' },
  { id: 'cpl', label: 'CPL', kind: 'derived', dataType: 'currency', description: 'Cost per lead (spend / leads)' },
  { id: 'roas', label: 'ROAS', kind: 'derived', dataType: 'number', description: 'Return on ad spend (revenue / spend)' },
  { id: 'conversion_rate', label: 'Conv. Rate (%)', kind: 'derived', dataType: 'percent', description: 'Conversions per click or session (%)' },
  { id: 'aov', label: 'AOV', kind: 'derived', dataType: 'currency', description: 'Average order / deal value (revenue / conversions)' },
  { id: 'engagement_rate', label: 'Engagement Rate (%)', kind: 'derived', dataType: 'percent', description: 'Engagements / impressions * 100' },
  { id: 'video_completion_rate', label: 'Video Completion Rate (%)', kind: 'derived', dataType: 'percent', description: 'Video 100% completions / video_views * 100' },
  { id: 'lead_form_completion_rate', label: 'Lead Form Completion Rate (%)', kind: 'derived', dataType: 'percent', description: 'Leads / lead_form_opens * 100' },
  { id: 'open_rate', label: 'Message Open Rate (%)', kind: 'derived', dataType: 'percent', description: 'Message opens / sends * 100' },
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
];

export function formatIsoDate(d: Date): string {
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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

  switch (preset) {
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
    case 'last_30d':
    default:
      from = addDays(utcToday, -29);
      break;
  }

  return {
    dateFrom: dateFrom || formatIsoDate(from),
    dateTo: dateTo || formatIsoDate(to),
  };
}
