import React, { useState } from 'react';
import { ExternalLink, PlayCircle, Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { CONNECTOR_DEFINITIONS, CONNECTOR_LIST, type ConnectorDefinition } from '../../shared/connectors';
import type { ConnectionSummary, ConnectorCategory } from '../../shared/types';
import { api, formatNumber, formatRelativeTime, type SystemStatus } from '../api';
import { ConnectModal } from '../components/ConnectModal';
import { ConfigureConnectionModal } from '../components/ConfigureConnectionModal';

interface Props {
  connections: ConnectionSummary[];
  systemStatus: SystemStatus | null;
  onRefresh: () => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const CATEGORIES: Array<{ id: 'all' | ConnectorCategory; label: string }> = [
  { id: 'all', label: 'All Platforms (9)' },
  { id: 'paid_media', label: 'Paid Media' },
  { id: 'analytics', label: 'Web Analytics' },
  { id: 'commerce', label: 'Commerce & Billing' },
  { id: 'crm', label: 'CRM & Pipeline' },
];

export const SourcesPage: React.FC<Props> = ({ connections, systemStatus, onRefresh, onToast }) => {
  const [category, setCategory] = useState<'all' | ConnectorCategory>('all');
  const [selectedConnector, setSelectedConnector] = useState<ConnectorDefinition | null>(null);
  const [configuringConn, setConfiguringConn] = useState<ConnectionSummary | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [busyDemo, setBusyDemo] = useState(false);

  const filteredCatalog =
    category === 'all' ? CONNECTOR_LIST : CONNECTOR_LIST.filter((c) => c.category === category);

  const handleSync = async (conn: ConnectionSummary) => {
    setSyncingId(conn.id);
    try {
      const res = await api.syncConnection(conn.id);
      if (res.queued) {
        onToast(`Sync started for ${conn.name} — updating live in background.`, 'success');
      } else {
        onToast(`Synced ${res.rowsProcessed ?? 0} rows from ${conn.name}`, 'success');
      }
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Sync failed', 'error');
      await onRefresh();
    } finally {
      setSyncingId(null);
    }
  };

  const handleDelete = async (conn: ConnectionSummary) => {
    try {
      await api.deleteConnection(conn.id);
      onToast(`Removed connection "${conn.name}"`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleLoadSuite = async () => {
    setBusyDemo(true);
    try {
      const res = await api.loadDemoSuite();
      onToast(`Loaded ${res.createdCount} sandbox connectors (${formatNumber(res.totalRows)} rows).`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load demo suite', 'error');
    } finally {
      setBusyDemo(false);
    }
  };

  return (
    <>
      {/* Connected Accounts */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Connected Accounts ({connections.length})</h2>
            <p className="panel-desc">Active data pipelines syncing into your unified normalized warehouse.</p>
          </div>
          <div className="flex-row">
            {connections.length === 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleLoadSuite} disabled={busyDemo}>
                <PlayCircle size={14} />
                {busyDemo ? 'Loading…' : 'Load 6-Channel Sandbox'}
              </button>
            )}
          </div>
        </div>

        <div className="table-wrap">
          {connections.length > 0 ? (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Connection</th>
                  <th>Auth Mode</th>
                  <th>Status</th>
                  <th className="num">Rows</th>
                  <th>Last Sync</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {connections.map((conn) => {
                  const def = CONNECTOR_DEFINITIONS[conn.connectorId];
                  const isSyncing = syncingId === conn.id || conn.status === 'syncing';
                  return (
                    <tr key={conn.id}>
                      <td>
                        <div className="flex-row" style={{ gap: 10 }}>
                          <div
                            className="connector-icon"
                            style={{ background: def?.color || '#333', width: 28, height: 28, fontSize: 10 }}
                          >
                            {(def?.shortName || conn.connectorId).slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600 }}>{conn.name}</div>
                            <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                              {conn.connectorId}
                              {conn.accountId ? ` · ${conn.accountId}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-neutral">
                          {conn.authMode === 'oauth' ? 'OAuth 2.0' : conn.authMode === 'demo' ? 'Sandbox Demo' : 'API Token'}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            conn.status === 'connected'
                              ? 'badge-ok'
                              : conn.status === 'error'
                              ? 'badge-err'
                              : 'badge-warn'
                          }`}
                          title={conn.lastError || undefined}
                        >
                          {conn.status}
                        </span>
                        {conn.lastError && (
                          <div style={{ fontSize: 11, color: 'var(--status-err)', maxWidth: 260, marginTop: 3 }}>
                            {conn.lastError.slice(0, 90)}
                          </div>
                        )}
                      </td>
                      <td className="num mono">{formatNumber(conn.rowCount)}</td>
                      <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {formatRelativeTime(conn.lastSyncedAt)}
                      </td>
                      <td>
                        <div className="flex-row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          <button
                            type="button"
                            className={`btn ${!conn.accountId || conn.status === 'error' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                            onClick={() => setConfiguringConn(conn)}
                            title="Rename account, pick account/property ID, or add additional accounts"
                          >
                            <SlidersHorizontal size={12} />
                            {!conn.accountId ? 'Select Account' : 'Configure'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isSyncing}
                            onClick={() => void handleSync(conn)}
                          >
                            <RefreshCw size={12} className={isSyncing ? 'spin' : ''} />
                            {isSyncing ? 'Syncing' : 'Sync Now'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void handleDelete(conn)}
                            title="Delete connection"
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
              <h3>No sources connected yet</h3>
              <p>Select any platform below to authorize via OAuth 2.0, paste an API token, or launch Sandbox Demo mode.</p>
            </div>
          )}
        </div>
      </section>

      {/* Connector Catalog */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="flex-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="panel-title" style={{ fontSize: 16 }}>
              Data Source Catalog
            </h2>
            <p className="panel-desc">Zero per-connector subscription fees. Connect unlimited ad &amp; revenue accounts.</p>
          </div>
          <div className="chip-bar">
            {CATEGORIES.map((cat) => (
              <button
                type="button"
                key={cat.id}
                className={`chip ${category === cat.id ? 'selected' : ''}`}
                onClick={() => setCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        <div className="connector-grid">
          {filteredCatalog.map((def) => {
            const count = connections.filter((c) => c.connectorId === def.id).length;
            const oauthReady = systemStatus?.oauthProviders.find((p) => p.connectorId === def.id)?.configured;

            return (
              <article className="connector-card" key={def.id}>
                <div className="connector-card-head">
                  <div className="flex-row">
                    <div className="connector-icon" style={{ background: def.color }}>
                      {def.shortName.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <h3 className="connector-name">{def.name}</h3>
                      <div className="connector-cat">{def.category.replace('_', ' ')}</div>
                    </div>
                  </div>
                  {count > 0 ? (
                    <span className="badge badge-ok">{count} connected</span>
                  ) : oauthReady ? (
                    <span className="badge badge-neutral">OAuth Ready</span>
                  ) : null}
                </div>

                <p className="connector-desc">{def.description}</p>

                <div className="connector-actions">
                  <button
                    type="button"
                    id={`btn-connect-${def.id}`}
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => setSelectedConnector(def)}
                  >
                    <Plus size={14} /> Connect
                  </button>
                  <a
                    href={def.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-ghost btn-sm"
                    title="Platform API documentation"
                  >
                    <ExternalLink size={13} />
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {selectedConnector && (
        <ConnectModal
          connector={selectedConnector}
          systemStatus={systemStatus}
          onClose={() => setSelectedConnector(null)}
          onConnected={(msg) => {
            onToast(msg, 'success');
            void onRefresh();
          }}
        />
      )}

      {configuringConn && (
        <ConfigureConnectionModal
          connection={configuringConn}
          existingAccountIds={connections
            .filter((c) => c.connectorId === configuringConn.connectorId && c.accountId)
            .map((c) => c.accountId as string)}
          onClose={() => setConfiguringConn(null)}
          onSaved={(msg, kind) => {
            onToast(msg, kind || 'success');
            void onRefresh();
          }}
        />
      )}
    </>
  );
};
