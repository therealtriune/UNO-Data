import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calendar, Database, Filter, PlayCircle, RefreshCw, X } from 'lucide-react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { OverviewData } from '../../shared/types';
import { formatCurrency, formatDecimal, formatNumber, formatRelativeTime } from '../api';
import { PerformanceChart, type ChartMode } from '../components/PerformanceChart';
import { PlatformIcon } from '../components/PlatformIcon';

interface Props {
  overview: OverviewData | null;
  datePreset: string;
  customDateFrom: string;
  customDateTo: string;
  selectedClient: string;
  selectedSource: string;
  selectedAccount: string;
  onDatePresetChange: (preset: string) => void;
  onCustomDateChange: (from: string, to: string) => void;
  onClientChange: (client: string) => void;
  onSourceChange: (source: string) => void;
  onAccountChange: (account: string) => void;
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

export const OverviewPage: React.FC<Props> = ({
  overview,
  datePreset,
  customDateFrom,
  customDateTo,
  selectedClient,
  selectedSource,
  selectedAccount,
  onDatePresetChange,
  onCustomDateChange,
  onClientChange,
  onSourceChange,
  onAccountChange,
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
  const hasActiveFilter = selectedClient !== 'all' || selectedSource !== 'all' || selectedAccount !== 'all';

  const isOrganicScope = selectedSource === 'linkedin_organic';
  const isAnalyticsScope = selectedSource === 'ga4';
  const isSearchConsoleScope = selectedSource === 'google_search_console';

  // Auto-select the most useful chart mode when switching to an organic or analytics platform
  useEffect(() => {
    if (selectedSource === 'linkedin_organic') {
      setChartMode('engagement');
    } else if (selectedSource === 'ga4' || selectedSource === 'google_search_console') {
      setChartMode('traffic');
    }
  }, [selectedSource]);

  const availableClients = overview?.availableFilters?.clients || [];
  const availableSources = overview?.availableFilters?.sources || [];

  const filteredAccountOptions = useMemo(() => {
    const all = overview?.availableFilters?.accounts || [];
    const scoped = all.filter((a) => {
      if (selectedSource !== 'all' && a.source !== selectedSource) return false;
      if (selectedClient !== 'all' && a.clientName !== selectedClient) return false;
      return true;
    });
    const seen = new Map<string, { value: string; label: string; source: string }>();
    for (const item of scoped) {
      const value = item.accountName || item.accountId;
      const key = `${item.source}|${value}`;
      if (!seen.has(key)) {
        const plat = CONNECTOR_DEFINITIONS[item.source]?.shortName || item.source;
        const label = selectedSource === 'all' ? `${value} (${plat})` : value;
        seen.set(key, { value, label, source: item.source });
      }
    }
    return Array.from(seen.values());
  }, [overview?.availableFilters?.accounts, selectedSource, selectedClient]);

  const activeScopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (selectedClient !== 'all') parts.push(selectedClient);
    if (selectedSource !== 'all') {
      const def = CONNECTOR_DEFINITIONS[selectedSource as keyof typeof CONNECTOR_DEFINITIONS];
      parts.push(def?.name || selectedSource);
    }
    if (selectedAccount !== 'all') {
      parts.push(selectedAccount);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [selectedClient, selectedSource, selectedAccount]);

  const displayedRowCount = hasActiveFilter
    ? overview?.counts.filteredRows ?? 0
    : overview?.counts.totalRows ?? 0;

  const compareTitle = overview?.dateRange
    ? `vs prior ${overview.dateRange.days}d (${overview.dateRange.previousFrom} → ${overview.dateRange.previousTo})`
    : 'vs prior period';

  const kpiCards = useMemo(() => {
    if (isSearchConsoleScope) {
      return [
        {
          label: 'Organic Clicks',
          value: formatNumber(kpis?.clicks || 0),
          meta: 'Google Search clicks',
          delta: calcDelta(kpis?.clicks || 0, prev?.clicks),
        },
        {
          label: 'Search Impressions',
          value: formatNumber(kpis?.impressions || 0),
          meta: 'Total SERP impressions',
          delta: calcDelta(kpis?.impressions || 0, prev?.impressions),
        },
        {
          label: 'Average CTR',
          value: `${formatDecimal(kpis?.ctr || 0, 2)}%`,
          meta: 'Clicks / Impressions',
          delta: calcDelta(kpis?.ctr || 0, prev?.ctr),
        },
        {
          label: 'Stored Page Rows',
          value: formatNumber(displayedRowCount),
          meta: 'Daily landing page grain',
          delta: null,
        },
        {
          label: 'Active Properties',
          value: formatNumber(filteredAccountOptions.length || overview?.counts.connections || 0),
          meta: 'Verified Search Console sites',
          delta: null,
        },
        {
          label: 'Query Breakdowns',
          value: 'Enabled',
          meta: 'Inspect in API Explorer → Breakdowns',
          delta: null,
        },
      ];
    }

    if (isOrganicScope) {
      return [
        {
          label: 'Impressions',
          value: formatNumber(kpis?.impressions || 0),
          meta: `${formatNumber(kpis?.reach || 0)} unique reach`,
          delta: calcDelta(kpis?.impressions || 0, prev?.impressions),
        },
        {
          label: 'Engagements',
          value: formatNumber(kpis?.engagements || 0),
          meta: `${formatDecimal(kpis?.engagementRate || 0, 2)}% eng. rate`,
          delta: calcDelta(kpis?.engagements || 0, prev?.engagements),
        },
        {
          label: 'Clicks',
          value: formatNumber(kpis?.clicks || 0),
          meta: `CTR ${formatDecimal(kpis?.ctr || 0, 2)}%`,
          delta: calcDelta(kpis?.clicks || 0, prev?.clicks),
        },
        {
          label: 'Reactions & Shares',
          value: formatNumber((kpis?.reactions || 0) + (kpis?.shares || 0)),
          meta: `${formatNumber(kpis?.comments || 0)} comments`,
          delta: calcDelta(
            (kpis?.reactions || 0) + (kpis?.shares || 0),
            prev ? prev.reactions + prev.shares : undefined
          ),
        },
        {
          label: 'Follower Gains',
          value: formatNumber(kpis?.follows || 0),
          meta: 'Organic + paid new followers',
          delta: calcDelta(kpis?.follows || 0, prev?.follows),
        },
        {
          label: 'Company Page Views',
          value: formatNumber(kpis?.pageviews || 0),
          meta: `${formatNumber(kpis?.users || 0)} unique visitors`,
          delta: calcDelta(kpis?.pageviews || 0, prev?.pageviews),
        },
      ];
    }

    if (isAnalyticsScope) {
      return [
        {
          label: 'Sessions',
          value: formatNumber(kpis?.sessions || 0),
          meta: `${formatNumber(kpis?.users || 0)} users`,
          delta: calcDelta(kpis?.sessions || 0, prev?.sessions),
        },
        {
          label: 'Pageviews',
          value: formatNumber(kpis?.pageviews || 0),
          meta: `${formatDecimal((kpis?.sessions || 0) > 0 ? (kpis?.pageviews || 0) / (kpis?.sessions || 1) : 0, 2)} pages/session`,
          delta: calcDelta(kpis?.pageviews || 0, prev?.pageviews),
        },
        {
          label: 'Users',
          value: formatNumber(kpis?.users || 0),
          meta: 'Active GA4 users',
          delta: calcDelta(kpis?.users || 0, prev?.users),
        },
        {
          label: 'Conversions',
          value: formatNumber(kpis?.conversions || 0),
          meta: `${formatDecimal((kpis?.sessions || 0) > 0 ? ((kpis?.conversions || 0) / (kpis?.sessions || 1)) * 100 : 0, 2)}% conv. rate`,
          delta: calcDelta(kpis?.conversions || 0, prev?.conversions),
        },
        {
          label: 'Revenue',
          value: formatCurrency(kpis?.revenue || 0),
          meta: 'Attributed GA4 revenue',
          delta: calcDelta(kpis?.revenue || 0, prev?.revenue),
        },
        {
          label: 'Stored Rows',
          value: formatNumber(displayedRowCount),
          meta: `${overview?.counts.connections || 0} active sources`,
          delta: null,
        },
      ];
    }

    return [
      {
        label: 'Ad Spend',
        value: formatCurrency(kpis?.spend || 0),
        meta: `CPC ${formatCurrency(kpis?.cpc || 0)}`,
        delta: calcDelta(kpis?.spend || 0, prev?.spend),
      },
      {
        label: 'Revenue',
        value: formatCurrency(kpis?.revenue || 0),
        meta: `${formatNumber(kpis?.conversions || 0)} conversions`,
        delta: calcDelta(kpis?.revenue || 0, prev?.revenue),
      },
      {
        label: hasActiveFilter ? 'ROAS' : 'Blended ROAS',
        value: `${formatDecimal(kpis?.roas || 0, 2)}x`,
        meta: `CPA ${formatCurrency(kpis?.cpa || 0)}`,
        delta: calcDelta(kpis?.roas || 0, prev?.roas),
      },
      {
        label: 'Clicks',
        value: formatNumber(kpis?.clicks || 0),
        meta: `CTR ${formatDecimal(kpis?.ctr || 0, 2)}%`,
        delta: calcDelta(kpis?.clicks || 0, prev?.clicks),
      },
      {
        label: 'Sessions (GA4)',
        value: formatNumber(kpis?.sessions || 0),
        meta: `${formatNumber(kpis?.impressions || 0)} impr.`,
        delta: calcDelta(kpis?.sessions || 0, prev?.sessions),
      },
      {
        label: 'Leads',
        value: formatNumber(kpis?.leads || 0),
        meta: `${overview?.counts.connections || 0} active sources`,
        delta: calcDelta(kpis?.leads || 0, prev?.leads),
      },
    ];
  }, [
    isSearchConsoleScope,
    isOrganicScope,
    isAnalyticsScope,
    kpis,
    prev,
    hasActiveFilter,
    displayedRowCount,
    filteredAccountOptions.length,
    overview?.counts.connections,
  ]);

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
              All Your Data <em>In One Place.</em>
            </h2>
            <p>
              Connect live Meta Ads, Google Ads, Microsoft Ads, GA4, Google Search Console, TikTok, LinkedIn, Shopify,
              WooCommerce, Stripe, Klaviyo, HubSpot, and Salesforce accounts — or load our Sandbox Demo Stack to test the
              Unified API, Granular Breakdowns, Google Sheets formulas, and Looker Studio views immediately.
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

          <select
            id="overview-platform-picker"
            className="select select-inline"
            value={selectedSource}
            onChange={(e) => onSourceChange(e.target.value)}
            aria-label="Filter by platform"
            style={{ minWidth: 160 }}
          >
            <option value="all">All Platforms ({availableSources.length})</option>
            {availableSources.map((src) => (
              <option key={src} value={src}>
                {CONNECTOR_DEFINITIONS[src]?.name || src}
              </option>
            ))}
          </select>

          <select
            id="overview-account-picker"
            className="select select-inline"
            value={selectedAccount}
            onChange={(e) => onAccountChange(e.target.value)}
            aria-label="Filter by account"
            style={{ minWidth: 195, maxWidth: 290 }}
          >
            <option value="all">All Accounts ({filteredAccountOptions.length})</option>
            {filteredAccountOptions.map((opt) => (
              <option key={`${opt.source}-${opt.value}`} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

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

      {/* Context-Aware KPI Strip with Period-over-Period Deltas */}
      <section className="kpi-grid" aria-label="Blended performance metrics">
        {kpiCards.map((card) => (
          <div className="kpi-card" key={card.label}>
            <div className="kpi-head-row">
              <div className="kpi-label">{card.label}</div>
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
                      <th>Source</th>
                      {isOrganicScope ? (
                        <>
                          <th className="num">Impr.</th>
                          <th className="num">Reach</th>
                          <th className="num">Eng.</th>
                          <th className="num">Follows</th>
                        </>
                      ) : (
                        <>
                          <th className="num">Spend</th>
                          <th className="num">Revenue</th>
                          <th className="num">Conv.</th>
                          <th className="num">ROAS</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {overview.bySource.map((row) => {
                      const def = CONNECTOR_DEFINITIONS[row.source];
                      const isActive = selectedSource === row.source;
                      return (
                        <tr
                          key={row.source}
                          className={isActive ? 'table-row-active' : undefined}
                          onClick={() => onSourceChange(isActive ? 'all' : row.source)}
                          style={{ cursor: 'pointer' }}
                          title="Click to filter by this platform"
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
                    <th>Account</th>
                    {isOrganicScope ? (
                      <>
                        <th className="num">Impr.</th>
                        <th className="num">Clicks</th>
                        <th className="num">Eng.</th>
                        <th className="num">Follows</th>
                      </>
                    ) : (
                      <>
                        <th className="num">Spend</th>
                        <th className="num">Clicks</th>
                        <th className="num">Conv.</th>
                        <th className="num">Revenue</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(overview.byAccount || []).map((row) => {
                    const def = CONNECTOR_DEFINITIONS[row.source];
                    const acctValue = row.accountName || row.accountId;
                    const isActive = selectedAccount === acctValue;
                    return (
                      <tr
                        key={`${row.source}-${row.accountId}-${row.accountName}`}
                        className={isActive ? 'table-row-active' : undefined}
                        onClick={() => onAccountChange(isActive ? 'all' : acctValue)}
                        style={{ cursor: 'pointer' }}
                        title="Click to filter by this account"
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
                    <th>Target</th>
                    <th>Status</th>
                    <th className="num">Rows</th>
                    <th className="num">When</th>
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
