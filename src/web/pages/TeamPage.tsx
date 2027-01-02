import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Download,
  Fingerprint,
  History,
  KeyRound,
  Laptop,
  Mail,
  Pencil,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import type {
  AuditLogEntry,
  AuthStatusResponse,
  PasskeySummary,
  SessionSummary,
  WorkspaceInvitationSummary,
  WorkspaceMemberSummary,
  WorkspaceRole,
  WorkspaceSecurityPolicy,
  WorkspaceThemePreset,
} from '../../shared/types';
import { api } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { WORKSPACE_THEME_LIST, WORKSPACE_THEMES } from '../content/workspaceThemes';
import { useModalA11y } from '../utils/useModalA11y';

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
  const [memberToRemove, setMemberToRemove] = useState<WorkspaceMemberSummary | null>(null);
  const [removingMember, setRemovingMember] = useState(false);

  const [wsName, setWsName] = useState(auth.activeWorkspace?.name || '');
  const [wsBrandColor, setWsBrandColor] = useState(auth.activeWorkspace?.brandColor || '#1F6B5C');
  const [wsThemePreset, setWsThemePreset] = useState<WorkspaceThemePreset>(
    auth.activeWorkspace?.themePreset === 'keck_usc' || auth.activeWorkspace?.themePreset === 'adstronaut'
      ? auth.activeWorkspace.themePreset
      : 'default'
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

  // MFA enrollment & disable state
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaCodeInput, setMfaCodeInput] = useState('');
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[] | null>(null);
  const [mfaDisablePassword, setMfaDisablePassword] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);

  // Passkey (WebAuthn) management state
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [loadingPasskeys, setLoadingPasskeys] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState('');
  const [editingPasskeyId, setEditingPasskeyId] = useState<string | null>(null);
  const [editingPasskeyLabel, setEditingPasskeyLabel] = useState('');

  // Privacy & Data Rights (export & delete account) state
  const [exportingData, setExportingData] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deleteAccountEmail, setDeleteAccountEmail] = useState('');
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const deleteWsModalRef = useModalA11y<HTMLDivElement>(
    deleteModalOpen && Boolean(auth.activeWorkspace),
    () => setDeleteModalOpen(false),
    { busy: deletingWs }
  );
  const deleteAccountModalRef = useModalA11y<HTMLDivElement>(
    deleteAccountOpen && Boolean(auth.user),
    () => setDeleteAccountOpen(false),
    { busy: deletingAccount }
  );

  // Active sessions & workspace security policy + audit logs
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [policy, setPolicy] = useState<WorkspaceSecurityPolicy>(auth.activeWorkspace?.securityPolicy || {});
  const [allowedDomainsText, setAllowedDomainsText] = useState(
    (auth.activeWorkspace?.securityPolicy?.allowedEmailDomains || []).join(', ')
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  useEffect(() => {
    setWsName(auth.activeWorkspace?.name || '');
    setWsBrandColor(auth.activeWorkspace?.brandColor || '#1F6B5C');
    setWsThemePreset(
      auth.activeWorkspace?.themePreset === 'keck_usc' || auth.activeWorkspace?.themePreset === 'adstronaut'
        ? auth.activeWorkspace.themePreset
        : 'default'
    );
    setWsLogoUrl(auth.activeWorkspace?.logoUrl || '');
    const p = auth.activeWorkspace?.securityPolicy || {};
    setPolicy(p);
    setAllowedDomainsText((p.allowedEmailDomains || []).join(', '));
  }, [
    auth.activeWorkspace?.id,
    auth.activeWorkspace?.name,
    auth.activeWorkspace?.brandColor,
    auth.activeWorkspace?.themePreset,
    auth.activeWorkspace?.logoUrl,
    auth.activeWorkspace?.securityPolicy,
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

  const loadPasskeys = useCallback(async () => {
    if (!auth.user) return;
    setLoadingPasskeys(true);
    try {
      const res = await api.listPasskeys();
      setPasskeys(res.passkeys);
    } catch {
      // silent
    } finally {
      setLoadingPasskeys(false);
    }
  }, [auth.user]);

  const loadSessions = useCallback(async () => {
    if (!auth.user) return;
    setLoadingSessions(true);
    try {
      const res = await api.listSessions();
      setSessions(res.sessions);
    } catch {
      // silent
    } finally {
      setLoadingSessions(false);
    }
  }, [auth.user]);

  const loadAuditLogs = useCallback(async () => {
    if (!canManageTeam || isClientUser) return;
    setLoadingAudit(true);
    try {
      const res = await api.listWorkspaceAuditLogs(50);
      setAuditLogs(res.logs);
    } catch {
      // silent
    } finally {
      setLoadingAudit(false);
    }
  }, [canManageTeam, isClientUser]);

  useEffect(() => {
    void loadTeam();
    void loadPasskeys();
    void loadSessions();
    void loadAuditLogs();
  }, [loadTeam, loadPasskeys, loadSessions, loadAuditLogs, auth.activeWorkspace?.id]);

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

  const handleRemoveMember = (member: WorkspaceMemberSummary) => {
    setMemberToRemove(member);
  };

  const confirmRemoveMember = async () => {
    if (!memberToRemove) return;
    setRemovingMember(true);
    try {
      await api.removeWorkspaceMember(memberToRemove.userId);
      onToast(`Removed ${memberToRemove.email} from workspace.`, 'success');
      setMemberToRemove(null);
      await loadTeam();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove member', 'error');
    } finally {
      setRemovingMember(false);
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
                      <th scope="col">Member</th>
                      <th scope="col">Role</th>
                      <th scope="col">Data Scope</th>
                      <th scope="col">Status</th>
                      {canManageTeam && <th scope="col" className="num">Actions</th>}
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
                      <th scope="col">Recipient Email</th>
                      <th scope="col">Role</th>
                      <th scope="col">Client Scope</th>
                      <th scope="col">Expires</th>
                      {canManageTeam && <th scope="col" className="num">Action</th>}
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

      {/* TWO-FACTOR AUTHENTICATION (MFA) & ACTIVE SESSIONS */}
      {auth.user && (
        <div className="team-grid-2">
          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box accent">
                  <ShieldCheck size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Two-Factor Authentication (MFA)</h2>
                  <p className="panel-desc">
                    Protect your account with a TOTP authenticator app and single-use recovery codes.
                  </p>
                </div>
              </div>
              <span className={`badge ${auth.user.mfaEnabled ? 'badge-ok' : 'badge-warn'}`}>
                {auth.user.mfaEnabled ? 'Enabled' : 'Not Enabled'}
              </span>
            </div>
            <div className="panel-body-rich" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {auth.mfaEnrollmentRequired && !auth.user.mfaEnabled && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: '1px solid #C8553D',
                    background: '#FEF3F2',
                    color: '#7A271A',
                    fontSize: 12.5,
                  }}
                >
                  This workspace requires administrators and owners to enable MFA.
                </div>
              )}

              {mfaRecoveryCodes && mfaRecoveryCodes.length > 0 && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: '1px solid #1F6B5C',
                    background: '#F0F9F6',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 13, color: '#14443B' }}>
                    Save these 10 single-use recovery codes in a secure password manager:
                  </strong>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 6,
                      fontFamily: 'monospace',
                      fontSize: 12.5,
                      color: '#1C1613',
                    }}
                  >
                    {mfaRecoveryCodes.map((code) => (
                      <code key={code} style={{ background: '#FFFFFF', padding: '4px 8px', borderRadius: 4, border: '1px solid #D8E8E3' }}>
                        {code}
                      </code>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => setMfaRecoveryCodes(null)}
                  >
                    I saved my recovery codes
                  </button>
                </div>
              )}

              {!auth.user.mfaEnabled ? (
                !mfaSetup ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    disabled={mfaBusy}
                    onClick={async () => {
                      setMfaBusy(true);
                      try {
                        const res = await api.enrollMfa();
                        setMfaSetup({ secret: res.secret, otpauthUri: res.otpauthUri });
                        setMfaCodeInput('');
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : 'Unable to start MFA setup', 'error');
                      } finally {
                        setMfaBusy(false);
                      }
                    }}
                  >
                    <ShieldCheck size={14} /> {mfaBusy ? 'Starting...' : 'Set Up Authenticator App'}
                  </button>
                ) : (
                  <form
                    style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setMfaBusy(true);
                      try {
                        const res = await api.verifyMfaEnroll(mfaCodeInput.trim());
                        setMfaRecoveryCodes(res.recoveryCodes);
                        setMfaSetup(null);
                        setMfaCodeInput('');
                        await onAuthRefresh();
                        await loadAuditLogs();
                        onToast('Two-factor authentication enabled.', 'success');
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : 'Invalid authenticator code', 'error');
                      } finally {
                        setMfaBusy(false);
                      }
                    }}
                  >
                    <div style={{ fontSize: 12.5, color: '#4B413B' }}>
                      Add this setup key to Google Authenticator, 1Password, or Authy:
                    </div>
                    <code
                      style={{
                        display: 'block',
                        padding: '8px 10px',
                        borderRadius: 6,
                        background: '#F5EDE4',
                        border: '1px solid #E2D5C8',
                        fontSize: 12.5,
                        wordBreak: 'break-all',
                        color: '#1C1613',
                      }}
                    >
                      {mfaSetup.secret}
                    </code>
                    <div style={{ fontSize: 11.5, color: '#6E625B', wordBreak: 'break-all' }}>
                      URI: {mfaSetup.otpauthUri}
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="mfa-verify-code">6-Digit Code</label>
                      <input
                        id="mfa-verify-code"
                        type="text"
                        className="input"
                        value={mfaCodeInput}
                        onChange={(e) => setMfaCodeInput(e.target.value)}
                        placeholder="123456"
                        required
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={mfaBusy}>
                        {mfaBusy ? 'Verifying...' : 'Confirm & Enable MFA'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMfaSetup(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )
              ) : (
                <form
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setMfaBusy(true);
                    try {
                      await api.disableMfa(mfaCodeInput.trim(), mfaDisablePassword || undefined);
                      setMfaCodeInput('');
                      setMfaDisablePassword('');
                      await onAuthRefresh();
                      await loadAuditLogs();
                      onToast('Two-factor authentication disabled.', 'success');
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'Unable to disable MFA', 'error');
                    } finally {
                      setMfaBusy(false);
                    }
                  }}
                >
                  <div style={{ fontSize: 12.5, color: '#4B413B' }}>
                    To disable MFA, enter a current authenticator code or recovery code{auth.user.hasPassword ? ' and your password' : ''}.
                  </div>
                  {auth.user.hasPassword && (
                    <input
                      type="password"
                      className="input"
                      value={mfaDisablePassword}
                      onChange={(e) => setMfaDisablePassword(e.target.value)}
                      placeholder="Current password"
                      required
                    />
                  )}
                  <input
                    type="text"
                    className="input"
                    value={mfaCodeInput}
                    onChange={(e) => setMfaCodeInput(e.target.value)}
                    placeholder="6-digit code or recovery code"
                    required
                  />
                  <button type="submit" className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} disabled={mfaBusy}>
                    {mfaBusy ? 'Disabling...' : 'Disable MFA'}
                  </button>
                </form>
              )}
            </div>
          </section>

          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box accent">
                  <Fingerprint size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Passkeys (Passwordless Sign-In)</h2>
                  <p className="panel-desc">
                    Use Face ID, Touch ID, Windows Hello, 1Password, or a hardware security key. Passkeys also satisfy workspace MFA requirements.
                  </p>
                </div>
              </div>
              <span className={`badge ${passkeys.length > 0 ? 'badge-ok' : 'badge-neutral'}`}>
                {passkeys.length > 0 ? `${passkeys.length} Active` : 'None Added'}
              </span>
            </div>
            <div className="panel-body-rich" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <form
                style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!browserSupportsWebAuthn()) {
                    onToast('Passkeys are not supported in this browser.', 'error');
                    return;
                  }
                  setPasskeyBusy(true);
                  try {
                    const start = await api.startPasskeyRegistration();
                    const attestation = await startRegistration({
                      optionsJSON: start.options as never,
                    });
                    await api.verifyPasskeyRegistration({
                      challengeId: start.challengeId,
                      response: attestation,
                      label: passkeyLabel.trim() || undefined,
                    });
                    setPasskeyLabel('');
                    await loadPasskeys();
                    await onAuthRefresh();
                    await loadAuditLogs();
                    onToast('Passkey added to your account.', 'success');
                  } catch (err) {
                    const name = err instanceof Error ? err.name : '';
                    const msg = err instanceof Error ? err.message : 'Unable to add passkey.';
                    if (name !== 'NotAllowedError' && !/cancel/i.test(msg)) {
                      onToast(msg, 'error');
                    }
                  } finally {
                    setPasskeyBusy(false);
                  }
                }}
              >
                <input
                  type="text"
                  className="input"
                  style={{ flex: '1 1 200px', minWidth: 180 }}
                  value={passkeyLabel}
                  onChange={(e) => setPasskeyLabel(e.target.value)}
                  placeholder="Optional label (e.g. MacBook Touch ID)"
                  maxLength={80}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={passkeyBusy}>
                  <Fingerprint size={14} /> {passkeyBusy ? 'Waiting for device...' : 'Add Passkey'}
                </button>
              </form>

              {loadingPasskeys ? (
                <div className="muted" style={{ fontSize: 12.5 }}>Loading passkeys...</div>
              ) : passkeys.length === 0 ? (
                <div className="muted" style={{ fontSize: 12.5 }}>
                  No passkeys registered yet. Add one for one-tap phishing-resistant sign-in.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {passkeys.map((pk) => {
                    const isEditing = editingPasskeyId === pk.id;
                    return (
                      <div
                        key={pk.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 10,
                          border: '1px solid #E5DCD0',
                          background: '#FFFFFF',
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                          {isEditing ? (
                            <form
                              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
                              onSubmit={async (e) => {
                                e.preventDefault();
                                if (!editingPasskeyLabel.trim()) return;
                                setPasskeyBusy(true);
                                try {
                                  await api.renamePasskey(pk.id, editingPasskeyLabel.trim());
                                  setEditingPasskeyId(null);
                                  await loadPasskeys();
                                  onToast('Passkey renamed.', 'success');
                                } catch (err) {
                                  onToast(err instanceof Error ? err.message : 'Unable to rename passkey', 'error');
                                } finally {
                                  setPasskeyBusy(false);
                                }
                              }}
                            >
                              <input
                                type="text"
                                className="input"
                                style={{ height: 30, fontSize: 12.5 }}
                                value={editingPasskeyLabel}
                                onChange={(e) => setEditingPasskeyLabel(e.target.value)}
                                maxLength={80}
                                autoFocus
                              />
                              <button type="submit" className="btn btn-primary btn-sm" disabled={passkeyBusy}>
                                <Check size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setEditingPasskeyId(null)}
                                aria-label="Cancel rename"
                              >
                                <X size={13} />
                              </button>
                            </form>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 13 }}>{pk.label}</strong>
                              <span className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                                {pk.deviceType === 'multiDevice' ? (pk.backedUp ? 'Synced Passkey' : 'Multi-Device') : 'Device Key'}
                              </span>
                            </div>
                          )}
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            Added {new Date(pk.createdAt).toLocaleDateString()}
                            {pk.lastUsedAt ? ` · Last used ${new Date(pk.lastUsedAt).toLocaleString()}` : ' · Never used'}
                          </span>
                        </div>
                        {!isEditing && (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              title="Rename passkey"
                              onClick={() => {
                                setEditingPasskeyId(pk.id);
                                setEditingPasskeyLabel(pk.label);
                              }}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              title="Remove passkey"
                              disabled={passkeyBusy}
                              onClick={async () => {
                                setPasskeyBusy(true);
                                try {
                                  await api.deletePasskey(pk.id);
                                  await loadPasskeys();
                                  await onAuthRefresh();
                                  await loadAuditLogs();
                                  onToast('Passkey removed.', 'success');
                                } catch (err) {
                                  onToast(err instanceof Error ? err.message : 'Unable to remove passkey', 'error');
                                } finally {
                                  setPasskeyBusy(false);
                                }
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box ink">
                  <Laptop size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Active Sessions</h2>
                  <p className="panel-desc">Sessions expire automatically after inactivity or 7 days.</p>
                </div>
              </div>
              {sessions.length > 1 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    try {
                      const res = await api.revokeOtherSessions();
                      onToast(`Signed out ${res.revokedCount} other session(s).`, 'success');
                      await loadSessions();
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'Unable to revoke sessions', 'error');
                    }
                  }}
                >
                  Revoke Others
                </button>
              )}
            </div>
            <div className="panel-body-rich" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {loadingSessions ? (
                <div className="muted" style={{ fontSize: 13 }}>Loading sessions...</div>
              ) : sessions.length === 0 ? (
                <div className="muted" style={{ fontSize: 13 }}>No active sessions found.</div>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid #E8DCD0',
                      background: '#FFFCF8',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: '#1C1613' }}>
                        {s.current ? 'Current device' : 'Signed-in device'}{' '}
                        {s.ipAddress ? `(${s.ipAddress})` : ''}
                      </div>
                      <div style={{ fontSize: 11.5, color: '#6E625B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 280 }}>
                        {s.userAgent || 'Browser session'}
                      </div>
                      <div style={{ fontSize: 11, color: '#8A7E75' }}>
                        Last seen {new Date(s.lastSeenAt).toLocaleString()}
                      </div>
                    </div>
                    {s.current ? (
                      <span className="badge badge-ok">This session</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={async () => {
                          try {
                            await api.revokeSession(s.id);
                            onToast('Session revoked.', 'success');
                            await loadSessions();
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'Unable to revoke session', 'error');
                          }
                        }}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box ink">
                  <ShieldCheck size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Privacy &amp; Data Rights</h2>
                  <p className="panel-desc">
                    Download a JSON copy of your personal account data or permanently delete your account (CCPA/CPRA &amp; GDPR).
                  </p>
                </div>
              </div>
            </div>
            <div className="panel-body-rich" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={exportingData}
                  onClick={async () => {
                    setExportingData(true);
                    try {
                      const data = await api.exportAccountData();
                      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'uno-data-account-export.json';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                      onToast('Account data exported.', 'success');
                      await loadAuditLogs();
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'Unable to export account data', 'error');
                    } finally {
                      setExportingData(false);
                    }
                  }}
                >
                  <Download size={14} /> {exportingData ? 'Exporting...' : 'Export My Data (JSON)'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ color: 'var(--status-err)', borderColor: 'var(--status-err)' }}
                  onClick={() => {
                    setDeleteAccountEmail('');
                    setDeleteAccountPassword('');
                    setDeleteAccountOpen(true);
                  }}
                >
                  <Trash2 size={14} /> Delete My Account
                </button>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                View our full retention schedule and subprocessor disclosures in the{' '}
                <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: 'var(--accent-secondary)', fontWeight: 600 }}>
                  Privacy Policy
                </a>
                .
              </p>
            </div>
          </section>
        </div>
      )}

      {/* WORKSPACE SECURITY & AI/MCP POLICIES + AUDIT LOG */}
      {!isClientUser && canManageTeam && auth.activeWorkspace && (
        <div className="team-grid-2">
          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box accent">
                  <Shield size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Security &amp; AI/MCP Policy</h2>
                  <p className="panel-desc">
                    Control MFA requirements, external AI access, MCP servers, and approved email domains.
                  </p>
                </div>
              </div>
            </div>
            <form
              className="panel-body-rich"
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
              onSubmit={async (e) => {
                e.preventDefault();
                setSavingPolicy(true);
                try {
                  const domains = allowedDomainsText
                    .split(',')
                    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
                    .filter((d) => Boolean(d) && d.includes('.'));
                  await api.updateCurrentWorkspace({
                    securityPolicy: {
                      requireMfaForAdmins: Boolean(policy.requireMfaForAdmins),
                      allowExternalAi: policy.allowExternalAi !== false,
                      allowMcpAccess: policy.allowMcpAccess !== false,
                      allowQueryApiKey: Boolean(policy.allowQueryApiKey),
                      allowedEmailDomains: domains,
                    },
                  });
                  await onAuthRefresh();
                  await loadAuditLogs();
                  onToast('Workspace security policy updated.', 'success');
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'Failed to update security policy', 'error');
                } finally {
                  setSavingPolicy(false);
                }
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={Boolean(policy.requireMfaForAdmins)}
                  onChange={(e) => setPolicy((p) => ({ ...p, requireMfaForAdmins: e.target.checked }))}
                />
                Require MFA for workspace admins and owners
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={policy.allowExternalAi !== false}
                  onChange={(e) => setPolicy((p) => ({ ...p, allowExternalAi: e.target.checked }))}
                />
                Allow external AI dashboard generation (LLM providers)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={policy.allowMcpAccess !== false}
                  onChange={(e) => setPolicy((p) => ({ ...p, allowMcpAccess: e.target.checked }))}
                />
                Allow external MCP assistant access (/mcp)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={Boolean(policy.allowQueryApiKey)}
                  onChange={(e) => setPolicy((p) => ({ ...p, allowQueryApiKey: e.target.checked }))}
                />
                Allow legacy ?api_key= query param (not recommended; server flag also required)
              </label>
              <div className="field-group">
                <label className="field-label" htmlFor="ws-allowed-domains">
                  Allowed Email Domains (comma-separated, optional)
                </label>
                <input
                  id="ws-allowed-domains"
                  type="text"
                  className="input"
                  value={allowedDomainsText}
                  onChange={(e) => setAllowedDomainsText(e.target.value)}
                  placeholder="med.usc.edu, unomarketing.net"
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }} disabled={savingPolicy}>
                {savingPolicy ? 'Saving...' : 'Save Security Policy'}
              </button>
            </form>
          </section>

          <section className="panel-elevated">
            <div className="panel-header-rich">
              <div className="panel-header-left">
                <div className="panel-icon-box ink">
                  <History size={17} />
                </div>
                <div>
                  <h2 className="panel-title">Security Audit Log</h2>
                  <p className="panel-desc">Recent append-only security and access events for this workspace.</p>
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadAuditLogs()}>
                Refresh
              </button>
            </div>
            <div className="panel-body-rich" style={{ maxHeight: 280, overflowY: 'auto' }}>
              {loadingAudit ? (
                <div className="muted" style={{ fontSize: 13 }}>Loading audit log...</div>
              ) : auditLogs.length === 0 ? (
                <div className="muted" style={{ fontSize: 13 }}>No audit events recorded yet.</div>
              ) : (
                <table className="data-table" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Action</th>
                      <th scope="col">Actor</th>
                      <th scope="col">Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>{new Date(log.createdAt).toLocaleString()}</td>
                        <td><code>{log.action}</code></td>
                        <td>{log.actorEmail || log.actorMode || 'system'}</td>
                        <td>
                          <span className={`badge ${log.outcome === 'success' ? 'badge-ok' : log.outcome === 'denied' ? 'badge-warn' : 'badge-err'}`}>
                            {log.outcome}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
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
          <div className="modal-card" style={{ maxWidth: 460 }} ref={deleteWsModalRef}>
            <div className="modal-head">
              <h3 style={{ color: 'var(--status-err)' }}>
                <AlertTriangle size={16} /> Delete Workspace
              </h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeleteModalOpen(false)} aria-label="Close">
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

      {deleteAccountOpen && auth.user && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete Account">
          <div className="modal-card" style={{ maxWidth: 460 }} ref={deleteAccountModalRef}>
            <div className="modal-head">
              <h3 style={{ color: 'var(--status-err)' }}>
                <AlertTriangle size={16} /> Delete My Account
              </h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeleteAccountOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!auth.user) return;
                if (deleteAccountEmail.trim().toLowerCase() !== auth.user.email.toLowerCase()) {
                  onToast('Enter your exact account email to confirm deletion.', 'error');
                  return;
                }
                setDeletingAccount(true);
                try {
                  await api.deleteAccount({
                    confirmEmail: deleteAccountEmail.trim(),
                    ...(deleteAccountPassword ? { password: deleteAccountPassword } : {}),
                  });
                  setDeleteAccountOpen(false);
                  window.location.href = '/login';
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'Unable to delete account', 'error');
                } finally {
                  setDeletingAccount(false);
                }
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 13, marginTop: 12 }}
            >
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
                This permanently deletes your user account (<strong>{auth.user.email}</strong>), all active sessions,
                passkeys, verification tokens, and workspace memberships. Shared workspaces where you are the sole
                owner must be transferred first.
              </p>
              <div className="field-group">
                <label className="field-label" htmlFor="team-delete-acct-email">
                  Type <strong>{auth.user.email}</strong> to confirm
                </label>
                <input
                  id="team-delete-acct-email"
                  type="email"
                  className="input"
                  value={deleteAccountEmail}
                  onChange={(e) => setDeleteAccountEmail(e.target.value)}
                  placeholder={auth.user.email}
                  autoFocus
                  required
                />
              </div>
              {auth.user.hasPassword && (
                <div className="field-group">
                  <label className="field-label" htmlFor="team-delete-acct-pw">
                    Current Password
                  </label>
                  <input
                    id="team-delete-acct-pw"
                    type="password"
                    className="input"
                    value={deleteAccountPassword}
                    onChange={(e) => setDeleteAccountPassword(e.target.value)}
                    placeholder="Enter your current password"
                    required
                  />
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setDeleteAccountOpen(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ background: 'var(--status-err)', borderColor: 'var(--status-err)' }}
                  disabled={
                    deletingAccount ||
                    deleteAccountEmail.trim().toLowerCase() !== auth.user.email.toLowerCase()
                  }
                >
                  <Trash2 size={14} /> {deletingAccount ? 'Deleting...' : 'Delete Account Permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {memberToRemove && (
        <ConfirmModal
          title="Remove workspace member"
          description={`Remove ${memberToRemove.name} (${memberToRemove.email}) from ${auth.activeWorkspace?.name || 'this workspace'}?`}
          confirmLabel="Remove member"
          busy={removingMember}
          onConfirm={confirmRemoveMember}
          onCancel={() => { if (!removingMember) setMemberToRemove(null); }}
        />
      )}
    </div>
  );
};
