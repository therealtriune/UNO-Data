import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Layers, Play, Terminal } from 'lucide-react';
import { SORTED_CONNECTOR_LIST } from '../../shared/connectors';
import {
  DATE_PRESETS,
  DEFAULT_WINDSOR_FIELDS,
  FIELD_CATALOG,
  FIELD_PRESETS,
  type FieldCategory,
} from '../../shared/fields';
import type { ApiKeySummary, BreakdownType, ConnectionSummary, DatePreset } from '../../shared/types';
import { api } from '../api';

interface Props {
  apiKeys: ApiKeySummary[];
  connections: ConnectionSummary[];
  latestRawKey: string | null;
  appUrl: string;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const FIELD_GROUPS: Array<{ id: FieldCategory; label: string }> = [
  { id: 'dimensions', label: 'Dimensions' },
  { id: 'paid', label: 'Paid Delivery & Traffic' },
  { id: 'organic', label: 'Organic Social & Web Analytics' },
  { id: 'video', label: 'Video' },
  { id: 'commerce', label: 'Conversions, Leads & Commerce' },
  { id: 'derived', label: 'Derived KPIs' },
];

const BREAKDOWN_OPTIONS: Array<{ value: 'all' | BreakdownType; label: string }> = [
  { value: 'all', label: 'All Breakdowns' },
  { value: 'geo', label: 'Geo (Country / Region)' },
  { value: 'device', label: 'Device (Mobile / Desktop / Tablet)' },
  { value: 'placement', label: 'Placement (Platform / Position)' },
  { value: 'age_gender', label: 'Age & Gender' },
  { value: 'search_term', label: 'Search Terms / Queries' },
  { value: 'content', label: 'Posts, Reels & Videos' },
];

const BREAKDOWN_SOURCES = SORTED_CONNECTOR_LIST.filter((c) => c.supportsBreakdowns);

export const ApiExplorerPage: React.FC<Props> = ({ apiKeys, connections, latestRawKey, appUrl, onToast }) => {
  const [datasetMode, setDatasetMode] = useState<'metrics' | 'breakdowns'>('metrics');
  const [connector, setConnector] = useState<string>('all');
  const [breakdownType, setBreakdownType] = useState<'all' | BreakdownType>('all');
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('last_30d');
  const [format, setFormat] = useState<'json' | 'csv' | 'ndjson'>('json');
  const [groupBy, setGroupBy] = useState<string>('');
  const [fields, setFields] = useState<string[]>(DEFAULT_WINDSOR_FIELDS);
  const [snippetTab, setSnippetTab] = useState<'url' | 'sheets' | 'curl' | 'looker'>('url');
  const [copied, setCopied] = useState(false);

  const [previewRows, setPreviewRows] = useState<Array<Record<string, unknown>>>([]);
  const [rawPreview, setRawPreview] = useState<string>('');
  const [rowCount, setRowCount] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const availableClients = useMemo(
    () =>
      Array.from(new Set(connections.map((c) => c.clientName?.trim()).filter((v): v is string => Boolean(v)))).sort(
        (a, b) => a.localeCompare(b)
      ),
    [connections]
  );

  const availableAccounts = useMemo(() => {
    const scoped = connections.filter((c) => {
      if (connector !== 'all' && c.connectorId !== connector) return false;
      if (clientFilter !== 'all' && (c.clientName || '') !== clientFilter) return false;
      return Boolean(c.accountName || c.accountId);
    });
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string }> = [];
    for (const c of scoped) {
      const value = c.accountName || c.accountId || '';
      if (!value || seen.has(value)) continue;
      seen.add(value);
      list.push({ value, label: `${value} (${c.connectorId})` });
    }
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [connections, connector, clientFilter]);

  const keyPlaceholder = latestRawKey || (apiKeys[0] ? `${apiKeys[0].keyPrefix}...YOUR_API_KEY` : 'YOUR_API_KEY');
  const baseOrigin = typeof window !== 'undefined' && window.location.origin ? window.location.origin : appUrl;

  const endpointPath = datasetMode === 'breakdowns' ? '/api/v1/breakdowns' : `/api/v1/${connector}`;

  const queryParamsString = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('api_key', keyPlaceholder);
    qs.set('date_preset', datePreset);
    if (datasetMode === 'breakdowns') {
      if (breakdownType !== 'all') qs.set('breakdown_type', breakdownType);
      if (connector !== 'all') qs.set('source', connector);
    } else {
      qs.set('fields', fields.join(','));
    }
    if (clientFilter !== 'all') qs.set('client', clientFilter);
    if (accountFilter !== 'all') qs.set('accounts', accountFilter);
    if (groupBy) qs.set('group_by', groupBy);
    if (format !== 'json') qs.set('format', format);
    return qs.toString();
  }, [datasetMode, breakdownType, connector, keyPlaceholder, datePreset, fields, clientFilter, accountFilter, groupBy, format]);

  const fullUrl = `${baseOrigin}${endpointPath}?${queryParamsString}`;

  const sheetsUrl = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('api_key', keyPlaceholder);
    qs.set('date_preset', datePreset);
    if (datasetMode === 'breakdowns') {
      if (breakdownType !== 'all') qs.set('breakdown_type', breakdownType);
      if (connector !== 'all') qs.set('source', connector);
    } else {
      qs.set('fields', fields.join(','));
    }
    if (clientFilter !== 'all') qs.set('client', clientFilter);
    if (accountFilter !== 'all') qs.set('accounts', accountFilter);
    if (groupBy) qs.set('group_by', groupBy);
    qs.set('format', 'csv');
    return `${baseOrigin}${endpointPath}?${qs.toString()}`;
  }, [baseOrigin, endpointPath, datasetMode, breakdownType, connector, keyPlaceholder, datePreset, fields, clientFilter, accountFilter, groupBy]);

  const snippetContent = useMemo(() => {
    if (snippetTab === 'url') return fullUrl;
    if (snippetTab === 'sheets') return `=IMPORTDATA("${sheetsUrl}")`;
    if (snippetTab === 'curl') return `curl -s "${fullUrl}" | jq '.data[:5]'`;

    const whereParts: string[] = [];
    if (datasetMode === 'breakdowns' && breakdownType !== 'all') {
      whereParts.push(`breakdown_type = '${breakdownType}'`);
    }
    if (connector !== 'all') whereParts.push(`source = '${connector}'`);
    if (clientFilter !== 'all') whereParts.push(`client_name = '${clientFilter.replace(/'/g, "''")}'`);
    if (accountFilter !== 'all') whereParts.push(`account_name = '${accountFilter.replace(/'/g, "''")}'`);
    const sqlWhere = whereParts.length > 0 ? `\nWHERE ${whereParts.join(' AND ')}` : '';
    const viewName = datasetMode === 'breakdowns' ? 'uno_looker_breakdowns' : 'uno_looker_metrics';

    return `-- UNO Data Direct PostgreSQL Custom Query (Recommended)\nSELECT * FROM ${viewName}${sqlWhere};${
      datasetMode === 'metrics'
        ? `\n\n-- Or Apps Script Connector\nBase URL: ${baseOrigin}\nAPI Key: ${keyPlaceholder}\nPlatform Filter: ${connector}`
        : ''
    }`;
  }, [snippetTab, fullUrl, sheetsUrl, baseOrigin, keyPlaceholder, datasetMode, breakdownType, connector, clientFilter, accountFilter]);

  const toggleField = (id: string) => {
    setFields((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((f) => f !== id) : prev) : [...prev, id]
    );
  };

  const buildPreviewParams = (overrideFormat?: 'json' | 'csv' | 'ndjson', limit = '100') => {
    const qs = new URLSearchParams();
    qs.set('preview', '1');
    qs.set('date_preset', datePreset);
    if (datasetMode === 'breakdowns') {
      if (breakdownType !== 'all') qs.set('breakdown_type', breakdownType);
      if (connector !== 'all') qs.set('source', connector);
    } else {
      qs.set('fields', fields.join(','));
    }
    if (clientFilter !== 'all') qs.set('client', clientFilter);
    if (accountFilter !== 'all') qs.set('accounts', accountFilter);
    if (groupBy) qs.set('group_by', groupBy);
    qs.set('format', overrideFormat || format);
    qs.set('limit', limit);
    return qs.toString();
  };

  const runPreview = async () => {
    setLoading(true);
    try {
      const res = await api.previewWindsorQuery(`${endpointPath}?${buildPreviewParams()}`);
      setRawPreview(res.text);

      if (format === 'json') {
        const parsed = JSON.parse(res.text) as { data?: Array<Record<string, unknown>>; meta?: { row_count?: number } };
        setPreviewRows(parsed.data || []);
        setRowCount(parsed.meta?.row_count ?? (parsed.data?.length || 0));
      } else {
        setPreviewRows([]);
        setRowCount(res.text ? Math.max(0, res.text.trim().split('\n').length - (format === 'csv' ? 1 : 0)) : 0);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preview query failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadCsv = async () => {
    setDownloading(true);
    try {
      const res = await api.previewWindsorQuery(`${endpointPath}?${buildPreviewParams('csv', '50000')}`);
      const blob = new Blob([res.text], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        datasetMode === 'breakdowns'
          ? `uno-breakdowns-${breakdownType}-${datePreset}.csv`
          : `uno-data-${connector}-${datePreset}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast('Downloaded CSV export.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'CSV download failed', 'error');
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    void runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetMode, breakdownType, connector, clientFilter, accountFilter, datePreset, format, groupBy]);

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(snippetContent);
      setCopied(true);
      onToast('Copied to clipboard', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast('Unable to copy automatically — select text manually.', 'error');
    }
  };

  const previewColumns = useMemo(() => {
    if (datasetMode === 'metrics') return fields;
    if (previewRows.length > 0) return Object.keys(previewRows[0]);
    return ['date', 'source', 'account_name', 'breakdown_type', 'dimension_1', 'dimension_2', 'spend', 'impressions', 'clicks', 'conversions', 'revenue'];
  }, [datasetMode, fields, previewRows]);

  return (
    <>
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title">Unified Data Query Builder</h2>
            <p className="panel-desc">
              Query <span className="mono">/api/v1/all</span> for daily campaign performance or{' '}
              <span className="mono">/api/v1/breakdowns</span> for Geo, Device, Placement, Age/Gender &amp; Search Terms.
            </p>
          </div>
          <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="chip-bar">
              <button
                type="button"
                id="explorer-mode-metrics"
                className={`chip ${datasetMode === 'metrics' ? 'selected' : ''}`}
                onClick={() => {
                  setDatasetMode('metrics');
                  setGroupBy('');
                }}
              >
                Daily Metrics
              </button>
              <button
                type="button"
                id="explorer-mode-breakdowns"
                className={`chip ${datasetMode === 'breakdowns' ? 'selected' : ''}`}
                onClick={() => {
                  setDatasetMode('breakdowns');
                  setConnector('all');
                  setGroupBy('');
                }}
              >
                <Layers size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                Granular Breakdowns
              </button>
            </div>
            <button
              type="button"
              id="btn-download-csv"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleDownloadCsv()}
              disabled={downloading}
            >
              <Download size={13} />
              {downloading ? 'Exporting…' : 'Download CSV'}
            </button>
            <button
              type="button"
              id="btn-run-explorer"
              className="btn btn-primary btn-sm"
              onClick={() => void runPreview()}
              disabled={loading}
            >
              <Play size={13} />
              {loading ? 'Running…' : 'Run Query'}
            </button>
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="grid-4">
            {datasetMode === 'breakdowns' ? (
              <div className="field-group">
                <label className="field-label" htmlFor="explorer-breakdown-type">Breakdown Dimension</label>
                <select
                  id="explorer-breakdown-type"
                  className="select"
                  value={breakdownType}
                  onChange={(e) => setBreakdownType(e.target.value as 'all' | BreakdownType)}
                >
                  {BREAKDOWN_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="field-group">
                <label className="field-label" htmlFor="apiexplorerpage-field-1">Connector Endpoint</label>
                <select id="apiexplorerpage-field-1"
                  className="select"
                  value={connector}
                  onChange={(e) => {
                    setConnector(e.target.value);
                    setAccountFilter('all');
                  }}
                >
                  <option value="all">/api/v1/all (Blended)</option>
                  {SORTED_CONNECTOR_LIST.map((c) => (
                    <option key={c.id} value={c.id}>
                      /api/v1/{c.id} ({c.name})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="field-group">
              <label className="field-label" htmlFor="apiexplorerpage-field-2">Date Preset</label>
              <select id="apiexplorerpage-field-2" className="select" value={datePreset} onChange={(e) => setDatePreset(e.target.value as DatePreset)}>
                {DATE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">Group By (Optional)</label>
              {datasetMode === 'breakdowns' ? (
                <select className="select" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                  <option value="">Raw daily breakdown rows</option>
                  <option value="breakdown_type,dimension_1,dimension_2">Breakdown + Dim 1 + Dim 2</option>
                  <option value="source,breakdown_type,dimension_1">Source + Breakdown + Dim 1</option>
                  <option value="date,breakdown_type,dimension_1">Date + Breakdown + Dim 1</option>
                  <option value="campaign,dimension_1">Campaign + Dim 1</option>
                </select>
              ) : (
                <select className="select" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                  <option value="">Raw daily campaign grain</option>
                  <option value="date,source">Date + Source</option>
                  <option value="client_name,source">Client + Source</option>
                  <option value="source">Source rollup</option>
                  <option value="source,account_name">Source + Account</option>
                  <option value="source,campaign">Source + Campaign</option>
                  <option value="channel">Channel rollup</option>
                  <option value="date">Daily blended total</option>
                </select>
              )}
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="apiexplorerpage-field-3">Output Format</label>
              <select id="apiexplorerpage-field-3"
                className="select"
                value={format}
                onChange={(e) => setFormat(e.target.value as 'json' | 'csv' | 'ndjson')}
              >
                <option value="json">JSON (Unified API)</option>
                <option value="csv">CSV (Google Sheets / Excel)</option>
                <option value="ndjson">NDJSON (Streaming / BigQuery)</option>
              </select>
            </div>
          </div>

          {(datasetMode === 'breakdowns' || availableClients.length > 0 || availableAccounts.length > 0) && (
            <div className={datasetMode === 'breakdowns' ? 'grid-3' : 'grid-form-2'}>
              {datasetMode === 'breakdowns' && (
                <div className="field-group">
                  <label className="field-label" htmlFor="apiexplorerpage-field-4">Platform Filter (Optional)</label>
                  <select id="apiexplorerpage-field-4"
                    className="select"
                    value={connector}
                    onChange={(e) => {
                      setConnector(e.target.value);
                      setAccountFilter('all');
                    }}
                  >
                    <option value="all">All Breakdown Sources</option>
                    {BREAKDOWN_SOURCES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="field-group">
                <label className="field-label" htmlFor="apiexplorerpage-field-5">Client Filter (Optional)</label>
                <select id="apiexplorerpage-field-5"
                  className="select"
                  value={clientFilter}
                  onChange={(e) => {
                    setClientFilter(e.target.value);
                    setAccountFilter('all');
                  }}
                >
                  <option value="all">All Clients</option>
                  {availableClients.map((cl) => (
                    <option key={cl} value={cl}>
                      {cl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="apiexplorerpage-field-6">Account Filter (Optional)</label>
                <select id="apiexplorerpage-field-6"
                  className="select"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                >
                  <option value="all">All Connected Accounts ({availableAccounts.length})</option>
                  {availableAccounts.map((acc) => (
                    <option key={acc.value} value={acc.value}>
                      {acc.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Field Presets + Categorized Field Picker (Daily Metrics mode) */}
          {datasetMode === 'metrics' && (
            <div className="field-group" style={{ gap: 10 }}>
              <div className="flex-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <label className="field-label">Selected Fields ({fields.length})</label>
                <div className="flex-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Presets:</span>
                  {FIELD_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setFields(preset.fields)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                {FIELD_GROUPS.map((group) => {
                  const groupFields = FIELD_CATALOG.filter((f) => f.category === group.id);
                  const selectedInGroup = groupFields.filter((f) => fields.includes(f.id)).length;
                  return (
                    <div className="field-category-block" key={group.id}>
                      <div className="field-category-title">
                        {group.label} ({selectedInGroup}/{groupFields.length})
                      </div>
                      <div className="chip-bar">
                        {groupFields.map((f) => (
                          <button
                            type="button"
                            key={f.id}
                            className={`chip mono ${fields.includes(f.id) ? 'selected' : ''}`}
                            onClick={() => toggleField(f.id)}
                            title={`${f.label}: ${f.description}`}
                          >
                            {f.id}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className="flex-between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <div className="snippet-tabs" style={{ marginBottom: 0, borderBottom: 'none', paddingBottom: 0 }}>
                <button
                  type="button"
                  className={`tab-btn ${snippetTab === 'url' ? 'active' : ''}`}
                  onClick={() => setSnippetTab('url')}
                >
                  REST API URL
                </button>
                <button
                  type="button"
                  className={`tab-btn ${snippetTab === 'sheets' ? 'active' : ''}`}
                  onClick={() => setSnippetTab('sheets')}
                >
                  Google Sheets Formula
                </button>
                <button
                  type="button"
                  className={`tab-btn ${snippetTab === 'curl' ? 'active' : ''}`}
                  onClick={() => setSnippetTab('curl')}
                >
                  cURL
                </button>
                <button
                  type="button"
                  className={`tab-btn ${snippetTab === 'looker' ? 'active' : ''}`}
                  onClick={() => setSnippetTab('looker')}
                >
                  Looker Studio (SQL)
                </button>
              </div>
              <button type="button" id="btn-copy-snippet" className="btn btn-secondary btn-sm" onClick={() => void copySnippet()}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="code-box">{snippetContent}</div>
          </div>
        </div>
      </section>

      {/* Live Preview */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              {datasetMode === 'breakdowns' ? 'Granular Breakdowns Preview' : 'Live Output Preview'}
            </h2>
            <p className="panel-desc">
              Showing up to 100 rows ({rowCount} returned for {datePreset})
            </p>
          </div>
          <span className="badge badge-neutral mono">
            <Terminal size={12} /> {format.toUpperCase()}
          </span>
        </div>

        {format === 'json' ? (
          <div className="table-wrap" style={{ maxHeight: 460 }}>
            {previewRows.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    {previewColumns.map((f) => (
                      <th scope="col" key={f} className="mono">
                        {f}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.slice(0, 50).map((row, idx) => (
                    <tr key={idx}>
                      {previewColumns.map((f) => (
                        <td
                          key={f}
                          className={
                            typeof row[f] === 'number'
                              ? 'num mono'
                              : f === 'date' || f === 'source' || f === 'breakdown_type'
                              ? 'mono'
                              : ''
                          }
                          style={
                            f === 'date' || f === 'source' || f === 'breakdown_type'
                              ? { whiteSpace: 'nowrap' }
                              : undefined
                          }
                        >
                          {row[f] === '' || row[f] === null || row[f] === undefined ? '—' : String(row[f])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="empty-state">
                <p>
                  {datasetMode === 'breakdowns'
                    ? 'No breakdown rows yet. Open Sources → Configure on a Meta Ads, Google Ads, Microsoft Ads, GA4, or Search Console connection and toggle on "Include Granular Breakdowns", then click Save & Sync Now.'
                    : 'No rows match this query. Connect a source or adjust your active filters.'}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="panel-body">
            <div className="code-box" style={{ maxHeight: 380 }}>
              {rawPreview || 'No data returned.'}
            </div>
          </div>
        )}
      </section>
    </>
  );
};
