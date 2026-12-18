import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  CheckCircle2,
  Layers,
  LayoutDashboard,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AuthStatusResponse, SuperAdminOverviewData } from '../../shared/types';
import { api } from '../api';

interface SuperAdminPageProps {
  auth: AuthStatusResponse;
  onWorkspaceSwitched: (nextAuth: AuthStatusResponse) => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const SuperAdminPage: React.FC<SuperAdminPageProps> = ({
  auth,
  onWorkspaceSwitched,
  onToast,
}) => {
  const [data, setData] = useState<SuperAdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsQuery, setWsQuery] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* PLATFORM KPI STRIP */}
      <div className="sa-kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label"><Users size={14} /> Total Users</div>
          <div className="kpi-value">{data ? data.totals.users.toLocaleString() : '...'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><Building2 size={14} /> Workspaces</div>
          <div className="kpi-value">{data ? data.totals.workspaces.toLocaleString() : '...'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><Layers size={14} /> Connected Sources</div>
          <div className="kpi-value">{data ? data.totals.connections.toLocaleString() : '...'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><LayoutDashboard size={14} /> Dashboards</div>
          <div className="kpi-value">{data ? data.totals.dashboards.toLocaleString() : '...'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><Activity size={14} /> Active Sessions</div>
          <div className="kpi-value">{data ? data.totals.activeSessions.toLocaleString() : '...'}</div>
        </div>
      </div>

      {/* ALL WORKSPACES TABLE */}
      <section className="card">
        <div className="section-head" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Building2 size={17} /> All Workspaces ({filteredWorkspaces.length})
            </h2>
            <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Inspect any customer workspace with full visibility across connections, data, and dashboards.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div className="sa-search-box">
              <Search size={14} />
              <input
                type="text"
                placeholder="Search workspaces or owners..."
                value={wsQuery}
                onChange={(e) => setWsQuery(e.target.value)}
              />
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadOverview()} disabled={loading}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="table">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Owner</th>
                <th>Members</th>
                <th>Sources</th>
                <th>Dashboards</th>
                <th>Created</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredWorkspaces.map((w) => {
                const isActive = auth.activeWorkspace?.id === w.id;
                return (
                  <tr key={w.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {w.name}
                        {w.id === 'ws_default' && (
                          <span className="badge badge-ok" style={{ marginLeft: 8 }}>Primary</span>
                        )}
                      </div>
                      <div className="muted mono" style={{ fontSize: 11 }}>{w.slug}</div>
                    </td>
                    <td>
                      {w.ownerEmail ? (
                        <>
                          <div style={{ fontSize: 13, fontWeight: 500 }}>{w.ownerName || 'Owner'}</div>
                          <div className="muted" style={{ fontSize: 12 }}>{w.ownerEmail}</div>
                        </>
                      ) : (
                        <span className="badge badge-warn">Unclaimed</span>
                      )}
                    </td>
                    <td>{w.memberCount}</td>
                    <td>{w.connectionCount}</td>
                    <td>{w.dashboardCount}</td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {new Date(w.createdAt).toLocaleDateString()}
                    </td>
                    <td style={{ textAlign: 'right' }}>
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
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredWorkspaces.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 20 }}>
                    No matching workspaces found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ALL USERS TABLE */}
      <section className="card">
        <div className="section-head" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={17} /> Registered Accounts ({filteredUsers.length})
            </h2>
            <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Manage user verification and platform Super Admin privileges.
            </p>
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

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="table">
            <thead>
              <tr>
                <th>User</th>
                <th>Auth</th>
                <th>Status</th>
                <th>Workspaces</th>
                <th>Last Login</th>
                <th style={{ textAlign: 'right' }}>Controls</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => {
                const isSelf = auth.user?.id === u.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {u.name} {isSelf && <span className="muted" style={{ fontWeight: 400 }}>(You)</span>}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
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
                    <td>{u.workspaceCount}</td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'Never'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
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
                        {!isSelf && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busyId === u.id}
                            onClick={() => handleToggleSuperAdmin(u.id, !u.isSuperAdmin, u.email)}
                          >
                            {u.isSuperAdmin ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
                            {u.isSuperAdmin ? 'Revoke Admin' : 'Make Super Admin'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 20 }}>
                    No registered user accounts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
