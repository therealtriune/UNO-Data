import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { ConnectorDefinition } from '../../shared/connectors';
import type { ConnectorCategory } from '../../shared/types';
import { api, type SystemStatus } from '../api';
import { PlatformIcon } from './PlatformIcon';
import { ServiceAccountUploadField } from './ServiceAccountUploadField';
import { useModalA11y } from '../utils/useModalA11y';

interface Props {
  connector: ConnectorDefinition;
  systemStatus: SystemStatus | null;
  isSuperAdmin?: boolean;
  onClose: () => void;
  onConnected: (message: string) => void;
}

const CATEGORY_LABELS: Record<ConnectorCategory, string> = {
  paid_media: 'Paid Media',
  analytics: 'Analytics & Organic',
  commerce: 'Commerce',
  crm: 'CRM & Attribution',
};

function formatBreakdownList(types?: ConnectorDefinition['supportedBreakdownTypes']): string {
  return (types || [])
    .map((t) =>
      t === 'age_gender'
        ? 'Age & Gender'
        : t === 'search_term'
        ? 'Search Terms'
        : t === 'content'
        ? 'Posts & Videos'
        : t.charAt(0).toUpperCase() + t.slice(1)
    )
    .join(', ');
}

export const ConnectModal: React.FC<Props> = ({ connector, systemStatus, isSuperAdmin = false, onClose, onConnected }) => {
  const oauthInfo = systemStatus?.oauthProviders.find((p) => p.connectorId === connector.id);
  const oauthConfigured = Boolean(oauthInfo?.configured);
  const defaultTab = oauthConfigured ? 'oauth' : connector.supportsToken ? 'token' : 'demo';

  const [tab, setTab] = useState<'oauth' | 'token' | 'demo'>(defaultTab);
  const [name, setName] = useState(`${connector.name} Production`);
  const [lookbackDays, setLookbackDays] = useState(connector.defaultLookbackDays);
  const [includeBreakdowns, setIncludeBreakdowns] = useState(Boolean(connector.supportsBreakdowns));
  const [shopDomain, setShopDomain] = useState('');
  const [oauthSheetUrl, setOauthSheetUrl] = useState('');
  const [oauthSheetRange, setOauthSheetRange] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [showDevDetails, setShowDevDetails] = useState(!oauthConfigured);
  const [copiedKey, setCopiedKey] = useState<'redirect' | 'shareEmail' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useModalA11y<HTMLDivElement>(true, onClose, { busy: submitting });

  const handleCopyText = async (text: string, key: 'redirect' | 'shareEmail') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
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

  const categoryLabel = CATEGORY_LABELS[connector.category] || 'Data Source';

  return (
    <div className="modal-backdrop" onClick={() => { if (!submitting) onClose(); }}>
      <div
        ref={dialogRef}
        className="modal-dialog lux-connect-dialog"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Connect ${connector.name}`}
      >
        <div className="modal-header">
          <div className="flex-row" style={{ gap: 13, minWidth: 0 }}>
            <span className="lux-platform-tile">
              <PlatformIcon connectorId={connector.id} size={26} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="lux-modal-title-row">
                <h2>Connect {connector.name}</h2>
                {connector.supportsOAuth && tab === 'oauth' && (
                  <span className={`lux-status-pill ${oauthConfigured ? 'is-ready' : 'is-warn'}`}>
                    <span className={`lux-status-dot ${oauthConfigured ? 'ok' : 'warn'}`} />
                    {oauthConfigured ? 'Ready' : 'Unavailable'}
                  </span>
                )}
              </div>
              <p className="lux-modal-subtitle">
                {categoryLabel} · {connector.supportsOAuth ? 'OAuth 2.0, API credentials, or Sandbox' : 'API credentials or Sandbox'}
              </p>
            </div>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 16 }}>
          <div className="lux-segmented" role="tablist" aria-label="Connection method">
            {connector.supportsOAuth && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'oauth'}
                id="connect-tab-oauth"
                className={`lux-segmented-btn ${tab === 'oauth' ? 'is-active' : ''}`}
                onClick={() => {
                  setError(null);
                  setTab('oauth');
                }}
              >
                <ShieldCheck size={14} />
                OAuth 2.0
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'token'}
              id="connect-tab-token"
              className={`lux-segmented-btn ${tab === 'token' ? 'is-active' : ''}`}
              onClick={() => {
                setError(null);
                setTab('token');
              }}
            >
              <KeyRound size={14} />
              API Credentials
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'demo'}
              id="connect-tab-demo"
              className={`lux-segmented-btn ${tab === 'demo' ? 'is-active' : ''}`}
              onClick={() => {
                setError(null);
                setTab('demo');
              }}
            >
              <PlayCircle size={14} />
              Sandbox Demo
            </button>
          </div>

          {error && (
            <div className="lux-callout is-err" role="alert">
              <AlertCircle size={15} className="lux-callout-icon" />
              <div>{error}</div>
            </div>
          )}

          {tab === 'oauth' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {connector.id === 'shopify' && (
                <div className="field-group">
                  <label className="field-label" htmlFor="connectmodal-field-1">Shopify Store Domain *</label>
                  <input id="connectmodal-field-1"
                    className="input"
                    placeholder="your-store.myshopify.com"
                    value={shopDomain}
                    onChange={(e) => setShopDomain(e.target.value)}
                  />
                </div>
              )}

              {connector.id === 'google_sheets_source' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="connectmodal-field-2">Google Sheet URL or Spreadsheet ID</label>
                    <input id="connectmodal-field-2"
                      className="input"
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      value={oauthSheetUrl}
                      onChange={(e) => setOauthSheetUrl(e.target.value)}
                    />
                    <span className="field-help">
                      Paste the spreadsheet link to sync (editable anytime in Configure). Row 1 headers:{' '}
                      <code>date</code>, <code>channel</code>, <code>campaign</code>, <code>spend</code>,{' '}
                      <code>impressions</code>, <code>clicks</code>, <code>leads</code>, <code>conversions</code>,{' '}
                      <code>revenue</code>.
                    </span>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="connectmodal-field-3">Sheet Tab / Range (Optional)</label>
                    <input id="connectmodal-field-3"
                      className="input"
                      placeholder="Sheet1!A:Z (defaults to first tab)"
                      value={oauthSheetRange}
                      onChange={(e) => setOauthSheetRange(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div className="lux-oauth-card">
                <div className="lux-oauth-bridge">
                  <span className="lux-bridge-node is-uno" aria-hidden="true">
                    U
                  </span>
                  <div className="lux-bridge-connector" aria-hidden="true">
                    <span className="lux-bridge-line" />
                    <span className="lux-bridge-shield">
                      <Lock size={11} />
                      OAuth 2.0
                    </span>
                    <span className="lux-bridge-line" />
                  </div>
                  <span className="lux-bridge-node">
                    <PlatformIcon connectorId={connector.id} size={24} />
                  </span>
                </div>

                <ul className="lux-oauth-steps">
                  <li className="lux-oauth-step">
                    <span className="lux-oauth-step-icon">
                      <ShieldCheck size={12} />
                    </span>
                    <span>
                      <strong>Direct sign-in on {connector.name}</strong> — authorize securely without sharing your
                      password with UNO Data.
                    </span>
                  </li>
                  <li className="lux-oauth-step">
                    <span className="lux-oauth-step-icon">
                      <RefreshCw size={12} />
                    </span>
                    <span>
                      <strong>Automated reporting sync</strong> — pulls normalized performance metrics and discovers
                      accessible accounts automatically.
                    </span>
                  </li>
                  <li className="lux-oauth-step">
                    <span className="lux-oauth-step-icon">
                      <Lock size={12} />
                    </span>
                    <span>
                      <strong>Full access control</strong> — credentials are encrypted at rest and can be revoked
                      anytime from UNO Data or {connector.name}.
                    </span>
                  </li>
                </ul>
              </div>

              {(connector.id === 'meta_ads' || connector.id === 'meta_organic') && (
                <div className="lux-callout is-teal">
                  <Sparkles size={15} className="lux-callout-icon" style={{ color: '#0F766E' }} />
                  <div>
                    <strong style={{ color: 'var(--ink-primary)' }}>Agency tip — eliminate 60-day token drops:</strong>{' '}
                    Switch to{' '}
                    <button type="button" className="lux-callout-link" onClick={() => setTab('token')}>
                      API Credentials
                    </button>{' '}
                    and use a <strong>Meta System User Token</strong> (Business Settings → System Users →{' '}
                    <code>ads_read</code>) for a permanent, non-expiring connection.
                  </div>
                </div>
              )}

              {!oauthConfigured && !isSuperAdmin && (
                <div className="lux-callout is-teal">
                  <AlertCircle size={15} className="lux-callout-icon" style={{ color: '#0F766E' }} />
                  <div>
                    One-click OAuth sign-in is not yet enabled for {connector.name}. Switch to{' '}
                    <button type="button" className="lux-callout-link" onClick={() => setTab('token')}>
                      API Credentials
                    </button>{' '}
                    to connect now, or contact your UNO Data administrator.
                  </div>
                </div>
              )}

              {isSuperAdmin && (
                <div className={`lux-dev-details ${oauthConfigured ? '' : 'is-warn'}`}>
                  <button
                    type="button"
                    className="lux-dev-trigger"
                    aria-expanded={showDevDetails}
                    onClick={() => setShowDevDetails((v) => !v)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <span className={`lux-status-dot ${oauthConfigured ? 'ok' : 'warn'}`} />
                      {oauthConfigured
                        ? 'Platform admin setup (Ready)'
                        : 'Platform admin setup — OAuth credentials needed'}
                    </span>
                    {showDevDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>

                  {showDevDetails && (
                    <div className="lux-dev-body">
                      <div className="lux-env-row">
                        <span style={{ color: 'var(--ink-muted)', fontWeight: 600 }}>Env vars:</span>
                        {connector.oauthEnvVars.map((envName) => {
                          const isMissing = oauthInfo?.missingEnvVars
                            ? oauthInfo.missingEnvVars.includes(envName)
                            : !oauthConfigured;
                          return (
                            <span key={envName} className={`lux-env-chip ${isMissing ? 'is-missing' : 'is-ok'}`}>
                              {isMissing ? '✗' : '✓'} {envName}
                            </span>
                          );
                        })}
                      </div>

                      {oauthInfo?.callbackUrl && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          <span style={{ color: 'var(--ink-muted)', fontWeight: 600 }}>Redirect URI</span>
                          <div className="lux-copy-bar">
                            <span className="lux-copy-bar-text" title={oauthInfo.callbackUrl}>
                              {oauthInfo.callbackUrl}
                            </span>
                            <button
                              type="button"
                              className="lux-copy-bar-btn"
                              onClick={() => void handleCopyText(oauthInfo.callbackUrl!, 'redirect')}
                            >
                              {copiedKey === 'redirect' ? <Check size={12} /> : <Copy size={12} />}
                              {copiedKey === 'redirect' ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'token' && (
            <form
              id="manual-connect-form"
              onSubmit={handleManualConnect}
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              {(connector.id === 'meta_ads' || connector.id === 'meta_organic') && (
                <div className="lux-callout is-teal">
                  <Sparkles size={15} className="lux-callout-icon" style={{ color: '#0F766E' }} />
                  <div>
                    <strong style={{ color: 'var(--ink-primary)' }}>Recommended — Never-Expiring System User Token:</strong>{' '}
                    In Meta Business Settings → <em>Users → System Users</em>, assign your Ad Accounts/Pages and
                    generate a permanent token with <code>ads_read</code> (and <code>pages_read_engagement</code> /{' '}
                    <code>instagram_basic</code> for Organic).
                  </div>
                </div>
              )}

              {connector.id === 'google_sheets_source' && systemStatus?.googleSheetsServiceAccountEmail && (
                <div className="lux-callout is-teal" style={{ flexDirection: 'column', gap: 9 }}>
                  <div style={{ color: 'var(--ink-secondary)' }}>
                    <strong style={{ color: 'var(--ink-primary)' }}>
                      Connect any Google Sheet in 2 steps (no Google login required):
                    </strong>
                    <br />
                    1. In Google Sheets, click <strong>Share</strong> and grant <strong>Viewer</strong> access to:
                  </div>
                  <div className="lux-copy-bar" style={{ width: '100%' }}>
                    <span className="lux-copy-bar-text" title={systemStatus.googleSheetsServiceAccountEmail}>
                      {systemStatus.googleSheetsServiceAccountEmail}
                    </span>
                    <button
                      type="button"
                      className="lux-copy-bar-btn"
                      onClick={() => void handleCopyText(systemStatus.googleSheetsServiceAccountEmail!, 'shareEmail')}
                    >
                      {copiedKey === 'shareEmail' ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === 'shareEmail' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div style={{ fontSize: 12 }}>
                    2. Paste your Google Sheet URL below and click <strong>Save &amp; Sync Now</strong>. (Leave Custom
                    Service Account JSON blank.)
                  </div>
                </div>
              )}

              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="connectmodal-field-4">Connection Label</label>
                  <input id="connectmodal-field-4" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="connectmodal-field-5">Default Lookback (Days)</label>
                  <input id="connectmodal-field-5"
                    type="number"
                    min={1}
                    max={1095}
                    className="input"
                    value={lookbackDays}
                    onChange={(e) => setLookbackDays(Number(e.target.value))}
                  />
                </div>
              </div>

              {connector.manualFields.map((f) => {
                const isRevealed = Boolean(revealedSecrets[f.key]);
                return (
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
                        className="textarea mono"
                        rows={4}
                        placeholder={f.placeholder}
                        required={f.required}
                        value={fields[f.key] || ''}
                        onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        style={{ resize: 'vertical', minHeight: 92, fontSize: 12 }}
                      />
                    ) : f.secret ? (
                      <div className="lux-secret-wrap">
                        <input
                          type={isRevealed ? 'text' : 'password'}
                          className="input mono"
                          placeholder={f.placeholder}
                          required={f.required}
                          value={fields[f.key] || ''}
                          onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="lux-secret-toggle"
                          aria-label={isRevealed ? `Hide ${f.label}` : `Show ${f.label}`}
                          onClick={() =>
                            setRevealedSecrets((prev) => ({ ...prev, [f.key]: !prev[f.key] }))
                          }
                        >
                          {isRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    ) : (
                      <input
                        type="text"
                        className="input mono"
                        placeholder={f.placeholder}
                        required={f.required}
                        value={fields[f.key] || ''}
                        onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      />
                    )}
                    {f.helpText && <span className="field-help">{f.helpText}</span>}
                  </div>
                );
              })}

              {connector.supportsBreakdowns && (
                <label className="lux-toggle-card">
                  <div style={{ minWidth: 0 }}>
                    <div className="lux-toggle-card-title">Sync granular breakdowns</div>
                    <div className="lux-toggle-card-desc">
                      Include detailed {formatBreakdownList(connector.supportedBreakdownTypes)} reporting across your
                      dashboards, Looker Studio, and exports.
                    </div>
                  </div>
                  <span className="lux-switch" style={{ marginTop: 2 }}>
                    <input
                      type="checkbox"
                      className="lux-switch-input"
                      checked={includeBreakdowns}
                      onChange={(e) => setIncludeBreakdowns(e.target.checked)}
                    />
                    <span className="lux-switch-track" />
                  </span>
                </label>
              )}
            </form>
          )}

          {tab === 'demo' && (
            <div className="lux-demo-card">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-primary)' }}>
                  Explore {connector.name} with realistic sandbox data
                </div>
                <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 13, lineHeight: 1.55 }}>
                  Instantly load 90 days of multi-campaign {connector.name} performance data to test UNO Data
                  dashboards, Looker Studio reports, and exports — no live credentials required.
                </p>
              </div>
              <div className="lux-demo-pills">
                <div className="lux-demo-pill">
                  <strong>90 Days</strong>
                  <span>Daily history loaded</span>
                </div>
                <div className="lux-demo-pill">
                  <strong>Zero Auth</strong>
                  <span>No live keys needed</span>
                </div>
                <div className="lux-demo-pill">
                  <strong>Removable</strong>
                  <span>Delete in one click</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <span className="lux-footer-hint">
            <Lock size={12} />
            {tab === 'demo' ? 'Isolated sandbox dataset' : 'Encrypted connection · Revoke anytime'}
          </span>

          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>

          {tab === 'oauth' && (
            <button
              type="button"
              id="btn-launch-oauth"
              className="btn btn-primary"
              disabled={submitting || !oauthConfigured}
              onClick={handleOAuthLaunch}
            >
              {submitting ? 'Redirecting…' : `Continue to ${connector.name}`}
              {!submitting && <ArrowRight size={14} />}
            </button>
          )}

          {tab === 'token' && (
            <button
              type="submit"
              form="manual-connect-form"
              id="btn-save-token-connection"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? 'Connecting & Syncing…' : 'Save & Sync Now'}
            </button>
          )}

          {tab === 'demo' && (
            <button
              type="button"
              id="btn-connect-demo"
              className="btn btn-primary"
              disabled={submitting}
              onClick={handleDemoConnect}
            >
              <PlayCircle size={14} />
              {submitting ? 'Loading Sandbox…' : `Launch ${connector.shortName} Sandbox`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

