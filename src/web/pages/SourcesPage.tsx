import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ExternalLink,
  GripVertical,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { CONNECTOR_DEFINITIONS, CONNECTOR_LIST, SORTED_CONNECTOR_LIST, type ConnectorDefinition } from '../../shared/connectors';
import type { ConnectionSummary, ConnectorCategory, OAuthGrantSummary } from '../../shared/types';
import { api, formatNumber, formatRelativeTime, type SystemStatus } from '../api';
import { ConnectModal } from '../components/ConnectModal';
import { ConfigureConnectionModal } from '../components/ConfigureConnectionModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { PlatformIcon } from '../components/PlatformIcon';

interface Props {
  connections: ConnectionSummary[];
  systemStatus: SystemStatus | null;
  isSuperAdmin?: boolean;
  onRefresh: () => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

type SortMode = 'custom' | 'name_asc' | 'name_desc' | 'platform' | 'rows_desc' | 'synced_desc' | 'status';

function getTokenExpiryBadge(expiresAt?: number | null): { label: string; kind: 'err' | 'warn' } | null {
  if (!expiresAt) return null;
  const daysLeft = Math.ceil((expiresAt - Date.now()) / 86_400_000);
  if (daysLeft <= 0) return { label: 'Token expired', kind: 'err' };
  if (daysLeft <= 10) return { label: `Token expires in ${daysLeft}d`, kind: 'warn' };
  return null;
}

export const SourcesPage: React.FC<Props> = ({ connections, systemStatus, isSuperAdmin = false, onRefresh, onToast }) => {
  const [category, setCategory] = useState<'all' | ConnectorCategory>('all');
  const [sortMode, setSortMode] = useState<SortMode>('custom');
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [clientFilter, setClientFilter] = useState('all');
  const [orderedConns, setOrderedConns] = useState<ConnectionSummary[]>(connections);
  const [grants, setGrants] = useState<OAuthGrantSummary[]>([]);
  const [grantsExpanded, setGrantsExpanded] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);

  const [selectedConnector, setSelectedConnector] = useState<ConnectorDefinition | null>(null);
  const [configuringConn, setConfiguringConn] = useState<ConnectionSummary | null>(null);
  const [deletingConn, setDeletingConn] = useState<ConnectionSummary | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);
  const [reconnectingGrantId, setReconnectingGrantId] = useState<string | null>(null);
  const [expandedErrorIds, setExpandedErrorIds] = useState<Record<string, boolean>>({});
  const [busyDemo, setBusyDemo] = useState(false);

  const deepLinkReconnectId = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('reconnect') || null;
    } catch {
      return null;
    }
  }, []);

  const needsReauthConns = useMemo(
    () =>
      connections.filter(
        (c) =>
          c.authMode === 'oauth' &&
          (c.status === 'needs_reauth' ||
            (deepLinkReconnectId !== null && c.id === deepLinkReconnectId) ||
            (c.tokenExpiresAt ? c.tokenExpiresAt <= Date.now() : false))
      ),
    [connections, deepLinkReconnectId]
  );

  const categories: Array<{ id: 'all' | ConnectorCategory; label: string }> = [
    { id: 'all', label: `All Platforms (${CONNECTOR_LIST.length})` },
    { id: 'paid_media', label: 'Paid Media' },
    { id: 'analytics', label: 'Analytics & Social' },
    { id: 'commerce', label: 'Commerce & Billing' },
    { id: 'crm', label: 'CRM & Pipeline' },
  ];

  useEffect(() => {
    setOrderedConns(connections);
    void api
      .listOAuthGrants()
      .then((res) => setGrants(res.grants || []))
      .catch(() => {});
  }, [connections]);

  const existingClients = useMemo(
    () =>
      Array.from(new Set(connections.map((c) => c.clientName?.trim()).filter((v): v is string => Boolean(v)))).sort(
        (a, b) => a.localeCompare(b)
      ),
    [connections]
  );

  const connectedPlatforms = useMemo(
    () =>
      Array.from(new Set(connections.map((c) => c.connectorId))).sort((a, b) =>
        (CONNECTOR_DEFINITIONS[a]?.name || a).localeCompare(CONNECTOR_DEFINITIONS[b]?.name || b, undefined, {
          sensitivity: 'base',
        })
      ),
    [connections]
  );

  const hasTableFilters = Boolean(searchQuery.trim()) || platformFilter !== 'all' || clientFilter !== 'all';

  const displayedConnections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = orderedConns.filter((c) => {
      if (platformFilter !== 'all' && c.connectorId !== platformFilter) return false;
      if (clientFilter !== 'all' && (c.clientName || '') !== clientFilter) return false;
      if (q) {
        const hay = `${c.name} ${c.accountName || ''} ${c.accountId || ''} ${c.clientName || ''} ${c.connectorId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    switch (sortMode) {
      case 'name_asc':
        return [...list].sort((a, b) => a.name.localeCompare(b.name));
      case 'name_desc':
        return [...list].sort((a, b) => b.name.localeCompare(a.name));
      case 'platform':
        return [...list].sort(
          (a, b) => a.connectorId.localeCompare(b.connectorId) || a.name.localeCompare(b.name)
        );
      case 'rows_desc':
        return [...list].sort((a, b) => b.rowCount - a.rowCount);
      case 'synced_desc':
        return [...list].sort((a, b) => {
          const ta = a.lastSyncedAt ? new Date(a.lastSyncedAt).getTime() : 0;
          const tb = b.lastSyncedAt ? new Date(b.lastSyncedAt).getTime() : 0;
          return tb - ta;
        });
      case 'status':
        return [...list].sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name));
      case 'custom':
      default:
        return list;
    }
  }, [orderedConns, sortMode, searchQuery, platformFilter, clientFilter]);

  const canDragReorder = sortMode === 'custom' && !hasTableFilters && displayedConnections.length > 1;

  const persistOrder = async (nextList: ConnectionSummary[], notify = false) => {
    setOrderedConns(nextList);
    setSavingOrder(true);
    try {
      await api.reorderConnections(nextList.map((c) => c.id));
      if (notify) onToast('Saved custom account order.', 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save order', 'error');
      setOrderedConns(connections);
    } finally {
      setSavingOrder(false);
    }
  };

  const moveByIndex = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= orderedConns.length || fromIndex === toIndex) return;
    const next = [...orderedConns];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    void persistOrder(next, false);
  };

  const handleDropOnRow = (targetId: string) => {
    if (!draggingId || draggingId === targetId || !canDragReorder) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = orderedConns.findIndex((c) => c.id === draggingId);
    const toIdx = orderedConns.findIndex((c) => c.id === targetId);
    setDraggingId(null);
    setDragOverId(null);
    if (fromIdx !== -1 && toIdx !== -1) {
      moveByIndex(fromIdx, toIdx);
    }
  };

  const handleApplySortAsCustom = async () => {
    const next = [...displayedConnections];
    setSortMode('custom');
    await persistOrder(next, true);
  };

  const filteredCatalog =
    category === 'all' ? SORTED_CONNECTOR_LIST : SORTED_CONNECTOR_LIST.filter((c) => c.category === category);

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

  const handleReconnect = async (conn: ConnectionSummary) => {
    setReconnectingId(conn.id);
    try {
      const res = await api.getOAuthStartUrl(conn.connectorId, {
        reconnectConnectionId: conn.id,
        reconnectGrantId: conn.oauthGrantId || undefined,
        propagateSiblings: true,
      });
      window.location.href = res.url;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not start OAuth reconnect', 'error');
      setReconnectingId(null);
    }
  };

  const handleReconnectGrant = async (grant: OAuthGrantSummary) => {
    setReconnectingGrantId(grant.id);
    try {
      const res = await api.getOAuthStartUrl(grant.connectorId, {
        reconnectGrantId: grant.id,
      });
      window.location.href = res.url;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not start OAuth profile reconnect', 'error');
      setReconnectingGrantId(null);
    }
  };

  const confirmDeleteConnection = async () => {
    if (!deletingConn) return;
    setDeletingBusy(true);
    try {
      await api.deleteConnection(deletingConn.id);
      onToast(`Removed connection "${deletingConn.name}"`, 'success');
      setDeletingConn(null);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeletingBusy(false);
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
      {needsReauthConns.length > 0 && (
        <div
          className="panel"
          style={{
            borderColor: 'var(--status-err)',
            background: 'rgba(192, 57, 43, 0.06)',
            padding: '14px 18px',
            marginBottom: 16,
          }}
        >
          <div className="flex-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div className="flex-row" style={{ gap: 10 }}>
              <AlertTriangle size={18} style={{ color: 'var(--status-err)', flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--ink-primary)' }}>
                  {needsReauthConns.length === 1
                    ? `${needsReauthConns[0].name} needs OAuth reconnection`
                    : `${needsReauthConns.length} OAuth connections require reconnection`}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  Reconnecting updates tokens in place, heals cloned sibling accounts automatically, and preserves all history.
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={reconnectingId === needsReauthConns[0].id}
              onClick={() => void handleReconnect(needsReauthConns[0])}
            >
              <RefreshCw size={12} className={reconnectingId === needsReauthConns[0].id ? 'spin' : ''} />
              {reconnectingId === needsReauthConns[0].id ? 'Redirecting…' : `Reconnect ${needsReauthConns[0].name}`}
            </button>
          </div>
        </div>
      )}

      {grants.length > 0 && (() => {
        const grantsNeedingAction = grants.filter((g) => {
          const exp = g.expiresAt ? getTokenExpiryBadge(Date.parse(g.expiresAt)) : null;
          return g.status !== 'active' || Boolean(exp);
        });
        const hasCriticalAttention = grantsNeedingAction.some((g) => {
          const exp = g.expiresAt ? getTokenExpiryBadge(Date.parse(g.expiresAt)) : null;
          return g.status !== 'active' || exp?.kind === 'err';
        });
        const hasAttention = grantsNeedingAction.length > 0;
        const activeCount = grants.length - grantsNeedingAction.length;
        const isExpanded = hasAttention || grantsExpanded;

        const headerContent = (
          <>
            <div style={{ minWidth: 0 }}>
              <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <h2
                  className="panel-title"
                  style={{ fontSize: isExpanded ? undefined : 13.5, margin: 0 }}
                >
                  Shared OAuth Auth Profiles
                </h2>
                {hasAttention ? (
                  <span className={`badge ${hasCriticalAttention ? 'badge-err' : 'badge-warn'}`}>
                    <AlertTriangle size={11} /> {grantsNeedingAction.length} need{grantsNeedingAction.length === 1 ? 's' : ''} attention
                  </span>
                ) : (
                  <span className="badge badge-ok">{activeCount} active</span>
                )}
              </div>
              {isExpanded && (
                <p className="panel-desc" style={{ marginTop: 4 }}>
                  One encrypted OAuth login powers multiple client accounts. Reconnecting an auth profile once automatically heals every linked account.
                </p>
              )}
            </div>
            {!hasAttention && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 12,
                  color: 'var(--ink-muted)',
                  flexShrink: 0,
                }}
              >
                {isExpanded ? 'Hide' : 'Show'}
                <ChevronDown
                  size={15}
                  style={{
                    transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.16s ease',
                  }}
                />
              </span>
            )}
          </>
        );

        const headerStyle: React.CSSProperties = {
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: isExpanded ? '16px 18px 12px' : '11px 16px',
          background: 'transparent',
          border: 'none',
          textAlign: 'left',
          color: 'inherit',
          font: 'inherit',
        };

        return (
          <section className="panel" style={{ marginBottom: 16 }}>
            {hasAttention ? (
              <div style={headerStyle}>{headerContent}</div>
            ) : (
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls="shared-oauth-grants-grid"
                onClick={() => setGrantsExpanded((v) => !v)}
                style={{ ...headerStyle, cursor: 'pointer' }}
              >
                {headerContent}
              </button>
            )}

            {isExpanded && (
              <div
                id="shared-oauth-grants-grid"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                  gap: 10,
                  padding: '0 18px 18px',
                }}
              >
                {grants.map((grant) => {
                  const grantExp = grant.expiresAt ? getTokenExpiryBadge(Date.parse(grant.expiresAt)) : null;
                  const needsAction = grant.status !== 'active' || grantExp?.kind === 'err';
                  return (
                    <div
                      key={grant.id}
                      style={{
                        border: `1px solid ${needsAction ? 'var(--status-err)' : 'var(--border-subtle)'}`,
                        borderRadius: 10,
                        padding: '12px 14px',
                        background: 'var(--bg-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div className="flex-row" style={{ justifyContent: 'space-between', gap: 8 }}>
                        <div className="flex-row" style={{ gap: 8, minWidth: 0 }}>
                          <PlatformIcon connectorId={grant.connectorId} size={24} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {grant.label || CONNECTOR_DEFINITIONS[grant.connectorId]?.name || grant.connectorId}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                              {grant.connectionCount} linked account{grant.connectionCount === 1 ? '' : 's'}
                              {grant.lastRefreshedAt ? ` · refreshed ${formatRelativeTime(grant.lastRefreshedAt)}` : ''}
                            </div>
                          </div>
                        </div>
                        <span className={`badge ${grant.status === 'active' ? 'badge-ok' : 'badge-err'}`}>
                          {grant.status === 'needs_reauth' ? 'Reconnect Required' : grant.status}
                        </span>
                      </div>
                      <div className="flex-row" style={{ justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                          {grantExp ? (
                            <span className={`badge ${grantExp.kind === 'err' ? 'badge-err' : 'badge-warn'}`}>
                              <AlertTriangle size={11} /> {grantExp.label}
                            </span>
                          ) : (
                            <span>Auto-refresh / active grant</span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={`btn ${needsAction ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                          disabled={reconnectingGrantId === grant.id}
                          onClick={() => void handleReconnectGrant(grant)}
                        >
                          <RefreshCw size={12} className={reconnectingGrantId === grant.id ? 'spin' : ''} />
                          {reconnectingGrantId === grant.id
                            ? 'Redirecting…'
                            : grant.connectionCount > 1
                            ? `Reconnect All (${grant.connectionCount})`
                            : 'Reconnect'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })()}

      {/* Connected Accounts */}
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="panel-title">
              Connected Accounts ({hasTableFilters ? `${displayedConnections.length} of ${connections.length}` : connections.length})
            </h2>
            <p className="panel-desc">
              {canDragReorder
                ? 'Drag rows or use arrows to reorder your connected accounts.'
                : hasTableFilters
                ? 'Showing filtered accounts — clear search/filters to reorder.'
                : 'Viewing sorted list — click Save as Custom Order to lock this order in.'}
            </p>
          </div>
          <div className="flex-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {connections.length > 0 && (
              <>
                <div className="search-wrap">
                  <Search size={14} />
                  <input
                    id="sources-search-input"
                    type="search"
                    className="input search-input"
                    placeholder="Search account, ID, client…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                {connectedPlatforms.length > 1 && (
                  <select
                    className="select select-inline"
                    value={platformFilter}
                    onChange={(e) => setPlatformFilter(e.target.value)}
                    aria-label="Filter connected accounts by platform"
                  >
                    <option value="all">All Platforms</option>
                    {connectedPlatforms.map((id) => (
                      <option key={id} value={id}>
                        {CONNECTOR_DEFINITIONS[id]?.name || id}
                      </option>
                    ))}
                  </select>
                )}
                {existingClients.length > 0 && (
                  <select
                    className="select select-inline"
                    value={clientFilter}
                    onChange={(e) => setClientFilter(e.target.value)}
                    aria-label="Filter connected accounts by client"
                  >
                    <option value="all">All Clients</option>
                    {existingClients.map((cl) => (
                      <option key={cl} value={cl}>
                        {cl}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
            {connections.length > 1 && (
              <>
                <select
                  id="sources-sort-select"
                  className="select select-inline"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  aria-label="Sort connected accounts"
                >
                  <option value="custom">Sort: Custom Order</option>
                  <option value="name_asc">Sort: Name (A → Z)</option>
                  <option value="name_desc">Sort: Name (Z → A)</option>
                  <option value="platform">Sort: Platform</option>
                  <option value="rows_desc">Sort: Most Rows</option>
                  <option value="synced_desc">Sort: Recently Synced</option>
                  <option value="status">Sort: Status</option>
                </select>
                {sortMode !== 'custom' && !hasTableFilters && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={savingOrder}
                    onClick={() => void handleApplySortAsCustom()}
                  >
                    Save as Custom Order
                  </button>
                )}
              </>
            )}
            {connections.length === 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleLoadSuite} disabled={busyDemo}>
                <PlayCircle size={14} />
                {busyDemo ? 'Loading…' : 'Load 6-Channel Sandbox'}
              </button>
            )}
          </div>
        </div>

        <div className="table-wrap">
          {displayedConnections.length > 0 ? (
            <table className="data-table">
              <thead>
                <tr>
                  {canDragReorder && <th scope="col" style={{ width: 72 }}>Order</th>}
                  <th scope="col">Connection</th>
                  <th scope="col">Auth Mode</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Rows</th>
                  <th scope="col">Last Sync</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayedConnections.map((conn, idx) => {
                  const isSyncing = syncingId === conn.id || conn.status === 'syncing';
                  const isDragTarget = dragOverId === conn.id && draggingId !== conn.id;
                  const tokenWarning = getTokenExpiryBadge(conn.tokenExpiresAt);

                  return (
                    <tr
                      key={conn.id}
                      draggable={canDragReorder}
                      onDragStart={() => setDraggingId(conn.id)}
                      onDragOver={(e) => {
                        if (!canDragReorder) return;
                        e.preventDefault();
                        if (dragOverId !== conn.id) setDragOverId(conn.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverId === conn.id) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnRow(conn.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOverId(null);
                      }}
                      style={{
                        opacity: draggingId === conn.id ? 0.5 : 1,
                        boxShadow: isDragTarget ? 'inset 0 2px 0 var(--coral)' : undefined,
                      }}
                    >
                      {canDragReorder && (
                        <td>
                          <div className="flex-row" style={{ gap: 2 }}>
                            <span
                              style={{ cursor: 'grab', color: 'var(--taupe)', display: 'inline-flex', padding: '2px' }}
                              title="Drag to reorder"
                            >
                              <GripVertical size={14} />
                            </span>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px 4px' }}
                              disabled={idx === 0 || savingOrder}
                              onClick={() => moveByIndex(idx, idx - 1)}
                              title="Move up"
                              aria-label={`Move ${conn.name} up`}
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px 4px' }}
                              disabled={idx === displayedConnections.length - 1 || savingOrder}
                              onClick={() => moveByIndex(idx, idx + 1)}
                              title="Move down"
                              aria-label={`Move ${conn.name} down`}
                            >
                              <ArrowDown size={12} />
                            </button>
                          </div>
                        </td>
                      )}
                      <td>
                        <div className="flex-row" style={{ gap: 10 }}>
                          <PlatformIcon connectorId={conn.connectorId} size={30} />
                          <div>
                            <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 600 }}>{conn.name}</span>
                              {conn.clientName && <span className="client-pill">{conn.clientName}</span>}
                              {conn.includeBreakdowns && (
                                <span
                                  className="badge badge-neutral"
                                  style={{ fontSize: 10.5, padding: '1px 6px' }}
                                  title="Syncing granular breakdown dimensions"
                                >
                                  Breakdowns
                                </span>
                              )}
                            </div>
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
                        <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span
                            className={`badge ${
                              conn.status === 'connected'
                                ? 'badge-ok'
                                : conn.status === 'error' || conn.status === 'needs_reauth'
                                ? 'badge-err'
                                : 'badge-warn'
                            }`}
                            title={conn.lastError || undefined}
                          >
                            {conn.status === 'needs_reauth' ? 'Reconnect Required' : conn.status}
                          </span>
                          {tokenWarning && (
                            <span
                              className={`badge ${tokenWarning.kind === 'err' ? 'badge-err' : 'badge-warn'}`}
                              title="Reconnect via OAuth to renew this token before syncs fail."
                            >
                              <AlertTriangle size={11} /> {tokenWarning.label}
                            </span>
                          )}
                          {conn.nextRetryAt && conn.status !== 'needs_reauth' && (
                            <span className="badge badge-warn" title={`Auto-retry scheduled for ${new Date(conn.nextRetryAt).toLocaleTimeString()}`}>
                              Auto-retry scheduled
                            </span>
                          )}
                        </div>
                        {conn.lastError && (() => {
                          const isLong = conn.lastError.length > 120;
                          const isExpanded = Boolean(expandedErrorIds[conn.id]);
                          return (
                            <div
                              style={{
                                fontSize: 11,
                                color: 'var(--status-err)',
                                maxWidth: isExpanded ? 420 : 280,
                                marginTop: 3,
                                wordBreak: 'break-word',
                                lineHeight: 1.4,
                              }}
                              title={conn.lastError}
                            >
                              {isExpanded || !isLong ? conn.lastError : `${conn.lastError.slice(0, 120)}…`}
                              {isLong && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedErrorIds((prev) => ({ ...prev, [conn.id]: !prev[conn.id] }))
                                  }
                                  style={{
                                    marginLeft: 6,
                                    padding: 0,
                                    border: 'none',
                                    background: 'none',
                                    color: 'var(--ink-secondary)',
                                    textDecoration: 'underline',
                                    fontSize: 10.5,
                                    cursor: 'pointer',
                                  }}
                                >
                                  {isExpanded ? 'Less' : 'Full error'}
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="num mono">{formatNumber(conn.rowCount)}</td>
                      <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {formatRelativeTime(conn.lastSyncedAt)}
                      </td>
                      <td>
                        <div className="flex-row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          {conn.authMode === 'oauth' && (
                            <button
                              type="button"
                              className={`btn ${
                                conn.status === 'needs_reauth' || conn.status === 'error' || tokenWarning
                                  ? 'btn-primary'
                                  : 'btn-secondary'
                              } btn-sm`}
                              disabled={reconnectingId === conn.id}
                              onClick={() => void handleReconnect(conn)}
                              title="Re-authorize OAuth in place without losing history or client settings (also heals cloned siblings)"
                            >
                              <RefreshCw size={12} className={reconnectingId === conn.id ? 'spin' : ''} />
                              {reconnectingId === conn.id ? 'Redirecting…' : 'Reconnect'}
                            </button>
                          )}
                          <button
                            type="button"
                            className={`btn ${!conn.accountId || (conn.status === 'error' && conn.authMode !== 'oauth') ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                            onClick={() => setConfiguringConn(conn)}
                            title="Rename account, set Client tag, backfill history, or add accounts"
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
                            onClick={() => setDeletingConn(conn)}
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
          ) : connections.length > 0 ? (
            <div className="empty-state">
              <h3>No matching connections</h3>
              <p>Try clearing your search query or platform/client filters.</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSearchQuery('');
                  setPlatformFilter('all');
                  setClientFilter('all');
                }}
              >
                Clear Filters
              </button>
            </div>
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
            <h2 className="panel-title" style={{ fontSize: 17 }}>
              Data Source Catalog
            </h2>
            <p className="panel-desc">Zero per-connector subscription fees. Connect unlimited ad &amp; revenue accounts.</p>
          </div>
          <div className="chip-bar">
            {categories.map((cat) => (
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
                    <PlatformIcon connectorId={def.id} size={36} />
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
          isSuperAdmin={isSuperAdmin}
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
          existingClients={existingClients}
          onClose={() => setConfiguringConn(null)}
          onSaved={(msg, kind) => {
            onToast(msg, kind || 'success');
            void onRefresh();
          }}
        />
      )}

      {deletingConn && (
        <ConfirmModal
          title="Delete Connection?"
          description={`Remove "${deletingConn.name}" and delete its ${formatNumber(
            deletingConn.rowCount
          )} stored metric rows from UNO Data? This cannot be undone.`}
          confirmLabel="Delete Connection"
          busy={deletingBusy}
          onConfirm={confirmDeleteConnection}
          onCancel={() => setDeletingConn(null)}
        />
      )}
    </>
  );
};
