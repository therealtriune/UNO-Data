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
    return <span style={{ fontSize: 11, color: 'var(--taupe)', fontWeight: 600 }}>0% vs prior</span>;
  }
  const positive = pct > 0;
  const good = invertGood ? !positive : positive;
  const color = good ? '#15803D' : '#DC2626';
  return (
    <span style={{ fontSize: 11, color, fontWeight: 600 }}>
      {positive ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}% vs prior
    </span>
  );
}

const AttributionTrendChart: React.FC<{ data: AttributionSummaryData['byDate'] }> = ({ data }) => {
  const width = 880;
  const height = 220;
  const padL = 56;
  const padR = 18;
  const padT = 16;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxVal = useMemo(() => {
    let m = 1;
    for (const d of data) {
      m = Math.max(m, d.verifiedRevenue, d.platformReportedRevenue, d.paidSpend);
    }
    return m * 1.1;
  }, [data]);

  if (data.length === 0) {
    return (
      <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--taupe)', fontSize: 13 }}>
        No daily paid spend or commerce order telemetry in this date window yet.
      </div>
    );
  }

  const xFor = (idx: number) =>
    data.length <= 1 ? padL + innerW / 2 : padL + (idx / (data.length - 1)) * innerW;
  const yFor = (val: number) => padT + innerH - (val / maxVal) * innerH;

  const linePath = (getter: (d: AttributionSummaryData['byDate'][number]) => number) =>
    data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(getter(d)).toFixed(1)}`).join(' ');

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = Math.max(1, Math.ceil(data.length / 7));

  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {gridTicks.map((t) => {
          const y = padT + innerH * (1 - t);
          const v = maxVal * t;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E8DCD0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#6E625B">
                ${v >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v)}
              </text>
            </g>
          );
        })}

        <path d={linePath((d) => d.verifiedRevenue)} fill="none" stroke="#15803D" strokeWidth="2.5" />
        <path
          d={linePath((d) => d.platformReportedRevenue)}
          fill="none"
          stroke="#FA6F61"
          strokeWidth="2"
          strokeDasharray="5 4"
        />
        <path d={linePath((d) => d.paidSpend)} fill="none" stroke="#1F2937" strokeWidth="2" />

        {data.map((d, i) =>
          i % labelStep === 0 || i === data.length - 1 ? (
            <text
              key={d.date}
              x={xFor(i)}
              y={height - 8}
              textAnchor="middle"
              fontSize="10"
              fill="#6E625B"
            >
              {d.date.slice(5)}
            </text>
          ) : null
        )}
      </svg>
      <div style={{ display: 'flex', gap: 18, justifyContent: 'center', marginTop: 6, fontSize: 12, color: 'var(--taupe)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 3, background: '#15803D', display: 'inline-block' }} />
          Verified Commerce Revenue
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 3, background: '#FA6F61', display: 'inline-block' }} />
          Platform-Reported Revenue
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, height: 3, background: '#1F2937', display: 'inline-block' }} />
          Paid Ad Spend
        </span>
      </div>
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
      onToast(err instanceof Error ? err.message : 'Failed to load Attribution Lite data', 'error');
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Filter Toolbar */}
      <div
        className="card"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '14px 18px',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <select
            className="input"
            aria-label="Date range"
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value)}
            style={{ width: 'auto', minWidth: 145 }}
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <select
            className="input"
            aria-label="Client filter"
            value={selectedClient}
            onChange={(e) => setSelectedClient(e.target.value)}
            style={{ width: 'auto', minWidth: 165 }}
          >
            <option value="all">All Clients</option>
            {availableClients.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            className="input"
            aria-label="Reporting currency"
            value={reportingCurrency}
            onChange={(e) => setReportingCurrency(e.target.value)}
            style={{ width: 'auto', minWidth: 135 }}
          >
            <option value="">Auto Currency ({summary?.currency.reportingCurrency || 'USD'})</option>
            <option value="USD">USD ($)</option>
            <option value="EUR">EUR (€)</option>
            <option value="GBP">GBP (£)</option>
            <option value="CAD">CAD ($)</option>
            <option value="AUD">AUD ($)</option>
          </select>

          {summary?.revenueSource === 'commerce_orders' && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 12,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(21, 128, 61, 0.1)',
                color: '#15803D',
                fontWeight: 600,
              }}
            >
              <ShieldCheck size={13} /> First-Party Order Telemetry Active
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleDownloadMmmCsv}
            title="Download wide-format weekly CSV ready for Google Meridian or Meta Robyn"
          >
            <Download size={14} /> Export MMM CSV
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw size={14} /> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Empty Commerce Guidance */}
      {summary && summary.revenueSource === 'none' && (
        <div
          className="card"
          style={{
            borderColor: '#F59E0B',
            background: '#FFFBEB',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={18} color="#B45309" />
            <div style={{ fontSize: 13, color: '#78350F' }}>
              <strong>Connect Shopify, WooCommerce, or Stripe</strong> (or load Sandbox Demo Mode) to unlock Verified
              MER, nCAC, New vs. Returning splits, and Platform Over-Reporting reconciliation.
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
        <div className="card kpi-card">
          <div className="kpi-label">Blended MER</div>
          <div className="kpi-value">{k ? `${formatDecimal(k.mer, 2)}x` : '—'}</div>
          <div className="kpi-sub">
            {renderDelta(d?.merPct)}
            <span style={{ marginLeft: 6, color: 'var(--taupe)', fontSize: 11 }}>
              Verified Rev / Paid Spend
            </span>
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">aMER (New-Customer)</div>
          <div className="kpi-value">{k ? `${formatDecimal(k.amer, 2)}x` : '—'}</div>
          <div className="kpi-sub">
            {renderDelta(d?.amerPct)}
            <span style={{ marginLeft: 6, color: 'var(--taupe)', fontSize: 11 }}>
              {k ? `${formatCurrency(k.newCustomerRevenue)} new rev` : ''}
            </span>
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">nCAC (New-Customer CAC)</div>
          <div className="kpi-value">{k && k.ncac > 0 ? formatCurrency(k.ncac) : '—'}</div>
          <div className="kpi-sub">
            {renderDelta(d?.ncacPct, true)}
            <span style={{ marginLeft: 6, color: 'var(--taupe)', fontSize: 11 }}>
              {k ? `${formatNumber(k.newCustomerOrders)} new (${k.newCustomerPct}%)` : ''}
            </span>
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">Verified Commerce Revenue</div>
          <div className="kpi-value">{k ? formatCurrency(k.verifiedRevenue) : '—'}</div>
          <div className="kpi-sub">
            {renderDelta(d?.verifiedRevenuePct)}
            <span style={{ marginLeft: 6, color: 'var(--taupe)', fontSize: 11 }}>
              {k ? `${formatNumber(k.totalOrders)} orders · AOV ${formatCurrency(k.aov)}` : ''}
            </span>
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">Platform Over-Reporting Gap</div>
          <div
            className="kpi-value"
            style={{
              color:
                k && k.overReportingPct !== null && k.overReportingPct > 15
                  ? '#DC2626'
                  : 'var(--ink)',
            }}
          >
            {k && k.overReportingPct !== null
              ? `${k.overReportingPct > 0 ? '+' : ''}${k.overReportingPct.toFixed(1)}%`
              : '—'}
          </div>
          <div className="kpi-sub" style={{ fontSize: 11, color: 'var(--taupe)' }}>
            {k
              ? `Platforms claim ${formatCurrency(k.platformReportedRevenue)} (${formatDecimal(k.platformRoas, 2)}x ROAS)`
              : ''}
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">Creative Fatigue Risk</div>
          <div
            className="kpi-value"
            style={{ color: (fatigue?.summary.fatiguedCount || 0) > 0 ? '#DC2626' : '#15803D' }}
          >
            {fatigue ? `${fatigue.summary.fatiguedCount} Fatigued` : '—'}
          </div>
          <div className="kpi-sub" style={{ fontSize: 11, color: 'var(--taupe)' }}>
            {fatigue
              ? `${fatigue.summary.watchCount} watch · ${formatCurrency(fatigue.summary.spendAtRisk)} recent spend at risk`
              : ''}
          </div>
        </div>
      </div>

      {/* Daily Trend Chart */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
              <TrendingUp size={16} /> Verified Revenue vs. Platform-Reported Revenue &amp; Paid Spend
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--taupe)' }}>
              {summary?.dateRange.from} → {summary?.dateRange.to} ({summary?.currency.reportingCurrency || 'USD'}
              {summary?.currency.fxApplied ? ' · FX Normalized' : ''})
            </p>
          </div>
        </div>
        <AttributionTrendChart data={summary?.byDate || []} />
      </div>

      {/* Interactive Tabs: Channel Reconciliation | Campaign UTMs | Creative Fatigue Radar */}
      <div className="card">
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn btn-sm ${tableTab === 'channels' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTableTab('channels')}
          >
            <Target size={14} /> Channel Reconciliation ({summary?.byChannel.length || 0})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tableTab === 'campaigns' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTableTab('campaigns')}
          >
            Campaign UTM Matching ({summary?.byCampaign.length || 0})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tableTab === 'surveys' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTableTab('surveys')}
          >
            <MessageSquare size={14} /> Self-Reported HDYHAU ({summary?.surveyAttribution?.totalResponses || 0})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tableTab === 'fatigue' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTableTab('fatigue')}
          >
            <Flame size={14} /> Creative Fatigue Radar ({fatigue?.summary.fatiguedCount || 0} critical)
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tableTab === 'anomalies' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTableTab('anomalies')}
          >
            <Bell size={14} /> Anomalies &amp; Pacing ({anomalies?.summary.totalCount || 0})
          </button>
        </div>

        {tableTab === 'channels' && (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th style={{ textAlign: 'right' }}>Paid Spend</th>
                  <th style={{ textAlign: 'right' }}>Platform Rev</th>
                  <th style={{ textAlign: 'right' }}>Verified UTM/Click Rev</th>
                  <th style={{ textAlign: 'right' }}>Over-Report Gap</th>
                  <th style={{ textAlign: 'right' }}>Platform ROAS</th>
                  <th style={{ textAlign: 'right' }}>Verified ROAS</th>
                  <th style={{ textAlign: 'right' }}>New Orders</th>
                  <th style={{ textAlign: 'right' }}>nCAC</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.byChannel || []).map((row) => (
                  <tr key={row.channel}>
                    <td style={{ fontWeight: 600 }}>{row.channel}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(row.paidSpend)}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(row.platformReportedRevenue)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(row.verifiedRevenue)}</td>
                    <td
                      style={{
                        textAlign: 'right',
                        color:
                          row.roasDiscrepancyPct !== null && row.roasDiscrepancyPct > 20
                            ? '#DC2626'
                            : 'var(--taupe)',
                      }}
                    >
                      {row.roasDiscrepancyPct !== null
                        ? `${row.roasDiscrepancyPct > 0 ? '+' : ''}${row.roasDiscrepancyPct.toFixed(1)}%`
                        : '—'}
                    </td>
                    <td style={{ textAlign: 'right' }}>{row.paidSpend > 0 ? `${row.platformRoas.toFixed(2)}x` : '—'}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {row.paidSpend > 0 ? `${row.verifiedRoas.toFixed(2)}x` : '—'}
                    </td>
                    <td style={{ textAlign: 'right' }}>{formatNumber(row.newCustomerOrders)}</td>
                    <td style={{ textAlign: 'right' }}>{row.ncac > 0 ? formatCurrency(row.ncac) : '—'}</td>
                  </tr>
                ))}
                {(summary?.byChannel || []).length === 0 && (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 24 }}>
                      No channel attribution rows found for this date window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tableTab === 'campaigns' && (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Campaign / UTM Campaign</th>
                  <th>Channel</th>
                  <th style={{ textAlign: 'right' }}>Paid Spend</th>
                  <th style={{ textAlign: 'right' }}>Platform Rev</th>
                  <th style={{ textAlign: 'right' }}>Verified Rev</th>
                  <th style={{ textAlign: 'right' }}>Orders (New)</th>
                  <th style={{ textAlign: 'right' }}>Verified ROAS</th>
                  <th style={{ textAlign: 'right' }}>Verified CPA</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.byCampaign || []).map((row) => (
                  <tr key={`${row.channel}-${row.campaign}`}>
                    <td style={{ fontWeight: 600 }}>{row.campaign}</td>
                    <td>{row.channel}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(row.paidSpend)}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(row.platformReportedRevenue)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(row.verifiedRevenue)}</td>
                    <td style={{ textAlign: 'right' }}>
                      {formatNumber(row.verifiedOrders)} ({formatNumber(row.newCustomerOrders)})
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {row.paidSpend > 0 ? `${row.verifiedRoas.toFixed(2)}x` : '—'}
                    </td>
                    <td style={{ textAlign: 'right' }}>{row.verifiedCpa > 0 ? formatCurrency(row.verifiedCpa) : '—'}</td>
                  </tr>
                ))}
                {(summary?.byCampaign || []).length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 24 }}>
                      No campaign-level UTM or paid rows found for this date window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tableTab === 'fatigue' && (
          <div style={{ overflowX: 'auto' }}>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--taupe)' }}>
              Comparing recent window ({fatigue?.dateRange.recentFrom} → {fatigue?.dateRange.recentTo}) against prior
              window ({fatigue?.dateRange.priorFrom} → {fatigue?.dateRange.priorTo}) across active paid creatives.
            </p>
            <table className="table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Ad / Creative</th>
                  <th>Platform</th>
                  <th style={{ textAlign: 'right' }}>Recent Spend</th>
                  <th style={{ textAlign: 'right' }}>Frequency</th>
                  <th style={{ textAlign: 'right' }}>CTR Trend</th>
                  <th style={{ textAlign: 'right' }}>CPM Trend</th>
                  <th>Diagnostics</th>
                </tr>
              </thead>
              <tbody>
                {(fatigue?.items || []).map((item) => {
                  const badgeStyle =
                    item.status === 'fatigued'
                      ? { background: '#FEE2E2', color: '#B91C1C' }
                      : item.status === 'watch'
                      ? { background: '#FEF3C7', color: '#B45309' }
                      : { background: '#DCFCE7', color: '#15803D' };
                  return (
                    <tr key={`${item.source}-${item.accountId}-${item.adId}`}>
                      <td>
                        <span
                          style={{
                            ...badgeStyle,
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '3px 8px',
                            borderRadius: 999,
                            textTransform: 'uppercase',
                          }}
                        >
                          {item.status} ({item.fatigueScore})
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.adName}</div>
                        <div style={{ fontSize: 11, color: 'var(--taupe)' }}>{item.campaign}</div>
                      </td>
                      <td>{item.source}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(item.recentSpend)}</td>
                      <td style={{ textAlign: 'right' }}>
                        {item.recentFrequency > 0 ? `${item.recentFrequency.toFixed(2)}x` : '—'}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {item.recentCtr.toFixed(2)}%
                        {item.ctrChangePct !== null && (
                          <div style={{ fontSize: 11, color: item.ctrChangePct <= -20 ? '#DC2626' : 'var(--taupe)' }}>
                            {item.ctrChangePct > 0 ? '+' : ''}
                            {item.ctrChangePct.toFixed(1)}%
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {formatCurrency(item.recentCpm)}
                        {item.cpmChangePct !== null && (
                          <div style={{ fontSize: 11, color: item.cpmChangePct >= 20 ? '#DC2626' : 'var(--taupe)' }}>
                            {item.cpmChangePct > 0 ? '+' : ''}
                            {item.cpmChangePct.toFixed(1)}%
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--taupe)' }}>
                        {item.reasons.length > 0 ? item.reasons.join(' · ') : 'Performing within healthy bounds'}
                      </td>
                    </tr>
                  );
                })}
                {(fatigue?.items || []).length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 24 }}>
                      No active paid creatives met the minimum spend threshold in this date window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tableTab === 'surveys' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Self-Reported Channel (HDYHAU)</th>
                    <th style={{ textAlign: 'right' }}>Responses</th>
                    <th style={{ textAlign: 'right' }}>Share %</th>
                    <th style={{ textAlign: 'right' }}>New Customers</th>
                    <th style={{ textAlign: 'right' }}>Attributed Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {(summary?.surveyAttribution?.byChannel || []).map((row) => (
                    <tr key={row.channel}>
                      <td style={{ fontWeight: 600 }}>{row.channel}</td>
                      <td style={{ textAlign: 'right' }}>{formatNumber(row.responses)}</td>
                      <td style={{ textAlign: 'right' }}>{row.sharePct.toFixed(1)}%</td>
                      <td style={{ textAlign: 'right' }}>{formatNumber(row.newCustomerResponses)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(row.attributedRevenue)}</td>
                    </tr>
                  ))}
                  {(summary?.surveyAttribution?.byChannel || []).length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 20 }}>
                        No post-purchase survey responses recorded yet. Point Fairing, KnoCommerce, Typeform, or Zapier
                        to <code>POST /api/v1/surveys/ingest</code> or log a test response below.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div
              style={{
                background: 'var(--surface-soft, #FAF5EE)',
                border: '1px solid var(--border)',
                borderRadius: 10,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                Webhook Endpoint (Fairing · KnoCommerce · Typeform · Shopify Checkout)
              </div>
              <code style={{ fontSize: 12, wordBreak: 'break-all', color: 'var(--ink)' }}>
                POST {window.location.origin}/api/v1/surveys/ingest · Header: Authorization: Bearer YOUR_WRITE_KEY ·
                Body: {`{"client_name":"Client","order_id":"1001","answer":"Heard on a podcast"}`}
              </code>
              <form
                onSubmit={(e) => void handleTestSurveySubmit(e)}
                style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
              >
                <input
                  className="input"
                  placeholder='Log response (e.g. "Saw a TikTok creator" or "Joe Rogan podcast")'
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
                  style={{ width: 150 }}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={submittingSurvey}>
                  {submittingSurvey ? 'Saving…' : 'Log Response'}
                </button>
              </form>
            </div>
          </div>
        )}

        {tableTab === 'anomalies' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--taupe)' }}>
                Evaluated day: <strong>{anomalies?.evaluatedDate || '—'}</strong> vs. 14d baseline (
                {anomalies?.baselineRange.from} → {anomalies?.baselineRange.to})
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleSendDigest()}
                disabled={sendingDigest}
              >
                <Send size={13} /> {sendingDigest ? 'Sending…' : 'Send Slack / Discord Digest'}
              </button>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Client</th>
                    <th>Alert</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {(anomalies?.anomalies || []).map((a) => {
                    const pill =
                      a.severity === 'critical'
                        ? { background: '#FEE2E2', color: '#B91C1C' }
                        : a.severity === 'warning'
                        ? { background: '#FEF3C7', color: '#B45309' }
                        : { background: '#E0F2FE', color: '#0369A1' };
                    return (
                      <tr key={a.id}>
                        <td>
                          <span
                            style={{
                              ...pill,
                              fontSize: 11,
                              fontWeight: 700,
                              padding: '3px 8px',
                              borderRadius: 999,
                              textTransform: 'uppercase',
                            }}
                          >
                            {a.severity}
                          </span>
                        </td>
                        <td style={{ fontWeight: 600 }}>{a.clientName}</td>
                        <td style={{ fontWeight: 600 }}>{a.title}</td>
                        <td style={{ fontSize: 12, color: 'var(--taupe)' }}>{a.detail}</td>
                      </tr>
                    );
                  })}
                  {(anomalies?.anomalies || []).length === 0 && (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', color: 'var(--taupe)', padding: 20 }}>
                        No spend, CPA, ROAS, or zero-spend anomalies detected on {anomalies?.evaluatedDate || 'the latest day'}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {(anomalies?.pacingByClient || []).length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>Month-to-Date Spend Pacing by Client</h4>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th style={{ textAlign: 'right' }}>MTD Spend</th>
                      <th style={{ textAlign: 'right' }}>Projected Month</th>
                      <th style={{ textAlign: 'right' }}>Prior Month</th>
                      <th style={{ textAlign: 'right' }}>vs. Prior Month</th>
                      <th style={{ textAlign: 'right' }}>MTD Verified Rev</th>
                      <th style={{ textAlign: 'right' }}>MTD MER</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(anomalies?.pacingByClient || []).map((p) => (
                      <tr key={p.clientName}>
                        <td style={{ fontWeight: 600 }}>{p.clientName}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(p.mtdSpend)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrency(p.projectedMonthSpend)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(p.priorMonthSpend)}</td>
                        <td style={{ textAlign: 'right' }}>
                          {p.vsPriorMonthPct !== null
                            ? `${p.vsPriorMonthPct > 0 ? '+' : ''}${p.vsPriorMonthPct.toFixed(1)}%`
                            : '—'}
                        </td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(p.mtdVerifiedRevenue)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>
                          {p.mtdMer > 0 ? `${p.mtdMer.toFixed(2)}x` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
