import React, { useMemo, useState } from 'react';
import { ArrowRight, Database, Filter, PlayCircle, RefreshCw, X } from 'lucide-react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { OverviewData } from '../../shared/types';
import { formatCurrency, formatDecimal, formatNumber, formatRelativeTime } from '../api';
import { PerformanceChart } from '../components/PerformanceChart';

interface Props {
  overview: OverviewData | null;
  datePreset: string;
  selectedSource: string;
  selectedAccount: string;
  onDatePresetChange: (preset: string) => void;
  onSourceChange: (source: string) => void;
  onAccountChange: (account: string) => void;
  onResetFilters: () => void;
  onLoadDemoSuite: () => Promise<void>;
  onSyncAll: () => Promise<void>;
  onNavigate: (tab: string) => void;
  busy: boolean;
}

export const OverviewPage: React.FC<Props> = ({
  overview,
  datePreset,
  selectedSource,
  selectedAccount,
  onDatePresetChange,
  onSourceChange,
  onAccountChange,
  onResetFilters,
  onLoadDemoSuite,
  onSyncAll,
  onNavigate,
  busy,
}) => {
  const [chartMode, setChartMode] = useState<'finance' | 'traffic'>('finance');
  const [breakdownView, setBreakdownView] = useState<'source' | 'account'>('source');
  const kpis = overview?.kpis;
  const hasData = (overview?.counts.totalRows || 0) > 0;
  const hasActiveFilter = selectedSource !== 'all' || selectedAccount !== 'all';

  const availableSources = overview?.availableFilters?.sources || [];
  const filteredAccountOptions = useMemo(() => {
    const all = overview?.availableFilters?.accounts || [];
    const scoped = selectedSource === 'all' ? all : all.filter((a) => a.source === selectedSource);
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
  }, [overview?.availableFilters?.accounts, selectedSource]);

  const activeScopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (selectedSource !== 'all') {
      const def = CONNECTOR_DEFINITIONS[selectedSource as keyof typeof CONNECTOR_DEFINITIONS];
      parts.push(def?.name || selectedSource);
    }
    if (selectedAccount !== 'all') {
      parts.push(selectedAccount);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [selectedSource, selectedAccount]);

  const displayedRowCount = hasActiveFilter
    ? overview?.counts.filteredRows ?? 0
    : overview?.counts.totalRows ?? 0;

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
              Connect live Meta Ads, Google Ads, GA4, TikTok, LinkedIn, Shopify, WooCommerce, Stripe, HubSpot, and Salesforce
              accounts — or load our 6-channel Sandbox Demo Stack (90 days of realistic blended campaign data) to test the
              Unified API, Google Sheets formulas, Looker Studio connector, and warehouse sync immediately.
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
          </select>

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
            style={{ minWidth: 200, maxWidth: 300 }}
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
              title="Clear platform & account filters"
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

      {/* KPI Strip */}
      <section className="kpi-grid" aria-label="Blended performance metrics">
        <div className="kpi-card">
          <div className="kpi-label">Ad Spend</div>
          <div className="kpi-value">{formatCurrency(kpis?.spend || 0)}</div>
          <div className="kpi-meta">CPC {formatCurrency(kpis?.cpc || 0)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Revenue</div>
          <div className="kpi-value">{formatCurrency(kpis?.revenue || 0)}</div>
          <div className="kpi-meta">{formatNumber(kpis?.conversions || 0)} conversions</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{hasActiveFilter ? 'ROAS' : 'Blended ROAS'}</div>
          <div className="kpi-value">{formatDecimal(kpis?.roas || 0, 2)}x</div>
          <div className="kpi-meta">CPA {formatCurrency(kpis?.cpa || 0)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Clicks</div>
          <div className="kpi-value">{formatNumber(kpis?.clicks || 0)}</div>
          <div className="kpi-meta">CTR {formatDecimal(kpis?.ctr || 0, 2)}%</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Sessions (GA4)</div>
          <div className="kpi-value">{formatNumber(kpis?.sessions || 0)}</div>
          <div className="kpi-meta">{formatNumber(kpis?.impressions || 0)} impr.</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Leads</div>
          <div className="kpi-value">{formatNumber(kpis?.leads || 0)}</div>
          <div className="kpi-meta">{overview?.counts.connections || 0} active sources</div>
        </div>
      </section>

      {/* Main Chart */}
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
                </span>
              ) : (
                'Aggregated across all connected paid media, analytics, commerce, and CRM sources.'
              )}
            </p>
          </div>
          <div className="flex-row">
            <div className="chart-legend">
              <span className="legend-item">
                <span className="source-dot" style={{ background: '#1F6B5C' }} />
                {chartMode === 'finance' ? 'Revenue' : 'Sessions'}
              </span>
              <span className="legend-item">
                <span className="source-dot" style={{ background: '#FA6F61' }} />
                {chartMode === 'finance' ? 'Ad Spend' : 'Clicks'}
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
                      <th className="num">Spend</th>
                      <th className="num">Revenue</th>
                      <th className="num">Conv.</th>
                      <th className="num">ROAS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.bySource.map((row) => {
                      const def = CONNECTOR_DEFINITIONS[row.source];
                      return (
                        <tr
                          key={row.source}
                          onClick={() => onSourceChange(selectedSource === row.source ? 'all' : row.source)}
                          style={{ cursor: 'pointer' }}
                          title="Click to filter by this platform"
                        >
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <span className="flex-row" style={{ gap: 8 }}>
                              <span className="source-dot" style={{ background: def?.color || '#333' }} />
                              <strong>{def?.name || row.source}</strong>
                            </span>
                          </td>
                          <td className="num mono">{formatCurrency(row.spend)}</td>
                          <td className="num mono">{formatCurrency(row.revenue)}</td>
                          <td className="num mono">{formatNumber(row.conversions)}</td>
                          <td className="num mono">
                            {row.spend > 0 ? `${formatDecimal(row.roas, 2)}x` : '—'}
                          </td>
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
                    <th className="num">Spend</th>
                    <th className="num">Clicks</th>
                    <th className="num">Conv.</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview.byAccount || []).map((row) => {
                    const def = CONNECTOR_DEFINITIONS[row.source];
                    const acctValue = row.accountName || row.accountId;
                    return (
                      <tr
                        key={`${row.source}-${row.accountId}-${row.accountName}`}
                        onClick={() => {
                          if (selectedAccount === acctValue) {
                            onAccountChange('all');
                          } else {
                            onAccountChange(acctValue);
                          }
                        }}
                        style={{ cursor: 'pointer' }}
                        title="Click to filter by this account"
                      >
                        <td>
                          <div className="flex-row" style={{ gap: 8 }}>
                            <span className="source-dot" style={{ background: def?.color || '#333', flexShrink: 0 }} />
                            <div>
                              <div style={{ fontWeight: 600 }}>{row.accountName}</div>
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{def?.shortName || row.source}</div>
                            </div>
                          </div>
                        </td>
                        <td className="num mono">{formatCurrency(row.spend)}</td>
                        <td className="num mono">{formatNumber(row.clicks)}</td>
                        <td className="num mono">{formatNumber(row.conversions)}</td>
                        <td className="num mono">{formatCurrency(row.revenue)}</td>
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
