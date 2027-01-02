import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Download,
  Flame,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Target,
  TrendingUp,
} from 'lucide-react';
import { DATE_PRESETS } from '../../shared/fields';
import type {
  AnomalyAndPacingData,
  AttributionSummaryData,
  CreativeFatigueData,
} from '../../shared/types';
import { api, formatCurrency, formatDecimal, formatNumber } from '../api';

interface Props {
  onToast: (message: string, kind?: 'success' | 'error') => void;
  onNavigate?: (tab: string) => void;
}

function renderDelta(pct: number | null | undefined, invertGood = false) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  if (Math.abs(pct) < 0.05) {
    return <span className="kpi-delta neutral">0.0%</span>;
  }
  const positive = pct > 0;
  const good = invertGood ? !positive : positive;
  return (
    <span className={`kpi-delta ${good ? 'up' : 'down'}`}>
      {positive ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

function getChannelColor(channel: string): string {
  const c = channel.toLowerCase();
  if (c.includes('meta') || c.includes('facebook') || c.includes('instagram')) return '#1877F2';
  if (c.includes('google')) return '#1F6B5C';
  if (c.includes('tiktok')) return '#111827';
  if (c.includes('linkedin')) return '#0A66C2';
  if (c.includes('microsoft') || c.includes('bing')) return '#00A4EF';
  if (c.includes('amazon')) return '#F59E0B';
  if (c.includes('pinterest')) return '#E60023';
  if (c.includes('snap')) return '#CA8A04';
  if (c.includes('reddit')) return '#FF4500';
  return '#FA6F61';
}

const AttributionTrendChart: React.FC<{ data: AttributionSummaryData['byDate'] }> = ({ data }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 940;
  const height = 264;
  const padL = 62;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxVal = useMemo(() => {
    let m = 1;
    for (const d of data) {
      m = Math.max(m, d.verifiedRevenue, d.platformReportedRevenue, d.paidSpend);
    }
    return m * 1.12;
  }, [data]);

  if (data.length === 0) {
    return (
      <div style={{ padding: '44px 20px', textAlign: 'center', color: 'var(--taupe)', fontSize: 13.5 }}>
        No daily paid spend or commerce order telemetry in this date window yet.
      </div>
    );
  }

  const xFor = (idx: number) =>
    data.length <= 1 ? padL + innerW / 2 : padL + (idx / (data.length - 1)) * innerW;
  const yFor = (val: number) => padT + innerH - (val / maxVal) * innerH;
  const baseY = padT + innerH;

  const linePath = (getter: (d: AttributionSummaryData['byDate'][number]) => number) =>
    data
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(getter(d)).toFixed(1)}`)
      .join(' ');

  const areaPath = (getter: (d: AttributionSummaryData['byDate'][number]) => number) => {
    if (data.length === 0) return '';
    const line = linePath(getter);
    return `${line} L ${xFor(data.length - 1).toFixed(1)} ${baseY.toFixed(1)} L ${xFor(0).toFixed(1)} ${baseY.toFixed(1)} Z`;
  };

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = Math.max(1, Math.ceil(data.length / 7));
  const hovered = hoverIdx !== null ? data[hoverIdx] : null;
  const hoverX = hoverIdx !== null ? xFor(hoverIdx) : 0;
  const tooltipOnRight = hoverIdx !== null ? hoverIdx < data.length * 0.62 : true;

  return (
    <div className="attr-chart-stage" onMouseLeave={() => setHoverIdx(null)}>
      {hovered && (
        <div
          className="attr-chart-tooltip"
          style={
            tooltipOnRight
              ? { left: `min(calc(${((hoverX / width) * 100).toFixed(2)}% + 14px), calc(100% - 236px))` }
              : { right: `min(calc(${(((width - hoverX) / width) * 100).toFixed(2)}% + 14px), calc(100% - 236px))` }
          }
        >
          <div className="attr-tt-date">{hovered.date}</div>
          <div className="attr-tt-row">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#FFFCF8D1' }}>
              <span className="attr-legend-dot" style={{ background: '#4FD8B8' }} /> Verified Rev
            </span>
            <strong>{formatCurrency(hovered.verifiedRevenue)}</strong>
          </div>
          <div className="attr-tt-row">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#FFFCF8D1' }}>
              <span className="attr-legend-dot" style={{ background: '#FA6F61' }} /> Platform Rev
            </span>
            <strong>{formatCurrency(hovered.platformReportedRevenue)}</strong>
          </div>
          <div className="attr-tt-row">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#FFFCF8D1' }}>
              <span className="attr-legend-dot" style={{ background: '#D6CCC2' }} /> Paid Spend
            </span>
            <strong>{formatCurrency(hovered.paidSpend)}</strong>
          </div>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
      >
        <defs>
          <linearGradient id="unoAttrSpendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#241C1A" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#241C1A" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id="unoAttrVerifiedFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1F6B5C" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#1F6B5C" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {gridTicks.map((t) => {
          const y = padT + innerH * (1 - t);
          const v = maxVal * t;
          return (
            <g key={t}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={t === 0 ? '#241C1A24' : '#241C1A13'}
                strokeDasharray={t === 0 ? undefined : '3 4'}
              />
              <text
                x={padL - 10}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10.5"
                fontFamily="IBM Plex Mono, monospace"
                fill="#8A7B72"
              >
                ${v >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v)}
              </text>
            </g>
          );
        })}

        {/* Subtle Gradient Fills */}
        <path d={areaPath((d) => d.paidSpend)} fill="url(#unoAttrSpendFill)" />
        <path d={areaPath((d) => d.verifiedRevenue)} fill="url(#unoAttrVerifiedFill)" />

        {/* Crisp Series Strokes */}
        <path
          d={linePath((d) => d.paidSpend)}
          fill="none"
          stroke="#241C1A"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={linePath((d) => d.platformReportedRevenue)}
          fill="none"
          stroke="#FA6F61"
          strokeWidth="2"
          strokeDasharray="5 4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={linePath((d) => d.verifiedRevenue)}
          fill="none"
          stroke="#1F6B5C"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Active Hover Crosshair & Nodes */}
        {hovered && (
          <g>
            <line
              x1={hoverX}
              y1={padT}
              x2={hoverX}
              y2={baseY}
              stroke="#241C1A40"
              strokeDasharray="3 3"
            />
            <circle cx={hoverX} cy={yFor(hovered.paidSpend)} r="4.5" fill="#241C1A" stroke="#FFFCF8" strokeWidth="2" />
            <circle
              cx={hoverX}
              cy={yFor(hovered.platformReportedRevenue)}
              r="4.5"
              fill="#FA6F61"
              stroke="#FFFCF8"
              strokeWidth="2"
            />
            <circle
              cx={hoverX}
              cy={yFor(hovered.verifiedRevenue)}
              r="4.5"
              fill="#1F6B5C"
              stroke="#FFFCF8"
              strokeWidth="2"
            />
          </g>
        )}

        {/* X Axis Date Labels */}
        {data.map((d, i) =>
          i % labelStep === 0 || i === data.length - 1 ? (
            <text
              key={d.date}
              x={xFor(i)}
              y={height - 10}
              textAnchor="middle"
              fontSize="10.5"
              fontFamily="IBM Plex Mono, monospace"
              fill="#8A7B72"
            >
              {d.date.slice(5)}
            </text>
          ) : null
        )}

        {/* Invisible Hover Hit Slices */}
        {data.map((d, i) => {
          const stepW = data.length > 1 ? innerW / (data.length - 1) : innerW;
          const xStart = Math.max(padL, xFor(i) - stepW / 2);
          const xEnd = Math.min(width - padR, xFor(i) + stepW / 2);
          return (
            <rect
              key={`hit-${d.date}`}
              x={xStart}
              y={padT}
              width={Math.max(4, xEnd - xStart)}
              height={innerH}
              fill="transparent"
              style={{ cursor: 'crosshair' }}
              onMouseEnter={() => setHoverIdx(i)}
            />
          );
        })}
      </svg>
    </div>
  );
};

export const AttributionPage: React.FC<Props> = ({ onToast, onNavigate }) => {
  const [datePreset, setDatePreset] = useState('last_30d');
  const [selectedClient, setSelectedClient] = useState('all');
  const [reportingCurrency, setReportingCurrency] = useState('');
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<AttributionSummaryData | null>(null);
  const [fatigue, setFatigue] = useState<CreativeFatigueData | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyAndPacingData | null>(null);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [surveyAnswer, setSurveyAnswer] = useState('');
  const [surveyRevenue, setSurveyRevenue] = useState('');
  const [submittingSurvey, setSubmittingSurvey] = useState(false);
  const [tableTab, setTableTab] = useState<'channels' | 'campaigns' | 'surveys' | 'fatigue' | 'anomalies'>('channels');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const filters = {
        client: selectedClient,
        reportingCurrency: reportingCurrency || undefined,
      };
      const [attrRes, fatRes, anomRes] = await Promise.all([
        api.getAttributionSummary(datePreset, filters),
        api.getCreativeFatigue(datePreset, filters),
        api.getAnomaliesAndPacing(filters),
      ]);
      setSummary(attrRes);
      setFatigue(fatRes);
      setAnomalies(anomRes);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load Attribution data', 'error');
    } finally {
      setLoading(false);
    }
  }, [datePreset, selectedClient, reportingCurrency, onToast]);

  const handleDownloadMmmCsv = () => {
    const params = new URLSearchParams({
      date_preset: datePreset === 'last_7d' || datePreset === 'last_14d' ? 'last_90d' : datePreset,
      granularity: 'weekly',
      format: 'csv',
    });
    if (selectedClient !== 'all') params.set('client', selectedClient);
    if (reportingCurrency) params.set('reporting_currency', reportingCurrency);
    window.open(`/api/attribution/mmm-export?${params.toString()}`, '_blank', 'noopener');
  };

  const handleSendDigest = async () => {
    setSendingDigest(true);
    try {
      const res = await api.sendAnomalyDigest({
        force: true,
        clients: selectedClient !== 'all' ? [selectedClient] : undefined,
      });
      if (res.sent) {
        onToast(`Anomaly & pacing digest sent (${res.anomalyCount} alerts).`, 'success');
      } else {
        onToast(res.reason || 'Digest not sent.', 'error');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send digest', 'error');
    } finally {
      setSendingDigest(false);
    }
  };

  const handleTestSurveySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!surveyAnswer.trim()) return;
    setSubmittingSurvey(true);
    try {
      const res = await api.ingestSurveyResponse({
        clientName: selectedClient !== 'all' ? selectedClient : undefined,
        answer: surveyAnswer.trim(),
        orderRevenue: surveyRevenue ? Number(surveyRevenue) : undefined,
        sourcePlatform: 'admin_test',
      });
      onToast(`Logged response under "${res.channels[0] || 'Other'}".`, 'success');
      setSurveyAnswer('');
      setSurveyRevenue('');
      void loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save survey response', 'error');
    } finally {
      setSubmittingSurvey(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const k = summary?.kpis;
  const d = summary?.deltas;
  const availableClients = summary?.availableFilters?.clients || [];

  const periodTotals = useMemo(() => {
    const rows = summary?.byDate || [];
    return rows.reduce(
      (acc, r) => {
        acc.verified += r.verifiedRevenue;
        acc.platform += r.platformReportedRevenue;
        acc.spend += r.paidSpend;
        return acc;
      },
      { verified: 0, platform: 0, spend: 0 }
    );
  }, [summary?.byDate]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Sleek Filter Toolbar */}
      <div className="attr-toolbar">
        <div className="attr-toolbar-group">
          <select
            className="attr-select"
            aria-label="Date range"
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value)}
            style={{ minWidth: 148 }}
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <select
            className="attr-select"
            aria-label="Client filter"
            value={selectedClient}
            onChange={(e) => setSelectedClient(e.target.value)}
            style={{ minWidth: 168 }}
          >
            <option value="all">All Clients</option>
            {availableClients.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            className="attr-select"
            aria-label="Reporting currency"
            value={reportingCurrency}
            onChange={(e) => setReportingCurrency(e.target.value)}
            style={{ minWidth: 146 }}
          >
            <option value="">Auto ({summary?.currency.reportingCurrency || 'USD'})</option>
            <option value="USD">USD ($)</option>
            <option value="EUR">EUR (€)</option>
            <option value="GBP">GBP (£)</option>
            <option value="CAD">CAD ($)</option>
            <option value="AUD">AUD ($)</option>
          </select>

          {summary?.revenueSource === 'commerce_orders' && (
            <span className="badge badge-ok" style={{ padding: '5px 11px' }}>
              <ShieldCheck size={13} /> First-Party Order Telemetry Active
            </span>
          )}
        </div>

        <div className="attr-toolbar-group">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleDownloadMmmCsv}
            title="Download wide-format weekly CSV ready for MMM modeling"
          >
            <Download size={14} /> Export MMM CSV
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw size={14} /> {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Empty Commerce Guidance */}
      {summary && summary.revenueSource === 'none' && (
        <div className="attr-alert-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <div className="panel-icon-box" style={{ background: '#D9770624', color: '#B45309', borderColor: '#D9770640' }}>
              <AlertTriangle size={17} />
            </div>
            <div style={{ fontSize: 13.5, color: '#6B3E09', lineHeight: 1.45 }}>
              <strong>Connect Shopify, WooCommerce, or Stripe</strong> to unlock Verified MER, nCAC, New vs. Returning
              splits, and Platform Over-Reporting reconciliation.
            </div>
          </div>
          {onNavigate && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('sources')}>
              Connect Commerce Source
            </button>
          )}
        </div>
      )}

      {/* Executive North-Star KPI Grid */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Blended MER</div>
          <div className="kpi-value">{k ? `${formatDecimal(k.mer, 2)}x` : '-'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            {renderDelta(d?.merPct)}
            <span style={{ color: 'var(--taupe)', fontSize: 11.5 }}>Verified Rev / Spend</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">aMER (New-Cust)</div>
          <div className="kpi-value">{k ? `${formatDecimal(k.amer, 2)}x` : '-'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            {renderDelta(d?.amerPct)}
            <span style={{ color: 'var(--taupe)', fontSize: 11.5 }}>
              {k ? `${formatCurrency(k.newCustomerRevenue)} new` : ''}
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">New-Customer CAC</div>
          <div className="kpi-value">{k && k.ncac > 0 ? formatCurrency(k.ncac) : '-'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            {renderDelta(d?.ncacPct, true)}
            <span style={{ color: 'var(--taupe)', fontSize: 11.5 }}>
              {k ? `${formatNumber(k.newCustomerOrders)} new (${k.newCustomerPct}%)` : ''}
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Verified Revenue</div>
          <div className="kpi-value">{k ? formatCurrency(k.verifiedRevenue) : '-'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            {renderDelta(d?.verifiedRevenuePct)}
            <span style={{ color: 'var(--taupe)', fontSize: 11.5 }}>
              {k ? `${formatNumber(k.totalOrders)} orders` : ''}
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Over-Report Gap</div>
          <div
            className="kpi-value"
            style={{
              color:
                k && k.overReportingPct !== null && k.overReportingPct > 15
                  ? '#C43B2E'
                  : 'var(--ink)',
            }}
          >
            {k && k.overReportingPct !== null
              ? `${k.overReportingPct > 0 ? '+' : ''}${k.overReportingPct.toFixed(1)}%`
              : '-'}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--taupe)', marginTop: 8 }}>
            {k
              ? `Platforms claim ${formatCurrency(k.platformReportedRevenue)} (${formatDecimal(k.platformRoas, 2)}x)`
              : ''}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Creative Fatigue</div>
          <div
            className="kpi-value"
            style={{ color: (fatigue?.summary.fatiguedCount || 0) > 0 ? '#C43B2E' : 'var(--teal)' }}
          >
            {fatigue ? `${fatigue.summary.fatiguedCount} Fatigued` : '-'}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--taupe)', marginTop: 8 }}>
            {fatigue
              ? `${fatigue.summary.watchCount} watch · ${formatCurrency(fatigue.summary.spendAtRisk)} at risk`
              : ''}
          </div>
        </div>
      </div>

      {/* Elevated Daily Trend Chart Panel */}
      <section className="panel-elevated">
        <div className="panel-header-rich">
          <div className="panel-header-left">
            <div className="panel-icon-box">
              <TrendingUp size={17} />
            </div>
            <div>
              <h2 className="panel-title">Verified Revenue vs. Platform-Reported Revenue &amp; Paid Spend</h2>
              <p className="panel-desc mono" style={{ fontSize: 11.5 }}>
                {summary?.dateRange.from || '...'} → {summary?.dateRange.to || '...'} ({summary?.currency.reportingCurrency || 'USD'}
                {summary?.currency.fxApplied ? ' · FX Normalized' : ''})
              </p>
            </div>
          </div>

          <div className="attr-chart-legend">
            <div className="attr-legend-stat">
              <span className="attr-legend-label">
                <span className="attr-legend-dot" style={{ background: '#1F6B5C' }} />
                Verified Commerce
              </span>
              <span className="attr-legend-val">{formatCurrency(periodTotals.verified)}</span>
            </div>
            <div className="attr-legend-stat">
              <span className="attr-legend-label">
                <span className="attr-legend-dot" style={{ background: '#FA6F61' }} />
                Platform-Reported
              </span>
              <span className="attr-legend-val">{formatCurrency(periodTotals.platform)}</span>
            </div>
            <div className="attr-legend-stat">
              <span className="attr-legend-label">
                <span className="attr-legend-dot" style={{ background: '#241C1A' }} />
                Paid Ad Spend
              </span>
              <span className="attr-legend-val">{formatCurrency(periodTotals.spend)}</span>
            </div>
          </div>
        </div>

        <AttributionTrendChart data={summary?.byDate || []} />
      </section>

      {/* Elevated Multi-Tab Attribution Breakdown Panel */}
      <section className="panel-elevated">
        <div className="panel-tab-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === 'channels'}
            className={`panel-tab-btn ${tableTab === 'channels' ? 'active' : ''}`}
            onClick={() => setTableTab('channels')}
          >
            <Target size={14} />
            Channel Reconciliation
            <span className="panel-tab-count">{summary?.byChannel.length || 0}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === 'campaigns'}
            className={`panel-tab-btn ${tableTab === 'campaigns' ? 'active' : ''}`}
            onClick={() => setTableTab('campaigns')}
          >
            Campaign UTM Matching
            <span className="panel-tab-count">{summary?.byCampaign.length || 0}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === 'surveys'}
            className={`panel-tab-btn ${tableTab === 'surveys' ? 'active' : ''}`}
            onClick={() => setTableTab('surveys')}
          >
            <MessageSquare size={14} />
            Self-Reported HDYHAU
            <span className="panel-tab-count">{summary?.surveyAttribution?.totalResponses || 0}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === 'fatigue'}
            className={`panel-tab-btn ${tableTab === 'fatigue' ? 'active' : ''}`}
            onClick={() => setTableTab('fatigue')}
          >
            <Flame size={14} />
            Creative Fatigue Radar
            <span className={`panel-tab-count ${(fatigue?.summary.fatiguedCount || 0) > 0 ? 'alert' : ''}`}>
              {fatigue?.summary.fatiguedCount || 0} critical
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === 'anomalies'}
            className={`panel-tab-btn ${tableTab === 'anomalies' ? 'active' : ''}`}
            onClick={() => setTableTab('anomalies')}
          >
            <Bell size={14} />
            Anomalies &amp; Pacing
            <span className="panel-tab-count">{anomalies?.summary.totalCount || 0}</span>
          </button>
        </div>

        {tableTab === 'channels' && (
          <div className="table-wrap">
            <table className="data-table-pro">
              <thead>
                <tr>
                  <th scope="col">Channel</th>
                  <th scope="col" className="num">Paid Spend</th>
                  <th scope="col" className="num">Platform Rev</th>
                  <th scope="col" className="num">Verified UTM / Click Rev</th>
                  <th scope="col" className="num">Over-Report Gap</th>
                  <th scope="col" className="num">Platform ROAS</th>
                  <th scope="col" className="num">Verified ROAS</th>
                  <th scope="col" className="num">New Orders</th>
                  <th scope="col" className="num">nCAC</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.byChannel || []).map((row) => (
                  <tr key={row.channel}>
                    <td>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontWeight: 600 }}>
                        <span className="channel-dot" style={{ background: getChannelColor(row.channel) }} />
                        {row.channel}
                      </div>
                    </td>
                    <td className="num" style={{ fontWeight: 500 }}>{formatCurrency(row.paidSpend)}</td>
                    <td className="num">{formatCurrency(row.platformReportedRevenue)}</td>
                    <td className="num" style={{ fontWeight: 600, color: row.verifiedRevenue > 0 ? 'var(--teal)' : 'var(--ink-primary)' }}>
                      {formatCurrency(row.verifiedRevenue)}
                    </td>
                    <td className="num">
                      {row.roasDiscrepancyPct !== null ? (
                        <span
                          className={`badge ${row.roasDiscrepancyPct > 20 ? 'badge-err' : 'badge-neutral'}`}
                        >
                          {row.roasDiscrepancyPct > 0 ? '+' : ''}
                          {row.roasDiscrepancyPct.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="metric-chip-muted">-</span>
                      )}
                    </td>
                    <td className="num">{row.paidSpend > 0 ? `${row.platformRoas.toFixed(2)}x` : '-'}</td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {row.paidSpend > 0 ? `${row.verifiedRoas.toFixed(2)}x` : '-'}
                    </td>
                    <td className="num">{formatNumber(row.newCustomerOrders)}</td>
                    <td className="num">{row.ncac > 0 ? formatCurrency(row.ncac) : <span className="metric-chip-muted">-</span>}</td>
                  </tr>
                ))}
                {(summary?.byChannel || []).length === 0 && (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 32 }}>
                      No channel attribution rows found for this date window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tableTab === 'campaigns' && (
          <div className="table-wrap">
            <table className="data-table-pro">
              <thead>
                <tr>
                  <th scope="col">Campaign / UTM Campaign</th>
                  <th scope="col">Channel</th>
                  <th scope="col" className="num">Paid Spend</th>
                  <th scope="col" className="num">Platform Rev</th>
                  <th scope="col" className="num">Verified Rev</th>
                  <th scope="col" className="num">Orders (New)</th>
                  <th scope="col" className="num">Verified ROAS</th>
                  <th scope="col" className="num">Verified CPA</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.byCampaign || []).map((row) => (
                  <tr key={`${row.channel}-${row.campaign}`}>
                    <td style={{ fontWeight: 600 }}>{row.campaign}</td>
                    <td>
                      <span className="badge badge-neutral">{row.channel}</span>
                    </td>
                    <td className="num">{formatCurrency(row.paidSpend)}</td>
                    <td className="num">{formatCurrency(row.platformReportedRevenue)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(row.verifiedRevenue)}</td>
                    <td className="num">
                      {formatNumber(row.verifiedOrders)} ({formatNumber(row.newCustomerOrders)})
                    </td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {row.paidSpend > 0 ? `${row.verifiedRoas.toFixed(2)}x` : '-'}
                    </td>
                    <td className="num">{row.verifiedCpa > 0 ? formatCurrency(row.verifiedCpa) : '-'}</td>
                  </tr>
                ))}
                {(summary?.byCampaign || []).length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 32 }}>
                      No campaign-level UTM or paid rows found for this date window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tableTab === 'fatigue' && (
          <div>
            <div style={{ padding: '12px 20px', fontSize: 12.5, color: 'var(--taupe)', borderBottom: '1px solid var(--border-subtle)' }}>
              Comparing recent window ({fatigue?.dateRange.recentFrom} → {fatigue?.dateRange.recentTo}) against prior
              window ({fatigue?.dateRange.priorFrom} → {fatigue?.dateRange.priorTo}) across active paid creatives.
            </div>
            <div className="table-wrap">
              <table className="data-table-pro">
                <thead>
                  <tr>
                    <th scope="col">Status</th>
                    <th scope="col">Ad / Creative</th>
                    <th scope="col">Platform</th>
                    <th scope="col" className="num">Recent Spend</th>
                    <th scope="col" className="num">Frequency</th>
                    <th scope="col" className="num">CTR Trend</th>
                    <th scope="col" className="num">CPM Trend</th>
                    <th scope="col">Diagnostics</th>
                  </tr>
                </thead>
                <tbody>
                  {(fatigue?.items || []).map((item) => {
                    const badgeClass =
                      item.status === 'fatigued'
                        ? 'badge-err'
                        : item.status === 'watch'
                          ? 'badge-warn'
                          : 'badge-ok';
                    return (
                      <tr key={`${item.source}-${item.accountId}-${item.adId}`}>
                        <td>
                          <span className={`badge ${badgeClass}`} style={{ textTransform: 'uppercase' }}>
                            {item.status} ({item.fatigueScore})
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{item.adName}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--taupe)' }}>{item.campaign}</div>
                        </td>
                        <td><span className="badge badge-neutral">{item.source}</span></td>
                        <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(item.recentSpend)}</td>
                        <td className="num">
                          {item.recentFrequency > 0 ? `${item.recentFrequency.toFixed(2)}x` : '-'}
                        </td>
                        <td className="num">
                          <div>{item.recentCtr.toFixed(2)}%</div>
                          {item.ctrChangePct !== null && (
                            <div style={{ fontSize: 11, color: item.ctrChangePct <= -20 ? '#C43B2E' : 'var(--taupe)' }}>
                              {item.ctrChangePct > 0 ? '+' : ''}
                              {item.ctrChangePct.toFixed(1)}%
                            </div>
                          )}
                        </td>
                        <td className="num">
                          <div>{formatCurrency(item.recentCpm)}</div>
                          {item.cpmChangePct !== null && (
                            <div style={{ fontSize: 11, color: item.cpmChangePct >= 20 ? '#C43B2E' : 'var(--taupe)' }}>
                              {item.cpmChangePct > 0 ? '+' : ''}
                              {item.cpmChangePct.toFixed(1)}%
                            </div>
                          )}
                        </td>
                        <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                          {item.reasons.length > 0 ? item.reasons.join(' · ') : 'Performing within healthy bounds'}
                        </td>
                      </tr>
                    );
                  })}
                  {(fatigue?.items || []).length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 32 }}>
                        No active paid creatives met the minimum spend threshold in this date window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tableTab === 'surveys' && (
          <div>
            <div className="table-wrap">
              <table className="data-table-pro">
                <thead>
                  <tr>
                    <th scope="col">Self-Reported Channel (HDYHAU)</th>
                    <th scope="col" className="num">Responses</th>
                    <th scope="col" className="num">Share %</th>
                    <th scope="col" className="num">New Customers</th>
                    <th scope="col" className="num">Attributed Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary?.surveyAttribution?.byChannel || []).map((row) => (
                    <tr key={row.channel}>
                      <td style={{ fontWeight: 600 }}>{row.channel}</td>
                      <td className="num">{formatNumber(row.responses)}</td>
                      <td className="num">{row.sharePct.toFixed(1)}%</td>
                      <td className="num">{formatNumber(row.newCustomerResponses)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(row.attributedRevenue)}</td>
                    </tr>
                  ))}
                  {(summary?.surveyAttribution?.byChannel || []).length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 28 }}>
                        No post-purchase survey responses recorded yet. Point Fairing, KnoCommerce, Typeform, or Zapier
                        to <code>POST /api/v1/surveys/ingest</code> or log a test response below.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="panel-body-rich" style={{ borderTop: '1px solid var(--border-subtle)', background: '#FBF1E759' }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                Webhook Endpoint (Fairing · KnoCommerce · Typeform · Shopify Checkout)
              </div>
              <code className="mono" style={{ display: 'block', fontSize: 11.5, wordBreak: 'break-all', color: 'var(--ink-secondary)', marginBottom: 12 }}>
                POST {window.location.origin}/api/v1/surveys/ingest · Header: Authorization: Bearer YOUR_WRITE_KEY ·
                Body: {`{"client_name":"Client","order_id":"1001","answer":"Heard on a podcast"}`}
              </code>
              <form
                onSubmit={(e) => void handleTestSurveySubmit(e)}
                style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
              >
                <input
                  className="input"
                  placeholder='Log response (e.g. "Saw a TikTok creator" or "Podcast")'
                  value={surveyAnswer}
                  onChange={(e) => setSurveyAnswer(e.target.value)}
                  style={{ flex: 1, minWidth: 240 }}
                />
                <input
                  className="input"
                  type="number"
                  step="0.01"
                  placeholder="Order $ (optional)"
                  value={surveyRevenue}
                  onChange={(e) => setSurveyRevenue(e.target.value)}
                  style={{ width: 155 }}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={submittingSurvey}>
                  {submittingSurvey ? 'Saving...' : 'Log Response'}
                </button>
              </form>
            </div>
          </div>
        )}

        {tableTab === 'anomalies' && (
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                padding: '14px 20px',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ fontSize: 12.5, color: 'var(--taupe)' }}>
                Evaluated day: <strong style={{ color: 'var(--ink-primary)' }}>{anomalies?.evaluatedDate || '-'}</strong> vs. 14d baseline (
                {anomalies?.baselineRange.from} → {anomalies?.baselineRange.to})
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleSendDigest()}
                disabled={sendingDigest}
              >
                <Send size={13} /> {sendingDigest ? 'Sending...' : 'Send Slack / Discord Digest'}
              </button>
            </div>

            <div className="table-wrap">
              <table className="data-table-pro">
                <thead>
                  <tr>
                    <th scope="col">Severity</th>
                    <th scope="col">Client</th>
                    <th scope="col">Alert</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {(anomalies?.anomalies || []).map((a) => {
                    const badgeClass =
                      a.severity === 'critical'
                        ? 'badge-err'
                        : a.severity === 'warning'
                          ? 'badge-warn'
                          : 'badge-neutral';
                    return (
                      <tr key={a.id}>
                        <td>
                          <span className={`badge ${badgeClass}`} style={{ textTransform: 'uppercase' }}>
                            {a.severity}
                          </span>
                        </td>
                        <td style={{ fontWeight: 600 }}>{a.clientName}</td>
                        <td style={{ fontWeight: 600 }}>{a.title}</td>
                        <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{a.detail}</td>
                      </tr>
                    );
                  })}
                  {(anomalies?.anomalies || []).length === 0 && (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 28 }}>
                        No spend, CPA, ROAS, or zero-spend anomalies detected on {anomalies?.evaluatedDate || 'the latest day'}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {(anomalies?.pacingByClient || []).length > 0 && (
              <div style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <div style={{ padding: '14px 20px 8px', fontSize: 13, fontWeight: 600 }}>
                  Month-to-Date Spend Pacing by Client
                </div>
                <div className="table-wrap">
                  <table className="data-table-pro">
                    <thead>
                      <tr>
                        <th scope="col">Client</th>
                        <th scope="col" className="num">MTD Spend</th>
                        <th scope="col" className="num">Projected Month</th>
                        <th scope="col" className="num">Prior Month</th>
                        <th scope="col" className="num">vs. Prior Month</th>
                        <th scope="col" className="num">MTD Verified Rev</th>
                        <th scope="col" className="num">MTD MER</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(anomalies?.pacingByClient || []).map((p) => (
                        <tr key={p.clientName}>
                          <td style={{ fontWeight: 600 }}>{p.clientName}</td>
                          <td className="num">{formatCurrency(p.mtdSpend)}</td>
                          <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(p.projectedMonthSpend)}</td>
                          <td className="num">{formatCurrency(p.priorMonthSpend)}</td>
                          <td className="num">
                            {p.vsPriorMonthPct !== null
                              ? `${p.vsPriorMonthPct > 0 ? '+' : ''}${p.vsPriorMonthPct.toFixed(1)}%`
                              : '-'}
                          </td>
                          <td className="num">{formatCurrency(p.mtdVerifiedRevenue)}</td>
                          <td className="num" style={{ fontWeight: 600 }}>
                            {p.mtdMer > 0 ? `${p.mtdMer.toFixed(2)}x` : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
