import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  KeyRound,
  Mail,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  WorkspaceInvitationSummary,
  WorkspaceMemberSummary,
  WorkspaceRole,
  WorkspaceThemePreset,
} from '../../shared/types';
import { api } from '../api';
import { WORKSPACE_THEME_LIST, WORKSPACE_THEMES } from '../content/workspaceThemes';

interface TeamPageProps {
  auth: AuthStatusResponse;
  onAuthRefresh: () => Promise<void>;
  onWorkspaceSwitched: (nextAuth: AuthStatusResponse) => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const ROLE_META: Record<WorkspaceRole, { label: string; desc: string; badgeClass: string }> = {
  owner: {
    label: 'Owner',
    desc: 'Full control over workspace, team, and connected sources',
    badgeClass: 'badge-ok',
  },
  admin: {
    label: 'Admin',
    desc: 'Manage team, invitations, API keys, data sources, and dashboards',
    badgeClass: 'badge-ok',
  },
  member: {
    label: 'Member',
    desc: 'Connect sources, sync data, and build AI & Studio dashboards',
    badgeClass: 'badge-neutral',
  },
  viewer: {
    label: 'Viewer',
    desc: 'Read-only access to workspace overview, attribution, and dashboards',
    badgeClass: 'badge-neutral',
  },
  client: {
    label: 'Client Portal',
    desc: 'Streamlined portal restricted to a single assigned client scope',
    badgeClass: 'badge-warn',
  },
};

function initialsFor(name: string, email: string): string {
  const base = (name || email || 'U').trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return base.slice(0, 2).toUpperCase();
}

export const TeamPage: React.FC<TeamPageProps> = ({
  auth,
  onAuthRefresh,
  onWorkspaceSwitched,
  onToast,
}) => {
  const isClientUser = auth.role === 'client' && !auth.isSuperAdmin;
  const canManageTeam = auth.role === 'owner' || auth.role === 'admin' || auth.isSuperAdmin;
  const canDeleteWorkspace =
    (auth.role === 'owner' || auth.isSuperAdmin) &&
    Boolean(auth.activeWorkspace) &&
    auth.activeWorkspace?.id !== 'ws_default';

  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitationSummary[]>([]);
  const [availableClients, setAvailableClients] = useState<string[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(false);

  const [wsName, setWsName] = useState(auth.activeWorkspace?.name || '');
  const [wsBrandColor, setWsBrandColor] = useState(auth.activeWorkspace?.brandColor || '#1F6B5C');
  const [wsThemePreset, setWsThemePreset] = useState<WorkspaceThemePreset>(
    auth.activeWorkspace?.themePreset === 'keck_usc' ? 'keck_usc' : 'default'
  );
  const [wsLogoUrl, setWsLogoUrl] = useState(auth.activeWorkspace?.logoUrl || '');
  const [savingWs, setSavingWs] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingWs, setDeletingWs] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<WorkspaceRole, 'owner'>>('member');
  const [inviteClientScope, setInviteClientScope] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [latestInviteLink, setLatestInviteLink] = useState<{
    email: string;
    role: string;
    url: string;
    emailSent: boolean;
    warning?: string;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<WorkspaceRole>('member');
  const [editClientScope, setEditClientScope] = useState('');

  const [profileName, setProfileName] = useState(auth.user?.name || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [resendingVerify, setResendingVerify] = useState(false);

  useEffect(() => {
    setWsName(auth.activeWorkspace?.name || '');
    setWsBrandColor(auth.activeWorkspace?.brandColor || '#1F6B5C');
    setWsThemePreset(auth.activeWorkspace?.themePreset === 'keck_usc' ? 'keck_usc' : 'default');
    setWsLogoUrl(auth.activeWorkspace?.logoUrl || '');
  }, [
    auth.activeWorkspace?.id,
    auth.activeWorkspace?.name,
    auth.activeWorkspace?.brandColor,
    auth.activeWorkspace?.themePreset,
    auth.activeWorkspace?.logoUrl,
  ]);

  useEffect(() => {
    setProfileName(auth.user?.name || '');
  }, [auth.user?.name]);

  const loadTeam = useCallback(async () => {
    if (isClientUser) return;
    setLoadingTeam(true);
    try {
      const res = await api.listWorkspaceMembers();
      setMembers(res.members);
      setInvitations(res.invitations);
      setAvailableClients(res.availableClients);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load workspace team', 'error');
    } finally {
      setLoadingTeam(false);
    }
  }, [isClientUser, onToast]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam, auth.activeWorkspace?.id]);

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    setSavingWs(true);
    try {
      await api.updateCurrentWorkspace({
        name: wsName.trim(),
        brandColor: wsBrandColor,
        themePreset: wsThemePreset,
        logoUrl: wsLogoUrl.trim() || null,
      });
      await onAuthRefresh();
      onToast('Workspace settings saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update workspace', 'error');
    } finally {
      setSavingWs(false);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    if (inviteRole === 'client' && !inviteClientScope.trim()) {
      onToast('Enter or choose a Client Name scope for Client Portal users.', 'error');
      return;
    }
    setSendingInvite(true);
    try {
      const res = await api.createWorkspaceInvitation({
        email: inviteEmail.trim(),
        role: inviteRole,
        clientScope: inviteRole === 'client' ? inviteClientScope.trim() : null,
        sendEmail: true,
      });
      setLatestInviteLink({
        email: res.invitation.email,
        role: ROLE_META[res.invitation.role]?.label || res.invitation.role,
        url: res.inviteUrl,
        emailSent: res.emailSent,
        warning: res.warning,
      });
      setInviteEmail('');
      setInviteClientScope('');
      onToast(
        res.emailSent
          ? `Invitation emailed to ${res.invitation.email}.`
          : 'Invitation link created. Copy and share it directly below.',
        'success'
      );
      await loadTeam();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create invitation', 'error');
    } finally {
      setSendingInvite(false);
    }
  };

  const handleCopyInviteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      onToast('Invite link copied to clipboard.', 'success');
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      onToast('Could not copy automatically. Select and copy the link manually.', 'error');
    }
  };

  const handleRevokeInvite = async (id: string) => {
    try {
      await api.revokeWorkspaceInvitation(id);
      onToast('Invitation revoked.', 'success');
      await loadTeam();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to revoke invitation', 'error');
    }
  };

  const handleSaveMemberRole = async (userId: string) => {
    if (editRole === 'client' && !editClientScope.trim()) {
      onToast('Client Portal users require a Client Name scope.', 'error');
      return;
    }
    try {
      await api.updateWorkspaceMember(userId, {
        role: editRole,
        clientScope: editRole === 'client' ? editClientScope.trim() : null,
      });
      setEditingMemberId(null);
      onToast('Member role updated.', 'success');
      await loadTeam();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update role', 'error');
    }
  };

  const handleRemoveMember = async (member: WorkspaceMemberSummary) => {
    if (!window.confirm(`Remove ${member.name} (${member.email}) from ${auth.activeWorkspace?.name || 'this workspace'}?`)) {
      return;
    }
    try {
      await api.removeWorkspaceMember(member.userId);
      onToast(`Removed ${member.email} from workspace.`, 'success');
      await loadTeam();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove member', 'error');
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) return;
    setSavingProfile(true);
    try {
      await api.updateProfile(profileName.trim());
      await onAuthRefresh();
      onToast('Profile updated.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      onToast('New password must be at least 8 characters.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      onToast('New passwords do not match.', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await api.changePassword(auth.user?.hasPassword ? currentPassword : undefined, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await onAuthRefresh();
      onToast('Password updated successfully.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update password', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleResendVerification = async () => {
    setResendingVerify(true);
    try {
      const res = await api.resendVerification();
      if (res.alreadyVerified) {
        onToast('Your email is already verified.', 'success');
        await onAuthRefresh();
      } else if (res.sent) {
        onToast('Verification email sent. Check your inbox.', 'success');
      } else {
        onToast(res.warning || 'Email delivery is not configured on this server.', 'error');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to resend verification', 'error');
    } finally {
      setResendingVerify(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {!isClientUser && (
        <>
          {/* TOP 2-COLUMN PANEL GRID: WORKSPACE SETTINGS & INVITATIONS */}
          <div className="team-top-grid">
            <section className="panel-elevated" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="panel-header-rich">
                <div className="panel-header-left">
                  <div className="panel-icon-box">
                    <Building2 size={17} />
                  </div>
                  <div>
                    <h2 className="panel-title">Workspace Settings</h2>
                    <p className="panel-desc">Identity and accent styling for team members and invited clients.</p>
                  </div>
                </div>
                <span className={`badge ${ROLE_META[auth.role || 'member']?.badgeClass || 'badge-neutral'}`}>
                  {ROLE_META[auth.role || 'member']?.label || auth.role}
                </span>
              </div>

              <form
                onSubmit={handleSaveWorkspace}
                className="panel-body-rich team-form-grid"
                style={{ flex: 1, justifyContent: 'space-between' }}
              >
                <div className="team-form-grid">
                  <div className="field-group">
                    <label className="field-label" htmlFor="ws-name-input">Workspace Name</label>
                    <input
                      id="ws-name-input"
                      type="text"
                      className="input"
                      value={wsName}
                      onChange={(e) => setWsName(e.target.value)}
                      disabled={!canManageTeam}
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="ws-color-input">Accent Color</label>
                    <div className="color-picker-row">
                      <input
                        id="ws-color-input"
                        type="color"
                        className="color-swatch-input"
                        value={wsBrandColor}
                        onChange={(e) => setWsBrandColor(e.target.value)}
                        disabled={!canManageTeam}
                      />
                      <input
                        type="text"
                        className="input mono"
                        value={wsBrandColor}
                        onChange={(e) => setWsBrandColor(e.target.value)}
                        disabled={!canManageTeam}
                        style={{ maxWidth: 140 }}
                      />
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="ws-theme-select">Environment Theme</label>
                    <select
                      id="ws-theme-select"
                      className="select"
                      value={wsThemePreset}
                      disabled={!canManageTeam}
                      onChange={(e) => {
                        const next = e.target.value as WorkspaceThemePreset;
                        setWsThemePreset(next);
                        const def = WORKSPACE_THEMES[next];
                        setWsBrandColor(def.brandColor);
                        setWsLogoUrl(def.logoUrl || '');
                      }}
                    >
                      {WORKSPACE_THEME_LIST.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="ws-logo-input">Header Logo URL</label>
                    <input
                      id="ws-logo-input"
                      type="text"
                      className="input mono"
                      value={wsLogoUrl}
                      onChange={(e) => setWsLogoUrl(e.target.value)}
                      placeholder="/keck-medicine-usc-logo.png"
                      disabled={!canManageTeam}
                    />
                  </div>
                </div>

                {canManageTeam && (
                  <div className="team-card-footer">
                    <span className="muted" style={{ fontSize: 12 }}>Applies across sidebar switcher &amp; invites.</span>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={savingWs}>
                      {savingWs ? 'Saving...' : 'Save Workspace'}
                    </button>
                  </div>
                )}
              </form>
            </section>

            <section className="panel-elevated" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="panel-header-rich">
                <div className="panel-header-left">
                  <div className="panel-icon-box coral">
                    <UserPlus size={17} />
                  </div>
                  <div>
                    <h2 className="panel-title">Invite Teammate or Client</h2>
                    <p className="panel-desc">Grant team roles or spin up a scoped Client Portal invitation link.</p>
                  </div>
                </div>
              </div>

              <div className="panel-body-rich" style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                {!canManageTeam ? (
                  <div className="muted" style={{ fontSize: 13.5 }}>
                    Only Workspace Owners and Admins can send new invitations.
                  </div>
                ) : (
                  <form onSubmit={handleSendInvite} className="team-form-grid" style={{ flex: 1, justifyContent: 'space-between' }}>
                    <div className="team-form-grid">
                      <div className="field-group">
                        <label className="field-label" htmlFor="invite-email-input">Recipient Email</label>
                        <input
                          id="invite-email-input"
                          type="email"
                          className="input"
                          value={inviteEmail}
                          onChange={(e) => setInviteEmail(e.target.value)}
                          placeholder="colleague@agency.com or client@brand.com"
                          required
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label" htmlFor="invite-role-select">Access Role</label>
                        <select
                          id="invite-role-select"
                          className="input"
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value as Exclude<WorkspaceRole, 'owner'>)}
                        >
                          <option value="admin">Admin (full team, keys &amp; data management)</option>
                          <option value="member">Member (connect sources &amp; build dashboards)</option>
                          <option value="viewer">Viewer (read-only across workspace)</option>
                          <option value="client">Client Portal (locked to one client&apos;s data &amp; dashboards)</option>
                        </select>
                      </div>

                      {inviteRole === 'client' && (
                        <div className="field-group">
                          <label className="field-label" htmlFor="invite-client-scope">Client Name Scope</label>
                          <input
                            id="invite-client-scope"
                            type="text"
                            list="uno-available-clients"
                            className="input"
                            value={inviteClientScope}
                            onChange={(e) => setInviteClientScope(e.target.value)}
                            placeholder="e.g. Acme Corp (matches Client Name on connections)"
                            required
                          />
                          <datalist id="uno-available-clients">
                            {availableClients.map((c) => (
                              <option key={c} value={c} />
                            ))}
                          </datalist>
                        </div>
                      )}
                    </div>

                    <div className="team-card-footer">
                      <span className="muted" style={{ fontSize: 12 }}>Generates a 7-day single-use invite link.</span>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={sendingInvite}>
                        <Mail size={14} /> {sendingInvite ? 'Creating Invite...' : 'Send Invitation'}
                      </button>
                    </div>
                  </form>
                )}

                {latestInviteLink && (
                  <div className="invite-link-callout">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <strong style={{ fontSize: 13 }}>
                        Invite ready for {latestInviteLink.email} ({latestInviteLink.role})
                      </strong>
                      <span className={`badge ${latestInviteLink.emailSent ? 'badge-ok' : 'badge-warn'}`}>
                        {latestInviteLink.emailSent ? 'Email Sent' : 'Share Link Manually'}
                      </span>
                    </div>
                    <div className="invite-link-row">
                      <input type="text" className="input mono" readOnly value={latestInviteLink.url} />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleCopyInviteUrl(latestInviteLink.url)}
                      >
                        {copiedUrl ? <Check size={14} /> : <Copy size={14} />}
                        {copiedUrl ? 'Copied' : 'Copy Link'}
                      </button>
                    </div>
                    {latestInviteLink.warning && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{latestInviteLink.warning}</div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* WORKSPACE MEMBERS PANEL */}
          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box ink">
                  <Users size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Workspace Members</h2>
                  <p className="panel-desc">
                    People with active access to {auth.activeWorkspace?.name || 'this workspace'}.
                  </p>
                </div>
              </div>
              <span className="badge badge-neutral mono">{members.length} ACTIVE</span>
            </div>

            {loadingTeam ? (
              <div className="panel-body-rich muted" style={{ fontSize: 13.5 }}>Loading team members...</div>
            ) : members.length === 0 ? (
              <div className="panel-body-rich muted" style={{ fontSize: 13.5 }}>
                No user accounts are attached yet. Claim your Super Admin Owner account above to populate workspace ownership.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table-pro">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Role</th>
                      <th>Data Scope</th>
                      <th>Status</th>
                      {canManageTeam && <th className="num">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => {
                      const isEditing = editingMemberId === m.userId;
                      const isSelf = auth.user?.id === m.userId;
                      return (
                        <tr key={m.id}>
                          <td>
                            <div className="user-cell">
                              <span className={`user-avatar-circle ${m.role === 'owner' ? 'teal' : ''}`}>
                                {initialsFor(m.name, m.email)}
                              </span>
                              <div>
                                <div style={{ fontWeight: 600 }}>
                                  {m.name}{' '}
                                  {isSelf && <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>(You)</span>}
                                </div>
                                <div className="muted" style={{ fontSize: 12 }}>{m.email}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            {isEditing ? (
                              <select
                                className="attr-select"
                                value={editRole}
                                onChange={(e) => setEditRole(e.target.value as WorkspaceRole)}
                              >
                                {(auth.role === 'owner' || auth.isSuperAdmin) && <option value="owner">Owner</option>}
                                <option value="admin">Admin</option>
                                <option value="member">Member</option>
                                <option value="viewer">Viewer</option>
                                <option value="client">Client Portal</option>
                              </select>
                            ) : (
                              <span className={`badge ${ROLE_META[m.role]?.badgeClass || 'badge-neutral'}`}>
                                {ROLE_META[m.role]?.label || m.role}
                              </span>
                            )}
                          </td>
                          <td>
                            {isEditing && editRole === 'client' ? (
                              <input
                                type="text"
                                list="uno-available-clients"
                                className="input"
                                value={editClientScope}
                                onChange={(e) => setEditClientScope(e.target.value)}
                                placeholder="Client Name"
                                style={{ padding: '7px 10px', fontSize: 13, maxWidth: 200 }}
                              />
                            ) : m.clientScope ? (
                              <span className="badge badge-warn">{m.clientScope}</span>
                            ) : (
                              <span className="muted" style={{ fontSize: 12.5 }}>All workspace data</span>
                            )}
                          </td>
                          <td>
                            <span className={`badge ${m.emailVerified ? 'badge-ok' : 'badge-warn'}`}>
                              {m.emailVerified ? 'Verified' : 'Unverified'}
                            </span>
                          </td>
                          {canManageTeam && (
                            <td className="num">
                              {isEditing ? (
                                <div style={{ display: 'inline-flex', gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => handleSaveMemberRole(m.userId)}
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => setEditingMemberId(null)}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => {
                                      setEditingMemberId(m.userId);
                                      setEditRole(m.role);
                                      setEditClientScope(m.clientScope || '');
                                    }}
                                  >
                                    Edit Role
                                  </button>
                                  {!isSelf && (
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      title="Remove member"
                                      style={{ color: 'var(--status-err)' }}
                                      onClick={() => handleRemoveMember(m)}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* PENDING INVITATIONS PANEL */}
          {invitations.length > 0 && (
            <section className="panel-elevated">
              <div className="panel-header-rich">
                <div className="panel-header-left">
                  <div className="panel-icon-box">
                    <Mail size={17} />
                  </div>
                  <div>
                    <h2 className="panel-title">Pending Invitations</h2>
                    <p className="panel-desc">Active single-use invitation links awaiting acceptance.</p>
                  </div>
                </div>
                <span className="badge badge-warn mono">{invitations.length} PENDING</span>
              </div>
              <div className="table-wrap">
                <table className="data-table-pro">
                  <thead>
                    <tr>
                      <th>Recipient Email</th>
                      <th>Role</th>
                      <th>Client Scope</th>
                      <th>Expires</th>
                      {canManageTeam && <th className="num">Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {invitations.map((inv) => (
                      <tr key={inv.id}>
                        <td style={{ fontWeight: 600 }}>{inv.email}</td>
                        <td>
                          <span className={`badge ${ROLE_META[inv.role]?.badgeClass || 'badge-neutral'}`}>
                            {ROLE_META[inv.role]?.label || inv.role}
                          </span>
                        </td>
                        <td>{inv.clientScope || <span className="muted">All workspace data</span>}</td>
                        <td className="mono muted" style={{ fontSize: 12 }}>
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </td>
                        {canManageTeam && (
                          <td className="num">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ color: 'var(--status-err)' }}
                              onClick={() => handleRevokeInvite(inv.id)}
                            >
                              Revoke
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* MY ACCOUNT & PASSWORD PANELS */}
      {auth.user && (
        <div className="team-top-grid">
          <section className="panel-elevated" style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box">
                  <UserCheck size={17} />
                </div>
                <div>
                  <h2 className="panel-title">My Account</h2>
                  <p className="panel-desc">Signed in as <strong>{auth.user.email}</strong></p>
                </div>
              </div>
              <span className={`badge ${auth.user.emailVerified ? 'badge-ok' : 'badge-warn'}`}>
                {auth.user.emailVerified ? 'Email Verified' : 'Unverified Email'}
              </span>
            </div>

            <form
              onSubmit={handleUpdateProfile}
              className="panel-body-rich team-form-grid"
              style={{ flex: 1, justifyContent: 'space-between' }}
            >
              <div className="team-form-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="acct-name-input">Display Name</label>
                  <input
                    id="acct-name-input"
                    type="text"
                    className="input"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <span className="badge badge-neutral">
                    <Shield size={12} /> {auth.user.hasGoogle ? 'Google Sign-In Linked' : 'Email & Password'}
                  </span>
                  {auth.isSuperAdmin && <span className="badge badge-ok">Platform Super Admin</span>}
                  {auth.clientScope && <span className="badge badge-warn">Client Scope: {auth.clientScope}</span>}
                </div>
              </div>

              <div className="team-card-footer">
                {!auth.user.emailVerified ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={resendingVerify}
                    onClick={handleResendVerification}
                  >
                    <Mail size={13} /> {resendingVerify ? 'Sending...' : 'Resend Verification'}
                  </button>
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>Account security verified.</span>
                )}
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
                  {savingProfile ? 'Saving...' : 'Update Profile'}
                </button>
              </div>
            </form>
          </section>

          <section className="panel-elevated" style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box ink">
                  <KeyRound size={17} />
                </div>
                <div>
                  <h2 className="panel-title">
                    {auth.user.hasPassword ? 'Change Password' : 'Set Account Password'}
                  </h2>
                  <p className="panel-desc">
                    {auth.user.hasPassword
                      ? 'Update your UNO Data sign-in password.'
                      : 'Add a password so you can also sign in with email and password.'}
                  </p>
                </div>
              </div>
            </div>

            <form
              onSubmit={handleChangePassword}
              className="panel-body-rich team-form-grid"
              style={{ flex: 1, justifyContent: 'space-between' }}
            >
              <div className="team-form-grid">
                {auth.user.hasPassword && (
                  <div className="field-group">
                    <label className="field-label" htmlFor="acct-cur-pw">Current Password</label>
                    <input
                      id="acct-cur-pw"
                      type="password"
                      className="input"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                    />
                  </div>
                )}
                <div className="field-group">
                  <label className="field-label" htmlFor="acct-new-pw">New Password</label>
                  <input
                    id="acct-new-pw"
                    type="password"
                    className="input"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    minLength={8}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="acct-confirm-pw">Confirm New Password</label>
                  <input
                    id="acct-confirm-pw"
                    type="password"
                    className="input"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    minLength={8}
                    required
                  />
                </div>
              </div>

              <div className="team-card-footer">
                <span className="muted" style={{ fontSize: 12 }}>Minimum 8 characters.</span>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingPassword}>
                  {savingPassword ? 'Updating...' : 'Save Password'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* DANGER ZONE: DELETE WORKSPACE */}
      {!isClientUser && canDeleteWorkspace && auth.activeWorkspace && (
        <section className="panel-elevated danger-panel">
          <div className="panel-header-rich" style={{ background: 'transparent', borderBottom: 'none' }}>
            <div className="panel-header-left">
              <div className="panel-icon-box danger">
                <AlertTriangle size={17} />
              </div>
              <div>
                <h2 className="panel-title" style={{ color: 'var(--status-err)' }}>Danger Zone</h2>
                <p className="panel-desc">
                  Permanently delete <strong>{auth.activeWorkspace.name}</strong> and all connections, metrics,
                  dashboards, API keys, and team memberships inside it.
                </p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ background: 'var(--status-err)', borderColor: 'var(--status-err)' }}
              onClick={() => {
                setDeleteConfirmText('');
                setDeleteModalOpen(true);
              }}
            >
              <Trash2 size={14} /> Delete Workspace
            </button>
          </div>
        </section>
      )}

      {/* DELETE WORKSPACE CONFIRMATION MODAL */}
      {deleteModalOpen && auth.activeWorkspace && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete Workspace">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <div className="modal-head">
              <h3 style={{ color: 'var(--status-err)' }}>
                <AlertTriangle size={16} /> Delete Workspace
              </h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeleteModalOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!auth.activeWorkspace) return;
                if (deleteConfirmText.trim() !== auth.activeWorkspace.name.trim()) {
                  onToast('Type the exact workspace name to confirm deletion.', 'error');
                  return;
                }
                setDeletingWs(true);
                try {
                  const deletedName = auth.activeWorkspace.name;
                  const res = await api.deleteCurrentWorkspace();
                  setDeleteModalOpen(false);
                  setDeleteConfirmText('');
                  await onWorkspaceSwitched(res.auth);
                  onToast(`Deleted workspace "${deletedName}".`, 'success');
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'Failed to delete workspace', 'error');
                } finally {
                  setDeletingWs(false);
                }
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 13, marginTop: 12 }}
            >
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
                This permanently deletes <strong>{auth.activeWorkspace.name}</strong> along with every connected data
                source, synced metric row, dashboard, destination, schedule, API key, and member assignment inside it.
                This action cannot be undone.
              </p>
              <div className="field-group">
                <label className="field-label" htmlFor="team-delete-ws-confirm">
                  Type <strong>{auth.activeWorkspace.name}</strong> to confirm
                </label>
                <input
                  id="team-delete-ws-confirm"
                  type="text"
                  className="input"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder={auth.activeWorkspace.name}
                  autoFocus
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setDeleteModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ background: 'var(--status-err)', borderColor: 'var(--status-err)' }}
                  disabled={deletingWs || deleteConfirmText.trim() !== auth.activeWorkspace.name.trim()}
                >
                  <Trash2 size={14} /> {deletingWs ? 'Deleting...' : 'Delete Permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
