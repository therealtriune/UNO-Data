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
  { id: 'source', label: 'Source', kind: 'dimension', dataType: 'string', description: 'Connector slug (meta_ads, google_ads, ga4, etc.)' },
  { id: 'channel', label: 'Channel', kind: 'dimension', dataType: 'string', description: 'Marketing or revenue channel grouping' },
  { id: 'account_id', label: 'Account ID', kind: 'dimension', dataType: 'string', description: 'Platform account or property identifier' },
  { id: 'account_name', label: 'Account Name', kind: 'dimension', dataType: 'string', description: 'Human-readable account name' },
  { id: 'campaign_id', label: 'Campaign ID', kind: 'dimension', dataType: 'string', description: 'Campaign identifier' },
  { id: 'campaign', label: 'Campaign', kind: 'dimension', dataType: 'string', description: 'Campaign or source/medium name' },
  { id: 'adgroup_id', label: 'Ad Group ID', kind: 'dimension', dataType: 'string', description: 'Ad set / ad group identifier' },
  { id: 'adgroup_name', label: 'Ad Group', kind: 'dimension', dataType: 'string', description: 'Ad set / ad group name' },
  { id: 'ad_id', label: 'Ad ID', kind: 'dimension', dataType: 'string', description: 'Individual ad identifier' },
  { id: 'ad_name', label: 'Ad Name', kind: 'dimension', dataType: 'string', description: 'Individual ad creative name' },
  { id: 'currency', label: 'Currency', kind: 'dimension', dataType: 'string', description: 'ISO 4217 currency code (e.g. USD)' },

  // Base Metrics
  { id: 'spend', label: 'Spend', kind: 'metric', dataType: 'currency', description: 'Total ad spend / cost' },
  { id: 'impressions', label: 'Impressions', kind: 'metric', dataType: 'number', description: 'Ad impressions served' },
  { id: 'clicks', label: 'Clicks', kind: 'metric', dataType: 'number', description: 'Total clicks recorded' },
  { id: 'conversions', label: 'Conversions', kind: 'metric', dataType: 'number', description: 'Conversions, orders, or closed-won deals' },
  { id: 'revenue', label: 'Revenue', kind: 'metric', dataType: 'currency', description: 'Attributed or collected revenue' },
  { id: 'sessions', label: 'Sessions', kind: 'metric', dataType: 'number', description: 'Web analytics sessions (GA4)' },
  { id: 'users', label: 'Users', kind: 'metric', dataType: 'number', description: 'Active/total users (GA4)' },
  { id: 'pageviews', label: 'Pageviews', kind: 'metric', dataType: 'number', description: 'Screen or page views (GA4)' },
  { id: 'leads', label: 'Leads', kind: 'metric', dataType: 'number', description: 'Leads or CRM contacts generated' },

  // Derived Metrics (computed dynamically like Windsor.ai)
  { id: 'ctr', label: 'CTR (%)', kind: 'derived', dataType: 'percent', description: 'Click-through rate (clicks / impressions * 100)' },
  { id: 'cpc', label: 'CPC', kind: 'derived', dataType: 'currency', description: 'Cost per click (spend / clicks)' },
  { id: 'cpm', label: 'CPM', kind: 'derived', dataType: 'currency', description: 'Cost per 1,000 impressions' },
  { id: 'cpa', label: 'CPA', kind: 'derived', dataType: 'currency', description: 'Cost per acquisition (spend / conversions)' },
  { id: 'roas', label: 'ROAS', kind: 'derived', dataType: 'number', description: 'Return on ad spend (revenue / spend)' },
  { id: 'conversion_rate', label: 'Conv. Rate (%)', kind: 'derived', dataType: 'percent', description: 'Conversions per click or session (%)' },
  { id: 'aov', label: 'AOV', kind: 'derived', dataType: 'currency', description: 'Average order / deal value (revenue / conversions)' },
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
