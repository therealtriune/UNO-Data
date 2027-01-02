import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, Lock, Mail, Send, Trash2, Users, X } from 'lucide-react';
import type { DashboardShareRecord, DashboardSummary } from '../../shared/dashboards';
import { api, formatRelativeTime } from '../api';
import { useModalA11y } from '../utils/useModalA11y';

interface Props {
  dashboard: DashboardSummary;
  availableClients?: string[];
  onDashboardUpdated: (next: DashboardSummary) => void;
  onClose: () => void;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const ShareDashboardModal: React.FC<Props> = ({
  dashboard,
  availableClients = [],
  onDashboardUpdated,
  onClose,
  onToast,
}) => {
  const [shares, setShares] = useState<DashboardShareRecord[]>([]);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [fromEmail, setFromEmail] = useState('reports@unomarketing.net');
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'viewer' | 'editor'>('viewer');
  const [clientOverride, setClientOverride] = useState('');
  const [note, setNote] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [isPublicLink, setIsPublicLink] = useState(dashboard.isPublicLink);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [savingLink, setSavingLink] = useState(false);
  const [copied, setCopied] = useState(false);
  const dialogRef = useModalA11y<HTMLDivElement>(true, onClose, { busy: submitting || savingLink });

  const shareUrl = `${window.location.origin}/d/${dashboard.slug}`;

  const loadShares = async () => {
    setLoading(true);
    try {
      const res = await api.listDashboardShares(dashboard.id);
      setShares(res.shares);
      setEmailConfigured(res.emailConfigured);
      setFromEmail(res.fromEmail);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load shares', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadShares();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboard.id]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    try {
      const res = await api.addDashboardShare(dashboard.id, {
        email: email.trim(),
        role,
        clientScopeOverride: clientOverride || null,
        sendEmail,
        note: note.trim() || undefined,
      });
      setEmail('');
      setNote('');
      await loadShares();
      if (res.emailStatus.sent) {
        onToast(`Invited ${res.share.email} — email sent from ${fromEmail}!`, 'success');
      } else if (res.emailStatus.warning) {
        onToast(`Added ${res.share.email} (${res.emailStatus.warning})`, 'success');
      } else {
        onToast(`Added ${res.share.email} to this dashboard.`, 'success');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to invite email', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (share: DashboardShareRecord) => {
    try {
      await api.deleteDashboardShare(dashboard.id, share.id);
      setShares((prev) => prev.filter((s) => s.id !== share.id));
      onToast(`Removed access for ${share.email}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove share', 'error');
    }
  };

  const handleSaveLinkSettings = async (nextPublic: boolean, nextPasscode?: string | null) => {
    setSavingLink(true);
    try {
      const res = await api.updateDashboard(dashboard.id, {
        isPublicLink: nextPublic,
        ...(nextPasscode !== undefined ? { passcode: nextPasscode } : {}),
      });
      setIsPublicLink(res.dashboard.isPublicLink);
      setPasscodeInput('');
      onDashboardUpdated(res.dashboard);
      onToast('Updated share link settings.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update link settings', 'error');
    } finally {
      setSavingLink(false);
    }
  };

  const copyLink = async () => {
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    onToast('Dashboard share link copied!', 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="modal-backdrop" onClick={() => { if (!submitting && !savingLink) onClose(); }}>
      <div ref={dialogRef} className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Share ${dashboard.title}`}>
        <div className="modal-header">
          <div className="flex-row" style={{ gap: 12, minWidth: 0 }}>
            <span className="modal-icon-badge">
              <Users size={16} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h2>Share report</h2>
              <p className="lux-modal-subtitle" title={dashboard.title}>
                {dashboard.title}
              </p>
            </div>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 20 }}>
          {/* Link Access Card */}
          <div className="lux-share-surface">
            <div className="lux-share-access-top">
              <div className="lux-share-access-meta">
                <span className={`lux-share-status-icon ${isPublicLink ? 'is-public' : ''}`}>
                  {isPublicLink ? <Globe size={16} /> : <Lock size={15} />}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--ink-primary)' }}>
                    {isPublicLink ? 'Anyone with the link' : 'Invite only'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    {isPublicLink
                      ? 'Anyone holding this URL can view without signing in'
                      : 'Only invited emails can view via a 6-digit code'}
                  </div>
                </div>
              </div>
              <span className={`badge ${isPublicLink ? 'badge-ok' : 'badge-neutral'}`} style={{ fontSize: 11 }}>
                {isPublicLink ? 'Public link' : 'Restricted'}
              </span>
            </div>

            <div className="lux-share-url-bar">
              <span className="lux-share-url-text" title={shareUrl}>
                {shareUrl}
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyLink()} style={{ height: 30, padding: '0 10px' }}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <a
                href={shareUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost btn-sm"
                style={{ height: 30, width: 30, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                title="Open report in new tab"
                aria-label="Open report in new tab"
              >
                <ExternalLink size={13} />
              </a>
            </div>

            <div className="lux-share-toggle-row">
              <label
                htmlFor="share-public-toggle"
                style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-secondary)', cursor: 'pointer' }}
              >
                Allow anyone with the link to view
              </label>
              <label className="lux-switch" aria-label="Allow anyone with the link to view">
                <input
                  id="share-public-toggle"
                  type="checkbox"
                  className="lux-switch-input"
                  checked={isPublicLink}
                  disabled={savingLink}
                  onChange={(e) => void handleSaveLinkSettings(e.target.checked)}
                />
                <span className="lux-switch-track" />
              </label>
            </div>

            {isPublicLink && (
              <div className="lux-share-passcode-row">
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 160, height: 34, fontSize: 12.5 }}
                  placeholder={dashboard.hasPasscode ? 'Update optional passcode…' : 'Set optional passcode…'}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={savingLink || !passcodeInput.trim()}
                  onClick={() => void handleSaveLinkSettings(true, passcodeInput.trim())}
                >
                  Save passcode
                </button>
                {dashboard.hasPasscode && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={savingLink}
                    onClick={() => void handleSaveLinkSettings(true, null)}
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Invite by Email */}
          <form onSubmit={handleInvite} className="lux-share-section">
            <div className="lux-share-section-hd">
              <label className="field-label" style={{ margin: 0 }}>
                Invite people
              </label>
              <span className="lux-sender-status">
                <span className={`lux-status-dot ${emailConfigured ? 'ok' : 'warn'}`} />
                {emailConfigured ? `Sending from ${fromEmail}` : 'Email delivery not configured'}
              </span>
            </div>

            <div className="lux-invite-row">
              <input
                type="email"
                className="input"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <select
                className="select"
                value={role}
                onChange={(e) => setRole(e.target.value as 'viewer' | 'editor')}
                aria-label="Access role"
              >
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
                style={{ height: 40, padding: '0 16px', whiteSpace: 'nowrap' }}
              >
                <Send size={13} /> {submitting ? 'Sending…' : 'Invite'}
              </button>
            </div>

            <div className="lux-invite-meta-row">
              <input
                className="input"
                style={{ height: 36, fontSize: 12.5 }}
                placeholder="Add a personal note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {availableClients.length > 0 ? (
                <select
                  className="select"
                  style={{ height: 36, fontSize: 12.5, minWidth: 190 }}
                  value={clientOverride}
                  onChange={(e) => setClientOverride(e.target.value)}
                  aria-label="Client scope lock"
                >
                  <option value="">
                    {dashboard.clientScope ? `Locked: ${dashboard.clientScope}` : 'All dashboard data'}
                  </option>
                  {availableClients.map((cl) => (
                    <option key={cl} value={cl}>
                      Lock to {cl}
                    </option>
                  ))}
                </select>
              ) : (
                <label className="flex-row" style={{ gap: 8, fontSize: 12.5, color: 'var(--ink-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                  Send email immediately
                </label>
              )}
            </div>
          </form>

          {/* Authorized People List */}
          <div className="lux-share-section">
            <div className="lux-share-section-hd">
              <span className="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                People with access
                <span className="lux-count-pill tnum">{shares.length}</span>
              </span>
            </div>

            {loading ? (
              <div className="lux-empty-state" style={{ padding: 18 }}>
                <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Loading access list…</span>
              </div>
            ) : shares.length > 0 ? (
              <div className="lux-access-list">
                {shares.map((s) => (
                  <div key={s.id} className="lux-access-row">
                    <div className="flex-row" style={{ gap: 10, minWidth: 0 }}>
                      <span className="lux-avatar">{(s.email || '?').charAt(0)}</span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {s.email}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {s.clientScopeOverride ? `Locked to ${s.clientScopeOverride} · ` : ''}
                          {s.viewCount > 0 ? `${s.viewCount} views · last ${formatRelativeTime(s.lastViewedAt)}` : 'Not viewed yet'}
                        </div>
                      </div>
                    </div>
                    <div className="flex-row" style={{ gap: 8, flexShrink: 0 }}>
                      <span className="lux-role-pill">{s.role}</span>
                      <button
                        type="button"
                        className="modal-close-btn"
                        onClick={() => void handleRevoke(s)}
                        title="Revoke access"
                        aria-label={`Revoke access for ${s.email}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="lux-empty-state">
                <span className="lux-empty-icon">
                  <Mail size={15} />
                </span>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-primary)' }}>No one invited yet</div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', maxWidth: 340 }}>
                  Add an email above. Invited viewers sign in securely with a 6-digit code sent to their inbox.
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <span className="lux-footer-hint">Works with Gmail, Outlook &amp; corporate email</span>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
