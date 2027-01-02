import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  FileSpreadsheet,
  Play,
  PlugZap,
  Plus,
  Trash2,
} from 'lucide-react';
import type { DestinationSummary, DestinationType } from '../../shared/types';
import { api, formatNumber, formatRelativeTime } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { DestinationModal } from '../components/DestinationModal';

interface Props {
  destinations: DestinationSummary[];
  onRefresh: () => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const DEST_CARDS: Array<{
  type: DestinationType;
  title: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    type: 'google_sheets',
    title: 'Google Sheets Sync',
    desc: 'Push blended tables straight into Google Sheets tabs via Sheets API v4 (replace or append).',
    icon: <FileSpreadsheet size={18} />,
  },
  {
    type: 'postgres',
    title: 'PostgreSQL Database',
    desc: 'Idempotent composite-key upserts into your PostgreSQL database.',
    icon: <Database size={18} />,
  },
  {
    type: 'bigquery',
    title: 'Google BigQuery',
    desc: 'Load normalized marketing & revenue tables via NDJSON BigQuery Load Jobs with auto-schema.',
    icon: <Database size={18} />,
  },
  {
    type: 'looker_studio',
    title: 'Looker Studio',
    desc: 'Sign in once, pick platforms (including All paid ad platforms) and accounts from dropdowns. Zero SQL.',
    icon: <BarChart3 size={18} />,
  },
];

const LOOKER_SQL_ALL = `SELECT * FROM uno_looker_metrics;`;
const LOOKER_SQL_CLIENT = `SELECT * FROM uno_looker_metrics\nWHERE client_name = 'Keck Medicine USC';`;
const LOOKER_SQL_BREAKDOWNS = `-- Filter breakdown_type by: 'geo', 'device', 'placement', 'age_gender', or 'search_term'\nSELECT * FROM uno_looker_breakdowns\nWHERE breakdown_type IN ('geo', 'device', 'placement', 'age_gender', 'search_term');`;

export const DestinationsPage: React.FC<Props> = ({ destinations, onRefresh, onToast }) => {
  const [modalType, setModalType] = useState<DestinationType | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingDest, setDeletingDest] = useState<DestinationSummary | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [lookerBundle, setLookerBundle] = useState<{ codeGs: string; manifestJson: string } | null>(null);
  const [lookerTab, setLookerTab] = useState<'code' | 'manifest'>('code');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [reader, setReader] = useState<{
    enabled: boolean;
    user: string;
    views: string[];
    reason?: string;
    pickableViews?: string[];
  } | null>(null);
  const [connector, setConnector] = useState<{
    configured: boolean;
    deploymentId: string | null;
    connectUrl: string | null;
  } | null>(null);

  useEffect(() => {
    void api
      .getLookerBundle()
      .then(setLookerBundle)
      .catch(() => {});
    void api
      .getLookerReader()
      .then(setReader)
      .catch(() => {});
    void api
      .getLookerConnector()
      .then(setConnector)
      .catch(() => {});
  }, []);

  const handleTest = async (dest: DestinationSummary) => {
    setBusyId(dest.id);
    try {
      const res = await api.testDestination(dest.id);
      onToast(res.message || 'Connection test succeeded', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSync = async (dest: DestinationSummary) => {
    setBusyId(dest.id);
    try {
      const res = await api.syncDestination(dest.id);
      onToast(`Pushed ${formatNumber(res.rowsProcessed)} rows to ${dest.name}`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Destination sync failed', 'error');
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const confirmDeleteDest = async () => {
    if (!deletingDest) return;
    setDeletingBusy(true);
    try {
      await api.deleteDestination(deletingDest.id);
      onToast(`Removed destination "${deletingDest.name}"`, 'success');
      setDeletingDest(null);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  const copySnippet = async (id: string, text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    onToast(`Copied ${label}`, 'success');
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <>
      {/* Primary Looker Studio Connector Hero Card */}
      <section className="panel" style={{ overflow: 'hidden' }}>
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <h2 className="panel-title">Looker Studio Connector</h2>
              {connector?.configured ? (
                <span className="badge badge-ok">Ready</span>
              ) : (
                <span className="badge badge-warn">One-Time Setup Needed</span>
              )}
            </div>
            <p className="panel-desc" style={{ maxWidth: 680 }}>
              Connect reports without database hosts, passwords, or SQL. Includes all Meta metrics (CTR, CPC, CPM, video,
              leads, and more) alongside Google, LinkedIn, TikTok, and GA4 using Windsor-compatible field IDs so existing
              reports keep working after switching.
            </p>
          </div>
          {connector?.configured && connector.connectUrl ? (
            <div className="flex-row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void copySnippet('looker-url', connector.connectUrl!, 'Looker Studio link')}
              >
                {copiedId === 'looker-url' ? <Check size={13} /> : <Copy size={13} />}
                {copiedId === 'looker-url' ? 'Copied' : 'Copy Link'}
              </button>
              <a
                href={connector.connectUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
                id="btn-open-looker-studio"
              >
                <ExternalLink size={14} /> Open in Looker Studio
              </a>
            </div>
          ) : (
            <div className="flex-row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!lookerBundle}
                onClick={() =>
                  lookerBundle && void copySnippet('looker-code-top', lookerBundle.codeGs, 'Code.gs')
                }
              >
                {copiedId === 'looker-code-top' ? <Check size={13} /> : <Copy size={13} />}
                {copiedId === 'looker-code-top' ? 'Copied' : 'Copy Code.gs'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!lookerBundle}
                onClick={() =>
                  lookerBundle &&
                  void copySnippet('looker-manifest-top', lookerBundle.manifestJson, 'appsscript.json')
                }
              >
                {copiedId === 'looker-manifest-top' ? <Check size={13} /> : <Copy size={13} />}
                {copiedId === 'looker-manifest-top' ? 'Copied' : 'Copy appsscript.json'}
              </button>
            </div>
          )}
        </div>

        <div className="panel-body">
          {/* 3-step visual flow */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 12,
              marginBottom: connector?.configured ? 0 : 16,
            }}
          >
            {[
              {
                num: '1',
                title: 'Sign in once',
                desc: 'Click Open in Looker Studio, press Authorize, and sign in with your UNO Data account.',
              },
              {
                num: '2',
                title: 'Pick channels & accounts',
                desc: 'Select one platform, several platforms, or "All paid ad platforms", then narrow by client or account.',
              },
              {
                num: '3',
                title: 'Add to your report',
                desc: 'Date pickers, friendly field names, and calculated rates (CTR, CPC, CPM, ROAS) work automatically.',
              },
            ].map((step) => (
              <div
                key={step.num}
                style={{
                  border: '1px solid var(--border, #e5e7eb)',
                  borderRadius: 12,
                  padding: '14px 16px',
                  background: 'var(--surface-soft, #0F172A05)',
                }}
              >
                <div className="flex-row" style={{ gap: 8, marginBottom: 6 }}>
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      fontWeight: 700,
                      background: 'var(--accent-primary)',
                      color: '#fff',
                      flexShrink: 0,
                    }}
                  >
                    {step.num}
                  </span>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{step.title}</span>
                </div>
                <p className="panel-desc" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45 }}>
                  {step.desc}
                </p>
              </div>
            ))}
          </div>

          {/* One-time admin deployment guide when deployment ID isn't configured yet */}
          {!connector?.configured && (
            <div
              style={{
                border: '1px solid var(--border, #e5e7eb)',
                borderRadius: 12,
                padding: '14px 16px',
                background: '#F59E0B0D',
              }}
            >
              <div className="field-label" style={{ marginBottom: 6 }}>
                Admin one-time setup (about 5 minutes)
              </div>
              <ol
                style={{
                  margin: 0,
                  paddingLeft: 18,
                  fontSize: 13,
                  lineHeight: 1.65,
                  color: 'var(--ink-secondary)',
                }}
              >
                <li>
                  Open{' '}
                  <a href="https://script.google.com" target="_blank" rel="noopener noreferrer">
                    script.google.com
                  </a>{' '}
                  and click <strong>New project</strong>.
                </li>
                <li>
                  Replace the contents of <span className="mono">Code.gs</span> using the{' '}
                  <strong>Copy Code.gs</strong> button above, then save.
                </li>
                <li>
                  Open <strong>Project Settings</strong> (gear icon), check{' '}
                  <strong>Show &quot;appsscript.json&quot; manifest file in editor</strong>, return to the editor,
                  replace <span className="mono">appsscript.json</span> using <strong>Copy appsscript.json</strong>,
                  and save.
                </li>
                <li>
                  Click <strong>Deploy &rarr; New deployment</strong>, click the gear icon next to{' '}
                  <strong>Select type</strong>, choose <strong>Add-on</strong> (or <strong>Looker Studio</strong> if
                  shown), then click <strong>Deploy</strong> and copy the <strong>Deployment ID</strong> (starts with{' '}
                  <span className="mono">AKfyc</span>).
                </li>
                <li>
                  In Railway, open the UNO Data service &rarr; <strong>Variables</strong>, add{' '}
                  <span className="mono">LOOKER_CONNECTOR_DEPLOYMENT_ID</span> with that ID, and deploy. The one-click{' '}
                  <strong>Open in Looker Studio</strong> button will appear here immediately.
                </li>
              </ol>
            </div>
          )}
        </div>
      </section>

      {/* Quick Add Destination Types (Responsive 4-col grid) */}
      <section className="grid-4">
        {DEST_CARDS.map((card) => (
          <article className="connector-card" key={card.type}>
            <div className="flex-row">
              <div className="connector-icon" style={{ background: 'var(--accent-primary)' }}>
                {card.icon}
              </div>
              <h3 className="connector-name">{card.title}</h3>
            </div>
            <p className="connector-desc">{card.desc}</p>
            <div className="connector-actions">
              {card.type === 'looker_studio' && connector?.configured && connector.connectUrl ? (
                <a
                  href={connector.connectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary btn-sm"
                  style={{ width: '100%' }}
                >
                  <ExternalLink size={14} /> Open in Looker Studio
                </a>
              ) : (
                <button
                  type="button"
                  id={`btn-add-dest-${card.type}`}
                  className="btn btn-primary btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => setModalType(card.type)}
                >
                  <Plus size={14} /> Configure
                </button>
              )}
            </div>
          </article>
        ))}
      </section>

      {/* Active Destinations Table */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Configured Destinations ({destinations.length})</h2>
            <p className="panel-desc">Push normalized blended data to spreadsheets, BI tools, and data warehouses.</p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setModalType('google_sheets')}>
            <Plus size={14} /> Add Destination
          </button>
        </div>

        <div className="table-wrap">
          {destinations.length > 0 ? (
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Destination</th>
                  <th scope="col">Target Details</th>
                  <th scope="col">Window / Mode</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Last Rows</th>
                  <th scope="col">Last Push</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {destinations.map((dest) => {
                  const isBusy = busyId === dest.id;
                  const targetSummary =
                    dest.type === 'google_sheets'
                      ? `Tab "${String(dest.config.sheetName || 'UNO_Data')}"`
                      : dest.type === 'postgres'
                      ? `${String(dest.config.schema || 'public')}.${String(dest.config.tableName || '')}`
                      : dest.type === 'bigquery'
                      ? `${String(dest.config.projectId || '')}.${String(dest.config.datasetId || '')}.${String(
                          dest.config.tableId || ''
                        )}`
                      : 'Live Community Connector';

                  return (
                    <tr key={dest.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{dest.name}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {dest.type}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {targetSummary}
                      </td>
                      <td>
                        <span className="badge badge-neutral mono">
                          {dest.datePreset} · {dest.syncMode}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${dest.status === 'active' ? 'badge-ok' : 'badge-err'}`}>
                          {dest.status}
                        </span>
                        {dest.lastError && (
                          <div style={{ fontSize: 11, color: 'var(--status-err)', maxWidth: 220, marginTop: 3 }}>
                            {dest.lastError.slice(0, 80)}
                          </div>
                        )}
                      </td>
                      <td className="num mono">{formatNumber(dest.lastRowCount)}</td>
                      <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {formatRelativeTime(dest.lastSyncedAt)}
                      </td>
                      <td>
                        <div className="flex-row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleTest(dest)}
                            title="Test connection"
                          >
                            <PlugZap size={12} /> Test
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleSync(dest)}
                          >
                            <Play size={12} /> {isBusy ? 'Pushing...' : 'Push Now'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setDeletingDest(dest)}
                            title="Delete destination"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty-state">
              <h3>No warehouse or sheet destinations yet</h3>
              <p>
                Add a Google Sheet, PostgreSQL database, or BigQuery table above, or use the Looker Studio connector at
                the top of this page.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Collapsible Advanced: Direct PostgreSQL Views & Apps Script Source */}
      <section className="panel">
        <button
          type="button"
          className="panel-header"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          style={{
            width: '100%',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <div>
            <div className="flex-row" style={{ gap: 8 }}>
              {advancedOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <h2 className="panel-title">Advanced: Direct PostgreSQL Views &amp; Connector Source</h2>
            </div>
            <p className="panel-desc" style={{ marginLeft: 24 }}>
              Read-only SQL views for BI tools, ready-made table names, and raw Apps Script files.
            </p>
          </div>
          <span className="badge badge-neutral">{advancedOpen ? 'Hide' : 'Show'}</span>
        </button>

        {advancedOpen && (
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {/* Direct PostgreSQL Views */}
            <div>
              <div className="flex-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>Direct PostgreSQL Views</div>
                  <p className="panel-desc" style={{ margin: '2px 0 0' }}>
                    Connect any SQL-compatible BI tool using the read-only reporting login. Exposes all 54 columns
                    including <span className="mono">client_name</span>.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void copySnippet('pg-all', LOOKER_SQL_ALL, 'PostgreSQL view query')}
                >
                  {copiedId === 'pg-all' ? <Check size={13} /> : <Copy size={13} />}
                  {copiedId === 'pg-all' ? 'Copied' : 'Copy SQL'}
                </button>
              </div>

              <div
                style={{
                  border: '1px solid var(--border, #e5e7eb)',
                  borderRadius: 12,
                  padding: '14px 16px',
                  marginBottom: 14,
                  background: reader?.enabled ? '#10B9810D' : '#F59E0B0F',
                }}
              >
                <div className="flex-between" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
                  <span className="field-label" style={{ margin: 0 }}>
                    Read-Only Reporting Login
                  </span>
                  <span className={`badge ${reader?.enabled ? 'badge-ok' : 'badge-warn'}`}>
                    {reader?.enabled ? 'Active' : 'Not active'}
                  </span>
                </div>
                {reader?.enabled ? (
                  <p className="panel-desc" style={{ margin: 0 }}>
                    Username <span className="mono">{reader.user}</span> with the password stored in{' '}
                    <span className="mono">LOOKER_READER_PASSWORD</span>. It can only read{' '}
                    {reader.views.map((v, i) => (
                      <React.Fragment key={v}>
                        {i > 0 ? ' and ' : ''}
                        <span className="mono">{v}</span>
                      </React.Fragment>
                    ))}
                    , nothing else. Use the public TCP proxy host and port (ending in{' '}
                    <span className="mono">.proxy.rlwy.net</span>), not the internal host.
                  </p>
                ) : (
                  <p className="panel-desc" style={{ margin: 0 }}>
                    Add a <span className="mono">LOOKER_READER_PASSWORD</span> variable (12+ characters) to the app
                    service and redeploy to create the <span className="mono">{reader?.user || 'looker_reader'}</span>{' '}
                    login.
                    {reader?.reason ? (
                      <>
                        {' '}
                        Status: <span className="mono">{reader.reason}</span>
                      </>
                    ) : null}
                  </p>
                )}
              </div>

              {reader?.pickableViews && reader.pickableViews.length > 0 ? (
                <div style={{ marginBottom: 14 }}>
                  <div className="field-label" style={{ marginBottom: 6 }}>
                    Ready-Made Tables ({reader.pickableViews.length})
                  </div>
                  <p className="panel-desc" style={{ marginTop: 0, marginBottom: 8 }}>
                    <span className="mono">uno_&lt;client&gt;__&lt;platform&gt;</span> for one client on one platform,{' '}
                    <span className="mono">uno_&lt;client&gt;__all_platforms</span> for everything a client runs, and{' '}
                    <span className="mono">uno_&lt;platform&gt;</span> for every client. New clients appear within 10
                    minutes.
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                    {reader.pickableViews.map((v) => (
                      <button
                        key={v}
                        type="button"
                        className="btn btn-ghost btn-sm mono"
                        style={{ fontSize: 12 }}
                        title="Copy table name"
                        onClick={() => void copySnippet(`view-${v}`, v, 'table name')}
                      >
                        {copiedId === `view-${v}` ? <Check size={12} /> : <Copy size={12} />}
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="grid-2" style={{ gap: 12 }}>
                <div>
                  <div className="field-label" style={{ marginBottom: 6 }}>
                    All Connected Platforms &amp; Accounts
                  </div>
                  <div className="code-box">{LOOKER_SQL_ALL}</div>
                </div>
                <div>
                  <div className="flex-between" style={{ marginBottom: 6 }}>
                    <span className="field-label">Scoped to One Client Tag</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void copySnippet('pg-client', LOOKER_SQL_CLIENT, 'client-scoped SQL')}
                    >
                      {copiedId === 'pg-client' ? <Check size={12} /> : <Copy size={12} />}
                      Copy
                    </button>
                  </div>
                  <div className="code-box">{LOOKER_SQL_CLIENT}</div>
                </div>
              </div>

              <div style={{ marginTop: 12 }}>
                <div className="flex-between" style={{ marginBottom: 6 }}>
                  <span className="field-label">
                    Granular Breakdowns View: Geo, Device, Placement, Age/Gender &amp; Search Terms
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void copySnippet('pg-breakdowns', LOOKER_SQL_BREAKDOWNS, 'breakdowns view SQL')}
                  >
                    {copiedId === 'pg-breakdowns' ? <Check size={12} /> : <Copy size={12} />}
                    Copy
                  </button>
                </div>
                <div className="code-box">{LOOKER_SQL_BREAKDOWNS}</div>
              </div>
            </div>

            {/* Apps Script Source Files */}
            <div style={{ borderTop: '1px solid var(--border, #e5e7eb)', paddingTop: 18 }}>
              <div className="flex-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>Apps Script Connector Source</div>
                  <p className="panel-desc" style={{ margin: '2px 0 0' }}>
                    OAuth 2.0 + PKCE connector source calling <span className="mono">/api/v1/connector/*</span>.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    lookerBundle &&
                    void copySnippet(
                      'looker-code',
                      lookerTab === 'code' ? lookerBundle.codeGs : lookerBundle.manifestJson,
                      lookerTab === 'code' ? 'Code.gs' : 'appsscript.json'
                    )
                  }
                  disabled={!lookerBundle}
                >
                  {copiedId === 'looker-code' ? <Check size={13} /> : <Copy size={13} />}
                  {copiedId === 'looker-code' ? 'Copied' : `Copy ${lookerTab === 'code' ? 'Code.gs' : 'appsscript.json'}`}
                </button>
              </div>

              <div className="snippet-tabs">
                <button
                  type="button"
                  className={`tab-btn ${lookerTab === 'code' ? 'active' : ''}`}
                  onClick={() => setLookerTab('code')}
                >
                  Code.gs
                </button>
                <button
                  type="button"
                  className={`tab-btn ${lookerTab === 'manifest' ? 'active' : ''}`}
                  onClick={() => setLookerTab('manifest')}
                >
                  appsscript.json
                </button>
              </div>

              <div className="code-box" style={{ maxHeight: 300 }}>
                {lookerBundle
                  ? lookerTab === 'code'
                    ? lookerBundle.codeGs
                    : lookerBundle.manifestJson
                  : 'Loading UNO Data connector files...'}
              </div>
            </div>
          </div>
        )}
      </section>

      {modalType && (
        <DestinationModal
          initialType={modalType}
          onClose={() => setModalType(null)}
          onCreated={(msg) => {
            onToast(msg, 'success');
            void onRefresh();
          }}
        />
      )}

      {deletingDest && (
        <ConfirmModal
          title="Delete Destination?"
          description={`Remove destination "${deletingDest.name}"? Your external Google Sheet / database table will remain untouched, but automated pushes from UNO Data will stop.`}
          confirmLabel="Delete Destination"
          busy={deletingBusy}
          onConfirm={confirmDeleteDest}
          onCancel={() => setDeletingDest(null)}
        />
      )}
    </>
  );
};
