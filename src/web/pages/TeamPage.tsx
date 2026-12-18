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
} from '../../shared/types';
import { api } from '../api';

interface TeamPageProps {
  auth: AuthStatusResponse;
  onAuthRefresh: () => Promise<void>;
  onWorkspaceSwitched: (nextAuth: AuthStatusResponse) => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

const ROLE_META: Record<WorkspaceRole, { label: string; desc: string; badgeClass: string }> = {
  owner: {
    label: 'Owner',
    desc: 'Full control over workspace, billing, team, and connected sources',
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

  // Workspace team state
  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitationSummary[]>([]);
  const [availableClients, setAvailableClients] = useState<string[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(false);

  // Workspace settings & deletion state
  const [wsName, setWsName] = useState(auth.activeWorkspace?.name || '');
  const [wsBrandColor, setWsBrandColor] = useState(auth.activeWorkspace?.brandColor || '#1F6B5C');
  const [savingWs, setSavingWs] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingWs, setDeletingWs] = useState(false);

  // Invite form state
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

  // Inline member role editing state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<WorkspaceRole>('member');
  const [editClientScope, setEditClientScope] = useState('');

  // My Account state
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
  }, [auth.activeWorkspace?.id, auth.activeWorkspace?.name, auth.activeWorkspace?.brandColor]);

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
      await api.updateCurrentWorkspace({ name: wsName.trim(), brandColor: wsBrandColor });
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {!isClientUser && (
        <>
          {/* WORKSPACE SETTINGS + INVITE FORM GRID */}
          <div className="team-top-grid">
            <section className="card">
              <div className="section-head">
                <div>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Building2 size={17} /> Workspace Settings
                  </h2>
                  <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                    Manage workspace identity and branding for team members and invited clients.
                  </p>
                </div>
                <span className="badge badge-neutral">
                  {ROLE_META[auth.role || 'member']?.label || auth.role}
                </span>
              </div>

              <form onSubmit={handleSaveWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      id="ws-color-input"
                      type="color"
                      value={wsBrandColor}
                      onChange={(e) => setWsBrandColor(e.target.value)}
                      disabled={!canManageTeam}
                      style={{ width: 42, height: 36, border: '1px solid var(--border)', borderRadius: 8, padding: 2, background: '#fff' }}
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
                {canManageTeam && (
                  <div>
                    <button type="submit" className="btn btn-primary" disabled={savingWs}>
                      {savingWs ? 'Saving...' : 'Save Workspace'}
                    </button>
                  </div>
                )}
              </form>
            </section>

            <section className="card">
              <div className="section-head">
                <div>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <UserPlus size={17} /> Invite Teammate or Client
                  </h2>
                  <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                    Invite agency teammates or grant a client access to their dedicated read-only Client Portal.
                  </p>
                </div>
              </div>

              {!canManageTeam ? (
                <div className="muted" style={{ fontSize: 13, marginTop: 14 }}>
                  Only Workspace Owners and Admins can send new invitations.
                </div>
              ) : (
                <form onSubmit={handleSendInvite} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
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

                  <div>
                    <button type="submit" className="btn btn-primary" disabled={sendingInvite}>
                      <Mail size={14} /> {sendingInvite ? 'Creating Invite...' : 'Send Invitation'}
                    </button>
                  </div>
                </form>
              )}

              {latestInviteLink && (
                <div className="invite-link-callout">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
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
            </section>
          </div>

          {/* ACTIVE MEMBERS TABLE */}
          <section className="card">
            <div className="section-head">
              <div>
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Users size={17} /> Workspace Members ({members.length})
                </h2>
                <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  People with active access to {auth.activeWorkspace?.name || 'this workspace'}.
                </p>
              </div>
            </div>

            {loadingTeam ? (
              <div className="muted" style={{ padding: '18px 0', fontSize: 13 }}>Loading team...</div>
            ) : members.length === 0 ? (
              <div className="muted" style={{ padding: '18px 0', fontSize: 13 }}>
                No user accounts are attached yet. Claim your Super Admin Owner account above to populate workspace ownership.
              </div>
            ) : (
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Role</th>
                      <th>Scope</th>
                      <th>Status</th>
                      {canManageTeam && <th style={{ textAlign: 'right' }}>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => {
                      const isEditing = editingMemberId === m.userId;
                      const isSelf = auth.user?.id === m.userId;
                      return (
                        <tr key={m.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>
                              {m.name} {isSelf && <span className="muted" style={{ fontWeight: 400 }}>(You)</span>}
                            </div>
                            <div className="muted" style={{ fontSize: 12 }}>{m.email}</div>
                          </td>
                          <td>
                            {isEditing ? (
                              <select
                                className="input"
                                value={editRole}
                                onChange={(e) => setEditRole(e.target.value as WorkspaceRole)}
                                style={{ padding: '6px 8px', fontSize: 13 }}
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
                                style={{ padding: '6px 8px', fontSize: 13 }}
                              />
                            ) : m.clientScope ? (
                              <span className="badge badge-warn">{m.clientScope}</span>
                            ) : (
                              <span className="muted" style={{ fontSize: 12 }}>All workspace data</span>
                            )}
                          </td>
                          <td>
                            <span className={`badge ${m.emailVerified ? 'badge-ok' : 'badge-warn'}`}>
                              {m.emailVerified ? 'Verified' : 'Unverified'}
                            </span>
                          </td>
                          {canManageTeam && (
                            <td style={{ textAlign: 'right' }}>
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
                                <div style={{ display: 'inline-flex', gap: 6 }}>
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

          {/* PENDING INVITATIONS TABLE */}
          {invitations.length > 0 && (
            <section className="card">
              <div className="section-head">
                <div>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Mail size={17} /> Pending Invitations ({invitations.length})
                  </h2>
                </div>
              </div>
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Client Scope</th>
                      <th>Expires</th>
                      {canManageTeam && <th style={{ textAlign: 'right' }}>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {invitations.map((inv) => (
                      <tr key={inv.id}>
                        <td style={{ fontWeight: 500 }}>{inv.email}</td>
                        <td>
                          <span className={`badge ${ROLE_META[inv.role]?.badgeClass || 'badge-neutral'}`}>
                            {ROLE_META[inv.role]?.label || inv.role}
                          </span>
                        </td>
                        <td>{inv.clientScope || <span className="muted">All</span>}</td>
                        <td className="muted" style={{ fontSize: 12 }}>
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </td>
                        {canManageTeam && (
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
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

      {/* MY ACCOUNT SECTION (AVAILABLE TO EVERYONE INCLUDING CLIENT PORTAL USERS) */}
      {auth.user && (
        <div className="team-top-grid">
          <section className="card">
            <div className="section-head">
              <div>
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <UserCheck size={17} /> My Account
                </h2>
                <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  Signed in as <strong>{auth.user.email}</strong>
                </p>
              </div>
              <span className={`badge ${auth.user.emailVerified ? 'badge-ok' : 'badge-warn'}`}>
                {auth.user.emailVerified ? 'Email Verified' : 'Unverified Email'}
              </span>
            </div>

            <form onSubmit={handleUpdateProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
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
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                  {savingProfile ? 'Saving...' : 'Update Profile'}
                </button>
                {!auth.user.emailVerified && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={resendingVerify}
                    onClick={handleResendVerification}
                  >
                    <Mail size={14} /> {resendingVerify ? 'Sending...' : 'Resend Verification Email'}
                  </button>
                )}
              </div>
            </form>

            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span className="badge badge-neutral">
                <Shield size={12} /> {auth.user.hasGoogle ? 'Google Sign-In Linked' : 'Email & Password'}
              </span>
              {auth.isSuperAdmin && <span className="badge badge-ok">Platform Super Admin</span>}
              {auth.clientScope && <span className="badge badge-warn">Client Scope: {auth.clientScope}</span>}
            </div>
          </section>

          <section className="card">
            <div className="section-head">
              <div>
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={17} /> {auth.user.hasPassword ? 'Change Password' : 'Set Account Password'}
                </h2>
                <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {auth.user.hasPassword
                    ? 'Update your UNO Data sign-in password.'
                    : 'Add a password so you can also sign in with email and password.'}
                </p>
              </div>
            </div>

            <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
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
              <div>
                <button type="submit" className="btn btn-primary" disabled={savingPassword}>
                  {savingPassword ? 'Updating...' : 'Save Password'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* DANGER ZONE: DELETE WORKSPACE (OWNERS / SUPER ADMINS ON NON-PRIMARY WORKSPACES) */}
      {!isClientUser && canDeleteWorkspace && auth.activeWorkspace && (
        <section
          className="card"
          style={{ borderColor: 'rgba(196, 59, 46, 0.28)', background: '#fffaf9' }}
        >
          <div className="section-head" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--status-err)' }}>
                <AlertTriangle size={17} /> Danger Zone
              </h2>
              <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                Permanently delete <strong>{auth.activeWorkspace.name}</strong> and all connections, metrics, dashboards, API keys, and team memberships inside it.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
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
                This permanently deletes <strong>{auth.activeWorkspace.name}</strong> along with every connected data source, synced metric row, dashboard, destination, schedule, API key, and member assignment inside it. This action cannot be undone.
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
