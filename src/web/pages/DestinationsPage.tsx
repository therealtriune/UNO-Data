import React, { useEffect, useState } from 'react';
import { BarChart3, Check, Copy, Database, FileSpreadsheet, Play, PlugZap, Plus, Trash2 } from 'lucide-react';
import type { DestinationSummary, DestinationType } from '../../shared/types';
import { api, formatNumber, formatRelativeTime } from '../api';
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
    desc: 'Zero-fee Apps Script Community Connector pulling live blended metrics straight into Looker Studio.',
    icon: <BarChart3 size={18} />,
  },
];

export const DestinationsPage: React.FC<Props> = ({ destinations, onRefresh, onToast }) => {
  const [modalType, setModalType] = useState<DestinationType | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lookerBundle, setLookerBundle] = useState<{ codeGs: string; manifestJson: string } | null>(null);
  const [lookerTab, setLookerTab] = useState<'code' | 'manifest'>('code');
  const [copiedLooker, setCopiedLooker] = useState(false);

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

  const handleDelete = async (dest: DestinationSummary) => {
    try {
      await api.deleteDestination(dest.id);
      onToast(`Removed destination "${dest.name}"`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const copyLookerCode = async () => {
    if (!lookerBundle) return;
    const content = lookerTab === 'code' ? lookerBundle.codeGs : lookerBundle.manifestJson;
    await navigator.clipboard.writeText(content);
    setCopiedLooker(true);
    onToast(`Copied ${lookerTab === 'code' ? 'Code.gs' : 'appsscript.json'}`, 'success');
    setTimeout(() => setCopiedLooker(false), 1800);
  };

  return (
    <>
      {/* Quick Add Destination Types */}
      <section className="connector-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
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
                            onClick={() => void handleDelete(dest)}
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
                Add a Google Sheet, PostgreSQL database, or BigQuery table above — or use the ready-to-deploy Looker Studio
                Community Connector below.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Looker Studio Community Connector Export */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Looker Studio Community Connector (Drop-In Apps Script)</h2>
            <p className="panel-desc">
              Deploy once in Google Apps Script (free) to query your self-hosted UNO Data server directly from any Looker Studio
              report — identical workflow to Windsor.ai&apos;s Looker connector.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyLookerCode()} disabled={!lookerBundle}>
            {copiedLooker ? <Check size={13} /> : <Copy size={13} />}
            {copiedLooker ? 'Copied' : `Copy ${lookerTab === 'code' ? 'Code.gs' : 'appsscript.json'}`}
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

          <div className="code-box" style={{ maxHeight: 340 }}>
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
    </>
  );
};
