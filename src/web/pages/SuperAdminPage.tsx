import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Layers,
  LayoutDashboard,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AuthStatusResponse, SuperAdminOverviewData, SuperAdminWorkspaceRow } from '../../shared/types';
import { api } from '../api';

interface SuperAdminPageProps {
  auth: AuthStatusResponse;
  onWorkspaceSwitched: (nextAuth: AuthStatusResponse) => Promise<void>;
  onAuthUpdated: (nextAuth: AuthStatusResponse) => void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

function initialsFor(name: string, email: string): string {
  const base = (name || email || 'U').trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return base.slice(0, 2).toUpperCase();
}

export const SuperAdminPage: React.FC<SuperAdminPageProps> = ({
  auth,
  onWorkspaceSwitched,
  onAuthUpdated,
  onToast,
}) => {
  const [data, setData] = useState<SuperAdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsQuery, setWsQuery] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SuperAdminWorkspaceRow | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editingWsName, setEditingWsName] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getSuperAdminOverview();
      setData(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load Super Admin overview', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredWorkspaces = useMemo(() => {
    if (!data) return [];
    const q = wsQuery.trim().toLowerCase();
    if (!q) return data.workspaces;
    return data.workspaces.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.slug.toLowerCase().includes(q) ||
        (w.ownerEmail || '').toLowerCase().includes(q) ||
        (w.ownerName || '').toLowerCase().includes(q)
    );
  }, [data, wsQuery]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = userQuery.trim().toLowerCase();
    if (!q) return data.users;
    return data.users.filter(
      (u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [data, userQuery]);

  const handleInspectWorkspace = async (workspaceId: string, name: string) => {
    setBusyId(workspaceId);
    try {
      const res = await api.superAdminSwitchWorkspace(workspaceId);
      await onWorkspaceSwitched(res.auth);
      onToast(`Now inspecting workspace "${name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to switch workspace', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRenameWorkspace = async (ws: SuperAdminWorkspaceRow) => {
    const trimmed = editingWsName.trim();
    if (!trimmed) {
      onToast('Workspace name cannot be empty.', 'error');
      return;
    }
    if (trimmed === ws.name) {
      setEditingWsId(null);
      return;
    }
    setBusyId(ws.id);
    try {
      const res = await api.superAdminRenameWorkspace(ws.id, trimmed);
      onAuthUpdated(res.auth);
      onToast(`Renamed workspace to "${res.workspace.name}".`, 'success');
      setEditingWsId(null);
      setEditingWsName('');
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to rename workspace', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDeleteWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    if (deleteConfirmText.trim() !== deleteTarget.name.trim()) {
      onToast('Type the exact workspace name to confirm deletion.', 'error');
      return;
    }
    setBusyId(deleteTarget.id);
    try {
      const res = await api.superAdminDeleteWorkspace(deleteTarget.id);
      onAuthUpdated(res.auth);
      onToast(`Deleted workspace "${deleteTarget.name}".`, 'success');
      setDeleteTarget(null);
      setDeleteConfirmText('');
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete workspace', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSuperAdmin = async (userId: string, nextValue: boolean, email: string) => {
    const verb = nextValue ? 'grant Super Admin access to' : 'revoke Super Admin access from';
    if (!window.confirm(`Are you sure you want to ${verb} ${email}?`)) return;
    setBusyId(userId);
    try {
      await api.superAdminUpdateUser(userId, { isSuperAdmin: nextValue });
      onToast(`Updated Super Admin status for ${email}.`, 'success');
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update user', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyUser = async (userId: string, email: string) => {
    setBusyId(userId);
    try {
      await api.superAdminUpdateUser(userId, { emailVerified: true });
      onToast(`Marked ${email} as verified.`, 'success');
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to verify user', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {/* PLATFORM KPI STRIP */}
      <div className="sa-kpi-grid">
        <div className="sa-kpi-card">
          <div className="sa-kpi-head">
            <span className="sa-kpi-label">Total Users</span>
            <span className="sa-kpi-icon"><Users size={14} /></span>
          </div>
          <div className="sa-kpi-val">{data ? data.totals.users.toLocaleString() : '...'}</div>
        </div>

        <div className="sa-kpi-card">
          <div className="sa-kpi-head">
            <span className="sa-kpi-label">Workspaces</span>
            <span className="sa-kpi-icon"><Building2 size={14} /></span>
          </div>
          <div className="sa-kpi-val">{data ? data.totals.workspaces.toLocaleString() : '...'}</div>
        </div>

        <div className="sa-kpi-card">
          <div className="sa-kpi-head">
            <span className="sa-kpi-label">Connected Sources</span>
            <span className="sa-kpi-icon"><Layers size={14} /></span>
          </div>
          <div className="sa-kpi-val">{data ? data.totals.connections.toLocaleString() : '...'}</div>
        </div>

        <div className="sa-kpi-card">
          <div className="sa-kpi-head">
            <span className="sa-kpi-label">Dashboards</span>
            <span className="sa-kpi-icon"><LayoutDashboard size={14} /></span>
          </div>
          <div className="sa-kpi-val">{data ? data.totals.dashboards.toLocaleString() : '...'}</div>
        </div>

        <div className="sa-kpi-card">
          <div className="sa-kpi-head">
            <span className="sa-kpi-label">Active Sessions</span>
            <span className="sa-kpi-icon"><Activity size={14} /></span>
          </div>
          <div className="sa-kpi-val">{data ? data.totals.activeSessions.toLocaleString() : '...'}</div>
        </div>
      </div>

      {/* ALL WORKSPACES PANEL */}
      <section className="panel-elevated">
        <div className="panel-header-rich">
          <div className="panel-header-left">
            <div className="panel-icon-box">
              <Building2 size={17} />
            </div>
            <div>
              <h2 className="panel-title">All Workspaces ({filteredWorkspaces.length})</h2>
              <p className="panel-desc">
                Inspect or remove any non-primary workspace across the platform.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="sa-search-box">
              <Search size={14} />
              <input
                type="text"
                placeholder="Search workspaces or owners..."
                value={wsQuery}
                onChange={(e) => setWsQuery(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadOverview()}
              disabled={loading}
            >
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table-pro">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Owner</th>
                <th className="num">Members</th>
                <th className="num">Sources</th>
                <th className="num">Dashboards</th>
                <th>Created</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredWorkspaces.map((w) => {
                const isActive = auth.activeWorkspace?.id === w.id;
                const isPrimary = w.id === 'ws_default';
                return (
                  <tr key={w.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                        <span
                          className="channel-dot"
                          style={{ background: isPrimary ? '#1F6B5C' : '#FA6F61' }}
                        />
                        <div style={{ minWidth: 0 }}>
                          {editingWsId === w.id ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleSaveRenameWorkspace(w);
                              }}
                              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                            >
                              <input
                                type="text"
                                className="input"
                                value={editingWsName}
                                onChange={(e) => setEditingWsName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setEditingWsId(null);
                                    setEditingWsName('');
                                  }
                                }}
                                aria-label={`Rename ${w.name}`}
                                maxLength={120}
                                autoFocus
                                disabled={busyId === w.id}
                                style={{ height: 30, fontSize: 13, padding: '0 8px', width: 200 }}
                              />
                              <button
                                type="submit"
                                className="btn btn-primary btn-sm"
                                disabled={busyId === w.id}
                                title="Save workspace name"
                                style={{ height: 30, padding: '0 8px' }}
                              >
                                <Check size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                disabled={busyId === w.id}
                                title="Cancel rename"
                                onClick={() => {
                                  setEditingWsId(null);
                                  setEditingWsName('');
                                }}
                                style={{ height: 30, padding: '0 8px' }}
                              >
                                <X size={13} />
                              </button>
                            </form>
                          ) : (
                            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span>{w.name}</span>
                              {isPrimary && <span className="badge badge-ok">Primary</span>}
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                disabled={busyId === w.id}
                                title={`Rename ${w.name}`}
                                aria-label={`Rename ${w.name}`}
                                onClick={() => {
                                  setEditingWsId(w.id);
                                  setEditingWsName(w.name);
                                }}
                                style={{ padding: '2px 5px', height: 22, color: 'var(--ink-muted)' }}
                              >
                                <Pencil size={12} />
                              </button>
                            </div>
                          )}
                          <div className="muted mono" style={{ fontSize: 11.5, marginTop: 1 }}>{w.slug}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      {w.ownerEmail ? (
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{w.ownerName || 'Owner'}</div>
                          <div className="muted" style={{ fontSize: 12 }}>{w.ownerEmail}</div>
                        </div>
                      ) : (
                        <span className="badge badge-warn">Unclaimed</span>
                      )}
                    </td>
                    <td className="num" style={{ fontWeight: 500 }}>{w.memberCount}</td>
                    <td className="num" style={{ fontWeight: 500 }}>{w.connectionCount}</td>
                    <td className="num" style={{ fontWeight: 500 }}>{w.dashboardCount}</td>
                    <td className="mono muted" style={{ fontSize: 12 }}>
                      {new Date(w.createdAt).toLocaleDateString()}
                    </td>
                    <td className="num">
                      <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        {isActive ? (
                          <span className="badge badge-ok">Active</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busyId === w.id || !auth.user}
                            title={!auth.user ? 'Claim your Super Admin email account first' : `Inspect ${w.name}`}
                            onClick={() => handleInspectWorkspace(w.id, w.name)}
                          >
                            Inspect <ArrowRight size={13} />
                          </button>
                        )}
                        {!isPrimary && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busyId === w.id}
                            title={`Delete ${w.name}`}
                            style={{ color: 'var(--status-err)' }}
                            onClick={() => {
                              setDeleteTarget(w);
                              setDeleteConfirmText('');
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredWorkspaces.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 32 }}>
                    No matching workspaces found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* REGISTERED ACCOUNTS PANEL */}
      <section className="panel-elevated">
        <div className="panel-header-rich">
          <div className="panel-header-left">
            <div className="panel-icon-box ink">
              <Users size={17} />
            </div>
            <div>
              <h2 className="panel-title">Registered Accounts ({filteredUsers.length})</h2>
              <p className="panel-desc">
                Manage email verification and platform Super Admin privileges.
              </p>
            </div>
          </div>

          <div className="sa-search-box">
            <Search size={14} />
            <input
              type="text"
              placeholder="Search by name or email..."
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table-pro">
            <thead>
              <tr>
                <th>User</th>
                <th>Authentication</th>
                <th>Status</th>
                <th className="num">Workspaces</th>
                <th>Last Login</th>
                <th className="num">Controls</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => {
                const isSelf = auth.user?.id === u.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <div className="user-cell">
                        <span className={`user-avatar-circle ${u.isSuperAdmin ? 'teal' : ''}`}>
                          {initialsFor(u.name, u.email)}
                        </span>
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {u.name}{' '}
                            {isSelf && <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>(You)</span>}
                          </div>
                          <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {u.hasGoogle && <span className="badge badge-neutral">Google</span>}
                        {u.hasPassword && <span className="badge badge-neutral">Password</span>}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span className={`badge ${u.emailVerified ? 'badge-ok' : 'badge-warn'}`}>
                          {u.emailVerified ? 'Verified' : 'Unverified'}
                        </span>
                        {u.isSuperAdmin && <span className="badge badge-ok">Super Admin</span>}
                      </div>
                    </td>
                    <td className="num" style={{ fontWeight: 500 }}>{u.workspaceCount}</td>
                    <td className="mono muted" style={{ fontSize: 12 }}>
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'Never'}
                    </td>
                    <td className="num">
                      <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        {!u.emailVerified && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busyId === u.id}
                            onClick={() => handleVerifyUser(u.id, u.email)}
                          >
                            <CheckCircle2 size={13} /> Verify
                          </button>
                        )}
                        {!isSelf ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busyId === u.id}
                            onClick={() => handleToggleSuperAdmin(u.id, !u.isSuperAdmin, u.email)}
                          >
                            {u.isSuperAdmin ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
                            {u.isSuperAdmin ? 'Revoke Admin' : 'Make Super Admin'}
                          </button>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>Current Owner</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 32 }}>
                    No registered user accounts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* DELETE WORKSPACE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete Workspace">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <div className="modal-head">
              <h3 style={{ color: 'var(--status-err)' }}>
                <AlertTriangle size={16} /> Delete Workspace
              </h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmText('');
                }}
              >
                <X size={15} />
              </button>
            </div>
            <form
              onSubmit={handleConfirmDeleteWorkspace}
              style={{ display: 'flex', flexDirection: 'column', gap: 13, marginTop: 12 }}
            >
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
                This permanently deletes <strong>{deleteTarget.name}</strong> along with{' '}
                <strong>{deleteTarget.connectionCount}</strong> data source{deleteTarget.connectionCount === 1 ? '' : 's'},{' '}
                <strong>{deleteTarget.dashboardCount}</strong> dashboard{deleteTarget.dashboardCount === 1 ? '' : 's'},{' '}
                all synced metrics, API keys, and team memberships inside it. This action cannot be undone.
              </p>
              <div className="field-group">
                <label className="field-label" htmlFor="sa-delete-ws-confirm">
                  Type <strong>{deleteTarget.name}</strong> to confirm
                </label>
                <input
                  id="sa-delete-ws-confirm"
                  type="text"
                  className="input"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder={deleteTarget.name}
                  autoFocus
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteConfirmText('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ background: 'var(--status-err)', borderColor: 'var(--status-err)' }}
                  disabled={busyId === deleteTarget.id || deleteConfirmText.trim() !== deleteTarget.name.trim()}
                >
                  <Trash2 size={14} /> {busyId === deleteTarget.id ? 'Deleting...' : 'Delete Permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
