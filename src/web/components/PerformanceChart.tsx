import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatCurrency, formatNumber } from '../api';

export interface ChartDataPoint {
  date: string;
  spend: number;
  revenue: number;
  clicks: number;
  impressions: number;
  reach?: number;
  engagements?: number;
  follows?: number;
  pageviews?: number;
  conversions: number;
  sessions: number;
}

export type ChartMode = 'finance' | 'traffic' | 'engagement';

interface Props {
  data: ChartDataPoint[];
  mode: ChartMode;
}

function buildSmoothPath(
  coords: Array<{ x: number; y: number }>,
  minY: number,
  maxY: number
): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
  if (coords.length === 2) {
    return `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)} L${coords[1].x.toFixed(1)},${coords[1].y.toFixed(1)}`;
  }

  const clamp = (v: number) => Math.min(maxY, Math.max(minY, v));
  let d = `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clamp(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clamp(p2.y - (p3.y - p1.y) / 6);

    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

function formatAxisTick(val: number, isCurrency: boolean): string {
  if (isCurrency) {
    if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1000) return `$${(val / 1000).toFixed(1)}k`;
    return `$${Math.round(val)}`;
  }
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
  return String(Math.round(val));
}

export const PerformanceChart: React.FC<Props> = ({ data, mode }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(1120);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setContainerWidth(Math.max(280, next));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const width = containerWidth;
  const height = 276;
  const isCompact = width < 420;
  const pad = { top: 20, right: isCompact ? 42 : 54, bottom: 34, left: isCompact ? 42 : 54 };
  const plotW = Math.max(120, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;

  const seriesMeta = useMemo(() => {
    if (mode === 'finance') {
      return {
        primaryKey: 'revenue' as const,
        secondaryKey: 'spend' as const,
        primaryLabel: 'Revenue',
        secondaryLabel: 'Ad Spend',
        primaryCurrency: true,
        secondaryCurrency: true,
        footerLabel: 'Conversions',
      };
    }
    if (mode === 'engagement') {
      return {
        primaryKey: 'impressions' as const,
        secondaryKey: 'engagements' as const,
        primaryLabel: 'Impressions',
        secondaryLabel: 'Engagements',
        primaryCurrency: false,
        secondaryCurrency: false,
        footerLabel: 'Clicks',
      };
    }
    return {
      primaryKey: 'sessions' as const,
      secondaryKey: 'clicks' as const,
      primaryLabel: 'Sessions',
      secondaryLabel: 'Clicks',
      primaryCurrency: false,
      secondaryCurrency: false,
      footerLabel: 'Impressions',
    };
  }, [mode]);

  const { maxPrimary, maxSecondary, primaryPath, primaryArea, secondaryPath, points } = useMemo(() => {
    if (data.length === 0) {
      return {
        maxPrimary: 100,
        maxSecondary: 100,
        primaryPath: '',
        primaryArea: '',
        secondaryPath: '',
        points: [],
      };
    }

    const rawMax1 = Math.max(1, ...data.map((d) => Number(d[seriesMeta.primaryKey] || 0)));
    const rawMax2 = Math.max(1, ...data.map((d) => Number(d[seriesMeta.secondaryKey] || 0)));

    // Use a shared scale when values are within 2.5x of each other on currency mode; otherwise dual Y-axes
    const useSharedScale =
      seriesMeta.primaryCurrency &&
      seriesMeta.secondaryCurrency &&
      Math.max(rawMax1, rawMax2) / Math.max(1, Math.min(rawMax1, rawMax2)) <= 2.5;

    const niceMax1 = Math.ceil((useSharedScale ? Math.max(rawMax1, rawMax2) : rawMax1) * 1.14);
    const niceMax2 = useSharedScale ? niceMax1 : Math.ceil(rawMax2 * 1.14);

    const clampY = (val: number, max: number) => {
      const ratio = Math.min(1, Math.max(0, val / max));
      return pad.top + plotH - ratio * plotH;
    };

    const pts = data.map((d, idx) => {
      const x = pad.left + (data.length === 1 ? plotW / 2 : (idx / (data.length - 1)) * plotW);
      const y1 = clampY(Number(d[seriesMeta.primaryKey] || 0), niceMax1);
      const y2 = clampY(Number(d[seriesMeta.secondaryKey] || 0), niceMax2);
      return { x, y1, y2, d };
    });

    const pCoords = pts.map((p) => ({ x: p.x, y: p.y1 }));
    const sCoords = pts.map((p) => ({ x: p.x, y: p.y2 }));
    const minY = pad.top;
    const maxY = pad.top + plotH;
    const pPath = buildSmoothPath(pCoords, minY, maxY);
    const sPath = buildSmoothPath(sCoords, minY, maxY);
    const baseY = maxY.toFixed(1);
    const pArea =
      pts.length > 0
        ? `${pPath} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`
        : '';

    return {
      maxPrimary: niceMax1,
      maxSecondary: niceMax2,
      primaryPath: pPath,
      primaryArea: pArea,
      secondaryPath: sPath,
      points: pts,
    };
  }, [data, seriesMeta, plotW, plotH, pad.left, pad.top]);

  if (data.length === 0) {
    return (
      <div className="empty-state" style={{ padding: '44px 16px' }}>
        <p>No daily time-series rows in this date window yet. Connect a source or adjust your active filters.</p>
      </div>
    );
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const targetLabels = Math.max(5, Math.min(10, Math.floor(plotW / 125)));
  const labelStep = Math.max(1, Math.ceil(data.length / targetLabels));
  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const fmtPrimary = seriesMeta.primaryCurrency ? formatCurrency : formatNumber;
  const fmtSecondary = seriesMeta.secondaryCurrency ? formatCurrency : formatNumber;

  const footerValue = hovered
    ? mode === 'finance'
      ? formatNumber(hovered.d.conversions)
      : mode === 'engagement'
      ? formatNumber(hovered.d.clicks)
      : formatNumber(hovered.d.impressions)
    : '0';

  return (
    <div className="chart-wrap" ref={wrapRef}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        className="chart-svg"
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label={`${seriesMeta.primaryLabel} and ${seriesMeta.secondaryLabel} daily performance chart across ${data.length} ${data.length === 1 ? 'day' : 'days'}`}
      >
        <defs>
          <linearGradient id="unoAreaPrimary" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-secondary, #1F6B5C)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent-secondary, #1F6B5C)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines + Dual Y-axis ticks */}
        {yTicks.map((t) => {
          const y = pad.top + plotH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={pad.left}
                y1={y}
                x2={width - pad.right}
                y2={y}
                stroke="#241C1A17"
                strokeDasharray={t === 0 ? undefined : '3 3'}
              />
              {/* Left axis (Primary) */}
              <text
                x={pad.left - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--accent-secondary, #1F6B5C)"
                fontFamily="IBM Plex Mono, monospace"
              >
                {formatAxisTick(maxPrimary * t, seriesMeta.primaryCurrency)}
              </text>
              {/* Right axis (Secondary) */}
              <text
                x={width - pad.right + 10}
                y={y + 4}
                textAnchor="start"
                fontSize="11"
                fill="var(--coral-text, #B83B2E)"
                fontFamily="IBM Plex Mono, monospace"
              >
                {formatAxisTick(maxSecondary * t, seriesMeta.secondaryCurrency)}
              </text>
            </g>
          );
        })}

        {/* Primary area + smooth curve */}
        <path d={primaryArea} fill="url(#unoAreaPrimary)" />
        <path d={primaryPath} fill="none" stroke="var(--accent-secondary, #1F6B5C)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

        {/* Secondary smooth curve */}
        <path
          d={secondaryPath}
          fill="none"
          stroke="var(--accent-primary, #FA6F61)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="5 3"
        />

        {/* Single-point markers when only 1 day exists */}
        {points.length === 1 && (
          <g>
            <circle cx={points[0].x} cy={points[0].y1} r="5" fill="var(--accent-secondary, #1F6B5C)" stroke="#FFFCF8" strokeWidth="2" />
            <circle cx={points[0].x} cy={points[0].y2} r="4.5" fill="var(--accent-primary, #FA6F61)" stroke="#FFFCF8" strokeWidth="2" />
          </g>
        )}

        {/* X axis labels */}
        {points.map((pt, idx) =>
          idx % labelStep === 0 || idx === points.length - 1 ? (
            <text
              key={pt.d.date}
              x={pt.x}
              y={height - 10}
              textAnchor="middle"
              fontSize="11"
              fill="var(--ink-muted, #6B5E56)"
              fontFamily="IBM Plex Mono, monospace"
            >
              {pt.d.date.slice(5)}
            </text>
          ) : null
        )}

        {/* Active hover guideline & dots */}
        {hovered && (
          <g>
            <line
              x1={hovered.x}
              y1={pad.top}
              x2={hovered.x}
              y2={pad.top + plotH}
              stroke="var(--ink, #241C1A)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle cx={hovered.x} cy={hovered.y1} r="5.5" fill="var(--accent-secondary, #1F6B5C)" stroke="#FFFCF8" strokeWidth="2" />
            <circle cx={hovered.x} cy={hovered.y2} r="5" fill="var(--accent-primary, #FA6F61)" stroke="#FFFCF8" strokeWidth="2" />
          </g>
        )}

        {/* Invisible hit columns */}
        {points.map((pt, idx) => {
          const colW = plotW / Math.max(points.length, 1);
          return (
            <rect
              key={`hit-${pt.d.date}`}
              x={pt.x - colW / 2}
              y={pad.top}
              width={colW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}
      </svg>

      {hovered && (
        <div
          className="chart-tooltip"
          style={{
            top: 12,
            left: hovered.x > width * 0.62 ? 'auto' : Math.min(Math.max(hovered.x - 10, 68), width - 250),
            right: hovered.x > width * 0.62 ? 72 : 'auto',
          }}
        >
          <div className="mono" style={{ fontSize: 11, opacity: 0.72, marginBottom: 6 }}>
            {hovered.d.date}
          </div>
          <div className="flex-between" style={{ gap: 14, marginBottom: 3 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="source-dot" style={{ background: '#4FD8B8' }} />
              {seriesMeta.primaryLabel}
            </span>
            <strong className="mono">{fmtPrimary(Number(hovered.d[seriesMeta.primaryKey] || 0))}</strong>
          </div>
          <div className="flex-between" style={{ gap: 14, marginBottom: 3 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="source-dot" style={{ background: '#FA6F61' }} />
              {seriesMeta.secondaryLabel}
            </span>
            <strong className="mono">{fmtSecondary(Number(hovered.d[seriesMeta.secondaryKey] || 0))}</strong>
          </div>
          <div
            className="flex-between"
            style={{
              gap: 14,
              opacity: 0.85,
              fontSize: 11.5,
              paddingTop: 4,
              borderTop: '1px solid #FFFFFF1F',
            }}
          >
            <span>{seriesMeta.footerLabel}</span>
            <span className="mono">{footerValue}</span>
          </div>
        </div>
      )}
      <table className="sr-only">
        <caption>{seriesMeta.primaryLabel} and {seriesMeta.secondaryLabel} daily data</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">{seriesMeta.primaryLabel}</th>
            <th scope="col">{seriesMeta.secondaryLabel}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.date}>
              <td>{row.date}</td>
              <td>{fmtPrimary(Number(row[seriesMeta.primaryKey] || 0))}</td>
              <td>{fmtSecondary(Number(row[seriesMeta.secondaryKey] || 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
