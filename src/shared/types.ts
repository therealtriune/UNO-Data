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
  | 'amazon_dsp'
  | 'apple_ads'
  | 'adroll'
  | 'stackadapt'
  | 'chatgpt_ads'
  | 'google_sheets_source'
  | 'dv360'
  | 'the_trade_desk'
  | 'tiktok_organic'
  | 'shopify'
  | 'woocommerce'
  | 'stripe'
  | 'hubspot'
  | 'klaviyo'
  | 'mailchimp'
  | 'callrail'
  | 'invoca'
  | 'calltrackingmetrics'
  | 'siteimprove'
  | 'salesforce'
  | 'sfmc';

export type ConnectorCategory = 'paid_media' | 'analytics' | 'commerce' | 'crm';

export type BreakdownType = 'geo' | 'device' | 'placement' | 'age_gender' | 'search_term' | 'content';

export type ConnectionAuthMode = 'oauth' | 'token' | 'demo';

export type ConnectionStatus = 'connected' | 'syncing' | 'error' | 'needs_reauth' | 'disconnected';

export type OAuthGrantStatus = 'active' | 'needs_reauth' | 'error';

export interface OAuthGrantSummary {
  id: string;
  workspaceId: string;
  connectorId: ConnectorId;
  label: string;
  accountHint: string | null;
  status: OAuthGrantStatus;
  expiresAt: string | null;
  lastRefreshedAt: string | null;
  lastError: string | null;
  connectionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionSummary {
  id: string;
  connectorId: ConnectorId;
  name: string;
  authMode: ConnectionAuthMode;
  status: ConnectionStatus;
  oauthGrantId?: string | null;
  accountId: string | null;
  accountName: string | null;
  clientName?: string | null;
  includeBreakdowns?: boolean;
  tokenExpiresAt?: number | null;
  consecutiveFailures?: number;
  nextRetryAt?: string | null;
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
  dciScore?: number;
  a11yScore?: number;
  qaScore?: number;
  seoScore?: number;
  issueCount?: number;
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
  | 'this_year'
  | 'last_12m'
  | 'last_year'
  | 'all_time';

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

export interface NormalizedCommerceOrder {
  connectionId: string;
  source: 'shopify' | 'woocommerce' | 'stripe';
  accountId: string;
  accountName: string;
  orderId: string;
  orderDate: string; // YYYY-MM-DD
  orderedAt?: string;
  currency: string;
  grossRevenue: number;
  netRevenue: number;
  refundedAmount?: number;
  /** Privacy-safe SHA-256 hash of customer email/ID (never raw PII) */
  customerHash?: string;
  isNewCustomer: boolean;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  clickIdType?: string;
  clickId?: string;
  referringDomain?: string;
  attributedChannel: string;
}

export interface AttributionKpis {
  paidSpend: number;
  verifiedRevenue: number;
  platformReportedRevenue: number;
  platformReportedConversions: number;
  totalOrders: number;
  newCustomerOrders: number;
  returningCustomerOrders: number;
  newCustomerRevenue: number;
  returningCustomerRevenue: number;
  newCustomerPct: number;
  mer: number;
  amer: number;
  platformRoas: number;
  overReportingDelta: number;
  overReportingPct: number | null;
  cac: number;
  ncac: number;
  aov: number;
  newCustomerAov: number;
}

export interface AttributionDailyPoint {
  date: string;
  paidSpend: number;
  verifiedRevenue: number;
  platformReportedRevenue: number;
  newCustomerRevenue: number;
  totalOrders: number;
  newCustomerOrders: number;
  mer: number;
  amer: number;
  ncac: number;
  platformRoas: number;
}

export interface AttributionChannelRow {
  channel: string;
  connectorId: ConnectorId | null;
  paidSpend: number;
  platformReportedRevenue: number;
  platformReportedConversions: number;
  verifiedRevenue: number;
  verifiedOrders: number;
  newCustomerOrders: number;
  newCustomerRevenue: number;
  verifiedRoas: number;
  platformRoas: number;
  roasDiscrepancyPct: number | null;
  verifiedCpa: number;
  ncac: number;
  shareOfVerifiedRevenuePct: number;
}

export interface AttributionCampaignRow {
  campaign: string;
  channel: string;
  paidSpend: number;
  platformReportedRevenue: number;
  verifiedRevenue: number;
  verifiedOrders: number;
  newCustomerOrders: number;
  verifiedRoas: number;
  platformRoas: number;
  verifiedCpa: number;
}

export interface AttributionSummaryData {
  dateRange: {
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
    days: number;
  };
  currency: {
    reportingCurrency: string;
    currenciesDetected: string[];
    fxApplied: boolean;
  };
  revenueSource: 'commerce_orders' | 'commerce_daily_fallback' | 'none';
  kpis: AttributionKpis;
  previousKpis: AttributionKpis;
  deltas: {
    paidSpendPct: number | null;
    verifiedRevenuePct: number | null;
    merPct: number | null;
    amerPct: number | null;
    ncacPct: number | null;
    newCustomerOrdersPct: number | null;
  };
  byDate: AttributionDailyPoint[];
  byChannel: AttributionChannelRow[];
  byCampaign: AttributionCampaignRow[];
  surveyAttribution?: SurveyAttributionSummary;
  availableFilters: {
    clients: string[];
    sources: ConnectorId[];
  };
}

export interface SurveyResponseInput {
  clientName?: string;
  sourcePlatform?: string;
  orderId?: string;
  responseId?: string;
  responseDate?: string;
  answer: string;
  orderRevenue?: number;
  currency?: string;
  isNewCustomer?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SurveyAttributionChannelRow {
  channel: string;
  responses: number;
  sharePct: number;
  attributedRevenue: number;
  newCustomerResponses: number;
}

export interface SurveyAttributionSummary {
  totalResponses: number;
  totalSurveyRevenue: number;
  byChannel: SurveyAttributionChannelRow[];
}

export type CreativeFatigueStatus = 'fatigued' | 'watch' | 'healthy';

export interface CreativeFatigueItem {
  source: ConnectorId;
  accountId: string;
  accountName: string;
  clientName: string;
  campaign: string;
  adgroupName: string;
  adId: string;
  adName: string;
  status: CreativeFatigueStatus;
  fatigueScore: number;
  recentSpend: number;
  priorSpend: number;
  recentImpressions: number;
  recentReach: number;
  recentFrequency: number;
  recentCtr: number;
  priorCtr: number;
  ctrChangePct: number | null;
  recentCpm: number;
  priorCpm: number;
  cpmChangePct: number | null;
  recentCpa: number;
  priorCpa: number;
  cpaChangePct: number | null;
  recentConversions: number;
  reasons: string[];
}

export interface CreativeFatigueData {
  dateRange: {
    from: string;
    to: string;
    recentFrom: string;
    recentTo: string;
    priorFrom: string;
    priorTo: string;
  };
  currency: {
    reportingCurrency: string;
    currenciesDetected: string[];
    fxApplied: boolean;
  };
  summary: {
    totalActiveAds: number;
    fatiguedCount: number;
    watchCount: number;
    healthyCount: number;
    spendAtRisk: number;
  };
  items: CreativeFatigueItem[];
}

export type AnomalySeverity = 'critical' | 'warning' | 'info';

export interface AnomalyAlertItem {
  id: string;
  severity: AnomalySeverity;
  category: 'zero_spend' | 'spend_spike' | 'spend_drop' | 'cpa_spike' | 'roas_drop' | 'creative_fatigue' | 'pacing';
  clientName: string;
  source: string;
  accountName: string;
  title: string;
  detail: string;
  currentValue: number;
  baselineValue: number;
  changePct: number | null;
}

export interface PacingClientRow {
  clientName: string;
  mtdSpend: number;
  projectedMonthSpend: number;
  priorMonthSpend: number;
  vsPriorMonthPct: number | null;
  mtdVerifiedRevenue: number;
  mtdMer: number;
  daysElapsed: number;
  daysInMonth: number;
}

export interface AnomalyAndPacingData {
  evaluatedDate: string;
  baselineRange: { from: string; to: string };
  currency: {
    reportingCurrency: string;
    currenciesDetected: string[];
    fxApplied: boolean;
  };
  summary: {
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    totalCount: number;
  };
  anomalies: AnomalyAlertItem[];
  pacingByClient: PacingClientRow[];
}

export interface MmmExportResult {
  granularity: 'weekly' | 'daily';
  dateFrom: string;
  dateTo: string;
  reportingCurrency: string;
  fxApplied: boolean;
  columns: string[];
  rows: Array<Record<string, string | number>>;
  rowCount: number;
}

// ---------------------------------------------------------------------------
// Multi-Tenant Users, Workspaces, Roles, Invitations & Super Admin
// ---------------------------------------------------------------------------

export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer' | 'client';

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  'owner',
  'admin',
  'member',
  'viewer',
  'client',
] as const;

export type OverviewKpiMetricId =
  | 'spend'
  | 'revenue'
  | 'roas'
  | 'impressions'
  | 'reach'
  | 'clicks'
  | 'conversions'
  | 'ctr'
  | 'cpc'
  | 'cpa'
  | 'cpm'
  | 'cpl'
  | 'cvr'
  | 'sessions'
  | 'users'
  | 'pageviews'
  | 'pages_per_session'
  | 'leads'
  | 'engagements'
  | 'reactions'
  | 'comments'
  | 'shares'
  | 'reactions_shares'
  | 'follows'
  | 'engagement_rate'
  | 'stored_rows';

export interface UserPreferences {
  overviewKpiCards?: OverviewKpiMetricId[];
}

export interface PasskeySummary {
  id: string;
  label: string;
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  isSuperAdmin: boolean;
  hasPassword: boolean;
  hasGoogle: boolean;
  mfaEnabled?: boolean;
  passkeyCount?: number;
  preferences?: UserPreferences;
  createdAt: string;
  lastLoginAt: string | null;
}

export type WorkspaceThemePreset = 'default' | 'keck_usc' | 'adstronaut';

export interface WorkspaceSecurityPolicy {
  requireMfaForAdmins?: boolean;
  allowExternalAi?: boolean;
  allowMcpAccess?: boolean;
  allowQueryApiKey?: boolean;
  allowedEmailDomains?: string[];
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  ownerUserId: string | null;
  brandColor: string | null;
  logoUrl: string | null;
  themePreset?: WorkspaceThemePreset | null;
  securityPolicy?: WorkspaceSecurityPolicy;
  alertWebhookConfigured?: boolean;
  alertWebhookHint?: string | null;
  role: WorkspaceRole;
  clientScope: string | null;
  memberCount?: number;
  connectionCount?: number;
  dashboardCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface SessionSummary {
  id: string;
  activeWorkspaceId: string | null;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export interface AuditLogEntry {
  id: string;
  workspaceId: string | null;
  actorUserId: string | null;
  actorEmail: string | null;
  actorMode: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  outcome: 'success' | 'failure' | 'denied';
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorkspaceMemberSummary {
  id: string;
  workspaceId: string;
  userId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  clientScope: string | null;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface WorkspaceInvitationSummary {
  id: string;
  workspaceId: string;
  email: string;
  role: WorkspaceRole;
  clientScope: string | null;
  invitedByName: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface AuthStatusResponse {
  passwordProtected: boolean;
  authenticated: boolean;
  authMode: 'user_session' | 'legacy_admin' | 'dev_open' | 'unauthenticated';
  user: UserSummary | null;
  activeWorkspace: WorkspaceSummary | null;
  workspaces: WorkspaceSummary[];
  role: WorkspaceRole | null;
  clientScope: string | null;
  isSuperAdmin: boolean;
  googleAuthEnabled: boolean;
  legacyAdminEnabled: boolean;
  needsOwnerClaim: boolean;
  emailDeliveryConfigured: boolean;
  mfaEnrollmentRequired?: boolean;
}

export interface SuperAdminWorkspaceRow {
  id: string;
  name: string;
  slug: string;
  ownerEmail: string | null;
  ownerName: string | null;
  memberCount: number;
  connectionCount: number;
  dashboardCount: number;
  createdAt: string;
}

export interface SuperAdminUserRow {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  isSuperAdmin: boolean;
  hasGoogle: boolean;
  hasPassword: boolean;
  workspaceCount: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export type WaitlistStatus = 'pending' | 'invited' | 'declined';

export interface WaitlistEntry {
  id: string;
  email: string;
  name: string;
  company: string;
  useCase: string;
  source: string;
  notes: string;
  status: WaitlistStatus;
  invitedWorkspaceId: string | null;
  invitedWorkspaceName: string | null;
  invitedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminOverviewData {
  totals: {
    users: number;
    workspaces: number;
    connections: number;
    dashboards: number;
    activeSessions: number;
    waitlistPending?: number;
  };
  workspaces: SuperAdminWorkspaceRow[];
  users: SuperAdminUserRow[];
}

export type BudgetSheetAuthMode = 'service_account' | 'oauth' | 'public_csv';

export interface NormalizedBudgetRow {
  source: ConnectorId;
  accountId?: string;
  accountName?: string;
  campaign: string;
  sheetName?: string;
  /** YYYY-MM for monthly sheet budgets, '' for platform-only daily budget snapshots */
  month: string;
  monthlyBudget?: number;
  sheetDailyUpload?: number;
  platformDailyBudget?: number | null;
  currency?: string;
  channelType?: string;
  isActive?: boolean;
  endsAfterMonth?: string | null;
  budgetSource: 'google_sheet' | 'google_ads_api' | 'merged';
  raw?: Record<string, unknown>;
}

export interface BudgetSheetSummary {
  id: string;
  workspaceId: string;
  name: string;
  spreadsheetId: string;
  sheetTab: string;
  dailyUploadTab: string | null;
  defaultSource: ConnectorId;
  defaultAccountName: string | null;
  campaignMap: Record<string, string | { campaign: string; source?: ConnectorId; channelType?: string }>;
  authMode: BudgetSheetAuthMode;
  hasSecret: boolean;
  syncEnabled: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetQueryResponse {
  months: string[];
  selectedMonth: string;
  lastSyncedAt: string | null;
  sheets: Array<{
    id: string;
    name: string;
    spreadsheetId: string;
    sheetTab: string;
    dailyUploadTab: string | null;
    lastSyncedAt: string | null;
    lastError: string | null;
  }>;
  rows: Array<{
    source: string;
    accountId: string;
    accountName: string;
    campaign: string;
    sheetName: string | null;
    month: string;
    monthlyBudget: number;
    sheetDailyUpload: number;
    platformDailyBudget: number | null;
    currency: string;
    channelType: string | null;
    isActive: boolean;
    endsAfterMonth: string | null;
    budgetSource: string;
    raw: Record<string, unknown>;
    updatedAt: string;
  }>;
}
