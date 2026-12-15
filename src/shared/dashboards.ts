import type { BreakdownType, ConnectorId, DatePreset } from './types.js';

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
  logoUrl?: string; // data URI or HTTPS URL
  brandName?: string;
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
      brandName: 'UNO Marketing Creative',
      footerText: 'Prepared by UNO Marketing Creative · Live data via UNO Data',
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
      brandName: 'UNO Marketing Creative',
      footerText: 'Confidential Executive Performance Report · Powered by UNO Data',
      showHeader: true,
      showFooter: true,
    },
  },
  {
    id: 'clean_slate',
    name: 'Minimal Studio White',
    description: 'Crisp Looker-style white cards with royal blue accents.',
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
      brandName: 'UNO Marketing Creative',
      footerText: 'Live Marketing Performance Report · UNO Data',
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
      brandName: 'UNO Marketing Creative',
      footerText: 'Client Performance Briefing · UNO Marketing Creative',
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
      brandName: 'UNO Marketing Creative',
      footerText: 'Live Performance Dashboard · UNO Data',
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
      brandName: 'UNO Marketing Creative',
      footerText: 'UNO Marketing Creative · Confidential Client Report',
      showHeader: true,
      showFooter: true,
    },
  },
];

export const DEFAULT_DASHBOARD_THEME: DashboardTheme = DASHBOARD_THEME_PRESETS[0].theme;

export interface MetricFormatSpec {
  id: string;
  label: string;
  format: 'currency' | 'number' | 'percent' | 'ratio' | 'decimal';
  invertDelta?: boolean; // true when lower is better (CPC, CPA, CPL, avg_position)
  category: 'paid' | 'organic' | 'commerce' | 'derived';
}

export const DASHBOARD_METRICS: MetricFormatSpec[] = [
  { id: 'spend', label: 'Ad Spend', format: 'currency', category: 'paid' },
  { id: 'revenue', label: 'Revenue', format: 'currency', category: 'commerce' },
  { id: 'roas', label: 'ROAS', format: 'ratio', category: 'derived' },
  { id: 'conversions', label: 'Conversions', format: 'number', category: 'commerce' },
  { id: 'leads', label: 'Leads', format: 'number', category: 'commerce' },
  { id: 'impressions', label: 'Impressions', format: 'number', category: 'paid' },
  { id: 'reach', label: 'Reach', format: 'number', category: 'paid' },
  { id: 'clicks', label: 'Clicks', format: 'number', category: 'paid' },
  { id: 'link_clicks', label: 'Link Clicks', format: 'number', category: 'paid' },
  { id: 'ctr', label: 'CTR', format: 'percent', category: 'derived' },
  { id: 'cpc', label: 'CPC', format: 'currency', invertDelta: true, category: 'derived' },
  { id: 'cpm', label: 'CPM', format: 'currency', invertDelta: true, category: 'derived' },
  { id: 'cpa', label: 'CPA', format: 'currency', invertDelta: true, category: 'derived' },
  { id: 'cpl', label: 'CPL', format: 'currency', invertDelta: true, category: 'derived' },
  { id: 'sessions', label: 'Sessions (GA4)', format: 'number', category: 'organic' },
  { id: 'users', label: 'Users (GA4)', format: 'number', category: 'organic' },
  { id: 'pageviews', label: 'Pageviews', format: 'number', category: 'organic' },
  { id: 'engagements', label: 'Engagements', format: 'number', category: 'organic' },
  { id: 'reactions', label: 'Reactions', format: 'number', category: 'organic' },
  { id: 'follows', label: 'New Followers', format: 'number', category: 'organic' },
  { id: 'video_views', label: 'Video Views', format: 'number', category: 'paid' },
  { id: 'video_thruplays', label: 'ThruPlays', format: 'number', category: 'paid' },
  { id: 'sends', label: 'Emails / SMS Sent', format: 'number', category: 'commerce' },
  { id: 'opens', label: 'Unique Opens', format: 'number', category: 'commerce' },
  { id: 'avg_position', label: 'Avg. Position (GSC)', format: 'decimal', invertDelta: true, category: 'organic' },
];

export const DASHBOARD_METRIC_MAP: Record<string, MetricFormatSpec> = Object.fromEntries(
  DASHBOARD_METRICS.map((m) => [m.id, m])
);

export const DASHBOARD_DIMENSIONS: Array<{ id: string; label: string; dataset: DashboardDataset }> = [
  { id: 'date', label: 'Date (Daily)', dataset: 'metrics' },
  { id: 'source', label: 'Platform / Source', dataset: 'metrics' },
  { id: 'account_name', label: 'Account Name', dataset: 'metrics' },
  { id: 'campaign', label: 'Campaign', dataset: 'metrics' },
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
    description: '2-page Looker-style agency deck: KPI scorecards, revenue vs spend trend, platform share, and top campaigns.',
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
