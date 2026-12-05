import React, { useState } from 'react';
import { ArrowRight, Database, PlayCircle, RefreshCw } from 'lucide-react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { OverviewData } from '../../shared/types';
import { formatCurrency, formatDecimal, formatNumber, formatRelativeTime } from '../api';
import { PerformanceChart } from '../components/PerformanceChart';

interface Props {
  overview: OverviewData | null;
  datePreset: string;
  onDatePresetChange: (preset: string) => void;
  onLoadDemoSuite: () => Promise<void>;
  onSyncAll: () => Promise<void>;
  onNavigate: (tab: string) => void;
  busy: boolean;
}

export const OverviewPage: React.FC<Props> = ({
  overview,
  datePreset,
  onDatePresetChange,
  onLoadDemoSuite,
  onSyncAll,
  onNavigate,
  busy,
}) => {
  const [chartMode, setChartMode] = useState<'finance' | 'traffic'>('finance');
  const kpis = overview?.kpis;
  const hasData = (overview?.counts.totalRows || 0) > 0;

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
              Connect live Meta Ads, Google Ads, GA4, TikTok, LinkedIn, Shopify, Stripe, HubSpot, and Salesforce accounts — or
              load our 6-channel Sandbox Demo Stack (90 days of realistic blended campaign data) to test the Unified API, Google
              Sheets formulas, Looker Studio connector, and warehouse sync immediately.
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

      <div className="flex-between" style={{ flexWrap: 'wrap' }}>
        <div className="flex-row">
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
          <span className="badge badge-neutral mono">
            <Database size={12} /> {formatNumber(overview?.counts.totalRows || 0)} stored rows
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
          <div className="kpi-label">Blended ROAS</div>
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
          <div className="kpi-label">CRM Leads</div>
          <div className="kpi-value">{formatNumber(kpis?.leads || 0)}</div>
          <div className="kpi-meta">{overview?.counts.connections || 0} active sources</div>
        </div>
      </section>

      {/* Main Chart */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Daily Blended Performance</h2>
            <p className="panel-desc">Aggregated across all connected paid media, analytics, commerce, and CRM sources.</p>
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

      {/* Channel Attribution Table + Recent Sync Runs */}
      <div className="grid-2">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Source Breakdown</h2>
              <p className="panel-desc">Normalized cross-channel rollups</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('sources')}>
              Manage Sources
            </button>
          </div>
          <div className="table-wrap">
            {overview && overview.bySource.length > 0 ? (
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
                      <tr key={row.source}>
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
                <p>No channel data yet.</p>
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
