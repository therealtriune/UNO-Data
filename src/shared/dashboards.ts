import type { BreakdownType, ConnectorId, DatePreset } from './types.js';
import type { AiChatMessage, AiDashboardVersion, DashboardRenderMode } from './ai-dashboards.js';

export type DashboardLayoutMode = 'landscape_16_9' | 'portrait_letter';

export type DashboardWidgetType = 'kpi' | 'line' | 'bar' | 'donut' | 'table' | 'text';

export type DashboardDataset = 'metrics' | 'breakdowns';

export type DashboardFontFamily = 'sans' | 'editorial' | 'geometric' | 'mono';

export type DashboardCardStyle = 'subtle' | 'elevated' | 'minimal';

export interface DashboardTheme {
  presetId: string;
  pageBg: string;
  cardBg: string;
  textPrimary: string;
  textMuted: string;
  borderColor: string;
  accentPrimary: string;
  accentSecondary: string;
  palette: string[];
  fontFamily: DashboardFontFamily;
  borderRadius: number; // px: 6 | 12 | 20
  cardStyle: DashboardCardStyle;
  headerBg?: string;
  headerText?: string;
  customFontHeading?: string;
  customFontBody?: string;
  googleFontsUrl?: string;
  logoUrl?: string; // data URI or HTTPS URL
  brandName?: string;
  headerEyebrow?: string;
  headerSubtitle?: string;
  footerText?: string;
  showHeader?: boolean;
  showFooter?: boolean;
}

export interface DashboardWidgetConfig {
  dataset?: DashboardDataset;
  breakdownType?: BreakdownType;
  metrics: string[];
  dimension?: string;
  sources?: ConnectorId[];
  accounts?: string[];
  clientOverride?: string;
  showDelta?: boolean;
  showSparkline?: boolean;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  barOrientation?: 'horizontal' | 'vertical';
  textHeading?: string;
  textBody?: string;
  textAccent?: boolean;
}

export interface DashboardWidget {
  id: string;
  type: DashboardWidgetType;
  title: string;
  subtitle?: string;
  colSpan: 3 | 4 | 6 | 8 | 9 | 12;
  height: 'sm' | 'md' | 'lg';
  config: DashboardWidgetConfig;
}

export interface DashboardPage {
  id: string;
  title: string;
  subtitle?: string;
  widgets: DashboardWidget[];
}

export interface DashboardSummary {
  id: string;
  slug: string;
  title: string;
  description: string;
  clientScope: string | null;
  accountScope: string[];
  defaultDatePreset: DatePreset;
  layoutMode: DashboardLayoutMode;
  isPublicLink: boolean;
  hasPasscode: boolean;
  theme: DashboardTheme;
  pages: DashboardPage[];
  renderMode: DashboardRenderMode;
  htmlCode: string;
  chatHistory: AiChatMessage[];
  versions: AiDashboardVersion[];
  versionCount?: number;
  shareCount: number;
  totalViews: number;
  lastViewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardShareRecord {
  id: string;
  dashboardId: string;
  email: string;
  role: 'viewer' | 'editor';
  clientScopeOverride: string | null;
  invitedAt: string;
  lastViewedAt: string | null;
  viewCount: number;
}

export interface WidgetQueryResult {
  widgetId: string;
  type: DashboardWidgetType;
  rows: Array<Record<string, unknown>>;
  totals?: Record<string, number>;
  previousTotals?: Record<string, number>;
  sparkline?: Array<{ date: string; value: number }>;
  error?: string;
}

export interface DashboardThemePreset {
  id: string;
  name: string;
  description: string;
  theme: DashboardTheme;
}

export const DASHBOARD_THEME_PRESETS: DashboardThemePreset[] = [
  {
    id: 'uno_cream',
    name: 'UNO Warm Cream',
    description: 'Warm agency cream, espresso ink, coral & forest teal.',
    theme: {
      presetId: 'uno_cream',
      pageBg: '#FBF1E7',
      cardBg: '#FFFCF8',
      textPrimary: '#231C18',
      textMuted: '#756860',
      borderColor: '#E7DACB',
      accentPrimary: '#FA6F61',
      accentSecondary: '#1F6B5C',
      palette: ['#1F6B5C', '#FA6F61', '#D97706', '#2563EB', '#7C3AED', '#0D9488'],
      fontFamily: 'sans',
      borderRadius: 12,
      cardStyle: 'subtle',
      brandName: '',
      footerText: '',
      showHeader: true,
      showFooter: true,
    },
  },
  {
    id: 'executive_dark',
    name: 'Executive Dark',
    description: 'Deep obsidian canvas with emerald & electric indigo.',
    theme: {
      presetId: 'executive_dark',
      pageBg: '#0E1117',
      cardBg: '#161B24',
      textPrimary: '#F3F4F6',
      textMuted: '#9CA3AF',
      borderColor: '#262E3D',
      accentPrimary: '#34D399',
      accentSecondary: '#818CF8',
      palette: ['#34D399', '#818CF8', '#F472B6', '#FBBF24', '#38BDF8', '#A78BFA'],
      fontFamily: 'geometric',
      borderRadius: 12,
      cardStyle: 'subtle',
      brandName: '',
      footerText: '',
      showHeader: true,
      showFooter: true,
    },
  },
  {
    id: 'clean_slate',
    name: 'Minimal Studio White',
    description: 'Crisp minimalist white cards with royal blue accents.',
    theme: {
      presetId: 'clean_slate',
      pageBg: '#F4F6FA',
      cardBg: '#FFFFFF',
      textPrimary: '#0F172A',
      textMuted: '#64748B',
      borderColor: '#E2E8F0',
      accentPrimary: '#2563EB',
      accentSecondary: '#0EA5E9',
      palette: ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#6366F1', '#EC4899'],
      fontFamily: 'geometric',
      borderRadius: 12,
      cardStyle: 'elevated',
      brandName: '',
      footerText: '',
      showHeader: true,
      showFooter: true,
    },
  },
  {
    id: 'luxury_sand',
    name: 'Editorial Sand & Gold',
    description: 'Refined editorial serif headers with warm sandstone & gold.',
    theme: {
      presetId: 'luxury_sand',
      pageBg: '#F4EFE6',
      cardBg: '#FFFDF9',
      textPrimary: '#2B221B',
      textMuted: '#786B5E',
      borderColor: '#E3D7C5',
      accentPrimary: '#B4823A',
      accentSecondary: '#2F4F4F',
      palette: ['#B4823A', '#2F4F4F', '#8B5A2B', '#5A7D7C', '#C49A6C', '#4A5568'],
      fontFamily: 'editorial',
      borderRadius: 8,
      cardStyle: 'subtle',
      brandName: '',
      footerText: '',
      showHeader: true,
      showFooter: true,
    },
  },
  {
    id: 'ocean_modern',
    name: 'Oceanic Modern',
    description: 'Cool mist background with vibrant teal & deep cobalt.',
    theme: {
      presetId: 'ocean_modern',
      pageBg: '#EFF6FA',
      cardBg: '#FFFFFF',
      textPrimary: '#0F2937',
      textMuted: '#5B7282',
      borderColor: '#D6E6EF',
      accentPrimary: '#0D9488',
      accentSecondary: '#1D4ED8',
      palette: ['#0D9488', '#1D4ED8', '#0284C7', '#14B8A6', '#6366F1', '#F97316'],
      fontFamily: 'sans',
      borderRadius: 16,
      cardStyle: 'elevated',
      brandName: '',
      footerText: '',
      showHeader: true,
      showFooter: true,
    },
  },
  {
    id: 'midnight_plum',
    name: 'Agency Midnight',
    description: 'Rich charcoal plum with vibrant coral rose & violet.',
    theme: {
      presetId: 'midnight_plum',
      pageBg: '#14101B',
      cardBg: '#1E1829',
      textPrimary: '#F8F5FC',
      textMuted: '#A79AB8',
      borderColor: '#312742',
      accentPrimary: '#FB7185',
      accentSecondary: '#A78BFA',
      palette: ['#FB7185', '#A78BFA', '#2DD4BF', '#FBBF24', '#60A5FA', '#F472B6'],
      fontFamily: 'sans',
      borderRadius: 14,
      cardStyle: 'subtle',
      brandName: '',
      footerText: '',
      showHeader: true,
      showFooter: true,
    },
  },
];

export const DEFAULT_DASHBOARD_THEME: DashboardTheme = DASHBOARD_THEME_PRESETS[0].theme;

export type DashboardMetricCategory = 'paid' | 'commerce' | 'social' | 'video' | 'web_email';

export interface MetricFormatSpec {
  id: string;
  label: string;
  format: 'currency' | 'number' | 'percent' | 'ratio' | 'decimal';
  invertDelta?: boolean; // true when lower is better (CPC, CPA, CPL, avg_position)
  category: DashboardMetricCategory;
  description: string;
}

export const DASHBOARD_METRIC_CATEGORIES: Array<{ id: DashboardMetricCategory; label: string }> = [
  { id: 'paid', label: 'Paid & Traffic' },
  { id: 'commerce', label: 'Conversions & Revenue' },
  { id: 'social', label: 'Social & Engagement' },
  { id: 'video', label: 'Video' },
  { id: 'web_email', label: 'Web, Email & Search' },
];

export const DASHBOARD_METRICS: MetricFormatSpec[] = [
  // Paid & Traffic (21)
  { id: 'spend', label: 'Ad Spend', format: 'currency', category: 'paid', description: 'Total advertising spend across platforms' },
  { id: 'impressions', label: 'Impressions', format: 'number', category: 'paid', description: 'Total ad or organic impressions served' },
  { id: 'reach', label: 'Reach', format: 'number', category: 'paid', description: 'Unique accounts / people reached' },
  { id: 'frequency', label: 'Frequency', format: 'decimal', category: 'paid', description: 'Average impressions per reached person (Impressions / Reach)' },
  { id: 'cpm', label: 'CPM', format: 'currency', invertDelta: true, category: 'paid', description: 'Cost per 1,000 impressions' },
  { id: 'cpr', label: 'Cost per 1K Reach', format: 'currency', invertDelta: true, category: 'paid', description: 'Cost per 1,000 unique people reached' },
  { id: 'clicks', label: 'Clicks', format: 'number', category: 'paid', description: 'Total clicks recorded' },
  { id: 'unique_clicks', label: 'Unique Clicks', format: 'number', category: 'paid', description: 'Unique people who clicked' },
  { id: 'link_clicks', label: 'Link Clicks', format: 'number', category: 'paid', description: 'Inline link clicks / landing page clicks' },
  { id: 'outbound_clicks', label: 'Outbound Clicks', format: 'number', category: 'paid', description: 'Clicks taking users off the ad platform' },
  { id: 'landing_page_views', label: 'Landing Page Views', format: 'number', category: 'paid', description: 'Destination landing page views recorded' },
  { id: 'ctr', label: 'CTR', format: 'percent', category: 'paid', description: 'Click-through rate (Clicks / Impressions)' },
  { id: 'link_ctr', label: 'Link CTR', format: 'percent', category: 'paid', description: 'Link click-through rate (Link Clicks / Impressions)' },
  { id: 'outbound_ctr', label: 'Outbound CTR', format: 'percent', category: 'paid', description: 'Outbound click-through rate (Outbound Clicks / Impressions)' },
  { id: 'unique_ctr', label: 'Unique CTR', format: 'percent', category: 'paid', description: 'Unique click-through rate (Unique Clicks / Reach)' },
  { id: 'cpc', label: 'CPC', format: 'currency', invertDelta: true, category: 'paid', description: 'Cost per click (Spend / Clicks)' },
  { id: 'cost_per_unique_click', label: 'Cost per Unique Click', format: 'currency', invertDelta: true, category: 'paid', description: 'Spend / Unique Clicks' },
  { id: 'cost_per_link_click', label: 'Cost per Link Click', format: 'currency', invertDelta: true, category: 'paid', description: 'Spend / Link Clicks' },
  { id: 'cost_per_outbound_click', label: 'Cost per Outbound Click', format: 'currency', invertDelta: true, category: 'paid', description: 'Spend / Outbound Clicks' },
  { id: 'cost_per_lpv', label: 'Cost per Landing Page View', format: 'currency', invertDelta: true, category: 'paid', description: 'Spend / Landing Page Views' },
  { id: 'lpv_rate', label: 'Click-to-LPV Rate', format: 'percent', category: 'paid', description: 'Landing Page Views / Link Clicks' },

  // Conversions, Funnel & Revenue (25)
  { id: 'revenue', label: 'Revenue', format: 'currency', category: 'commerce', description: 'Attributed or collected revenue' },
  { id: 'net_profit', label: 'Gross Profit (Rev - Spend)', format: 'currency', category: 'commerce', description: 'Revenue minus Ad Spend' },
  { id: 'roas', label: 'ROAS', format: 'ratio', category: 'commerce', description: 'Return on ad spend (Revenue / Spend)' },
  { id: 'roi', label: 'ROI', format: 'percent', category: 'commerce', description: 'Return on investment ((Revenue - Spend) / Spend)' },
  { id: 'conversions', label: 'Conversions / Purchases', format: 'number', category: 'commerce', description: 'Total conversions, orders, or closed-won deals' },
  { id: 'post_click_conversions', label: 'Post-Click Conversions', format: 'number', category: 'commerce', description: 'Conversions attributed to ad clicks' },
  { id: 'post_view_conversions', label: 'Post-View Conversions', format: 'number', category: 'commerce', description: 'Conversions attributed to ad views' },
  { id: 'cpa', label: 'CPA', format: 'currency', invertDelta: true, category: 'commerce', description: 'Cost per acquisition (Spend / Conversions)' },
  { id: 'conversion_rate', label: 'Conversion Rate', format: 'percent', category: 'commerce', description: 'Conversions / Clicks (or Sessions)' },
  { id: 'aov', label: 'Average Order Value (AOV)', format: 'currency', category: 'commerce', description: 'Revenue / Conversions' },
  { id: 'revenue_per_click', label: 'Revenue per Click', format: 'currency', category: 'commerce', description: 'Revenue / Clicks' },
  { id: 'leads', label: 'Leads', format: 'number', category: 'commerce', description: 'Captured leads / CRM contacts' },
  { id: 'lead_form_opens', label: 'Lead Form Opens', format: 'number', category: 'commerce', description: 'Native lead generation form opens' },
  { id: 'cpl', label: 'Cost per Lead (CPL)', format: 'currency', invertDelta: true, category: 'commerce', description: 'Spend / Leads' },
  { id: 'lead_form_completion_rate', label: 'Lead Form Completion Rate', format: 'percent', category: 'commerce', description: 'Leads / Lead Form Opens' },
  { id: 'add_to_cart', label: 'Add to Cart', format: 'number', category: 'commerce', description: 'Add to cart funnel events' },
  { id: 'cost_per_atc', label: 'Cost per Add to Cart', format: 'currency', invertDelta: true, category: 'commerce', description: 'Spend / Add to Cart' },
  { id: 'initiate_checkout', label: 'Initiate Checkout', format: 'number', category: 'commerce', description: 'Checkout initiation events' },
  { id: 'cost_per_checkout', label: 'Cost per Checkout', format: 'currency', invertDelta: true, category: 'commerce', description: 'Spend / Initiate Checkout' },
  { id: 'atc_to_checkout_rate', label: 'Cart-to-Checkout Rate', format: 'percent', category: 'commerce', description: 'Initiate Checkout / Add to Cart' },
  { id: 'checkout_to_purchase_rate', label: 'Checkout-to-Purchase Rate', format: 'percent', category: 'commerce', description: 'Conversions / Initiate Checkout' },
  { id: 'complete_registration', label: 'Registrations', format: 'number', category: 'commerce', description: 'Completed registration events' },
  { id: 'cost_per_registration', label: 'Cost per Registration', format: 'currency', invertDelta: true, category: 'commerce', description: 'Spend / Registrations' },
  { id: 'messaging_conversations', label: 'Messaging Conversations', format: 'number', category: 'commerce', description: 'Messaging conversations started' },
  { id: 'cost_per_message', label: 'Cost per Conversation', format: 'currency', invertDelta: true, category: 'commerce', description: 'Spend / Messaging Conversations' },

  // Social & Engagement (11)
  { id: 'engagements', label: 'Total Engagements', format: 'number', category: 'social', description: 'All post & ad engagements combined' },
  { id: 'engagement_rate', label: 'Engagement Rate', format: 'percent', category: 'social', description: 'Engagements / Impressions' },
  { id: 'cost_per_engagement', label: 'Cost per Engagement', format: 'currency', invertDelta: true, category: 'social', description: 'Spend / Engagements' },
  { id: 'reactions', label: 'Reactions / Likes', format: 'number', category: 'social', description: 'Post likes and reactions' },
  { id: 'comments', label: 'Comments', format: 'number', category: 'social', description: 'Post and ad comments' },
  { id: 'shares', label: 'Shares', format: 'number', category: 'social', description: 'Post and ad shares / reposts' },
  { id: 'saves', label: 'Saves', format: 'number', category: 'social', description: 'Post saves / bookmarks' },
  { id: 'follows', label: 'New Followers / Likes', format: 'number', category: 'social', description: 'New page likes or account followers' },
  { id: 'cost_per_follower', label: 'Cost per Follower', format: 'currency', invertDelta: true, category: 'social', description: 'Spend / New Followers' },
  { id: 'company_page_clicks', label: 'Company Page Clicks', format: 'number', category: 'social', description: 'Clicks to brand / company profile page' },
  { id: 'other_engagements', label: 'Other Engagements', format: 'number', category: 'social', description: 'Carousel & secondary social interactions' },

  // Video (11)
  { id: 'video_views', label: 'Video Views', format: 'number', category: 'video', description: 'Video plays (2s / 3s views)' },
  { id: 'video_thruplays', label: 'Video ThruPlays', format: 'number', category: 'video', description: '15-second or completed video plays' },
  { id: 'video_p25', label: 'Video 25% Watched', format: 'number', category: 'video', description: 'Plays reaching 25% duration' },
  { id: 'video_p50', label: 'Video 50% Watched', format: 'number', category: 'video', description: 'Plays reaching 50% duration' },
  { id: 'video_p75', label: 'Video 75% Watched', format: 'number', category: 'video', description: 'Plays reaching 75% duration' },
  { id: 'video_p100', label: 'Video 100% Completed', format: 'number', category: 'video', description: 'Plays watched to 100% completion' },
  { id: 'thumbstop_rate', label: 'Video Hook Rate', format: 'percent', category: 'video', description: 'Video Views / Impressions' },
  { id: 'thruplay_rate', label: 'ThruPlay Rate', format: 'percent', category: 'video', description: 'Video ThruPlays / Impressions' },
  { id: 'video_completion_rate', label: 'Video Completion Rate', format: 'percent', category: 'video', description: 'Video 100% Completed / Video Views' },
  { id: 'cost_per_video_view', label: 'Cost per Video View', format: 'currency', invertDelta: true, category: 'video', description: 'Spend / Video Views' },
  { id: 'cost_per_thruplay', label: 'Cost per ThruPlay', format: 'currency', invertDelta: true, category: 'video', description: 'Spend / Video ThruPlays' },

  // Web, Email & Search (11)
  { id: 'sessions', label: 'Sessions (GA4)', format: 'number', category: 'web_email', description: 'Website sessions' },
  { id: 'users', label: 'Active Users (GA4)', format: 'number', category: 'web_email', description: 'Unique website users / visitors' },
  { id: 'pageviews', label: 'Pageviews', format: 'number', category: 'web_email', description: 'Total web page or screen views' },
  { id: 'pages_per_session', label: 'Pages / Session', format: 'decimal', category: 'web_email', description: 'Pageviews / Sessions' },
  { id: 'sessions_per_user', label: 'Sessions / User', format: 'decimal', category: 'web_email', description: 'Sessions / Users' },
  { id: 'revenue_per_session', label: 'Revenue / Session', format: 'currency', category: 'web_email', description: 'Revenue / Sessions' },
  { id: 'sends', label: 'Emails / Messages Sent', format: 'number', category: 'web_email', description: 'Email, SMS, or sponsored messages sent' },
  { id: 'opens', label: 'Unique Opens', format: 'number', category: 'web_email', description: 'Unique email or message opens' },
  { id: 'open_rate', label: 'Open Rate', format: 'percent', category: 'web_email', description: 'Unique Opens / Sent' },
  { id: 'click_to_open_rate', label: 'Click-to-Open Rate', format: 'percent', category: 'web_email', description: 'Clicks / Unique Opens' },
  { id: 'avg_position', label: 'Avg. Search Position', format: 'decimal', invertDelta: true, category: 'web_email', description: 'Average organic search ranking position (Search Console)' },
  { id: 'dci_score', label: 'DCI Score (Siteimprove)', format: 'decimal', category: 'web_email', description: 'Overall Siteimprove Digital Certainty Index (0-100)' },
  { id: 'a11y_score', label: 'Accessibility Score', format: 'decimal', category: 'web_email', description: 'Siteimprove Accessibility score (0-100)' },
  { id: 'qa_score', label: 'QA Score', format: 'decimal', category: 'web_email', description: 'Siteimprove Quality Assurance score (0-100)' },
  { id: 'seo_score', label: 'SEO Health Score', format: 'decimal', category: 'web_email', description: 'Siteimprove SEO score (0-100)' },
  { id: 'issue_count', label: 'Confirmed Issues', format: 'number', invertDelta: true, category: 'web_email', description: 'Siteimprove confirmed Accessibility issue count' },
];

export const DASHBOARD_METRIC_MAP: Record<string, MetricFormatSpec> = Object.fromEntries(
  DASHBOARD_METRICS.map((m) => [m.id, m])
);

export const DASHBOARD_DIMENSIONS: Array<{ id: string; label: string; dataset: DashboardDataset }> = [
  { id: 'date', label: 'Date (Daily)', dataset: 'metrics' },
  { id: 'source', label: 'Platform / Source', dataset: 'metrics' },
  { id: 'account_name', label: 'Account Name', dataset: 'metrics' },
  { id: 'campaign', label: 'Campaign', dataset: 'metrics' },
  { id: 'campaign_group', label: 'Campaign Group', dataset: 'metrics' },
  { id: 'objective', label: 'Campaign Objective', dataset: 'metrics' },
  { id: 'buying_type', label: 'Buying Type', dataset: 'metrics' },
  { id: 'adgroup_name', label: 'Ad Set / Ad Group', dataset: 'metrics' },
  { id: 'ad_name', label: 'Ad Creative', dataset: 'metrics' },
  { id: 'channel', label: 'Channel', dataset: 'metrics' },
  { id: 'client_name', label: 'Client Tag', dataset: 'metrics' },
  { id: 'dimension_1', label: 'Breakdown Dimension 1 (Geo / Device / Query)', dataset: 'breakdowns' },
  { id: 'dimension_2', label: 'Breakdown Dimension 2 (Region / Position / Gender)', dataset: 'breakdowns' },
];

export interface DashboardTemplateSpec {
  id: string;
  name: string;
  description: string;
  layoutMode: DashboardLayoutMode;
  defaultThemeId: string;
  pages: DashboardPage[];
}

export const DASHBOARD_TEMPLATES: DashboardTemplateSpec[] = [
  {
    id: 'executive_overview',
    name: 'Executive Marketing Report',
    description: '2-page UNO agency deck: KPI scorecards, revenue vs spend trend, platform share, and top campaigns.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'uno_cream',
    pages: [
      {
        id: 'page_exec',
        title: 'Executive Summary',
        subtitle: 'Cross-channel spend, revenue, traffic, and efficiency',
        widgets: [
          {
            id: 'w_kpi_spend',
            type: 'kpi',
            title: 'Total Ad Spend',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['spend'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_kpi_rev',
            type: 'kpi',
            title: 'Attributed Revenue',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['revenue'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_kpi_roas',
            type: 'kpi',
            title: 'Blended ROAS',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['roas'], showDelta: true },
          },
          {
            id: 'w_kpi_conv',
            type: 'kpi',
            title: 'Conversions & Leads',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['conversions'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_trend',
            type: 'line',
            title: 'Daily Revenue vs. Ad Spend',
            subtitle: 'Dual-axis daily pacing',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['revenue', 'spend'] },
          },
          {
            id: 'w_donut_source',
            type: 'donut',
            title: 'Spend by Platform',
            subtitle: 'Budget allocation share',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'source', metrics: ['spend'], limit: 6 },
          },
        ],
      },
      {
        id: 'page_campaigns',
        title: 'Campaigns & Traffic',
        subtitle: 'Top performing campaigns and website analytics',
        widgets: [
          {
            id: 'w_notes',
            type: 'text',
            title: 'Agency Executive Notes',
            colSpan: 12,
            height: 'sm',
            config: {
              metrics: [],
              textHeading: 'Key Performance Highlights',
              textBody:
                '• Review top converting campaigns below and reallocate budget toward highest-ROAS channels.\n• Use the date picker above to inspect week-over-week or month-over-month pacing.',
              textAccent: true,
            },
          },
          {
            id: 'w_bar_campaigns',
            type: 'bar',
            title: 'Top Campaigns by Clicks',
            colSpan: 6,
            height: 'md',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['clicks'],
              barOrientation: 'horizontal',
              limit: 8,
            },
          },
          {
            id: 'w_line_sessions',
            type: 'line',
            title: 'Daily Website Sessions & Clicks',
            colSpan: 6,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['sessions', 'clicks'] },
          },
          {
            id: 'w_table_campaigns',
            type: 'table',
            title: 'Campaign Performance Breakdown',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['spend', 'impressions', 'clicks', 'ctr', 'conversions', 'revenue', 'roas'],
              sortBy: 'spend',
              sortDir: 'desc',
              limit: 15,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'paid_media',
    name: 'Paid Media Deep Dive',
    description: 'Meta Ads, Google Ads, Microsoft Ads & LinkedIn spend, CPC, CPA, and campaign tables.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'clean_slate',
    pages: [
      {
        id: 'page_paid',
        title: 'Paid Acquisition',
        subtitle: 'Cross-channel paid media efficiency',
        widgets: [
          {
            id: 'w_p_spend',
            type: 'kpi',
            title: 'Media Spend',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['spend'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_p_impr',
            type: 'kpi',
            title: 'Impressions',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['impressions'], showDelta: true },
          },
          {
            id: 'w_p_clicks',
            type: 'kpi',
            title: 'Clicks',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['clicks'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_p_cpc',
            type: 'kpi',
            title: 'Average CPC',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['cpc'], showDelta: true },
          },
          {
            id: 'w_p_trend',
            type: 'line',
            title: 'Daily Spend & Clicks',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['spend', 'clicks'] },
          },
          {
            id: 'w_p_accounts',
            type: 'bar',
            title: 'Spend by Account',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'account_name', metrics: ['spend'], barOrientation: 'horizontal', limit: 8 },
          },
          {
            id: 'w_p_table',
            type: 'table',
            title: 'Top Paid Campaigns',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['spend', 'impressions', 'clicks', 'ctr', 'cpc', 'conversions', 'cpa', 'revenue'],
              sortBy: 'spend',
              sortDir: 'desc',
              limit: 20,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'analytics_seo',
    name: 'GA4 & Organic Search Report',
    description: 'Portrait-ready executive report for GA4 sessions, users, pageviews, and Search Console queries.',
    layoutMode: 'portrait_letter',
    defaultThemeId: 'ocean_modern',
    pages: [
      {
        id: 'page_web',
        title: 'Website & Organic Traffic',
        subtitle: 'GA4 audience trends & organic acquisition',
        widgets: [
          {
            id: 'w_a_sessions',
            type: 'kpi',
            title: 'Sessions',
            colSpan: 4,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['ga4'], metrics: ['sessions'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_a_users',
            type: 'kpi',
            title: 'Active Users',
            colSpan: 4,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['ga4'], metrics: ['users'], showDelta: true },
          },
          {
            id: 'w_a_pv',
            type: 'kpi',
            title: 'Pageviews',
            colSpan: 4,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['ga4'], metrics: ['pageviews'], showDelta: true },
          },
          {
            id: 'w_a_trend',
            type: 'line',
            title: 'Daily Sessions & Pageviews',
            colSpan: 12,
            height: 'md',
            config: { dataset: 'metrics', sources: ['ga4'], dimension: 'date', metrics: ['sessions', 'pageviews'] },
          },
          {
            id: 'w_a_channels',
            type: 'bar',
            title: 'Sessions by Channel',
            colSpan: 6,
            height: 'md',
            config: { dataset: 'metrics', sources: ['ga4'], dimension: 'channel', metrics: ['sessions'], barOrientation: 'horizontal', limit: 8 },
          },
          {
            id: 'w_a_queries',
            type: 'table',
            title: 'Top Search Terms (Breakdowns)',
            colSpan: 6,
            height: 'md',
            config: {
              dataset: 'breakdowns',
              breakdownType: 'search_term',
              dimension: 'dimension_1',
              metrics: ['clicks', 'impressions', 'ctr', 'avg_position'],
              sortBy: 'clicks',
              sortDir: 'desc',
              limit: 10,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'meta_creative_funnel',
    name: 'Meta Ads & Creative Funnel',
    description: 'Ad spend, reach, frequency, link clicks, video ThruPlays, placement mix, and ad-level performance.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'luxury_sand',
    pages: [
      {
        id: 'page_meta_overview',
        title: 'Meta Funnel & Delivery',
        subtitle: 'Paid social reach, link clicks, efficiency, and placement breakdown',
        widgets: [
          {
            id: 'w_mf_spend',
            type: 'kpi',
            title: 'Ad Spend',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['meta_ads'], metrics: ['spend'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_mf_reach',
            type: 'kpi',
            title: 'Reach',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['meta_ads'], metrics: ['reach'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_mf_lclicks',
            type: 'kpi',
            title: 'Link Clicks',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['meta_ads'], metrics: ['link_clicks'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_mf_ctr',
            type: 'kpi',
            title: 'CTR',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', sources: ['meta_ads'], metrics: ['ctr'], showDelta: true },
          },
          {
            id: 'w_mf_trend',
            type: 'line',
            title: 'Daily Spend & Clicks',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', sources: ['meta_ads'], dimension: 'date', metrics: ['spend', 'clicks'] },
          },
          {
            id: 'w_mf_placement',
            type: 'donut',
            title: 'Spend by Placement',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'breakdowns', sources: ['meta_ads'], breakdownType: 'placement', dimension: 'dimension_1', metrics: ['spend'], limit: 6 },
          },
          {
            id: 'w_mf_ads',
            type: 'table',
            title: 'Top Performing Ads & Creatives',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              sources: ['meta_ads'],
              dimension: 'ad_name',
              metrics: ['spend', 'impressions', 'reach', 'clicks', 'ctr', 'cpc', 'video_thruplays', 'conversions', 'leads'],
              sortBy: 'spend',
              sortDir: 'desc',
              limit: 15,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'lead_gen_calls',
    name: 'Lead Gen, Calls & Pipeline',
    description: 'Ideal for clinics, med spas, B2B, and service clients tracking paid leads, CPL, calls, and conversions.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'clean_slate',
    pages: [
      {
        id: 'page_lead_gen',
        title: 'Lead Acquisition & Cost Efficiency',
        subtitle: 'Paid media spend, inbound leads, phone calls, and cost per lead',
        widgets: [
          {
            id: 'w_lg_spend',
            type: 'kpi',
            title: 'Total Ad Spend',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['spend'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_lg_leads',
            type: 'kpi',
            title: 'Total Leads',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['leads'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_lg_cpl',
            type: 'kpi',
            title: 'Cost per Lead (CPL)',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['cpl'], showDelta: true },
          },
          {
            id: 'w_lg_conv',
            type: 'kpi',
            title: 'Conversions',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['conversions'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_lg_trend',
            type: 'line',
            title: 'Daily Leads & Conversions',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['leads', 'conversions'] },
          },
          {
            id: 'w_lg_source',
            type: 'donut',
            title: 'Leads by Platform',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'source', metrics: ['leads'], limit: 6 },
          },
          {
            id: 'w_lg_table',
            type: 'table',
            title: 'Campaign Lead Generation Breakdown',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['spend', 'clicks', 'ctr', 'leads', 'cpl', 'conversions', 'cpa'],
              sortBy: 'spend',
              sortDir: 'desc',
              limit: 20,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'social_organic_growth',
    name: 'Social Media & Organic Growth',
    description: 'Track Instagram, Facebook, LinkedIn Organic, and YouTube impressions, reach, engagements, and follower growth.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'uno_cream',
    pages: [
      {
        id: 'page_social_organic',
        title: 'Organic Social & Community',
        subtitle: 'Cross-network reach, audience growth, and engagement velocity',
        widgets: [
          {
            id: 'w_so_impr',
            type: 'kpi',
            title: 'Total Impressions',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['impressions'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_so_reach',
            type: 'kpi',
            title: 'Audience Reach',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['reach'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_so_eng',
            type: 'kpi',
            title: 'Engagements',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['engagements'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_so_follows',
            type: 'kpi',
            title: 'New Followers',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['follows'], showDelta: true },
          },
          {
            id: 'w_so_trend',
            type: 'line',
            title: 'Daily Impressions & Engagements',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['impressions', 'engagements'] },
          },
          {
            id: 'w_so_platform',
            type: 'donut',
            title: 'Engagements by Platform',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'source', metrics: ['engagements'], limit: 6 },
          },
          {
            id: 'w_so_table',
            type: 'table',
            title: 'Organic Channel & Profile Breakdown',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['impressions', 'reach', 'engagements', 'engagement_rate', 'reactions', 'comments', 'shares', 'follows'],
              sortBy: 'impressions',
              sortDir: 'desc',
              limit: 15,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'ecommerce_lifecycle',
    name: 'Ecommerce & Email Lifecycle',
    description: 'Shopify, WooCommerce, Stripe, Klaviyo, and Mailchimp revenue, ROAS, AOV, and email performance.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'executive_dark',
    pages: [
      {
        id: 'page_ecom',
        title: 'Revenue, ROAS & Retention',
        subtitle: 'Paid acquisition return alongside email lifecycle revenue',
        widgets: [
          {
            id: 'w_ec_rev',
            type: 'kpi',
            title: 'Total Revenue',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['revenue'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_ec_roas',
            type: 'kpi',
            title: 'Blended ROAS',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['roas'], showDelta: true },
          },
          {
            id: 'w_ec_orders',
            type: 'kpi',
            title: 'Orders / Conversions',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['conversions'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_ec_aov',
            type: 'kpi',
            title: 'Average Order Value',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['aov'], showDelta: true },
          },
          {
            id: 'w_ec_trend',
            type: 'line',
            title: 'Daily Revenue vs. Spend',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['revenue', 'spend'] },
          },
          {
            id: 'w_ec_source',
            type: 'donut',
            title: 'Revenue by Platform',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'source', metrics: ['revenue'], limit: 6 },
          },
          {
            id: 'w_ec_table',
            type: 'table',
            title: 'Top Campaigns, Flows & Channels',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['spend', 'sends', 'opens', 'clicks', 'conversions', 'revenue', 'roas', 'aov'],
              sortBy: 'revenue',
              sortDir: 'desc',
              limit: 20,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'local_seo_gbp',
    name: 'Local SEO & Search Visibility',
    description: 'Google Search Console and Google Business Profile impressions, website clicks, calls, directions, and top queries.',
    layoutMode: 'portrait_letter',
    defaultThemeId: 'ocean_modern',
    pages: [
      {
        id: 'page_local_seo',
        title: 'Local Search & Maps Performance',
        subtitle: 'Organic search visibility, calls, direction requests, and keyword rankings',
        widgets: [
          {
            id: 'w_ls_impr',
            type: 'kpi',
            title: 'Search & Maps Impressions',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['impressions'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_ls_clicks',
            type: 'kpi',
            title: 'Website Clicks',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['clicks'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_ls_calls',
            type: 'kpi',
            title: 'Call Clicks & Leads',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['leads'], showDelta: true },
          },
          {
            id: 'w_ls_ctr',
            type: 'kpi',
            title: 'Search CTR',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['ctr'], showDelta: true },
          },
          {
            id: 'w_ls_trend',
            type: 'line',
            title: 'Daily Impressions & Clicks',
            colSpan: 12,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['impressions', 'clicks'] },
          },
          {
            id: 'w_ls_terms',
            type: 'table',
            title: 'Top Search Queries',
            colSpan: 8,
            height: 'md',
            config: {
              dataset: 'breakdowns',
              breakdownType: 'search_term',
              dimension: 'dimension_1',
              metrics: ['clicks', 'impressions', 'ctr', 'avg_position'],
              sortBy: 'clicks',
              sortDir: 'desc',
              limit: 12,
            },
          },
          {
            id: 'w_ls_device',
            type: 'donut',
            title: 'Clicks by Device',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'breakdowns', breakdownType: 'device', dimension: 'dimension_1', metrics: ['clicks'], limit: 4 },
          },
        ],
      },
    ],
  },
  {
    id: 'youtube_video_report',
    name: 'YouTube & Video Performance',
    description: 'Video views, completions, ThruPlays, likes, comments, shares, and subscriber growth across YouTube and paid video.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'midnight_plum',
    pages: [
      {
        id: 'page_video',
        title: 'Video Reach & Engagement',
        subtitle: 'Daily video views, watch engagement, and subscriber momentum',
        widgets: [
          {
            id: 'w_yt_views',
            type: 'kpi',
            title: 'Video Views',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['video_views'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_yt_thru',
            type: 'kpi',
            title: 'ThruPlays / Completions',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['video_thruplays'], showDelta: true },
          },
          {
            id: 'w_yt_eng',
            type: 'kpi',
            title: 'Video Engagements',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['engagements'], showDelta: true, showSparkline: true },
          },
          {
            id: 'w_yt_subs',
            type: 'kpi',
            title: 'New Subscribers / Follows',
            colSpan: 3,
            height: 'sm',
            config: { dataset: 'metrics', metrics: ['follows'], showDelta: true },
          },
          {
            id: 'w_yt_trend',
            type: 'line',
            title: 'Daily Video Views & Engagements',
            colSpan: 8,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'date', metrics: ['video_views', 'engagements'] },
          },
          {
            id: 'w_yt_channel',
            type: 'bar',
            title: 'Views by Channel / Account',
            colSpan: 4,
            height: 'md',
            config: { dataset: 'metrics', dimension: 'account_name', metrics: ['video_views'], barOrientation: 'horizontal', limit: 8 },
          },
          {
            id: 'w_yt_table',
            type: 'table',
            title: 'Video & Campaign Breakdown',
            colSpan: 12,
            height: 'lg',
            config: {
              dataset: 'metrics',
              dimension: 'campaign',
              metrics: ['video_views', 'video_thruplays', 'reactions', 'comments', 'shares', 'follows', 'engagements'],
              sortBy: 'video_views',
              sortDir: 'desc',
              limit: 15,
            },
          },
        ],
      },
    ],
  },
  {
    id: 'blank',
    name: 'Blank Canvas',
    description: 'Start fresh and add your own custom KPIs, charts, tables, and notes.',
    layoutMode: 'landscape_16_9',
    defaultThemeId: 'uno_cream',
    pages: [
      {
        id: 'page_1',
        title: 'Page 1',
        subtitle: 'Custom performance overview',
        widgets: [],
      },
    ],
  },
];
