import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Layers,
  LayoutDashboard,
  Mail,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  SuperAdminOverviewData,
  SuperAdminWorkspaceRow,
  WaitlistEntry,
  WaitlistStatus,
} from '../../shared/types';
import { api } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { useModalA11y } from '../utils/useModalA11y';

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
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [waitlistFilter, setWaitlistFilter] = useState<'all' | WaitlistStatus>('all');
  const [waitlistQuery, setWaitlistQuery] = useState('');
  const [inviteTarget, setInviteTarget] = useState<WaitlistEntry | null>(null);
  const [inviteWorkspaceId, setInviteWorkspaceId] = useState('ws_default');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member' | 'viewer'>('member');
  const [inviteSendEmail, setInviteSendEmail] = useState(true);
  const [lastInviteUrl, setLastInviteUrl] = useState<{ email: string; url: string; emailSent: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [wsQuery, setWsQuery] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SuperAdminWorkspaceRow | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editingWsName, setEditingWsName] = useState('');
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const inviteModalRef = useModalA11y<HTMLDivElement>(
    Boolean(inviteTarget),
    () => setInviteTarget(null),
    { busy: Boolean(inviteTarget && busyId === inviteTarget.id) }
  );
  const deleteModalRef = useModalA11y<HTMLDivElement>(
    Boolean(deleteTarget),
    () => {
      setDeleteTarget(null);
      setDeleteConfirmText('');
    },
    { busy: Boolean(deleteTarget && busyId === deleteTarget.id) }
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [res, wlRes] = await Promise.all([
        api.getSuperAdminOverview(),
        api.getSuperAdminWaitlist().catch(() => ({ entries: [] as WaitlistEntry[] })),
      ]);
      setData(res);
      setWaitlist(wlRes.entries);
      if (res.workspaces.length > 0 && !res.workspaces.some((w) => w.id === inviteWorkspaceId)) {
        setInviteWorkspaceId(res.workspaces[0].id);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load Super Admin overview', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast, inviteWorkspaceId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredWaitlist = useMemo(() => {
    const q = waitlistQuery.trim().toLowerCase();
    return waitlist.filter((entry) => {
      if (waitlistFilter !== 'all' && entry.status !== waitlistFilter) return false;
      if (!q) return true;
      return (
        entry.email.toLowerCase().includes(q) ||
        entry.name.toLowerCase().includes(q) ||
        entry.company.toLowerCase().includes(q) ||
        entry.useCase.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q)
      );
    });
  }, [waitlist, waitlistFilter, waitlistQuery]);

  const pendingWaitlistCount = useMemo(
    () => waitlist.filter((e) => e.status === 'pending').length,
    [waitlist]
  );

  const handleWaitlistStatus = async (entry: WaitlistEntry, status: WaitlistStatus) => {
    setBusyId(entry.id);
    try {
      await api.superAdminUpdateWaitlist(entry.id, status);
      onToast(`Marked ${entry.email} as ${status}.`, 'success');
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update waitlist entry', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteWaitlist = (entry: WaitlistEntry) => {
    setConfirmDialog({
      title: 'Delete waitlist request',
      description: `Delete waitlist request for ${entry.email}? This action cannot be undone.`,
      confirmLabel: 'Delete request',
      onConfirm: async () => {
        setBusyId(entry.id);
        setConfirmBusy(true);
        try {
          await api.superAdminDeleteWaitlist(entry.id);
          onToast(`Removed ${entry.email} from the waitlist.`, 'success');
          setConfirmDialog(null);
          await loadOverview();
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Failed to delete waitlist entry', 'error');
        } finally {
          setBusyId(null);
          setConfirmBusy(false);
        }
      },
    });
  };

  const handleConfirmWaitlistInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteTarget) return;
    setBusyId(inviteTarget.id);
    try {
      const res = await api.superAdminInviteWaitlist(inviteTarget.id, {
        workspaceId: inviteWorkspaceId,
        role: inviteRole,
        sendEmail: inviteSendEmail,
      });
      setLastInviteUrl({ email: inviteTarget.email, url: res.inviteUrl, emailSent: res.emailSent });
      onToast(
        res.emailSent
          ? `Invitation emailed to ${inviteTarget.email}.`
          : `Invite link created for ${inviteTarget.email}. Copy it below to share.`,
        'success'
      );
      setInviteTarget(null);
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to invite waitlist user', 'error');
    } finally {
      setBusyId(null);
    }
  };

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

  const handleToggleSuperAdmin = (userId: string, nextValue: boolean, email: string) => {
    const verb = nextValue ? 'grant Super Admin access to' : 'revoke Super Admin access from';
    setConfirmDialog({
      title: nextValue ? 'Grant Super Admin access' : 'Revoke Super Admin access',
      description: `Are you sure you want to ${verb} ${email}?`,
      confirmLabel: nextValue ? 'Grant access' : 'Revoke access',
      onConfirm: async () => {
        setBusyId(userId);
        setConfirmBusy(true);
        try {
          await api.superAdminUpdateUser(userId, { isSuperAdmin: nextValue });
          onToast(`Updated Super Admin status for ${email}.`, 'success');
          setConfirmDialog(null);
          await loadOverview();
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Failed to update user', 'error');
        } finally {
          setBusyId(null);
          setConfirmBusy(false);
        }
      },
    });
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
                <th scope="col">Workspace</th>
                <th scope="col">Owner</th>
                <th scope="col" className="num">Members</th>
                <th scope="col" className="num">Sources</th>
                <th scope="col" className="num">Dashboards</th>
                <th scope="col">Created</th>
                <th scope="col" className="num">Actions</th>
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
                                aria-label="Cancel rename"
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
                                aria-label="Cancel rename"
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
                <th scope="col">User</th>
                <th scope="col">Authentication</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">Workspaces</th>
                <th scope="col">Last Login</th>
                <th scope="col" className="num">Controls</th>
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

      {/* WAITLIST REQUESTS */}
      <section className="panel-elevated" style={{ marginTop: 22 }}>
        <div className="panel-header-rich">
          <div className="panel-header-left">
            <div className="panel-icon-box">
              <Mail size={18} />
            </div>
            <div>
              <h2 className="panel-title">
                Waitlist Requests{' '}
                <span className="badge badge-neutral" style={{ marginLeft: 6 }}>
                  {pendingWaitlistCount} pending
                </span>
              </h2>
              <p className="panel-subtitle">
                Approve public waitlist signups from <code>/waitlist</code> and issue personal workspace invitations.
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {(['all', 'pending', 'invited', 'declined'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`btn btn-sm ${waitlistFilter === st ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setWaitlistFilter(st)}
                  style={{ textTransform: 'capitalize' }}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="search-input-wrap" style={{ minWidth: 200 }}>
              <Search size={14} className="search-icon" />
              <input
                type="text"
                className="input"
                value={waitlistQuery}
                onChange={(e) => setWaitlistQuery(e.target.value)}
                placeholder="Search waitlist..."
              />
            </div>
          </div>
        </div>

        {lastInviteUrl && (
          <div
            style={{
              margin: '16px 24px 0',
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid #1F6B5C40',
              background: '#1F6B5C0F',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ fontSize: 13, color: '#1C1613', minWidth: 0 }}>
              <strong>Invite ready for {lastInviteUrl.email}:</strong>{' '}
              <span className="muted">
                {lastInviteUrl.emailSent ? 'Email sent.' : 'Share link manually:'}
              </span>{' '}
              <code style={{ wordBreak: 'break-all' }}>{lastInviteUrl.url}</code>
            </div>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(lastInviteUrl.url);
                  onToast('Invite link copied to clipboard.', 'success');
                }}
              >
                <Copy size={13} /> Copy Link
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setLastInviteUrl(null)}
                aria-label="Dismiss invite link"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Requester</th>
                <th scope="col">Company &amp; Use Case</th>
                <th scope="col">Source</th>
                <th scope="col">Status</th>
                <th scope="col">Submitted</th>
                <th scope="col" className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredWaitlist.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                      {entry.name || entry.email}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {entry.email}
                    </div>
                    {entry.notes && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 3, maxWidth: 280 }}>
                        {entry.notes}
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ fontSize: 13 }}>{entry.company || '-'}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{entry.useCase || 'General'}</div>
                  </td>
                  <td>
                    <span className="badge badge-neutral">{entry.source || 'web'}</span>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        entry.status === 'invited'
                          ? 'badge-ok'
                          : entry.status === 'declined'
                            ? 'badge-neutral'
                            : 'badge-warn'
                      }`}
                      style={{ textTransform: 'capitalize' }}
                    >
                      {entry.status}
                    </span>
                    {entry.invitedWorkspaceName && (
                      <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                        {entry.invitedWorkspaceName}
                      </div>
                    )}
                  </td>
                  <td className="mono muted" style={{ fontSize: 12 }}>
                    {new Date(entry.createdAt).toLocaleDateString()}
                  </td>
                  <td className="num">
                    <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyId === entry.id}
                        onClick={() => {
                          setInviteTarget(entry);
                          setInviteRole('member');
                          setInviteSendEmail(true);
                          if (data?.workspaces[0]) {
                            setInviteWorkspaceId((prev) =>
                              data.workspaces.some((w) => w.id === prev) ? prev : data.workspaces[0].id
                            );
                          }
                        }}
                      >
                        <Mail size={13} /> {entry.status === 'invited' ? 'Re-invite' : 'Invite'}
                      </button>
                      {entry.status === 'pending' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={busyId === entry.id}
                          onClick={() => handleWaitlistStatus(entry, 'declined')}
                        >
                          Decline
                        </button>
                      ) : entry.status === 'declined' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={busyId === entry.id}
                          onClick={() => handleWaitlistStatus(entry, 'pending')}
                        >
                          Reopen
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busyId === entry.id}
                        title="Delete waitlist entry"
                        onClick={() => handleDeleteWaitlist(entry)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filteredWaitlist.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 32 }}>
                    No waitlist requests match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* INVITE FROM WAITLIST MODAL */}
      {inviteTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Invite Waitlist Requester">
          <div className="modal-card" style={{ maxWidth: 460 }} ref={inviteModalRef}>
            <div className="modal-head">
              <h3>
                <Mail size={16} /> Invite {inviteTarget.email}
              </h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setInviteTarget(null)}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <form
              onSubmit={handleConfirmWaitlistInvite}
              style={{ display: 'flex', flexDirection: 'column', gap: 13, marginTop: 12 }}
            >
              <div className="field-group">
                <label className="field-label" htmlFor="sa-wl-ws">Workspace</label>
                <select
                  id="sa-wl-ws"
                  className="input"
                  value={inviteWorkspaceId}
                  onChange={(e) => setInviteWorkspaceId(e.target.value)}
                  required
                >
                  {(data?.workspaces || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="sa-wl-role">Role</label>
                <select
                  id="sa-wl-role"
                  className="input"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member' | 'viewer')}
                >
                  <option value="member">Member (manage sources &amp; reports)</option>
                  <option value="viewer">Viewer (read-only dashboards)</option>
                  <option value="admin">Admin (full workspace control)</option>
                </select>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={inviteSendEmail}
                  onChange={(e) => setInviteSendEmail(e.target.checked)}
                />
                <span>Email the invitation link directly (replies go to support@unomarketing.net)</span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setInviteTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={busyId === inviteTarget.id}>
                  <Mail size={14} /> {busyId === inviteTarget.id ? 'Creating...' : 'Create Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE WORKSPACE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete Workspace">
          <div className="modal-card" style={{ maxWidth: 460 }} ref={deleteModalRef}>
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
                aria-label="Close"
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

      {confirmDialog && (
        <ConfirmModal
          title={confirmDialog.title}
          description={confirmDialog.description}
          confirmLabel={confirmDialog.confirmLabel}
          busy={confirmBusy}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => { if (!confirmBusy) setConfirmDialog(null); }}
        />
      )}
    </div>
  );
};
