import React, { useEffect, useState } from 'react';
import { BarChart3, Check, Copy, Database, FileSpreadsheet, Play, PlugZap, Plus, Trash2 } from 'lucide-react';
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
    title: 'PostgreSQL / Supabase',
    desc: 'Idempotent composite-key upserts into your own Postgres, Supabase, Neon, or Railway database.',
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
    title: 'Looker Studio Connector',
    desc: 'Connect natively via PostgreSQL (recommended, zero OAuth blocks) or via Apps Script Community Connector.',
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

  useEffect(() => {
    void api
      .getLookerBundle()
      .then(setLookerBundle)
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
              <button
                type="button"
                id={`btn-add-dest-${card.type}`}
                className="btn btn-primary btn-sm"
                style={{ width: '100%' }}
                onClick={() => setModalType(card.type)}
              >
                <Plus size={14} /> Configure
              </button>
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
                  <th>Destination</th>
                  <th>Target Details</th>
                  <th>Window / Mode</th>
                  <th>Status</th>
                  <th className="num">Last Rows</th>
                  <th>Last Push</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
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
                            <Play size={12} /> {isBusy ? 'Pushing…' : 'Push Now'}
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
                Add a Google Sheet, PostgreSQL database, or BigQuery table above — or connect Looker Studio directly to
                your UNO Data PostgreSQL view below.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Looker Studio Direct PostgreSQL (Recommended) */}
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div className="flex-row" style={{ gap: 8 }}>
              <h2 className="panel-title">Looker Studio — Direct PostgreSQL View</h2>
              <span className="badge badge-ok">Recommended</span>
            </div>
            <p className="panel-desc">
              Use Google&apos;s built-in <strong>PostgreSQL</strong> connector in Looker Studio with your Railway Public TCP Proxy credentials. Works across external org emails with zero OAuth blocks and exposes all 54 columns including <span className="mono">client_name</span>.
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
        <div className="panel-body">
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
          <div style={{ marginTop: 14 }}>
            <div className="flex-between" style={{ marginBottom: 6 }}>
              <span className="field-label">
                Granular Breakdowns View — Geo, Device, Placement, Age/Gender &amp; Search Terms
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
      </section>

      {/* Looker Studio Community Connector Export */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Looker Studio Community Connector (Apps Script Alternative)</h2>
            <p className="panel-desc">
              Optional Apps Script connector pulling live from <span className="mono">/api/v1/all</span> via API key.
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

        <div className="panel-body">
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
              : 'Loading Looker Studio connector files…'}
          </div>
        </div>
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
