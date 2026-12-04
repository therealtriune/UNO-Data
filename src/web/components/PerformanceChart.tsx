import React, { useMemo, useState } from 'react';
import { formatCurrency, formatNumber } from '../api';

interface DataPoint {
  date: string;
  spend: number;
  revenue: number;
  clicks: number;
  impressions: number;
  conversions: number;
  sessions: number;
}

interface Props {
  data: DataPoint[];
  mode: 'finance' | 'traffic';
}

export const PerformanceChart: React.FC<Props> = ({ data, mode }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 920;
  const height = 250;
  const pad = { top: 18, right: 20, bottom: 32, left: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const primaryKey = mode === 'finance' ? 'revenue' : 'sessions';
  const secondaryKey = mode === 'finance' ? 'spend' : 'clicks';
  const primaryLabel = mode === 'finance' ? 'Revenue' : 'Sessions';
  const secondaryLabel = mode === 'finance' ? 'Ad Spend' : 'Clicks';

  const { maxVal, primaryPath, primaryArea, secondaryPath, points } = useMemo(() => {
    if (data.length === 0) {
      return { maxVal: 100, primaryPath: '', primaryArea: '', secondaryPath: '', points: [] };
    }
    const rawMax = Math.max(
      1,
      ...data.map((d) => Math.max(Number(d[primaryKey] || 0), Number(d[secondaryKey] || 0)))
    );
    const niceMax = Math.ceil(rawMax * 1.12);

    const pts = data.map((d, idx) => {
      const x = pad.left + (data.length === 1 ? plotW / 2 : (idx / (data.length - 1)) * plotW);
      const y1 = pad.top + plotH - (Number(d[primaryKey] || 0) / niceMax) * plotH;
      const y2 = pad.top + plotH - (Number(d[secondaryKey] || 0) / niceMax) * plotH;
      return { x, y1, y2, d };
    });

    const pPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y1.toFixed(1)}`).join(' ');
    const pArea =
      pts.length > 0
        ? `${pPath} L${pts[pts.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(
            pad.top + plotH
          ).toFixed(1)} Z`
        : '';
    const sPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y2.toFixed(1)}`).join(' ');

    return { maxVal: niceMax, primaryPath: pPath, primaryArea: pArea, secondaryPath: sPath, points: pts };
  }, [data, primaryKey, secondaryKey, plotW, plotH]);

  if (data.length === 0) {
    return (
      <div className="empty-state" style={{ padding: '44px 16px' }}>
        <p>No daily time-series rows in this date window yet. Connect a source or load the Sandbox Demo Stack.</p>
      </div>
    );
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = Math.max(1, Math.floor(data.length / 6));
  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const fmt = mode === 'finance' ? formatCurrency : formatNumber;

  return (
    <div className="chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label="Daily performance chart"
      >
        <defs>
          <linearGradient id="unoAreaPrimary" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(164, 72%, 25%)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="hsl(164, 72%, 25%)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines */}
        {yTicks.map((t) => {
          const y = pad.top + plotH * (1 - t);
          const val = maxVal * t;
          return (
            <g key={t}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="hsl(36, 15%, 90%)" strokeDasharray={t === 0 ? undefined : '3 3'} />
              <text
                x={pad.left - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="hsl(28, 5%, 52%)"
                fontFamily="JetBrains Mono, monospace"
              >
                {mode === 'finance'
                  ? val >= 1000
                    ? `$${(val / 1000).toFixed(1)}k`
                    : `$${Math.round(val)}`
                  : val >= 1000
                  ? `${(val / 1000).toFixed(1)}k`
                  : Math.round(val)}
              </text>
            </g>
          );
        })}

        {/* Primary area + line */}
        <path d={primaryArea} fill="url(#unoAreaPrimary)" />
        <path d={primaryPath} fill="none" stroke="hsl(164, 72%, 25%)" strokeWidth="2.4" strokeLinejoin="round" />

        {/* Secondary line */}
        <path d={secondaryPath} fill="none" stroke="hsl(24, 78%, 45%)" strokeWidth="2.1" strokeLinejoin="round" strokeDasharray="5 3" />

        {/* X axis labels */}
        {points.map((pt, idx) =>
          idx % labelStep === 0 || idx === points.length - 1 ? (
            <text
              key={pt.d.date}
              x={pt.x}
              y={height - 8}
              textAnchor="middle"
              fontSize="11"
              fill="hsl(28, 5%, 52%)"
              fontFamily="JetBrains Mono, monospace"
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
              stroke="hsl(28, 10%, 35%)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle cx={hovered.x} cy={hovered.y1} r="5" fill="hsl(164, 72%, 25%)" stroke="#fff" strokeWidth="2" />
            <circle cx={hovered.x} cy={hovered.y2} r="4.5" fill="hsl(24, 78%, 45%)" stroke="#fff" strokeWidth="2" />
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
            left: hovered.x > width * 0.65 ? 'auto' : Math.min(Math.max(hovered.x - 10, 64), width - 220),
            right: hovered.x > width * 0.65 ? 28 : 'auto',
          }}
        >
          <div className="mono" style={{ fontSize: 11, opacity: 0.72, marginBottom: 6 }}>
            {hovered.d.date}
          </div>
          <div className="flex-between" style={{ gap: 14, marginBottom: 3 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="source-dot" style={{ background: 'hsl(164, 64%, 44%)' }} />
              {primaryLabel}
            </span>
            <strong className="mono">{fmt(hovered.d[primaryKey])}</strong>
          </div>
          <div className="flex-between" style={{ gap: 14, marginBottom: 3 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="source-dot" style={{ background: 'hsl(24, 82%, 56%)' }} />
              {secondaryLabel}
            </span>
            <strong className="mono">{fmt(hovered.d[secondaryKey])}</strong>
          </div>
          <div className="flex-between" style={{ gap: 14, opacity: 0.85, fontSize: 11.5, paddingTop: 4, borderTop: '1px solid rgba(255,255,255,0.12)' }}>
            <span>Conversions</span>
            <span className="mono">{formatNumber(hovered.d.conversions)}</span>
          </div>
        </div>
      )}
    </div>
  );
};
