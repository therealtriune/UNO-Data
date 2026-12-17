import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, Lock, Mail, Send, Trash2, Users, X } from 'lucide-react';
import type { DashboardShareRecord, DashboardSummary } from '../../shared/dashboards';
import { api, formatRelativeTime } from '../api';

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
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div className="flex-row" style={{ gap: 8 }}>
            <Users size={17} style={{ color: 'var(--teal)' }} />
            <h2>Share &ldquo;{dashboard.title}&rdquo;</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 18 }}>
          {/* Share Link Bar */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div className="flex-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div className="flex-row" style={{ gap: 8 }}>
                {isPublicLink ? <Globe size={15} style={{ color: 'var(--teal)' }} /> : <Lock size={15} style={{ color: 'var(--coral)' }} />}
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {isPublicLink ? 'Secret Link Enabled (Anyone with link)' : 'Invite-Only (Authorized Emails Only)'}
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)', wordBreak: 'break-all' }}>
                    {shareUrl}
                  </div>
                </div>
              </div>
              <div className="flex-row" style={{ gap: 6 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyLink()}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
                <a href={shareUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
                  <ExternalLink size={13} /> Open
                </a>
              </div>
            </div>

            <div className="flex-between" style={{ gap: 10, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
              <label className="flex-row" style={{ gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isPublicLink}
                  disabled={savingLink}
                  onChange={(e) => void handleSaveLinkSettings(e.target.checked)}
                />
                Allow anyone with the secret link to view (no email sign-in required)
              </label>

              {isPublicLink && (
                <div className="flex-row" style={{ gap: 6 }}>
                  <input
                    className="input"
                    style={{ width: 170, padding: '5px 8px', fontSize: 12 }}
                    placeholder={dashboard.hasPasscode ? 'Change passcode…' : 'Optional passcode…'}
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={savingLink || !passcodeInput.trim()}
                    onClick={() => void handleSaveLinkSettings(true, passcodeInput.trim())}
                  >
                    Set Passcode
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
          </div>

          {/* Invite by Email Form */}
          <form onSubmit={handleInvite} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="flex-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <label className="field-label" style={{ margin: 0 }}>
                Invite People by Email (Works with Gmail, Outlook &amp; Corporate Emails)
              </label>
              <span className={`badge ${emailConfigured ? 'badge-ok' : 'badge-warn'}`} style={{ fontSize: 11 }}>
                <Mail size={11} />
                {emailConfigured ? `Email Ready (${fromEmail})` : 'Configure email key in UNO Data to send invites'}
              </span>
            </div>

            <div className="grid-form-2" style={{ gap: 8 }}>
              <input
                type="email"
                className="input"
                placeholder="client@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <div className="flex-row" style={{ gap: 8 }}>
                <select className="select" value={role} onChange={(e) => setRole(e.target.value as 'viewer' | 'editor')}>
                  <option value="viewer">Viewer (Read + PDF Export)</option>
                  <option value="editor">Editor</option>
                </select>
                <button type="submit" className="btn btn-primary btn-sm" disabled={submitting} style={{ whiteSpace: 'nowrap' }}>
                  <Send size={13} /> {submitting ? 'Inviting…' : 'Invite'}
                </button>
              </div>
            </div>

            <div className="grid-form-2" style={{ gap: 8 }}>
              <input
                className="input"
                placeholder="Optional note included in the invite email"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {availableClients.length > 0 ? (
                <select className="select" value={clientOverride} onChange={(e) => setClientOverride(e.target.value)}>
                  <option value="">
                    Client Lock: {dashboard.clientScope ? `Locked to ${dashboard.clientScope}` : 'All Dashboard Data'}
                  </option>
                  {availableClients.map((cl) => (
                    <option key={cl} value={cl}>
                      Lock viewer to: {cl}
                    </option>
                  ))}
                </select>
              ) : (
                <label className="flex-row" style={{ gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                  Send email invite immediately
                </label>
              )}
            </div>
          </form>

          {/* Authorized Viewers List */}
          <div className="field-group">
            <label className="field-label">People With Access ({shares.length})</label>
            {loading ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Loading access list…</div>
            ) : shares.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                {shares.map((s) => (
                  <div
                    key={s.id}
                    className="flex-between"
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-surface)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{s.email}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {s.role}
                        {s.clientScopeOverride ? ` · locked to ${s.clientScopeOverride}` : ''}
                        {' · '}
                        {s.viewCount > 0 ? `${s.viewCount} views (last ${formatRelativeTime(s.lastViewedAt)})` : 'Not viewed yet'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void handleRevoke(s)}
                      title="Revoke access"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 8,
                  background: 'var(--bg-subtle)',
                  fontSize: 12.5,
                  color: 'var(--ink-secondary)',
                }}
              >
                No emails invited yet. Add a client email above — they&rsquo;ll sign in with a passwordless 6-digit code sent to their inbox.
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
