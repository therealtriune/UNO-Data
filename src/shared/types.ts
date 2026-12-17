export type ConnectorId =
  | 'meta_ads'
  | 'google_ads'
  | 'ga4'
  | 'google_search_console'
  | 'google_business_profile'
  | 'youtube_analytics'
  | 'microsoft_ads'
  | 'tiktok_ads'
  | 'linkedin_ads'
  | 'linkedin_organic'
  | 'meta_organic'
  | 'pinterest_ads'
  | 'snapchat_ads'
  | 'reddit_ads'
  | 'amazon_ads'
  | 'shopify'
  | 'woocommerce'
  | 'stripe'
  | 'hubspot'
  | 'klaviyo'
  | 'mailchimp'
  | 'callrail'
  | 'salesforce';

export type ConnectorCategory = 'paid_media' | 'analytics' | 'commerce' | 'crm';

export type BreakdownType = 'geo' | 'device' | 'placement' | 'age_gender' | 'search_term' | 'content';

export type ConnectionAuthMode = 'oauth' | 'token' | 'demo';

export type ConnectionStatus = 'connected' | 'syncing' | 'error' | 'disconnected';

export interface ConnectionSummary {
  id: string;
  connectorId: ConnectorId;
  name: string;
  authMode: ConnectionAuthMode;
  status: ConnectionStatus;
  accountId: string | null;
  accountName: string | null;
  clientName?: string | null;
  includeBreakdowns?: boolean;
  tokenExpiresAt?: number | null;
  currency: string;
  lookbackDays: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  rowCount: number;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

export interface NormalizedBreakdownRow {
  source: ConnectorId;
  connectionId: string;
  accountId: string;
  accountName: string;
  date: string; // YYYY-MM-DD
  breakdownType: BreakdownType;
  dimension1: string; // e.g. country, device, publisher_platform, age, search query, post/video title
  dimension2?: string; // e.g. region, platform_position, gender, post/video URL
  thumbnailUrl?: string; // preview thumbnail URL for content breakdowns (YouTube, IG, FB)
  campaignId?: string;
  campaign?: string; // e.g. campaign name or content type (YouTube Video, Instagram Reel, Facebook Post)
  currency: string;
  spend?: number;
  impressions?: number;
  reach?: number;
  clicks?: number;
  conversions?: number;
  revenue?: number;
  leads?: number;
  sessions?: number;
  users?: number;
  pageviews?: number;
  engagements?: number;
  reactions?: number;
  comments?: number;
  shares?: number;
  videoViews?: number;
  positionSum?: number; // impression-weighted position sum for GSC avg_position
}

export interface NormalizedMetricRow {
  source: ConnectorId;
  connectionId: string;
  accountId: string;
  accountName: string;
  date: string; // YYYY-MM-DD
  campaignGroup?: string;
  campaignId: string;
  campaign: string;
  objective?: string;
  buyingType?: string;
  adgroupId: string;
  adgroupName: string;
  adId: string;
  adName: string;
  channel: string;
  currency: string;
  impressions: number;
  reach?: number;
  frequency?: number;
  clicks: number;
  uniqueClicks?: number;
  linkClicks?: number;
  outboundClicks?: number;
  landingPageViews?: number;
  spend: number;
  engagements?: number;
  reactions?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  follows?: number;
  companyPageClicks?: number;
  otherEngagements?: number;
  videoViews?: number;
  videoThruplays?: number;
  videoP25?: number;
  videoP50?: number;
  videoP75?: number;
  videoP100?: number;
  conversions: number;
  postClickConversions?: number;
  postViewConversions?: number;
  revenue: number;
  sessions: number;
  users: number;
  pageviews: number;
  leads: number;
  leadFormOpens?: number;
  addToCart?: number;
  initiateCheckout?: number;
  completeRegistration?: number;
  messagingConversations?: number;
  sends?: number;
  opens?: number;
  raw?: Record<string, unknown>;
}

export type DestinationType = 'google_sheets' | 'postgres' | 'bigquery' | 'looker_studio';

export type SyncMode = 'replace' | 'upsert' | 'append';

export interface DestinationSummary {
  id: string;
  type: DestinationType;
  name: string;
  status: 'active' | 'error' | 'paused';
  config: Record<string, unknown>; // sanitized (secrets redacted)
  sourceFilter: ConnectorId[];
  datePreset: DatePreset;
  syncMode: SyncMode;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastRowCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  targetType: 'connection' | 'destination' | 'all_sources';
  targetId: string | null;
  cronExpression: string;
  lookbackDays: number;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: 'success' | 'error' | 'running' | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncRunRecord {
  id: string;
  runType: 'source' | 'destination';
  targetId: string;
  targetName: string;
  connectorOrDest: string;
  trigger: 'manual' | 'schedule' | 'oauth_initial';
  status: 'running' | 'success' | 'error';
  rowsProcessed: number;
  dateFrom: string | null;
  dateTo: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export type ApiKeyScope =
  | 'read'
  | 'metrics:read'
  | 'dashboards:read'
  | 'dashboards:write'
  | 'sync:write'
  | 'mcp:read'
  | 'mcp:write'
  | 'admin'
  | '*';

export const VALID_API_KEY_SCOPES: readonly ApiKeyScope[] = [
  'read',
  'metrics:read',
  'dashboards:read',
  'dashboards:write',
  'sync:write',
  'mcp:read',
  'mcp:write',
  'admin',
  '*',
] as const;

export interface ApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  allowedClients: string[];
  allowedAccounts: string[];
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_14d'
  | 'last_30d'
  | 'last_90d'
  | 'this_month'
  | 'last_month'
  | 'this_year';

export interface OverviewKpis {
  spend: number;
  revenue: number;
  roas: number;
  impressions: number;
  reach: number;
  clicks: number;
  conversions: number;
  ctr: number;
  cpc: number;
  cpa: number;
  sessions: number;
  users: number;
  pageviews: number;
  leads: number;
  engagements: number;
  reactions: number;
  comments: number;
  shares: number;
  follows: number;
  engagementRate: number;
}

export interface NormalizedPeriodRollup {
  connectionId: string;
  source: ConnectorId;
  accountId: string;
  accountName: string;
  dateFrom: string;
  dateTo: string;
  reach: number;
  users: number;
  uniqueClicks?: number;
  frequency?: number;
}

export interface OverviewData {
  dateRange?: {
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
    days: number;
  };
  currency?: {
    reportingCurrency: string;
    currenciesDetected: string[];
    fxApplied: boolean;
  };
  metricAccuracy?: {
    reach: 'exact_period' | 'daily_sum_estimate';
    users: 'exact_period' | 'daily_sum_estimate';
    note?: string;
  };
  kpis: OverviewKpis;
  previousKpis?: OverviewKpis;
  byDate: Array<{
    date: string;
    spend: number;
    revenue: number;
    clicks: number;
    impressions: number;
    reach: number;
    engagements: number;
    follows: number;
    pageviews: number;
    conversions: number;
    sessions: number;
  }>;
  bySource: Array<{
    source: ConnectorId;
    spend: number;
    revenue: number;
    clicks: number;
    impressions: number;
    reach: number;
    engagements: number;
    follows: number;
    pageviews: number;
    conversions: number;
    sessions: number;
    leads: number;
    roas: number;
    ctr: number;
    cpa: number;
    engagementRate: number;
  }>;
  byAccount?: Array<{
    source: ConnectorId;
    accountId: string;
    accountName: string;
    clientName?: string;
    spend: number;
    revenue: number;
    clicks: number;
    impressions: number;
    reach: number;
    engagements: number;
    follows: number;
    pageviews: number;
    conversions: number;
    sessions: number;
    leads: number;
    roas: number;
    ctr: number;
    cpa: number;
    engagementRate: number;
  }>;
  availableFilters?: {
    sources: ConnectorId[];
    clients: string[];
    accounts: Array<{
      source: ConnectorId;
      accountId: string;
      accountName: string;
      clientName?: string;
    }>;
  };
  counts: {
    connections: number;
    destinations: number;
    schedules: number;
    totalRows: number;
    filteredRows?: number;
  };
  recentRuns: SyncRunRecord[];
}
