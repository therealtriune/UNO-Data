import React, { useMemo, useState } from 'react';
import { Copy, GripVertical, Pencil, Trash2 } from 'lucide-react';
import {
  DASHBOARD_METRIC_MAP,
  type DashboardTheme,
  type DashboardWidget,
  type WidgetQueryResult,
} from '../../shared/dashboards';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { formatCurrency, formatDecimal, formatNumber } from '../api';

interface Props {
  widget: DashboardWidget;
  result?: WidgetQueryResult;
  loading?: boolean;
  theme: DashboardTheme;
  editable?: boolean;
  onEdit?: (widget: DashboardWidget) => void;
  onDuplicate?: (widget: DashboardWidget) => void;
  onDelete?: (widgetId: string) => void;
  onResizeWidth?: (widgetId: string, colSpan: DashboardWidget['colSpan']) => void;
  onDragStart?: (widgetId: string) => void;
  onDragOver?: (e: React.DragEvent, widgetId: string) => void;
  onDrop?: (widgetId: string) => void;
  isDragTarget?: boolean;
}

export function formatMetricValue(metricId: string, value: number): string {
  const spec = DASHBOARD_METRIC_MAP[metricId];
  const v = Number.isFinite(value) ? value : 0;
  if (!spec) return formatNumber(v);
  switch (spec.format) {
    case 'currency':
      return formatCurrency(v);
    case 'percent':
      return `${formatDecimal(v, 2)}%`;
    case 'ratio':
      return `${formatDecimal(v, 2)}x`;
    case 'decimal':
      return formatDecimal(v, 2);
    default:
      return formatNumber(v);
  }
}

function formatCompact(metricId: string, v: number): string {
  const spec = DASHBOARD_METRIC_MAP[metricId];
  const prefix = spec?.format === 'currency' ? '$' : '';
  const suffix = spec?.format === 'percent' ? '%' : spec?.format === 'ratio' ? 'x' : '';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${prefix}${(v / 1_000_000).toFixed(1)}M${suffix}`;
  if (abs >= 1000) return `${prefix}${(v / 1000).toFixed(abs >= 10_000 ? 0 : 1)}k${suffix}`;
  return `${prefix}${Number.isInteger(v) ? v : v.toFixed(1)}${suffix}`;
}

function humanizeDimension(dimKey: string, rawVal: unknown): string {
  const s = String(rawVal ?? '').trim();
  if (!s) return '(none)';
  if (dimKey === 'source' && s in CONNECTOR_DEFINITIONS) {
    return CONNECTOR_DEFINITIONS[s as keyof typeof CONNECTOR_DEFINITIONS].name;
  }
  return s;
}

function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

const WIDTH_CYCLE: Array<DashboardWidget['colSpan']> = [3, 4, 6, 8, 9, 12];

export const DashboardWidgetCard: React.FC<Props> = ({
  widget,
  result,
  loading,
  theme,
  editable,
  onEdit,
  onDuplicate,
  onDelete,
  onResizeWidth,
  onDragStart,
  onDragOver,
  onDrop,
  isDragTarget,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const metrics = widget.config.metrics?.length ? widget.config.metrics : ['spend'];
  const primaryMetric = metrics[0];
  const secondaryMetric = metrics[1];
  const palette = theme.palette?.length ? theme.palette : ['#1F6B5C', '#FA6F61', '#D97706', '#2563EB', '#7C3AED', '#0D9488'];

  const cardShadow =
    theme.cardStyle === 'elevated'
      ? '0 4px 18px rgba(0, 0, 0, 0.07)'
      : theme.cardStyle === 'minimal'
      ? 'none'
      : '0 1px 3px rgba(0, 0, 0, 0.04)';

  const minHeight =
    widget.type === 'kpi'
      ? widget.height === 'lg'
        ? 190
        : widget.height === 'md'
        ? 156
        : 132
      : widget.type === 'text'
      ? 96
      : widget.height === 'lg'
      ? 360
      : widget.height === 'sm'
      ? 220
      : 280;

  const nextWidth = () => {
    const idx = WIDTH_CYCLE.indexOf(widget.colSpan);
    return WIDTH_CYCLE[(idx + 1) % WIDTH_CYCLE.length];
  };

  // --- KPI Widget ---
  const renderKpi = () => {
    const val = result?.totals?.[primaryMetric] ?? 0;
    const prev = result?.previousTotals?.[primaryMetric];
    const spec = DASHBOARD_METRIC_MAP[primaryMetric];

    let deltaLabel: string | null = null;
    let deltaPositive = true;
    if (widget.config.showDelta && prev !== undefined) {
      if (prev === 0 && val === 0) {
        deltaLabel = '0%';
      } else if (prev === 0) {
        deltaLabel = 'New';
        deltaPositive = !spec?.invertDelta;
      } else {
        const pct = ((val - prev) / Math.abs(prev)) * 100;
        const isUp = pct >= 0;
        deltaPositive = spec?.invertDelta ? !isUp : isUp;
        deltaLabel = `${isUp ? '▲' : '▼'} ${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`;
      }
    }

    const spark = result?.sparkline || [];
    let sparkPath = '';
    let sparkArea = '';
    if (widget.config.showSparkline && spark.length > 1) {
      const W = 220;
      const H = 40;
      const vals = spark.map((p) => p.value);
      const maxV = Math.max(...vals, 1);
      const minV = Math.min(...vals, 0);
      const span = Math.max(maxV - minV, 1e-6);
      const pts = spark.map((p, i) => ({
        x: (i / (spark.length - 1)) * W,
        y: H - 4 - ((p.value - minV) / span) * (H - 8),
      }));
      sparkPath = smoothPath(pts);
      sparkArea = `${sparkPath} L ${W} ${H} L 0 ${H} Z`;
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flex: 1, gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div
            style={{
              fontSize: 30,
              fontWeight: 700,
              letterSpacing: '-0.025em',
              lineHeight: 1.1,
              color: theme.textPrimary,
            }}
          >
            {formatMetricValue(primaryMetric, val)}
          </div>
          {deltaLabel && (
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                padding: '3px 8px',
                borderRadius: 999,
                background: deltaPositive ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                color: deltaPositive ? '#059669' : '#DC2626',
                whiteSpace: 'nowrap',
              }}
            >
              {deltaLabel}
            </span>
          )}
        </div>
        {sparkPath ? (
          <svg viewBox="0 0 220 40" style={{ width: '100%', height: 38, display: 'block' }} preserveAspectRatio="none">
            <path d={sparkArea} fill={theme.accentSecondary} opacity="0.12" />
            <path d={sparkPath} fill="none" stroke={theme.accentSecondary} strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        ) : (
          <div style={{ fontSize: 12, color: theme.textMuted }}>
            {spec?.label || primaryMetric}
            {secondaryMetric && result?.totals?.[secondaryMetric] !== undefined
              ? ` · ${DASHBOARD_METRIC_MAP[secondaryMetric]?.label || secondaryMetric}: ${formatMetricValue(
                  secondaryMetric,
                  result.totals[secondaryMetric]
                )}`
              : ''}
          </div>
        )}
      </div>
    );
  };

  // --- Line / Area Chart ---
  const renderLine = () => {
    const rows = result?.rows || [];
    if (rows.length === 0) {
      return <div className="studio-widget-empty" style={{ color: theme.textMuted }}>No time-series data for this range.</div>;
    }

    const W = 720;
    const H = widget.height === 'lg' ? 270 : widget.height === 'sm' ? 165 : 215;
    const padL = 54;
    const padR = secondaryMetric ? 54 : 18;
    const padT = 16;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const pVals = rows.map((r) => Number(r[primaryMetric] || 0));
    const sVals = secondaryMetric ? rows.map((r) => Number(r[secondaryMetric] || 0)) : [];
    const maxP = Math.max(...pVals, 1) * 1.12;
    const maxS = Math.max(...sVals, 1) * 1.12;

    const xOf = (i: number) => padL + (rows.length === 1 ? plotW / 2 : (i / (rows.length - 1)) * plotW);
    const yP = (v: number) => padT + plotH - (v / maxP) * plotH;
    const yS = (v: number) => padT + plotH - (v / maxS) * plotH;

    const pPts = rows.map((r, i) => ({ x: xOf(i), y: yP(Number(r[primaryMetric] || 0)) }));
    const sPts = secondaryMetric ? rows.map((r, i) => ({ x: xOf(i), y: yS(Number(r[secondaryMetric] || 0)) })) : [];

    const pLine = smoothPath(pPts);
    const pArea =
      pPts.length > 0
        ? `${pLine} L ${pPts[pPts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pPts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
        : '';
    const sLine = sPts.length > 0 ? smoothPath(sPts) : '';

    const c1 = palette[0] || theme.accentSecondary;
    const c2 = palette[1] || theme.accentPrimary;
    const gradId = `uno-grad-${widget.id.replace(/[^a-zA-Z0-9]/g, '')}`;
    const labelStep = Math.max(1, Math.ceil(rows.length / 6));
    const hovered = hoverIdx !== null ? rows[hoverIdx] : null;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 11.5, color: theme.textMuted }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 9, height: 9, borderRadius: 99, background: c1, display: 'inline-block' }} />
              {DASHBOARD_METRIC_MAP[primaryMetric]?.label || primaryMetric}
            </span>
            {secondaryMetric && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 9, height: 9, borderRadius: 99, background: c2, display: 'inline-block' }} />
                {DASHBOARD_METRIC_MAP[secondaryMetric]?.label || secondaryMetric}
              </span>
            )}
          </div>
          {hovered && (
            <span className="mono" style={{ color: theme.textPrimary, fontWeight: 600 }}>
              {String(hovered.date || '')}: {formatMetricValue(primaryMetric, Number(hovered[primaryMetric] || 0))}
              {secondaryMetric ? ` · ${formatMetricValue(secondaryMetric, Number(hovered[secondaryMetric] || 0))}` : ''}
            </span>
          )}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: '100%', maxHeight: H, display: 'block' }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={c1} stopOpacity="0.25" />
              <stop offset="100%" stopColor={c1} stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padT + plotH * (1 - t);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={theme.borderColor} strokeDasharray="3 3" strokeWidth="1" />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10.5" fill={theme.textMuted}>
                  {formatCompact(primaryMetric, maxP * t)}
                </text>
                {secondaryMetric && (
                  <text x={W - padR + 8} y={y + 3.5} textAnchor="start" fontSize="10.5" fill={c2}>
                    {formatCompact(secondaryMetric, maxS * t)}
                  </text>
                )}
              </g>
            );
          })}
          {pArea && <path d={pArea} fill={`url(#${gradId})`} />}
          {pLine && <path d={pLine} fill="none" stroke={c1} strokeWidth="2.4" strokeLinecap="round" />}
          {sLine && <path d={sLine} fill="none" stroke={c2} strokeWidth="2.1" strokeDasharray="5 3" strokeLinecap="round" />}
          {rows.map((r, i) => {
            const x = xOf(i);
            const showTick = i % labelStep === 0 || i === rows.length - 1;
            return (
              <g key={i}>
                {showTick && (
                  <text x={x} y={H - 8} textAnchor="middle" fontSize="10" fill={theme.textMuted}>
                    {String(r.date || '').slice(5)}
                  </text>
                )}
                <rect
                  x={x - Math.max(8, plotW / Math.max(rows.length, 1) / 2)}
                  y={padT}
                  width={Math.max(16, plotW / Math.max(rows.length, 1))}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </g>
            );
          })}
          {hoverIdx !== null && pPts[hoverIdx] && (
            <g>
              <line
                x1={pPts[hoverIdx].x}
                y1={padT}
                x2={pPts[hoverIdx].x}
                y2={padT + plotH}
                stroke={theme.textMuted}
                strokeDasharray="2 2"
                strokeWidth="1"
              />
              <circle cx={pPts[hoverIdx].x} cy={pPts[hoverIdx].y} r="4.5" fill={c1} stroke={theme.cardBg} strokeWidth="2" />
              {sPts[hoverIdx] && (
                <circle cx={sPts[hoverIdx].x} cy={sPts[hoverIdx].y} r="4" fill={c2} stroke={theme.cardBg} strokeWidth="2" />
              )}
            </g>
          )}
        </svg>
      </div>
    );
  };

  // --- Bar Chart ---
  const renderBar = () => {
    const rows = result?.rows || [];
    if (rows.length === 0) {
      return <div className="studio-widget-empty" style={{ color: theme.textMuted }}>No breakdown rows for this range.</div>;
    }
    const dimKey = widget.config.dimension || (widget.config.dataset === 'breakdowns' ? 'dimension_1' : 'source');
    const maxVal = Math.max(...rows.map((r) => Number(r[primaryMetric] || 0)), 1);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, flex: 1, justifyContent: 'center' }}>
        {rows.slice(0, widget.config.limit || 8).map((row, idx) => {
          const val = Number(row[primaryMetric] || 0);
          const pct = Math.max(2, (val / maxVal) * 100);
          const label = humanizeDimension(dimKey, row[dimKey]);
          const barColor = palette[idx % palette.length];
          return (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                <span
                  style={{
                    color: theme.textPrimary,
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={label}
                >
                  {label}
                </span>
                <span className="mono" style={{ color: theme.textPrimary, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {formatMetricValue(primaryMetric, val)}
                </span>
              </div>
              <div style={{ height: 8, borderRadius: 99, background: theme.borderColor, overflow: 'hidden', opacity: 0.92 }}>
                <div style={{ height: '100%', width: `${pct}%`, borderRadius: 99, background: barColor }} />
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  // --- Donut Chart ---
  const renderDonut = () => {
    const rows = (result?.rows || []).filter((r) => Number(r[primaryMetric] || 0) > 0);
    if (rows.length === 0) {
      return <div className="studio-widget-empty" style={{ color: theme.textMuted }}>No share data for this range.</div>;
    }
    const dimKey = widget.config.dimension || (widget.config.dataset === 'breakdowns' ? 'dimension_1' : 'source');
    const topRows = rows.slice(0, widget.config.limit || 6);
    const total = topRows.reduce((s, r) => s + Number(r[primaryMetric] || 0), 0) || 1;

    const R = 56;
    const C = 2 * Math.PI * R;
    let offsetAcc = 0;

    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flex: 1, flexWrap: 'wrap', justifyContent: 'center' }}>
        <svg viewBox="0 0 150 150" style={{ width: 146, height: 146, flexShrink: 0 }}>
          <circle cx="75" cy="75" r={R} fill="none" stroke={theme.borderColor} strokeWidth="20" />
          {topRows.map((row, idx) => {
            const val = Number(row[primaryMetric] || 0);
            const frac = val / total;
            const dash = frac * C;
            const dashOffset = -offsetAcc;
            offsetAcc += dash;
            return (
              <circle
                key={idx}
                cx="75"
                cy="75"
                r={R}
                fill="none"
                stroke={palette[idx % palette.length]}
                strokeWidth="20"
                strokeDasharray={`${dash} ${C}`}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 75 75)"
              />
            );
          })}
          <text x="75" y="72" textAnchor="middle" fontSize="14.5" fontWeight="700" fill={theme.textPrimary}>
            {formatCompact(primaryMetric, total)}
          </text>
          <text x="75" y="88" textAnchor="middle" fontSize="9.5" fill={theme.textMuted}>
            {DASHBOARD_METRIC_MAP[primaryMetric]?.label || primaryMetric}
          </text>
        </svg>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 130 }}>
          {topRows.map((row, idx) => {
            const val = Number(row[primaryMetric] || 0);
            const share = ((val / total) * 100).toFixed(1);
            const label = humanizeDimension(dimKey, row[dimKey]);
            return (
              <div key={idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 99,
                      background: palette[idx % palette.length],
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: theme.textPrimary }}>
                    {label}
                  </span>
                </span>
                <span className="mono" style={{ color: theme.textMuted, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {share}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // --- Table Widget ---
  const renderTable = () => {
    const rows = result?.rows || [];
    if (rows.length === 0) {
      return <div className="studio-widget-empty" style={{ color: theme.textMuted }}>No rows match this widget query.</div>;
    }
    const dimKey = widget.config.dimension || (widget.config.dataset === 'breakdowns' ? 'dimension_1' : 'campaign');
    const cols = [dimKey, ...metrics];

    return (
      <div style={{ overflowX: 'auto', flex: 1 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr>
              {cols.map((col, idx) => (
                <th
                  key={col}
                  style={{
                    textAlign: idx === 0 ? 'left' : 'right',
                    padding: '7px 8px',
                    borderBottom: `1px solid ${theme.borderColor}`,
                    color: theme.textMuted,
                    fontSize: 10.5,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {idx === 0
                    ? dimKey.replace(/_/g, ' ')
                    : DASHBOARD_METRIC_MAP[col]?.label || col.replace(/_/g, ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, widget.config.limit || 15).map((row, rIdx) => (
              <tr key={rIdx} style={{ borderBottom: `1px solid ${theme.borderColor}` }}>
                {cols.map((col, cIdx) => (
                  <td
                    key={col}
                    className={cIdx > 0 ? 'mono' : ''}
                    style={{
                      textAlign: cIdx === 0 ? 'left' : 'right',
                      padding: '7px 8px',
                      color: theme.textPrimary,
                      maxWidth: cIdx === 0 ? 260 : undefined,
                      overflow: cIdx === 0 ? 'hidden' : undefined,
                      textOverflow: cIdx === 0 ? 'ellipsis' : undefined,
                      whiteSpace: 'nowrap',
                      fontWeight: cIdx === 0 ? 500 : 400,
                    }}
                    title={cIdx === 0 ? humanizeDimension(dimKey, row[col]) : undefined}
                  >
                    {cIdx === 0 ? humanizeDimension(dimKey, row[col]) : formatMetricValue(col, Number(row[col] || 0))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  // --- Rich Text / Commentary Widget ---
  const renderText = () => {
    const lines = (widget.config.textBody || '').split('\n').filter((l) => l.trim().length > 0);
    return (
      <div
        style={{
          borderLeft: widget.config.textAccent ? `4px solid ${theme.accentPrimary}` : undefined,
          paddingLeft: widget.config.textAccent ? 14 : 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {widget.config.textHeading && (
          <div style={{ fontSize: 16, fontWeight: 700, color: theme.textPrimary }}>{widget.config.textHeading}</div>
        )}
        <div style={{ fontSize: 13.5, lineHeight: 1.6, color: theme.textMuted }}>
          {lines.length > 0
            ? lines.map((line, i) => (
                <div key={i} style={{ marginBottom: 4 }}>
                  {line}
                </div>
              ))
            : 'Click Edit to add executive commentary, campaign takeaways, or next steps.'}
        </div>
      </div>
    );
  };

  const body = useMemo(() => {
    if (loading && widget.type !== 'text') {
      return <div className="studio-widget-empty" style={{ color: theme.textMuted }}>Loading live metrics…</div>;
    }
    if (result?.error) {
      return <div style={{ fontSize: 12, color: '#DC2626' }}>Query error: {result.error}</div>;
    }
    switch (widget.type) {
      case 'kpi':
        return renderKpi();
      case 'line':
        return renderLine();
      case 'bar':
        return renderBar();
      case 'donut':
        return renderDonut();
      case 'table':
        return renderTable();
      case 'text':
        return renderText();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widget, result, loading, theme, hoverIdx]);

  return (
    <article
      className={`studio-widget-card ${isDragTarget ? 'drag-over' : ''}`}
      draggable={Boolean(editable)}
      onDragStart={() => onDragStart?.(widget.id)}
      onDragOver={(e) => onDragOver?.(e, widget.id)}
      onDrop={() => onDrop?.(widget.id)}
      style={{
        gridColumn: `span ${widget.colSpan} / span ${widget.colSpan}`,
        minHeight,
        background: theme.cardBg,
        border:
          theme.cardStyle === 'minimal'
            ? '1px solid transparent'
            : `1px solid ${isDragTarget ? theme.accentPrimary : theme.borderColor}`,
        borderRadius: theme.borderRadius,
        boxShadow: cardShadow,
        color: theme.textPrimary,
      }}
    >
      <div className="studio-widget-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {editable && (
            <span className="studio-drag-handle no-print" title="Drag to reorder">
              <GripVertical size={13} />
            </span>
          )}
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: widget.type === 'kpi' ? 11.5 : 13.5,
                fontWeight: 700,
                textTransform: widget.type === 'kpi' ? 'uppercase' : 'none',
                letterSpacing: widget.type === 'kpi' ? '0.06em' : '-0.01em',
                color: widget.type === 'kpi' ? theme.textMuted : theme.textPrimary,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {widget.title}
            </div>
            {widget.subtitle && (
              <div style={{ fontSize: 11.5, color: theme.textMuted }}>{widget.subtitle}</div>
            )}
          </div>
        </div>

        {editable && (
          <div className="studio-widget-actions no-print">
            <button
              type="button"
              className="studio-icon-btn"
              title={`Resize width (${widget.colSpan}/12 cols)`}
              onClick={() => onResizeWidth?.(widget.id, nextWidth())}
            >
              <span className="mono" style={{ fontSize: 10 }}>{widget.colSpan}/12</span>
            </button>
            <button type="button" className="studio-icon-btn" title="Edit widget" onClick={() => onEdit?.(widget)}>
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className="studio-icon-btn"
              title="Duplicate widget"
              onClick={() => onDuplicate?.(widget)}
            >
              <Copy size={12} />
            </button>
            <button
              type="button"
              className="studio-icon-btn danger"
              title="Remove widget"
              onClick={() => onDelete?.(widget.id)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>{body}</div>
    </article>
  );
};
