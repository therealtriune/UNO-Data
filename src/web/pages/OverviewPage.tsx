import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calendar, ChevronDown, Database, Filter, PlayCircle, RefreshCw, RotateCcw, X } from 'lucide-react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { OverviewData, OverviewKpiMetricId, OverviewKpis } from '../../shared/types';
import { formatCurrency, formatDecimal, formatNumber, formatRelativeTime } from '../api';
import { MultiSelectDropdown } from '../components/MultiSelectDropdown';
import { PerformanceChart, type ChartMode } from '../components/PerformanceChart';
import { PlatformIcon } from '../components/PlatformIcon';

interface Props {
  overview: OverviewData | null;
  datePreset: string;
  customDateFrom: string;
  customDateTo: string;
  selectedClient: string;
  selectedSources: string[];
  selectedAccounts: string[];
  savedKpiCards?: OverviewKpiMetricId[];
  onSaveKpiCards?: (cards: OverviewKpiMetricId[] | null) => Promise<void>;
  onDatePresetChange: (preset: string) => void;
  onCustomDateChange: (from: string, to: string) => void;
  onClientChange: (client: string) => void;
  onSourcesChange: (sources: string[]) => void;
  onAccountsChange: (accounts: string[]) => void;
  onResetFilters: () => void;
  onLoadDemoSuite: () => Promise<void>;
  onSyncAll: () => Promise<void>;
  onNavigate: (tab: string) => void;
  busy: boolean;
}

interface DeltaInfo {
  label: string;
  tone: 'up' | 'down' | 'flat';
}

function calcDelta(current: number, previous: number | undefined, invertGood = false): DeltaInfo | null {
  if (previous === undefined || previous === null) return null;
  if (previous === 0 && current === 0) return { label: '0%', tone: 'flat' };
  if (previous === 0) return { label: 'New', tone: invertGood ? 'down' : 'up' };
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (!Number.isFinite(pct)) return null;
  if (Math.abs(pct) < 0.05) return { label: '0%', tone: 'flat' };
  const isPositive = pct > 0;
  const tone = isPositive ? (invertGood ? 'down' : 'up') : invertGood ? 'up' : 'down';
  const arrow = isPositive ? '▲' : '▼';
  return {
    label: `${arrow} ${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`,
    tone,
  };
}

interface KpiMetricContext {
  kpis?: OverviewKpis;
  prev?: OverviewKpis;
  hasActiveFilter: boolean;
  displayedRowCount: number;
  connectionCount: number;
}

interface KpiMetricOption {
  id: OverviewKpiMetricId;
  label: string;
  group: 'Paid Media & Revenue' | 'Efficiency & Ratios' | 'Traffic & Web' | 'Social & Organic' | 'Workspace';
  compute: (ctx: KpiMetricContext) => { label: string; value: string; meta: string; delta: DeltaInfo | null };
}

const safeDiv = (a: number, b: number) => (b > 0 ? a / b : 0);

const KPI_METRIC_OPTIONS: KpiMetricOption[] = [
  {
    id: 'spend',
    label: 'Ad Spend',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev }) => ({
      label: 'Ad Spend',
      value: formatCurrency(kpis?.spend || 0),
      meta: `CPC ${formatCurrency(kpis?.cpc || 0)}`,
      delta: calcDelta(kpis?.spend || 0, prev?.spend),
    }),
  },
  {
    id: 'revenue',
    label: 'Revenue',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev }) => ({
      label: 'Revenue',
      value: formatCurrency(kpis?.revenue || 0),
      meta: `${formatNumber(kpis?.conversions || 0)} conversions`,
      delta: calcDelta(kpis?.revenue || 0, prev?.revenue),
    }),
  },
  {
    id: 'conversions',
    label: 'Conversions',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev }) => ({
      label: 'Conversions',
      value: formatNumber(kpis?.conversions || 0),
      meta: `CPA ${formatCurrency(kpis?.cpa || 0)}`,
      delta: calcDelta(kpis?.conversions || 0, prev?.conversions),
    }),
  },
  {
    id: 'leads',
    label: 'Leads',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev, connectionCount }) => ({
      label: 'Leads',
      value: formatNumber(kpis?.leads || 0),
      meta: `${connectionCount} active sources`,
      delta: calcDelta(kpis?.leads || 0, prev?.leads),
    }),
  },
  {
    id: 'impressions',
    label: 'Impressions',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev }) => ({
      label: 'Impressions',
      value: formatNumber(kpis?.impressions || 0),
      meta: `${formatNumber(kpis?.reach || 0)} unique reach`,
      delta: calcDelta(kpis?.impressions || 0, prev?.impressions),
    }),
  },
  {
    id: 'reach',
    label: 'Reach',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev }) => ({
      label: 'Reach',
      value: formatNumber(kpis?.reach || 0),
      meta: `${formatNumber(kpis?.impressions || 0)} impressions`,
      delta: calcDelta(kpis?.reach || 0, prev?.reach),
    }),
  },
  {
    id: 'clicks',
    label: 'Clicks',
    group: 'Paid Media & Revenue',
    compute: ({ kpis, prev }) => ({
      label: 'Clicks',
      value: formatNumber(kpis?.clicks || 0),
      meta: `CTR ${formatDecimal(kpis?.ctr || 0, 2)}%`,
      delta: calcDelta(kpis?.clicks || 0, prev?.clicks),
    }),
  },
  {
    id: 'roas',
    label: 'ROAS',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev, hasActiveFilter }) => ({
      label: hasActiveFilter ? 'ROAS' : 'Blended ROAS',
      value: `${formatDecimal(kpis?.roas || 0, 2)}x`,
      meta: `CPA ${formatCurrency(kpis?.cpa || 0)}`,
      delta: calcDelta(kpis?.roas || 0, prev?.roas),
    }),
  },
  {
    id: 'ctr',
    label: 'CTR',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev }) => ({
      label: 'CTR',
      value: `${formatDecimal(kpis?.ctr || 0, 2)}%`,
      meta: 'Clicks / Impressions',
      delta: calcDelta(kpis?.ctr || 0, prev?.ctr),
    }),
  },
  {
    id: 'cpc',
    label: 'CPC',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev }) => ({
      label: 'CPC',
      value: formatCurrency(kpis?.cpc || 0),
      meta: 'Cost per click',
      delta: calcDelta(kpis?.cpc || 0, prev?.cpc, true),
    }),
  },
  {
    id: 'cpa',
    label: 'CPA',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev }) => ({
      label: 'CPA',
      value: formatCurrency(kpis?.cpa || 0),
      meta: 'Cost per conversion',
      delta: calcDelta(kpis?.cpa || 0, prev?.cpa, true),
    }),
  },
  {
    id: 'cpm',
    label: 'CPM',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev }) => {
      const curr = safeDiv((kpis?.spend || 0) * 1000, kpis?.impressions || 0);
      const old = prev ? safeDiv(prev.spend * 1000, prev.impressions) : undefined;
      return {
        label: 'CPM',
        value: formatCurrency(curr),
        meta: 'Cost per 1,000 impressions',
        delta: calcDelta(curr, old, true),
      };
    },
  },
  {
    id: 'cpl',
    label: 'CPL',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev }) => {
      const curr = safeDiv(kpis?.spend || 0, kpis?.leads || 0);
      const old = prev ? safeDiv(prev.spend, prev.leads) : undefined;
      return {
        label: 'CPL',
        value: formatCurrency(curr),
        meta: 'Cost per lead',
        delta: calcDelta(curr, old, true),
      };
    },
  },
  {
    id: 'cvr',
    label: 'Conversion Rate',
    group: 'Efficiency & Ratios',
    compute: ({ kpis, prev }) => {
      const curr = safeDiv((kpis?.conversions || 0) * 100, kpis?.clicks || 0);
      const old = prev ? safeDiv(prev.conversions * 100, prev.clicks) : undefined;
      return {
        label: 'Conv. Rate',
        value: `${formatDecimal(curr, 2)}%`,
        meta: 'Conversions / Clicks',
        delta: calcDelta(curr, old),
      };
    },
  },
  {
    id: 'sessions',
    label: 'Sessions',
    group: 'Traffic & Web',
    compute: ({ kpis, prev }) => ({
      label: 'Sessions',
      value: formatNumber(kpis?.sessions || 0),
      meta: `${formatNumber(kpis?.users || 0)} users`,
      delta: calcDelta(kpis?.sessions || 0, prev?.sessions),
    }),
  },
  {
    id: 'users',
    label: 'Users',
    group: 'Traffic & Web',
    compute: ({ kpis, prev }) => ({
      label: 'Users',
      value: formatNumber(kpis?.users || 0),
      meta: 'Active users',
      delta: calcDelta(kpis?.users || 0, prev?.users),
    }),
  },
  {
    id: 'pageviews',
    label: 'Pageviews',
    group: 'Traffic & Web',
    compute: ({ kpis, prev }) => ({
      label: 'Pageviews',
      value: formatNumber(kpis?.pageviews || 0),
      meta: `${formatDecimal(safeDiv(kpis?.pageviews || 0, kpis?.sessions || 0), 2)} pages/session`,
      delta: calcDelta(kpis?.pageviews || 0, prev?.pageviews),
    }),
  },
  {
    id: 'pages_per_session',
    label: 'Pages / Session',
    group: 'Traffic & Web',
    compute: ({ kpis, prev }) => {
      const curr = safeDiv(kpis?.pageviews || 0, kpis?.sessions || 0);
      const old = prev ? safeDiv(prev.pageviews, prev.sessions) : undefined;
      return {
        label: 'Pages / Session',
        value: formatDecimal(curr, 2),
        meta: `${formatNumber(kpis?.pageviews || 0)} pageviews`,
        delta: calcDelta(curr, old),
      };
    },
  },
  {
    id: 'engagements',
    label: 'Engagements',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Engagements',
      value: formatNumber(kpis?.engagements || 0),
      meta: `${formatDecimal(kpis?.engagementRate || 0, 2)}% eng. rate`,
      delta: calcDelta(kpis?.engagements || 0, prev?.engagements),
    }),
  },
  {
    id: 'engagement_rate',
    label: 'Engagement Rate',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Eng. Rate',
      value: `${formatDecimal(kpis?.engagementRate || 0, 2)}%`,
      meta: `${formatNumber(kpis?.engagements || 0)} engagements`,
      delta: calcDelta(kpis?.engagementRate || 0, prev?.engagementRate),
    }),
  },
  {
    id: 'reactions_shares',
    label: 'Reactions & Shares',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Reactions & Shares',
      value: formatNumber((kpis?.reactions || 0) + (kpis?.shares || 0)),
      meta: `${formatNumber(kpis?.comments || 0)} comments`,
      delta: calcDelta(
        (kpis?.reactions || 0) + (kpis?.shares || 0),
        prev ? prev.reactions + prev.shares : undefined
      ),
    }),
  },
  {
    id: 'reactions',
    label: 'Reactions',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Reactions',
      value: formatNumber(kpis?.reactions || 0),
      meta: 'Likes & reactions',
      delta: calcDelta(kpis?.reactions || 0, prev?.reactions),
    }),
  },
  {
    id: 'comments',
    label: 'Comments',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Comments',
      value: formatNumber(kpis?.comments || 0),
      meta: 'Post comments',
      delta: calcDelta(kpis?.comments || 0, prev?.comments),
    }),
  },
  {
    id: 'shares',
    label: 'Shares',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Shares',
      value: formatNumber(kpis?.shares || 0),
      meta: 'Reposts & shares',
      delta: calcDelta(kpis?.shares || 0, prev?.shares),
    }),
  },
  {
    id: 'follows',
    label: 'Follower Gains',
    group: 'Social & Organic',
    compute: ({ kpis, prev }) => ({
      label: 'Follower Gains',
      value: formatNumber(kpis?.follows || 0),
      meta: 'Organic + paid new followers',
      delta: calcDelta(kpis?.follows || 0, prev?.follows),
    }),
  },
  {
    id: 'stored_rows',
    label: 'Stored Rows',
    group: 'Workspace',
    compute: ({ displayedRowCount, connectionCount }) => ({
      label: 'Stored Rows',
      value: formatNumber(displayedRowCount),
      meta: `${connectionCount} active sources`,
      delta: null,
    }),
  },
];

const KPI_OPTION_MAP = new Map<OverviewKpiMetricId, KpiMetricOption>(
  KPI_METRIC_OPTIONS.map((o) => [o.id, o])
);

const KPI_GROUPS = Array.from(new Set(KPI_METRIC_OPTIONS.map((o) => o.group)));

const DEFAULT_GENERAL_CARDS: OverviewKpiMetricId[] = [
  'spend',
  'revenue',
  'roas',
  'clicks',
  'sessions',
  'leads',
];
const DEFAULT_ANALYTICS_CARDS: OverviewKpiMetricId[] = [
  'sessions',
  'pageviews',
  'users',
  'conversions',
  'revenue',
  'stored_rows',
];
const DEFAULT_ORGANIC_CARDS: OverviewKpiMetricId[] = [
  'impressions',
  'engagements',
  'clicks',
  'reactions_shares',
  'follows',
  'pageviews',
];
const DEFAULT_GSC_CARDS: OverviewKpiMetricId[] = [
  'clicks',
  'impressions',
  'ctr',
  'stored_rows',
  'sessions',
  'users',
];

export const OverviewPage: React.FC<Props> = ({
  overview,
  datePreset,
  customDateFrom,
  customDateTo,
  selectedClient,
  selectedSources,
  selectedAccounts,
  savedKpiCards,
  onSaveKpiCards,
  onDatePresetChange,
  onCustomDateChange,
  onClientChange,
  onSourcesChange,
  onAccountsChange,
  onResetFilters,
  onLoadDemoSuite,
  onSyncAll,
  onNavigate,
  busy,
}) => {
  const [chartMode, setChartMode] = useState<ChartMode>('finance');
  const [breakdownView, setBreakdownView] = useState<'source' | 'account'>('source');
  const kpis = overview?.kpis;
  const prev = overview?.previousKpis;
  const hasData = (overview?.counts.totalRows || 0) > 0;
  const hasActiveFilter = selectedClient !== 'all' || selectedSources.length > 0 || selectedAccounts.length > 0;

  const isOrganicScope = selectedSources.length === 1 && selectedSources[0] === 'linkedin_organic';
  const isAnalyticsScope = selectedSources.length === 1 && selectedSources[0] === 'ga4';
  const isSearchConsoleScope = selectedSources.length === 1 && selectedSources[0] === 'google_search_console';

  // Auto-select the most useful chart mode when switching to organic or analytics platforms
  useEffect(() => {
    if (selectedSources.length === 1 && selectedSources[0] === 'linkedin_organic') {
      setChartMode('engagement');
    } else if (
      selectedSources.length > 0 &&
      selectedSources.every((s) => s === 'ga4' || s === 'google_search_console')
    ) {
      setChartMode('traffic');
    }
  }, [selectedSources]);

  const availableClients = overview?.availableFilters?.clients || [];
  const availableSources = overview?.availableFilters?.sources || [];

  const platformDropdownOptions = useMemo(
    () =>
      availableSources.map((src) => ({
        value: src,
        label: CONNECTOR_DEFINITIONS[src]?.name || src,
        icon: <PlatformIcon connectorId={src} size={18} />,
      })),
    [availableSources]
  );

  const filteredAccountOptions = useMemo(() => {
    const all = overview?.availableFilters?.accounts || [];
    const sourceSet = new Set(selectedSources);
    const scoped = all.filter((a) => {
      if (sourceSet.size > 0 && !sourceSet.has(a.source)) return false;
      if (selectedClient !== 'all' && a.clientName !== selectedClient) return false;
      return true;
    });
    const showPlatformSub = selectedSources.length !== 1;
    const seen = new Map<string, { value: string; label: string; sublabel?: string; source: string }>();
    for (const item of scoped) {
      const value = item.accountName || item.accountId;
      const key = `${item.source}|${value}`;
      if (!seen.has(key)) {
        const plat = CONNECTOR_DEFINITIONS[item.source]?.shortName || item.source;
        const sublabelParts: string[] = [];
        if (showPlatformSub) sublabelParts.push(plat);
        if (selectedClient === 'all' && item.clientName) sublabelParts.push(item.clientName);
        seen.set(key, {
          value,
          label: value,
          sublabel: sublabelParts.length > 0 ? sublabelParts.join(' · ') : undefined,
          source: item.source,
        });
      }
    }
    return Array.from(seen.values());
  }, [overview?.availableFilters?.accounts, selectedSources, selectedClient]);

  const activeScopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (selectedClient !== 'all') parts.push(selectedClient);
    if (selectedSources.length === 1) {
      const src = selectedSources[0];
      const def = CONNECTOR_DEFINITIONS[src as keyof typeof CONNECTOR_DEFINITIONS];
      parts.push(def?.name || src);
    } else if (selectedSources.length > 1) {
      parts.push(`${selectedSources.length} platforms`);
    }
    if (selectedAccounts.length === 1) {
      parts.push(selectedAccounts[0]);
    } else if (selectedAccounts.length > 1) {
      parts.push(`${selectedAccounts.length} accounts`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [selectedClient, selectedSources, selectedAccounts]);

  const displayedRowCount = hasActiveFilter
    ? overview?.counts.filteredRows ?? 0
    : overview?.counts.totalRows ?? 0;

  const compareTitle = overview?.dateRange
    ? `vs prior ${overview.dateRange.days}d (${overview.dateRange.previousFrom} → ${overview.dateRange.previousTo})`
    : 'vs prior period';

  const defaultCardIds = useMemo<OverviewKpiMetricId[]>(() => {
    if (isSearchConsoleScope) return DEFAULT_GSC_CARDS;
    if (isOrganicScope) return DEFAULT_ORGANIC_CARDS;
    if (isAnalyticsScope) return DEFAULT_ANALYTICS_CARDS;
    return DEFAULT_GENERAL_CARDS;
  }, [isSearchConsoleScope, isOrganicScope, isAnalyticsScope]);

  const hasCustomCards = Boolean(savedKpiCards && savedKpiCards.length > 0);

  const activeCardIds = useMemo<OverviewKpiMetricId[]>(() => {
    if (savedKpiCards && savedKpiCards.length > 0) {
      const cleaned = savedKpiCards.filter((id) => KPI_OPTION_MAP.has(id)).slice(0, 6);
      while (cleaned.length < 6) {
        cleaned.push(defaultCardIds[cleaned.length] || 'spend');
      }
      return cleaned;
    }
    return defaultCardIds;
  }, [savedKpiCards, defaultCardIds]);

  const handleCardMetricChange = (slotIdx: number, nextMetricId: OverviewKpiMetricId) => {
    const next = [...activeCardIds];
    next[slotIdx] = nextMetricId;
    if (onSaveKpiCards) {
      void onSaveKpiCards(next);
    }
  };

  const kpiCards = useMemo(() => {
    const ctx: KpiMetricContext = {
      kpis,
      prev,
      hasActiveFilter,
      displayedRowCount,
      connectionCount: overview?.counts.connections || 0,
    };
    return activeCardIds.map((id, idx) => {
      const def = KPI_OPTION_MAP.get(id) || KPI_METRIC_OPTIONS[0];
      return {
        slotIdx: idx,
        metricId: def.id,
        ...def.compute(ctx),
      };
    });
  }, [activeCardIds, kpis, prev, hasActiveFilter, displayedRowCount, overview?.counts.connections]);

  const legendLabels = useMemo(() => {
    if (chartMode === 'finance') return { primary: 'Revenue', secondary: 'Ad Spend' };
    if (chartMode === 'engagement') return { primary: 'Impressions', secondary: 'Engagements' };
    return { primary: 'Sessions', secondary: 'Clicks' };
  }, [chartMode]);

  return (
    <>
      {!hasData && (
        <section className="onboarding-banner">
          <div>
            <div className="eyebrow">UNO DATA</div>
            <h2>
              All Your Data, <em>Safely In One Place.</em>
            </h2>
            <p>
              Connect live Meta Ads, Google Ads, Microsoft Ads, GA4, Google Search Console, TikTok, LinkedIn, Shopify,
              WooCommerce, Stripe, Klaviyo, HubSpot, and Salesforce accounts, or load our Sandbox Demo Stack to test
              UNO Data dashboards, Unified API, and Granular Breakdowns immediately.
            </p>
          </div>
          <div className="flex-row">
            <button
              type="button"
              id="btn-load-demo-suite"
              className="btn btn-primary"
              onClick={() => void onLoadDemoSuite()}
              disabled={busy}
            >
              <PlayCircle size={15} />
              {busy ? 'Loading Sandbox Stack…' : 'Load 6-Channel Sandbox Stack'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => onNavigate('sources')}>
              Connect Live Source <ArrowRight size={14} />
            </button>
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <div className="flex-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="flex-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            id="overview-date-preset"
            className="select select-inline"
            value={datePreset}
            onChange={(e) => onDatePresetChange(e.target.value)}
            aria-label="Date range"
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom">Custom range…</option>
          </select>

          {datePreset === 'custom' && (
            <div className="date-range-inputs" aria-label="Custom date range">
              <Calendar size={13} style={{ color: 'var(--ink-muted)' }} />
              <input
                type="date"
                value={customDateFrom}
                max={customDateTo || undefined}
                onChange={(e) => onCustomDateChange(e.target.value, customDateTo)}
                aria-label="Start date"
              />
              <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>→</span>
              <input
                type="date"
                value={customDateTo}
                min={customDateFrom || undefined}
                onChange={(e) => onCustomDateChange(customDateFrom, e.target.value)}
                aria-label="End date"
              />
            </div>
          )}

          {availableClients.length > 0 && (
            <select
              id="overview-client-picker"
              className="select select-inline"
              value={selectedClient}
              onChange={(e) => onClientChange(e.target.value)}
              aria-label="Filter by client"
              style={{ minWidth: 150 }}
            >
              <option value="all">All Clients ({availableClients.length})</option>
              {availableClients.map((cl) => (
                <option key={cl} value={cl}>
                  {cl}
                </option>
              ))}
            </select>
          )}

          <MultiSelectDropdown
            id="overview-platform-picker"
            ariaLabel="Filter by platforms"
            allLabel={`All Platforms (${availableSources.length})`}
            selectedUnitLabel="platforms"
            options={platformDropdownOptions}
            selectedValues={selectedSources}
            onChange={onSourcesChange}
            minWidth={170}
            maxWidth={250}
            searchPlaceholder="Search platforms..."
          />

          <MultiSelectDropdown
            id="overview-account-picker"
            ariaLabel="Filter by accounts"
            allLabel={`All Accounts (${filteredAccountOptions.length})`}
            selectedUnitLabel="accounts"
            options={filteredAccountOptions}
            selectedValues={selectedAccounts}
            onChange={onAccountsChange}
            minWidth={195}
            maxWidth={290}
            searchPlaceholder="Search accounts..."
          />

          {hasActiveFilter && (
            <button
              type="button"
              id="btn-overview-clear-filters"
              className="btn btn-ghost btn-sm"
              onClick={onResetFilters}
              title="Clear client, platform & account filters"
              style={{ gap: 4 }}
            >
              <X size={13} /> Clear
            </button>
          )}

          <span className="badge badge-neutral mono">
            <Database size={12} /> {formatNumber(displayedRowCount)} {hasActiveFilter ? 'matching rows' : 'stored rows'}
          </span>
        </div>
        <div className="flex-row">
          <button
            type="button"
            id="btn-overview-sync-all"
            className="btn btn-secondary btn-sm"
            onClick={() => void onSyncAll()}
            disabled={busy || (overview?.counts.connections || 0) === 0}
          >
            <RefreshCw size={13} className={busy ? 'spin' : ''} />
            Sync All Sources
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('api')}>
            Open API Explorer
          </button>
        </div>
      </div>

      {/* Context-Aware KPI Strip with Customizable Metrics & Period-over-Period Deltas */}
      {hasCustomCards && onSaveKpiCards && (
        <div className="kpi-toolbar-row">
          <button
            type="button"
            id="btn-overview-reset-kpis"
            className="btn btn-ghost btn-sm"
            onClick={() => void onSaveKpiCards(null)}
            title="Restore default Overview KPI cards"
            style={{ gap: 5, fontSize: 12 }}
          >
            <RotateCcw size={12} /> Reset cards
          </button>
        </div>
      )}
      <section className="kpi-grid" aria-label="Blended performance metrics">
        {kpiCards.map((card) => (
          <div className="kpi-card" key={`slot-${card.slotIdx}`}>
            <div className="kpi-head-row">
              <div className="kpi-metric-select-wrap">
                <select
                  id={`overview-kpi-select-${card.slotIdx}`}
                  className="kpi-metric-select"
                  value={card.metricId}
                  onChange={(e) => handleCardMetricChange(card.slotIdx, e.target.value as OverviewKpiMetricId)}
                  aria-label={`Choose metric for card ${card.slotIdx + 1}`}
                  title="Click to change this card's metric"
                >
                  {KPI_GROUPS.map((group) => (
                    <optgroup key={group} label={group}>
                      {KPI_METRIC_OPTIONS.filter((o) => o.group === group).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ChevronDown size={12} className="kpi-metric-chevron" aria-hidden="true" />
              </div>
              {card.delta && (
                <span className={`delta-pill delta-${card.delta.tone}`} title={compareTitle}>
                  {card.delta.label}
                </span>
              )}
            </div>
            <div className="kpi-value">{card.value}</div>
            <div className="kpi-meta">{card.meta}</div>
          </div>
        ))}
      </section>

      {/* Main Dual-Axis Smooth Performance Chart */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              {activeScopeLabel ? `Daily Performance — ${activeScopeLabel}` : 'Daily Blended Performance'}
            </h2>
            <p className="panel-desc">
              {activeScopeLabel ? (
                <span className="flex-row" style={{ gap: 6 }}>
                  <Filter size={12} /> Filtered to {activeScopeLabel}
                  {overview?.dateRange ? ` · ${overview.dateRange.from} → ${overview.dateRange.to}` : ''}
                </span>
              ) : (
                `Aggregated across all connected sources${
                  overview?.dateRange ? ` · ${overview.dateRange.from} → ${overview.dateRange.to}` : ''
                }.`
              )}
            </p>
          </div>
          <div className="flex-row" style={{ flexWrap: 'wrap' }}>
            <div className="chart-legend">
              <span className="legend-item">
                <span className="source-dot" style={{ background: '#1F6B5C' }} />
                {legendLabels.primary}
              </span>
              <span className="legend-item">
                <span className="source-dot" style={{ background: '#FA6F61' }} />
                {legendLabels.secondary}
              </span>
            </div>
            <div className="chip-bar">
              <button
                type="button"
                className={`chip ${chartMode === 'finance' ? 'selected' : ''}`}
                onClick={() => setChartMode('finance')}
              >
                Revenue vs Spend
              </button>
              <button
                type="button"
                className={`chip ${chartMode === 'traffic' ? 'selected' : ''}`}
                onClick={() => setChartMode('traffic')}
              >
                Sessions vs Clicks
              </button>
              <button
                type="button"
                className={`chip ${chartMode === 'engagement' ? 'selected' : ''}`}
                onClick={() => setChartMode('engagement')}
              >
                Impr. vs Engagements
              </button>
            </div>
          </div>
        </div>
        <div className="panel-body">
          <PerformanceChart data={overview?.byDate || []} mode={chartMode} />
        </div>
      </section>

      {/* Channel / Account Breakdown Table + Recent Sync Runs */}
      <div className="grid-2">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                {breakdownView === 'source' ? 'Source Breakdown' : 'Account Breakdown'}
              </h2>
              <p className="panel-desc">
                {breakdownView === 'source'
                  ? 'Click any platform row to filter'
                  : 'Click any account row to drill in'}
              </p>
            </div>
            <div className="chip-bar">
              <button
                type="button"
                className={`chip ${breakdownView === 'source' ? 'selected' : ''}`}
                onClick={() => setBreakdownView('source')}
              >
                By Platform
              </button>
              <button
                type="button"
                className={`chip ${breakdownView === 'account' ? 'selected' : ''}`}
                onClick={() => setBreakdownView('account')}
              >
                By Account
              </button>
            </div>
          </div>
          <div className="table-wrap">
            {breakdownView === 'source' ? (
              overview && overview.bySource.length > 0 ? (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Source</th>
                      {isOrganicScope ? (
                        <>
                          <th scope="col" className="num">Impr.</th>
                          <th scope="col" className="num">Reach</th>
                          <th scope="col" className="num">Eng.</th>
                          <th scope="col" className="num">Follows</th>
                        </>
                      ) : (
                        <>
                          <th scope="col" className="num">Spend</th>
                          <th scope="col" className="num">Revenue</th>
                          <th scope="col" className="num">Conv.</th>
                          <th scope="col" className="num">ROAS</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {overview.bySource.map((row) => {
                      const def = CONNECTOR_DEFINITIONS[row.source];
                      const isActive = selectedSources.includes(row.source);
                      return (
                        <tr
                          key={row.source}
                          className={isActive ? 'table-row-active' : undefined}
                          onClick={() =>
                            onSourcesChange(
                              isActive
                                ? selectedSources.filter((s) => s !== row.source)
                                : [...selectedSources, row.source]
                            )
                          }
                          style={{ cursor: 'pointer' }}
                          title="Click to toggle this platform in the filter"
                        >
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <span className="flex-row" style={{ gap: 8 }}>
                              <PlatformIcon connectorId={row.source} size={24} />
                              <strong>{def?.name || row.source}</strong>
                            </span>
                          </td>
                          {isOrganicScope ? (
                            <>
                              <td className="num mono">{formatNumber(row.impressions)}</td>
                              <td className="num mono">{formatNumber(row.reach)}</td>
                              <td className="num mono">{formatNumber(row.engagements)}</td>
                              <td className="num mono">{formatNumber(row.follows)}</td>
                            </>
                          ) : (
                            <>
                              <td className="num mono">{formatCurrency(row.spend)}</td>
                              <td className="num mono">{formatCurrency(row.revenue)}</td>
                              <td className="num mono">{formatNumber(row.conversions)}</td>
                              <td className="num mono">
                                {row.spend > 0 ? `${formatDecimal(row.roas, 2)}x` : '—'}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="empty-state">
                  <p>No channel data for this filter/date range.</p>
                </div>
              )
            ) : overview && (overview.byAccount?.length || 0) > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Account</th>
                    {isOrganicScope ? (
                      <>
                        <th scope="col" className="num">Impr.</th>
                        <th scope="col" className="num">Clicks</th>
                        <th scope="col" className="num">Eng.</th>
                        <th scope="col" className="num">Follows</th>
                      </>
                    ) : (
                      <>
                        <th scope="col" className="num">Spend</th>
                        <th scope="col" className="num">Clicks</th>
                        <th scope="col" className="num">Conv.</th>
                        <th scope="col" className="num">Revenue</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(overview.byAccount || []).map((row) => {
                    const def = CONNECTOR_DEFINITIONS[row.source];
                    const acctValue = row.accountName || row.accountId;
                    const isActive = selectedAccounts.includes(acctValue);
                    return (
                      <tr
                        key={`${row.source}-${row.accountId}-${row.accountName}`}
                        className={isActive ? 'table-row-active' : undefined}
                        onClick={() =>
                          onAccountsChange(
                            isActive
                              ? selectedAccounts.filter((a) => a !== acctValue)
                              : [...selectedAccounts, acctValue]
                          )
                        }
                        style={{ cursor: 'pointer' }}
                        title="Click to toggle this account in the filter"
                      >
                        <td>
                          <div className="flex-row" style={{ gap: 8 }}>
                            <PlatformIcon connectorId={row.source} size={24} />
                            <div>
                              <div style={{ fontWeight: 600 }}>{row.accountName}</div>
                              <div className="flex-row" style={{ gap: 6, fontSize: 11, color: 'var(--ink-muted)' }}>
                                <span>{def?.shortName || row.source}</span>
                                {row.clientName && <span className="client-pill">{row.clientName}</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        {isOrganicScope ? (
                          <>
                            <td className="num mono">{formatNumber(row.impressions)}</td>
                            <td className="num mono">{formatNumber(row.clicks)}</td>
                            <td className="num mono">{formatNumber(row.engagements)}</td>
                            <td className="num mono">{formatNumber(row.follows)}</td>
                          </>
                        ) : (
                          <>
                            <td className="num mono">{formatCurrency(row.spend)}</td>
                            <td className="num mono">{formatNumber(row.clicks)}</td>
                            <td className="num mono">{formatNumber(row.conversions)}</td>
                            <td className="num mono">{formatCurrency(row.revenue)}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="empty-state">
                <p>No account data for this filter/date range.</p>
              </div>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Sync Runs</h2>
              <p className="panel-desc">Latest ingestion &amp; destination exports</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('schedules')}>
              View All Runs
            </button>
          </div>
          <div className="table-wrap">
            {overview && overview.recentRuns.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Target</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="num">Rows</th>
                    <th scope="col" className="num">When</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentRuns.slice(0, 6).map((run) => (
                    <tr key={run.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{run.targetName}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {run.runType === 'source' ? 'Ingest' : 'Export'} · {run.trigger}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            run.status === 'success' ? 'badge-ok' : run.status === 'error' ? 'badge-err' : 'badge-warn'
                          }`}
                        >
                          {run.status}
                        </span>
                      </td>
                      <td className="num mono">{formatNumber(run.rowsProcessed)}</td>
                      <td className="num" style={{ color: 'var(--ink-muted)', fontSize: 12 }}>
                        {formatRelativeTime(run.startedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="empty-state">
                <p>Sync history will appear here after your first run.</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
};
