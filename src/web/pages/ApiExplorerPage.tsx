import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Play, Terminal } from 'lucide-react';
import { CONNECTOR_LIST } from '../../shared/connectors';
import {
  DATE_PRESETS,
  DEFAULT_WINDSOR_FIELDS,
  FIELD_CATALOG,
  FIELD_PRESETS,
  type FieldCategory,
} from '../../shared/fields';
import type { ApiKeySummary, ConnectionSummary, DatePreset } from '../../shared/types';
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

export const ApiExplorerPage: React.FC<Props> = ({ apiKeys, connections, latestRawKey, appUrl, onToast }) => {
  const [connector, setConnector] = useState<string>('all');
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

  const queryParamsString = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('api_key', keyPlaceholder);
    qs.set('date_preset', datePreset);
    qs.set('fields', fields.join(','));
    if (clientFilter !== 'all') qs.set('client', clientFilter);
    if (accountFilter !== 'all') qs.set('accounts', accountFilter);
    if (groupBy) qs.set('group_by', groupBy);
    if (format !== 'json') qs.set('format', format);
    return qs.toString();
  }, [keyPlaceholder, datePreset, fields, clientFilter, accountFilter, groupBy, format]);

  const fullUrl = `${baseOrigin}/api/v1/${connector}?${queryParamsString}`;

  const sheetsUrl = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('api_key', keyPlaceholder);
    qs.set('date_preset', datePreset);
    qs.set('fields', fields.join(','));
    if (clientFilter !== 'all') qs.set('client', clientFilter);
    if (accountFilter !== 'all') qs.set('accounts', accountFilter);
    if (groupBy) qs.set('group_by', groupBy);
    qs.set('format', 'csv');
    return `${baseOrigin}/api/v1/${connector}?${qs.toString()}`;
  }, [baseOrigin, connector, keyPlaceholder, datePreset, fields, clientFilter, accountFilter, groupBy]);

  const snippetContent = useMemo(() => {
    if (snippetTab === 'url') return fullUrl;
    if (snippetTab === 'sheets') return `=IMPORTDATA("${sheetsUrl}")`;
    if (snippetTab === 'curl') return `curl -s "${fullUrl}" | jq '.data[:5]'`;
    const whereParts: string[] = [];
    if (connector !== 'all') whereParts.push(`source = '${connector}'`);
    if (clientFilter !== 'all') whereParts.push(`client_name = '${clientFilter.replace(/'/g, "''")}'`);
    if (accountFilter !== 'all') whereParts.push(`account_name = '${accountFilter.replace(/'/g, "''")}'`);
    const sqlWhere = whereParts.length > 0 ? `\nWHERE ${whereParts.join(' AND ')}` : '';
    return `-- Looker Studio Direct PostgreSQL Custom Query (Recommended)\nSELECT * FROM uno_looker_metrics${sqlWhere};\n\n-- Or Apps Script Connector\nBase URL: ${baseOrigin}\nAPI Key: ${keyPlaceholder}\nPlatform Filter: ${connector}`;
  }, [snippetTab, fullUrl, sheetsUrl, baseOrigin, keyPlaceholder, connector, clientFilter, accountFilter]);

  const toggleField = (id: string) => {
    setFields((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((f) => f !== id) : prev) : [...prev, id]
    );
  };

  const buildPreviewParams = (overrideFormat?: 'json' | 'csv' | 'ndjson', limit = '100') => {
    const qs = new URLSearchParams();
    qs.set('preview', '1');
    qs.set('date_preset', datePreset);
    qs.set('fields', fields.join(','));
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
      const res = await api.previewWindsorQuery(`/api/v1/${connector}?${buildPreviewParams()}`);
      setRawPreview(res.text);

      if (format === 'json') {
        const parsed = JSON.parse(res.text) as { data?: Array<Record<string, unknown>>; meta?: { row_count?: number } };
        setPreviewRows(parsed.data || []);
        setRowCount(parsed.meta?.row_count ?? (parsed.data?.length || 0));
      } else {
        setPreviewRows([]);
        setRowCount(res.text ? res.text.trim().split('\n').length - (format === 'csv' ? 1 : 0) : 0);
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
      const res = await api.previewWindsorQuery(`/api/v1/${connector}?${buildPreviewParams('csv', '50000')}`);
      const blob = new Blob([res.text], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `uno-data-${connector}-${datePreset}.csv`;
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
  }, [connector, clientFilter, accountFilter, datePreset, format, groupBy]);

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

  return (
    <>
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title">Unified Data Query Builder</h2>
            <p className="panel-desc">
              Query <span className="mono">/api/v1/all</span> across every connected platform. Filter by client or account
              and export JSON, CSV, or NDJSON with live ROAS, CTR, CPC, CPA, and CPL calculations.
            </p>
          </div>
          <div className="flex-row" style={{ gap: 8 }}>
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
            <div className="field-group">
              <label className="field-label">Connector Endpoint</label>
              <select
                className="select"
                value={connector}
                onChange={(e) => {
                  setConnector(e.target.value);
                  setAccountFilter('all');
                }}
              >
                <option value="all">/api/v1/all (Blended)</option>
                {CONNECTOR_LIST.map((c) => (
                  <option key={c.id} value={c.id}>
                    /api/v1/{c.id} ({c.name})
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">Date Preset</label>
              <select className="select" value={datePreset} onChange={(e) => setDatePreset(e.target.value as DatePreset)}>
                {DATE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">Group By (Optional)</label>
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
            </div>

            <div className="field-group">
              <label className="field-label">Output Format</label>
              <select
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

          {(availableClients.length > 0 || availableAccounts.length > 0) && (
            <div className="grid-form-2">
              <div className="field-group">
                <label className="field-label">Client Filter (Optional)</label>
                <select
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
                <label className="field-label">Account Filter (Optional)</label>
                <select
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

          {/* Field Presets + Categorized Field Picker */}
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
                  Looker Studio SQL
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
            <h2 className="panel-title">Live Output Preview</h2>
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
                    {fields.map((f) => (
                      <th key={f} className="mono">
                        {f}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.slice(0, 50).map((row, idx) => (
                    <tr key={idx}>
                      {fields.map((f) => (
                        <td
                          key={f}
                          className={typeof row[f] === 'number' ? 'num mono' : f === 'date' || f === 'source' ? 'mono' : ''}
                          style={f === 'date' || f === 'source' ? { whiteSpace: 'nowrap' } : undefined}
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
                <p>No rows match this query. Connect a source or adjust your active filters.</p>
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
