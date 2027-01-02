import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Check, ChevronDown, GripVertical, Hash, LineChart, PieChart, Search, Table2, Type, X } from 'lucide-react';
import {
  DASHBOARD_DIMENSIONS,
  DASHBOARD_METRIC_CATEGORIES,
  DASHBOARD_METRIC_MAP,
  DASHBOARD_METRICS,
  type DashboardDataset,
  type DashboardMetricCategory,
  type DashboardWidget,
  type DashboardWidgetType,
} from '../../shared/dashboards';
import { SORTED_CONNECTOR_LIST, CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import type { BreakdownType, ConnectionSummary, ConnectorId } from '../../shared/types';
import { useModalA11y } from '../utils/useModalA11y';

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
  const dialogRef = useModalA11y<HTMLDivElement>(true, onClose);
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

  const [metricMenuOpen, setMetricMenuOpen] = useState(false);
  const [metricSearch, setMetricSearch] = useState('');
  const [metricCategory, setMetricCategory] = useState<'all' | DashboardMetricCategory>('all');
  const [draggingMetricId, setDraggingMetricId] = useState<string | null>(null);
  const [dragOverMetricId, setDragOverMetricId] = useState<string | null>(null);
  const metricMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!metricMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (metricMenuRef.current && target && !metricMenuRef.current.contains(target)) {
        setMetricMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMetricMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    // Smoothly ensure the expanded dropdown is visible inside the modal scroll container
    requestAnimationFrame(() => {
      metricMenuRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [metricMenuOpen]);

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
    if (connectedIds.size === 0) return SORTED_CONNECTOR_LIST;
    return SORTED_CONNECTOR_LIST.filter((c) => connectedIds.has(c.id));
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
      <div ref={dialogRef} className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={isEdit ? 'Edit Widget' : 'Add Widget to Canvas'}>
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
              <label className="field-label" htmlFor="widgeteditormodal-field-1">Widget Title *</label>
              <input id="widgeteditormodal-field-1" className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="widgeteditormodal-field-2">Subtitle (Optional)</label>
              <input id="widgeteditormodal-field-2"
                className="input"
                placeholder="e.g. Last 30 days pacing"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label" htmlFor="widgeteditormodal-field-3">Column Width (12-Column Grid)</label>
              <select id="widgeteditormodal-field-3"
                className="select"
                value={colSpan}
                onChange={(e) => setColSpan(Number(e.target.value) as DashboardWidget['colSpan'])}
              >
                <option value={3}>Quarter Width (3/12, KPIs)</option>
                <option value={4}>One-Third (4/12, Donut / KPI)</option>
                <option value={6}>Half Width (6/12, Side-by-side)</option>
                <option value={8}>Two-Thirds (8/12, Main Trend)</option>
                <option value={9}>Three-Quarters (9/12)</option>
                <option value={12}>Full Width (12/12, Tables &amp; Banners)</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="widgeteditormodal-field-4">Card Height</label>
              <select id="widgeteditormodal-field-4"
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
                <label className="field-label" htmlFor="widgeteditormodal-field-5">Heading</label>
                <input id="widgeteditormodal-field-5" className="input" value={textHeading} onChange={(e) => setTextHeading(e.target.value)} />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="widgeteditormodal-field-6">Commentary / Notes (one bullet per line)</label>
                <textarea id="widgeteditormodal-field-6"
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
                  <label className="field-label" htmlFor="widgeteditormodal-field-7">Dataset</label>
                  <select id="widgeteditormodal-field-7"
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
                    <label className="field-label" htmlFor="widgeteditormodal-field-8">Breakdown Dimension</label>
                    <select id="widgeteditormodal-field-8"
                      className="select"
                      value={breakdownType}
                      onChange={(e) => setBreakdownType(e.target.value as BreakdownType)}
                    >
                      <option value="geo">Geo (Country / Region)</option>
                      <option value="device">Device (Mobile / Desktop)</option>
                      <option value="placement">Placement (Feed / Reels / Stories)</option>
                      <option value="age_gender">Age &amp; Gender</option>
                      <option value="search_term">Search Terms / Queries</option>
                      <option value="content">Posts, Reels &amp; Videos</option>
                    </select>
                  </div>
                ) : (
                  <div className="field-group">
                    <label className="field-label" htmlFor="widgeteditormodal-field-9">Platform Filter (Optional)</label>
                    <select id="widgeteditormodal-field-9"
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
                    <label className="field-label" htmlFor="widgeteditormodal-field-10">Group By Dimension</label>
                    <select id="widgeteditormodal-field-10"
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
                    <label className="field-label" htmlFor="widgeteditormodal-field-11">Max Rows / Bars</label>
                    <input id="widgeteditormodal-field-11"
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
                      Account Filter (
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
                                background: '#1F6B5C1A',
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
                  <label className="field-label" htmlFor="widgeteditormodal-field-12">Widget Client Override (Optional)</label>
                  <select id="widgeteditormodal-field-12" className="select" value={clientOverride} onChange={(e) => setClientOverride(e.target.value)}>
                    <option value="">Inherit Dashboard Client Filter</option>
                    {availableClients.map((cl) => (
                      <option key={cl} value={cl}>
                        {cl}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="field-group" ref={metricMenuRef}>
                <label className="field-label">
                  {type === 'kpi' || type === 'bar' || type === 'donut' ? 'Metric' : 'Metrics'} ({metrics.length}{' '}
                  selected{' '}
                  {type === 'kpi' || type === 'bar' || type === 'donut'
                    ? `· ${DASHBOARD_METRICS.length} available · auto-renames title`
                    : type === 'line'
                    ? `· pick 1–2 of ${DASHBOARD_METRICS.length} · drag to reorder`
                    : `· up to 10 of ${DASHBOARD_METRICS.length} · drag to reorder columns`}
                  )
                </label>

                {/* Selected metric pills for multi-metric widgets (drag-and-drop or nudge to reorder) */}
                {(type === 'line' || type === 'table') && metrics.length > 0 && (
                  <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                    {metrics.map((id, idx) => {
                      const spec = DASHBOARD_METRIC_MAP[id];
                      const reorder = (fromIdx: number, toIdx: number) => {
                        if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= metrics.length) return;
                        const next = [...metrics];
                        const [moved] = next.splice(fromIdx, 1);
                        next.splice(toIdx, 0, moved);
                        setMetrics(next);
                        if (type === 'line') {
                          const autoTitle = buildAutoTitle(type, next, dimension);
                          if (autoTitle) setTitle(autoTitle);
                        }
                      };
                      const isDragging = draggingMetricId === id;
                      const isDragTarget = dragOverMetricId === id && draggingMetricId !== id;
                      return (
                        <span
                          key={id}
                          className={`studio-selected-metric-pill ${metrics.length > 1 ? 'reorderable' : ''} ${
                            isDragging ? 'dragging' : ''
                          } ${isDragTarget ? 'drag-over' : ''}`}
                          draggable={metrics.length > 1}
                          onDragStart={(e) => {
                            setDraggingMetricId(id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', id);
                          }}
                          onDragOver={(e) => {
                            if (!draggingMetricId) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverMetricId !== id) setDragOverMetricId(id);
                          }}
                          onDragLeave={() => {
                            if (dragOverMetricId === id) setDragOverMetricId(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (draggingMetricId && draggingMetricId !== id) {
                              const fromIdx = metrics.indexOf(draggingMetricId);
                              reorder(fromIdx, idx);
                            }
                            setDraggingMetricId(null);
                            setDragOverMetricId(null);
                          }}
                          onDragEnd={() => {
                            setDraggingMetricId(null);
                            setDragOverMetricId(null);
                          }}
                          title={metrics.length > 1 ? 'Drag to reorder or use arrows' : undefined}
                        >
                          {metrics.length > 1 && (
                            <GripVertical size={12} style={{ opacity: 0.6, cursor: 'grab', flexShrink: 0 }} />
                          )}
                          <span>{spec?.label || id}</span>
                          {metrics.length > 1 && (
                            <span className="studio-pill-arrows">
                              <button
                                type="button"
                                disabled={idx === 0}
                                aria-label={`Move ${spec?.label || id} left`}
                                title="Move left"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  reorder(idx, idx - 1);
                                }}
                              >
                                ‹
                              </button>
                              <button
                                type="button"
                                disabled={idx === metrics.length - 1}
                                aria-label={`Move ${spec?.label || id} right`}
                                title="Move right"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  reorder(idx, idx + 1);
                                }}
                              >
                                ›
                              </button>
                            </span>
                          )}
                          {metrics.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Remove ${spec?.label || id}`}
                              title="Remove metric"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleMetric(id);
                              }}
                            >
                              ×
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Dropdown trigger */}
                <button
                  type="button"
                  className={`studio-metric-trigger ${metricMenuOpen ? 'open' : ''}`}
                  onClick={() => setMetricMenuOpen((v) => !v)}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {type === 'kpi' || type === 'bar' || type === 'donut' ? (
                      <>
                        <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {DASHBOARD_METRIC_MAP[metrics[0]]?.label || metrics[0]}
                        </span>
                        {DASHBOARD_METRIC_MAP[metrics[0]] && (
                          <span className="studio-platform-tag" style={{ marginLeft: 0 }}>
                            {DASHBOARD_METRIC_CATEGORIES.find((c) => c.id === DASHBOARD_METRIC_MAP[metrics[0]].category)?.label}
                          </span>
                        )}
                      </>
                    ) : (
                      <span style={{ color: 'var(--ink-secondary)' }}>
                        Choose metrics ({metrics.length} selected · search {DASHBOARD_METRICS.length} metrics)
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    size={15}
                    style={{
                      flexShrink: 0,
                      transform: metricMenuOpen ? 'rotate(180deg)' : 'none',
                      transition: 'transform 140ms',
                      color: 'var(--ink-muted)',
                    }}
                  />
                </button>

                {/* Expandable Grouped Searchable Dropdown Menu */}
                {metricMenuOpen && (
                  <div className="studio-metric-menu">
                    <div className="studio-metric-search-wrap">
                      <Search size={13} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                      <input
                        className="studio-metric-search-input"
                        placeholder={`Search ${DASHBOARD_METRICS.length} metrics (e.g. ROAS, ThruPlay, LPV, Add to Cart)…`}
                        value={metricSearch}
                        onChange={(e) => setMetricSearch(e.target.value)}
                        autoFocus
                      />
                      {metricSearch && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 5px' }}
                          onClick={() => setMetricSearch('')}
                          aria-label="Clear search"
                        >
                          ×
                        </button>
                      )}
                    </div>

                    <div className="studio-metric-cat-tabs">
                      <button
                        type="button"
                        className={`studio-metric-cat-btn ${metricCategory === 'all' ? 'active' : ''}`}
                        onClick={() => setMetricCategory('all')}
                      >
                        All ({DASHBOARD_METRICS.length})
                      </button>
                      {DASHBOARD_METRIC_CATEGORIES.map((cat) => {
                        const count = DASHBOARD_METRICS.filter((m) => m.category === cat.id).length;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            className={`studio-metric-cat-btn ${metricCategory === cat.id ? 'active' : ''}`}
                            onClick={() => setMetricCategory(cat.id)}
                          >
                            {cat.label} ({count})
                          </button>
                        );
                      })}
                    </div>

                    <div className="studio-metric-list">
                      {(() => {
                        const q = metricSearch.trim().toLowerCase();
                        const filtered = DASHBOARD_METRICS.filter((m) => {
                          if (metricCategory !== 'all' && m.category !== metricCategory) return false;
                          if (!q) return true;
                          return `${m.label} ${m.id} ${m.description}`.toLowerCase().includes(q);
                        });
                        if (filtered.length === 0) {
                          return (
                            <div style={{ padding: '16px 10px', textAlign: 'center', fontSize: 12.5, color: 'var(--ink-muted)' }}>
                              No metrics match &ldquo;{metricSearch}&rdquo;.
                            </div>
                          );
                        }

                        const categoriesToRender =
                          metricCategory === 'all'
                            ? DASHBOARD_METRIC_CATEGORIES
                            : DASHBOARD_METRIC_CATEGORIES.filter((c) => c.id === metricCategory);

                        const fmtBadge = (fmt: string) =>
                          fmt === 'currency' ? '$' : fmt === 'percent' ? '%' : fmt === 'ratio' ? 'x' : '#';

                        return categoriesToRender.map((cat) => {
                          const items = filtered.filter((m) => m.category === cat.id);
                          if (items.length === 0) return null;
                          return (
                            <div key={cat.id} className="studio-metric-group">
                              <div className="studio-metric-group-title">{cat.label}</div>
                              {items.map((m) => {
                                const selected = metrics.includes(m.id);
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    className={`studio-metric-option ${selected ? 'selected' : ''}`}
                                    onClick={() => {
                                      toggleMetric(m.id);
                                      if (type === 'kpi' || type === 'bar' || type === 'donut') {
                                        setMetricMenuOpen(false);
                                      }
                                    }}
                                  >
                                    <span className={`studio-metric-check ${selected ? 'checked' : ''}`}>
                                      {selected && <Check size={11} strokeWidth={3} />}
                                    </span>
                                    <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                                      <span style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--ink)' }}>
                                        {m.label}
                                      </span>
                                      <span
                                        style={{
                                          fontSize: 11,
                                          color: 'var(--ink-muted)',
                                          overflow: 'hidden',
                                          textOverflow: 'ellipsis',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {m.description}
                                      </span>
                                    </span>
                                    <span className="studio-metric-fmt mono">{fmtBadge(m.format)}</span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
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
