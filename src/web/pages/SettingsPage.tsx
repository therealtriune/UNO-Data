import React, { useEffect, useState } from 'react';
import { Bell, Check, Copy, KeyRound, Pencil, Plus, RefreshCw, ShieldAlert, ShieldCheck, Terminal, Trash2, X } from 'lucide-react';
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
  const [newKeyPreset, setNewKeyPreset] = useState<'read' | 'mcp_write'>('read');
  const [newKeyClientScope, setNewKeyClientScope] = useState('');
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editingKeyName, setEditingKeyName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [rotatingKey, setRotatingKey] = useState<ApiKeySummary | null>(null);
  const [rotatingBusy, setRotatingBusy] = useState(false);
  const [revokingKey, setRevokingKey] = useState<ApiKeySummary | null>(null);
  const [revokingPermanent, setRevokingPermanent] = useState(false);
  const [revokingBusy, setRevokingBusy] = useState(false);
  const [mcpTab, setMcpTab] = useState<'json' | 'claude_code' | 'curl'>('json');
  const [mcpOAuthApps, setMcpOAuthApps] = useState<
    Array<{
      id: string;
      clientName: string;
      userEmail: string | null;
      scopes: string[];
      lastUsedAt: string | null;
      createdAt: string;
    }>
  >([]);
  const [revokingMcpId, setRevokingMcpId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listMcpOAuthConnections()
      .then((res) => {
        if (!cancelled) setMcpOAuthApps(res.connections);
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRevokeMcpApp = async (id: string, name: string) => {
    setRevokingMcpId(id);
    try {
      await api.revokeMcpOAuthConnection(id);
      setMcpOAuthApps((prev) => prev.filter((c) => c.id !== id));
      onToast(`Revoked MCP OAuth access for ${name}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to revoke MCP OAuth app', 'error');
    } finally {
      setRevokingMcpId(null);
    }
  };

  const appOrigin = (systemStatus?.appUrl || window.location.origin).replace(/\/+$/, '');
  const mcpEndpoint = `${appOrigin}/mcp`;
  const tokenPlaceholder = latestRawKey || 'YOUR_UNO_DATA_API_KEY';

  const mcpJsonConfig = JSON.stringify(
    {
      mcpServers: {
        'uno-data': {
          url: mcpEndpoint,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`,
          },
        },
      },
    },
    null,
    2
  );

  const mcpClaudeCodeCmd = `claude mcp add --transport http uno-data ${mcpEndpoint} --header "Authorization: Bearer ${tokenPlaceholder}"`;

  const mcpCurlCmd = `curl -X POST ${mcpEndpoint} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${tokenPlaceholder}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

  const activeMcpSnippet = mcpTab === 'json' ? mcpJsonConfig : mcpTab === 'claude_code' ? mcpClaudeCodeCmd : mcpCurlCmd;

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setCreating(true);
    try {
      const scopes =
        newKeyPreset === 'mcp_write' ? ['read', 'dashboards:write', 'sync:write'] : ['read'];
      const allowedClients = newKeyClientScope
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const res = await api.createApiKey(newKeyName.trim(), { scopes, allowedClients });
      onNewRawKey(res.rawKey);
      setNewKeyName('');
      setNewKeyClientScope('');
      onToast('API key created. Copy it now, it will not be shown again.', 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create key', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveRename = async (id: string) => {
    const trimmed = editingKeyName.trim();
    if (!trimmed) {
      onToast('API key name cannot be empty.', 'error');
      return;
    }
    setSavingEdit(true);
    try {
      await api.updateApiKey(id, { name: trimmed });
      setEditingKeyId(null);
      setEditingKeyName('');
      onToast('API key renamed.', 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to rename key', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmRotateKey = async () => {
    if (!rotatingKey) return;
    setRotatingBusy(true);
    try {
      const res = await api.rotateApiKey(rotatingKey.id);
      onNewRawKey(res.rawKey);
      setRotatingKey(null);
      onToast(`Rotated "${res.key.name}". Copy the new key above now.`, 'success');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to rotate key', 'error');
    } finally {
      setRotatingBusy(false);
    }
  };

  const confirmRevokeKey = async () => {
    if (!revokingKey) return;
    setRevokingBusy(true);
    try {
      await api.revokeApiKey(revokingKey.id, revokingPermanent);
      onToast(
        revokingPermanent
          ? `Deleted API key "${revokingKey.name}"`
          : `Revoked API key "${revokingKey.name}"`,
        'success'
      );
      setRevokingKey(null);
      setRevokingPermanent(false);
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
              Authenticate <span className="mono">/api/v1/all</span>, UNO Data MCP clients (<span className="mono">/mcp</span>),
              spreadsheets, and external BI tools. Stored as SHA-256 hashes.
            </p>
          </div>
          <form onSubmit={handleCreateKey} className="flex-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <input
              id="input-new-api-key-name"
              className="input"
              style={{ width: 190 }}
              placeholder="e.g. UNO Data MCP Key"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              required
            />
            <select
              id="select-new-api-key-scope"
              className="select"
              style={{ width: 195 }}
              value={newKeyPreset}
              onChange={(e) => setNewKeyPreset(e.target.value as 'read' | 'mcp_write')}
              title="API key permissions"
            >
              <option value="read">Read-Only (BI / MCP Read)</option>
              <option value="mcp_write">MCP Read + Write (Dashboards &amp; Sync)</option>
            </select>
            <input
              id="input-new-api-key-clients"
              className="input"
              style={{ width: 185 }}
              placeholder="Restrict clients (optional)"
              title="Optional comma-separated client names to lock this key to"
              value={newKeyClientScope}
              onChange={(e) => setNewKeyClientScope(e.target.value)}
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
                  New API Key Generated (copy now, shown once)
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
                <th scope="col">Key Name</th>
                <th scope="col">Prefix</th>
                <th scope="col">Permissions</th>
                <th scope="col">Status</th>
                <th scope="col">Last Used</th>
                <th scope="col">Created</th>
                <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {apiKeys.map((k) => {
                const isEditing = editingKeyId === k.id;
                const hasWrite = k.scopes.some((s) =>
                  ['dashboards:write', 'sync:write', 'mcp:write', 'admin', '*'].includes(s)
                );
                return (
                  <tr key={k.id}>
                    <td style={{ fontWeight: 600 }}>
                      {isEditing ? (
                        <div className="flex-row" style={{ gap: 6 }}>
                          <input
                            className="input"
                            style={{ width: 210, padding: '4px 8px', fontSize: 12.5 }}
                            value={editingKeyName}
                            onChange={(e) => setEditingKeyName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveRename(k.id);
                              } else if (e.key === 'Escape') {
                                setEditingKeyId(null);
                              }
                            }}
                            autoFocus
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={savingEdit}
                            onClick={() => void handleSaveRename(k.id)}
                          >
                            <Check size={12} /> Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setEditingKeyId(null)}
                            title="Cancel"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <KeyRound size={13} style={{ verticalAlign: -2, marginRight: 6, color: 'var(--ink-muted)' }} />
                          {k.name}
                        </>
                      )}
                    </td>
                    <td className="mono">{k.keyPrefix}••••••</td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        <span className={`badge ${hasWrite ? 'badge-warn' : 'badge-neutral'}`}>
                          {hasWrite ? 'Read + Write' : 'Read-Only'}
                        </span>
                        {k.allowedClients && k.allowedClients.length > 0 && (
                          <span className="badge badge-neutral" title={`Locked to clients: ${k.allowedClients.join(', ')}`}>
                            Client: {k.allowedClients.join(', ')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${k.revokedAt ? 'badge-err' : 'badge-ok'}`}>
                        {k.revokedAt ? 'Revoked' : 'Active'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{formatRelativeTime(k.lastUsedAt)}</td>
                    <td style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>{formatRelativeTime(k.createdAt)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {!isEditing && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setEditingKeyId(k.id);
                              setEditingKeyName(k.name);
                            }}
                            title="Rename API key"
                          >
                            <Pencil size={12} /> Edit
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setRotatingKey(k)}
                          title={k.revokedAt ? 'Generate a new secret and re-activate key' : 'Rotate key secret in place'}
                        >
                          <RefreshCw size={12} /> {k.revokedAt ? 'Re-enable' : 'Rotate'}
                        </button>
                        {!k.revokedAt ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setRevokingPermanent(false);
                              setRevokingKey(k);
                            }}
                          >
                            <Trash2 size={13} /> Revoke
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setRevokingPermanent(true);
                              setRevokingKey(k);
                            }}
                            title="Permanently remove revoked key"
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* MCP Server Configuration */}
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Terminal size={16} style={{ color: 'var(--accent-primary)' }} />
              UNO Data MCP Server
            </h2>
            <p className="panel-desc">
              Connect Claude, ChatGPT, Grok, Cursor, or any MCP-compatible assistant using 1-click OAuth 2.1 sign-in or a scoped API key.
            </p>
          </div>
          <span className="badge badge-ok">OAuth 2.1 Ready · Streamable HTTP</span>
        </div>

        <div className="panel-body">
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              background: '#1F6B5C14',
              border: '1px solid #1F6B5C38',
              marginBottom: 14,
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: 'var(--teal)' }}>OAuth 2.1 Enabled (Recommended):</strong>{' '}
            Paste the MCP Endpoint URL below into Claude, ChatGPT, Grok, or Cursor and select <strong>OAuth</strong> authentication. UNO Data handles discovery, client registration, PKCE sign-in, and workspace selection automatically with no API key required.
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '10px 14px',
              borderRadius: 10,
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              marginBottom: 14,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>
                MCP Endpoint URL
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 2, wordBreak: 'break-all' }}>
                {mcpEndpoint}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void copyText('mcp-url', mcpEndpoint)}
            >
              {copiedId === 'mcp-url' ? <Check size={13} /> : <Copy size={13} />}
              Copy URL
            </button>
          </div>

          {mcpOAuthApps.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-muted)', marginBottom: 8 }}>
                Authorized MCP Assistants ({mcpOAuthApps.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {mcpOAuthApps.map((app) => (
                  <div
                    key={app.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {app.clientName}{' '}
                        <span className="badge badge-neutral" style={{ marginLeft: 6 }}>
                          {app.scopes.join(', ')}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {app.userEmail ? `Authorized by ${app.userEmail}` : 'Workspace authorization'} ·{' '}
                        {app.lastUsedAt ? `Last used ${formatRelativeTime(app.lastUsedAt)}` : `Connected ${formatRelativeTime(app.createdAt)}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={revokingMcpId === app.id}
                      style={{ color: 'var(--status-err)' }}
                      onClick={() => void handleRevokeMcpApp(app.id, app.clientName)}
                    >
                      <Trash2 size={13} /> {revokingMcpId === app.id ? 'Revoking...' : 'Revoke'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex-between" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <div className="flex-row" style={{ gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${mcpTab === 'json' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setMcpTab('json')}
              >
                MCP JSON Config
              </button>
              <button
                type="button"
                className={`btn btn-sm ${mcpTab === 'claude_code' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setMcpTab('claude_code')}
              >
                CLI Command
              </button>
              <button
                type="button"
                className={`btn btn-sm ${mcpTab === 'curl' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setMcpTab('curl')}
              >
                cURL Test
              </button>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void copyText('mcp-snippet', activeMcpSnippet)}
            >
              {copiedId === 'mcp-snippet' ? <Check size={13} /> : <Copy size={13} />}
              Copy Snippet
            </button>
          </div>

          <pre
            className="mono"
            style={{
              margin: 0,
              padding: '12px 14px',
              borderRadius: 10,
              background: '#1E1A18',
              color: '#F7EFE6',
              fontSize: 12,
              lineHeight: 1.55,
              overflowX: 'auto',
            }}
          >
            {activeMcpSnippet}
          </pre>

          <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--ink-muted)' }}>
            {latestRawKey
              ? 'Your newly generated API key above is pre-filled into this config snippet.'
              : 'Generate an API key above (e.g. "UNO Data MCP") and replace YOUR_UNO_DATA_API_KEY in the snippet.'}{' '}
            Available tools: <span className="mono">list_accounts</span>, <span className="mono">get_overview</span>,{' '}
            <span className="mono">query_metrics</span>, <span className="mono">query_breakdowns</span>,{' '}
            <span className="mono">list_dashboards</span>, <span className="mono">get_dashboard_summary</span>,{' '}
            <span className="mono">upsert_ai_dashboard</span>, <span className="mono">trigger_sync</span>, and{' '}
            <span className="mono">list_supported_connectors</span>.
          </p>
        </div>
      </section>

      {/* UNO Data Production Readiness */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Infrastructure &amp; Security Health</h2>
            <p className="panel-desc">Verify UNO Data production environment settings and failure alerting.</p>
          </div>
        </div>
        <div className="panel-body">
          <div className="grid-4">
            <div className="kpi-card">
              <div className="kpi-label">Data Engine</div>
              <div className="kpi-value" style={{ fontSize: 17 }}>
                {systemStatus?.databaseDriver === 'postgres' ? 'UNO Data Cloud' : 'UNO Data Local'}
              </div>
              <div className="kpi-meta">
                {systemStatus?.databaseDriver === 'postgres'
                  ? 'Connected to managed UNO Data Warehouse'
                  : 'Running in UNO Data Local mode'}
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
              <div className="kpi-meta">Set ENCRYPTION_KEY in UNO Data</div>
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
              <div className="kpi-meta">Set SYNC_ALERT_WEBHOOK_URL for webhook alerts</div>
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
              Register these exact Redirect URIs in each platform&apos;s developer portal and add the matching env vars in UNO Data.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Platform</th>
                <th scope="col">Status</th>
                <th scope="col">Required Environment Variables</th>
                <th scope="col">OAuth Callback URL</th>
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

      {rotatingKey && (
        <ConfirmModal
          title={rotatingKey.revokedAt ? 'Re-enable & Rotate API Key?' : 'Rotate API Key Secret?'}
          description={
            rotatingKey.revokedAt
              ? `Generate a brand-new secret for "${rotatingKey.name}" and mark it Active again?`
              : `Rotating "${rotatingKey.name}" (${rotatingKey.keyPrefix}••••••) immediately invalidates its current secret and generates a fresh key. Any MCP client or spreadsheet using the old key will need the new secret.`
          }
          confirmLabel={rotatingKey.revokedAt ? 'Re-enable Key' : 'Rotate Key'}
          busy={rotatingBusy}
          onConfirm={confirmRotateKey}
          onCancel={() => !rotatingBusy && setRotatingKey(null)}
        />
      )}

      {revokingKey && (
        <ConfirmModal
          title={revokingPermanent ? 'Delete API Key Permanently?' : 'Revoke API Key?'}
          description={
            revokingPermanent
              ? `Permanently delete "${revokingKey.name}" from the table? This cannot be undone.`
              : `Revoke "${revokingKey.name}" (${revokingKey.keyPrefix}••••••)? Any MCP client, spreadsheet formula, or external script using this key will immediately stop authenticating.`
          }
          confirmLabel={revokingPermanent ? 'Delete Permanently' : 'Revoke Key'}
          busy={revokingBusy}
          onConfirm={confirmRevokeKey}
          onCancel={() => {
            if (!revokingBusy) {
              setRevokingKey(null);
              setRevokingPermanent(false);
            }
          }}
        />
      )}
    </>
  );
};
