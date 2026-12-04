import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Play, Terminal } from 'lucide-react';
import { CONNECTOR_LIST } from '../../shared/connectors';
import { DATE_PRESETS, DEFAULT_WINDSOR_FIELDS, FIELD_CATALOG } from '../../shared/fields';
import type { ApiKeySummary, DatePreset } from '../../shared/types';
import { api } from '../api';

interface Props {
  apiKeys: ApiKeySummary[];
  latestRawKey: string | null;
  appUrl: string;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const ApiExplorerPage: React.FC<Props> = ({ apiKeys, latestRawKey, appUrl, onToast }) => {
  const [connector, setConnector] = useState<string>('all');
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

  const keyPlaceholder = latestRawKey || (apiKeys[0] ? `${apiKeys[0].keyPrefix}...YOUR_API_KEY` : 'YOUR_API_KEY');
  const baseOrigin = typeof window !== 'undefined' && window.location.origin ? window.location.origin : appUrl;

  const queryParamsString = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set('api_key', keyPlaceholder);
    qs.set('date_preset', datePreset);
    qs.set('fields', fields.join(','));
    if (groupBy) qs.set('group_by', groupBy);
    if (format !== 'json') qs.set('format', format);
    return qs.toString();
  }, [keyPlaceholder, datePreset, fields, groupBy, format]);

  const fullUrl = `${baseOrigin}/api/v1/${connector}?${queryParamsString}`;
  const sheetsUrl = `${baseOrigin}/api/v1/${connector}?api_key=${encodeURIComponent(
    keyPlaceholder
  )}&date_preset=${datePreset}&fields=${encodeURIComponent(fields.join(','))}${
    groupBy ? `&group_by=${encodeURIComponent(groupBy)}` : ''
  }&format=csv`;

  const snippetContent = useMemo(() => {
    if (snippetTab === 'url') return fullUrl;
    if (snippetTab === 'sheets') return `=IMPORTDATA("${sheetsUrl}")`;
    if (snippetTab === 'curl') return `curl -s "${fullUrl}" | jq '.data[:5]'`;
    return `Base URL: ${baseOrigin}\nAPI Key: ${keyPlaceholder}\nConnector Filter: ${connector}\n\nDeploy apps-script/looker-studio-connector/Code.gs in Google Apps Script and paste the URL & API Key above.`;
  }, [snippetTab, fullUrl, sheetsUrl, baseOrigin, keyPlaceholder, connector]);

  const toggleField = (id: string) => {
    setFields((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((f) => f !== id) : prev) : [...prev, id]
    );
  };

  const runPreview = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('preview', '1');
      qs.set('date_preset', datePreset);
      qs.set('fields', fields.join(','));
      if (groupBy) qs.set('group_by', groupBy);
      qs.set('format', format);
      qs.set('limit', '100');

      const res = await api.previewWindsorQuery(`/api/v1/${connector}?${qs.toString()}`);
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

  useEffect(() => {
    void runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connector, datePreset, format, groupBy]);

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
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Windsor-Compatible Query Builder</h2>
            <p className="panel-desc">
              Drop-in replacement for <span className="mono">connectors.windsor.ai/all</span>. Export JSON, CSV (Google
              Sheets), or NDJSON with on-the-fly ROAS, CTR, CPC, and CPA calculation.
            </p>
          </div>
          <button type="button" id="btn-run-explorer" className="btn btn-primary btn-sm" onClick={() => void runPreview()} disabled={loading}>
            <Play size={13} />
            {loading ? 'Running…' : 'Run Query'}
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
            <div className="field-group">
              <label className="field-label">Connector Endpoint</label>
              <select className="select" value={connector} onChange={(e) => setConnector(e.target.value)}>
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
                <option value="source">Source rollup</option>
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
                <option value="json">JSON (Windsor format)</option>
                <option value="csv">CSV (Google Sheets / Excel)</option>
                <option value="ndjson">NDJSON (Streaming / BigQuery)</option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Selected Fields ({fields.length})</label>
            <div className="chip-bar">
              {FIELD_CATALOG.map((f) => (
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
                  Looker Studio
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
                <p>No rows match this query. Connect a source or load the Sandbox Demo Stack on Overview.</p>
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
