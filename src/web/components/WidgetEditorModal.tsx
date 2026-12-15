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

interface AccountOption {
  value: string;
  label: string;
  connectorId: ConnectorId;
  platform: string;
  color: string;
}

interface Props {
  initialWidget?: DashboardWidget | null;
  availableClients?: string[];
  availableAccounts?: AccountOption[];
  dashboardAccountScope?: string[];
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
  dashboardAccountScope = [],
  connections = [],
  onClose,
  onSave,
}) => {
  const isEdit = Boolean(initialWidget);
  const [type, setType] = useState<DashboardWidgetType>(initialWidget?.type || 'kpi');
  const [title, setTitle] = useState(initialWidget?.title || 'Ad Spend');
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
    const seen = new Map<string, AccountOption>();
    for (const a of availableAccounts || []) {
      if (!a.value || seen.has(a.value)) continue;
      seen.set(a.value, a);
    }
    for (const c of connections) {
      const value = (c.accountName || c.accountId || '').trim();
      if (!value || seen.has(value)) continue;
      const def = CONNECTOR_DEFINITIONS[c.connectorId];
      seen.set(value, {
        value,
        label: value,
        connectorId: c.connectorId,
        platform: def?.shortName || c.connectorId,
        color: def?.color || '#666',
      });
    }
    const dashSet = new Set(dashboardAccountScope);
    return Array.from(seen.values()).sort((a, b) => {
      const aInDash = dashSet.has(a.value) ? 0 : 1;
      const bInDash = dashSet.has(b.value) ? 0 : 1;
      if (aInDash !== bInDash) return aInDash - bInDash;
      return a.value.localeCompare(b.value);
    });
  }, [availableAccounts, connections, dashboardAccountScope]);

  const accountMap = useMemo(
    () => new Map(accountOptions.map((a) => [a.value, a])),
    [accountOptions]
  );

  // Platforms actually present in connected/synced accounts (falls back to all if none connected)
  const platformChoices = useMemo(() => {
    const connectedIds = new Set<ConnectorId>(accountOptions.map((a) => a.connectorId));
    if (sourceFilter !== 'all') {
      connectedIds.add(sourceFilter as ConnectorId);
    }
    if (connectedIds.size === 0) return CONNECTOR_LIST;
    return CONNECTOR_LIST.filter((c) => connectedIds.has(c.id));
  }, [accountOptions, sourceFilter]);

  // Effective active accounts (widget override if set, else dashboard scope)
  const effectiveAccounts = selectedAccounts.length > 0 ? selectedAccounts : dashboardAccountScope;

  const inferredPlatforms = useMemo(() => {
    const ids = new Set<ConnectorId>();
    for (const accVal of effectiveAccounts) {
      const opt = accountMap.get(accVal);
      if (opt) ids.add(opt.connectorId);
    }
    return Array.from(ids);
  }, [effectiveAccounts, accountMap]);

  // Smart default label for Platform Filter when inheriting ('all')
  const inheritedPlatformLabel = useMemo(() => {
    const fromSelected = selectedAccounts.length > 0;
    const scopeSuffix = fromSelected
      ? selectedAccounts.length === 1
        ? `from ${selectedAccounts[0]}`
        : 'from selected accounts'
      : dashboardAccountScope.length === 1
      ? `from ${dashboardAccountScope[0]}`
      : 'from dashboard scope';

    if (inferredPlatforms.length === 1) {
      const def = CONNECTOR_DEFINITIONS[inferredPlatforms[0]];
      return `${def?.name || inferredPlatforms[0]} (${scopeSuffix})`;
    }
    if (inferredPlatforms.length > 1) {
      const names = inferredPlatforms.map((id) => CONNECTOR_DEFINITIONS[id]?.shortName || id);
      const joined = names.length <= 2 ? names.join(' & ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
      return `${joined} (${scopeSuffix})`;
    }
    return 'All Connected Platforms';
  }, [inferredPlatforms, selectedAccounts, dashboardAccountScope]);

  // Accounts visible in Account Filter (narrowed when a specific Platform Filter is chosen)
  const visibleAccountOptions = useMemo(() => {
    if (sourceFilter === 'all') return accountOptions;
    return accountOptions.filter((a) => a.connectorId === sourceFilter);
  }, [accountOptions, sourceFilter]);

  const handleSourceFilterChange = (nextSource: string) => {
    setSourceFilter(nextSource);
    if (nextSource !== 'all') {
      // Remove any selected accounts from other platforms so filters never conflict
      setSelectedAccounts((prev) => prev.filter((val) => accountMap.get(val)?.connectorId === nextSource));
    }
  };

  const toggleAccount = (accountValue: string) => {
    const next = selectedAccounts.includes(accountValue)
      ? selectedAccounts.filter((a) => a !== accountValue)
      : [...selectedAccounts, accountValue];
    setSelectedAccounts(next);

    // Smartly synchronize Platform Filter with the checked account(s)
    if (next.length === 0) {
      setSourceFilter('all');
      return;
    }
    const nextPlatforms = Array.from(
      new Set(next.map((v) => accountMap.get(v)?.connectorId).filter((id): id is ConnectorId => Boolean(id)))
    );
    if (nextPlatforms.length === 1) {
      setSourceFilter(nextPlatforms[0]);
    } else {
      setSourceFilter('all');
    }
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

  const shortDimensionLabel = (dimId: string): string => {
    const map: Record<string, string> = {
      source: 'Platform',
      account_name: 'Account',
      campaign: 'Campaign',
      adgroup_name: 'Ad Set',
      ad_name: 'Ad Creative',
      channel: 'Channel',
      client_name: 'Client',
      dimension_1: 'Breakdown',
      dimension_2: 'Sub-Breakdown',
      date: 'Date',
    };
    return map[dimId] || DASHBOARD_DIMENSIONS.find((d) => d.id === dimId)?.label || dimId;
  };

  const buildAutoTitle = (widgetType: DashboardWidgetType, nextMetrics: string[], nextDimension: string): string | null => {
    const labelOf = (id: string) => DASHBOARD_METRICS.find((m) => m.id === id)?.label || id;
    if (widgetType === 'kpi' && nextMetrics[0]) {
      return labelOf(nextMetrics[0]);
    }
    if (widgetType === 'line' && nextMetrics[0]) {
      if (nextMetrics.length >= 2) {
        return `Daily ${labelOf(nextMetrics[0])} vs. ${labelOf(nextMetrics[1])}`;
      }
      return `Daily ${labelOf(nextMetrics[0])} Trend`;
    }
    if (widgetType === 'bar' && nextMetrics[0]) {
      return `${labelOf(nextMetrics[0])} by ${shortDimensionLabel(nextDimension)}`;
    }
    if (widgetType === 'donut' && nextMetrics[0]) {
      return `${labelOf(nextMetrics[0])} Share by ${shortDimensionLabel(nextDimension)}`;
    }
    return null;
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
    const autoTitle = buildAutoTitle(type, next, dimension);
    if (autoTitle) {
      setTitle(autoTitle);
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
                    <select
                      className="select"
                      value={sourceFilter}
                      onChange={(e) => handleSourceFilterChange(e.target.value)}
                    >
                      <option value="all">{inheritedPlatformLabel}</option>
                      {platformChoices.map((c) => (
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
                    <select
                      className="select"
                      value={dimension}
                      onChange={(e) => {
                        const nextDim = e.target.value;
                        setDimension(nextDim);
                        const autoTitle = buildAutoTitle(type, metrics, nextDim);
                        if (autoTitle) setTitle(autoTitle);
                      }}
                    >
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

              {visibleAccountOptions.length > 0 && (
                <div className="field-group">
                  <div className="flex-between" style={{ gap: 8 }}>
                    <label className="field-label" style={{ margin: 0 }}>
                      Account Filter (Optional —{' '}
                      {selectedAccounts.length === 0
                        ? dashboardAccountScope.length === 1
                          ? `Inherits: ${dashboardAccountScope[0]}`
                          : dashboardAccountScope.length > 1
                          ? `Inherits ${dashboardAccountScope.length} Dashboard Accounts`
                          : 'Inherits Dashboard Scope'
                        : `${selectedAccounts.length} selected`}
                      )
                    </label>
                    {selectedAccounts.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 7px', fontSize: 11.5 }}
                        onClick={() => {
                          setSelectedAccounts([]);
                          setSourceFilter('all');
                        }}
                      >
                        Inherit Dashboard
                      </button>
                    )}
                  </div>
                  <div className="studio-account-list" style={{ maxHeight: 145 }}>
                    {visibleAccountOptions.map((acc) => {
                      const checked = selectedAccounts.includes(acc.value);
                      const inDashScope = dashboardAccountScope.includes(acc.value);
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
                          {inDashScope && selectedAccounts.length === 0 && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                color: 'var(--teal)',
                                background: 'rgba(31, 107, 92, 0.1)',
                                padding: '2px 6px',
                                borderRadius: 999,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              Active
                            </span>
                          )}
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
                  {type === 'kpi' || type === 'bar' || type === 'donut'
                    ? '· pick 1 · auto-renames title'
                    : type === 'line'
                    ? '· pick 1–2 · auto-renames title'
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
