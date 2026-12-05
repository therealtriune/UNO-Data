export type ConnectorId =
  | 'meta_ads'
  | 'google_ads'
  | 'ga4'
  | 'tiktok_ads'
  | 'linkedin_ads'
  | 'shopify'
  | 'stripe'
  | 'hubspot'
  | 'salesforce';

export type ConnectorCategory = 'paid_media' | 'analytics' | 'commerce' | 'crm';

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
  currency: string;
  lookbackDays: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  rowCount: number;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

export interface NormalizedMetricRow {
  source: ConnectorId;
  connectionId: string;
  accountId: string;
  accountName: string;
  date: string; // YYYY-MM-DD
  campaignId: string;
  campaign: string;
  adgroupId: string;
  adgroupName: string;
  adId: string;
  adName: string;
  channel: string;
  currency: string;
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number;
  revenue: number;
  sessions: number;
  users: number;
  pageviews: number;
  leads: number;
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

export interface ApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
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

export interface OverviewData {
  kpis: {
    spend: number;
    revenue: number;
    roas: number;
    impressions: number;
    clicks: number;
    conversions: number;
    ctr: number;
    cpc: number;
    cpa: number;
    sessions: number;
    leads: number;
  };
  byDate: Array<{
    date: string;
    spend: number;
    revenue: number;
    clicks: number;
    impressions: number;
    conversions: number;
    sessions: number;
  }>;
  bySource: Array<{
    source: ConnectorId;
    spend: number;
    revenue: number;
    clicks: number;
    impressions: number;
    conversions: number;
    sessions: number;
    leads: number;
    roas: number;
    ctr: number;
    cpa: number;
  }>;
  counts: {
    connections: number;
    destinations: number;
    schedules: number;
    totalRows: number;
  };
  recentRuns: SyncRunRecord[];
}
