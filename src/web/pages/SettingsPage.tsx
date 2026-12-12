import React, { useState } from 'react';
import { Bell, Check, Copy, KeyRound, Plus, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import type { ApiKeySummary } from '../../shared/types';
import { api, formatRelativeTime, type SystemStatus } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';

interface Props {
  apiKeys: ApiKeySummary[];
  systemStatus: SystemStatus | null;
  latestRawKey: string | null;
  onNewRawKey: (rawKey: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const SettingsPage: React.FC<Props> = ({
  apiKeys,
  systemStatus,
  latestRawKey,
  onNewRawKey,
  onRefresh,
  onToast,
}) => {
  const [newKeyName, setNewKeyName] = useState('');
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revokingKey, setRevokingKey] = useState<ApiKeySummary | null>(null);
  const [revokingBusy, setRevokingBusy] = useState(false);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setCreating(true);
    try {
      const res = await api.createApiKey(newKeyName.trim());
      onNewRawKey(res.rawKey);
      setNewKeyName('');
      onToast('API key created — copy it now, it will not be shown again.', 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create key', 'error');
    } finally {
      setCreating(false);
    }
  };

  const confirmRevokeKey = async () => {
    if (!revokingKey) return;
    setRevokingBusy(true);
    try {
      await api.revokeApiKey(revokingKey.id);
      onToast(`Revoked API key "${revokingKey.name}"`, 'success');
      setRevokingKey(null);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to revoke key', 'error');
    } finally {
      setRevokingBusy(false);
    }
  };

  const copyText = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedId(id);
    onToast('Copied to clipboard', 'success');
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <>
      {/* API Keys */}
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title">UNO Data API Keys</h2>
            <p className="panel-desc">
              Authenticate <span className="mono">/api/v1/all</span>, Google Sheets <span className="mono">=IMPORTDATA()</span>,
              and Looker Studio requests. Stored as SHA-256 hashes.
            </p>
          </div>
          <form onSubmit={handleCreateKey} className="flex-row">
            <input
              id="input-new-api-key-name"
              className="input"
              style={{ width: 220 }}
              placeholder="e.g. Looker Studio Prod"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              required
            />
            <button type="submit" id="btn-create-api-key" className="btn btn-primary btn-sm" disabled={creating}>
              <Plus size={14} /> Generate Key
            </button>
          </form>
        </div>

        {latestRawKey && (
          <div style={{ padding: '14px 20px', background: 'var(--accent-primary-soft)', borderBottom: '1px solid var(--border-subtle)' }}>
            <div className="flex-between" style={{ gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--accent-primary)' }}>
                  New API Key Generated (copy now — shown once)
                </div>
                <div className="mono" style={{ fontSize: 12.5, marginTop: 4 }}>
                  {latestRawKey}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void copyText('new-key', latestRawKey)}
              >
                {copiedId === 'new-key' ? <Check size={13} /> : <Copy size={13} />}
                Copy API Key
              </button>
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Key Name</th>
                <th>Prefix</th>
                <th>Status</th>
                <th>Last Used</th>
                <th>Created</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {apiKeys.map((k) => (
                <tr key={k.id}>
                  <td style={{ fontWeight: 600 }}>
                    <KeyRound size={13} style={{ verticalAlign: -2, marginRight: 6, color: 'var(--ink-muted)' }} />
                    {k.name}
                  </td>
                  <td className="mono">{k.keyPrefix}••••••</td>
                  <td>
                    <span className={`badge ${k.revokedAt ? 'badge-err' : 'badge-ok'}`}>
                      {k.revokedAt ? 'Revoked' : 'Active'}
                    </span>
                  </td>
                  <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{formatRelativeTime(k.lastUsedAt)}</td>
                  <td style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>{formatRelativeTime(k.createdAt)}</td>
                  <td style={{ textAlign: 'right' }}>
                    {!k.revokedAt && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRevokingKey(k)}>
                        <Trash2 size={13} /> Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Railway / Production Readiness */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Infrastructure &amp; Security Health</h2>
            <p className="panel-desc">Verify production environment settings and failure alerting on Railway.</p>
          </div>
        </div>
        <div className="panel-body">
          <div className="grid-4">
            <div className="kpi-card">
              <div className="kpi-label">Database Engine</div>
              <div className="kpi-value" style={{ fontSize: 17 }}>
                {systemStatus?.databaseDriver === 'postgres' ? 'PostgreSQL' : 'Local PGlite'}
              </div>
              <div className="kpi-meta">
                {systemStatus?.databaseDriver === 'postgres'
                  ? 'Connected via DATABASE_URL'
                  : 'Set DATABASE_URL on Railway'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Token Encryption</div>
              <div className="kpi-value" style={{ fontSize: 17 }}>
                {systemStatus?.encryptionKeyConfigured ? (
                  <span style={{ color: 'var(--status-ok)' }}>
                    <ShieldCheck size={16} style={{ verticalAlign: -2 }} /> AES-256-GCM
                  </span>
                ) : (
                  <span style={{ color: 'var(--status-warn)' }}>
                    <ShieldAlert size={16} style={{ verticalAlign: -2 }} /> Dev Key
                  </span>
                )}
              </div>
              <div className="kpi-meta">Set ENCRYPTION_KEY in prod</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Dashboard Auth</div>
              <div className="kpi-value" style={{ fontSize: 17 }}>
                {systemStatus?.adminPasswordConfigured ? 'Password Locked' : 'Open (Dev)'}
              </div>
              <div className="kpi-meta">
                {systemStatus?.embeddedWorkerEnabled ? 'Embedded worker' : 'External worker'} · {systemStatus?.activeCronJobs || 0} crons
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Sync Failure Alerts</div>
              <div className="kpi-value" style={{ fontSize: 17 }}>
                {systemStatus?.syncAlertConfigured ? (
                  <span style={{ color: 'var(--status-ok)' }}>
                    <Bell size={15} style={{ verticalAlign: -2 }} /> Webhook Active
                  </span>
                ) : (
                  <span style={{ color: 'var(--ink-muted)' }}>Optional</span>
                )}
              </div>
              <div className="kpi-meta">Set SYNC_ALERT_WEBHOOK_URL (Slack/Discord)</div>
            </div>
          </div>
        </div>
      </section>

      {/* OAuth Callback URLs & Env Vars */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">OAuth Developer App Setup</h2>
            <p className="panel-desc">
              Register these exact Redirect URIs in each platform&apos;s developer portal and add the matching env vars to Railway.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Platform</th>
                <th>Status</th>
                <th>Required Environment Variables</th>
                <th>OAuth Callback URL</th>
              </tr>
            </thead>
            <tbody>
              {(systemStatus?.oauthProviders || [])
                .filter((p) => p.supportsOAuth)
                .map((p) => (
                  <tr key={p.connectorId}>
                    <td style={{ fontWeight: 600 }}>{p.name}</td>
                    <td>
                      <span className={`badge ${p.configured ? 'badge-ok' : 'badge-neutral'}`}>
                        {p.configured ? 'Configured' : 'Not Set'}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {p.requiredEnvVars.join(', ')}
                    </td>
                    <td>
                      {p.callbackUrl && (
                        <div className="flex-row" style={{ gap: 6 }}>
                          <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                            {p.callbackUrl}
                          </span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void copyText(p.connectorId, p.callbackUrl!)}
                            title="Copy callback URL"
                          >
                            {copiedId === p.connectorId ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      {revokingKey && (
        <ConfirmModal
          title="Revoke API Key?"
          description={`Revoke "${revokingKey.name}" (${revokingKey.keyPrefix}••••••)? Any Google Sheets =IMPORTDATA() formulas or external scripts using this key will immediately stop authenticating.`}
          confirmLabel="Revoke Key"
          busy={revokingBusy}
          onConfirm={confirmRevokeKey}
          onCancel={() => setRevokingKey(null)}
        />
      )}
    </>
  );
};
