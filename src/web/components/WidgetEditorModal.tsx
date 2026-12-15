import React, { useMemo, useState } from 'react';
import { BarChart3, Hash, LineChart, PieChart, Table2, Type, X } from 'lucide-react';
import {
  DASHBOARD_DIMENSIONS,
  DASHBOARD_METRICS,
  type DashboardDataset,
  type DashboardWidget,
  type DashboardWidgetType,
} from '../../shared/dashboards';
import { CONNECTOR_LIST, CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import type { BreakdownType, ConnectionSummary, ConnectorId } from '../../shared/types';

interface Props {
  initialWidget?: DashboardWidget | null;
  availableClients?: string[];
  availableAccounts?: Array<{ value: string; label: string; platform: string; color: string }>;
  connections?: ConnectionSummary[];
  onClose: () => void;
  onSave: (widget: DashboardWidget) => void;
}

const WIDGET_TYPES: Array<{ id: DashboardWidgetType; label: string; icon: React.ReactNode; defaultSpan: DashboardWidget['colSpan'] }> = [
  { id: 'kpi', label: 'KPI Scorecard', icon: <Hash size={15} />, defaultSpan: 3 },
  { id: 'line', label: 'Trend Line / Area', icon: <LineChart size={15} />, defaultSpan: 8 },
  { id: 'bar', label: 'Bar Chart', icon: <BarChart3 size={15} />, defaultSpan: 6 },
  { id: 'donut', label: 'Donut Share', icon: <PieChart size={15} />, defaultSpan: 4 },
  { id: 'table', label: 'Data Table', icon: <Table2 size={15} />, defaultSpan: 12 },
  { id: 'text', label: 'Text / Notes', icon: <Type size={15} />, defaultSpan: 12 },
];

export const WidgetEditorModal: React.FC<Props> = ({
  initialWidget,
  availableClients = [],
  availableAccounts,
  connections = [],
  onClose,
  onSave,
}) => {
  const isEdit = Boolean(initialWidget);
  const [type, setType] = useState<DashboardWidgetType>(initialWidget?.type || 'kpi');
  const [title, setTitle] = useState(initialWidget?.title || 'Total Ad Spend');
  const [subtitle, setSubtitle] = useState(initialWidget?.subtitle || '');
  const [colSpan, setColSpan] = useState<DashboardWidget['colSpan']>(initialWidget?.colSpan || 3);
  const [height, setHeight] = useState<DashboardWidget['height']>(initialWidget?.height || 'sm');

  const [dataset, setDataset] = useState<DashboardDataset>(initialWidget?.config.dataset || 'metrics');
  const [breakdownType, setBreakdownType] = useState<BreakdownType>(initialWidget?.config.breakdownType || 'geo');
  const [metrics, setMetrics] = useState<string[]>(
    initialWidget?.config.metrics?.length ? initialWidget.config.metrics : ['spend']
  );
  const [dimension, setDimension] = useState(initialWidget?.config.dimension || 'source');
  const [sourceFilter, setSourceFilter] = useState<string>(initialWidget?.config.sources?.[0] || 'all');
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>(initialWidget?.config.accounts || []);
  const [clientOverride, setClientOverride] = useState(initialWidget?.config.clientOverride || '');
  const [showDelta, setShowDelta] = useState(initialWidget?.config.showDelta ?? true);
  const [showSparkline, setShowSparkline] = useState(initialWidget?.config.showSparkline ?? true);
  const [limit, setLimit] = useState(initialWidget?.config.limit || 10);
  const [textHeading, setTextHeading] = useState(initialWidget?.config.textHeading || 'Executive Commentary');
  const [textBody, setTextBody] = useState(
    initialWidget?.config.textBody || '• Highlight key wins, pacing notes, or upcoming campaign launches here.'
  );
  const [textAccent, setTextAccent] = useState(initialWidget?.config.textAccent ?? true);

  const accountOptions = useMemo(() => {
    const seen = new Map<string, { value: string; platform: string; color: string }>();
    for (const a of availableAccounts || []) {
      if (!a.value || seen.has(a.value)) continue;
      seen.set(a.value, { value: a.value, platform: a.platform, color: a.color });
    }
    for (const c of connections) {
      const value = (c.accountName || c.accountId || '').trim();
      if (!value || seen.has(value)) continue;
      const def = CONNECTOR_DEFINITIONS[c.connectorId];
      seen.set(value, {
        value,
        platform: def?.shortName || c.connectorId,
        color: def?.color || '#666',
      });
    }
    return Array.from(seen.values()).sort((a, b) => a.value.localeCompare(b.value));
  }, [availableAccounts, connections]);

  const toggleAccount = (accountValue: string) => {
    setSelectedAccounts((prev) =>
      prev.includes(accountValue) ? prev.filter((a) => a !== accountValue) : [...prev, accountValue]
    );
  };

  const handleTypeSelect = (nextType: DashboardWidgetType) => {
    setType(nextType);
    const spec = WIDGET_TYPES.find((t) => t.id === nextType);
    if (spec && !isEdit) {
      setColSpan(spec.defaultSpan);
      setHeight(nextType === 'kpi' || nextType === 'text' ? 'sm' : nextType === 'table' ? 'lg' : 'md');
      if (nextType === 'line') {
        setDimension('date');
        setMetrics(['revenue', 'spend']);
        setTitle('Daily Revenue vs. Spend');
      } else if (nextType === 'bar') {
        setDimension('campaign');
        setMetrics(['clicks']);
        setTitle('Top Campaigns by Clicks');
      } else if (nextType === 'donut') {
        setDimension('source');
        setMetrics(['spend']);
        setTitle('Spend Share by Platform');
      } else if (nextType === 'table') {
        setDimension('campaign');
        setMetrics(['spend', 'impressions', 'clicks', 'ctr', 'conversions', 'revenue', 'roas']);
        setTitle('Campaign Performance Table');
      } else if (nextType === 'text') {
        setTitle('Executive Notes');
      } else {
        setMetrics(['spend']);
        setTitle('Total Ad Spend');
      }
    }
  };

  const toggleMetric = (id: string) => {
    const maxCount = type === 'line' ? 2 : type === 'table' ? 10 : 1;
    let next: string[];
    if (metrics.includes(id)) {
      next = metrics.length > 1 ? metrics.filter((m) => m !== id) : metrics;
    } else if (maxCount === 1) {
      next = [id];
    } else if (metrics.length >= maxCount) {
      next = [...metrics.slice(1), id];
    } else {
      next = [...metrics, id];
    }

    setMetrics(next);
    if (type === 'kpi' && next[0]) {
      const spec = DASHBOARD_METRICS.find((m) => m.id === next[0]);
      if (spec) {
        setTitle(spec.label);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = initialWidget?.id || `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    onSave({
      id,
      type,
      title: title.trim() || 'Untitled Widget',
      subtitle: subtitle.trim() || undefined,
      colSpan,
      height,
      config: {
        dataset,
        breakdownType: dataset === 'breakdowns' ? breakdownType : undefined,
        metrics: type === 'text' ? [] : metrics,
        dimension: type === 'line' ? 'date' : dataset === 'breakdowns' ? (dimension.startsWith('dimension_') ? dimension : 'dimension_1') : dimension,
        sources: sourceFilter !== 'all' ? [sourceFilter as ConnectorId] : undefined,
        accounts: selectedAccounts.length > 0 ? selectedAccounts : undefined,
        clientOverride: clientOverride.trim() || undefined,
        showDelta,
        showSparkline,
        sortBy: metrics[0],
        sortDir: 'desc',
        limit: Number(limit) || 10,
        textHeading,
        textBody,
        textAccent,
      },
    });
  };

  const dimOptions = DASHBOARD_DIMENSIONS.filter((d) => d.dataset === dataset);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h2>{isEdit ? 'Edit Widget' : 'Add Widget to Canvas'}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form id="widget-editor-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
          <div className="field-group">
            <label className="field-label">Widget Type</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              {WIDGET_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`studio-type-btn ${type === t.id ? 'active' : ''}`}
                  onClick={() => handleTypeSelect(t.id)}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label">Widget Title *</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="field-group">
              <label className="field-label">Subtitle (Optional)</label>
              <input
                className="input"
                placeholder="e.g. Last 30 days pacing"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label">Column Width (12-Column Grid)</label>
              <select
                className="select"
                value={colSpan}
                onChange={(e) => setColSpan(Number(e.target.value) as DashboardWidget['colSpan'])}
              >
                <option value={3}>Quarter Width (3 / 12 — great for KPIs)</option>
                <option value={4}>One-Third (4 / 12 — Donut / KPI)</option>
                <option value={6}>Half Width (6 / 12 — Side-by-side)</option>
                <option value={8}>Two-Thirds (8 / 12 — Main Trend)</option>
                <option value={9}>Three-Quarters (9 / 12)</option>
                <option value={12}>Full Width (12 / 12 — Tables & Banners)</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">Card Height</label>
              <select
                className="select"
                value={height}
                onChange={(e) => setHeight(e.target.value as DashboardWidget['height'])}
              >
                <option value="sm">Compact (Small)</option>
                <option value="md">Standard (Medium)</option>
                <option value="lg">Tall (Large)</option>
              </select>
            </div>
          </div>

          {type === 'text' ? (
            <>
              <div className="field-group">
                <label className="field-label">Heading</label>
                <input className="input" value={textHeading} onChange={(e) => setTextHeading(e.target.value)} />
              </div>
              <div className="field-group">
                <label className="field-label">Commentary / Notes (one bullet per line)</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 110 }}
                  value={textBody}
                  onChange={(e) => setTextBody(e.target.value)}
                />
              </div>
              <label className="flex-row" style={{ gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={textAccent} onChange={(e) => setTextAccent(e.target.checked)} />
                Show accent bar on left edge
              </label>
            </>
          ) : (
            <>
              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">Dataset</label>
                  <select
                    className="select"
                    value={dataset}
                    onChange={(e) => {
                      const next = e.target.value as DashboardDataset;
                      setDataset(next);
                      setDimension(next === 'breakdowns' ? 'dimension_1' : 'source');
                    }}
                  >
                    <option value="metrics">Daily Performance (All Connectors)</option>
                    <option value="breakdowns">Granular Breakdowns (Geo / Device / Placement / Search Terms)</option>
                  </select>
                </div>

                {dataset === 'breakdowns' ? (
                  <div className="field-group">
                    <label className="field-label">Breakdown Dimension</label>
                    <select
                      className="select"
                      value={breakdownType}
                      onChange={(e) => setBreakdownType(e.target.value as BreakdownType)}
                    >
                      <option value="geo">Geo (Country / Region)</option>
                      <option value="device">Device (Mobile / Desktop)</option>
                      <option value="placement">Placement (Feed / Reels / Stories)</option>
                      <option value="age_gender">Age &amp; Gender</option>
                      <option value="search_term">Search Terms / Queries</option>
                    </select>
                  </div>
                ) : (
                  <div className="field-group">
                    <label className="field-label">Platform Filter (Optional)</label>
                    <select className="select" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
                      <option value="all">All Connected Platforms</option>
                      {CONNECTOR_LIST.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {type !== 'kpi' && type !== 'line' && (
                <div className="grid-form-2">
                  <div className="field-group">
                    <label className="field-label">Group By Dimension</label>
                    <select className="select" value={dimension} onChange={(e) => setDimension(e.target.value)}>
                      {dimOptions.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label className="field-label">Max Rows / Bars</label>
                    <input
                      type="number"
                      min={3}
                      max={50}
                      className="input"
                      value={limit}
                      onChange={(e) => setLimit(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}

              {type === 'kpi' && (
                <div className="flex-row" style={{ gap: 18, flexWrap: 'wrap' }}>
                  <label className="flex-row" style={{ gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={showDelta} onChange={(e) => setShowDelta(e.target.checked)} />
                    Show period-over-period % delta
                  </label>
                  <label className="flex-row" style={{ gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={showSparkline}
                      onChange={(e) => setShowSparkline(e.target.checked)}
                    />
                    Show mini daily sparkline
                  </label>
                </div>
              )}

              {accountOptions.length > 0 && (
                <div className="field-group">
                  <div className="flex-between" style={{ gap: 8 }}>
                    <label className="field-label" style={{ margin: 0 }}>
                      Account Filter (Optional —{' '}
                      {selectedAccounts.length === 0
                        ? 'Inherits Dashboard Scope'
                        : `${selectedAccounts.length} selected`}
                      )
                    </label>
                    {selectedAccounts.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 7px', fontSize: 11.5 }}
                        onClick={() => setSelectedAccounts([])}
                      >
                        Inherit Dashboard
                      </button>
                    )}
                  </div>
                  <div className="studio-account-list" style={{ maxHeight: 145 }}>
                    {accountOptions.map((acc) => {
                      const checked = selectedAccounts.includes(acc.value);
                      return (
                        <label key={acc.value} className={`studio-account-option ${checked ? 'selected' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAccount(acc.value)}
                          />
                          <span className="studio-platform-dot" style={{ background: acc.color }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {acc.value}
                          </span>
                          <span className="studio-platform-tag">{acc.platform}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {availableClients.length > 0 && (
                <div className="field-group">
                  <label className="field-label">Widget Client Override (Optional)</label>
                  <select className="select" value={clientOverride} onChange={(e) => setClientOverride(e.target.value)}>
                    <option value="">Inherit Dashboard Client Filter</option>
                    {availableClients.map((cl) => (
                      <option key={cl} value={cl}>
                        {cl}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="field-group">
                <label className="field-label">
                  Metrics ({metrics.length} selected{' '}
                  {type === 'kpi'
                    ? '· pick 1 · auto-renames title'
                    : type === 'bar' || type === 'donut'
                    ? '· pick 1'
                    : type === 'line'
                    ? '· pick 1–2'
                    : '· up to 10'}
                  )
                </label>
                <div className="chip-bar" style={{ maxHeight: 140, overflowY: 'auto' }}>
                  {DASHBOARD_METRICS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`chip ${metrics.includes(m.id) ? 'selected' : ''}`}
                      onClick={() => toggleMetric(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </form>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="widget-editor-form" className="btn btn-primary">
            {isEdit ? 'Update Widget' : 'Add Widget'}
          </button>
        </div>
      </div>
    </div>
  );
};
