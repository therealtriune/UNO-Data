import React, { useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, PlayCircle, ShieldCheck, X } from 'lucide-react';
import type { ConnectorDefinition } from '../../shared/connectors';
import { api, type SystemStatus } from '../api';
import { PlatformIcon } from './PlatformIcon';
import { ServiceAccountUploadField } from './ServiceAccountUploadField';

interface Props {
  connector: ConnectorDefinition;
  systemStatus: SystemStatus | null;
  onClose: () => void;
  onConnected: (message: string) => void;
}

export const ConnectModal: React.FC<Props> = ({ connector, systemStatus, onClose, onConnected }) => {
  const oauthInfo = systemStatus?.oauthProviders.find((p) => p.connectorId === connector.id);
  const defaultTab = oauthInfo?.configured ? 'oauth' : connector.supportsToken ? 'token' : 'demo';

  const [tab, setTab] = useState<'oauth' | 'token' | 'demo'>(defaultTab);
  const [name, setName] = useState(`${connector.name} Production`);
  const [lookbackDays, setLookbackDays] = useState(connector.defaultLookbackDays);
  const [includeBreakdowns, setIncludeBreakdowns] = useState(Boolean(connector.supportsBreakdowns));
  const [shopDomain, setShopDomain] = useState('');
  const [oauthSheetUrl, setOauthSheetUrl] = useState('');
  const [oauthSheetRange, setOauthSheetRange] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [copiedShareEmail, setCopiedShareEmail] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCopyShareEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      setCopiedShareEmail(true);
      setTimeout(() => setCopiedShareEmail(false), 2000);
    } catch {
      // ignore clipboard error
    }
  };

  const handleOAuthLaunch = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.getOAuthStartUrl(
        connector.id,
        connector.id === 'shopify'
          ? { shopDomain }
          : connector.id === 'google_sheets_source'
          ? { spreadsheetId: oauthSheetUrl.trim(), sheetRange: oauthSheetRange.trim() }
          : undefined
      );
      window.location.href = res.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.createConnection({
        connectorId: connector.id,
        name: name.trim() || connector.name,
        authMode: 'token',
        lookbackDays: Number(lookbackDays) || connector.defaultLookbackDays,
        includeBreakdowns: connector.supportsBreakdowns ? includeBreakdowns : false,
        credentials: fields,
        syncNow: true,
        background: true,
      });
      if (res.syncWarning) {
        onConnected(`Connected ${connector.name} (initial sync warning: ${res.syncWarning})`);
      } else {
        onConnected(`Connected ${connector.name} — syncing in the background!`);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoConnect = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.createConnection({
        connectorId: connector.id,
        name: `${connector.name} (Sandbox Demo)`,
        authMode: 'demo',
        lookbackDays: 90,
        includeBreakdowns: Boolean(connector.supportsBreakdowns),
        credentials: { demo: true },
        syncNow: true,
      });
      onConnected(`Connected ${connector.name} Sandbox and loaded ${res.syncResult?.rowsProcessed ?? 0} rows.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div className="flex-row">
            <PlatformIcon connectorId={connector.id} size={32} />
            <div>
              <h2>Connect {connector.name}</h2>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="snippet-tabs" style={{ marginBottom: 4 }}>
            {connector.supportsOAuth && (
              <button
                type="button"
                id="connect-tab-oauth"
                className={`tab-btn ${tab === 'oauth' ? 'active' : ''}`}
                onClick={() => setTab('oauth')}
              >
                <ShieldCheck size={14} style={{ verticalAlign: -2, marginRight: 5 }} />
                OAuth 2.0
              </button>
            )}
            <button
              type="button"
              id="connect-tab-token"
              className={`tab-btn ${tab === 'token' ? 'active' : ''}`}
              onClick={() => setTab('token')}
            >
              <KeyRound size={14} style={{ verticalAlign: -2, marginRight: 5 }} />
              API Token / Credentials
            </button>
            <button
              type="button"
              id="connect-tab-demo"
              className={`tab-btn ${tab === 'demo' ? 'active' : ''}`}
              onClick={() => setTab('demo')}
            >
              <PlayCircle size={14} style={{ verticalAlign: -2, marginRight: 5 }} />
              Sandbox Demo
            </button>
          </div>

          {error && (
            <div className="badge badge-err" style={{ borderRadius: 8, padding: '10px 12px', whiteSpace: 'normal' }}>
              {error}
            </div>
          )}

          {tab === 'oauth' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 13 }}>
                Authorize UNO Data directly with {connector.name} using OAuth 2.0. Tokens are encrypted with AES-256-GCM at rest.
              </p>

              {connector.id === 'shopify' && (
                <div className="field-group">
                  <label className="field-label">Shopify Store Domain</label>
                  <input
                    className="input"
                    placeholder="your-store.myshopify.com"
                    value={shopDomain}
                    onChange={(e) => setShopDomain(e.target.value)}
                  />
                </div>
              )}

              {connector.id === 'google_sheets_source' && (
                <>
                  <div className="field-group">
                    <label className="field-label">Google Sheet URL or Spreadsheet ID</label>
                    <input
                      className="input"
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      value={oauthSheetUrl}
                      onChange={(e) => setOauthSheetUrl(e.target.value)}
                    />
                    <span className="field-help">
                      Paste the link to the Google Sheet you want to sync (you can also set or change it anytime under Configure). Row 1 headers: <code>date</code>, <code>channel</code>, <code>campaign</code>, <code>spend</code>, <code>impressions</code>, <code>clicks</code>, <code>leads</code>, <code>conversions</code>, <code>revenue</code>.
                    </span>
                  </div>
                  <div className="field-group">
                    <label className="field-label">Sheet Tab / Range (Optional)</label>
                    <input
                      className="input"
                      placeholder="Sheet1!A:Z (defaults to first tab)"
                      value={oauthSheetRange}
                      onChange={(e) => setOauthSheetRange(e.target.value)}
                    />
                  </div>
                </>
              )}

              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  background: 'var(--bg-subtle)',
                  fontSize: 12.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div className="flex-between">
                  <strong>OAuth App Status</strong>
                  <span className={`badge ${oauthInfo?.configured ? 'badge-ok' : 'badge-warn'}`}>
                    {oauthInfo?.configured ? 'Ready' : 'Env Vars Needed'}
                  </span>
                </div>
                <div style={{ color: 'var(--ink-secondary)', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <span>UNO Data env vars:</span>
                  {connector.oauthEnvVars.map((envName) => {
                    const isMissing = oauthInfo?.missingEnvVars
                      ? oauthInfo.missingEnvVars.includes(envName)
                      : !oauthInfo?.configured;
                    return (
                      <span
                        key={envName}
                        className={`badge mono ${isMissing ? 'badge-err' : 'badge-ok'}`}
                        style={{ fontSize: 11 }}
                      >
                        {isMissing ? '✗' : '✓'} {envName}
                      </span>
                    );
                  })}
                </div>
                {oauthInfo?.callbackUrl && (
                  <div style={{ color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                    Redirect URI: <span className="mono">{oauthInfo.callbackUrl}</span>
                  </div>
                )}
              </div>

              {(connector.id === 'meta_ads' || connector.id === 'meta_organic') && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(31, 107, 92, 0.08)',
                    border: '1px solid rgba(31, 107, 92, 0.22)',
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                    lineHeight: 1.5,
                  }}
                >
                  <strong style={{ color: 'var(--ink-primary)' }}>Pro Tip — Eliminate 60-day Meta drops:</strong>{' '}
                  Personal Facebook OAuth tokens expire every 60 days (or on password change). For agencies managing multiple ad accounts, switch to{' '}
                  <button
                    type="button"
                    onClick={() => setTab('token')}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      color: 'var(--brand-accent, #1F6B5C)',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textDecoration: 'underline',
                    }}
                  >
                    API Token
                  </button>{' '}
                  and paste a <strong>Meta System User Token</strong> (Business Settings → Users → System Users → Generate Token with <code>ads_read</code>) — it <strong>never expires</strong>.
                </div>
              )}

              <button
                type="button"
                id="btn-launch-oauth"
                className="btn btn-primary"
                disabled={submitting || !oauthInfo?.configured}
                onClick={handleOAuthLaunch}
              >
                <ExternalLink size={15} />
                Authorize with {connector.name}
              </button>
            </div>
          )}

          {tab === 'token' && (
            <form id="manual-connect-form" onSubmit={handleManualConnect} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {(connector.id === 'meta_ads' || connector.id === 'meta_organic') && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'rgba(31, 107, 92, 0.08)',
                    border: '1px solid rgba(31, 107, 92, 0.22)',
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                    lineHeight: 1.5,
                  }}
                >
                  <strong style={{ color: 'var(--ink-primary)' }}>Recommended — Never-Expiring System User Token:</strong>{' '}
                  In Meta Business Settings → <em>Users → System Users</em>, assign your Ad Accounts/Pages and generate a permanent token with <code>ads_read</code> (and <code>pages_read_engagement</code> / <code>instagram_basic</code> for Organic). You can bulk-add all client accounts from this single token after connecting.
                </div>
              )}
              {connector.id === 'google_sheets_source' && systemStatus?.googleSheetsServiceAccountEmail && (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: 'rgba(15, 157, 88, 0.08)',
                    border: '1px solid rgba(15, 157, 88, 0.25)',
                    fontSize: 12.5,
                    color: 'var(--ink-secondary)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    lineHeight: 1.45,
                  }}
                >
                  <div>
                    <strong style={{ color: 'var(--ink-primary)' }}>Connect any Google Sheet in 2 steps (no Google login required):</strong>
                    <br />
                    1. In Google Sheets, click <strong>Share</strong> and grant <strong>Viewer</strong> access to:
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '7px 10px',
                      borderRadius: 7,
                      background: 'var(--surface, #fff)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <code style={{ fontSize: 12, wordBreak: 'break-all', color: 'var(--ink-primary)' }}>
                      {systemStatus.googleSheetsServiceAccountEmail}
                    </code>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ flexShrink: 0 }}
                      onClick={() => void handleCopyShareEmail(systemStatus.googleSheetsServiceAccountEmail!)}
                    >
                      {copiedShareEmail ? <Check size={13} /> : <Copy size={13} />}
                      {copiedShareEmail ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div>2. Paste your Google Sheet URL below and click <strong>Connect</strong>. (Leave Custom Service Account JSON blank.)</div>
                </div>
              )}
              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">Connection Label</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Default Lookback (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={1095}
                    className="input"
                    value={lookbackDays}
                    onChange={(e) => setLookbackDays(Number(e.target.value))}
                  />
                </div>
              </div>

              {connector.manualFields.map((f) => (
                <div className="field-group" key={f.key}>
                  <label className="field-label">
                    {f.label} {f.required && '*'}
                  </label>
                  {f.key.toLowerCase().includes('json') ? (
                    <ServiceAccountUploadField
                      value={fields[f.key] || ''}
                      placeholder={f.placeholder}
                      required={f.required}
                      onChange={(nextVal) => setFields((prev) => ({ ...prev, [f.key]: nextVal }))}
                    />
                  ) : f.multiline ? (
                    <textarea
                      className="input mono"
                      rows={4}
                      placeholder={f.placeholder}
                      required={f.required}
                      value={fields[f.key] || ''}
                      onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      style={{ resize: 'vertical', minHeight: 92, fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }}
                    />
                  ) : (
                    <input
                      type={f.secret ? 'password' : 'text'}
                      className="input mono"
                      placeholder={f.placeholder}
                      required={f.required}
                      value={fields[f.key] || ''}
                      onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    />
                  )}
                  {f.helpText && <span className="field-help">{f.helpText}</span>}
                </div>
              ))}

              {connector.supportsBreakdowns && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    cursor: 'pointer',
                    fontSize: 12.5,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeBreakdowns}
                    onChange={(e) => setIncludeBreakdowns(e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    <strong>Sync granular breakdowns</strong> (
                    {(connector.supportedBreakdownTypes || [])
                      .map((t) =>
                        t === 'age_gender'
                          ? 'Age & Gender'
                          : t === 'search_term'
                          ? 'Search Terms'
                          : t === 'content'
                          ? 'Posts & Videos'
                          : t.charAt(0).toUpperCase() + t.slice(1)
                      )
                      .join(', ')}
                    ) into <span className="mono">uno_looker_breakdowns</span> &amp;{' '}
                    <span className="mono">/api/v1/breakdowns</span>.
                  </span>
                </label>
              )}
            </form>
          )}

          {tab === 'demo' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 13 }}>
                Connect <strong>{connector.name}</strong> in Sandbox Demo Mode to populate 90 days of realistic multi-campaign
                daily data. Use this to test UNO Data dashboards, Unified REST API endpoints, and warehouse pushes before
                plugging in live production credentials.
              </p>
              <button
                type="button"
                id="btn-connect-demo"
                className="btn btn-primary"
                disabled={submitting}
                onClick={handleDemoConnect}
              >
                <PlayCircle size={15} />
                {submitting ? 'Syncing 90 days of sandbox data…' : `Connect ${connector.name} Sandbox`}
              </button>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          {tab === 'token' && (
            <button type="submit" form="manual-connect-form" id="btn-save-token-connection" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Connecting & Syncing…' : 'Save & Sync Now'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
